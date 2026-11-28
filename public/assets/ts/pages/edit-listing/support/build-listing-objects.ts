/**
 * Build functions for listing objects.
 * Extracted from: legacy inline scripts (lost during migration)
 */
import { getID } from '../../../utils/dom.js';
import { getState } from '../../../data/state.js';
import { getUID } from '../../../data/firebase/auth.js';
import { readCustomizationImageData } from '../../edit-trip/categories/customization.js';

/** Build the sharing/compartilhamento object for a listing */
export async function buildSharingObject(): Promise<Record<string, any>> {
	return {
		active: true,
		editors: [],
		...getState().sharing,
		owner: getState().sharing?.owner || (await getUID()),
	};
}

/** Build the destinations array from the selected destination cards */
export function buildDestinationsArray(): { id: string }[] {
	const result: { id: string }[] = [];
	const container = getID('destinations-checkboxes');
	if (!container) return result;
	const savedRefs = getState().destinations || getState().destinationRefs || [];
	const availableIds = new Set(Array.from(container.querySelectorAll('.destination-card'),
		(card) => card.getAttribute('data-destination-id')));

	// Destination cards use .destination-card.selected, not checkboxes
	const cards = container.querySelectorAll('.destination-card.selected');
	for (const card of cards) {
		const destinationId = card.getAttribute('data-destination-id');
		if (destinationId) {
			const savedRef = savedRefs.find(
				(ref) => (ref.id || ref.destinationId) === destinationId,
			) || {};
			result.push({ ...savedRef, id: destinationId });
		}
	}
	for (const ref of savedRefs) {
		const id = ref.id || ref.destinationId;
		if (id && !availableIds.has(id)) result.push(ref);
	}
	return result;
}

/** Build the image object for a listing */
export function buildImageObject(): Record<string, any> {
	// Preserve existing image structure (e.g., nested background object, height)
	const existing = getState().image || {};

	return {
		// Preserve height from existing state (no form field for it)
		height: existing.height || '250px',
		...existing,
		active: (getID('images-enabled') as HTMLInputElement)?.checked ?? true,
		background: readCustomizationImageData('link-background', existing.background),
		dark: readCustomizationImageData('link-logo-dark', existing.dark),
		light: readCustomizationImageData('link-logo-light', existing.light),
	};
}

/** Build the links object for a listing */
export function buildLinksObject(): Record<string, any> {
	const getVal = (id: string): string => getID(id).value;

	return {
		...getState().links,
		pdf: getVal('link-pdf'),
		vaccine: getVal('link-vaccine'),
		maps: getVal('link-maps'),
		sheet: getVal('link-sheet'),
		drive: getVal('link-drive'),
		ppt: getVal('link-ppt'),
		active: getID('links-enabled').checked,
		attachments: getVal('link-attachments'),
	};
}
