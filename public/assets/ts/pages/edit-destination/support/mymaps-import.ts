// ======= My Maps Import — Review + bulk write (P4) =======
// The edit-page UI that imports a Google My Maps export into the destination's
// category entries. Owns the whole flow:
//
//   1. Acquire  — fetchKml() via the worker proxy (P1), falling back to a
//      local .kml / .kmz upload when the map isn't publicly shared.
//   2. Review   — a full-screen dialog with one row per placemark: include
//      checkbox, resolved category <select>, and a status badge shown only
//      once it means something ("resolved" / "failed" — §5 P4).
//   3. Enrich   — OPTIONAL, user-approved (decision #3): resolveMyMapsDrafts()
//      (P3) resolves each placemark to a real place via Places API Text Search
//      (location bias) or the local scraper; statuses update in place.
//   4. Conflicts— before writing, every draft whose name OR Maps link collides
//      with an existing entry in its target category is listed with a per-item
//      choice (keep both / skip / replace) — decision #5.
//   5. Stage    — the chosen drafts are staged into the in-memory pending data
//      (`FIRESTORE_DESTINATIONS_NEW_DATA`) and added to the live edit form.
//      NO direct Firestore write — the edit page's Save button persists them
//      (same convention as the Places enrich/refresh applies).
//
// Local-only for now (decision #2): mirrors the Places API PLACES_API_ENABLED
// gate via MYMAPS_KML_ENABLED.
//
// References:
// - docs/implementation-plans/20260826-mymaps-import-destination.md (§5 P4)

import { registerActions } from '../../../ui/actions.js';
import {
	cloneObject,
	findJFromID,
	getID,
	getLastUnorderedJ,
	getRandomID,
} from '../../../utils/dom.js';
import {
	closeMessage,
	displayError,
	displayFullMessage,
	getContainersInput,
	MESSAGE_PROPERTIES,
	openToast,
} from '../../../utils/messages.js';
import { translate } from '../../../i18n/translation.js';
import {
	DOCUMENT_ID,
	FIRESTORE_DESTINATIONS_DATA,
	FIRESTORE_DESTINATIONS_NEW_DATA,
} from '../../../data/state.js';
import {
	buildMapsCoordinateLink,
	buildMyMapsEntry,
	fetchKml,
	MYMAPS_KML_ENABLED,
	type MyMapsDraft,
	parseKml,
	readKmlFromFile,
	resolveMyMapsDrafts,
} from '../../../data/services/mymaps-kml.service.js';
import { GMAPS_SCRAPER_ENABLED, parseCoordinateSearchUrl } from '../../../data/services/gmaps-scraper.service.js';
import { PLACES_API_ENABLED } from '../../../data/services/places-api.service.js';
import { buildRegionSelects } from '../../../ui/region-select.js';
import { setDescription, updateDescriptionButtonLabel } from '../categories/description.js';
import { getEntryTripTravel } from '../categories/trip-travel.js';
import { addDestination, addDestinationHTML } from '../existing-destination.js';

/** The 5 content categories a My Maps folder can map into (see §5 P2). */
const IMPORTABLE_CATEGORIES = ['restaurants', 'snacks', 'nightlife', 'tourism', 'shopping'];

/** Re-import tolerance (plan P6, decision #6): pins within this distance (m) count as the same place. */
const REIMPORT_TOLERANCE_M = 20;

// ------------------------------------------------------------------
// Module state
// ------------------------------------------------------------------
let _drafts: MyMapsDraft[] = [];
let _enriched = false; // whether enrichment already ran
let _enriching = false; // enrichment in progress
let _busy = false; // import write in progress
let _fetchController: AbortController | null = null;
let _uploadResolve: ((kml: string | null) => void) | null = null;
let _reimportMode = false; // re-import: skip already-imported placemarks (P6)
/**
 * Normalized names already on the destination (re-import only). Placemarks
 * whose name matches one of these are shown in the review but disabled —
 * they can't be imported again. Kept empty in the regular import flow (which
 * still resolves name collisions via the write-time conflict pass).
 */
let _existingNames = new Set<string>();

// ------------------------------------------------------------------
// Entry point
// ------------------------------------------------------------------

/**
 * Open the "Import from My Maps" flow — reached from the basic-information
 * "Update with Maps" bulk button: directly when nothing is linked to places,
 * or via the "My Maps" source option of the bulk source prompt. Reads the
 * destination's `myMaps` link, fetches (or uploads) the KML, then shows the
 * review dialog.
 */
export async function openMymapsImportDialog(): Promise<void> {
	_reimportMode = false;
	_existingNames = new Set();
	const drafts = await acquireKmlDrafts();
	if (drafts === null) return;
	// Repeated names (e.g. a chain at different locations) → ask the user
	// whether to add every single one or keep one of each before reviewing.
	const handled = await handleRepeatedNames(drafts);
	if (handled === null) return; // user cancelled the import
	_drafts = handled;
	_enriched = false;
	_enriching = false;
	renderReview();
}

/**
 * Re-import from My Maps (P6): the same flow as the regular import, but
 * placemarks that were already imported are ignored — matching by source
 * coordinates (within ~20 m) against the destination's existing entries — so
 * only newly discovered placemarks are offered for review/write.
 */
export async function openMymapsReimportDialog(): Promise<void> {
	_reimportMode = true;
	const drafts = await acquireKmlDrafts();
	if (drafts === null) return;

	const existing = collectExistingCoordinates();
	const fresh = drafts.filter(
		(draft) =>
			!existing.some(
				(point) =>
					distanceM(point.lat, point.lng, draft.lat, draft.lng) <= REIMPORT_TOLERANCE_M,
			),
	);

	if (fresh.length === 0) {
		openToast(translate('mymapsImport.reimportNone'));
		return;
	}

	const handled = await handleRepeatedNames(fresh);
	if (handled === null) return; // user cancelled the import
	_drafts = handled;
	// Name-based "already on the destination" guard: placemarks whose name
	// matches an existing entry (case/diacritics-insensitive) are kept in the
	// review but disabled — they can't be imported again. The coordinate
	// filter above already skips matches that share coordinates; this catches
	// entries that exist only by name (typed manually, so no stored
	// coordinates).
	_existingNames = collectExistingEntryNames();
	for (const draft of _drafts) {
		if (_existingNames.has(normalizeName(draft.name))) draft.include = false;
	}
	_enriched = false;
	_enriching = false;
	renderReview();
}

/**
 * Acquire the destination's My Maps KML (worker proxy first, upload fallback)
 * and parse it into drafts. Returns null when the user cancels or parsing fails.
 */
async function acquireKmlDrafts(): Promise<MyMapsDraft[] | null> {
	if (MYMAPS_KML_ENABLED !== true) {
		displayError(new Error(translate('placesApi.errors.localOnly')), false, false);
		return null;
	}
	if (_busy || _enriching) return null;
	if (!DOCUMENT_ID) {
		displayError(new Error(translate('mymapsImport.errors.noDoc')), false, false);
		return null;
	}

	const mapLink = (getID<HTMLInputElement>('map-link')?.value ?? '').trim();
	const mid = extractMid(mapLink);

	// Acquire the KML: worker proxy first (when a `mid` is present), then the
	// upload fallback (map not public / proxy down / no link).
	let kml: string | null = null;
	if (mid) {
		showFetchingDialog();
		try {
			kml = await fetchKml({ mid, signal: _fetchController?.signal });
		} catch (error) {
			if (isAbortError(error)) {
				hideFetchingDialog();
				return null;
			}
			hideFetchingDialog();
			kml = await promptUpload(mid);
		}
	} else {
		kml = await promptUpload(mid);
	}
	if (kml == null) return null;

	try {
		return parseKml(kml);
	} catch (error) {
		displayError(
			error instanceof Error ? error : new Error(translate('mymapsImport.errors.invalidKml')),
			false,
			false,
		);
		return null;
	}
}

/**
 * Collect the source coordinates of every existing destination entry (P6).
 * Prefers the persisted `placeAPI.sourceCoords` (written by My Maps imports),
 * falling back to parsing the coordinate search URL kept in
 * `placeAPI.sourceUrl` / `placeAPI.map` / `entry.map` (legacy imports).
 */
function collectExistingCoordinates(): Array<{ lat: number; lng: number }> {
	const points: Array<{ lat: number; lng: number }> = [];
	for (const category of IMPORTABLE_CATEGORIES) {
		const map = FIRESTORE_DESTINATIONS_DATA?.[category] || {};
		for (const rawEntry of Object.values(map)) {
			const entry = rawEntry as any;
			const coords = entry?.placeAPI?.sourceCoords;
			if (coords && Number.isFinite(coords.lat) && Number.isFinite(coords.lng)) {
				points.push({ lat: coords.lat, lng: coords.lng });
				continue;
			}
			const url = entry?.placeAPI?.sourceUrl ?? entry?.placeAPI?.map ?? entry?.map ?? '';
			const parsed = parseCoordinateSearchUrl(url);
			if (parsed) points.push(parsed);
		}
	}
	return points;
}

/** Haversine distance in meters between two lat/lng points. */
function distanceM(lat1: number, lng1: number, lat2: number, lng2: number): number {
	const EARTH_RADIUS_M = 6371000;
	const toRad = (deg: number) => (deg * Math.PI) / 180;
	const dLat = toRad(lat2 - lat1);
	const dLng = toRad(lng2 - lng1);
	const a =
		Math.sin(dLat / 2) ** 2 +
		Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
	return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

// ------------------------------------------------------------------
// Repeated names — dedupe prompt
// ------------------------------------------------------------------

/**
 * A My Maps export can contain several placemarks with the same name — e.g.
 * the user pinned the same chain restaurant at different regions. Since My
 * Maps only provides coordinates (no region), these can't be told apart
 * automatically, so before the review we ask the user how to handle them:
 * add every single one (current behavior) or keep only one of each name.
 * Only shown when duplicates are actually found.
 */

/** Normalized comparison key for a placemark name (case/diacritics-insensitive). */
function normalizeName(name: string): string {
	return (name ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
}

/**
 * Normalized names of every entry already on the destination (all importable
 * categories; saved doc + staged-in-session data). Re-import compares each
 * fresh placemark against this set so a place added by name only — e.g. typed
 * manually, with no stored coordinates — is still recognized as "already on
 * the destination".
 */
function collectExistingEntryNames(): Set<string> {
	const names = new Set<string>();
	for (const category of IMPORTABLE_CATEGORIES) {
		for (const map of [
			FIRESTORE_DESTINATIONS_DATA?.[category],
			FIRESTORE_DESTINATIONS_NEW_DATA?.[category],
		]) {
			if (!map) continue;
			for (const rawEntry of Object.values(map)) {
				const key = normalizeName((rawEntry as any)?.name);
				if (key) names.add(key);
			}
		}
	}
	return names;
}

/**
 * Find names that appear on more than one draft. Returns `{ name, count }`
 * groups for names used by ≥ 2 placemarks, in first-appearance order.
 */
function findRepeatedNames(drafts: MyMapsDraft[]): Array<{ name: string; count: number }> {
	const groups = new Map<string, { name: string; count: number }>();
	for (const draft of drafts) {
		const key = normalizeName(draft.name);
		if (!key) continue;
		const group = groups.get(key);
		if (group) {
			group.count++;
		} else {
			groups.set(key, { name: draft.name, count: 1 });
		}
	}
	return [...groups.values()].filter((group) => group.count > 1);
}

/**
 * Keep exactly one draft per repeated name (the user picked "keep one of
 * each"): prefer a mapped draft (category resolved) so the kept row actually
 * imports, falling back to the first occurrence. Non-repeated drafts pass
 * through untouched.
 */
function keepOnePerRepeatedName(drafts: MyMapsDraft[]): MyMapsDraft[] {
	const groups = new Map<string, MyMapsDraft[]>();
	for (const draft of drafts) {
		const key = normalizeName(draft.name);
		if (!key) continue;
		const list = groups.get(key);
		if (list) list.push(draft);
		else groups.set(key, [draft]);
	}

	const repeatedKeys = new Set<string>();
	for (const [key, list] of groups) {
		if (list.length > 1) repeatedKeys.add(key);
	}
	if (repeatedKeys.size === 0) return drafts;

	const kept = new Set<MyMapsDraft>();
	for (const [key, list] of groups) {
		if (!repeatedKeys.has(key)) {
			list.forEach((draft) => kept.add(draft));
			continue;
		}
		kept.add(list.find((draft) => draft.category) ?? list[0]);
	}

	return drafts.filter((draft) => kept.has(draft));
}

type DuplicateChoice = 'keepAll' | 'keepOne';

/**
 * Ask the user how to handle repeated names (shown only when
 * `findRepeatedNames` found any). The two option cards mirror the bulk
 * source-prompt visual language (`.places-linked-option`). Resolves with the
 * chosen handling, or null when the user cancels (X / Escape / Cancel
 * button) to abort the import before the review dialog.
 */
function promptDuplicateHandling(
	groups: Array<{ name: string; count: number }>,
	duplicateCount: number,
): Promise<DuplicateChoice | null> {
	return new Promise((resolve) => {
		const properties = cloneObject(MESSAGE_PROPERTIES);
		properties.title = translate('mymapsImport.duplicates.title');
		properties.content = getDuplicatesHTML(groups, duplicateCount);
		properties.containers = getContainersInput();
		properties.containers.principal = `${properties.containers.principal} mymaps-dialog-container`;
		properties.fullscreen = true;
		// Cancel affordances — the X icon, the Cancel button, and Escape all
		// resolve null so the awaited flow never hangs on a bare close (the
		// caller aborts the import). The two option cards resolve with the
		// chosen handling.
		properties.icons = [{ type: 'close', action: () => finish(null) }];
		properties.buttons = [{ type: 'cancel', action: () => finish(null) }];
		displayFullMessage(properties);

		const finish = (choice: DuplicateChoice | null) => () => {
			closeMessage();
			resolve(choice);
		};
		getID<HTMLButtonElement>('mymaps-duplicates-keepall')?.addEventListener('click', finish('keepAll'));
		getID<HTMLButtonElement>('mymaps-duplicates-keepone')?.addEventListener('click', finish('keepOne'));
	});
}

function getDuplicatesHTML(
	groups: Array<{ name: string; count: number }>,
	duplicateCount: number,
): string {
	const rows = groups
		.map(
			(group) => `
			<div class="mymaps-duplicate-row">
				<span class="mymaps-duplicate-name">${escapeHtml(group.name)}</span>
				<span class="mymaps-duplicate-count">${escapeHtml(
					translate('mymapsImport.duplicates.occurrences', { count: String(group.count) }),
				)}</span>
			</div>`,
		)
		.join('');

	return `
	<div class="mymaps-dialog">
		<p class="mymaps-dialog-message">${escapeHtml(
			translate('mymapsImport.duplicates.message', { count: String(duplicateCount) }),
		)}</p>
		<div class="mymaps-duplicates-list">${rows}</div>
		<div class="mymaps-duplicates-actions">
			<button type="button" class="places-linked-option" id="mymaps-duplicates-keepall">
				<span class="places-linked-option-title">${escapeHtml(
					translate('mymapsImport.duplicates.addAll'),
				)}</span>
				<span class="places-linked-option-caption">${escapeHtml(
					translate('mymapsImport.duplicates.addAllHint', { count: String(duplicateCount) }),
				)}</span>
			</button>
			<button type="button" class="places-linked-option" id="mymaps-duplicates-keepone">
				<span class="places-linked-option-title">${escapeHtml(
					translate('mymapsImport.duplicates.keepOne'),
				)}</span>
				<span class="places-linked-option-caption">${escapeHtml(
					translate('mymapsImport.duplicates.keepOneHint', { count: String(groups.length) }),
				)}</span>
			</button>
		</div>
	</div>`;
}

/**
 * Pipeline step between acquisition and the review: when the parsed drafts
 * contain repeated names, ask the user whether to add every single one
 * (current behavior) or keep only one of each name, then return the drafts
 * that should be reviewed. Passes through unchanged when no duplicates exist,
 * and returns null when the user closes the prompt (cancels the import).
 */
async function handleRepeatedNames(drafts: MyMapsDraft[]): Promise<MyMapsDraft[] | null> {
	const groups = findRepeatedNames(drafts);
	if (groups.length === 0) return drafts;

	const duplicateCount = groups.reduce((sum, group) => sum + group.count, 0);
	const choice = await promptDuplicateHandling(groups, duplicateCount);
	if (choice === null) return null; // user cancelled the import
	if (choice === 'keepOne') return keepOnePerRepeatedName(drafts);
	return drafts;
}

// ------------------------------------------------------------------
// Acquire: fetching dialog + upload fallback
// ------------------------------------------------------------------

function showFetchingDialog(): void {
	const controller = new AbortController();
	_fetchController = controller;
	const properties = cloneObject(MESSAGE_PROPERTIES);
	properties.title = translate('mymapsImport.title');
	properties.content = `
	<div class="mymaps-dialog mymaps-dialog--fetching">
		<div class="places-dialog-loading-ring"></div>
		<p class="mymaps-dialog-fetching-text">${escapeHtml(translate('mymapsImport.fetching'))}</p>
	</div>`;
	properties.containers = getContainersInput();
	properties.containers.principal = `${properties.containers.principal} mymaps-dialog-container`;
	properties.fullscreen = true;
	properties.buttons = [];
	// X cancels the in-flight fetch (aborts the controller) before closing.
	properties.icons = [{ type: 'close', action: cancelFetch }];
	displayFullMessage(properties);
}

function hideFetchingDialog(): void {
	_fetchController = null;
	closeMessage();
}

function cancelFetch(): void {
	_fetchController?.abort();
	_fetchController = null;
	closeMessage();
}

function isAbortError(error: unknown): boolean {
	return (error as Error)?.name === 'AbortError';
}

/**
 * Ask the user to pick an exported .kml / .kmz file. Resolves with the KML
 * text, or null when the user cancels. Used as the fallback when the worker
 * proxy path fails (map not public / network) or no `mid` is available.
 */
function promptUpload(mid: string): Promise<string | null> {
	return new Promise((resolve) => {
		_uploadResolve = resolve;
		const properties = cloneObject(MESSAGE_PROPERTIES);
		properties.title = translate('mymapsImport.title');
		properties.content = getUploadHTML(mid);
		properties.containers = getContainersInput();
		properties.containers.principal = `${properties.containers.principal} mymaps-dialog-container`;
		properties.fullscreen = true;
		// The X and the Cancel button both resolve(null) (see cancelUpload).
		properties.icons = [{ type: 'close', action: cancelUpload }];
		properties.buttons = [{ type: 'cancel', action: cancelUpload }];
		displayFullMessage(properties);
		wireUploadInput();
	});
}

function getUploadHTML(mid: string): string {
	return `
	<div class="mymaps-dialog">
		<p class="mymaps-dialog-message">${escapeHtml(translate('mymapsImport.fetchFailed'))}</p>
		${getUploadHintHTML(mid)}
		<input type="file" id="mymaps-file-input" accept=".kml,.kmz" style="display: none;" />
		<div class="mymaps-upload-actions">
			<button type="button" class="btn btn-theme btn-format" data-action="mymaps-upload">
				${escapeHtml(translate('mymapsImport.upload'))}
			</button>
		</div>
	</div>`;
}

/**
 * Hint line for the upload dialog. When the map's `mid` is known, offers a
 * manual download of the KML/KMZ straight from Google
 * (`https://www.google.com/maps/d/kml?mid=<MID>&forcekml=1`) so the user
 * doesn't have to go through ⋮ → Export — the link only wraps "clicking
 * here". Falls back to the generic export hint when no `mid` is available
 * (no My Maps link set).
 */
function getUploadHintHTML(mid: string): string {
	if (!mid) {
		return `<p class="mymaps-dialog-message mymaps-dialog-message--hint">${escapeHtml(
			translate('mymapsImport.uploadHint'),
		)}</p>`;
	}
	return `<p class="mymaps-dialog-message mymaps-dialog-message--hint">${escapeHtml(
		translate('mymapsImport.downloadHintBefore'),
	)}<a class="mymaps-download-link" href="${escapeAttr(
		`https://www.google.com/maps/d/kml?mid=${encodeURIComponent(mid)}&forcekml=1`,
	)}" target="_blank" rel="noopener noreferrer">${escapeHtml(
		translate('mymapsImport.downloadHintLink'),
	)}</a>.</p>`;
}

function wireUploadInput(): void {
	const input = getID<HTMLInputElement>('mymaps-file-input');
	if (!input) return;
	input.addEventListener('change', async () => {
		const file = input.files?.[0];
		if (!file) return;
		const resolve = _uploadResolve;
		_uploadResolve = null;
		try {
			const kml = await readKmlFromFile(file);
			closeMessage();
			resolve?.(kml);
		} catch (error) {
			closeMessage();
			displayError(
				error instanceof Error
					? error
					: new Error(translate('mymapsImport.errors.invalidKml')),
				false,
				false,
			);
			resolve?.(null);
		}
	});
}

function cancelUpload(): void {
	const resolve = _uploadResolve;
	_uploadResolve = null;
	closeMessage();
	resolve?.(null);
}

/** Pull the `mid` param out of a My Maps viewer URL ("" when absent). */
function extractMid(url: string): string {
	if (!url) return '';
	try {
		return new URL(url).searchParams.get('mid') ?? '';
	} catch {
		return '';
	}
}

// ------------------------------------------------------------------
// Review dialog
// ------------------------------------------------------------------

function renderReview(): void {
	const properties = cloneObject(MESSAGE_PROPERTIES);
	// The "Add" card always imports unused placemarks (re-import filtering), so
	// the review keeps the plain "Import from My Maps" title (the reimport
	// summary below still reads "Found N new placemark(s)").
	properties.title = translate('mymapsImport.title');
	properties.containers = getContainersInput();
	properties.containers.principal = `${properties.containers.principal} mymaps-dialog-container`;
	properties.fullscreen = true;
	properties.buttons = [];
	properties.content = getReviewHTML();
	displayFullMessage(properties);
	wireReview();
}

function getReviewHTML(): string {
	const canEnrich = !_enriched && (PLACES_API_ENABLED || GMAPS_SCRAPER_ENABLED) && !_enriching;
	const skipped = _drafts.filter((d) => d.include && !d.category).length;
	const unmappedCount = _drafts.filter((d) => !d.category).length;
	// Mapped rows first, then the ones we couldn't auto-map grouped under a
	// heading so the user can assign each a category or leave it unchecked to
	// discard (see §5 P4 — "unassigned" handling).
	const mappedRows = _drafts.map((d, i) => (d.category ? getRowHTML(d, i) : '')).join('');
	const unmappedRows = _drafts.map((d, i) => (!d.category ? getRowHTML(d, i) : '')).join('');
	return `
	<div class="mymaps-dialog">
		<p class="mymaps-dialog-summary">${escapeHtml(
			translate(
				_reimportMode ? 'mymapsImport.reimportSummary' : 'mymapsImport.summary',
				{ count: String(_drafts.length) },
			),
		)}</p>
		${_enriching ? `<p class="mymaps-dialog-progress" id="mymaps-progress">${escapeHtml(translate('mymapsImport.enriching', { done: '0', total: String(_drafts.length) }))}</p>` : ''}
		<div class="mymaps-list" id="mymaps-list">
			${mappedRows}
			${unmappedCount > 0
				? `<div class="mymaps-unmapped-heading" id="mymaps-unmapped-heading">${escapeHtml(
						translate('mymapsImport.unmapped', { count: String(unmappedCount) }),
					)}</div>${unmappedRows}`
				: ''}
		</div>
		<p class="mymaps-dialog-hint" id="mymaps-skip-hint" ${skipped > 0 ? '' : 'style="display: none;"'}>${escapeHtml(
			translate('mymapsImport.skipUncategorized', { count: String(skipped) }),
		)}</p>
		<div class="mymaps-footer">
			${canEnrich ? `<button type="button" class="btn btn-basic btn-format" data-action="mymaps-enrich">${escapeHtml(translate('mymapsImport.enrich'))}</button>` : ''}
			<button type="button" id="mymaps-import-confirm" class="btn btn-theme btn-format" data-action="mymaps-import-confirm" ${_enriching ? 'disabled' : ''}>${escapeHtml(
				translate('mymapsImport.importAction', { count: String(countImportable()) }),
			)}</button>
		</div>
	</div>`;
}

function getRowHTML(draft: MyMapsDraft, index: number): string {
	const status = getStatus(draft);
	const unmapped = !draft.category;
	// Re-import: a placemark whose name already exists on the destination is
	// shown for context but disabled — checkbox stays off and the category
	// can't be changed, so it can never be imported again.
	const existing = isExistingDraft(draft);
	const disabled = _enriching || existing;
	return `
	<div class="mymaps-row ${unmapped ? 'mymaps-row--unmapped' : ''} ${existing ? 'mymaps-row--existing' : ''}" data-index="${index}">
		<label class="mymaps-row-include">
			<input type="checkbox" data-action="mymaps-toggle" data-index="${index}" ${draft.include && !existing ? 'checked' : ''} ${disabled ? 'disabled' : ''} />
		</label>
		<span class="mymaps-row-name" title="${escapeHtml(draft.map || buildMapsCoordinateLink(draft.lat, draft.lng))}">${escapeHtml(draft.name)}</span>
		${unmapped ? `<span class="mymaps-row-badge mymaps-row-badge--unassigned">${escapeHtml(translate('mymapsImport.unassigned'))}</span>` : ''}
		${existing ? `<span class="mymaps-row-badge mymaps-row-badge--existing">${escapeHtml(translate('mymapsImport.alreadyAdded'))}</span>` : ''}
		<select class="mymaps-row-category" data-index="${index}" ${disabled ? 'disabled' : ''}>
			<option value="">${escapeHtml(translate('mymapsImport.unassigned'))}</option>
			${IMPORTABLE_CATEGORIES.map(
				(cat) =>
					`<option value="${cat}" ${draft.category === cat ? 'selected' : ''}>${escapeHtml(
						translate(`destination.${cat}.title`),
					)}</option>`,
			).join('')}
		</select>
		${status ? `<span class="mymaps-row-status mymaps-row-status--${status.key}">${escapeHtml(status.label)}</span>` : ''}
	</div>`;
}

/** Whether the draft's name already matches an entry on the destination (re-import). */
function isExistingDraft(draft: MyMapsDraft): boolean {
	return _existingNames.has(normalizeName(draft.name));
}

function getStatus(draft: MyMapsDraft): { key: string; label: string } | null {
	if (draft.placeId) return { key: 'resolved', label: translate('mymapsImport.status.resolved') };
	if (_enriched) return { key: 'failed', label: translate('mymapsImport.status.failed') };
	// Pre-enrichment every placemark is just a coordinate pin — showing
	// "Coordinate link" on every row is noise, so no badge until there's a
	// resolution outcome to communicate.
	return null;
}

/** Number of drafts the Import button would actually write (included + categorized). */
function countImportable(): number {
	return _drafts.filter((d) => d.include && d.category).length;
}

/** Keep the Import button + skip hint in sync with checkbox/category edits. */
function updateConfirmLabel(): void {
	const button = getID<HTMLButtonElement>('mymaps-import-confirm');
	if (button && !button.disabled) {
		button.textContent = translate('mymapsImport.importAction', {
			count: String(countImportable()),
		});
	}
	const hint = getID<HTMLElement>('mymaps-skip-hint');
	if (hint) {
		const skipped = _drafts.filter((d) => d.include && !d.category).length;
		hint.style.display = skipped > 0 ? '' : 'none';
		hint.textContent = translate('mymapsImport.skipUncategorized', { count: String(skipped) });
	}
}

function wireReview(): void {
	// Category <select> edits update the live draft (change, not click).
	document.querySelectorAll<HTMLSelectElement>('.mymaps-row-category').forEach((select) => {
		select.addEventListener('change', () => {
			// Already-on-destination rows are disabled in the DOM; guard anyway
			// so a stale handler can never make one importable.
			if (select.closest('.mymaps-row')?.classList.contains('mymaps-row--existing')) return;
			const index = Number(select.getAttribute('data-index'));
			const draft = _drafts[index];
			if (!draft) return;
			const wasUncategorized = !draft.category;
			draft.category = select.value || null;
			// Picking a category for an unmapped placemark = intent to import it →
			// auto-check the row so it counts toward the Import button (and the
			// user can still uncheck to discard instead).
			if (wasUncategorized && draft.category && !draft.include) {
				draft.include = true;
				const checkbox = select
					.closest('.mymaps-row')
					?.querySelector<HTMLInputElement>('input[type="checkbox"]');
				if (checkbox) checkbox.checked = true;
			}
			updateConfirmLabel();
		});
	});
}

// ------------------------------------------------------------------
// Enrichment (optional, user-approved — decision #3)
// ------------------------------------------------------------------

async function runEnrichment(): Promise<void> {
	if (_enriching || _busy) return;
	const importable = _drafts.filter((d) => d.include && d.category);
	if (importable.length === 0) return;

	_enriching = true;
	// Re-render in a "resolving" state (progress line, disabled controls).
	renderReview();

	const destinationTitle = (getID<HTMLInputElement>('title')?.value ?? '').trim();
	try {
		const resolved = await resolveMyMapsDrafts(_drafts, {
			destinationTitle,
			onProgress: (done, total) => {
				const el = getID<HTMLElement>('mymaps-progress');
				if (el) {
					el.textContent = translate('mymapsImport.enriching', {
						done: String(done),
						total: String(total),
					});
				}
			},
		});
		_drafts = resolved;
		_enriched = true;
	} catch (error) {
		console.error('[mymaps-import] Enrichment failed', error);
	} finally {
		_enriching = false;
		// Re-render only when the review dialog is still open (the user may
		// have closed it mid-enrichment).
		if (getID('mymaps-list')) renderReview();
	}
}

// ------------------------------------------------------------------
// Conflict detection + write
// ------------------------------------------------------------------

interface MyMapsConflict {
	/** Index into `_drafts` (matches the review row). */
	index: number;
	category: string;
	name: string;
	existingId: string;
	existingName: string;
	viaName: boolean;
}

type ConflictChoice = 'keep' | 'skip' | 'replace';

/** Per-draft write decision (from the conflict dialog, keyed by draft index). */
type DecisionMap = Map<number, { choice: ConflictChoice; existingId?: string }>;

/**
 * Find drafts whose name or Maps link collides with an existing entry in the
 * same category (decision #5). One conflict per draft — enough to ask.
 */
function detectConflicts(indexes: number[]): MyMapsConflict[] {
	const conflicts: MyMapsConflict[] = [];
	const norm = (s: string) =>
		(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

	for (const index of indexes) {
		const draft = _drafts[index];
		const category = draft.category;
		if (!category) continue;
		const existing: Record<string, any> = FIRESTORE_DESTINATIONS_DATA?.[category] || {};
		const draftName = norm(draft.name);
		const draftMap = norm(draft.map || buildMapsCoordinateLink(draft.lat, draft.lng));

		for (const [existingId, rawEntry] of Object.entries(existing)) {
			const entry = rawEntry as any;
			const viaName = Boolean(draftName && norm(entry?.name) === draftName);
			const viaLink = Boolean(draftMap && norm(entry?.map) === draftMap);
			if (viaName || viaLink) {
				conflicts.push({
					index,
					category,
					name: draft.name,
					existingId,
					existingName: entry?.name || existingId,
					viaName,
				});
				break;
			}
		}
	}
	return conflicts;
}

async function handleImportConfirm(): Promise<void> {
	if (_busy || _enriching) return;

	const indexes = _drafts
		.map((d, i) => (d.include && d.category ? i : -1))
		.filter((i) => i >= 0);
	if (indexes.length === 0) {
		openToast(translate('mymapsImport.emptySelection'));
		return;
	}

	// Conflict pass (decision #5) — batch every collision into one dialog.
	const conflicts = detectConflicts(indexes);
	let decisions: DecisionMap = new Map();
	if (conflicts.length > 0) {
		const resolved = await promptConflicts(conflicts);
		if (!resolved) return; // user cancelled
		decisions = resolved;
	}

	_busy = true;
	try {
		// Close whichever dialog is showing (review or conflict) before staging.
		closeMessage();
		const imported = await stageImports(decisions);
		await refreshBulkButton();
		openToast(translate('mymapsImport.staged', { count: String(imported) }));
	} catch (error) {
		console.error('[mymaps-import] Import stage failed', error);
		displayError(
			error instanceof Error ? error : new Error(translate('placesApi.apply.error')),
			false,
			false,
		);
	} finally {
		_busy = false;
	}
}

/**
 * Stage the included drafts into the edit page (plan §5 P4, staged variant) —
 * the in-memory pending data (`FIRESTORE_DESTINATIONS_NEW_DATA`) plus the live
 * edit form cards. NO direct Firestore write: per the edit page's convention
 * (same as the Places enrich/refresh applies), the Save button persists
 * everything. Handles the per-conflict decisions: skip / replace (keep the
 * existing id) / keep both. Returns the number of entries staged.
 */
async function stageImports(decisions: DecisionMap): Promise<number> {
	const usedIds = new Set<string>();
	for (const category of IMPORTABLE_CATEGORIES) {
		for (const id of Object.keys(FIRESTORE_DESTINATIONS_DATA?.[category] || {})) {
			usedIds.add(id);
		}
	}

	const newData = FIRESTORE_DESTINATIONS_NEW_DATA ?? {};
	// Categories that actually receive at least one entry this run (only
	// staged ones — conflict "skip" decisions don't count).
	const touchedCategories = new Set<string>();
	let imported = 0;

	for (let i = 0; i < _drafts.length; i++) {
		const draft = _drafts[i];
		if (!draft.include || !draft.category) continue;

		const decision = decisions.get(i);
		if (decision?.choice === 'skip') continue;

		const category = draft.category;
		const item = buildMyMapsEntry(draft);
		let id: string;
		if (decision?.choice === 'replace' && decision.existingId) {
			id = decision.existingId;
			// Preserve trip-travel enrichment when replacing an existing entry.
			const existingEntry = FIRESTORE_DESTINATIONS_DATA?.[category]?.[id];
			const existingJ = findJFromID(id, category);
			const existingTravel = existingJ
				? getEntryTripTravel(category, existingJ, existingEntry?.tripTravel)
				: existingEntry?.tripTravel || {};
			if (Object.keys(existingTravel).length) {
				item.tripTravel = existingTravel;
			}
		} else {
			id = getRandomID({ pool: [...usedIds] });
			usedIds.add(id);
		}

		// Stage into the pending data (buildDestinationObject rebuilds NEW_DATA
		// from the form, but keeping it in sync here preserves placeAPI and makes
		// the staged entries visible to the bulk-item collectors / conflict pass).
		if (!newData[category]) newData[category] = {};
		newData[category][id] = item;

		// Add (new) or refresh (replace) the live edit form card — the DOM is
		// what the Save button reads, so the entry persists on Save.
		let j = findJFromID(id, category);
		if (j === 0) {
			addDestination(category);
			j = getLastUnorderedJ(`${category}-box`);
		}
		addDestinationHTML(category, j, { ...item, id });
		setDescription(category, j, item.description);
		updateDescriptionButtonLabel(category, j);

		touchedCategories.add(category);
		imported++;
	}

	// A My Maps import may target a category whose module is currently
	// disabled (its section hidden on the edit page). Auto-enable it in the
	// form (checkbox + section) and the pending data (`modules.{category}: true`
	// — buildDestinationObject reads the checkbox, so Save persists it), so the
	// imported entries are immediately visible and manageable. Only staged when
	// the stored doc has the module off; enabled categories are untouched.
	for (const category of touchedCategories) {
		if (FIRESTORE_DESTINATIONS_DATA?.modules?.[category] !== true) {
			const checkbox = getID<HTMLInputElement>(`${category}-enabled`);
			if (checkbox && !checkbox.checked) {
				checkbox.checked = true;
				const content = getID<HTMLElement>(`${category}-enabled-content`);
				if (content) content.style.display = 'block';
				const addBox = getID<HTMLElement>(`${category}-add-box`);
				if (addBox) addBox.style.display = 'block';
			}
			if (!newData.modules) newData.modules = {};
			newData.modules[category] = true;
		}
	}

	// Mark the destination as having completed a My Maps import (plan P5) so
	// the bulk options hide "Import from My Maps" and offer "Re-import from My
	// Maps" instead. Staged into NEW_DATA only (buildDestinationObject preserves
	// it, so Save persists it); DATA stays untouched so the diff detects it.
	// Only marked when at least one entry was actually imported.
	if (imported > 0) {
		newData.myMapsImported = true;
	}

	buildRegionSelects();
	return imported;
}

// ------------------------------------------------------------------
// Conflict dialog
// ------------------------------------------------------------------

/**
 * Show every conflict in one dialog, each with a per-item choice
 * (keep both / skip / replace — default keep). Resolves with the decisions
 * map, or null when the user cancels.
 */
function promptConflicts(conflicts: MyMapsConflict[]): Promise<DecisionMap | null> {
	return new Promise((resolve) => {
		const properties = cloneObject(MESSAGE_PROPERTIES);
		properties.title = translate('mymapsImport.conflicts.title');
		properties.content = getConflictsHTML(conflicts);
		properties.containers = getContainersInput();
		properties.containers.principal = `${properties.containers.principal} mymaps-dialog-container`;
		properties.fullscreen = true;
		// No X close button — only Cancel (back to review) and Confirm resolve the
		// promise, so the awaited flow never hangs on a bare close.
		properties.closeButton = false;
		properties.buttons = [
			{
				type: 'cancel',
				action: () => {
					closeMessage();
					// Back to the review dialog so the user can adjust and retry.
					renderReview();
					resolve(null);
				},
			},
			{
				type: 'confirm',
				// Read the per-item choices; the caller (handleImportConfirm)
				// closes this dialog right before the write.
				action: () => resolve(readConflictDecisions(conflicts)),
			},
		];
		displayFullMessage(properties);
	});
}

function getConflictsHTML(conflicts: MyMapsConflict[]): string {
	const rows = conflicts
		.map((conflict) => {
			const categoryLabel = translate(`destination.${conflict.category}.title`);
			return `
			<div class="mymaps-conflict" data-index="${conflict.index}">
				<p class="mymaps-conflict-text">
					<strong>${escapeHtml(conflict.name)}</strong>
					<span class="mymaps-conflict-meta">· ${escapeHtml(categoryLabel)}</span>
				</p>
				<select class="mymaps-conflict-choice" data-index="${conflict.index}">
					<option value="keep">${escapeHtml(translate('mymapsImport.conflicts.keep'))}</option>
					<option value="skip">${escapeHtml(translate('mymapsImport.conflicts.skip'))}</option>
					<option value="replace">${escapeHtml(translate('mymapsImport.conflicts.replace'))}</option>
				</select>
			</div>`;
		})
		.join('');

	return `
	<div class="mymaps-dialog">
		<p class="mymaps-dialog-message">${escapeHtml(translate('mymapsImport.conflicts.message'))}</p>
		<div class="mymaps-conflict-list">${rows}</div>
	</div>`;
}

function readConflictDecisions(conflicts: MyMapsConflict[]): DecisionMap {
	const decisions: DecisionMap = new Map();
	document.querySelectorAll<HTMLSelectElement>('.mymaps-conflict-choice').forEach((select) => {
		const index = Number(select.getAttribute('data-index'));
		const conflict = conflicts.find((c) => c.index === index);
		if (!conflict) return;
		const choice = (select.value === 'skip' || select.value === 'replace' ? select.value : 'keep') as ConflictChoice;
		decisions.set(index, { choice, existingId: conflict.existingId });
	});
	return decisions;
}

// ------------------------------------------------------------------
// Post-stage button sync
// ------------------------------------------------------------------

/**
 * Keep the bulk "Update with Maps" button in sync after a staged import
 * (imported entries may be linked now). The import is STAGED, not persisted —
 * so we must NOT re-read the doc from Firestore, re-populate the form, or
 * reset the unsaved-changes baseline (the user still needs to hit Save).
 */
async function refreshBulkButton(): Promise<void> {
	try {
		const { refreshPlacesBulkButton } = await import('../edit-destination.js');
		refreshPlacesBulkButton();
	} catch {
		// Not on the edit page — nothing to refresh.
	}
}

// ------------------------------------------------------------------
// Actions + wiring
// ------------------------------------------------------------------

registerActions({
	'mymaps-upload': () => {
		getID<HTMLInputElement>('mymaps-file-input')?.click();
	},
	'mymaps-toggle': (target) => {
		const el = target as HTMLInputElement;
		const index = Number(el.getAttribute('data-index'));
		if (_drafts[index]) _drafts[index].include = el.checked;
		updateConfirmLabel();
	},
	'mymaps-enrich': () => {
		void runEnrichment();
	},
	'mymaps-import-confirm': () => {
		void handleImportConfirm();
	},
});

// ------------------------------------------------------------------
// HTML escaping helper (local copy, same pattern as the places modules)
// ------------------------------------------------------------------

function escapeHtml(value: string): string {
	const div = document.createElement('div');
	div.textContent = value;
	return div.innerHTML;
}

/** Escape for use inside a double-quoted HTML attribute value. */
function escapeAttr(value: string): string {
	return escapeHtml(value).replace(/"/g, '&quot;');
}
