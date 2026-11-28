import {
	firstCharToUpperCase,
	getID,
	getJs,
	getURLParam,
	removeChildWithValidation,
	setURLParam,
} from '../utils/dom.js';
import { getState } from '../data/state.js';
import { getAutoDayNight } from './daylight.js';
import {
	changeBarColorIOS,
	DARK_COLOR,
	getDarkerColor,
	getLighterColor,
	getSecondaryColor,
	LIGHT_COLOR,
	loadLogoColors,
	loadThemeColors,
	saveLocalColors,
	setDarkColor,
	setLightColor,
	setThemeColor,
	setThemeColorHover,
	setThemeColorSecondary,
	setThemeColorSecondaryHover,
} from './colors.js';
import { getHTMLpage } from '../app/main.js';
import { fadeIn, fadeOut } from './animations.js';
import { loadCurrenciesTab } from '../pages/expenses/support/currency.js';
import { getElValue, getStagedRevision } from '../ui/fields.js';

// ======= Visibility JS =======
var _exports: Record<string, any> = {};

export function registerVisibilityExport(name: string, fn: any) {
	if (!_exports) _exports = {};
	_exports[name] = fn;
}
export let CHANGED_SVGS = [];
export let LOGO_LIGHT = '';
export let LOGO_DARK = '';

export function setLogoLight(value: string) {
	LOGO_LIGHT = value;
}
export function setLogoDark(value: string) {
	LOGO_DARK = value;
}

export function loadVisibility(colors = getState()?.colors) {
	if (colors?.light && colors?.dark) {
		setLightColor(colors.light);
		setDarkColor(colors.dark);
	}

	saveLocalColors();
	loadUserVisibility();

	const button = getID('night-mode');
	// Keep the flex centering from .icon-buttons (display:block would push the
	// icon to the top-left of its circular button).
	button.style.display = 'flex';
	button.onclick = function () {
		switchVisibility();
	};
}

export function loadDarkMode() {
	applyMode({
		isDark: true,
		loadCss: true,
		// Must match the opaque dark `--top-bar-bg` (base/dark-mode.css):
		// iOS 26 Safari ignores theme-color and samples the top bar instead.
		barColor: '#1c1c1e',
		hoverFn: getDarkerColor,
		secondaryKey: 'dark',
	});
}

export function loadLightMode() {
	applyMode({
		isDark: false,
		loadCss: true,
		// Must match the opaque light `--top-bar-bg` (base/variables.css).
		barColor: '#ffffff',
		hoverFn: getLighterColor,
		secondaryKey: 'light',
	});
}

export function loadLightModeLite() {
	applyMode({
		isDark: false,
		loadCss: false,
		barColor: '#ffffff',
		hoverFn: getLighterColor,
		secondaryKey: 'light',
	});
}

// ======= DATA-THEME TOGGLE =======
export function applyThemeAttribute(isDark) {
	document.documentElement.setAttribute('data-theme', isDark ? 'dark' : 'light');
}

// ======= SETTERS =======
export function loadUserVisibility() {
	const param = getURLParam('visibility');

	if (param === 'dark') {
		return loadDarkMode();
	}

	if (param === 'light') {
		return loadLightMode();
	}

	const stored = sessionStorage.getItem('darkMode');

	if (stored === 'true') {
		return loadDarkMode();
	}

	if (stored === 'false') {
		return loadLightMode();
	}

	autoVisibility();
}

export function applyMode({ isDark, loadCss = true, barColor, hoverFn, secondaryKey }) {
	sessionStorage.setItem('darkMode', String(isDark));
	setURLParam('visibility', getVisibility(isDark));

	const base = isDark ? DARK_COLOR : LIGHT_COLOR;

	setThemeColor(base);
	setThemeColorHover(hoverFn(base, 10));

	const secondary = getSecondaryColor(secondaryKey);
	setThemeColorSecondary(secondary.main);
	setThemeColorSecondaryHover(secondary.hover);

	applyThemeAttribute(isDark);

	loadToggle(isDark);
	changeBarColorIOS(barColor);

	loadTripViewerLogo();
	loadLogoColors();
	loadThemeColors();

	applyCustomVisibilityRules();

	// Helpers
	function loadTripViewerLogo() {
		const isDark = isOnDarkMode();
		getID('logo-light').style.display = isDark ? 'none' : 'block';
		getID('logo-dark').style.display = isDark ? 'block' : 'none';

		const header2 = getID('header2') as HTMLImageElement | null;
		if (header2) {
			header2.src = isDark ? LOGO_DARK || header2.src : LOGO_LIGHT || header2.src;
		}
	}

	function loadToggle(isDark = isOnDarkMode()) {
		const el = getID('night-mode');
		el.classList.toggle('bx-moon', !isDark);
		el.classList.toggle('bx-sun', isDark);
	}

	async function applyCustomVisibilityRules() {
		switch (getHTMLpage()) {
			case 'view':
				(
					await import('../pages/trip-detail/categories/transportation-module.js')
				).loadTransportationImages();
				(
					await import('../pages/trip-detail/support/visibility.js')
				).loadViewCustomVisibilityRules();
				break;
			case 'expenses':
				(await import('../pages/expenses/support/data.js')).changeChartsLabelsVisibility();
				loadCurrenciesTab();
		}
	}
}

export function switchVisibility() {
	if (isOnDarkMode()) {
		loadLightMode();
	} else {
		loadDarkMode();
	}
}

export function autoVisibility() {
	// Dynamic day/night from the user's timezone (sunrise/sunset, cached in
	// sessionStorage "autoTheme" by the anti-FOUC theme-init.js head script).
	const auto = getAutoDayNight();
	if (auto === 'night') {
		loadDarkMode();
		return;
	}
	if (auto === 'day') {
		loadLightModeLite();
		return;
	}
	// Fallback if the cache is unavailable (e.g. theme-init.js blocked): fixed
	// 6PM-6AM dark rule using the user's LOCAL hour (not UTC).
	const now = new Date().getHours();
	if (now >= 18 || now < 6) {
		loadDarkMode();
	} else {
		loadLightModeLite();
	}
}

export function disableScroll() {
	document.body.style.overflow = 'hidden';
}

export function enableScroll() {
	document.body.style.overflow = 'auto';
}

// ======= CHECKERS =======
export function hasCSSRule(selector, property) {
	let styleElement = document.getElementById('custom-styles');

	if (!styleElement) {
		return false;
	}

	const styleSheet = (styleElement as HTMLStyleElement).sheet;

	for (let i = 0; i < styleSheet.cssRules.length; i++) {
		const cssRule = styleSheet.cssRules[i] as CSSStyleRule;
		if (cssRule.selectorText === selector) {
			if (cssRule.style.getPropertyValue(property)) {
				return true;
			}
		}
	}
	return false;
}

export function isOnDarkMode() {
	const visibility = getURLParam('visibility');
	if (visibility) {
		return visibility === 'dark';
	}
	return sessionStorage.getItem('darkMode') === 'true';
}

// ======= Modal Functions =======
export function openModal(modalID = 'modal') {
	fadeIn([modalID]);
}

export function closeModal(modalID = 'modal') {
	fadeOut([modalID]);
}

export function isModalOpen(modalID = 'modal') {
	return getID(modalID).style.display === 'block';
}

// ======= Edit Pages =======
export function loadEditModule(category, addFn?: () => void) {
	const habilitado = getID(`${category}-enabled`);
	if (habilitado.checked) {
		showContent(category);
		if (!getID(`${category}-enabled-content`).innerText) {
			// Prefer the directly-passed function (avoids circular dependency issues);
			// fall back to _exports lookup for backward compat.
			const type = firstCharToUpperCase(category).trim();
			if (addFn) {
				setTimeout(() => addFn(), 0);
			} else {
				const fnName = `_add${type}`;
				if (typeof _exports[fnName] === 'function') {
					setTimeout(() => _exports[fnName](), 0);
				} else {
					setTimeout(() => visibilityAdd(type), 0);
				}
			}
		}
	} else {
		hideContent(category);
	}
	loadListener(category, addFn);
}

export function loadListener(category, addFn?: () => void) {
	const habilitado = getID(`${category}-enabled`);
	let placeholder: { row: Element; values: string; revision: number };
	const draftValues = (row: Element) => JSON.stringify(
		Array.from(row.querySelectorAll('input, select, textarea'), getElValue),
	);
	habilitado.addEventListener('change', function () {
		if (habilitado.checked) {
			showContent(category);
			const box = getID(`${category}-box`);
			const habilitadoContent = getID(`${category}-enabled-content`);

			if (box ? !box.childElementCount : !habilitadoContent?.innerText.trim()) {
				if (addFn) {
					addFn();
				} else {
					visibilityAdd(firstCharToUpperCase(category).trim());
				}
				const row = box?.querySelector('.accordion-item');
				if (row && row.querySelector(`[id^="${category}-id-"]`)) {
					placeholder = { row, values: draftValues(row), revision: getStagedRevision() };
				}
			}
		} else {
			if (placeholder?.row.isConnected && placeholder.revision === getStagedRevision() &&
				placeholder.values === draftValues(placeholder.row)) {
				const id = placeholder.row.querySelector(`[id^="${category}-id-"]`).id;
				removeChildWithValidation(category, Number(id.split('-').pop()), true);
			}
			placeholder = undefined;
			hideContent(category);
		}
	});
}

export function showContent(type) {
	const habilitadoContent = getID(`${type}-enabled-content`);
	habilitadoContent.style.display = 'block';

	const adicionarBox = getID(`${type}-add-box`);
	if (adicionarBox) {
		adicionarBox.style.display = 'block';
	}

	let i = 1;
	let text = `collapse-${type}-${i}`;

	while (getID(text)) {
		$(`#${text}`).collapse('hide');
		i++;
		text = `${type}-${i}`;
	}
}

export function hideContent(type) {
	const habilitadoContent = getID(`${type}-enabled-content`);
	habilitadoContent.style.display = 'none';

	const adicionarBox = getID(`${type}-add-box`);
	if (adicionarBox) {
		adicionarBox.style.display = 'none';
	}
}

export function addRemoveChildListener(category, j, customFunction = null) {
	getID(`remove-${category}-${j}`).addEventListener('click', function () {
		removeChildWithValidation(category, j);
		if (typeof customFunction === 'function') {
			customFunction();
		}
	});
}

export function toggleFadingVisibility(id = 'copy-msg') {
	var div = getID(id);
	div.classList.toggle('visible');
	div.classList.toggle('hidden');

	if (div.classList.contains('visible')) {
		setTimeout(function () {
			div.classList.remove('visible');
			div.classList.add('hidden');
		}, 3000);
	}
}

export function searchDestinationsListenerAction() {
	const search = getID('destinations-search').value.toLowerCase();
	const container = getID('destinations-checkboxes');
	if (!container) return;

	for (const card of container.querySelectorAll('.destination-card')) {
		const name = card.querySelector('.destination-card-name')?.textContent?.toLowerCase() || '';
		(card as HTMLElement).style.display = name.includes(search) ? '' : 'none';
	}

	// Folder groups follow their cards: hide a folder whose cards are all
	// filtered out, and auto-reveal matching folders while searching. The
	// user's manual expand/collapse state lives in `.expanded` and is kept.
	for (const group of container.querySelectorAll('.destinations-folder')) {
		const cards = Array.from(group.querySelectorAll('.destination-card'));
		const hasVisible = cards.some((card) => (card as HTMLElement).style.display !== 'none');
		(group as HTMLElement).style.display = hasVisible || !search ? '' : 'none';
		if (!search) group.classList.remove('search-expanded');
		else group.classList.toggle('search-expanded', hasVisible);
	}

	// The loose-destinations label follows the loose cards (direct children of
	// the container) and only shows when there are folders above them.
	const looseCards = Array.from(container.children).filter((child) =>
		child.classList.contains('destination-card'),
	);
	const hasVisibleLoose = looseCards.some(
		(card) => (card as HTMLElement).style.display !== 'none',
	);
	const hasFolders = container.querySelector('.destinations-folder') !== null;
	for (const label of container.querySelectorAll('.destinations-loose-label')) {
		(label as HTMLElement).style.display = hasVisibleLoose && hasFolders ? '' : 'none';
	}
}

export function visibilityAdd(type) {
	const dynamicFunctionName = `_add${type}`;
	if (typeof _exports[dynamicFunctionName] === 'function') {
		_exports[dynamicFunctionName]();
	} else {
		// Fallback: try global scope (for pages where registerVisibilityExport hasn't run yet)
		try {
			const fallback = new Function(`${dynamicFunctionName}()`);
			fallback();
		} catch (_) {
			console.error(`${dynamicFunctionName} is not defined.`);
		}
	}
}

export function getVisibility(isDark = isOnDarkMode()) {
	return isDark ? 'dark' : 'light';
}

export function loadExternalVisibility(external, internal?) {
	internal = internal || getVisibility();

	if (!internal || !external || internal === external) {
		return;
	}

	if (external == 'dark') {
		loadDarkMode();
		return;
	}

	if (external === 'light') {
		loadLightMode();
		return;
	}
}

// Module-level exports lookup (replaces window.* backward compat)
_exports.loadVisibility = loadVisibility;
_exports.loadDarkMode = loadDarkMode;
_exports.loadLightMode = loadLightMode;
_exports.loadLightModeLite = loadLightModeLite;
_exports.applyThemeAttribute = applyThemeAttribute;
_exports.loadUserVisibility = loadUserVisibility;
_exports.applyMode = applyMode;
_exports.switchVisibility = switchVisibility;
_exports.autoVisibility = autoVisibility;
_exports.disableScroll = disableScroll;
_exports.enableScroll = enableScroll;
_exports.hasCSSRule = hasCSSRule;
_exports.isOnDarkMode = isOnDarkMode;
_exports.openModal = openModal;
_exports.closeModal = closeModal;
_exports.isModalOpen = isModalOpen;
_exports.loadEditModule = loadEditModule;
_exports.loadListener = loadListener;
_exports.showContent = showContent;
_exports.hideContent = hideContent;
_exports.addRemoveChildListener = addRemoveChildListener;
_exports.toggleFadingVisibility = toggleFadingVisibility;
_exports.searchDestinationsListenerAction = searchDestinationsListenerAction;
_exports.visibilityAdd = visibilityAdd;
_exports.getVisibility = getVisibility;
_exports.loadExternalVisibility = loadExternalVisibility;
_exports.CHANGED_SVGS = CHANGED_SVGS;
_exports.LOGO_LIGHT = LOGO_LIGHT;
_exports.LOGO_DARK = LOGO_DARK;
