// ======= Destination Page — Trip Travel Context =======
// Resolves the current trip's association on the destination document and
// exposes the per-entry dialog travel line ("15 min from Hotel by Walk (900 m)").
// Active only when the page was mounted with a tripId, the trip shares enriched
// destination data (`enrichedDestinations !== false`) and the destination has a
// link for that trip. Outside a trip (standalone page) everything is null →
// the page renders exactly like before.
// See docs/implementation-plans/20261219-enriched-destination-data.md (P4).

import { FIRESTORE_DESTINATIONS_DATA, getState } from '../../../data/state.js';
import type { DestinationTripLink, TravelOption } from '../../../models/schema.js';
import {
	getEntryTravelOptions,
	getTravelCardText,
	getTripLink,
	isTripEnrichmentEnabled,
} from '../../../models/trip-travel.model.js';
import { ACTIVE_CATEGORY } from '../categories.js';

export interface TravelLineInfo {
	text: string;
	optionCount: number;
}

let ACTIVE_TRIP_ID = '';
let ACTIVE_TRIP_LINK: DestinationTripLink | null = null;
/** Dialog switch selection per `${category}:${entryId}` — resets on page load/mount. */
let SELECTED_OPTION_INDEX: Record<string, number> = {};

/** Loads the travel context for a mount. An empty tripId clears it (standalone page). */
export function loadTripTravelContext(tripId?: string): void {
	ACTIVE_TRIP_ID = tripId || '';
	ACTIVE_TRIP_LINK = null;
	SELECTED_OPTION_INDEX = {};
	if (!ACTIVE_TRIP_ID) return;
	if (!isTripEnrichmentEnabled(getState())) return;
	ACTIVE_TRIP_LINK = getTripLink(FIRESTORE_DESTINATIONS_DATA, ACTIVE_TRIP_ID);
}

/** Re-reads the destination link after the local destination document changed. */
export function refreshTripTravelContext(): void {
	if (!ACTIVE_TRIP_ID) return;
	ACTIVE_TRIP_LINK = isTripEnrichmentEnabled(getState())
		? getTripLink(FIRESTORE_DESTINATIONS_DATA, ACTIVE_TRIP_ID)
		: null;
}

export function hasTripTravelContext(): boolean {
	return Boolean(ACTIVE_TRIP_ID && ACTIVE_TRIP_LINK);
}

function entryOptions(entryId: string): TravelOption[] {
	if (!ACTIVE_TRIP_LINK) return [];
	const entry = FIRESTORE_DESTINATIONS_DATA?.[ACTIVE_CATEGORY]?.[entryId];
	return getEntryTravelOptions(entry, ACTIVE_TRIP_LINK.id);
}

/**
 * Validated, distance-sorted travel options for an entry of the active
 * category under the active trip link (empty when there is no context).
 */
export function getActiveEntryTravelOptions(entryId: string): TravelOption[] {
	return entryOptions(entryId);
}

function stateKey(entryId: string): string {
	return `${ACTIVE_CATEGORY}:${entryId}`;
}

function getSelectedIndex(entryId: string, optionCount: number): number {
	const stored = SELECTED_OPTION_INDEX[stateKey(entryId)] ?? 0;
	if (!Number.isInteger(stored) || stored < 0 || stored >= optionCount) return 0;
	return stored;
}

/**
 * Dialog travel line info for an entry — `null` when the page has no trip
 * context, the trip hides enrichment, there is no association/travel data for
 * the entry, or the accommodation name is missing (nothing readable to show).
 */
export function getTripTravelLineInfo(entryId: string): TravelLineInfo | null {
	if (!ACTIVE_TRIP_LINK) return null;
	const options = entryOptions(entryId);
	if (!options.length) return null;
	const index = getSelectedIndex(entryId, options.length);
	const text = getTravelCardText(ACTIVE_TRIP_LINK, options[index]);
	if (!text) return null;
	return { text, optionCount: options.length };
}

/**
 * Advances to the next registered option (ascending-distance order — resolved
 * decision 8) and updates the rendered travel line for the entry in place
 * (the detail dialog). No-op when fewer than 2 options exist.
 */
export function cycleCardTravel(entryId: string): void {
	if (!ACTIVE_TRIP_LINK) return;
	const options = entryOptions(entryId);
	if (options.length < 2) return;
	const current = getSelectedIndex(entryId, options.length);
	const next = (current + 1) % options.length;
	SELECTED_OPTION_INDEX[stateKey(entryId)] = next;
	const text = getTravelCardText(ACTIVE_TRIP_LINK, options[next]);
	if (!text) return;

	const textEls = document.querySelectorAll<HTMLElement>(
		`.dest-card-travel[data-entry-id="${entryId}"] .dest-card-travel-text`,
	);
	for (const textEl of textEls) textEl.textContent = text;
}
