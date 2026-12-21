// ======= Entry Trip Travel (Edit Destination — per-entry accordion) =======
// Renders the trip-travel editor inside each destination entry accordion:
//  - one block per destination association (trip title + accommodation);
//  - with 2+ associations the block starts collapsed behind a "Trip travel (N)"
//    toggle (resolved decision 1); with a single association it renders directly;
//  - each block has repeatable rows (distance value + unit, duration in minutes,
//    transport method, remove) plus an "Add duration" button.
// Reads/writes `entry.tripTravel[linkId]`. See
// docs/implementation-plans/20261219-enriched-destination-data.md (P2).

import { translate } from '../../../i18n/translation.js';
import type { DestinationTripLink, TravelOption } from '../../../models/schema.js';
import {
	DISTANCE_UNITS,
	isDistanceUnit,
	isTravelTransport,
	normalizeTravelOption,
	TRAVEL_TRANSPORTS,
} from '../../../models/trip-travel.model.js';
import { getID } from '../../../utils/dom.js';
import { getAssociationList } from './associated-trips.js';

interface RawTravelRow {
	distance: string;
	unit: string;
	duration: string;
	transport: string;
}

/** Entry key (`${category}-${j}`) → linkId → raw rows (DOM source of truth between renders). */
const ENTRY_ROWS: Record<string, Record<string, RawTravelRow[]>> = {};
/** Entry key → category + j (to re-render after association changes). */
const ENTRY_META: Record<string, { category: string; j: number }> = {};
/** Explicit associations for editors outside the edit-destination page (e.g. the inline dialog). */
const ENTRY_ASSOCIATIONS: Record<string, DestinationTripLink[]> = {};
/** Collapse state for entries with 2+ associations (default: collapsed). */
const EXPANDED: Record<string, boolean> = {};
let LISTENERS_BOUND = false;

// ======= Public API =======

/**
 * Prepares the trip-travel editor for one destination entry: appends the
 * container to its accordion body, loads stored travel data (when given) and
 * renders the current associations. Called from every `add*()` template and
 * from `addDestinationHTML()` (existing entries).
 */
export function initEntryTripTravel(
	category: string,
	j: number,
	item?: { tripTravel?: Record<string, TravelOption[]> } | null,
	associations?: DestinationTripLink[],
): void {
	const key = `${category}-${j}`;
	ENTRY_META[key] = { category, j };
	if (Array.isArray(associations)) {
		ENTRY_ASSOCIATIONS[key] = associations.map((link) => ({ ...link }));
	}
	if (item) {
		ENTRY_ROWS[key] = normalizeEntryRows(item.tripTravel);
	} else if (!ENTRY_ROWS[key]) {
		ENTRY_ROWS[key] = {};
	}

	let container = getID<HTMLElement>(`${category}-trip-travel-${j}`);
	if (!container) {
		const body = document.querySelector<HTMLElement>(`#collapse-${category}-${j} .accordion-body`);
		if (!body) return;
		container = document.createElement('div');
		container.id = `${category}-trip-travel-${j}`;
		container.className = 'trip-travel-section';
		container.style.display = 'none';
		body.appendChild(container);
	}
	container.dataset.category = category;
	container.dataset.index = String(j);

	ensureListeners();
	renderEntry(category, j);
}

/**
 * Reads the entry's travel rows from the DOM into `Record<linkId, TravelOption[]>`.
 * Invalid/incomplete rows are dropped; keys for links not present in the current
 * association UI are preserved from `existing` (stale links stay until the
 * cleanup checkbox in Basic information removes them — P1).
 */
export function getEntryTripTravel(
	category: string,
	j: number,
	existing?: Record<string, TravelOption[]> | null,
): Record<string, TravelOption[]> {
	const result: Record<string, TravelOption[]> = {};
	const associations = getEntryAssociations(`${category}-${j}`);
	const associationIds = new Set(associations.map((link) => link.id));

	if (existing && typeof existing === 'object') {
		for (const [linkId, options] of Object.entries(existing)) {
			if (associationIds.has(linkId) || !Array.isArray(options)) continue;
			const valid = options
				.map((option) => normalizeTravelOption(option))
				.filter((option): option is TravelOption => option !== null);
			if (valid.length) result[linkId] = valid;
		}
	}

	if (!associations.length) return result;

	const container = getID<HTMLElement>(`${category}-trip-travel-${j}`);
	if (!container) return result;

	for (const group of Array.from(container.querySelectorAll<HTMLElement>('.trip-travel-group'))) {
		const linkId = group.dataset.linkId || '';
		if (!linkId) continue;
		const options: TravelOption[] = [];
		for (const row of Array.from(group.querySelectorAll<HTMLElement>('.trip-travel-row'))) {
			const rawDistance =
				row.querySelector<HTMLInputElement>('.trip-travel-distance-value')?.value?.trim() || '';
			const rawDuration =
				row.querySelector<HTMLInputElement>('.trip-travel-duration')?.value?.trim() || '';
			if (rawDistance === '' && rawDuration === '') continue;
			const unit = row.querySelector<HTMLSelectElement>('.trip-travel-distance-unit')?.value;
			const transport = row.querySelector<HTMLSelectElement>('.trip-travel-transport')?.value;
			const option = normalizeTravelOption({
				transport,
				durationMinutes: rawDuration === '' ? NaN : Number(rawDuration),
				distance: { value: rawDistance === '' ? NaN : Number(rawDistance), unit },
			});
			if (option) options.push(option);
		}
		if (options.length) result[linkId] = options;
	}

	return result;
}

/**
 * Re-renders every entry's trip-travel block after the association list or the
 * selected accommodation changed (basic-information block). Keeps rows the
 * user already typed (even incomplete ones).
 */
export function renderAllEntryTripTravel(): void {
	for (const key of Object.keys(ENTRY_META)) {
		const { category, j } = ENTRY_META[key];
		if (!getID(`${category}-trip-travel-${j}`)) continue;
		captureEntryRowsFromDOM(category, j);
		renderEntry(category, j);
	}
}

// ======= Rendering =======

function renderEntry(category: string, j: number): void {
	const key = `${category}-${j}`;
	const container = getID<HTMLElement>(`${category}-trip-travel-${j}`);
	if (!container) return;

	const associations = getEntryAssociations(key);
	if (!associations.length) {
		container.style.display = 'none';
		container.innerHTML = '';
		return;
	}

	const data = ENTRY_ROWS[key] || {};
	const multi = associations.length > 1;
	const expanded = multi ? EXPANDED[key] === true : true;

	container.style.display = '';
	if (multi) {
		container.innerHTML = `
			<button type="button" class="trip-travel-toggle${expanded ? ' is-expanded' : ''}"
				data-trip-travel-action="toggle" aria-expanded="${expanded}">
				<i class="iconify" data-icon="material-symbols:expand-more"></i>
				<span>${escapeHtml(
					translate('destination.tripTravel.titleCount', { count: String(associations.length) }),
				)}</span>
			</button>
			<div class="trip-travel-groups" style="display: ${expanded ? 'block' : 'none'};">
				${associations.map((link) => getGroupHTML(link, data[link.id])).join('')}
			</div>`;
	} else {
		container.innerHTML = getGroupHTML(associations[0], data[associations[0].id]);
	}
}

function getGroupHTML(link: DestinationTripLink, rows?: RawTravelRow[]): string {
	const title = escapeHtml(link.tripTitle || link.tripId);
	const accommodation = escapeHtml(
		(link.accommodationName || '').trim() || translate('destination.tripTravel.noAccommodation'),
	);
	const rowList = rows?.length ? rows : [getBlankRow()];
	const rowsHTML = rowList.map((row) => getRowHTML(link.id, row)).join('');

	return `
		<div class="trip-travel-group" data-link-id="${escapeAttr(link.id)}">
			<div class="trip-travel-group-header">
				<span class="trip-travel-group-title">${title}</span>
				<span class="trip-travel-group-sep" aria-hidden="true">•</span>
				<span class="trip-travel-group-accommodation">${accommodation}</span>
			</div>
			<div class="trip-travel-rows">${rowsHTML}</div>
			<button type="button" class="btn btn-basic btn-sm trip-travel-add" data-trip-travel-action="add">
				<span aria-hidden="true">+</span>
				<span>${escapeHtml(translate('destination.tripTravel.add'))}</span>
			</button>
		</div>`;
}

function getRowHTML(linkId: string, row: RawTravelRow | null): string {
	const data = row || getBlankRow();
	const distanceLabel = escapeAttr(translate('destination.tripTravel.distance'));
	const durationLabel = escapeAttr(translate('destination.tripTravel.durationLabel'));
	const transportLabel = escapeAttr(translate('destination.tripTravel.transportLabel'));
	const removeLabel = escapeAttr(translate('destination.tripTravel.remove'));

	return `
		<div class="trip-travel-row" data-link-id="${escapeAttr(linkId)}">
			<div class="trip-travel-distance">
				<input type="number" min="0" step="any" inputmode="decimal"
					class="trip-travel-distance-value" value="${escapeAttr(data.distance)}"
					placeholder="${distanceLabel}" aria-label="${distanceLabel}" />
				<select class="trip-travel-distance-unit"
					aria-label="${escapeAttr(translate('destination.tripTravel.distanceUnit'))}">
					${getUnitOptionsHTML(data.unit)}
				</select>
			</div>
			<input type="number" min="0" step="1" inputmode="numeric"
				class="trip-travel-duration" value="${escapeAttr(data.duration)}"
				placeholder="${durationLabel}" aria-label="${durationLabel}" />
			<select class="trip-travel-transport" aria-label="${transportLabel}">
				${getTransportOptionsHTML(data.transport)}
			</select>
			<button type="button" class="trip-travel-remove" data-trip-travel-action="remove"
				title="${removeLabel}" aria-label="${removeLabel}">
				<i class="iconify" data-icon="material-symbols:delete-outline-rounded"></i>
			</button>
		</div>`;
}

function getUnitOptionsHTML(selected: string): string {
	const value = isDistanceUnit(selected) ? selected : DISTANCE_UNITS[0];
	return DISTANCE_UNITS.map(
		(unit) => `<option value="${unit}"${unit === value ? ' selected' : ''}>${unit}</option>`,
	).join('');
}

function getTransportOptionsHTML(selected: string): string {
	const value = isTravelTransport(selected) ? selected : TRAVEL_TRANSPORTS[0];
	return TRAVEL_TRANSPORTS.map((transport) => {
		const label = translate(`destination.tripTravel.transport.${transport}`);
		return `<option value="${transport}"${transport === value ? ' selected' : ''}>${escapeHtml(label)}</option>`;
	}).join('');
}

function getBlankRow(): RawTravelRow {
	return {
		distance: '',
		unit: DISTANCE_UNITS[0],
		duration: '',
		transport: TRAVEL_TRANSPORTS[0],
	};
}

// ======= Interaction =======

function ensureListeners(): void {
	if (LISTENERS_BOUND) return;
	LISTENERS_BOUND = true;
	document.addEventListener('click', onDocumentClick);
	document.addEventListener('destination:associatedTripsChanged', renderAllEntryTripTravel);
}

function onDocumentClick(event: MouseEvent): void {
	const target = (event.target as Element | null)?.closest?.(
		'[data-trip-travel-action]',
	) as HTMLElement | null;
	if (!target) return;

	const section = target.closest<HTMLElement>('.trip-travel-section');
	if (!section) return;
	const category = section.dataset.category || '';
	const j = Number(section.dataset.index);
	if (!category || !Number.isInteger(j)) return;

	const action = target.dataset.tripTravelAction;
	if (action === 'toggle') {
		onToggle(category, j);
	} else if (action === 'add') {
		const group = target.closest<HTMLElement>('.trip-travel-group');
		const rows = group?.querySelector<HTMLElement>('.trip-travel-rows');
		if (!rows) return;
		rows.insertAdjacentHTML('beforeend', getRowHTML(group?.dataset.linkId || '', null));
		rows.querySelector<HTMLInputElement>(
			'.trip-travel-row:last-child .trip-travel-distance-value',
		)?.focus();
	} else if (action === 'remove') {
		target.closest<HTMLElement>('.trip-travel-row')?.remove();
	}
}

function onToggle(category: string, j: number): void {
	const key = `${category}-${j}`;
	captureEntryRowsFromDOM(category, j);
	EXPANDED[key] = !EXPANDED[key];
	renderEntry(category, j);
}

// ======= Helpers =======

function getEntryAssociations(key: string): DestinationTripLink[] {
	return ENTRY_ASSOCIATIONS[key] ?? getAssociationList();
}

function captureEntryRowsFromDOM(category: string, j: number): void {
	const key = `${category}-${j}`;
	const container = getID<HTMLElement>(`${category}-trip-travel-${j}`);
	if (!container) return;
	const groups = Array.from(container.querySelectorAll<HTMLElement>('.trip-travel-group'));
	// Nothing rendered yet (no associations) — keep the stored rows so they
	// reappear when an association is selected.
	if (!groups.length) return;
	const rowsByLink: Record<string, RawTravelRow[]> = {};
	for (const group of groups) {
		const linkId = group.dataset.linkId || '';
		if (!linkId) continue;
		rowsByLink[linkId] = Array.from(
			group.querySelectorAll<HTMLElement>('.trip-travel-row'),
		).map((row) => ({
				distance: row.querySelector<HTMLInputElement>('.trip-travel-distance-value')?.value || '',
				unit:
					row.querySelector<HTMLSelectElement>('.trip-travel-distance-unit')?.value ||
					DISTANCE_UNITS[0],
				duration: row.querySelector<HTMLInputElement>('.trip-travel-duration')?.value || '',
				transport:
					row.querySelector<HTMLSelectElement>('.trip-travel-transport')?.value ||
					TRAVEL_TRANSPORTS[0],
			}));
	}
	ENTRY_ROWS[key] = rowsByLink;
}

function normalizeEntryRows(rawMap: unknown): Record<string, RawTravelRow[]> {
	const rowsByLink: Record<string, RawTravelRow[]> = {};
	if (!rawMap || typeof rawMap !== 'object') return rowsByLink;
	for (const [linkId, options] of Object.entries(rawMap as Record<string, unknown>)) {
		if (!linkId || !Array.isArray(options)) continue;
		const valid = (options as unknown[])
			.map((option) => normalizeTravelOption(option))
			.filter((option): option is TravelOption => option !== null);
		if (!valid.length) continue;
		rowsByLink[linkId] = valid.map((option) => ({
			distance: String(option.distance.value),
			unit: option.distance.unit,
			duration: String(option.durationMinutes),
			transport: option.transport,
		}));
	}
	return rowsByLink;
}

function escapeHtml(value: string): string {
	return String(value)
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function escapeAttr(value: string): string {
	return escapeHtml(value).replace(/'/g, '&#39;');
}
