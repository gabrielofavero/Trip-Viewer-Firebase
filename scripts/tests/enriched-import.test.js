const assert = require('node:assert/strict');
const { test } = require('node:test');
const esbuild = require('esbuild');

// Pure module with no browser imports — bundle directly with esbuild.
const modulePromise = esbuild
	.build({
		entryPoints: ['public/assets/ts/backup/enriched-links.ts'],
		bundle: true,
		write: false,
		format: 'cjs',
		platform: 'node',
	})
	.then((result) => {
		const module = { exports: {} };
		const fn = new Function('module', 'exports', result.outputFiles[0].text);
		fn(module, module.exports);
		return module.exports;
	});

const WALK = [{ transport: 'walk', durationMinutes: 12, distance: { value: 900, unit: 'm' } }];
const METRO = [{ transport: 'metro', durationMinutes: 8, distance: { value: 2.4, unit: 'km' } }];

function sampleDestination() {
	return {
		title: 'Tokyo',
		associatedTrips: [
			{ id: 'lnkA', tripId: 'old-trip', tripTitle: 'Old title', accommodationId: 'h1', accommodationName: 'Hotel', createdAt: 'c' },
			{ id: 'lnkB', tripId: 'other-trip', tripTitle: 'Other', accommodationId: '', accommodationName: '', createdAt: 'c' },
		],
		restaurants: {
			r1: { name: 'Ramen', tripTravel: { lnkA: WALK, lnkB: METRO } },
			r2: { name: 'Sushi', tripTravel: { lnkB: METRO } },
			r3: { name: 'Curry' },
		},
		snacks: {},
	};
}

test('trip import remaps the imported trip link and drops other-trip links', async () => {
	const m = await modulePromise;
	const dest = sampleDestination();

	const result = m.remapImportedTripDestinationLinks(dest, {
		oldTripId: 'old-trip',
		newTripId: 'new-trip',
		tripTitle: 'Japan 2027',
	});

	assert.deepEqual(result, { remapped: 1, dropped: 1, prunedTravelKeys: 2 });
	assert.equal(dest.associatedTrips.length, 1);
	assert.deepEqual(dest.associatedTrips[0], {
		id: 'lnkA',
		tripId: 'new-trip',
		tripTitle: 'Japan 2027',
		accommodationId: 'h1',
		accommodationName: 'Hotel',
		createdAt: 'c',
	});

	// Remapped link's travel data is kept under its (unchanged) link id.
	assert.deepEqual(dest.restaurants.r1.tripTravel, { lnkA: WALK });
	// Entry whose only travel belonged to the dropped link loses the field.
	assert.equal('tripTravel' in dest.restaurants.r2, false);
	assert.equal('tripTravel' in dest.restaurants.r3, false);
});

test('unknown source trip id drops every link and prunes all travel data', async () => {
	const m = await modulePromise;
	const dest = sampleDestination();

	const result = m.remapImportedTripDestinationLinks(dest, {
		oldTripId: '',
		newTripId: 'new-trip',
		tripTitle: 'Japan 2027',
	});

	assert.deepEqual(result, { remapped: 0, dropped: 2, prunedTravelKeys: 3 });
	assert.equal('associatedTrips' in dest, false);
	assert.equal('tripTravel' in dest.restaurants.r1, false);
	assert.equal('tripTravel' in dest.restaurants.r2, false);
});

test('non-array associatedTrips is dropped with its travel data', async () => {
	const m = await modulePromise;
	const dest = {
		title: 'Osaka',
		associatedTrips: { broken: true },
		tourism: { t1: { name: 'Castle', tripTravel: { lnkA: WALK } } },
	};

	const result = m.remapImportedTripDestinationLinks(dest, {
		oldTripId: 'old-trip',
		newTripId: 'new-trip',
	});

	assert.deepEqual(result, { remapped: 0, dropped: 1, prunedTravelKeys: 1 });
	assert.equal('associatedTrips' in dest, false);
	assert.equal('tripTravel' in dest.tourism.t1, false);
});

test('malformed link entries and empty input are tolerated', async () => {
	const m = await modulePromise;
	const dest = {
		associatedTrips: [
			null,
			'broken',
			42,
			{ id: 'ok', tripId: 'old-trip', tripTitle: 'Old', accommodationName: 'Hotel' },
		],
		restaurants: { r1: { tripTravel: { ok: WALK } } },
	};

	const result = m.remapImportedTripDestinationLinks(dest, {
		oldTripId: 'old-trip',
		newTripId: 'new-trip',
	});
	assert.deepEqual(result, { remapped: 1, dropped: 3, prunedTravelKeys: 0 });
	assert.equal(dest.associatedTrips.length, 1);
	assert.equal(dest.associatedTrips[0].tripId, 'new-trip');
	assert.equal(dest.associatedTrips[0].tripTitle, 'Old');
	assert.deepEqual(dest.restaurants.r1.tripTravel, { ok: WALK });

	// No associatedTrips field → nothing to do, entry travel data untouched.
	const plain = { title: 'Kyoto', restaurants: { r1: { name: 'Soba' } } };
	assert.deepEqual(
		m.remapImportedTripDestinationLinks(plain, { oldTripId: 'x', newTripId: 'y' }),
		{ remapped: 0, dropped: 0, prunedTravelKeys: 0 },
	);
	assert.deepEqual(plain, { title: 'Kyoto', restaurants: { r1: { name: 'Soba' } } });

	assert.deepEqual(
		m.remapImportedTripDestinationLinks(null, { oldTripId: 'x', newTripId: 'y' }),
		{ remapped: 0, dropped: 0, prunedTravelKeys: 0 },
	);
});

test('a remapped link without an id still prunes orphan travel keys', async () => {
	const m = await modulePromise;
	const dest = {
		associatedTrips: [{ tripId: 'old-trip', tripTitle: 'Old' }],
		restaurants: { r1: { tripTravel: { orphan: WALK } } },
	};

	const result = m.remapImportedTripDestinationLinks(dest, {
		oldTripId: 'old-trip',
		newTripId: 'new-trip',
		tripTitle: 'Imported',
	});

	assert.deepEqual(result, { remapped: 1, dropped: 0, prunedTravelKeys: 1 });
	assert.equal(dest.associatedTrips[0].tripId, 'new-trip');
	assert.equal(dest.associatedTrips[0].tripTitle, 'Imported');
	assert.equal('tripTravel' in dest.restaurants.r1, false);
});
