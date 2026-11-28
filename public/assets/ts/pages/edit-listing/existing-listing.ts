import { getState, DOCUMENT_ID } from '../../data/state.js';
import { displayError } from '../../utils/messages.js';
import { getID } from '../../utils/dom.js';
import { setPageName, getHTMLpage } from '../../app/main.js';
import { translate } from '../../i18n/translation.js';
import { loadDestinations } from '../edit-trip/new-trip.js';
import {
	loadActiveDestinations,
	reorganizeDestinationsCheckbox,
} from '../edit-trip/categories/destination.js';
import { loadCustomizationData } from '../edit-trip/existing-trip.js';

// Listagem Existente
export async function loadListData(state?) {
	try {
		loadDadosBasicosListagemData(getState());
		loadCustomizationData(getState());
		await loadDestinationsData();

		setPageName(`${translate('labels.edit')} ${getState().title}`);
	} catch (error) {
		displayError(error);
		throw error;
	}
}

async function loadDestinationsData() {
	if (getHTMLpage() === 'edit-listing' || getState().modules?.destinations === true) {
		if (getID('destinations-enabled')) {
			getID('destinations-enabled').checked = true;
		}
		getID('destinations-enabled-content').style.display = 'flex';
		getID('no-destinations').style.display = 'none';
		getID('has-destinations').style.display = 'flex';
	} else {
		getID('no-destinations').style.display = 'block';
		getID('has-destinations').style.display = 'none';
	}

	loadDestinations();
	const cards = document.querySelectorAll('#destinations-checkboxes .destination-card');
	for (const destination of (getState().destinations || getState().destinationRefs || [])) {
		const id = destination.id || destination.destinationId;
		for (const card of cards) {
			if (card.getAttribute('data-destination-id') === id) {
				card.classList.add('selected');
				break;
			}
		}
	}
	reorganizeDestinationsCheckbox();
	await loadActiveDestinations();
}

function loadDadosBasicosListagemData(state) {
	getID('title').value = state.title ?? '';
	getID('subtitle').value = state.subtitle ?? '';
	getID('description').value = state.description ?? '';
	getID('show-in-destinations').checked = state.version?.showInDestinations === true;
}
