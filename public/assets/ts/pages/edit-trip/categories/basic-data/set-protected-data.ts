import { DOCUMENT_ID, FIRESTORE_NEW_DATA } from '../../../../data/state.js';
import { PIN } from './protected-data.js';
import { FIRESTORE_EXPENSES_DATA, FIRESTORE_PROTECTED_DATA } from '../../edit-trip.js';
import {
	FIRESTORE_EXPENSES_NEW_DATA,
	FIRESTORE_EXPENSES_PROTECTED_NEW_DATA,
	FIRESTORE_PROTECTED_NEW_DATA,
} from '../../set-trip.js';
import { deepEqual } from '../../../../utils/diff.js';
import { getID } from '../../../../utils/dom.js';

export function setCurrentPreferencePIN(preference) {
	if (preference === 'sensitive-only') {
		getID('pin-sensitive-only').checked = true;
	} else if (preference === 'all-data') {
		getID('pin-all-data').checked = true;
	} else {
		getID('pin-disabled').checked = true;
	}
}

export function setProtectedDataAndExpenses(ops) {
	const currentPin = PIN.current;
	const nextPin = FIRESTORE_NEW_DATA.pin === 'no-pin' ? '' : PIN.new || currentPin;
	const protectedTripPath = (pin: string) => pin ? `trips/protected/${pin}/${DOCUMENT_ID}` : '';
	const expensePath = (pin: string) => pin
		? `expenses/protected/${pin}/${DOCUMENT_ID}`
		: `expenses/${DOCUMENT_ID}`;

	saveAtPath(
		protectedTripPath(currentPin), FIRESTORE_PROTECTED_DATA,
		protectedTripPath(nextPin), FIRESTORE_PROTECTED_NEW_DATA,
	);
	saveAtPath(
		expensePath(currentPin), FIRESTORE_EXPENSES_DATA,
		expensePath(nextPin), nextPin ? FIRESTORE_EXPENSES_PROTECTED_NEW_DATA : FIRESTORE_EXPENSES_NEW_DATA,
	);

	const lookup = `protected/${DOCUMENT_ID}`;
	if (nextPin && nextPin !== currentPin) {
		ops.set(lookup, { pin: nextPin, sharing: FIRESTORE_NEW_DATA.sharing });
	} else if (!nextPin && currentPin) {
		ops.delete(lookup);
	}

	function saveAtPath(oldPath: string, original, newPath: string, updated) {
		const hadData = Boolean(oldPath && original && Object.keys(original).length);
		const hasData = Boolean(newPath && updated && Object.keys(updated).length);
		const removeOld = hadData && (!hasData || oldPath !== newPath);
		if (removeOld) {
			ops.check(oldPath, (current) => deepEqual(current, original));
			ops.delete(oldPath);
		}
		if (!hasData) return;
		const { version: _oldVersion, ...oldFields } = original || {};
		const { version: _newVersion, ...newFields } = updated;
		if (oldPath !== newPath || !deepEqual(oldFields, newFields)) {
			if (oldPath === newPath && hadData) {
				ops.check(oldPath, (current) => deepEqual(current, original));
			}
			ops.overwrite(newPath, updated);
		}
	}
}
