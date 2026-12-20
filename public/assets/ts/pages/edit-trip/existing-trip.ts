import {
	PIN,
	switchPinVisibility,
	switchPinLabel,
	getCurrentPreferencePIN,
} from './categories/basic-data/protected-data.js';
import { setExpensesData } from './edit-trip.js';
import { loadExpenses } from './categories/expenses.js';
import { DOCUMENT_ID } from '../../data/state.js';
import { setCurrentPreferencePIN } from './categories/basic-data/set-protected-data.js';
import { setTravelers, renderTripTravelersWheel } from './categories/travelers.js';
import { loadCustomizationImageData, setCurrentLight } from './categories/customization.js';
import {
	addTransportation,
	addAccommodations,
	getTransportationPicker,
	loadDestinations,
	expandDestinationFoldersWithSelection,
	loadItinerarySchedule,
	DATAS,
} from './new-trip.js';
import { GALLERY_ITEMS, renderGalleryCarousel } from './categories/gallery.js';
import {
	loadTransportationVisibility,
	updateTransportationTitle,
	applyTransportationTypeVisualization,
	buildTransportationPersonSelect,
} from './categories/transportation.js';
import {
	ACCOMMODATION_IMAGES,
	renderAccommodationImageCarousel,
	loadCheckIn,
	loadCheckOut,
} from './categories/accommodation.js';
import {
	loadActiveDestinations,
	reorganizeDestinationsCheckbox,
	updateActiveDestinationsCardsHTML,
} from './categories/destination.js';
import {
	setItineraryData,
	applyLoadedItineraryData,
	getItineraryArray,
	clearItineraryDurationStash,
	loadedItineraryDays,
} from './categories/itinerary-module/itinerary-module.js';
import { autoPopulateItineraryFromTrip } from './categories/itinerary-module/inner-itinerary/auto-populate.js';
import { loadExcludedAutoKeys } from './categories/itinerary-module/inner-itinerary/auto-excluded.js';
import { displayError } from '../../utils/messages.js';
import { translate } from '../../i18n/translation.js';
import { getState } from '../../data/state.js';
import { cloneObject, getID, getOptionsFromSelect } from '../../utils/dom.js';
import {
	convertFromDateObject,
	dateObjectToKey,
	getDateString,
	getTimeStringFromDate,
	jsDateToKey,
} from '../../utils/dates.js';
import { validateTravelersObject } from '../../models/traveler.model.js';
import { applyPeopleToTravelers } from '../../data/services/people.service.js';
import { get } from '../../data/firebase/database.js';
import { getHTMLpage, setPageName } from '../../app/main.js';

export async function loadTripData() {
	try {
		loadBasicTripData();
		loadCustomizationData();
		await loadExpensesData();
		loadTransportationData();
		loadAccommodationData();
		await loadDestinationsData();
		loadItineraryData();
		loadGalleryData();

		setPageName(`${translate('labels.edit')} ${getState().title}`);
	} catch (error) {
		displayError(error);
		throw error;
	}
}

function loadBasicTripData() {
	getID('title').value = getState().title;
	const currency = getState().currency;
	const currencySelect = getID<HTMLSelectElement>('currency');
	if (currency && !getOptionsFromSelect('currency').includes(currency)) {
		currencySelect.add(new Option(currency, currency));
	}
	currencySelect.value = currency || '';

	const start = getState().start && convertFromDateObject(getState().start);
	const end = getState().end && convertFromDateObject(getState().end);

	getID('start').value = start && Number.isFinite(start.getTime()) ? getDateString(start, 'yyyy-mm-dd') : '';
	getID('end').value = end && Number.isFinite(end.getTime()) ? getDateString(end, 'yyyy-mm-dd') : '';

	// Refresh registered names/photos from the people registry before the
	// travelers UI renders (also strips photos from unregistered people).
	setTravelers(applyPeopleToTravelers(cloneObject(getState().travelers)));
	validateTravelersObject();
	renderTripTravelersWheel();
	setCurrentPreferencePIN(getState().pin);
	switchPinVisibility();
	switchPinLabel();
}

export function loadCustomizationData(state?) {
	// Images
	const image = getState().image || {};
	const colors = getState().colors || {};
	const links = getState().links || {};

	getID('images-enabled').checked = image.active === true;
	getID('images-enabled-content').style.display = image.active === true ? 'block' : 'none';

	loadCustomizationImageData(image.background, 'link-background');
	loadCustomizationImageData(image.light, 'link-logo-light');
	loadCustomizationImageData(image.dark, 'link-logo-dark');

	// Cores
	const lightColor = getID('light-color');
	const darkColor = getID('dark-color');

	if (colors.light) lightColor.value = colors.light;
	if (colors.dark) darkColor.value = colors.dark;
	setCurrentLight(lightColor.value);
	getID('colors-enabled').checked = colors.active === true;
	getID('colors-enabled-content').style.display = colors.active === true ? 'block' : 'none';

	// Visibility (theme mode)
	const visibility = getState().visibility;
	if (visibility && getID('theme-enabled')) {
		const isLightOnly = visibility.light && !visibility.dark;
		const isDarkOnly = !visibility.light && visibility.dark;
		const isForced = isLightOnly || isDarkOnly;

		getID('theme-enabled').checked = isForced;
		if (isForced) {
			getID('theme-enabled-content').style.display = 'block';
			if (isDarkOnly) {
				(getID('theme-mode-dark') as HTMLInputElement).checked = true;
			} else {
				(getID('theme-mode-light') as HTMLInputElement).checked = true;
			}
		}
	}

	// Custom Links
	getID('links-enabled').checked = links.active === true;
	getID('links-enabled-content').style.display = links.active === true ? 'block' : 'none';
	for (const key of ['attachments', 'drive', 'maps', 'pdf', 'ppt', 'sheet', 'vaccine']) {
		getID(`link-${key}`).value = links[key] ?? '';
	}
}

async function loadExpensesData() {
	if (getState().modules.expenses === true) {
		getID('expenses-enabled').checked = true;
		getID('expenses-enabled-content').style.display = 'block';
	}

	const getPath = PIN.current
		? `expenses/protected/${PIN.current}/${DOCUMENT_ID}`
		: `expenses/${DOCUMENT_ID}`;

	setExpensesData(await get(getPath, false, true));

	loadExpenses();
}

async function loadTransportationData() {
	if (getState().modules.transportation === true) {
		getID('transportation-enabled').checked = true;
		getID('transportation-enabled-content').style.display = 'block';
		getID('transportation-add-box').style.display = 'block';
	}
	// Migration 13 changed 'simple-view'→'simple', 'leg-view'→'leg' in Firestore.
	// Map back to the radio button IDs used in the HTML.
	const rawViewMode = getState().transportation.viewMode || 'simple-view';
	const viewModeId =
		rawViewMode === 'simple'
			? 'simple-view'
			: rawViewMode === 'leg'
				? 'leg-view'
				: rawViewMode === 'people'
					? 'people-view'
					: rawViewMode;
	(getID(viewModeId) || getID('simple-view')).checked = true;

	for (let j = 1; j <= getState().transportation.data.length; j++) {
		addTransportation();
		const transport = getState().transportation.data[j - 1];

		// Only override the direction radio for valid stored values. Missing /
		// legacy directions keep addTransportation()'s default (departure for
		// the first leg, return for the rest) so legs stay distributed in leg
		// view instead of all collapsing into "While traveling".
		if (['departure', 'during', 'return'].includes(transport.direction)) {
			const directionRadio = getID(`${transport.direction}-${j}`);
			if (directionRadio) directionRadio.checked = true;
		}

		const person = transport.person;
		if (person) {
			buildTransportationPersonSelect(`transportation-person-select-${j}`, person);
		}

		const loadDate = (key, timeInput) => {
			const stored = transport.dates?.[key];
			const date = stored && convertFromDateObject(stored);
			const valid = date && Number.isFinite(date.getTime());
			getID(`${timeInput}-${j}`).value = valid ? getTimeStringFromDate(date, false, true) : '';
			return valid ? getDateString(date, 'yyyy-mm-dd') : '';
		};
		const departure = loadDate('departure', 'departure-time');
		const arrival = loadDate('arrival', 'arrival-time');
		getTransportationPicker(j)?.setRange(departure, arrival, false);

		getID(`transportation-type-${j}`).value = transport.type;
		const company = transport.company;
		if (company) {
			loadTransportationVisibility(j);
			if (getOptionsFromSelect(`company-select-${j}`).includes(company)) {
				getID(`company-select-${j}`).value = company;
			} else {
				getID(`company-select-${j}`).value = 'other';
				getID(`company-${j}`).value = company;
				loadTransportationVisibility(j);
			}
		}

		getID(`transportation-id-${j}`).value = transport.id;
		getID(`transportation-duration-other-${j}`).value = transport.duration ?? '';
		getID(`reservation-transportation-${j}`).value = transport.reservation ?? '';
		getID(`departure-point-${j}`).value = transport.points?.origin ?? '';
		getID(`arrival-point-${j}`).value = transport.points?.destination ?? '';
		getID(`transportation-link-${j}`).value = transport.link ?? '';

		updateTransportationTitle(j);
	}
	applyTransportationTypeVisualization();
}

function loadAccommodationData() {
	if (getState().modules.accommodations === true) {
		getID('accommodations-enabled').checked = true;
		getID('accommodations-enabled-content').style.display = 'block';
		getID('accommodations-add-box').style.display = 'block';
	}

	for (let j = 1; j <= getState().accommodations.length; j++) {
		const picker = addAccommodations(false);
		const accommodation = getState().accommodations[j - 1];
		// The saved state is the diff baseline. Editing photos must never mutate it.
		ACCOMMODATION_IMAGES[j] = cloneObject(accommodation.images || []);

		getID(`accommodations-id-${j}`).value = accommodation.id;
		getID(`accommodations-breakfast-${j}`).checked = accommodation.breakfast;
		getID(`accommodations-name-${j}`).value = accommodation.name ?? '';
		getID(`accommodations-title-${j}`).innerText =
			accommodation.name || getID(`accommodations-title-${j}`).innerText;
		getID(`accommodations-address-${j}`).value = accommodation.address ?? '';
		getID(`accommodations-description-${j}`).value = accommodation.description ?? '';
		getID(`accommodations-payment-status-${j}`).value = accommodation.paymentStatus || '';
		getID(`reservation-accommodations-${j}`).value = accommodation.reservation || '';
		getID(`reservation-accommodations-link-${j}`).value = accommodation.link ?? '';

		renderAccommodationImageCarousel(j);
		loadCheckIn(accommodation, j);
		loadCheckOut(accommodation, j);
		picker.setRange(getID(`check-in-${j}`).value, getID(`check-out-${j}`).value, false);
	}
}

async function loadDestinationsData() {
	if (getHTMLpage() === 'edit-listing' || getState().modules.destinations === true) {
		if (getID('destinations-enabled')) {
			getID('destinations-enabled').checked = true;
		}
		getID('destinations-enabled-content').style.display = 'flex';
		getID('no-destinations').style.display = 'none';
		getID('has-destinations').style.display = 'flex';
	} else {
		getID('no-destinations').style.display = 'block';
		getID('has-destinations').style.display = 'none';
	}

	loadDestinations();
	// Enriched destination data is shared by default (missing flag = enabled;
	// unchecking hides it on the destination page without deleting the data).
	const enrichedToggle = getID<HTMLInputElement>('enriched-destinations-enabled');
	if (enrichedToggle) {
		enrichedToggle.checked = getState().enrichedDestinations !== false;
	}

	const destinations = getState().destinations || getState().destinationRefs;
	if (!destinations || !destinations.length) return;
	const cards = document.querySelectorAll('#destinations-checkboxes .destination-card');
	for (const destination of destinations) {
		const id = destination.id || destination.destinationId;
		for (const card of cards) {
			if (card.getAttribute('data-destination-id') === id) {
				card.classList.add('selected');
				break;
			}
		}
	}
	// Order the selected cards inside their own group and reveal the folders
	// that hold destinations of this trip.
	reorganizeDestinationsCheckbox();
	expandDestinationFoldersWithSelection();
	await loadActiveDestinations();
}

export function loadItineraryData() {
	// Fresh DB-backed load — parked days from an earlier unsaved session must
	// not be restored on top of the saved trip data.
	clearItineraryDurationStash();

	if (getState().modules.itinerary === true) {
		getID('itinerary-enabled').checked = true;
		getID('itinerary-enabled-content').style.display = 'block';
	}

	loadItinerarySchedule();
	applyStoredItineraryDays();
	updateActiveDestinationsCardsHTML('itinerary');

	// Pre-fill from transportations/accommodations when the itinerary is
	// enabled: the items it already has are kept, and the sources whose item
	// was deleted by hand stay out.
	loadExcludedAutoKeys(getState().itineraryAutoExcluded);
	if (getID('itinerary-enabled')?.checked) {
		autoPopulateItineraryFromTrip();
	}

	setItineraryData(cloneObject(getState().itinerary));
}

/**
 * YYYYMMDD key of a stored itinerary day, taken from its date and falling back
 * to its document id, which is itself built from that date. Returns null when
 * the document carries no usable date.
 */
function getStoredDayKey(day) {
	if (day?.date?.year > 0 && day.date.month > 0 && day.date.day > 0) {
		return dateObjectToKey(day.date);
	}
	const id = String(day?.id || '');
	return /^\d{8}/.test(id) ? id.slice(0, 8) : null;
}

/**
 * Apply the trip's stored days to the rendered day tabs.
 *
 * Days are matched by DATE, never by array position: on a trip whose stored days
 * don't fill every day of its range (legacy documents, a changed duration), a
 * positional match shifts every day after a gap onto the wrong tab — the day's
 * items go missing from the tab that should show them and its title/destination
 * selection is copied onto another day, which the following save then persists.
 * Documents without a usable date fall back to their `day-N` id and finally to
 * their original order.
 */
function applyStoredItineraryDays() {
	loadedItineraryDays.clear();
	const byDate = {};
	const byPosition = {};
	const undated = [];

	for (const day of getState().itinerary || []) {
		const key = getStoredDayKey(day);
		const position = /^day-(\d+)$/.exec(String(day?.id || ''));

		if (key) {
			if (!byDate[key]) byDate[key] = day;
		} else if (position) {
			byPosition[Number(position[1])] = day;
		} else {
			undated.push(day);
		}
	}

	let undatedIndex = 0;
	let j = 1;
	while (getID(`itinerary-title-${j}`)) {
		const dateKey = DATAS[j - 1] ? jsDateToKey(DATAS[j - 1]) : null;
		let data = (dateKey && byDate[dateKey]) || byPosition[j];

		if (!data && undatedIndex < undated.length) {
			data = undated[undatedIndex++];
		}
		if (data) {
			if (dateKey) loadedItineraryDays.set(dateKey, data);
			applyLoadedItineraryData(j, data);
		}
		j++;
	}
}

function loadGalleryData() {
	if (getState().modules.gallery === true) {
		getID('gallery-enabled').checked = true;
		getID('gallery-enabled-content').style.display = 'block';
	}

	const gallery = getState().gallery;
	const size = gallery?.images?.length || 0;
	GALLERY_ITEMS.length = 0;
	for (let i = 0; i < size; i++) {
		GALLERY_ITEMS.push({
			title: gallery.titles?.[i] || '',
			category: gallery.categories?.[i] || '',
			description: gallery.descriptions?.[i] || '',
			link: gallery.images?.[i] || '',
		});
	}

	renderGalleryCarousel();
}
