// ======= Destination Mount Component =======
// Pure render component for destination content. Shared by:
//   - destination.html (standalone bootstrap → mountDestination)
//   - view.html destination-detail lightbox (workstream D — dynamic import)
//
// Contract (see docs/implementation-plans/20260812-iframe-to-components.md):
//   - Never reads URL params, never touches window.parent, never reads/writes
//     localStorage, never creates page-level iframes.
//   - Renders into the provided container (clears it first).
//   - Returns a dispose function; safe to re-mount.

import { get, haveErrorFromGetRequest } from '../../data/firebase/database.js';
import {
	DOCUMENT_ID,
	FIRESTORE_DESTINATIONS_DATA,
	setDocumentId,
	setFirestoreDestinationsData,
	setState,
} from '../../data/state.js';
import { translate } from '../../i18n/translation.js';
import { LazyGrid } from '../../ui/lazy-grid.js';
import { buildMyMapsEmbed } from '../../ui/mymaps-embed.js';
import { getErrorFromGetRequestMessage, getID } from '../../utils/dom.js';
import { stopLoadingScreen } from '../../utils/loading.js';
import { displayError } from '../../utils/messages.js';
import {
	ACTIVE_CATEGORY,
	getPlanned,
	hasCategoryContent,
	loadActiveCategory,
} from './categories.js';
import { adjustEditVisibility } from './edit-destination.js';
import { getDestinationCardHTML } from './support/card.js';
import { bindCardImageHandlers } from './support/card-media.js';
import { filter } from './support/sort-and-filter/filter.js';
import { sort } from './support/sort-and-filter/sort.js';
import { loadSortAndFilter, resetSortAndFilterCache } from './support/sort-and-filter/sort-and-filter.js';
import { getTripData, loadPlannedDestination, PLANNED_DESTINATION } from './support/trip.js';
import {
	loadTripTravelContext,
	refreshTripTravelContext,
} from './support/trip-travel.js';
import { loadDestinationVisibility } from './support/visibility.js';

export { ACTIVE_CATEGORY };
export var CONTENT = [];

/**
 * In-memory cache of destination documents fetched in this page session, keyed
 * by destination id. Lets a repeated mount (e.g. the view.html lightbox reopens
 * a destination already viewed, possibly after other destinations in between)
 * render from stored data instead of issuing another Firestore read.
 *
 * Scope & freshness: the cache lives only for the current page load (it resets
 * on reload) and only ever stores data from a *successful* read. It is kept up
 * to date by refreshDestination() after local writes, and can be dropped on
 * demand via invalidateDestinationCache(). Cross-device edits made while the
 * page stays open will surface on the next reload, which is the intended
 * trade-off of trading a network read for instant reopens.
 */
const DESTINATION_CACHE = new Map<string, any>();

/** Drop one cached destination document (e.g. right after a local write). */
export function invalidateDestinationCache(destinationId: string): void {
	if (destinationId) DESTINATION_CACHE.delete(destinationId);
}

export interface MountDestinationOptions {
	/** Destination document ID (required). */
	destinationId: string;
	/** Trip document ID (optional — drives planned destinations). */
	tripId?: string;
	/** Initial destination category (English id, e.g. 'restaurants'). */
	type?: string;
	/** Reserved for the view.html embedding flow (workstream D). */
	visibility?: string;
	/** Pre-loaded trip data — avoids a duplicate Firestore read when the host already has it. */
	data?: any;
}

/** The container currently being rendered into. Defaults to #content on the standalone page. */
let CONTAINER: HTMLElement | null = null;

/** Shared lazy card grid bound to the container + sentinel. */
let GRID: LazyGrid | null = null;

/** True when the sentinel was created dynamically (view.html lightbox path). */
let SENTINEL_CREATED = false;

/** Entry ids with a delete in flight — hidden from re-renders until it resolves. */
const PENDING_DELETES = new Set<string>();

/** Entry ids whose optimistic UI could not be saved (card shows "Unsaved changes"). */
const UNSAVED_IDS = new Set<string>();

function getContainer(): HTMLElement {
	return CONTAINER || getID('content');
}

export async function mountDestination(
	container: HTMLElement,
	opts: MountDestinationOptions,
): Promise<(() => void) | null> {
	CONTAINER = container;
	container.innerHTML = '';

	// The component is re-mounted on every view.html lightbox open, and that
	// host clears the DOM on close WITHOUT calling this mount's dispose — so a
	// leftover LazyGrid would stay bound to detached #content/#sentinel nodes
	// and the next mount would render into them (empty grid). Tear down any
	// grid from a previous mount so each mount binds a fresh LazyGrid to the
	// current container/sentinel. (In-page category tab switches call
	// loadDestinationByType directly and keep reusing the live grid.)
	if (GRID) {
		GRID.disconnect();
		GRID = null;
	}
	SENTINEL_CREATED = false;

	setDocumentId(opts.destinationId);

	if (!DOCUMENT_ID) {
		console.warn('[destination] Missing destinationId in opts:', opts);
		throw new Error(translate('messages.errors.missing_data') + ' (no destinationId)');
	}

	const path = `destinations/${DOCUMENT_ID}`;

	// Reopen fast-path: if this destination was fetched earlier in the page
	// session (same or another mount), reuse the stored document and skip the
	// Firestore read. The trip data still comes from opts.data when the host
	// (view.html lightbox) already has it, or a single read on the standalone
	// destination page. Only successful reads populate the cache.
	const cachedData = DESTINATION_CACHE.get(DOCUMENT_ID);

	let tripData: any;
	let destinosData: any;
	if (cachedData) {
		console.log('[destination] Using cached data for:', path);
		destinosData = cachedData;
		tripData = opts.data ? opts.data : await getTripData(opts.tripId);
	} else {
		console.log('[destination] Fetching:', path);
		[tripData, destinosData] = await Promise.all([
			opts.data ? Promise.resolve(opts.data) : getTripData(opts.tripId),
			get(path),
		]);
		if (destinosData) DESTINATION_CACHE.set(DOCUMENT_ID, destinosData);
	}

	// ── Access guard ──
	// If the Firestore read was denied (e.g. the user is unauthenticated and the
	// document isn't public), surface the proper access-denied message up front
	// and abort the load. Without this the page would proceed with `undefined`
	// data and crash mid-flow (e.g. `can't access property "currency" of
	// undefined`), only showing a generic error afterwards.
	if (haveErrorFromGetRequest() && !destinosData) {
		displayError(getErrorFromGetRequestMessage(), true);
		stopLoadingScreen();
		return null;
	}

	if (!destinosData) {
		console.warn('[destination] Document not found at path:', path);
		throw new Error(translate('messages.errors.missing_data') + ` (not found: ${path})`);
	}

	setFirestoreDestinationsData(destinosData);
	setState(tripData);

	loadPlannedDestination();
	loadTripTravelContext(opts.tripId);
	resetSortAndFilterCache();
	loadActiveCategory({ type: opts.type });

	await loadDestinationVisibility();

	if (ACTIVE_CATEGORY && hasCategoryContent(ACTIVE_CATEGORY)) {
		loadDestinationByType(ACTIVE_CATEGORY);
		return () => {
			GRID?.disconnect();
			GRID = null;
			if (SENTINEL_CREATED) {
				getID('destinations-grid-sentinel')?.remove();
				SENTINEL_CREATED = false;
			}
			container.innerHTML = '';
		};
	}

	// Nothing to render (brand-new destination or every module empty): show the
	// empty state instead of failing the whole page with a "missing data"
	// error. The hero (title + wallpaper) and the edit controls still load.
	renderEmptyState();
	stopLoadingScreen();
	return () => {
		container.innerHTML = '';
	};
}

/**
 * Content-area placeholder for a destination with no entries in any category.
 * Hides the grid controls that only make sense with cards (sort/filter, search,
 * lazy-grid sentinel) and mirrors the `myMaps` tab layout.
 */
function renderEmptyState() {
	const content = getContainer();
	// Reached from refreshDestination() too (last entry deleted): drop the
	// previous grid so it can't render into the now-empty container.
	GRID?.disconnect();
	GRID = null;
	CONTENT = [];
	content.classList = 'destination-empty';
	content.innerHTML = `<p>${translate('destination.empty')}</p>`;

	const filterSortContainer = getID('filter-sort-container');
	if (filterSortContainer) filterSortContainer.style.display = 'none';
	setSearchBarVisible(false);
	setSentinelVisible(false);
}

export function loadDestinationByType(activeCategory) {
	const content = getContainer();
	const filterSortContainer = getID('filter-sort-container');

	content.innerHTML = '';
	CONTENT = [];

	if (activeCategory === 'myMaps') {
		content.classList = 'map-content';
		if (loadMapDestination(FIRESTORE_DESTINATIONS_DATA?.myMaps)) {
			if (filterSortContainer) filterSortContainer.style.display = 'none';
			const addContainer = document.querySelector('.add-container') as HTMLElement | null;
			if (addContainer) addContainer.style.display = 'none';
			setSearchBarVisible(false);
			setSentinelVisible(false);
		} else {
			// Stored link isn't a usable My Maps URL — don't leave a blank tab
			// with the loading screen stuck.
			renderEmptyState();
		}
		stopLoadingScreen();
		return;
	}

	content.classList = '';
	if (filterSortContainer) filterSortContainer.style.display = '';
	setSearchBarVisible(true);
	setSentinelVisible(true);

	const destination = FIRESTORE_DESTINATIONS_DATA?.[activeCategory];
	if (!destination) return;

	const keys = Object.keys(destination);
	CONTENT = keys.map((id, index) => ({
		id,
		item: destination[id],
		j: index + 1,
	}));

	loadSortAndFilter();
	applyContent();
	adjustEditVisibility();
	stopLoadingScreen();
}

function loadMapDestination(link) {
	const iframe = buildMyMapsEmbed(link);
	if (!iframe) {
		console.error('Invalid My Maps link.');
		return false;
	}
	const container = getContainer();
	container.innerHTML = '';
	container.appendChild(iframe);
	return true;
}

// Setters
export function applyContent() {
	const ordered = sort(CONTENT);
	const filtered = filter(ordered).filter((entry) => !PENDING_DELETES.has(entry.id));
	getGrid()?.setItems(filtered);
	return filtered;
}

function getGrid(): LazyGrid | null {
	if (GRID) return GRID;

	const content = getContainer();
	let sentinel = getID('destinations-grid-sentinel') as HTMLElement | null;
	if (!sentinel) {
		sentinel = document.createElement('div');
		sentinel.id = 'destinations-grid-sentinel';
		sentinel.className = 'grid-sentinel';
		content.insertAdjacentElement('afterend', sentinel);
		SENTINEL_CREATED = true;
	}

	GRID = new LazyGrid(
		content,
		sentinel,
		(entry) =>
			getDestinationCardHTML({
				id: entry.id,
				item: entry.item,
				j: entry.j,
				planned: getPlanned(entry.id),
				unsaved: UNSAVED_IDS.has(entry.id),
			}),
		8,
		(entry) => entry.item?.name || '',
	);
	// Card images are real <img>s; bind their load/error listeners once per
	// container (capture phase) so every rendered + lazy-loaded card is covered.
	bindCardImageHandlers(content);
	return GRID;
}

function setSearchBarVisible(visible) {
	const bar = getID('destination-search-bar');
	if (bar) bar.style.display = visible ? '' : 'none';
}

function setSentinelVisible(visible) {
	const sentinel = getID('destinations-grid-sentinel');
	if (sentinel) sentinel.style.display = visible ? '' : 'none';
}

export function setSearchQuery(query) {
	GRID?.setQuery(query);
}

export function getDataSet(key) {
	const category = ACTIVE_CATEGORY;
	if (!category) return new Set();

	const data = FIRESTORE_DESTINATIONS_DATA?.[category] ?? {};
	const values: unknown[] = [];
	for (const item of Object.values(data) as any[]) {
		const value = item?.[key];
		if (value === undefined || value === null) continue;
		// `regions` is an array — flatten so each individual region is a member.
		if (Array.isArray(value)) values.push(...value);
		else values.push(value);
	}
	return new Set(values);
}

export function getDestinationID(j) {
	const destination = getID(`destinations-card-${j}`);
	return destination.getAttribute('data-id');
}

export function getItemFromJ(j) {
	const id = getDestinationID(j);
	return getItem(id);
}

export function getItem(id) {
	return FIRESTORE_DESTINATIONS_DATA?.[ACTIVE_CATEGORY]?.[id];
}

export function isPlanned(id) {
	const value = PLANNED_DESTINATION?.[ACTIVE_CATEGORY]?.[id];
	return value && Object.keys(value).length > 0;
}

// Optimistic entry updates (no Firestore re-read / page refresh)
export function applyOptimisticUpdate(category: string, id: string, item: any): void {
	if (!category || !FIRESTORE_DESTINATIONS_DATA) return;
	if (
		!FIRESTORE_DESTINATIONS_DATA[category] ||
		typeof FIRESTORE_DESTINATIONS_DATA[category] !== 'object'
	) {
		FIRESTORE_DESTINATIONS_DATA[category] = {};
	}
	FIRESTORE_DESTINATIONS_DATA[category][id] = item;
	if (category !== ACTIVE_CATEGORY) return;

	const entry = CONTENT.find((entry) => entry.id === id);
	if (!entry) {
		// New entry — rebuild the local grid (in-memory only) so the new card appears.
		loadDestinationByType(category);
		return;
	}
	entry.item = item;

	const card = getID(`destinations-card-${entry.j}`);
	if (!card) return;
	card.outerHTML = getDestinationCardHTML({
		id,
		item,
		j: entry.j,
		planned: getPlanned(id),
		unsaved: UNSAVED_IDS.has(id),
	});
}

export function beginOptimisticDelete(category: string, id: string): void {
	PENDING_DELETES.add(id);
	if (category === ACTIVE_CATEGORY) hideDestinationCard(id);
}

export function commitOptimisticDelete(category: string, id: string): void {
	PENDING_DELETES.delete(id);
	UNSAVED_IDS.delete(id);
	if (category && FIRESTORE_DESTINATIONS_DATA?.[category]) {
		delete FIRESTORE_DESTINATIONS_DATA[category][id];
	}
	if (category !== ACTIVE_CATEGORY) return;

	CONTENT = CONTENT.filter((entry) => entry.id !== id);
	GRID?.removeItems((entry) => entry.id === id);
	const remaining = Object.keys(FIRESTORE_DESTINATIONS_DATA?.[category] || {}).length;
	if (remaining === 0) renderEmptyState();
}

export function rollbackOptimisticDelete(category: string, id: string): void {
	PENDING_DELETES.delete(id);
	if (category !== ACTIVE_CATEGORY) return;

	const entry = CONTENT.find((entry) => entry.id === id);
	if (!entry) return;
	const card = getID(`destinations-card-${entry.j}`);
	if (card) {
		card.style.display = '';
		return;
	}
	// Grid was rebuilt while the delete was pending — rebuild it again to bring the card back.
	applyContent();
}

/** Toggles the "Unsaved changes" footer on the grid card for `id`. */
export function setDestinationCardUnsaved(id: string, unsaved: boolean): void {
	if (unsaved) UNSAVED_IDS.add(id);
	else UNSAVED_IDS.delete(id);

	const entry = CONTENT.find((entry) => entry.id === id);
	if (!entry) return;
	const card = getID(`destinations-card-${entry.j}`);
	const label = card?.querySelector<HTMLElement>('.dest-card-unsaved');
	if (label) label.style.display = unsaved ? '' : 'none';
}

function hideDestinationCard(id: string): void {
	const entry = CONTENT.find((entry) => entry.id === id);
	if (!entry) return;
	const card = getID(`destinations-card-${entry.j}`);
	if (card) card.style.display = 'none';
}

export async function refreshDestination() {
	const path = `destinations/${DOCUMENT_ID}`;
	const data = await get(path);
	if (!data) return;
	// A local write just landed — refresh the session cache so a later reopen
	// (view.html lightbox) shows the updated document instead of the old copy.
	DESTINATION_CACHE.set(DOCUMENT_ID, data);
	setFirestoreDestinationsData(data);
	refreshTripTravelContext();
	// A local write may have added the first entry (empty → non-empty) or
	// removed the last one of the active category — re-resolve before rendering.
	if (!ACTIVE_CATEGORY || !hasCategoryContent(ACTIVE_CATEGORY)) loadActiveCategory({});
	if (ACTIVE_CATEGORY && hasCategoryContent(ACTIVE_CATEGORY)) {
		// The planned state may have just changed, which adds/removes drawer
		// options — force them to be rebuilt instead of reusing the cache.
		loadDestinationByType(ACTIVE_CATEGORY);
		loadSortAndFilter(true);
	} else {
		renderEmptyState();
	}
}
