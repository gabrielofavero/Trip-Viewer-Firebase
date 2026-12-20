// ======= Associated Trips (Edit Destination — Basic Information) =======
// Lets the owner associate this destination with a trip that already links it
// and pick the trip's accommodation (or a manual free-text name). Selecting a
// trip creates the DestinationTripLink (id) used to key every entry's travel
// data (`entry.tripTravel[linkId]`). See
// docs/implementation-plans/20261219-enriched-destination-data.md (P1).

import { getUID } from '../../../data/firebase/auth.js';
import { COLLECTION, get } from '../../../data/firebase/database.js';
import { getUserTrips } from '../../../data/services/auth.service.js';
import { getTripAccommodations } from '../../../data/services/trip.service.js';
import { DOCUMENT_ID, FIRESTORE_DESTINATIONS_DATA } from '../../../data/state.js';
import { translate } from '../../../i18n/translation.js';
import type { DestinationTripLink } from '../../../models/schema.js';
import { createTripLinkId } from '../../../models/trip-travel.model.js';
import { getID } from '../../../utils/dom.js';

/** Sentinel select value for the manual (free-text) accommodation option. */
const MANUAL_ACCOMMODATION = '__manual__';

/** Destination category keys whose entries can hold trip travel data. */
const DESTINATION_CATEGORIES = ['restaurants', 'snacks', 'nightlife', 'tourism', 'shopping'];

interface LinkedTripOption {
	id: string;
	title: string;
	/** False when the trip turned off enriched destination data (hides its info). */
	enrichmentEnabled: boolean;
}

/** Trips (owned by the user) that already link this destination. */
let LINKED_TRIPS: LinkedTripOption[] = [];
/** Working copy of the destination's associations (saved + created in this session). */
let ASSOCIATIONS: DestinationTripLink[] = [];
/** Trip currently selected in the select. */
let SELECTED_TRIP_ID = '';
/** Accommodations of the selected trip (fetched on selection). */
let SELECTED_ACCOMMODATIONS: any[] = [];
let LISTENERS_BOUND = false;

// ======= Public API =======

/**
 * Loads the linked trips, restores the saved associations and renders the
 * basic-information block. Called after the destination document is loaded
 * (and before snapshotFormState). Hides itself for new destinations.
 */
export async function loadAssociatedTripsPage(): Promise<void> {
	const section = getID('associated-trips-section');
	if (!section) return;

	if (!DOCUMENT_ID || !FIRESTORE_DESTINATIONS_DATA) {
		section.style.display = 'none';
		return;
	}

	bindListeners();
	section.style.display = '';

	const emptyEl = getID('associated-trips-empty');
	const tripSelect = getID<HTMLSelectElement>('associated-trip-select');
	const accommodationRow = getID('associated-accommodation-row');
	const accommodationSelect = getID<HTMLSelectElement>('associated-accommodation-select');
	const manualInput = getID<HTMLInputElement>('associated-accommodation-manual');

	LINKED_TRIPS = [];
	ASSOCIATIONS = [];
	SELECTED_TRIP_ID = '';
	SELECTED_ACCOMMODATIONS = [];

	emptyEl.style.display = 'none';
	tripSelect.style.display = 'none';
	tripSelect.innerHTML = '';
	accommodationRow.style.display = 'none';
	accommodationSelect.innerHTML = '';
	accommodationSelect.style.display = 'none';
	manualInput.style.display = 'none';
	manualInput.value = '';

	const uid = await getUID();
	LINKED_TRIPS = uid ? await loadLinkedTrips(uid) : [];

	// Restore saved associations (keeps stale links untouched unless the
	// cleanup checkbox is checked on save).
	const saved = Array.isArray(FIRESTORE_DESTINATIONS_DATA?.associatedTrips)
		? FIRESTORE_DESTINATIONS_DATA.associatedTrips
		: [];
	const usedIds: string[] = [];
	for (const raw of saved) {
		const link = normalizeLink(raw);
		if (!link) continue;
		if (!link.id) link.id = createTripLinkId(usedIds);
		usedIds.push(link.id);
		ASSOCIATIONS.push(link);
	}

	// Nothing to select: ask the user to link the destination to a trip first.
	if (!LINKED_TRIPS.length) {
		emptyEl.style.display = '';
		refreshCleanupRow();
		notifyAssociatedTripsChanged();
		return;
	}

	tripSelect.innerHTML = getTripOptionsHTML();
	tripSelect.style.display = '';

	const savedTrip = ASSOCIATIONS.find((link) =>
		LINKED_TRIPS.some((trip) => trip.id === link.tripId),
	);
	SELECTED_TRIP_ID = savedTrip?.tripId || '';
	tripSelect.value = SELECTED_TRIP_ID;

	await renderSelectedTrip({ initial: true });
	refreshCleanupRow();
	notifyAssociatedTripsChanged();
}

/**
 * Associations for the per-entry trip travel editor (P2). Read-only copy so
 * callers can't mutate the working state. Only associations whose trip still
 * exists and links this destination are returned — stale links (e.g. from an
 * imported destination whose trip isn't part of the import) stay in ASSOCIATIONS
 * so saving preserves their data and the cleanup checkbox can prune them, but
 * they are not rendered as editable travel blocks (P8).
 */
export function getAssociationList(): DestinationTripLink[] {
	return ASSOCIATIONS.filter((link) =>
		LINKED_TRIPS.some((trip) => trip.id === link.tripId),
	).map((link) => ({ ...link }));
}

/** Normalized association array for saving (`buildDestinationObject`). */
export function getAssociatedTripsObject(): DestinationTripLink[] {
	const cleanup = isAssociatedTripsCleanupChecked();
	syncSelectedAccommodationFromUI();

	const links = ASSOCIATIONS.map((link) => ({
		...link,
		tripTitle: String(link.tripTitle || '').trim() || link.tripId,
		accommodationName: String(link.accommodationName || '').trim(),
	})).filter((link) => Boolean(link.tripId));

	if (!cleanup) return links;
	return links.filter((link) => !isStaleLink(link));
}

/** Whether the owner asked to delete unused travel info on this save. */
export function isAssociatedTripsCleanupChecked(): boolean {
	return getID<HTMLInputElement>('associated-trips-cleanup')?.checked === true;
}

/**
 * Removes entry travel data whose key is no longer a kept association id and
 * drops empty `tripTravel` maps. Used when the cleanup checkbox is checked.
 */
export function pruneUnusedTripTravelData(
	categories: Record<string, any>,
	associatedTrips: DestinationTripLink[],
): void {
	const keptIds = new Set((associatedTrips || []).map((link) => link.id));
	for (const category of DESTINATION_CATEGORIES) {
		const entries = categories?.[category];
		if (!entries || typeof entries !== 'object') continue;
		for (const item of Object.values<any>(entries)) {
			if (!item?.tripTravel || typeof item.tripTravel !== 'object') continue;
			for (const linkId of Object.keys(item.tripTravel)) {
				if (!keptIds.has(linkId)) delete item.tripTravel[linkId];
			}
			if (Object.keys(item.tripTravel).length === 0) delete item.tripTravel;
		}
	}
}

// ======= Loading =======

async function loadLinkedTrips(uid: string): Promise<LinkedTripOption[]> {
	let summaries: any[] = [];
	try {
		summaries = await getUserTrips(uid);
	} catch (error) {
		console.warn('[associated-trips] Could not load trip summaries:', error);
		return [];
	}

	const trips = await Promise.all(
		(summaries || []).map(async (summary) => {
			const tripId = summary?.id;
			if (!tripId) return null;
			let trip: any;
			try {
				trip = await get(`${COLLECTION.TRIPS}/${tripId}`, false);
			} catch {
				return null;
			}
			if (!trip) return null;
			// Owner's trips only (resolved decision 9).
			if (trip.sharing?.owner !== uid) return null;
			if (!isDestinationLinked(trip)) return null;
			return {
				id: tripId,
				title: String(trip.title || summary.title || tripId),
				enrichmentEnabled: trip.enrichedDestinations !== false,
			} satisfies LinkedTripOption;
		}),
	);

	return trips
		.filter((trip): trip is LinkedTripOption => trip !== null)
		.sort((a, b) => a.title.localeCompare(b.title));
}

function isDestinationLinked(trip: any): boolean {
	const refs = trip?.destinationRefs || trip?.destinations || [];
	if (!Array.isArray(refs)) return false;
	return refs.some((ref) => {
		const id = typeof ref === 'string' ? ref : ref?.id || ref?.destinationId || '';
		return id === DOCUMENT_ID;
	});
}

function normalizeLink(raw: any): DestinationTripLink | null {
	if (!raw || typeof raw !== 'object' || !raw.tripId) return null;
	return {
		id: String(raw.id || ''),
		tripId: String(raw.tripId),
		tripTitle: String(raw.tripTitle || ''),
		accommodationId: String(raw.accommodationId || ''),
		accommodationName: String(raw.accommodationName || ''),
		createdAt: String(raw.createdAt || ''),
	};
}

// ======= Selection / accommodation UI =======

async function renderSelectedTrip(opts: { initial?: boolean } = {}): Promise<void> {
	const accommodationRow = getID('associated-accommodation-row');
	const accommodationSelect = getID<HTMLSelectElement>('associated-accommodation-select');
	const manualInput = getID<HTMLInputElement>('associated-accommodation-manual');

	if (!SELECTED_TRIP_ID) {
		accommodationRow.style.display = 'none';
		accommodationSelect.innerHTML = '';
		accommodationSelect.style.display = 'none';
		manualInput.style.display = 'none';
		SELECTED_ACCOMMODATIONS = [];
		return;
	}

	const link = ensureAssociation(SELECTED_TRIP_ID);
	accommodationRow.style.display = '';

	const requestedTripId = SELECTED_TRIP_ID;
	let accommodations: any[] = [];
	try {
		accommodations = await getTripAccommodations(requestedTripId);
	} catch (error) {
		console.warn('[associated-trips] Could not load trip accommodations:', error);
		accommodations = [];
	}
	// Ignore a stale response when the selection changed while fetching.
	if (SELECTED_TRIP_ID !== requestedTripId) return;

	SELECTED_ACCOMMODATIONS = Array.isArray(accommodations) ? accommodations : [];
	renderAccommodationUI(link);
	if (!opts.initial) notifyAssociatedTripsChanged();
}

/**
 * Renders the accommodation controls for the selected association:
 *  - 0 hotels → manual free-text input only;
 *  - 1 hotel  → auto-selected (Manual still available);
 *  - 2+ hotels → select (saved selection, else placeholder) + Manual option.
 */
function renderAccommodationUI(link: DestinationTripLink): void {
	const select = getID<HTMLSelectElement>('associated-accommodation-select');
	const manualInput = getID<HTMLInputElement>('associated-accommodation-manual');
	const hotels = SELECTED_ACCOMMODATIONS;

	if (!hotels.length) {
		select.style.display = 'none';
		select.innerHTML = '';
		manualInput.style.display = '';
		manualInput.value = link.accommodationName || '';
		link.accommodationId = '';
		link.accommodationName = manualInput.value.trim();
		return;
	}

	const savedHotel = hotels.find((hotel) => hotel?.id === link.accommodationId);
	const hasSavedManual = !link.accommodationId && Boolean((link.accommodationName || '').trim());
	const autoSingle = !savedHotel && !hasSavedManual && hotels.length === 1;

	let options = '';
	if (!savedHotel && !hasSavedManual && !autoSingle) {
		options += `<option value="">${escapeHtml(
			translate('destination.associatedTrips.accommodationPlaceholder'),
		)}</option>`;
	}
	for (const hotel of hotels) {
		const name = hotel?.name || hotel?.id || '';
		options += `<option value="${escapeAttr(hotel?.id || '')}">${escapeHtml(name)}</option>`;
	}
	options += `<option value="${MANUAL_ACCOMMODATION}">${escapeHtml(
		translate('destination.associatedTrips.manual'),
	)}</option>`;

	select.innerHTML = options;
	select.style.display = '';

	if (savedHotel) {
		select.value = savedHotel.id;
		manualInput.style.display = 'none';
		manualInput.value = '';
		link.accommodationName = savedHotel.name || savedHotel.id;
	} else if (hasSavedManual) {
		select.value = MANUAL_ACCOMMODATION;
		manualInput.style.display = '';
		manualInput.value = link.accommodationName;
	} else if (autoSingle) {
		const hotel = hotels[0];
		select.value = hotel.id;
		manualInput.style.display = 'none';
		manualInput.value = '';
		link.accommodationId = hotel.id;
		link.accommodationName = hotel.name || hotel.id;
	} else {
		select.value = '';
		manualInput.style.display = 'none';
		manualInput.value = '';
	}
}

function onTripSelectChange(): void {
	SELECTED_TRIP_ID = getID<HTMLSelectElement>('associated-trip-select').value || '';
	void renderSelectedTrip().then(() => refreshCleanupRow());
}

function onAccommodationSelectChange(): void {
	const link = getSelectedAssociation();
	if (!link) return;

	const select = getID<HTMLSelectElement>('associated-accommodation-select');
	const manualInput = getID<HTMLInputElement>('associated-accommodation-manual');
	const value = select.value;

	if (value === MANUAL_ACCOMMODATION) {
		// Prefill with the current name (hotel name or previous manual text).
		manualInput.value = link.accommodationName || '';
		manualInput.style.display = '';
		link.accommodationId = '';
		link.accommodationName = manualInput.value.trim();
	} else if (value) {
		const hotel = SELECTED_ACCOMMODATIONS.find((item) => item?.id === value);
		link.accommodationId = value;
		link.accommodationName = hotel?.name || value;
		manualInput.style.display = 'none';
	} else {
		link.accommodationId = '';
		link.accommodationName = '';
		manualInput.style.display = 'none';
	}

	refreshCleanupRow();
	notifyAssociatedTripsChanged();
}

function onManualAccommodationInput(): void {
	const link = getSelectedAssociation();
	if (!link) return;
	const manualInput = getID<HTMLInputElement>('associated-accommodation-manual');
	link.accommodationId = '';
	link.accommodationName = manualInput.value.trim();
	refreshCleanupRow();
	notifyAssociatedTripsChanged();
}

/** Re-read the selected association's accommodation fields before saving. */
function syncSelectedAccommodationFromUI(): void {
	const link = getSelectedAssociation();
	if (!link) return;
	const select = getID<HTMLSelectElement>('associated-accommodation-select');
	const manualInput = getID<HTMLInputElement>('associated-accommodation-manual');

	if (manualInput && manualInput.style.display !== 'none') {
		link.accommodationId = '';
		link.accommodationName = manualInput.value.trim();
		return;
	}
	if (select && select.style.display !== 'none' && select.value && select.value !== MANUAL_ACCOMMODATION) {
		const hotel = SELECTED_ACCOMMODATIONS.find((item) => item?.id === select.value);
		link.accommodationId = select.value;
		link.accommodationName = hotel?.name || select.value;
	}
}

// ======= Helpers =======

function getSelectedAssociation(): DestinationTripLink | null {
	if (!SELECTED_TRIP_ID) return null;
	return ASSOCIATIONS.find((link) => link.tripId === SELECTED_TRIP_ID) || null;
}

/** Returns the association for `tripId`, creating it (with a fresh id) when missing. */
function ensureAssociation(tripId: string): DestinationTripLink {
	const existing = ASSOCIATIONS.find((link) => link.tripId === tripId);
	if (existing) return existing;

	const trip = LINKED_TRIPS.find((item) => item.id === tripId);
	const link: DestinationTripLink = {
		id: createTripLinkId(ASSOCIATIONS.map((item) => item.id)),
		tripId,
		tripTitle: trip?.title || tripId,
		accommodationId: '',
		accommodationName: '',
		createdAt: new Date().toISOString(),
	};
	ASSOCIATIONS.push(link);
	return link;
}

/** A link is stale when its trip no longer links the destination, hides enrichment, or has no accommodation. */
function isStaleLink(link: DestinationTripLink): boolean {
	const trip = LINKED_TRIPS.find((item) => item.id === link.tripId);
	if (!trip) return true;
	if (!trip.enrichmentEnabled) return true;
	if (!String(link.accommodationName || '').trim()) return true;
	return false;
}

function refreshCleanupRow(): void {
	const row = getID('associated-trips-cleanup-row');
	if (!row) return;
	const hasStale = ASSOCIATIONS.some((link) => isStaleLink(link));
	row.style.display = hasStale ? '' : 'none';
	if (!hasStale) {
		const checkbox = getID<HTMLInputElement>('associated-trips-cleanup');
		if (checkbox) checkbox.checked = false;
	}
}

function getTripOptionsHTML(): string {
	const placeholder = `<option value="">${escapeHtml(
		translate('destination.associatedTrips.selectPlaceholder'),
	)}</option>`;
	const options = LINKED_TRIPS.map(
		(trip) => `<option value="${escapeAttr(trip.id)}">${escapeHtml(trip.title)}</option>`,
	).join('');
	return placeholder + options;
}

function notifyAssociatedTripsChanged(): void {
	document.dispatchEvent(new CustomEvent('destination:associatedTripsChanged'));
}

function bindListeners(): void {
	if (LISTENERS_BOUND) return;
	LISTENERS_BOUND = true;

	getID('associated-trip-select')?.addEventListener('change', onTripSelectChange);
	getID('associated-accommodation-select')?.addEventListener('change', onAccommodationSelectChange);
	getID('associated-accommodation-manual')?.addEventListener('input', onManualAccommodationInput);
	getID('associated-trips-cleanup')?.addEventListener('change', () => {
		refreshCleanupRow();
		notifyAssociatedTripsChanged();
	});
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
