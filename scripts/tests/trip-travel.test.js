const assert = require('node:assert/strict');
const { test } = require('node:test');
const esbuild = require('esbuild');

// Stub the browser-only imports (i18n + DOM utilities) with deterministic,
// dictionary-backed stand-ins so the pure model is exercised directly.
const TRANSLATIONS = {
	'destination.tripTravel.duration.minutes': '{{m}} min',
	'destination.tripTravel.duration.hours': '{{h}} h',
	'destination.tripTravel.duration.hours_minutes': '{{h}} h {{m}} min',
	'destination.tripTravel.card': '{{duration}} from {{accommodation}} by {{transport}} ({{distance}})',
	'destination.tripTravel.transport.walk': 'Walk',
	'destination.tripTravel.transport.car': 'Car',
	'destination.tripTravel.transport.metro': 'Metro',
};

const stubPlugin = {
	name: 'stub-browser-imports',
	setup(build) {
		build.onResolve({ filter: /i18n\/translation\.js$/ }, () => ({
			path: 'translation',
			namespace: 'stub',
		}));
		build.onResolve({ filter: /utils\/dom\.js$/ }, () => ({ path: 'dom', namespace: 'stub' }));
		build.onLoad({ filter: /.*/, namespace: 'stub' }, (args) => {
			if (args.path === 'translation') {
				return {
					contents: `const dict = ${JSON.stringify(TRANSLATIONS)};
exports.translate = (key, replacements = {}) => {
	let out = key in dict ? dict[key] : key;
	for (const [k, v] of Object.entries(replacements)) {
		out = out.replace('{{' + k + '}}', String(v));
	}
	return out;
};`,
				};
			}
			return { contents: "exports.getRandomID = () => 'abc12';" };
		});
	},
};

const modelPromise = esbuild
	.build({
		entryPoints: ['public/assets/ts/models/trip-travel.model.ts'],
		bundle: true,
		write: false,
		format: 'cjs',
		platform: 'node',
		plugins: [stubPlugin],
	})
	.then((result) => {
		const module = { exports: {} };
		const fn = new Function('module', 'exports', result.outputFiles[0].text);
		fn(module, module.exports);
		return module.exports;
	});

const option = (transport, durationMinutes, value, unit) => ({
	transport,
	durationMinutes,
	distance: { value, unit },
});

test('distance conversion normalizes every unit to meters', async () => {
	const m = await modelPromise;
	assert.equal(m.toMeters({ value: 900, unit: 'm' }), 900);
	assert.equal(m.toMeters({ value: 1.5, unit: 'km' }), 1500);
	assert.equal(m.toMeters({ value: 1, unit: 'mi' }), 1609.344);
	assert.equal(m.toMeters({ value: 1, unit: 'yd' }), 0.9144);
	assert.equal(m.toMeters({ value: 10, unit: 'ft' }), 3.048);
	assert.equal(m.toMeters({ value: -1, unit: 'm' }), Infinity);
	assert.equal(m.toMeters({ value: 1, unit: 'parsec' }), Infinity);
	assert.equal(m.toMeters(null), Infinity);
});

test('formatting helpers render distances and durations', async () => {
	const m = await modelPromise;
	assert.equal(m.formatDistance({ value: 900, unit: 'm' }), '900 m');
	assert.equal(m.formatDistance({ value: 1.234, unit: 'km' }), '1.23 km');
	assert.equal(m.formatDistance({ value: 2, unit: 'km' }), '2 km');
	assert.equal(m.formatDistance({ value: -1, unit: 'm' }), '');

	assert.equal(m.formatDuration(15), '15 min');
	assert.equal(m.formatDuration(60), '1 h');
	assert.equal(m.formatDuration(75), '1 h 15 min');
	assert.equal(m.formatDuration(0), '0 min');
});

test('units are ordered metric first and transports match the resolved list', async () => {
	const m = await modelPromise;
	assert.deepEqual(m.DISTANCE_UNITS, ['m', 'km', 'mi', 'yd', 'ft']);
	assert.deepEqual(m.TRAVEL_TRANSPORTS, [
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
	]);
});

test('normalizeTravelOption rejects invalid values and rounds duration', async () => {
	const m = await modelPromise;
	assert.equal(m.normalizeTravelOption(null), null);
	assert.equal(m.normalizeTravelOption({ transport: 'teleporter', durationMinutes: 5, distance: { value: 1, unit: 'km' } }), null);
	assert.equal(m.normalizeTravelOption(option('walk', -5, 1, 'km')), null);
	assert.equal(m.normalizeTravelOption(option('walk', 5, 1, 'lunar')), null);
	assert.equal(m.normalizeTravelOption(option('walk', 5, -1, 'km')), null);
	assert.deepEqual(m.normalizeTravelOption(option('walk', 12.6, 1.2, 'km')), option('walk', 13, 1.2, 'km'));
});

test('getEntryTravelOptions validates, sorts by distance then duration and ignores missing links', async () => {
	const m = await modelPromise;
	const entry = {
		tripTravel: {
			linkA: [
				option('metro', 25, 3, 'km'),
				option('walk', 20, 1200, 'm'),
				option('walk', 18, 1200, 'm'),
				{ transport: 'walk' }, // invalid — dropped
				option('bus', 40, 1.2, 'km'),
			],
			other: [option('walk', 5, 100, 'm')],
		},
	};

	const options = m.getEntryTravelOptions(entry, 'linkA');
	assert.deepEqual(options, [
		option('walk', 18, 1200, 'm'),
		option('walk', 20, 1200, 'm'),
		option('bus', 40, 1.2, 'km'),
		option('metro', 25, 3, 'km'),
	]);
	assert.deepEqual(m.getEntryTravelOptions(entry, 'missing'), []);
	assert.deepEqual(m.getEntryTravelOptions(entry, ''), []);
	assert.deepEqual(m.getEntryTravelOptions(null, 'linkA'), []);

	assert.deepEqual(m.getDefaultTravelOption(options), option('walk', 18, 1200, 'm'));
	assert.equal(m.getDefaultTravelOption([]), null);
});

test('cycleTravelOption wraps around and resets to index 0 without options', async () => {
	const m = await modelPromise;
	const options = [option('walk', 18, 1200, 'm'), option('metro', 25, 3, 'km')];
	assert.equal(m.cycleTravelOption(options, 0).index, 1);
	assert.equal(m.cycleTravelOption(options, 1).index, 0);
	assert.equal(m.cycleTravelOption(options, 5).index, 0);
	assert.deepEqual(m.cycleTravelOption([], 3), { option: null, index: 0 });
});

test('travel filters follow the resolved thresholds', async () => {
	const m = await modelPromise;
	const walking = [option('walk', 20, 1.2, 'km'), option('metro', 9, 3, 'km')];
	assert.equal(m.matchesTravelFilter(walking, 'under_30_walk'), true);
	assert.equal(m.matchesTravelFilter(walking, 'under_30_any'), true);
	assert.equal(m.matchesTravelFilter(walking, 'over_60_any'), false);

	const far = [option('car', 90, 40, 'km'), option('bus', 70, 40, 'km')];
	assert.equal(m.matchesTravelFilter(far, 'under_30_walk'), false);
	assert.equal(m.matchesTravelFilter(far, 'under_30_any'), false);
	assert.equal(m.matchesTravelFilter(far, 'over_60_any'), true);

	// 60 minutes exactly = "no method shorter than 1 h"
	assert.equal(m.matchesTravelFilter([option('car', 60, 30, 'km')], 'over_60_any'), true);
	assert.equal(m.matchesTravelFilter([option('car', 59, 30, 'km')], 'over_60_any'), false);

	// walking over 30 min with a fast metro is not "under 30 min walk"
	const slowWalk = [option('walk', 45, 3, 'km'), option('metro', 12, 3, 'km')];
	assert.equal(m.matchesTravelFilter(slowWalk, 'under_30_walk'), false);
	assert.equal(m.matchesTravelFilter(slowWalk, 'under_30_any'), true);

	// No travel info never matches a travel filter
	assert.equal(m.matchesTravelFilter([], 'under_30_walk'), false);
	assert.equal(m.matchesTravelFilter([], 'under_30_any'), false);
	assert.equal(m.matchesTravelFilter([], 'over_60_any'), false);
	assert.equal(m.matchesTravelFilter(walking, 'everything'), true);
});

test('compareTravelDuration sorts by travel time and keeps entries without travel last', async () => {
	const m = await modelPromise;
	// Distances and durations deliberately disagree so the comparator cannot pass by distance.
	const nearSlow = [option('walk', 40, 500, 'm')];
	const midFast = [option('metro', 10, 2, 'km')];
	const farMedium = [option('car', 25, 5, 'km')];
	const none = [];

	const shortest = [none, farMedium, nearSlow, midFast].sort((a, b) => m.compareTravelDuration(a, b));
	assert.deepEqual(shortest, [midFast, farMedium, nearSlow, none]);

	const longest = [none, midFast, nearSlow, farMedium].sort((a, b) => m.compareTravelDuration(a, b, true));
	assert.deepEqual(longest, [nearSlow, farMedium, midFast, none]);

	// An entry is ranked by its fastest option, not by its closest one.
	const multi = [option('walk', 45, 600, 'm'), option('metro', 12, 3, 'km')];
	assert.equal(m.minTravelDuration(multi), 12);
	assert.ok(m.compareTravelDuration(multi, [option('car', 20, 9, 'km')]) < 0);

	assert.equal(m.minTravelDistanceMeters([option('walk', 10, 800, 'm'), option('metro', 10, 1, 'km')]), 800);
	assert.equal(m.minTravelDistanceMeters([]), Infinity);
	assert.equal(m.minTravelDuration([]), Infinity);
	assert.equal(m.minTravelDuration([option('walk', 22, 800, 'm'), option('metro', 11, 1, 'km')]), 11);
});

test('trip linkage + card text follow the resolved rules', async () => {
	const m = await modelPromise;
	const destination = {
		associatedTrips: [
			{ id: 'abc12', tripId: 'trip-1', tripTitle: 'Japan', accommodationId: '', accommodationName: 'Hotel Gracery', createdAt: '' },
		],
	};
	const link = m.getTripLink(destination, 'trip-1');
	assert.equal(link.id, 'abc12');
	assert.equal(m.getTripLink(destination, 'other-trip'), null);
	assert.equal(m.getTripLink(null, 'trip-1'), null);
	assert.equal(m.getTripLink(destination, ''), null);

	assert.equal(m.isTripEnrichmentEnabled(undefined), true);
	assert.equal(m.isTripEnrichmentEnabled({}), true);
	assert.equal(m.isTripEnrichmentEnabled({ enrichedDestinations: true }), true);
	assert.equal(m.isTripEnrichmentEnabled({ enrichedDestinations: false }), false);

	assert.equal(
		m.getTravelCardText(link, option('walk', 15, 900, 'm')),
		'15 min from Hotel Gracery by Walk (900 m)',
	);
	assert.equal(
		m.getTravelCardText({ accommodationName: '  ' }, option('walk', 15, 900, 'm')),
		'',
	);
	assert.equal(m.getTravelCardText(link, null), '');
});

test('createTripLinkId delegates to the shared random id generator', async () => {
	const m = await modelPromise;
	assert.equal(m.createTripLinkId(['zzzzz']), 'abc12');
	assert.equal(m.createTripLinkId(), 'abc12');
});

test('stale or malformed destination links never break lookups or card info', async () => {
	const m = await modelPromise;
	const destination = {
		associatedTrips: [
			null,
			'broken',
			{ id: 'x', tripId: 'other-trip' },
			{ id: 'good', tripId: 'trip-1', tripTitle: 'Japan', accommodationName: '', createdAt: '' },
		],
	};

	// Stale/other-trip links are ignored; only a live tripId match resolves.
	const link = m.getTripLink(destination, 'trip-1');
	assert.equal(link.id, 'good');
	// No accommodation name → no card line (nothing to show).
	assert.equal(m.getTravelCardText(link, option('walk', 15, 900, 'm')), '');
	assert.equal(m.getTripLink({ associatedTrips: 'not-an-array' }, 'trip-1'), null);
	assert.equal(m.getTripLink({ associatedTrips: [null, 3] }, 'trip-1'), null);

	// Travel options are only read for the resolved link id; orphan keys stay hidden.
	const entry = { tripTravel: { good: [option('walk', 12, 500, 'm')], orphan: [option('bus', 9, 2, 'km')] } };
	assert.equal(m.getEntryTravelOptions(entry, link.id).length, 1);
	assert.deepEqual(m.getEntryTravelOptions(entry, 'orphan-link'), []);
	assert.equal(m.matchesTravelFilter([], 'under_30_any'), false);
});
