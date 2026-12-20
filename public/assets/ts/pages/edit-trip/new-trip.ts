import { getTransportations } from '../../app/config.js';
import { cloneObject, getCategoryID, getChildIDs, getID, getJ, getNextJ } from '../../utils/dom.js';
import { addSelectorDS } from '../../ui/dynamic-select.js';
import {
	formattedDateToDate,
	getArrayOfDates,
	getDateTitle,
	getNextCategoryStartEnd,
	getTodayFormatted,
	getTomorrowFormatted,
} from '../../utils/dates.js';
import { addRemoveChildListener, registerVisibilityExport } from '../../theme/visibility.js';
import { loadImageSelector } from '../../data/firebase/storage.js';
import { translate } from '../../i18n/translation.js';
import { closeMessage, displayFullMessage, MESSAGE_PROPERTIES } from '../../utils/messages.js';
import { DESTINATIONS } from '../../data/state.js';
import {
	loadTransportationListeners,
	loadTransportationVisibility,
	applyTransportationTypeVisualization,
	updateTransportationTitle,
} from './categories/transportation.js';
import {
	loadAccommodationListeners,
	ACCOMMODATION_IMAGES,
	removeAccommodationImages,
	renderAccommodationImageCarousel,
} from './categories/accommodation.js';
import { addRemoveTransportationListener } from './support/event-listeners.js';
import { DateRangePicker } from '../../ui/date-range-picker.js';
import { markStagedChanges } from '../../ui/fields.js';
import { getTravelerOptionsHTML, renderTripTravelersWheel } from './categories/travelers.js';
import { switchPinLabel, switchPinVisibility } from './categories/basic-data/protected-data.js';
import {
	getDestinationsItemCheckbox,
	getActiveDestinationsSelectVisibility,
	getActiveDestinationsCheckboxOptions,
	getDestinationsItemCard,
	getActiveDestinationsCardOptions,
} from './categories/destination.js';
import {
	getItineraryTitleSelectOptions,
	loadItineraryListeners,
	updateItineraryTitle,
	reloadItinerary,
	clearItineraryDurationStash,
} from './categories/itinerary-module/itinerary-module.js';
import {
	syncAccommodationItinerary,
	syncTransportationItinerary,
} from './categories/itinerary-module/inner-itinerary/auto-populate.js';
import {
	countItineraryDestinationLinks,
	unlinkItineraryDestinationLinks,
} from './categories/itinerary-module/inner-itinerary/inner-itinerary.js';
import {
	getWallpaperSourceDestination,
	handleWallpaperSourceUnlink,
} from './categories/wallpaper-import.js';
import {
	updateActiveDestinationsHTMLs,
	reorganizeDestinationsCheckbox,
} from './categories/destination.js';
import {
	getCachedDestinationFolders,
	groupDestinationsByFolder,
} from '../../data/services/destination-folders.service.js';

export var DATAS = [];

// Guard so re-rendering the schedule (page loads + trip-duration changes) does
// not stack duplicate listeners on #itinerary-enabled.
let itineraryToggleListenerAttached = false;

const TODAY = getTodayFormatted();
const TOMORROW = getTomorrowFormatted();

// Register _add* functions for visibility module backward compat
registerVisibilityExport('_addTransportation', addTransportation);
registerVisibilityExport('_addAccommodations', addAccommodations);
registerVisibilityExport('_addDestinations', loadDestinations);
registerVisibilityExport('_addItinerary', loadItinerarySchedule);
export function loadNewTrip() {
	// Fresh editing session — parked days from a previous unsaved new trip must
	// not leak into this one.
	clearItineraryDurationStash();
	loadBasicFieldsNewTrip();
	loadItinerarySchedule();
	loadDestinations();
}

function loadBasicFieldsNewTrip() {
	getID('start').value = TODAY;
	getID('end').value = TOMORROW;

	getID('currency').value = 'BRL';

	// Registered people are selectable from the start; new trips begin with
	// nobody selected (same as the old travelers dialog).
	renderTripTravelersWheel([]);

	// New trips default to "no protection" — reflect that in the PIN section
	// visibility and button label (see #pin-disabled in trip.html).
	switchPinVisibility();
	switchPinLabel();

	// Enriched destination data sharing is enabled by default for new trips.
	const enrichedToggle = getID<HTMLInputElement>('enriched-destinations-enabled');
	if (enrichedToggle) enrichedToggle.checked = true;
}

const TRANSPORTATION_PICKERS = new Map<number, DateRangePicker>();

export function getTransportationPicker(j: number): DateRangePicker | undefined {
	return TRANSPORTATION_PICKERS.get(j);
}

export function addTransportation() {
	const j = getNextJ('transportation-box');

	$('#transportation-box').append(`
  <div id="transportation-inner-box-${j}" class="inner-box draggable">
        <div id="transportation-${j}" class="accordion-item accordion-transportation accordion-draggable" >
        <h2 class="accordion-header" id="heading-transportation-${j}">
          <button id="transportation-title-${j}" class="accordion-button collapsed" type="button" data-bs-toggle="collapse"
            data-bs-target="#collapse-transportation-${j}" aria-expanded="false" aria-controls="collapse-transportation-${j}">
            ${translate('trip.transportation.title')} ${j}
          </button>
        </h2>
        <div id="collapse-transportation-${j}" class="accordion-collapse collapse"
          aria-labelledby="heading-transportation-${j}" data-bs-parent="#transportation-box">
            <div class="accordion-body">
              <div class="import-fetch-wrapper">
                <button type="button" id="transportation-import-button-${j}" data-action="open-transportation-import"
                  data-index="${j}" class="editor-import-button" style="display:none"
                  title="${translate('trip.transportation.import.button')}"
                  aria-label="${translate('trip.transportation.import.button')}">
                  <i class="iconify" data-icon="heroicons:document-arrow-down-16-solid"></i>
                </button>
              </div>
              <div class="nice-form-group" style="display: none">
              <label>${translate('labels.id')}</label>
              <input id="transportation-id-${j}" type="text" disabled />
            </div>

            <fieldset class="nice-form-group" id="direction-box-${j}">
              <div class="modern-radio-group">
                <div class="nice-form-group">
                  <input type="radio" name="direction-${j}" id="departure-${j}" ${j === 1 ? 'checked' : ''} />
                  <label for="departure-${j}">${translate('trip.transportation.departure')}</label>
                </div>

                <div class="nice-form-group">
                  <input type="radio" name="direction-${j}" id="during-${j}"/>
                  <label for="during-${j}">${translate('trip.transportation.during')}</label>
                </div>

                <div class="nice-form-group">
                  <input type="radio" name="direction-${j}" id="return-${j}" ${j != 1 ? 'checked' : ''} />
                  <label for="return-${j}">${translate('trip.transportation.return')}</label>
                </div>
              </div>
            </fieldset>

            <div class="nice-form-group" id="people-box-${j}">
              <label>${translate('labels.traveler')}</label>
              <select ${getID('people-view').checked ? 'required' : ''} class="edit-select" id="transportation-person-select-${j}">
                <option value="">${translate('labels.select')}</option>
                ${getTravelerOptionsHTML()}
              </select>
            </div>

            <div class="nice-form-group">
              <label>Departure Point</label>
              <input id="departure-point-${j}" type="text" placeholder="Belo Horizonte" />
            </div>

            <div class="nice-form-group">
              <label>Arrival Point</label>
              <input id="arrival-point-${j}" type="text" placeholder="Las Vegas" />
            </div>
    
            <div class="nice-form-group">
              <label>${translate('trip.transportation.departure_arrival')}</label>
              <div class="date-range-picker" id="transportation-duration-${j}">
                <input required type="hidden" id="transportation-departure-date-${j}" />
                <input required type="hidden" id="transportation-arrival-date-${j}" />
              </div>
            </div>
    
            <div class="side-by-side-box">
              <div class="nice-form-group side-by-side">
                <label>${translate('trip.transportation.departure_time')}</label>
                <input required class="flex-input mini-box" id="departure-time-${j}" type="time" step="1" value="00:00" />
              </div>
              <div class="nice-form-group side-by-side">
                <label>${translate('trip.transportation.arrival_time')}</label>
                <input required class="flex-input mini-box" id="arrival-time-${j}" type="time" step="1" value="00:30" />
              </div>
            </div>
    
            <div class="nice-form-group">
              <label>Transportation Method</label>
              <select class="edit-select" required id="transportation-type-${j}">
                ${getTypeOptions()}
              </select>
            </div>

            <div class="nice-form-group">
              <label>${translate('trip.transportation.duration')}</label>
              <input class="flex-input" id="transportation-duration-other-${j}" type="text" inputmode="numeric" placeholder="HH:MM" />
            </div>

            <div class="nice-form-group" id="company-select-form-group-${j}">
              <label>${translate('labels.company')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <select class="edit-select" id="company-select-${j}" style="display: none;"></select>
              <input class="nice-form-group" id="company-${j}" type="text" placeholder="${translate('labels.company')}" />
            </div>

            <div class="nice-form-group">
              <label>${translate('labels.reservation.code')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <input id="reservation-transportation-${j}" type="text" placeholder="ABC123" />
            </div>

            <div class="nice-form-group">
              <label>${translate('labels.reservation.link')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <input id="transportation-link-${j}" type="url" placeholder="https://www.google.com/" value=""
                class="icon-right" />
            </div>

          </div>
    
          <div class="button-box-right-formatted">
            <button id="remove-transportation-${j}" class="btn btn-basic btn-format">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
                <path fill="currentColor" fill-rule="evenodd"
                    d="M8.106 2.553A1 1 0 0 1 9 2h6a1 1 0 0 1 .894.553L17.618 6H20a1 1 0 1 1 0 2h-1v11a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8H4a1 1 0 0 1 0-2h2.382l1.724-3.447ZM14.382 4l1 2H8.618l1-2h4.764ZM11 11a1 1 0 1 0-2 0v6a1 1 0 1 0 2 0v-6Zm4 0a1 1 0 1 0-2 0v6a1 1 0 1 0 2 0v-6Z"
                    clip-rule="evenodd"></path>
            </svg>
            </button>
          </div>
    
        </div>
      </div>
      <i class="iconify drag-icon" data-icon="mdi:drag"></i>
    </div>
      `);

	getID(`transportation-id-${j}`).value = getCategoryID('transportation', j);
	getID(`departure-point-${j}`).value = j == 1 ? '' : getID(`arrival-point-${j - 1}`).value;
	getID(`arrival-point-${j}`).value = j == 2 ? getID(`departure-point-${j - 1}`).value : '';
	getID(`transportation-departure-date-${j}`).value =
		j == 1
			? getID('start').value
			: j == 2
				? getID('end').value
				: getID(`transportation-arrival-date-${j - 1}`).value;
	getID(`transportation-arrival-date-${j}`).value = getID(
		`transportation-departure-date-${j}`,
	).value;

	// Initialize date range picker for this transportation
	const transportDurPicker = getID(`transportation-duration-${j}`);
	if (transportDurPicker) TRANSPORTATION_PICKERS.set(j, new DateRangePicker(transportDurPicker));

	loadTransportationListeners(j);
	loadTransportationVisibility(j);
	applyTransportationTypeVisualization(j);
	addRemoveTransportationListener(j);

	// Auto-add the new leg to the itinerary when the module is enabled.
	syncTransportationItinerary(j);

	function getTypeOptions() {
		let result = '';
		const transportation = getTransportations();
		for (const type of transportation.types) {
			const title = transportation.titles[type];
			if (!title) continue;
			result += `<option value="${type}">${translate(title)}</option>`;
		}
		return result;
	}
}

export function addAccommodations(syncItinerary = true) {
	const startEnd = getNextCategoryStartEnd('accommodations', 'check-out');
	const j = getNextJ('accommodations-box');
	$('#accommodations-box').append(`
      <div id="accommodations-inner-box-${j}" class="inner-box draggable">
        <div id="accommodations-${j}" class="accordion-item accordion-accommodations accordion-draggable" >
        <h2 class="accordion-header" id="heading-accommodations-${j}">
          <button id="accommodations-title-${j}" class="accordion-button collapsed" type="button" data-bs-toggle="collapse"
            data-bs-target="#collapse-accommodations-${j}" aria-expanded="false" aria-controls="collapse-accommodations-${j}">
            ${translate('trip.accommodation.accommodation')} ${j}
          </button>
        </h2>
        <div id="collapse-accommodations-${j}" class="accordion-collapse collapse"
          aria-labelledby="heading-accommodations-${j}" data-bs-parent="#accommodations-box">
            <div class="accordion-body">
              <div class="import-fetch-wrapper dropdown">
                <button type="button" id="accommodation-import-button-${j}" data-action="open-accommodation-source"
                  data-index="${j}" class="editor-import-button" style="display:none"
                  aria-expanded="false" aria-controls="accommodation-import-menu-${j}"
                  title="${translate('trip.accommodation.import.choose_source')}"
                  aria-label="${translate('trip.accommodation.import.choose_source')}">
                  <i class="iconify" data-icon="heroicons:document-arrow-down-16-solid"></i>
                </button>
                <div id="accommodation-import-menu-${j}" class="dropdown-menu dropdown-menu-end import-source-menu"
                  aria-labelledby="accommodation-import-button-${j}">
                  <button type="button" class="dropdown-item" data-action="open-accommodation-template" data-index="${j}">
                    ${translate('trip.template.import_button')}
                  </button>
                  <button type="button" class="dropdown-item" data-action="open-accommodation-import" data-index="${j}">
                    ${translate('trip.accommodation.import.button')}
                  </button>
                </div>
              </div>
              <div class="nice-form-group" style="display: none">
              <label>${translate('labels.id')}</label>
              <input id="accommodations-id-${j}" type="text" disabled />
            </div>

            <div class="nice-form-group">
              <input id="accommodations-breakfast-${j}" type="checkbox" class="switch">
              <label for="accommodations-breakfast-${j}">
                ${translate('trip.accommodation.breakfast')}
              </label>
            </div>

            <div class="nice-form-group">
              <label>${translate('labels.name')}</label>
              <input required id="accommodations-name-${j}" type="text" placeholder="${translate('trip.accommodation.name_placeholder')}" />
            </div>
    
            <div class="nice-form-group">
              <label>${translate('labels.address')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <input id="accommodations-address-${j}" type="text" placeholder="${translate('trip.accommodation.address_placeholder')}" />
            </div>
    
            <div class="nice-form-group">
              <label>${translate('trip.accommodation.stay_duration')}</label>
              <div class="date-range-picker" id="accommodations-duration-${j}">
                <input required type="hidden" id="check-in-${j}" value="${startEnd.start}" />
                <input required type="hidden" id="check-out-${j}" value="${startEnd.end}" />
              </div>
            </div>
    
            <div class="side-by-side-box">
              <div class="nice-form-group side-by-side">
                <label>${translate('trip.accommodation.checkin_time')}</label>
                <input class="flex-input mini-box" id="check-in-time-${j}" type="time" step="1" value="14:00" />
              </div>
              <div class="nice-form-group side-by-side">
                <label>${translate('trip.accommodation.checkout_time')}</label>
                <input class="flex-input mini-box" id="check-out-time-${j}" type="time" step="1" value="12:00" />
              </div>
            </div>
    
            <div class="nice-form-group">
              <label>${translate('labels.description.title')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <textarea id="accommodations-description-${j}" rows="2" placeholder="${translate('trip.accommodation.description_placeholder')}"></textarea>
            </div>

            <div class="nice-form-group">
              <label>${translate('trip.accommodation.payment_status')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <select id="accommodations-payment-status-${j}">
                <option value="">${translate('trip.accommodation.payment_status_options.none')}</option>
                <option value="prepaid">${translate('trip.accommodation.payment_status_options.prepaid')}</option>
                <option value="partial_prepaid">${translate('trip.accommodation.payment_status_options.partial_prepaid')}</option>
                <option value="pay_on_site">${translate('trip.accommodation.payment_status_options.pay_on_site')}</option>
              </select>
            </div>

            <div class="nice-form-group">
              <label>${translate('labels.reservation.code')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <input id="reservation-accommodations-${j}" type="text" placeholder="ABC123" />
            </div>
      
            <div class="nice-form-group">
              <label>${translate('labels.reservation.link')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <input id="reservation-accommodations-link-${j}" type="url" placeholder="https://www.google.com/" value=""
                class="icon-right" />
            </div>

            <div class="nice-form-group customization-box" id="accommodations-${j}-box">
              <label>${translate('labels.image.title_plural')} <span class="opcional"> (${translate('labels.optional')})</span></label>
              <div id="accommodation-images-carousel-${j}" class="image-slot-carousel"></div>
            </div>
          </div>
      
            <div class="button-box-right-formatted">
              <button id="remove-accommodations-${j}" class="btn btn-basic btn-format">
              <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">
                <path fill="currentColor" fill-rule="evenodd"
                    d="M8.106 2.553A1 1 0 0 1 9 2h6a1 1 0 0 1 .894.553L17.618 6H20a1 1 0 1 1 0 2h-1v11a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V8H4a1 1 0 0 1 0-2h2.382l1.724-3.447ZM14.382 4l1 2H8.618l1-2h4.764ZM11 11a1 1 0 1 0-2 0v6a1 1 0 1 0 2 0v-6Zm4 0a1 1 0 1 0-2 0v6a1 1 0 1 0 2 0v-6Z"
                    clip-rule="evenodd"></path>
              </svg>
              </button>
            </div>
          
        </div>
        </div>
        <i class="iconify drag-icon" data-icon="mdi:drag"></i>
      </div>
      `);

	getID(`accommodations-id-${j}`).value = getCategoryID('accommodations', j);
	addRemoveChildListener('accommodations', j, () => removeAccommodationImages(j));

	// Initialize date range picker for this accommodation
	const accommDurPicker = getID(`accommodations-duration-${j}`);
	const picker = new DateRangePicker(accommDurPicker);

	loadAccommodationListeners(j);
	ACCOMMODATION_IMAGES[j] = [];
	renderAccommodationImageCarousel(j);

	// Auto-add check-in/check-out to the itinerary when the module is enabled.
	if (syncItinerary) syncAccommodationItinerary(j);
	return picker;
}

export function loadDestinations() {
	if (!DESTINATIONS || DESTINATIONS.length === 0) return;

	let destinations = [...DESTINATIONS];
	destinations.sort((a, b) => a.title.localeCompare(b.title));
	getID('no-destinations').style.display = 'none';
	getID('has-destinations').style.display = 'flex';
	getID('all-destinations-used').style.display = 'none';

	const container = getID('destinations-checkboxes');
	container.innerHTML = '';
	container.classList.remove('has-expanded-folder');

	// Folders first (collapsed by default), then the destinations that are
	// not filed in any folder.
	const { groups, loose } = groupDestinationsByFolder(
		destinations,
		getCachedDestinationFolders(),
	);

	// Empty folders add nothing to the picker — only show the ones that
	// actually hold selectable destinations.
	const visibleGroups = groups.filter((group) => group.items.length > 0);

	for (const { folder, items } of visibleGroups) {
		container.insertAdjacentHTML('beforeend', getDestinationFolderGroupHTML(folder, items));
	}

	if (visibleGroups.length && loose.length) {
		container.insertAdjacentHTML(
			'beforeend',
			`<div class="destinations-loose-label">
				<i class="iconify" data-icon="material-symbols:label"></i>
				<span>${translate('index.folders.loose')}</span>
			</div>`,
		);
	}
	for (const destination of loose) {
		container.insertAdjacentHTML(
			'beforeend',
			getDestinationsItemCard(destination.id, destination.title),
		);
	}

	// Folder headers expand/collapse their group.
	for (const header of container.querySelectorAll('.destinations-folder-header')) {
		header.addEventListener('click', () => toggleDestinationFolderGroup(header));
	}

	// Card click: toggle selected, move to top of the selected group.
	// Unselecting a destination linked to itinerary items or used as the
	// wallpaper prompts the user before those links are removed.
	for (const card of container.querySelectorAll('.destination-card')) {
		card.addEventListener('click', () => handleDestinationCardClick(card));
	}

	getID('destinations-enabled')?.addEventListener('change', () => updateActiveDestinationsHTMLs());
}

/** Escape text before interpolating it into HTML (folder names are user input). */
function escapeFolderHTML(value: string): string {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;')
		.replace(/'/g, '&#39;');
}

/** Collapsible folder group for the trip destination picker. */
function getDestinationFolderGroupHTML(folder: { id: string; name: string }, items) {
	return `<div class="destinations-folder" data-folder-id="${escapeFolderHTML(folder.id)}">
		<button type="button" class="destinations-folder-header" aria-expanded="false">
			<i class="iconify" data-icon="material-symbols:folder"></i>
			<span class="destinations-folder-name">${escapeFolderHTML(folder.name)}</span>
			<span class="destinations-folder-count">${items.length}</span>
			<i class="iconify destinations-folder-chevron" data-icon="material-symbols:expand-more"></i>
		</button>
		<div class="destinations-folder-body">
			${items
				.map((destination) => getDestinationsItemCard(destination.id, destination.title))
				.join('')}
		</div>
	</div>`;
}

function toggleDestinationFolderGroup(header: Element) {
	const group = header.closest('.destinations-folder');
	if (!group) return;
	const expanded = !group.classList.contains('expanded');
	group.classList.toggle('expanded', expanded);
	header.setAttribute('aria-expanded', String(expanded));
	syncExpandedFolderFocusMode();
}

/**
 * Focus mode for the picker: while at least one folder is expanded, the
 * collapsed folder headers are hidden (`has-expanded-folder` on the list), so
 * the expanded folder gets the whole panel height. Collapsing every folder
 * brings the full list back.
 */
function syncExpandedFolderFocusMode(container: Element | null = null) {
	const target = container || getID('destinations-checkboxes');
	if (!target) return;
	target.classList.toggle(
		'has-expanded-folder',
		target.querySelector('.destinations-folder.expanded') !== null,
	);
}

/** Expand every folder that contains a selected destination (trip load). */
export function expandDestinationFoldersWithSelection() {
	const container = getID('destinations-checkboxes');
	if (!container) return;
	for (const group of container.querySelectorAll('.destinations-folder')) {
		if (!group.querySelector('.destination-card.selected')) continue;
		group.classList.add('expanded');
		group
			.querySelector('.destinations-folder-header')
			?.setAttribute('aria-expanded', 'true');
	}
	syncExpandedFolderFocusMode(container);
}

/**
 * Card click for the trip-level destination picker. Unselecting a destination
 * that is linked to itinerary items or used as the wallpaper asks the user for
 * confirmation before removing those links.
 */
async function handleDestinationCardClick(card: Element) {
	const destinationId = card.getAttribute('data-destination-id') || '';
	const wasSelected = card.classList.contains('selected');

	if (wasSelected && destinationId) {
		const linkInfo = getDestinationLinkInfo(destinationId);
		if (linkInfo.itineraryCount > 0 || linkInfo.isWallpaper) {
			const confirmed = await confirmDestinationUnlink(linkInfo);
			if (!confirmed) return; // keep the destination selected
		}
		unlinkDestinationReferences(destinationId, linkInfo);
	}

	card.classList.toggle('selected');
	markStagedChanges();
	if (card.classList.contains('selected')) {
		// Move to the top of its own group (folder body or the loose list) —
		// the folder organization is never changed by a selection.
		const parent = card.parentElement;
		if (parent) parent.prepend(card);
	}
	reorganizeDestinationsCheckbox();
	updateActiveDestinationsHTMLs();
}

function getDestinationLinkInfo(destinationId: string) {
	return {
		itineraryCount: countItineraryDestinationLinks(destinationId),
		isWallpaper: getWallpaperSourceDestination() === destinationId,
	};
}

function unlinkDestinationReferences(destinationId: string, linkInfo) {
	if (linkInfo.itineraryCount > 0) {
		unlinkItineraryDestinationLinks(destinationId);
		reloadItinerary(); // refresh itinerary DOM after clearing references
	}
	if (linkInfo.isWallpaper) {
		handleWallpaperSourceUnlink(destinationId);
	}
}

function confirmDestinationUnlink(linkInfo): Promise<boolean> {
	return new Promise((resolve) => {
		const properties = cloneObject(MESSAGE_PROPERTIES);
		properties.title = translate('destination.unlink.title');
		properties.content = getDestinationUnlinkContent(linkInfo);
		properties.buttons = [
			{
				type: 'cancel',
				action: () => {
					closeMessage();
					resolve(false);
				},
			},
			{
				type: 'confirm',
				action: () => {
					closeMessage();
					resolve(true);
				},
				label: 'destination.unlink.confirm',
			},
		];
		displayFullMessage(properties);
	});
}

function getDestinationUnlinkContent(linkInfo) {
	const items = [];
	if (linkInfo.itineraryCount > 0) {
		items.push(
			`<li>${translate('destination.unlink.itinerary', { count: linkInfo.itineraryCount })}</li>`,
		);
	}
	if (linkInfo.isWallpaper) {
		items.push(`<li>${translate('destination.unlink.wallpaper')}</li>`);
	}
	return `<p>${translate('destination.unlink.message')}</p><ul>${items.join('')}</ul>`;
}

export function loadItinerarySchedule() {
	const start = getID('start').value;
	const end = getID('end').value;

	DATAS = getArrayOfDates(formattedDateToDate(start), formattedDateToDate(end));

	const itineraryBox = getID('itinerary-box');
	let html = '';

	for (let j = 1; j <= DATAS.length; j++) {
		const data = DATAS[j - 1];
		let formattedDate = getDateTitle(data, 'weekday_day_month');

		html += `
      <div id="itinerary-day-${j}" class="accordion-item accordion-itinerary" >
      <h2 class="accordion-header" id="heading-itinerary-${j}">
        <button id="itinerary-title-${j}" class="accordion-button collapsed" type="button" data-bs-toggle="collapse"
          data-bs-target="#collapse-itinerary-${j}" aria-expanded="false"
          aria-controls="collapse-itinerary-${j}">
          ${formattedDate}
        </button>
      </h2>
      <div id="collapse-itinerary-${j}" class="accordion-collapse collapse"
        aria-labelledby="heading-itinerary-${j}" data-bs-parent="#itinerary-box">
        <div class="accordion-body">

          <div class="nice-form-group" id="itinerary-location-box-${j}" style="display: ${getActiveDestinationsSelectVisibility()}">
            <label>${translate('destination.title')}<span class="optional"> (${translate('labels.optional')})</span></label>
            <div class="destination-cards itinerary-cards" id="itinerary-location-${j}">
              ${getActiveDestinationsCardOptions('itinerary', j)}
            </div>
          </div>

          <div class="nice-form-group">
            <label>${translate('labels.title')}<span class="optional"> (${translate('labels.optional')})</span></label>
              <select class="edit-select" id="itinerary-inner-title-select-${j}" style="display: block;">
                ${getItineraryTitleSelectOptions()}
              </select>  
            <input class="nice-form-group" id="itinerary-inner-title-${j}" maxlength="25" type="text" placeholder="São Paulo" style="display: none;">
          </div>

          <div class='period-box' id='itinerary-early-morning-${j}'>
            <label>${translate('datetime.time_of_day.early_hours')}</label>
            <div class="inner-itinerary draggable-area" data-group="itinerary-${j}" id="inner-itinerary-early-morning-${j}"></div>
          </div>

          <div class='period-box' id='itinerary-morning-${j}'>
            <label>${translate('datetime.time_of_day.morning')}</label>
            <div class="inner-itinerary draggable-area" data-group="itinerary-${j}" id="inner-itinerary-morning-${j}"></div>
          </div>

          <div class='period-box' id='itinerary-afternoon-${j}'>
            <label>${translate('datetime.time_of_day.afternoon')}</label>
            <div class="inner-itinerary draggable-area" data-group="itinerary-${j}" id="inner-itinerary-afternoon-${j}"></div>
          </div>

          <div class='period-box' id='itinerary-night-${j}'>
            <label>${translate('datetime.time_of_day.evening')}</label>
            <div class="inner-itinerary draggable-area" data-group="itinerary-${j}" id="inner-itinerary-night-${j}"></div>
          </div>

          <div class="button-box-right-formatted" id="itinerary-add-box-${j}" style="display: block; margin-top: 24px">
            <button id="itinerary-add-${j}" class="btn btn-theme" data-action="open-inner-itinerary" data-index="${j}">
              <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24">
                <g fill="currentColor" fill-rule="evenodd" clip-rule="evenodd">
                  <path d="M2 12C2 6.477 6.477 2 12 2s10 4.477 10 10s-4.477 10-10 10S2 17.523 2 12Zm10-8a8 8 0 1 0 0 16a8 8 0 0 0 0-16Z">
                  </path>
                  <path d="M13 7a1 1 0 1 0-2 0v4H7a1 1 0 1 0 0 2h4v4a1 1 0 1 0 2 0v-4h4a1 1 0 1 0 0-2h-4V7Z">
                  </path>
                </g>
              </svg>
              ${translate('labels.add')}
            </button>
          </div>

        </div>
      </div>
    </div>`;
	}
	itineraryBox.innerHTML = html;

	for (const child of getChildIDs('itinerary-box')) {
		const j = getJ(child);
		getID(`itinerary-inner-title-select-${j}`).addEventListener('change', () =>
			updateItineraryTitle(j),
		);
		getID(`itinerary-inner-title-${j}`).addEventListener('change', () => updateItineraryTitle(j));
		// Destination card clicks (select + auto-title) are handled here.
		loadItineraryListeners(j);
	}

	if (!itineraryToggleListenerAttached) {
		itineraryToggleListenerAttached = true;
		getID('itinerary-enabled').addEventListener('change', () => reloadItinerary());
	}
}
