// ======= Destination Enrichment (trip save — P3) =======
// When the trip allows enriched destination data (`#enriched-destinations-enabled`,
// auto-checked by default), saving the trip ensures every linked destination
// document has an association for this trip. Existing associations are left
// untouched ("if already, just ignore"). Only destinations owned by the signed-in
// user are written (Firestore rules require ownership).
// See docs/implementation-plans/20261219-enriched-destination-data.md (P3).

import { getUID } from '../../../data/firebase/auth.js';
import { COLLECTION, get } from '../../../data/firebase/database.js';
import { DOCUMENT_ID, FIRESTORE_NEW_DATA } from '../../../data/state.js';
import type { DestinationTripLink } from '../../../models/schema.js';
import { createTripLinkId } from '../../../models/trip-travel.model.js';
import { getID } from '../../../utils/dom.js';

interface BatchOps {
	update: (path: string, data: Record<string, unknown>) => void;
}

interface TripAccommodationInput {
	id?: string;
	name?: string;
}

interface DestinationDoc {
	sharing?: { owner?: string };
	associatedTrips?: DestinationTripLink[];
}

/**
 * Batch function for `setTripData()` → `setDocument()`: runs after the trip
 * document data is built (so `DOCUMENT_ID` is resolved even for a new trip and
 * `FIRESTORE_NEW_DATA.destinationRefs` is populated). Adds `associatedTrips`
 * entries to the linked destination documents — only that field is updated and
 * the destination `version` is left alone (not a mirrored summary field).
 */
export async function writeDestinationTripLinks(
	ops: BatchOps,
	accommodations: TripAccommodationInput[] = [],
): Promise<void> {
	const enrichedToggle = getID<HTMLInputElement>('enriched-destinations-enabled');
	if (!enrichedToggle || !enrichedToggle.checked) return;

	const destinationsEnabled = getID<HTMLInputElement>('destinations-enabled');
	if (destinationsEnabled && !destinationsEnabled.checked) return;

	if (!DOCUMENT_ID) return;
	const uid = await getUID();
	if (!uid) return;

	const refs = FIRESTORE_NEW_DATA?.destinationRefs || FIRESTORE_NEW_DATA?.destinations || [];
	const destinationIds = Array.from(
		new Set(
			(Array.isArray(refs) ? refs : [])
				.map((ref: unknown) => {
					if (typeof ref === 'string') return ref;
					const candidate = ref as { id?: string; destinationId?: string } | null;
					return candidate?.id || candidate?.destinationId || '';
				})
				.filter(Boolean),
		),
	) as string[];
	if (!destinationIds.length) return;

	const tripId = DOCUMENT_ID;
	const tripTitle = (getID<HTMLInputElement>('title')?.value || '').trim();

	// Exactly one registered hotel -> auto-selected; 0 or 2+ -> the destination
	// editor asks later (resolved decision 5).
	const singleHotel = accommodations.length === 1 ? accommodations[0] : null;
	const accommodationId = singleHotel?.id ? String(singleHotel.id) : '';
	const accommodationName = singleHotel
		? String(singleHotel.name || singleHotel.id || '')
		: '';

	for (const destinationId of destinationIds) {
		let destination: DestinationDoc | undefined;
		try {
			destination = (await get(
				`${COLLECTION.DESTINATIONS}/${destinationId}`,
				false,
			)) as DestinationDoc | undefined;
		} catch (error) {
			console.warn(
				`[destination-enrichment] Could not read destination ${destinationId}:`,
				error,
			);
			continue;
		}
		if (!destination) continue;
		// Owner's destinations only — the rules would reject the whole batch otherwise.
		if (destination.sharing?.owner !== uid) continue;

		const existing: DestinationTripLink[] = Array.isArray(destination.associatedTrips)
			? destination.associatedTrips.filter(
					(link: unknown) => !!link && typeof link === 'object',
				)
			: [];

		// Already associated with this trip — leave it exactly as it is.
		if (existing.some((link) => link.tripId === tripId)) continue;

		const link: DestinationTripLink = {
			id: createTripLinkId(existing.map((item) => String(item.id || ''))),
			tripId,
			tripTitle,
			accommodationId,
			accommodationName,
			createdAt: new Date().toISOString(),
		};

		ops.update(`${COLLECTION.DESTINATIONS}/${destinationId}`, {
			associatedTrips: [...existing, link],
		});
	}
}
