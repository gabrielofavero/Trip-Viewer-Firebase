import { getChildIDs, getID, getIDs, getJ } from '../../../utils/dom.js';
import { getHTMLpage } from '../../../app/main.js';
import { translate } from '../../../i18n/translation.js';
import { loadItineraryListeners } from './itinerary-module/itinerary-module.js';
import { getDestinationMetadata } from '../../../data/services/destination.service.js';
import { getState } from '../../../data/state.js';

var DESTINATIONS = [];
export var DESTINOS_DATA = {};
export var ACTIVE_DESTINATIONS = [];

/**
 * Build the destinationRefs array for the trip doc. Each entry carries the
 * destination id plus denormalized metadata (title, image, per-category
 * "has entries" booleans, version) so view.html can render the destinations
 * section without fetching the destination documents on load.
 */
export async function getDestinationsArray() {
	const saved = getState().destinationRefs || getState().destinations || [];
	const container = getID('destinations-checkboxes');
	const cards = Array.from(container.querySelectorAll<HTMLElement>('.destination-card'));
	const availableIds = new Set(cards.map((card) => card.dataset.destinationId));
	const result = await Promise.all(cards.filter((card) => card.classList.contains('selected')).map(async (card) => {
		const destinationId = card.dataset.destinationId;
		const existing = saved.find((ref) => (ref.id || ref.destinationId) === destinationId);
		const { destinations: _resolved, ...metadata } = existing || {};
		const title = card.querySelector('.destination-card-name')?.textContent?.trim() || '';
		const entry = { ...metadata, id: destinationId, title };
		try {
			const meta = await getDestinationMetadata(destinationId);
			if (meta) Object.assign(entry, meta);
		} catch (e) {
			console.warn(`Failed to load metadata for destination ${destinationId}:`, e);
		}
		return entry;
	}));
	for (const ref of saved) {
		const id = ref.id || ref.destinationId;
		if (id && !availableIds.has(id)) result.push(ref);
	}
	return result;
}

// Active Destinations
export async function loadActiveDestinations(firstBoot = true) {
	let result = [];
	const container = getID('destinations-checkboxes');
	// Cards may be nested inside destination-folder groups, so look for every
	// selected card in the container instead of only its direct children.
	for (const card of container.querySelectorAll('.destination-card.selected')) {
		const title = card.querySelector('.destination-card-name')?.textContent?.trim() || '';
		const destinationId = card.getAttribute('data-destination-id') || '';

		result.push({ title, destinationId });
	}

	ACTIVE_DESTINATIONS = result;
	notifyActiveDestinationsChanged();
}

/** Lets other modules (e.g. wallpaper import) react to link changes. */
function notifyActiveDestinationsChanged() {
	document.dispatchEvent(new CustomEvent('trip:activeDestinationsChanged'));
}

export async function updateActiveDestinationsHTMLs() {
	await loadActiveDestinations(false);

	if (getHTMLpage() === 'edit-trip') {
		updateActiveDestinationsCardsHTML('itinerary');
	}
}

function getActiveDestinationsSelectOptions(activeDestinations = ACTIVE_DESTINATIONS) {
	let result = `<option value="">${translate('destination.undefined')}</option>`;
	for (const dest of activeDestinations) {
		result += `<option value="${dest.destinationId}">${dest.title}</option>`;
	}
	return result;
}

export function getActiveDestinationsSelectVisibility() {
	return ACTIVE_DESTINATIONS.length > 0 ? 'block' : 'none';
}

// Destination Cards for Itinerary
export function updateActiveDestinationsCardsHTML(type, j?) {
	const visibility = ACTIVE_DESTINATIONS.length > 0 ? 'block' : 'none';
	const values = ACTIVE_DESTINATIONS.map((dest) => dest.id);

	function write(type, j) {
		const container = getID(`${type}-location-${j}`);
		if (!container) return;

		getID(`${type}-location-box-${j}`).style.display = visibility;

		// Collect currently selected values before rebuild
		const selectedValues: string[] = [];
		for (const card of container.querySelectorAll('.destination-card.selected')) {
			const id = card.getAttribute('data-destination-id');
			if (id) selectedValues.push(id);
		}

		container.innerHTML = getActiveDestinationsCardOptions(type, j);

		// Re-select previously selected cards
		for (const card of container.querySelectorAll('.destination-card')) {
			const destinationId = card.getAttribute('data-destination-id');
			if (selectedValues.includes(destinationId)) {
				card.classList.add('selected');
				container.prepend(card);
			}
		}

		// Card clicks select the destination and update the day title
		// immediately (auto-title when the day has no title yet).
		if (type === 'itinerary') {
			loadItineraryListeners(j);
		}
	}

	if (j) {
		write(type, j);
	} else {
		const childs = getChildIDs(`${type}-box`);
		for (const child of childs) {
			const innerJ = getJ(child);
			write(type, innerJ);
		}
	}
}

export function getActiveDestinationsCheckboxOptions(
	type,
	j,
	activeDestinations = ACTIVE_DESTINATIONS,
) {
	let items = [];
	for (let k = 1; k <= activeDestinations.length; k++) {
		const dest = activeDestinations[k - 1];
		items.push(getDestinationsItemCheckbox(j, dest.destinationId, dest.title, type, k));
	}
	return items.join('');
}

function getActiveDestinationsCheckboxOptionWithID(checkboxOption, type) {
	return checkboxOption.replace(/check-destinations/g, `check-${type}`);
}

export function addValuesForActiveDestinationsCheckbox(type, j, values) {
	const fieldsetID = `${type}-location-${j}`;
	for (const containerID of getChildIDs(fieldsetID)) {
		const ids = getIDs(containerID);
		const checkbox = getID(`check-${type}-${ids}`);
		if (values.includes(checkbox.value)) {
			checkbox.checked = true;
		}
	}
}

export function getDestinationsItemCheckbox(j, destinationId, title, type = 'destinations', k?) {
	if (!j) {
		console.error('Error in _getDestinationsItemCheckbox: j is undefined or null.');
	}
	const ids = k ? `${j}-${k}` : j;
	return `<div class="nice-form-group" id="checkbox-${ids}">
                <input type="checkbox" id="check-${type}-${ids}" value="${destinationId}">
                <label id=check-${type}-label-${ids} for="check-${type}-${ids}">${title}</label>
            </div>`;
}

export function getDestinationsItemCard(destinationId: string, title: string): string {
	return `<div class="destination-card" data-destination-id="${destinationId}">
                <span class="destination-card-name">${title}</span>
            </div>`;
}

function loadDestinationsCheckboxListeners(type, j) {
	switch (type) {
		case 'itinerary':
			loadItineraryListeners(j);
	}
}

export function getDestinationsFromCheckbox(type, j) {
	let result = [];
	for (const child of getChildIDs(`${type}-location-${j}`)) {
		const k = child.split('-')[2];
		const checkbox = getID(`check-${type}-${j}-${k}`);
		if (checkbox.checked) {
			result.push({
				title: getID(`check-${type}-label-${j}-${k}`).innerText,
				destinationId: checkbox.value,
			});
		}
	}
	return result;
}

// Card-based versions for itinerary (label-location-x)
export function getActiveDestinationsCardOptions(
	type: string,
	j: number,
	activeDestinations = ACTIVE_DESTINATIONS,
): string {
	let items: string[] = [];
	for (const dest of activeDestinations) {
		items.push(getDestinationsItemCard(dest.destinationId, dest.title));
	}
	return items.join('');
}

export function getDestinationsFromCards(type: string, j: number) {
	let result: { title: string; destinationId: string }[] = [];
	const container = getID(`${type}-location-${j}`);
	if (!container) return result;
	for (const card of container.querySelectorAll('.destination-card.selected')) {
		const title = card.querySelector('.destination-card-name')?.textContent?.trim() || '';
		const destinationId = card.getAttribute('data-destination-id') || '';
		result.push({ title, destinationId });
	}
	return result;
}

export function addValuesForActiveDestinationsCards(type: string, j: number, values: string[]) {
	const container = getID(`${type}-location-${j}`);
	if (!container) return;
	for (const card of container.querySelectorAll('.destination-card')) {
		const destinationId = card.getAttribute('data-destination-id');
		if (values.includes(destinationId)) {
			card.classList.add('selected');
			container.prepend(card);
		}
	}
}

/**
 * Reorder the destination picker cards: inside every group (each destination
 * folder body, plus the container itself for the loose destinations) selected
 * cards come first in click order, followed by the unselected cards sorted
 * alphabetically. Group wrappers are never moved, so a card always stays in
 * its folder.
 */
function reorganizeDestinationsCheckbox() {
	const container = document.getElementById('destinations-checkboxes');
	if (!container) return;

	const groups: HTMLElement[] = [];
	for (const child of Array.from(container.children)) {
		if (!child.classList.contains('destinations-folder')) continue;
		const body = child.querySelector<HTMLElement>('.destinations-folder-body');
		if (body) groups.push(body);
	}
	// Loose destination cards are direct children of the container.
	groups.push(container);

	for (const group of groups) {
		const cards = Array.from(group.children).filter(
			(child): child is HTMLElement => child.classList.contains('destination-card'),
		);
		if (!cards.length) continue;

		const selected: HTMLElement[] = [];
		const unselected: HTMLElement[] = [];
		for (const card of cards) {
			if (card.classList.contains('selected')) selected.push(card);
			else unselected.push(card);
		}

		const labelOf = (card: HTMLElement) =>
			card.querySelector('.destination-card-name')?.textContent?.trim().toLowerCase() || '';
		unselected.sort((a, b) => labelOf(a).localeCompare(labelOf(b)));

		// Selected cards stay in their clicked order (current DOM order = click order)
		for (const card of [...selected, ...unselected]) group.appendChild(card);
	}
}

export { reorganizeDestinationsCheckbox };

// Other (Generic)
function getDestinationTitle(destinationId) {
	if (!destinationId) return '';
	for (const dest of DESTINATIONS) {
		if (dest.id === destinationId) {
			return dest.title;
		}
	}
}
