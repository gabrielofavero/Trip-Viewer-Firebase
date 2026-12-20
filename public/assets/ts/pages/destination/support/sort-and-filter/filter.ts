import { translate } from '../../../../i18n/translation.js';
import { getPriceLabel, isPriceInBucketRange } from '../../../../models/destination.model.js';
import {
	matchesTravelFilter,
	TRAVEL_FILTER_OPTIONS,
} from '../../../../models/trip-travel.model.js';
import { ACTIVE_CATEGORY, CONTENT, isPlanned } from '../../destination.js';
import { getActiveEntryTravelOptions } from '../trip-travel.js';
import {
	FILTER_SORT_DATA,
	loadFilterSortingData,
	openFilterSortDrawer,
	shouldDisplayPlanned,
	shouldDisplayPrices,
	shouldDisplayRegions,
	shouldDisplayScores,
	shouldDisplayTravel,
} from './sort-and-filter.js';
import {
	filterDrawerOptionClickAction,
	filterDrawerOptionLoadAction,
	getFilterDrawerInnerHTML,
} from './support/drawer.js';
import { getFilterPreferences } from './support/preferences.js';
import { getPrices } from './support/price-bucket.js';
import { getEntryRegions, hasEntriesWithoutRegion } from './support/regions.js';

export const FILTER_OPTIONS: Record<string, Record<string, Record<string, string>>> = {};

// Main Action
export function filter(entries = CONTENT) {
	const preferences = getFilterPreferences();
	const isPlannedEnabled = shouldDisplayPlanned() && preferences.planned !== 'everything';
	const isPricesEnabled = shouldDisplayPrices() && preferences.prices !== 'everything';
	const isScoresEnabled = shouldDisplayScores() && preferences.scores !== 'everything';
	// `none` is not a real region — it is the "no region defined" option, so it
	// cannot be validated against the set of known region names.
	const isRegionsEnabled =
		shouldDisplayRegions() &&
		preferences.region !== 'everything' &&
		(preferences.region === 'none' ||
			FILTER_SORT_DATA[ACTIVE_CATEGORY].region.has(preferences.region));
	// Unknown/old stored values (or no trip context) never filter the grid.
	const isTravelEnabled =
		shouldDisplayTravel() && !!preferences.travel && preferences.travel !== 'everything';

	return entries.filter((entry) => {
		const item = entry.item;
		if (
			(isPlannedEnabled && shouldFilterByPlanned(entry.id)) ||
			(isPricesEnabled && shouldFilterByPrices(item)) ||
			(isScoresEnabled && shouldFilterByScores(item)) ||
			(isRegionsEnabled && shouldFilterByRegions(item)) ||
			(isTravelEnabled && shouldFilterByTravel(entry.id))
		) {
			return false;
		}
		return true;
	});

	function shouldFilterByPlanned(id) {
		const planned = isPlanned(id);
		return (
			(planned && preferences.planned === 'not_planned') ||
			(!planned && preferences.planned === 'planned')
		);
	}

	function shouldFilterByPrices(item) {
		const value = item.price;

		if (value === '$$$$') {
			return false;
		}

		if (value != 'default' && preferences.prices != 'default') {
			return !isPriceInBucketRange(preferences.prices, value);
		}

		return value != preferences.prices;
	}

	function shouldFilterByScores(item) {
		const value = item.rating;

		if (['default', '1'].includes(value)) {
			return true;
		}

		return Number(value) < Number(preferences.scores);
	}

	function shouldFilterByRegions(item) {
		const value = getEntryRegions(item);
		// "No region defined" keeps the entries that have NO region and hides
		// the ones that do.
		if (preferences.region === 'none') {
			return value.length > 0;
		}
		return !value.includes(preferences.region);
	}

	/** Entries without travel data never match a travel filter. */
	function shouldFilterByTravel(id) {
		return !matchesTravelFilter(getActiveEntryTravelOptions(id), preferences.travel);
	}
}

// Options
export function loadFilterOptions(force = false) {
	if (FILTER_OPTIONS[ACTIVE_CATEGORY] && !force) {
		return;
	}

	loadTitles();
	loadFilterSortingData(FILTER_OPTIONS.titles);

	FILTER_OPTIONS[ACTIVE_CATEGORY] = {};
	const options = FILTER_OPTIONS[ACTIVE_CATEGORY];

	if (shouldDisplayPlanned()) {
		options.planned = {
			planned: translate('destination.filter.planned.planned'),
			not_planned: translate('destination.filter.planned.not_planned'),
		};
	}

	if (shouldDisplayScores()) {
		options.scores = {
			5: translate('destination.filter.scores.5'),
			4: translate('destination.filter.scores.4'),
			3: translate('destination.filter.scores.3'),
			2: translate('destination.filter.scores.2'),
		};
	}

	if (shouldDisplayRegions()) {
		const regions = new Set(
			Array.from(FILTER_SORT_DATA[ACTIVE_CATEGORY].region)
				.map((r: string) => r?.trim())
				.filter(Boolean)
				.sort((a, b) => a.localeCompare(b)),
		);
		options.region = {};
		// Only offer "no region defined" when there is at least one entry that
		// would match it — otherwise it would just empty the grid.
		if (hasEntriesWithoutRegion(CONTENT)) {
			options.region.none = translate('destination.filter.region.none');
		}
		for (const region of regions) {
			options.region[region] = region;
		}
	}

	if (shouldDisplayPrices()) {
		options.prices = {};
		const prices = Array.from(getPrices()) as string[];

		if (prices.length === 2 && prices[0] === '-' && ['$', '$$', '$$$'].includes(prices[1])) {
			prices.pop();
		}

		for (const price of prices) {
			options.prices[price] = getPriceLabel(price);
		}
	}

	if (shouldDisplayTravel()) {
		options.travel = {};
		for (const option of TRAVEL_FILTER_OPTIONS) {
			options.travel[option.value] = translate(option.labelKey);
		}
	}

	function loadTitles() {
		if (!FILTER_OPTIONS.titles) {
			FILTER_OPTIONS.titles = {
				planned: translate('destination.filter.planned.title'),
				scores: translate('destination.filter.scores.title'),
				region: translate('destination.filter.region.title'),
				prices: translate('destination.filter.price.title'),
				travel: translate('destination.filter.travel.title'),
			};
		}
	}
}

// Drawer
export function openFilterDrawer() {
	openFilterSortDrawer({
		triggerId: 'filter',
		getInnerHTML: getFilterDrawerInnerHTML,
		clickAction: filterDrawerOptionClickAction,
		loadAction: filterDrawerOptionLoadAction,
	});
}
