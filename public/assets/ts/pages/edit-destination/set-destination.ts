import { getDestinations } from '../../app/config.js';
import {
	firstCharToUpperCase,
	getChildIDs,
	getID,
	getJ,
	getOrCreateCategoryID,
} from '../../utils/dom.js';
import { getUID } from '../../data/firebase/auth.js';
import { displayError, displayMessage } from '../../utils/messages.js';
import { translate } from '../../i18n/translation.js';
import { getDescription } from './categories/description.js';
import { getDestinationImages } from './categories/image.js';
import { getPriceValue } from './categories/price.js';
import { readCustomizationImageData } from '../edit-trip/categories/customization.js';
import { getRegionPills } from '../../ui/region-select.js';
import { getEntryMapLinksRefs, readMapLinksEditor } from '../../ui/map-links-editor.js';
import {
	getAssociatedTripsObject,
	isAssociatedTripsCleanupChecked,
	pruneUnusedTripTravelData,
} from './categories/associated-trips.js';
import { getEntryTripTravel } from './categories/trip-travel.js';
import {
	FIRESTORE_DESTINATIONS_DATA,
	FIRESTORE_DESTINATIONS_NEW_DATA,
	setFirestoreDestinationsNewData,
} from '../../data/state.js';

export async function buildDestinationObject() {
	const categories = {
		snacks: buildDestinationCategoryObject('snacks'),
		shopping: buildDestinationCategoryObject('shopping'),
		restaurants: buildDestinationCategoryObject('restaurants'),
		nightlife: buildDestinationCategoryObject('nightlife'),
		tourism: buildDestinationCategoryObject('tourism'),
	};

	const associatedTrips = getAssociatedTripsObject();
	if (isAssociatedTripsCleanupChecked()) {
		pruneUnusedTripTravelData(categories, associatedTrips);
	}

	const destinationData: Record<string, any> = {
		...categories,
		title: getID('title').value,
		currency:
			getID('currency').value == 'other' ? getID('other-currency').value : getID('currency').value,
		myMaps: getID('map-link').value,
		image: getImageObject(),
		modules: {
			...FIRESTORE_DESTINATIONS_DATA?.modules,
			snacks: getID(`snacks-enabled`).checked,
			shopping: getID(`shopping-enabled`).checked,
			map: getID('map-enabled').checked,
			restaurants: getID(`restaurants-enabled`).checked,
			nightlife: getID(`nightlife-enabled`).checked,
			tourism: getID(`tourism-enabled`).checked,
		},
		sharing: {
			active: true,
			...FIRESTORE_DESTINATIONS_DATA?.sharing,
			owner: FIRESTORE_DESTINATIONS_DATA?.sharing?.owner || (await getUID()),
		},
		version: {
			...FIRESTORE_DESTINATIONS_DATA?.version,
			lastUpdated: new Date().toISOString(),
		},
		// Preserve the My Maps import marker (not a form field) so the Save
		// button persists it. Reads the staged NEW_DATA flag too — the My Maps
		// import stages into NEW_DATA (no direct write), so without this the
		// marker would be dropped when the form rebuilds the document.
		myMapsImported:
			FIRESTORE_DESTINATIONS_DATA?.myMapsImported === true ||
			FIRESTORE_DESTINATIONS_NEW_DATA?.myMapsImported === true,
	};

	// Only write the associations field when there is something to store or
	// when the document already had it (so removals persist as []).
	if (associatedTrips.length || Array.isArray(FIRESTORE_DESTINATIONS_DATA?.associatedTrips)) {
		destinationData.associatedTrips = associatedTrips;
	}

	setFirestoreDestinationsNewData(destinationData);
}

function getImageObject() {
	return {
		...FIRESTORE_DESTINATIONS_DATA?.image,
		active: getID('images-enabled').checked,
		background: readCustomizationImageData('link-background', FIRESTORE_DESTINATIONS_DATA?.image?.background),
	};
}

function buildDestinationCategoryObject(category) {
	// The on-page ordering control is visual only — the stored document
	// always keeps the canonical creation-date order (oldest first), no
	// matter how the user reorders the accordion items on screen. This
	// mirrors loadExistingDestination's ordering.
	const childIDs = getChildIDs(`${category}-box`)
		.map((id) => ({ id, j: getJ(id) }))
		.sort((a, b) => {
			const dateA = getID(`${category}-createdAt-${a.j}`)?.value;
			const dateB = getID(`${category}-createdAt-${b.j}`)?.value;
			if (!dateA && !dateB) return 0;
			if (!dateA) return 1;
			if (!dateB) return -1;
			return new Date(dateA).getTime() - new Date(dateB).getTime();
		})
		.map((entry) => entry.id);

	let result = {};

	for (let i = 0; i < childIDs.length; i++) {
		const j = getJ(childIDs[i]);

		const id = getOrCreateCategoryID(category, j);
		const item: Record<string, any> = { ...FIRESTORE_DESTINATIONS_DATA?.[category]?.[id] };
		item.isNew = getID(`${category}-isNew-${j}`).checked;
		item.createdAt = getID(`${category}-createdAt-${j}`).value;
		item.name = getID(`${category}-name-${j}`).value;
		item.emoji = getID(`${category}-emoji-${j}`).value;
		item.description = { ...(typeof item.description === 'object' ? item.description : {}), ...getDescription(category, j) };
		item.website = getID(`${category}-website-${j}`).value;
		item.instagram = getID(`${category}-instagram-${j}`).value;
		item.regions = getRegionPills(`${category}-regions-${j}`);
		const mapLinks = readMapLinksEditor(getEntryMapLinksRefs(category, j));
		item.map = mapLinks.map;
		if (mapLinks.mapsPerRegion) {
			item.mapsPerRegion = true;
			item.regionMaps = mapLinks.regionMaps || {};
		} else {
			delete item.mapsPerRegion;
			delete item.regionMaps;
		}
		item.media = getID(`${category}-media-${j}`).value;
		item.rating = getID(`${category}-rating-${j}`).value;
		item.images = getDestinationImages(category, j);

		item.price = getPriceValue(category, j);

		// Preserve the normalized Places API data (migration 17 / Places dialog
		// apply) — the form has no field for `placeAPI`, so without this a Save
		// would wipe it. Existing entries keep the loaded (possibly just-applied)
		// placeAPI; brand-new entries pick up the one staged by the Places dialog
		// via refreshPendingData (see places/places-apply-flow.ts).
		const placeAPI =
			FIRESTORE_DESTINATIONS_DATA?.[category]?.[id]?.placeAPI ??
			FIRESTORE_DESTINATIONS_NEW_DATA?.[category]?.[id]?.placeAPI;
		if (placeAPI !== undefined) {
			item.placeAPI = placeAPI;
		}

		// Trip travel enrichment (P2) — rows from the entry's trip-travel editor.
		const tripTravel = getEntryTripTravel(category, j, item.tripTravel);
		if (Object.keys(tripTravel).length) {
			item.tripTravel = tripTravel;
		} else {
			delete item.tripTravel;
		}

		result[id] = item;
	}

	return result;
}

export async function updateTikTokLinks() {
	let toUpdate = false;
	const urls = {};

	const destinationsConfig = getDestinations();
	for (const category of destinationsConfig.categories.tours) {
		const entries = Object.entries(FIRESTORE_DESTINATIONS_NEW_DATA[category]);
		const mediaEntries = entries
			.filter(([id, item]: [string, any]) => item.media !== FIRESTORE_DESTINATIONS_DATA?.[category]?.[id]?.media)
			.map(([id, item]: [string, any]) => ({ id, media: item.media }));

		if (
			!toUpdate &&
			mediaEntries.length > 0 &&
			mediaEntries.some((m) => m.media && isMobileLink(m.media))
		) {
			toUpdate = true;
		}

		urls[category] = mediaEntries;
	}

	if (!toUpdate) return;

	const data = {};
	const unableToConvert = {};

	const CONCURRENCY = 5;
	async function runPool(tasks) {
		const results = [];
		const pool = [];

		for (const task of tasks) {
			const p = task().then((r) => results.push(r));
			pool.push(p);

			if (pool.length >= CONCURRENCY) {
				await Promise.race(pool);
				for (let i = pool.length - 1; i >= 0; i--) {
					if (pool[i].status === 'fulfilled' || pool[i].status === 'rejected') {
						pool.splice(i, 1);
					}
				}
			}
		}

		await Promise.allSettled(pool);
		return results;
	}

	try {
		for (const category of Object.keys(urls)) {
			const newURLs = {};
			const tasks = [];

			for (const { id, media } of urls[category]) {
				tasks.push(async () => {
					let newURL = media;

					if (media && isMobileLink(media)) {
						try {
							const res = await fetch(`https://www.tiktok.com/oembed?url=${encodeURIComponent(media)}`, {
								method: 'GET',
							});

							const innerData = await res.json();

							if (innerData.author_unique_id && innerData.embed_product_id) {
								newURL = `https://www.tiktok.com/@${innerData.author_unique_id}/video/${innerData.embed_product_id}`;
							} else {
								throw new Error('TikTok embed not found');
							}
						} catch (err) {
							unableToConvert[category] = unableToConvert[category] || [];
							unableToConvert[category].push(id);
						}
					}

					newURLs[id] = newURL;
				});
			}
			await runPool(tasks);

			data[category] = newURLs;
		}

		if (Object.keys(unableToConvert).length > 0) {
			displayTikTokError(unableToConvert);
			return;
		}

		const destinationsConfig = getDestinations();
		for (const category of destinationsConfig.categories.tours) {
			for (const [id, item] of Object.entries(FIRESTORE_DESTINATIONS_NEW_DATA[category]) as [
				string,
				any,
			][]) {
				if (data[category][id]) {
					item.media = data[category][id];
				}
			}
		}
	} catch (error) {
		displayError(error, false, false);
		console.error(error);
	}

	function isMobileLink(link) {
		return link.startsWith('https://vm.tiktok.com/') || link.startsWith('https://vt.tiktok.com/');
	}

	function displayTikTokError(unableToConvert) {
		const title = `${translate('destination.errors.tiktok.conversion')} <i class="iconify" data-icon="mdi:instagram"></i>`;
		let content = `${translate('destination.errors.tiktok.conversion_message')}<br><br>`;
		for (const category in unableToConvert) {
			const categoryTitle = firstCharToUpperCase(category);
			content += `<strong>${categoryTitle}:</strong><br>`;
			for (const index of unableToConvert[category]) {
				const item = FIRESTORE_DESTINATIONS_NEW_DATA[category][index]?.name || `Item ${index + 1}`;
				content += `${item}<br>`;
			}
		}
		displayMessage(title, content);
	}
}
