const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const { test } = require('node:test');
const { transformSync } = require('esbuild');

const clone = (value) => JSON.parse(JSON.stringify(value));
const noop = () => {};

function editor(original, category = 'tourism') {
	const fields = new Map();
	const getID = (id) => {
		if (!fields.has(id)) fields.set(id, { value: '', style: {} });
		return fields.get(id);
	};
	const values = {
		name: original?.name || '', emoji: original?.emoji || '',
		instagram: original?.instagram || '', website: original?.website || '',
		media: original?.media || '', rating: original?.rating || 'default',
		'description-en': original?.description?.en || '',
		'description-pt': original?.description?.pt || '',
		'price-select': 'custom', 'price-input': original?.price || '',
	};
	for (const [key, value] of Object.entries(values)) getID(`edit-${key}-1`).value = value;
	const app = {
		getID, writes: [], refreshes: 0, closed: 0,
		regions: clone(original?.regions || []),
		mapLinks: original?.mapsPerRegion
			? { map: original.map, mapsPerRegion: true, regionMaps: clone(original.regionMaps) }
			: { map: original?.map || '' },
	};
	const dependencies = {
		'../../utils/dom.js': { getID },
		'../../utils/loading.js': { startLoadingScreen: noop, stopLoadingScreen: noop },
		'../../data/state.js': { DOCUMENT_ID: 'guide' },
		'../../data/services/destination.service.js': {
			COLLECTION: { DESTINATIONS: 'destinations' },
			update: async (path, patch) => {
				app.writes.push({ path, patch: clone(patch) });
				return { success: true };
			},
		},
		'../../ui/map-links-editor.js': {
			getEntryMapLinksRefs: noop, readMapLinksEditor: () => app.mapLinks,
		},
		'../../ui/region-select.js': { getRegionPills: () => app.regions },
		'../../i18n/translation.js': { translate: (key) => key },
		'../../utils/messages.js': { displayMessage: noop },
		'./destination.js': {
			ACTIVE_CATEGORY: category, getItem: () => original,
			refreshDestination: async () => { app.refreshes++; },
		},
		'./support/dialog.js': {
			getOpenId: () => 'place', closeDestinationDialog: () => { app.closed++; },
		},
		'./support/trip.js': { setPlannedDestination: async () => false },
	};
	const source = fs.readFileSync('public/assets/ts/pages/destination/edit-destination.ts', 'utf8');
	const code = transformSync(source + '\nexport { saveEdit };', { loader: 'ts', format: 'cjs' }).code;
	const module = { exports: {} };
	vm.runInNewContext(code, { module, console, require: (path) => dependencies[path] || {} });
	app.save = (isNew = false) => module.exports.saveEdit(1, isNew);
	return app;
}

function enrichedItem() {
	return {
		name: 'Museum', createdAt: '2026-01-02T00:00:00.000Z', isNew: false,
		emoji: '🏛️', description: { en: 'Museum', pt: 'Museu', ja: '博物館', source: { id: 'guide' } },
		instagram: 'https://instagram.com/museum', website: 'https://example.com',
		map: 'https://maps.google.com/museum', media: '', rating: '5',
		regions: ['Central'], price: '$$',
		images: [{ link: 'https://example.com/photo.jpg', description: 'Preview', extra: { credit: 'Author' } }],
		tripTravel: { hotel: [
			{ transport: 'walk', durationMinutes: 12, distance: { value: 900, unit: 'm' } },
			{ transport: 'car', durationMinutes: 4, distance: { value: 1.2, unit: 'km' } },
		] },
		placeAPI: { id: 'google-place', rating: 4.7, updatedAt: '2026-12-01' },
		futureField: { nested: [false, 0, '', { keep: true }] },
	};
}

for (const category of ['tourism', 'restaurants', 'snacks', 'shopping', 'nightlife']) {
	test(`${category}: saving a name edit preserves every other stored field`, async () => {
		const original = enrichedItem();
		const baseline = clone(original);
		const app = editor(original, category);
		app.getID('edit-name-1').value = 'Renamed museum';
		await app.save();
		assert.deepEqual(app.writes, [{ path: 'destinations/guide', patch: {
			[`${category}.place`]: { ...baseline, name: 'Renamed museum' },
		} }]);
		assert.deepEqual(original, baseline, 'the loaded item must stay unchanged');
		assert.equal(app.refreshes, 1);
		assert.equal(app.closed, 1);
	});
}

test('explicitly clearing editable fields keeps images, travel and other languages', async () => {
	const original = enrichedItem();
	const app = editor(original);
	for (const key of ['description-en', 'description-pt', 'website', 'instagram', 'media', 'price-input']) {
		app.getID(`edit-${key}-1`).value = '';
	}
	app.regions = [];
	await app.save();
	assert.deepEqual(app.writes[0].patch['tourism.place'], {
		...original, description: { ...original.description, en: '', pt: '' },
		website: '', instagram: '', media: '', price: '', regions: [],
	});
});

test('switching to one map removes only per-region map configuration', async () => {
	const original = { ...enrichedItem(), regions: ['Central', 'North'],
		mapsPerRegion: true, regionMaps: { Central: 'central-map', North: 'north-map' } };
	const app = editor(original);
	app.mapLinks = { map: 'replacement-map' };
	await app.save();
	const { mapsPerRegion, regionMaps, ...rest } = original;
	assert.deepEqual(app.writes[0].patch['tourism.place'], { ...rest, map: 'replacement-map' });
	assert.deepEqual(original.regionMaps, regionMaps);
});

test('per-region map edits preserve unrelated fields', async () => {
	const original = enrichedItem();
	const app = editor(original);
	app.regions = ['Central', 'North'];
	app.mapLinks = { map: 'central-map', mapsPerRegion: true,
		regionMaps: { Central: 'central-map', North: 'north-map' } };
	await app.save();
	assert.deepEqual(app.writes[0].patch['tourism.place'], {
		...original, regions: app.regions, ...app.mapLinks,
	});
});

test('new and legacy entries save without undefined fields or borrowed metadata', async () => {
	for (const isNew of [false, true]) {
		const app = editor({ name: 'Legacy place' });
		await app.save(isNew);
		const saved = app.writes[0].patch['tourism.place'];
		assert.equal(saved.name, 'Legacy place');
		assert.equal(saved.isNew, isNew);
		assert.ok(!Number.isNaN(Date.parse(saved.createdAt)));
		assert.equal('images' in saved, false);
		assert.equal('tripTravel' in saved, false);
	}
});
