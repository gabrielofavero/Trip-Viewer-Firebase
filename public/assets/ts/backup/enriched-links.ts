// ======= Backup / Import — Enriched Destination Trip Links (P8) =======
// Trip import assigns the trip a NEW document id. Destination documents
// embedded in a trip export keep their `associatedTrips` links and per-entry
// `tripTravel` maps (keyed by the destination link id):
//   - links whose `tripId` matches the exported trip (`_meta.sourceId`) are
//     remapped to the new trip id (and the link title refreshed);
//   - links to any other trip are dropped — those trips are not part of the
//     import, so their ids would be stale;
//   - `tripTravel` keys that no longer belong to a kept link are removed (an
//     entry with no travel keys left loses the field).
// Standalone destination imports keep the document fields as exported — the
// destination page and editor tolerate stale links because links are only
// resolved by a live `tripId` (see models/trip-travel.model.ts `getTripLink`).
// See docs/implementation-plans/20261219-enriched-destination-data.md (P8).

/** Destination category maps whose entries can hold `tripTravel`. */
export const ENRICHED_DESTINATION_CATEGORIES = [
	'restaurants',
	'snacks',
	'nightlife',
	'tourism',
	'shopping',
] as const;

export interface TripLinkRemapContext {
	/** Original trip document id (`_meta.sourceId`); '' when unknown. */
	oldTripId: string;
	/** New trip document id assigned by the import. */
	newTripId: string;
	/** Imported trip title, written into the remapped link. */
	tripTitle?: string;
}

export interface EnrichedLinkCleanupResult {
	/** Links remapped from the old trip id to the imported trip id. */
	remapped: number;
	/** Links dropped because their trip is not part of the import. */
	dropped: number;
	/** `tripTravel` entry keys removed (dropped links / orphan keys). */
	prunedTravelKeys: number;
}

/**
 * Rewrites the enriched-destination fields of an imported destination document
 * (mutates `destData`) so its trip links point at the imported trip's new id.
 * When no link can be remapped, `associatedTrips` is deleted and every entry's
 * `tripTravel` map is pruned.
 */
export function remapImportedTripDestinationLinks(
	destData: Record<string, any>,
	ctx: TripLinkRemapContext,
): EnrichedLinkCleanupResult {
	const result: EnrichedLinkCleanupResult = { remapped: 0, dropped: 0, prunedTravelKeys: 0 };
	if (!destData || typeof destData !== 'object') return result;

	const oldTripId = String(ctx?.oldTripId || '');
	const newTripId = String(ctx?.newTripId || '');
	const tripTitle = String(ctx?.tripTitle || '');

	const rawLinks = destData.associatedTrips;
	if (Array.isArray(rawLinks)) {
		const kept: Record<string, any>[] = [];
		const keptIds = new Set<string>();
		for (const raw of rawLinks) {
			if (!raw || typeof raw !== 'object') {
				result.dropped += 1;
				continue;
			}
			const tripId = typeof raw.tripId === 'string' ? raw.tripId : '';
			if (!oldTripId || !newTripId || tripId !== oldTripId) {
				result.dropped += 1;
				continue;
			}
			const link = { ...raw, tripId: newTripId };
			if (tripTitle) link.tripTitle = tripTitle;
			kept.push(link);
			if (typeof link.id === 'string' && link.id) keptIds.add(link.id);
			result.remapped += 1;
		}
		if (kept.length) destData.associatedTrips = kept;
		else delete destData.associatedTrips;
		result.prunedTravelKeys += pruneOrphanTravelKeys(destData, keptIds);
	} else if (rawLinks !== undefined) {
		// Malformed non-array value — drop it and clean up orphan travel data.
		delete destData.associatedTrips;
		result.dropped += 1;
		result.prunedTravelKeys += pruneOrphanTravelKeys(destData, new Set());
	}

	return result;
}

/** Removes `tripTravel` keys not present in `keptIds`; drops empty maps. */
function pruneOrphanTravelKeys(destData: Record<string, any>, keptIds: Set<string>): number {
	let pruned = 0;
	for (const category of ENRICHED_DESTINATION_CATEGORIES) {
		const entries = destData[category];
		if (!entries || typeof entries !== 'object') continue;
		for (const entry of Object.values<any>(entries)) {
			if (!entry || typeof entry !== 'object') continue;
			const travel = entry.tripTravel;
			if (!travel || typeof travel !== 'object' || Array.isArray(travel)) continue;
			for (const linkId of Object.keys(travel)) {
				if (keptIds.has(linkId)) continue;
				delete travel[linkId];
				pruned += 1;
			}
			if (Object.keys(travel).length === 0) delete entry.tripTravel;
		}
	}
	return pruned;
}
