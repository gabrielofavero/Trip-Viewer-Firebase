import { getID } from '../../../../utils/dom.js';
import { ACTIVE_CATEGORY, CONTENT, getDataSet } from '../../destination.js';
import { PLANNED_DESTINATION } from '../trip.js';
import { getActiveEntryTravelOptions, hasTripTravelContext } from '../trip-travel.js';
import { FILTER_OPTIONS, loadFilterOptions } from './filter.js';
import { loadSortOptions, SORT_OPTIONS } from './sort.js';
import { closeDrawer, isDrawerOpen, openDrawer } from './support/drawer.js';
import { getPriceBuckets, getPrices } from './support/price-bucket.js';
import { hasEntriesWithoutRegion } from './support/regions.js';

export const FILTER_SORT_KEYS_ORDER = {
	planned: ['planned', 'not_planned'],
	prices: ['-', '$', '$$', '$$$', '$$$$', 'default'],
	scores: ['5', '4', '3', '2', '1', 'default'],
};

export const FILTER_SORT_DATA = {};

// Loading Action
export function loadSortAndFilter(force = false) {
	loadFilterOptions(force);
	loadSortOptions(force);
	loadSortAndFilterVisibility();
}

function loadSortAndFilterVisibility() {
	const onlyOne = CONTENT.length === 1;

	getID('sort').style.display = onlyOne ? 'none' : '';
	getID('filter').style.display = onlyOne || noFilters() ? 'none' : '';

	function noFilters() {
		return !(
			shouldDisplayPlanned() ||
			shouldDisplayScores() ||
			shouldDisplayRegions() ||
			shouldDisplayPrices() ||
			shouldDisplayTravel()
		);
	}
}

export function loadFilterSortingData(titles) {
	if (!FILTER_SORT_DATA[ACTIVE_CATEGORY]) {
		FILTER_SORT_DATA[ACTIVE_CATEGORY] = {};
	}
	for (const title in titles) {
		let data;
		switch (title) {
			case 'region':
				data = getDataSet('regions');
				data.delete('');
				break;
			case 'planned':
				data = getDataSet('planned');
				break;
			case 'scores':
				data = getDataSet('rating');
				break;
			case 'prices':
				data = getPriceBuckets();
		}
		FILTER_SORT_DATA[ACTIVE_CATEGORY][title] = data || new Set();
	}
}

// Drawer
function deactivateFilterSortContainerButtons() {
	const container = getID('filter-sort-container');
	if (!container) return;

	container
		.querySelectorAll('.filter-sort.active')
		.forEach((btn) => btn.classList.remove('active'));
}

function activateFilterSortContainerButton(buttonEl) {
	if (!buttonEl) return;

	deactivateFilterSortContainerButtons();
	buttonEl.classList.add('active');
}

export function openFilterSortDrawer({ triggerId, getInnerHTML, clickAction, loadAction }) {
	const trigger = getID(triggerId);
	const title = trigger.innerText;

	if (isDrawerOpen() && title === getID('drawerTitle').innerText) {
		closeDrawer();
		return;
	}

	const actions = {
		click: clickAction,
		load: loadAction,
		close: deactivateFilterSortContainerButtons,
	};

	openDrawer(title, getInnerHTML(), actions);
	activateFilterSortContainerButton(trigger);
}

// Helpers
export function shouldDisplayRegions() {
	const REGIONS = getDataSet('regions');
	REGIONS.delete('');
	// Show the region section when there is something it can actually filter:
	// more than one region, or at least one entry with no region defined (the
	// "no region defined" option).
	return REGIONS.size > 0 && (REGIONS.size > 1 || hasEntriesWithoutRegion(CONTENT));
}

export function shouldDisplayPlanned() {
	const planned = PLANNED_DESTINATION[ACTIVE_CATEGORY];
	return !!planned && Object.keys(planned).length > 0;
}

export function shouldDisplayScores() {
	const ratings = getDataSet('rating');
	return ratings.size > 1;
}

export function shouldDisplayPrices() {
	const prices = getPrices();
	return prices.size > 1;
}

/**
 * Travel sort/filter only make sense inside a trip context (mounted with a
 * tripId, trip enrichment enabled, destination associated with that trip) and
 * only when at least one entry of the active category has valid travel data.
 */
export function shouldDisplayTravel() {
	if (!hasTripTravelContext()) return false;
	return CONTENT.some((entry) => getActiveEntryTravelOptions(entry.id).length > 0);
}

/**
 * Drops cached sort/filter option maps for every category. Called on every
 * destination mount (view lightbox re-mounts the component, possibly with a
 * different trip context) so the travel section appears/disappears correctly.
 */
export function resetSortAndFilterCache() {
	for (const key of Object.keys(FILTER_OPTIONS)) {
		if (key !== 'titles') delete FILTER_OPTIONS[key];
	}
	for (const key of Object.keys(SORT_OPTIONS)) {
		if (key !== 'titles') delete SORT_OPTIONS[key];
	}
}
