import {
	getChildIDs,
	getID,
	getJ,
	getOrCreateCategoryID,
} from '../../../utils/dom.js';
import {
	convertFromDateObject,
	formattedDateToDateObject,
	getDateString,
	getTimeStringFromDate,
} from '../../../utils/dates.js';
import { markStagedChanges, validateLink } from '../../../ui/fields.js';
import { closeAccordions, openLastAccordion } from '../../../ui/accordion.js';
import { translate } from '../../../i18n/translation.js';
import { renderImageSlotCarousel } from '../../../ui/image-slot-picker.js';
import type { ImageSlot } from '../../../ui/image-slot-picker.js';
import { addAccommodations } from '../new-trip.js';
import { getState } from '../../../data/state.js';
import { syncAccommodationItinerary } from './itinerary-module/inner-itinerary/auto-populate.js';

export var ACCOMMODATION_IMAGES: Record<number, ImageSlot[]> = {};

export function getAccommodationArray(protectedReservationCodes = false) {
	let result = [];
	for (const id of getChildIDs('accommodations-box')) {
		const j = getJ(id);
		const accommodationId = getOrCreateCategoryID('accommodations', j);
		const saved = getState().accommodations?.find((item) => item.id === accommodationId);
		result.push({
			...saved,
			order: result.length,
			breakfast: getID(`accommodations-breakfast-${j}`).checked,
			dates: {
				...saved?.dates,
				checkIn: readAccommodationCheck('in', j, saved?.dates?.checkIn),
				checkOut: readAccommodationCheck('out', j, saved?.dates?.checkOut),
			},
			description: getID(`accommodations-description-${j}`).value,
			address: getID(`accommodations-address-${j}`).value,
			id: accommodationId,
			images: getAccommodationImages(j),
			reservation: protectedReservationCodes ? '' : getID(`reservation-accommodations-${j}`).value,
			link: protectedReservationCodes ? '' : getID(`reservation-accommodations-link-${j}`).value,
			paymentStatus: getID(`accommodations-payment-status-${j}`).value,
			name: getID(`accommodations-name-${j}`).value,
		});
	}
	return result;
}

function readAccommodationCheck(side: 'in' | 'out', j: number, saved) {
	const date = getID(`check-${side}-${j}`).value;
	const time = getID(`check-${side}-time-${j}`).value;
	if (saved) {
		const originalDate = convertFromDateObject(saved);
		const originalTime = saved.hour != null ? getTimeStringFromDate(originalDate, false, true) : '';
		if (date === getDateString(originalDate, 'yyyy-mm-dd') && time === originalTime) return saved;
	}
	const result = formattedDateToDateObject(date, time);
	if (time) return result;
	const { year, month, day } = result;
	return { year, month, day };
}

export function getProtectedAccommodationObject() {
	let result = {};
	for (const childID of getChildIDs('accommodations-box')) {
		const j = getJ(childID);
		const id = getID(`accommodations-id-${j}`).value;
		const reservation = getID(`reservation-accommodations-${j}`).value;
		const link = getID(`reservation-accommodations-link-${j}`).value;
		result[id] = { reservation, link };
	}
	return result;
}

function getAccommodationImages(j) {
	return (ACCOMMODATION_IMAGES[j] || []).map((image) => ({
		description: image.description || '',
		link: image.link || '',
	}));
}

export function loadCheckIn(accommodation, j) {
	loadAccommodationCheck('checkIn', 'in', accommodation, j);
}

export function loadCheckOut(accommodation, j) {
	loadAccommodationCheck('checkOut', 'out', accommodation, j);
}

function loadAccommodationCheck(chave, checkTipo, accommodation, j) {
	const stored = accommodation.dates?.[chave];
	const data = stored && convertFromDateObject(stored);
	const valid = data && Number.isFinite(data.getTime());
	getID(`check-${checkTipo}-${j}`).value = valid ? getDateString(data, 'yyyy-mm-dd') : '';
	getID(`check-${checkTipo}-time-${j}`).value = valid && stored.hour != null ? getTimeStringFromDate(data, false, true) : '';
}

// Listener
export function loadAccommodationListeners(j) {
	// Link Validation
	getID(`reservation-accommodations-link-${j}`).addEventListener('change', () =>
		validateLink(`reservation-accommodations-link-${j}`),
	);

	// Nome
	getID(`accommodations-name-${j}`).addEventListener('change', function () {
		if (getID(`accommodations-name-${j}`).value) {
			getID(`accommodations-title-${j}`).innerText = getID(`accommodations-name-${j}`).value;
		}
	});

	// Keep the check-in/check-out itinerary items of this stay in sync with its
	// name, dates and times.
	for (const field of [
		`accommodations-name-${j}`,
		`check-in-${j}`,
		`check-out-${j}`,
		`check-in-time-${j}`,
		`check-out-time-${j}`,
	]) {
		getID(field)?.addEventListener('change', () => syncAccommodationItinerary(j));
	}
}

export function accommodationsAddListenerAction() {
	closeAccordions('accommodations');
	addAccommodations();
	openLastAccordion('accommodations');
}

// Carousel rendering — one card per photo (logo-picker-card proportions)
// plus a single "add photo" card while slots remain (max 5).
export function renderAccommodationImageCarousel(j) {
	const images = ACCOMMODATION_IMAGES[j] || [];
	renderImageSlotCarousel({
		containerId: `accommodation-images-carousel-${j}`,
		images,
		maxSlots: 5,
		addLabel: translate('labels.image.add_photo'),
		extraFields: 'label',
		onChanged: () => markStagedChanges(),
		dialogTitle: (index) =>
			index === images.length
				? translate('labels.image.add_photo')
				: translate('labels.image.photo_n', { n: index + 1 }),
	});
}

/** Clear the photos of an accommodation (used when the stay itself is removed). */
export function removeAccommodationImages(j) {
	ACCOMMODATION_IMAGES[j] = [];
	markStagedChanges();
}
