import {
	getCurrentPreferencePIN,
	validatePinField,
} from './categories/basic-data/protected-data.js';
import { setProtectedDataAndExpenses } from './categories/basic-data/set-protected-data.js';
import {
	getState,
	DOCUMENT_ID,
	FIRESTORE_NEW_DATA,
	setFirestoreNewData,
} from '../../data/state.js';
import { getChildIDs, getID, setRequired } from '../../utils/dom.js';
import { dateObjectToInputDate, dateObjectToKey, formattedDateToDateObject } from '../../utils/dates.js';
import { getUID } from '../../data/firebase/auth.js';
import { deleteUnusedImages } from '../../data/firebase/storage.js';
import { translate } from '../../i18n/translation.js';
import { getGalleryObject } from './categories/gallery.js';
import {
	getItineraryArray,
	clearItineraryDurationStash,
	loadedItineraryDays,
} from './categories/itinerary-module/itinerary-module.js';
import { getExcludedAutoKeys } from './categories/itinerary-module/inner-itinerary/auto-excluded.js';
import { getDestinationsArray } from './categories/destination.js';
import { writeDestinationTripLinks } from './categories/destination-enrichment.js';
import {
	getAccommodationArray,
	getProtectedAccommodationObject,
} from './categories/accommodation.js';
import {
	getProtectedTransportationObject,
	getTransportationObject,
} from './categories/transportation.js';
import { getExpensesObject } from './categories/expenses.js';
import { setDocument, addSetResponse } from '../../utils/set.js';
import { IMAGE_UPLOAD_STATUS } from '../../data/firebase/storage.js';
import { TRAVELERS } from '../../data/state.js';
import { writeQueuedPeople } from '../../data/services/people.service.js';
import { computeArrayDiff } from '../../utils/diff.js';
import { publicTripChildren, publicTripData } from './edit-trip.js';
import { readCustomizationImageData } from './categories/customization.js';

export var FIRESTORE_PROTECTED_NEW_DATA = {};

export var FIRESTORE_EXPENSES_NEW_DATA = {};
export var FIRESTORE_EXPENSES_PROTECTED_NEW_DATA = {};

/** Subcollection data (written to trips/{id}/accommodations, /transportation, /itinerary) */
export var FIRESTORE_ACCOMMODATIONS_NEW_DATA: any[] = [];
export var FIRESTORE_TRANSPORTATION_NEW_DATA: { data: any[]; viewMode: string } = {
	data: [],
	viewMode: 'simple',
};
export var FIRESTORE_ITINERARY_NEW_DATA: any[] = [];

async function buildTripObject() {
	const pin = getCurrentPreferencePIN();
	const fullTripObject = await getTripObjectFull(pin === 'sensitive-only');

	switch (pin) {
		case 'all-data':
			setFirestoreNewData(getUnprotectedTripObject(fullTripObject));
			FIRESTORE_PROTECTED_NEW_DATA = { ...getState(), ...fullTripObject };
			break;
		case 'sensitive-only':
			setFirestoreNewData(stripSubcollections(fullTripObject));
			FIRESTORE_PROTECTED_NEW_DATA = getSensitiveTripObject();
			break;
		default:
			setFirestoreNewData(stripSubcollections(fullTripObject));
			FIRESTORE_PROTECTED_NEW_DATA = {};
	}

	// Store subcollection data for separate batch write
	FIRESTORE_ACCOMMODATIONS_NEW_DATA = fullTripObject.accommodations || [];
	FIRESTORE_TRANSPORTATION_NEW_DATA = fullTripObject.transportation || {
		data: [],
		viewMode: 'simple',
	};
	FIRESTORE_ITINERARY_NEW_DATA = fullTripObject.itinerary || [];
}

/** Remove fields that now live in subcollections from the main document. */
function stripSubcollections(tripObject: Record<string, any>): Record<string, any> {
	const { accommodations, transportation, itinerary, ...rest } = tripObject;
	// The readers prefer populated legacy embedded arrays. Retire them only in
	// the same batch that writes their replacement subcollection documents.
	if ('accommodations' in publicTripData) rest.accommodations = [];
	if ('itinerary' in publicTripData) rest.itinerary = [];
	if ('transportation' in publicTripData) rest.transportation = { data: [], viewMode: transportation.viewMode };
	return rest;
}

function getUnprotectedTripObject(full: Record<string, any>) {
	return {
		...full,
		gallery: {},
		accommodations: [],
		links: {},
		modules: {},
		itinerary: [],
		travelers: [],
		transportation: { data: [], viewMode: 'simple' },
		itineraryAutoExcluded: [],
	};
}

function getSensitiveTripObject() {
	const accommodations = getProtectedAccommodationObject();
	const transportation = getProtectedTransportationObject();

	return {
		accommodations: accommodations,
		transportation: transportation,
		pin: getCurrentPreferencePIN(),
		sharing: FIRESTORE_NEW_DATA.sharing,
	};
}

async function getTripObjectFull(protectedReservationCodes = false) {
	return {
		destinationRefs: await getDestinationsArray(),
		sharing: await getSharingObject(),
		colors: getColorsObject(),
		end: getTripDate('end'),
		gallery: getGalleryObject(),
		accommodations: getAccommodationArray(protectedReservationCodes),
		image: getImageObject(),
		start: getTripDate('start'),
		links: getLinksObject(),
		modules: getModulesObject(),
		currency: getID('currency').value,
		itinerary: buildItineraryDays(),
		travelers: TRAVELERS,
		title: getID('title').value,
		transportation: getTransportationObject(protectedReservationCodes),
		version: {
			...getState().version,
			lastUpdated: new Date().toISOString(),
		},
		visibility: getVisibilityObject(),
		pin: getCurrentPreferencePIN(),
		itineraryAutoExcluded: getExcludedAutoKeys(),
		enrichedDestinations:
			getID<HTMLInputElement>('enriched-destinations-enabled')?.checked !== false,
		templateId: '',
	};
}

function getTripDate(key: 'start' | 'end') {
	const value = getID(key).value;
	const original = getState()[key];
	if (original && value === dateObjectToInputDate(original)) return original;
	return value ? formattedDateToDateObject(value) : '';
}

async function buildExpensesObject() {
	FIRESTORE_EXPENSES_NEW_DATA = {};
	FIRESTORE_EXPENSES_PROTECTED_NEW_DATA = {};
	switch (getCurrentPreferencePIN()) {
		case 'all-data':
		case 'sensitive-only':
			FIRESTORE_EXPENSES_PROTECTED_NEW_DATA = await getExpensesObject();
			break;
		default:
			FIRESTORE_EXPENSES_NEW_DATA = await getExpensesObject(false);
	}
}

function getModulesObject() {
	return {
		...getState().modules,
		accommodations: getID('accommodations-enabled').checked,
		destinations: getID('destinations-enabled').checked,
		expenses: getID('expenses-enabled').checked,
		itinerary: getID('itinerary-enabled').checked,
		summary: getState().modules?.summary ?? true,
		transportation: getID('transportation-enabled').checked,
		gallery: getID('gallery-enabled').checked,
	};
}

function getColorsObject() {
	return {
		...getState().colors,
		active: getID('colors-enabled').checked,
		light: getID('light-color').value,
		dark: getID('dark-color').value,
	};
}

export async function getSharingObject() {
	return {
		active: true,
		editors: [],
		...getState().sharing,
		owner: getState().sharing?.owner || publicTripData.sharing?.owner || (await getUID()),
	};
}

function getImageObject() {
	const image = getState().image;
	return {
		...image,
		active: getID('images-enabled').checked,
		background: readCustomizationImageData('link-background', image?.background),
		light: readCustomizationImageData('link-logo-light', image?.light),
		dark: readCustomizationImageData('link-logo-dark', image?.dark),
	};
}

function getLinksObject() {
	return {
		...getState().links,
		active: getID('links-enabled').checked,
		attachments: getID('link-attachments').value || '',
		drive: getID('link-drive').value || '',
		maps: getID('link-maps').value || '',
		pdf: getID('link-pdf').value || '',
		ppt: getID('link-ppt').value || '',
		sheet: getID('link-sheet').value || '',
		vaccine: getID('link-vaccine').value || '',
	};
}

export function getVisibilityObject() {
	const enabled = getID('theme-enabled').checked;
	if (!enabled) {
		return { light: true, dark: true }; // dynamic — both modes allowed
	}

	if (getID('theme-mode-light').checked) {
		return { light: true, dark: false };
	}
	if (getID('theme-mode-dark').checked) {
		return { light: false, dark: true };
	}
	return { light: true, dark: true }; // dynamic (default radio)
}

function verifyImageUploads(type) {
	if (DOCUMENT_ID && !IMAGE_UPLOAD_STATUS.hasErrors) {
		const path = `${type}/${DOCUMENT_ID}`;

		const documentLinks = [];

		if (FIRESTORE_NEW_DATA.image?.background) {
			documentLinks.push(FIRESTORE_NEW_DATA.image.background);
		}

		if (FIRESTORE_NEW_DATA.image?.light) {
			documentLinks.push(FIRESTORE_NEW_DATA.image.light);
		}

		if (FIRESTORE_NEW_DATA.image?.dark) {
			documentLinks.push(FIRESTORE_NEW_DATA.image.dark);
		}

		if (type == 'trips') {
			const accommodationLinks = FIRESTORE_ACCOMMODATIONS_NEW_DATA.flatMap((acc) =>
				(acc?.images ?? []).map((image: any) => image?.link).filter(Boolean),
			);

			const galleryImages = FIRESTORE_NEW_DATA.gallery?.images || [];
			documentLinks.push(...accommodationLinks);
			documentLinks.push(...galleryImages);
		}

		deleteUnusedImages(path, documentLinks);
	}

	addSetResponse(translate('labels.image.check'), !IMAGE_UPLOAD_STATUS.hasErrors);
}

/** Build a day ID from the day's date field, matching the migration format (YYYYMMDD). */
function buildDayId(day: Record<string, any>, index: number): string {
	const date = day.date;
	if (
		date &&
		typeof date === 'object' &&
		typeof date.year === 'number' &&
		typeof date.month === 'number' &&
		typeof date.day === 'number'
	) {
		const y = String(date.year);
		const m = String(date.month).padStart(2, '0');
		const d = String(date.day).padStart(2, '0');
		return `${y}${m}${d}`;
	}
	return `day-${index + 1}`;
}

function buildItineraryDays() {
	const unused = new Set(getState().itinerary || []);
	for (const day of loadedItineraryDays.values()) unused.delete(day);

	const days = getItineraryArray().map((day, index) => {
		const key = dateObjectToKey(day.date);
		const original = loadedItineraryDays.get(key);
		return { ...original, ...day, id: original?.id || buildDayId(day, index) };
	});
	// Keep legacy days that the form could not represent, including duplicate
	// and out-of-range dates. Only days actually shown in the editor can be removed.
	for (const day of unused as Set<Record<string, any>>) {
		const id = day.id || buildDayId(day, days.length);
		if (!days.some((item) => item.id === id)) days.push({ ...day, id } as (typeof days)[number]);
	}
	return days;
}

/** Write accommodations, transportation, and itinerary to subcollections.
 *  Uses computeArrayDiff to only write items that actually changed,
 *  avoiding unnecessary Firestore writes. */
function writeTripSubcollections(ops: any) {
	const tripId = DOCUMENT_ID;
	if (!tripId) return;

	const protectAll = FIRESTORE_NEW_DATA.pin === 'all-data';

	// ── Accommodations ──────────────────────────────────────
	const accDiff = computeArrayDiff(publicTripChildren.accommodations, protectAll ? [] : FIRESTORE_ACCOMMODATIONS_NEW_DATA);
	for (const acc of accDiff.toSet) {
		if (acc.id) {
			ops.overwrite(`trips/${tripId}/accommodations/${acc.id}`, acc);
		}
	}
	for (const id of accDiff.toDelete) {
		ops.delete(`trips/${tripId}/accommodations/${id}`);
	}

	// ── Transportation ──────────────────────────────────────
	const { data: newLegs, viewMode } = FIRESTORE_TRANSPORTATION_NEW_DATA;
	const legsDiff = computeArrayDiff(publicTripChildren.transportation.legs, protectAll ? [] : newLegs);
	for (const leg of legsDiff.toSet) {
		if (leg.id) {
			ops.overwrite(`trips/${tripId}/transportation/${leg.id}`, leg);
		}
	}
	for (const id of legsDiff.toDelete) {
		ops.delete(`trips/${tripId}/transportation/${id}`);
	}

	// Only write _settings if viewMode changed
	const originalViewMode = publicTripChildren.transportation.settings?.viewMode;
	if (protectAll) {
		if (publicTripData.pin !== 'all-data' || publicTripChildren.transportation.legs.length) {
			ops.delete(`trips/${tripId}/transportation/_settings`);
		}
	} else if (!originalViewMode || originalViewMode !== (viewMode || 'simple')) {
		ops.set(`trips/${tripId}/transportation/_settings`, { viewMode: viewMode || 'simple' });
	}

	// ── Itinerary ───────────────────────────────────────────
	const itineraryDiff = computeArrayDiff(publicTripChildren.itinerary, protectAll ? [] : FIRESTORE_ITINERARY_NEW_DATA);
	for (const day of itineraryDiff.toSet) {
		const dayId = day.id;
		const { id: _removed, ...dayData } = day;
		ops.overwrite(`trips/${tripId}/itinerary/${dayId}`, dayData);
	}
	for (const id of itineraryDiff.toDelete) {
		ops.delete(`trips/${tripId}/itinerary/${id}`);
	}
}

export async function setTripData() {
	if (getID('destinations-enabled').checked) {
		for (const child of getChildIDs('has-destinations')) {
			const i = parseInt(child.split('-')[2]);
			setRequired(`select-destinations-${i}`);
		}
	}

	const type = 'trips';
	const checks = [validatePinField];
	const dataBuildingFunctions = [buildTripObject, buildExpensesObject];
	const batchFunctions = [
		setProtectedDataAndExpenses,
		writeTripSubcollections,
		(ops) => writeDestinationTripLinks(ops, FIRESTORE_ACCOMMODATIONS_NEW_DATA),
		writeQueuedPeople,
	];

	const saved = await setDocument({ type, checks, dataBuildingFunctions, batchFunctions, originalData: publicTripData });

	// A successful save is the point of no return for trip-duration edits:
	// parked (removed) itinerary days are now gone for good, so drop the stash.
	if (saved) {
		clearItineraryDurationStash();
	}
}
