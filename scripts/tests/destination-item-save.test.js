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
		getID, writes: [], closed: 0, updateSuccess: true,
		optimisticUpdates: [], pendingDeletes: [], commits: [], rollbacks: [], unsaved: [], toasts: [],
		regions: clone(original?.regions || []),
		mapLinks: original?.mapsPerRegion
			? { map: original.map, mapsPerRegion: true, regionMaps: clone(original.regionMaps) }
			: { map: original?.map || '' },
		imagesChanged: false, images: [],
		tripTravel: clone(original?.tripTravel || {}),
	};
	const dependencies = {
		'../../utils/dom.js': { getID, normalizeTikTokLink: async (link) => link },
		'../../data/state.js': { DOCUMENT_ID: 'guide' },
		'../../data/services/destination.service.js': {
			COLLECTION: { DESTINATIONS: 'destinations' },
			update: async (path, patch) => {
				app.writes.push({ path, patch: clone(patch) });
				return { success: app.updateSuccess !== false };
			},
		},
		'../../ui/map-links-editor.js': {
			getEntryMapLinksRefs: noop, readMapLinksEditor: () => app.mapLinks,
		},
		'../../ui/region-select.js': { getRegionPills: () => app.regions },
		'../../i18n/translation.js': { translate: (key) => key },
		'../../utils/messages.js': {
			displayMessage: noop, displayPrompt: noop, closeMessage: noop,
			openToast: (text) => app.toasts.push(text),
		},
		'./destination.js': {
			ACTIVE_CATEGORY: category, getItem: () => original,
			applyOptimisticUpdate: (cat, id, item) => app.optimisticUpdates.push({ cat, id, item: clone(item) }),
			beginOptimisticDelete: (cat, id) => app.pendingDeletes.push({ cat, id }),
			commitOptimisticDelete: (cat, id) => app.commits.push({ cat, id }),
			rollbackOptimisticDelete: (cat, id) => app.rollbacks.push({ cat, id }),
			setDestinationCardUnsaved: (id, unsaved) => app.unsaved.push({ id, unsaved }),
		},
		'./support/dialog.js': {
			getOpenId: () => 'place', closeDestinationDialog: () => { app.closed++; },
		},
		'./support/trip.js': {
			setPlannedDestination: async () => false,
			refreshTripData: async () => {},
		},
		'./support/edit-images.js': {
			initInlineImages: noop,
			getInlineImages: () => app.images,
			inlineImagesChanged: () => app.imagesChanged,
		},
		'../edit-destination/categories/trip-travel.js': {
			initEntryTripTravel: noop,
			getEntryTripTravel: () => app.tripTravel,
		},
	};
	const firebase = { firestore: { FieldValue: { delete: () => 'DELETE_FIELD' } } };
	const source = fs.readFileSync('public/assets/ts/pages/destination/edit-destination.ts', 'utf8');
	const code = transformSync(source + '\nexport { saveEdit };', { loader: 'ts', format: 'cjs' }).code;
	const module = { exports: {} };
	vm.runInNewContext(code, { module, console, firebase, require: (path) => dependencies[path] || {} });
	app.save = (isNew = false) => module.exports.saveEdit(1, isNew);
	app.delete = (id = 'place') => module.exports.deleteEdit(id);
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
		assert.equal(app.closed, 1);
		assert.equal(app.optimisticUpdates.length, 1);
		assert.equal(app.optimisticUpdates[0].item.name, 'Renamed museum');
		assert.equal(app.toasts.at(-1), 'destination.toasts.update_success');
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

test('inline photo, travel and recent edits are saved with the entry', async () => {
	const original = enrichedItem();
	const app = editor(original);
	app.getID('edit-isNew-1').checked = true;
	app.imagesChanged = true;
	app.images = [{ link: 'https://example.com/new.jpg', description: 'New' }];
	app.tripTravel = {
		hotel: [{ transport: 'metro', durationMinutes: 8, distance: { value: 2.4, unit: 'km' } }],
	};
	await app.save();
	const saved = app.writes[0].patch['tourism.place'];
	assert.equal(saved.isNew, true);
	assert.deepEqual(saved.images, app.images);
	assert.deepEqual(saved.tripTravel, app.tripTravel);
});

test('inline editor can clear all photos and travel data', async () => {
	const original = enrichedItem();
	const app = editor(original);
	app.imagesChanged = true;
	app.images = [];
	app.tripTravel = {};
	await app.save();
	const saved = app.writes[0].patch['tourism.place'];
	assert.deepEqual(saved.images, []);
	assert.equal('tripTravel' in saved, false);
});

test('failed update keeps the optimistic card update and marks it unsaved', async () => {
	const original = enrichedItem();
	const app = editor(original);
	app.updateSuccess = false;
	app.getID('edit-name-1').value = 'Optimistic name';
	await app.save();
	assert.equal(app.writes[0].patch['tourism.place'].name, 'Optimistic name');
	assert.equal(app.optimisticUpdates.length, 1);
	assert.equal(app.optimisticUpdates[0].item.name, 'Optimistic name');
	assert.equal(app.closed, 1);
	assert.deepEqual(app.unsaved.at(-1), { id: 'place', unsaved: true });
	assert.equal(app.toasts.at(-1), 'destination.toasts.update_error');
});

test('delete hides the card optimistically and commits only after success', async () => {
	const app = editor(enrichedItem());
	await app.delete('place');
	assert.deepEqual(app.pendingDeletes, [{ cat: 'tourism', id: 'place' }]);
	assert.equal(app.closed, 1);
	assert.deepEqual(app.writes, [{
		path: 'destinations/guide', patch: { 'tourism.place': 'DELETE_FIELD' },
	}]);
	assert.deepEqual(app.commits, [{ cat: 'tourism', id: 'place' }]);
	assert.deepEqual(app.rollbacks, []);
	assert.equal(app.toasts.at(-1), 'destination.toasts.delete_success');
});

test('failed delete restores the card with the unsaved marker', async () => {
	const app = editor(enrichedItem());
	app.updateSuccess = false;
	await app.delete('place');
	assert.deepEqual(app.pendingDeletes, [{ cat: 'tourism', id: 'place' }]);
	assert.deepEqual(app.rollbacks, [{ cat: 'tourism', id: 'place' }]);
	assert.deepEqual(app.commits, []);
	assert.deepEqual(app.unsaved.at(-1), { id: 'place', unsaved: true });
	assert.equal(app.toasts.at(-1), 'destination.toasts.delete_error');
});
