import { getCurrencies } from '../../app/config.js';
import { getID, getRandomID, normalizeTikTokLink } from '../../utils/dom.js';
import { DOCUMENT_ID } from '../../data/state.js';
import { getLanguagePackName, LANGUAGES, translate } from '../../i18n/translation.js';
import {
	validateInstagramLink,
	validateLink,
	validateMapLink,
	validateMediaLink,
} from '../../ui/fields.js';
import { closeMessage, displayMessage, displayPrompt, openToast } from '../../utils/messages.js';
import { COLLECTION, update } from '../../data/services/destination.service.js';
import { getUID } from '../../data/firebase/auth.js';
import { getRatingClass } from './categories.js';
import { getRatingIcon } from './categories.js';
import { FIRESTORE_DESTINATIONS_DATA } from '../../data/state.js';
import {
	addKnownValues,
	buildRegionSelects,
	getRegionPills,
	registerRegionSelect,
	renderRegionPills,
	unregisterRegionSelect,
} from '../../ui/region-select.js';
import {
	destroyMapLinksEditor,
	getEntryMapLinksRefs,
	initMapLinksEditor,
	readMapLinksEditor,
} from '../../ui/map-links-editor.js';
import type { DestinationTripLink } from '../../models/schema.js';
import { getEntryTripTravel, initEntryTripTravel } from '../edit-destination/categories/trip-travel.js';
import { getInlineImages, initInlineImages, inlineImagesChanged } from './support/edit-images.js';
import { FILTER_SORT_DATA } from './support/sort-and-filter/sort-and-filter.js';
import {
	ACTIVE_CATEGORY,
	CONTENT,
	applyOptimisticUpdate,
	beginOptimisticDelete,
	commitOptimisticDelete,
	getItem,
	rollbackOptimisticDelete,
	setDestinationCardUnsaved,
} from './destination.js';
import {
	openDestinationEditor,
	renderDialogView,
	closeDestinationDialog,
	getOpenId,
	getOpenItem,
} from './support/dialog.js';
import {
	populatePlannedDestinationEditField,
	refreshTripData,
	resetActivePlannedDestination,
	setPlannedDestination,
} from './support/trip.js';

// Main Functions
export async function edit(j: number): Promise<void> {
	const canUserEdit = await canEdit();
	if (!canUserEdit) {
		editForbidden();
		return;
	}

	const id = getOpenId();
	const item = getOpenItem() ?? getItem(id);

	if (!id || !item) {
		editError();
		return;
	}

	openDestinationEditor({ j, id, item });
	populateEditFields(j, item);
	setEditListeners(j);
	initMapLinksEditor(getEntryMapLinksRefs('edit', j), {
		mapsPerRegion: item.mapsPerRegion,
		regionMaps: item.regionMaps,
		map: item.map || '',
	});
	initInlineImages(j, item.images);
	initEntryTripTravel(ACTIVE_CATEGORY, j, item, getInlineTripAssociations());

	function populateEditFields(j, item) {
		getID(`edit-name-${j}`).value = item.name || '';
		getID(`edit-emoji-${j}`).value = item.emoji || '';
		(getID(`edit-isNew-${j}`) as HTMLInputElement).checked = Boolean(item.isNew);

		populatePlannedDestinationEditField(id, j);

		getID(`edit-map-${j}`).value = item.map || '';
		getID(`edit-instagram-${j}`).value = item.instagram || '';
		getID(`edit-website-${j}`).value = item.website || '';

		getID(`edit-media-${j}`).value = item.media || '';

		populateScoresField(item.rating, j);
		populateRegionField(
			Array.isArray(item.regions) ? item.regions : item.region ? [item.region] : [],
			j,
		);
		populateValueField(item.price, j);
		populateDescriptionFields(item.description || {}, j);

		function populateScoresField(rating, j) {
			getID(`edit-rating-${j}`).value = rating === '?' ? 'default' : rating || '';
			editScoreLoadAction(rating, j);
		}

		function populateRegionField(regions, j) {
			renderRegionPills(`edit-regions-${j}`, regions);
			addKnownValues(regions);
		}

		function populateValueField(price, j) {
			const values = getCurrencies().values;
			const valueSelect = getID(`edit-price-select-${j}`);
			if (values.includes(price)) {
				valueSelect.value = price;
			} else {
				valueSelect.value = 'custom';
				editValueLoadAction('custom', j);
				getID(`edit-price-input-${j}`).value = price || '';
			}
		}

		function populateDescriptionFields(description, j) {
			getID(`edit-description-en-${j}`).value = description.en || '';
			getID(`edit-description-pt-${j}`).value = description.pt || '';
			applyDescriptionLanguage(j);
		}
	}
}

export async function add(): Promise<void> {
	const canUserEdit = await canEdit();
	if (!canUserEdit) {
		editForbidden();
		return;
	}

	const ids = CONTENT.map((entry) => entry.id);
	const id = getRandomID({ pool: ids });
	// Use the full entry list (not the DOM) so the new editor index never
	// collides with a card that lazy-loads later (or with a gap left by an
	// optimistic delete that removed an entry from CONTENT).
	const j = CONTENT.reduce((max, entry) => Math.max(max, entry.j || 0), 0) + 1;
	const item: Record<string, any> = {
		name: translate('destination.new'),
		rating: 'default',
		isNew: true,
	};

	openDestinationEditor({ j, id, item });

	getID(`edit-delete-${j}`).style.visibility = 'hidden';
	(getID(`edit-isNew-${j}`) as HTMLInputElement).checked = item.isNew === true;
	applyDescriptionLanguage(j);
	setAddListeners(j);
	initMapLinksEditor(getEntryMapLinksRefs('edit', j), {});
	initInlineImages(j, item.images);
	initEntryTripTravel(ACTIVE_CATEGORY, j, item, getInlineTripAssociations());
}

/** Trip links of the current destination used by the inline travel editor. */
function getInlineTripAssociations(): DestinationTripLink[] {
	const links = (FIRESTORE_DESTINATIONS_DATA as any)?.associatedTrips;
	if (!Array.isArray(links)) return [];
	return links
		.filter((link) => link && typeof link === 'object' && link.id && link.tripId)
		.map((link) => ({ ...link }));
}

// Visibility
export async function adjustEditVisibility(j?: number): Promise<void> {
	const canUserEdit = await canEdit();
	const display = canUserEdit ? '' : 'none';
	(document.querySelector('.add-container') as HTMLElement).style.display = display;
	if (j) {
		const container = getID(`edit-container-${j}`);
		if (container) container.style.display = display;
		return;
	}

	for (const container of document.querySelectorAll<HTMLElement>('.edit-container')) {
		container.style.display = display;
	}
}

// Listeners
function setFieldListeners(j: number): void {
	getID(`edit-rating-${j}`)!.onchange = (e: Event) => {
		editScoreLoadAction((e.target as HTMLInputElement).value, j);
	};

	getID(`edit-map-${j}`)!.onchange = (e: Event) => {
		validateMapLink((e.target as HTMLElement).id);
	};

	getID(`edit-instagram-${j}`)!.onchange = (e: Event) => {
		validateInstagramLink((e.target as HTMLElement).id);
	};

	getID(`edit-website-${j}`)!.onchange = (e: Event) => {
		validateLink((e.target as HTMLElement).id);
	};

	unregisterRegionSelect(`edit-region-select-${j}`);
	registerRegionSelect(`edit-region-select-${j}`, `edit-region-input-${j}`);
	addKnownValues(Array.from(FILTER_SORT_DATA[ACTIVE_CATEGORY]?.region ?? []));
	buildRegionSelects();

	getID(`edit-price-select-${j}`)!.onchange = (e: Event) => {
		editValueLoadAction((e.target as HTMLSelectElement).value, j);
	};

	getID(`edit-description-lang-${j}`)!.onchange = (e: Event) => {
		editDescriptionLoadAction((e.target as HTMLSelectElement).value, j);
	};

	document.querySelectorAll<HTMLElement>('.description-textarea').forEach((textarea) => {
		textarea.onchange = (e: Event) => {
			(e.target as HTMLInputElement).value = (e.target as HTMLInputElement).value.trim();
		};
	});

	getID(`edit-media-${j}`)!.onchange = (e: Event) => {
		validateMediaLink((e.target as HTMLElement).id);
	};
}

function setEditListeners(j) {
	getID(`close-btn-${j}`).onclick = () => {
		renderDialogView();
	};

	getID(`edit-delete-${j}`).onclick = () => {
		promptDeleteEdit(j);
	};

	getID(`edit-save-${j}`).onclick = () => {
		saveEdit(j);
	};

	setFieldListeners(j);
}

function setAddListeners(j) {
	getID(`close-btn-${j}`).onclick = () => {
		closeDestinationDialog();
	};

	getID(`edit-save-${j}`).onclick = () => {
		saveEdit(j, true);
	};

	setFieldListeners(j);
}

// Load Actions
function editScoreLoadAction(value, j) {
	const icon = getID(`edit-rating-icon-${j}`);
	icon.innerHTML = `<i class="iconify rating-no-margin ${getRatingClass(value)}" data-icon="${getRatingIcon(value)}"></i>`;
}

function editValueLoadAction(value, j) {
	const select = getID(`edit-price-select-${j}`);
	const input = getID(`edit-price-input-${j}`);

	if (value == 'custom') {
		input.style.display = '';
		select.value = 'custom';
	} else {
		input.style.display = 'none';
	}
}

function editDescriptionLoadAction(value, j) {
	for (const lang of LANGUAGES) {
		const display = lang == value ? '' : 'none';
		const id = `edit-description-${lang}-${j}`;
		getID(id).style.display = display;
	}
}

function applyDescriptionLanguage(j) {
	const lang = getLanguagePackName();
	getID(`edit-description-lang-${j}`).value = lang;
	editDescriptionLoadAction(lang, j);
}

// Save Action
async function saveEdit(j, isNew = false) {
	const id = getOpenId();
	const originalItem = isNew ? {} : getItem(id);
	const category = ACTIVE_CATEGORY;
	const mapLinks = readMapLinksEditor(getEntryMapLinksRefs('edit', j));
	const isNewField = getID(`edit-isNew-${j}`) as HTMLInputElement | null;
	const item: Record<string, any> = {
		// Like edit-trip's item builders, overlay form edits on the saved entry.
		// Places metadata and future fields have no inputs here.
		...originalItem,
		createdAt: originalItem?.createdAt || new Date().toISOString(),
		description: {
			...(typeof originalItem?.description === 'object' ? originalItem.description : {}),
			en: getID(`edit-description-en-${j}`).value,
			pt: getID(`edit-description-pt-${j}`).value,
		},
		emoji: getID(`edit-emoji-${j}`).value,
		instagram: getID(`edit-instagram-${j}`).value,
		map: mapLinks.map,
		media: getID(`edit-media-${j}`).value,
		name: getID(`edit-name-${j}`).value,
		rating: getID(`edit-rating-${j}`).value,
		isNew:
			typeof isNewField?.checked === 'boolean'
				? isNewField.checked
				: isNew
					? true
					: originalItem?.isNew ?? false,
		regions: getRegionPills(`edit-regions-${j}`),
		price: getValue('price', j),
		website: getID(`edit-website-${j}`).value,
	};

	if (mapLinks.mapsPerRegion) {
		item.mapsPerRegion = true;
		item.regionMaps = mapLinks.regionMaps || {};
	} else {
		// Switching to one map explicitly retires the per-region configuration.
		delete item.mapsPerRegion;
		delete item.regionMaps;
	}

	if (inlineImagesChanged(j)) {
		item.images = getInlineImages(j);
	}

	const tripTravel = getEntryTripTravel(category, j, originalItem?.tripTravel);
	if (Object.keys(tripTravel).length) {
		item.tripTravel = tripTravel;
	} else {
		delete item.tripTravel;
	}

	if (!item.name) {
		displayMessage(translate('destination.edit'), translate('destination.errors.missing_title'));
		return;
	}

	if (item.media && item.media.includes('tiktok')) {
		item.media = await normalizeTikTokLink(item.media);
	}

	// setPlannedDestination reads the editor fields synchronously — start it
	// before closing the dialog removes them.
	let plannedFailed = false;
	const plannedPromise = setPlannedDestination(id, j).catch(() => {
		plannedFailed = true;
		return false;
	});

	// Optimistic UI: close the dialog and update the card immediately; the
	// Firestore write continues behind the scenes and reports via toast.
	setDestinationCardUnsaved(id, false);
	closeDestinationDialog();
	applyOptimisticUpdate(category, id, item);

	const docPath = `${COLLECTION.DESTINATIONS}/${DOCUMENT_ID}`;
	let updateResult: any = null;
	try {
		updateResult = await update(docPath, { [`${category}.${id}`]: item });
	} catch {
		updateResult = null;
	}
	const plannedResult = await plannedPromise;
	const succeeded = updateResult?.success === true && !plannedFailed;

	if (!succeeded) {
		setDestinationCardUnsaved(id, true);
		openToast(translate('destination.toasts.update_error'));
		return;
	}

	openToast(translate('destination.toasts.update_success'));

	if (plannedResult) {
		try {
			await refreshTripData();
			const latest = FIRESTORE_DESTINATIONS_DATA?.[category]?.[id] || item;
			applyOptimisticUpdate(category, id, latest);
		} catch {
			// The destination itself was saved; the planned badge just stays as-is.
		}
	}

	function getValue(type, j) {
		const selectValue = getID(`edit-${type}-select-${j}`).value;
		return selectValue != 'custom' ? selectValue : getID(`edit-${type}-input-${j}`).value;
	}
}

// Delete Actions
function promptDeleteEdit(j) {
	const id = getOpenId();
	const name = (getOpenItem() ?? getItem(id))?.name;

	const title = translate('destination.delete.title');
	const content = translate('destination.delete.message', { name });
	const yesAction = `deleteEdit('${id}')`;

	displayPrompt({ title, content, yesAction });
}

export async function deleteEdit(id) {
	closeMessage();
	const category = ACTIVE_CATEGORY;

	// Optimistic UI: close the dialog and hide the card right away; restore it
	// with an "Unsaved changes" note if the delete fails.
	closeDestinationDialog();
	beginOptimisticDelete(category, id);

	let result: any = null;
	try {
		result = await update(`${COLLECTION.DESTINATIONS}/${DOCUMENT_ID}`, {
			[`${category}.${id}`]: firebase.firestore.FieldValue.delete(),
		});
	} catch {
		result = null;
	}

	if (result?.success === true) {
		commitOptimisticDelete(category, id);
		openToast(translate('destination.toasts.delete_success'));
		return;
	}

	rollbackOptimisticDelete(category, id);
	setDestinationCardUnsaved(id, true);
	openToast(translate('destination.toasts.delete_error'));
}

// Cancel Actions
function abortEdit(title, message) {
	displayMessage(translate(title), translate(message));
	adjustEditVisibility();
	resetActivePlannedDestination();
}

function editError(message = 'messages.errors.unknown') {
	abortEdit('messages.errors.load_title', message);
}

function editForbidden(message = 'messages.access_denied.message.edit') {
	abortEdit('messages.access_denied.title', message);
}

async function canEdit() {
	const uid = await getUID();
	if (!uid) {
		return false;
	}
	return FIRESTORE_DESTINATIONS_DATA.sharing.owner === uid;
}
