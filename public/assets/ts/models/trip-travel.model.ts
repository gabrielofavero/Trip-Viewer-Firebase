// ======= Trip Travel Model =======
// Pure data transformation functions for the trip-enriched destination data
// (distance / duration / transport between a trip accommodation and a
// destination entry). See docs/implementation-plans/20261219-enriched-destination-data.md.

import { translate } from '../i18n/translation.js';
import { getRandomID } from '../utils/dom.js';
import type {
	Destination,
	DestinationTripLink,
	DistanceUnit,
	PlaceItem,
	TravelOption,
	TravelTransport,
	Trip,
} from './schema.js';

/** Transportation methods, in display order. */
export const TRAVEL_TRANSPORTS: TravelTransport[] = [
	'walk',
	'car',
	'bus',
	'metro',
	'train',
	'public_transport',
	'plane',
	'bike',
	'boat',
	'other',
];

/** Distance units in display order — metric first (resolved decision 4). */
export const DISTANCE_UNITS: DistanceUnit[] = ['m', 'km', 'mi', 'yd', 'ft'];

/** Thresholds used by the travel-time filters (resolved decision 2). */
export const TRAVEL_FILTER_LIMITS = {
	/** "less than 30 min" filters */
	short: 30,
	/** "more than 1h away" filter — no option shorter than 1 h */
	long: 60,
} as const;

export type TravelFilterValue = 'under_30_walk' | 'under_30_any' | 'over_60_any';

/** Travel-time filter options (value + i18n label key), in drawer order. */
export const TRAVEL_FILTER_OPTIONS: { value: TravelFilterValue; labelKey: string }[] = [
	{ value: 'under_30_walk', labelKey: 'destination.filter.travel.under_30_walk' },
	{ value: 'under_30_any', labelKey: 'destination.filter.travel.under_30_any' },
	{ value: 'over_60_any', labelKey: 'destination.filter.travel.over_60_any' },
];

export type TravelSortValue = 'shortest_first' | 'longest_first';

/** Travel-time sort values, in drawer order. */
export const TRAVEL_SORT_VALUES: TravelSortValue[] = ['shortest_first', 'longest_first'];

const METERS_PER_UNIT: Record<DistanceUnit, number> = {
	m: 1,
	km: 1000,
	mi: 1609.344,
	yd: 0.9144,
	ft: 0.3048,
};

// ======= Guards =======

export function isTravelTransport(value: unknown): value is TravelTransport {
	return typeof value === 'string' && TRAVEL_TRANSPORTS.includes(value as TravelTransport);
}

export function isDistanceUnit(value: unknown): value is DistanceUnit {
	return typeof value === 'string' && value in METERS_PER_UNIT;
}

// ======= Formatting =======

/** Convert a distance to meters; invalid distances return Infinity (sort last). */
export function toMeters(
	distance: { value: number | string; unit: DistanceUnit } | null | undefined,
): number {
	if (!distance || !isDistanceUnit(distance.unit)) return Infinity;
	const value = Number(distance.value);
	if (!Number.isFinite(value) || value < 0) return Infinity;
	return value * METERS_PER_UNIT[distance.unit];
}

/** Human-readable distance, e.g. "900 m", "1.2 km". */
export function formatDistance(
	distance: { value: number | string; unit: DistanceUnit } | null | undefined,
): string {
	if (!distance) return '';
	const value = Number(distance.value);
	if (!Number.isFinite(value) || value < 0) return '';
	const rounded = Number(value.toFixed(2));
	const unit = isDistanceUnit(distance.unit) ? distance.unit : '';
	return `${rounded} ${unit}`.trim();
}

/** Human-readable duration, e.g. "15 min", "1 h 05 min", "2 h". */
export function formatDuration(minutes: number): string {
	const total = Math.max(0, Math.round(Number(minutes) || 0));
	const h = Math.floor(total / 60);
	const m = total % 60;
	if (h === 0) return translate('destination.tripTravel.duration.minutes', { m: String(m) });
	if (m === 0) return translate('destination.tripTravel.duration.hours', { h: String(h) });
	return translate('destination.tripTravel.duration.hours_minutes', {
		h: String(h),
		m: String(m).padStart(2, '0'),
	});
}

/** Localized transport method label (falls back to the raw key when missing). */
export function getTransportLabel(transport: TravelTransport | string): string {
	return translate(`destination.tripTravel.transport.${transport}`);
}

/**
 * Card line text — e.g. "15 min from Hotel X by Walk (900 m)".
 * Returns '' when there is no option or no accommodation name (nothing to show).
 */
export function getTravelCardText(
	link: Pick<DestinationTripLink, 'accommodationName'> | null | undefined,
	option: TravelOption | null | undefined,
): string {
	if (!link || !option) return '';
	const accommodation = String(link.accommodationName || '').trim();
	if (!accommodation) return '';
	return translate('destination.tripTravel.card', {
		duration: formatDuration(option.durationMinutes),
		accommodation,
		transport: getTransportLabel(option.transport),
		distance: formatDistance(option.distance),
	});
}

// ======= Normalization / sorting =======

/** Validate and normalize one stored/edited travel option. Returns null when invalid. */
export function normalizeTravelOption(option: unknown): TravelOption | null {
	if (!option || typeof option !== 'object') return null;
	const candidate = option as {
		transport?: unknown;
		durationMinutes?: unknown;
		distance?: { value?: unknown; unit?: unknown };
	};
	if (!isTravelTransport(candidate.transport)) return null;

	const duration = Number(candidate.durationMinutes);
	if (!Number.isFinite(duration) || duration < 0) return null;

	const distance = candidate.distance;
	if (!distance || typeof distance !== 'object' || !isDistanceUnit(distance.unit)) return null;
	const value = Number(distance.value);
	if (!Number.isFinite(value) || value < 0) return null;

	return {
		transport: candidate.transport,
		durationMinutes: Math.round(duration),
		distance: { value, unit: distance.unit },
	};
}

/** Sort options by distance ascending, then duration, then transport order. */
export function sortTravelOptions(options: TravelOption[] = []): TravelOption[] {
	return options
		.map((option, index) => ({ option, index }))
		.sort((a, b) => {
			const da = toMeters(a.option.distance);
			const db = toMeters(b.option.distance);
			if (da !== db) {
				if (da === Infinity) return 1;
				if (db === Infinity) return -1;
				return da - db;
			}
			if (a.option.durationMinutes !== b.option.durationMinutes) {
				return a.option.durationMinutes - b.option.durationMinutes;
			}
			const ta = TRAVEL_TRANSPORTS.indexOf(a.option.transport);
			const tb = TRAVEL_TRANSPORTS.indexOf(b.option.transport);
			return ta !== tb ? ta - tb : a.index - b.index;
		})
		.map((entry) => entry.option);
}

/** Entry travel options for a trip association link — validated and sorted. */
export function getEntryTravelOptions(
	entry: Pick<PlaceItem, 'tripTravel'> | null | undefined,
	linkId: string | null | undefined,
): TravelOption[] {
	if (!entry || !linkId) return [];
	const raw = entry.tripTravel?.[linkId];
	if (!Array.isArray(raw)) return [];
	return sortTravelOptions(
		raw
			.map((option) => normalizeTravelOption(option))
			.filter((option): option is TravelOption => option !== null),
	);
}

/** The default (shortest-distance) option — options are sorted by distance ascending. */
export function getDefaultTravelOption(options: TravelOption[] = []): TravelOption | null {
	return sortTravelOptions(options)[0] || null;
}

/**
 * Advance the selected option index (wraps around).
 * Resets per page load (selection is not persisted) — resolved decision 8.
 */
export function cycleTravelOption(
	options: TravelOption[] = [],
	index = 0,
): { option: TravelOption | null; index: number } {
	if (!options.length) return { option: null, index: 0 };
	const next = ((Math.trunc(Number(index)) || 0) + 1 + options.length) % options.length;
	return { option: options[next], index: next };
}

// ======= Sort / filter predicates =======

/** Smallest distance in meters among the options (Infinity when none). */
export function minTravelDistanceMeters(options: TravelOption[] = []): number {
	if (!options.length) return Infinity;
	return Math.min(...options.map((option) => toMeters(option.distance)));
}

/** Smallest duration in minutes among the options (Infinity when none). */
export function minTravelDuration(options: TravelOption[] = []): number {
	if (!options.length) return Infinity;
	return Math.min(...options.map((option) => option.durationMinutes));
}

/**
 * Travel-time filter predicate (resolved decision 2):
 *  - under_30_walk: a walking option under 30 min
 *  - under_30_any:  any option under 30 min
 *  - over_60_any:   options exist and none is shorter than 60 min
 * Entries without travel options never match a travel filter.
 */
export function matchesTravelFilter(
	options: TravelOption[] = [],
	filterValue: TravelFilterValue | string,
): boolean {
	if (!options.length) return false;
	switch (filterValue) {
		case 'under_30_walk':
			return options.some(
				(option) =>
					option.transport === 'walk' && option.durationMinutes < TRAVEL_FILTER_LIMITS.short,
			);
		case 'under_30_any':
			return options.some((option) => option.durationMinutes < TRAVEL_FILTER_LIMITS.short);
		case 'over_60_any':
			return minTravelDuration(options) >= TRAVEL_FILTER_LIMITS.long;
		default:
			return true;
	}
}

/**
 * Comparator for the travel-time sort (shortest duration from the
 * accommodation first). Entries without travel info (Infinity) always sort
 * last, in both directions.
 */
export function compareTravelDuration(
	a: TravelOption[] = [],
	b: TravelOption[] = [],
	longestFirst = false,
): number {
	const da = minTravelDuration(a);
	const db = minTravelDuration(b);
	if (da === db) return 0;
	if (da === Infinity) return 1;
	if (db === Infinity) return -1;
	return longestFirst ? db - da : da - db;
}

// ======= Trip linkage =======

/** Find the destination → trip association link for a trip. */
export function getTripLink(
	destination: Pick<Destination, 'associatedTrips'> | null | undefined,
	tripId: string | null | undefined,
): DestinationTripLink | null {
	if (!destination || !tripId || !Array.isArray(destination.associatedTrips)) return null;
	return destination.associatedTrips.find((link) => link?.tripId === tripId) || null;
}

/** Whether the trip shares its enriched destination data (missing flag = enabled). */
export function isTripEnrichmentEnabled(
	trip: Pick<Trip, 'enrichedDestinations'> | null | undefined,
): boolean {
	return trip?.enrichedDestinations !== false;
}

/** New 5-char association id, unique among the destination's links. */
export function createTripLinkId(existingIds: string[] = []): string {
	return getRandomID({ pool: existingIds.filter(Boolean) });
}
