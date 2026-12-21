// ======= Destination Card Renderer (index-like) =======
// Card shell modeled on the index `.dest-card`: image area + overlaid badges
// (planned check, then the score circle) + title. Clicking the card opens the
// detail dialog (support/dialog.ts) — cards never expand inline.

import { translate } from '../../../i18n/translation.js';
import { getRatingTranslation } from '../../../models/destination.model.js';
import { getDestinationTitle } from '../../../utils/dom.js';
import { getRatingClass } from '../categories.js';
import { getCardImageHTML } from './card-media.js';
import type { TravelLineInfo } from './trip-travel.js';

const RATINGS = ['1', '2', '3', '4', '5'];

const SWITCH_ICON_SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M6.99 11L3 15l3.99 4v-3H14v-2H6.99v-3zM21 9l-3.99-4v3H10v2h7.01v3L21 9z"/></svg>`;

export function getDestinationCardHTML({
	j,
	id,
	item,
	planned = '',
	unsaved = false,
}: {
	j: number;
	id: string;
	item: any;
	planned?: string;
	unsaved?: boolean;
}) {
	return `
        <div class="dest-card" id="destinations-card-${j}" data-id="${id}" data-index="${j}" data-action="open-destination-dialog">
            ${getCardImageHTML(item)}
            ${getCardBadgesHTML({ item, planned })}
            <div class="dest-card-body">
                <div class="dest-card-title">${getDestinationTitle(item)}</div>
            </div>
            <div class="dest-card-unsaved" style="display: ${unsaved ? '' : 'none'};">${escapeHtml(translate('destination.unsaved'))}</div>
        </div>`;
}

/**
 * Trip-enriched travel line, e.g. "15 min from Hotel X by Walk (900 m)",
 * rendered inside the destination detail dialog (view mode). Empty when there
 * is nothing to show (standalone page, no travel data for the entry, or no
 * accommodation name). The switch icon only renders when the entry has 2+
 * registered options. `data-entry-id` lets `cycleCardTravel()` update the
 * rendered line in place.
 */
export function getTravelLineHTML(id: string, travel: TravelLineInfo | null): string {
	if (!travel?.text) return '';
	const switchButton =
		travel.optionCount > 1
			? `<button type="button" class="dest-card-travel-switch" data-action="cycle-card-travel" data-stop-propagation data-id="${escapeAttr(id)}" title="${escapeAttr(translate('destination.tripTravel.switch'))}" aria-label="${escapeAttr(translate('destination.tripTravel.switch'))}">${SWITCH_ICON_SVG}</button>`
			: '';
	return `<div class="dest-card-travel" data-entry-id="${escapeAttr(id)}"><span class="dest-card-travel-text">${escapeHtml(travel.text)}</span>${switchButton}</div>`;
}

/**
 * Card badges, overlaid on the image (top-right): the planned check comes
 * first, then the priority circle. `planned` is the planned label of the
 * destination (empty when it is not part of any trip day).
 */
export function getCardBadgesHTML({ item, planned = '' }) {
	const badges = `${getPlannedBadgeHTML(planned)}${getScoreBadgeHTML(item)}`;
	if (!badges) return '';

	return `<div class="dest-card-badges">${badges}</div>`;
}

/** Planned badge: check inside a circle, with the planned date as tooltip. */
export function getPlannedBadgeHTML(planned) {
	if (!planned) return '';

	const label = escapeAttr(planned);
	return `<span class="dest-card-planned" title="${label}" aria-label="${label}"><i class="iconify" data-icon="fa-solid:check"></i></span>`;
}

function escapeHtml(value: string): string {
	return String(value ?? '')
		.replace(/&/g, '&amp;')
		.replace(/</g, '&lt;')
		.replace(/>/g, '&gt;')
		.replace(/"/g, '&quot;');
}

function escapeAttr(value: string): string {
	return escapeHtml(value).replace(/'/g, '&#39;');
}

/** Card score: circle with the rating digit only (no text). */
export function getScoreBadgeHTML(item) {
	if (!RATINGS.includes(item?.rating)) return '';

	return `<span class="dest-card-score ${getRatingClass(item.rating)}">${item.rating}</span>`;
}

/** Dialog score: circle (digit) + text label, e.g. "4  High priority". */
export function getDialogScoreBadgeHTML(item) {
	if (!RATINGS.includes(item?.rating)) return '';

	return `
        <span class="dest-card-score ${getRatingClass(item.rating)}">${item.rating}</span>
        <span class="dest-card-score-text">${getRatingTranslation(item.rating)}</span>`;
}

