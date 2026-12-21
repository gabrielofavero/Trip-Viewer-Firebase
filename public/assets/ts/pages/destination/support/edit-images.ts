// ======= Destination Page — Inline Edit Photos =======
// Staged photo list for the in-place entry editor (same carousel/dialog as the
// edit-destination page). Unchanged photos are left to the saved entry (so
// unknown image metadata survives a plain text edit).

import { translate } from '../../../i18n/translation.js';
import type { PlaceImage } from '../../../models/schema.js';
import { renderImageSlotCarousel } from '../../../ui/image-slot-picker.js';
import type { ImageSlot } from '../../../ui/image-slot-picker.js';

const STAGED: Record<number, ImageSlot[]> = {};
const ORIGINAL: Record<number, string> = {};

/** Loads the entry photos for index `j` and renders the carousel. */
export function initInlineImages(j: number, images?: PlaceImage[] | null): void {
	const list: ImageSlot[] = Array.isArray(images)
		? images
				.filter((image): image is PlaceImage => Boolean(image) && typeof image === 'object')
				.map((image) => ({
					...image,
					link: String(image.link || ''),
					description: String(image.description || ''),
				}))
		: [];
	STAGED[j] = list;
	ORIGINAL[j] = JSON.stringify(list);
	renderInlineImages(j);
}

/** Serialized photos for the entry being edited. */
export function getInlineImages(j: number): PlaceImage[] {
	return (STAGED[j] || []).map((image) => ({
		...image,
		description: String(image.description || ''),
		link: String(image.link || ''),
	}));
}

/** Whether the user added, edited or removed a photo since the editor opened. */
export function inlineImagesChanged(j: number): boolean {
	if (!(j in STAGED)) return false;
	return JSON.stringify(STAGED[j]) !== ORIGINAL[j];
}

function renderInlineImages(j: number): void {
	const images = STAGED[j] || [];
	renderImageSlotCarousel({
		containerId: `edit-images-carousel-${j}`,
		images,
		maxSlots: 5,
		uploadFolder: 'destinations',
		addLabel: translate('labels.image.add_photo'),
		extraFields: 'label',
		dialogTitle: (index: number) =>
			index === images.length
				? translate('labels.image.add_photo')
				: translate('labels.image.photo_n', { n: index + 1 }),
	});
}
