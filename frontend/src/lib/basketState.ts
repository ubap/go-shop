import type { Item, SyncOp } from './types';

interface StateEntry {
	id: string;
	name: string;
	completed: boolean;
	deleted: boolean;
	touchedSeq: number;
}

/**
 * Builds the list to show on screen: starts from the last list received from the server,
 * applies local offline changes in order, and sorts the items the same way the backend does.
 */
export function applyOps(serverItems: readonly Item[], pendingOps: readonly SyncOp[]): Item[] {
	const entries: StateEntry[] = serverItems.map((item, index) => ({
		...item,
		deleted: false,
		touchedSeq: serverItems.length - index
	}));
	let nextSeq = serverItems.length + 1;
	const idAliases = new Map<string, string>();

	const findById = (id: string, deleted: boolean): StateEntry | undefined => {
		const targetId = idAliases.get(id) ?? id;
		return entries.find((entry) => entry.id === targetId && entry.deleted === deleted);
	};

	for (const op of pendingOps) {
		switch (op.type) {
			case 'addItem': {
				const itemName = op.itemName;
				if (itemName.length === 0) break;

				const lowerName = itemName.toLowerCase();
				const existingByTitle = entries.find((entry) => entry.name.toLowerCase() === lowerName);
				if (existingByTitle) {
					existingByTitle.name = itemName;
					existingByTitle.completed = false;
					existingByTitle.deleted = false;
					existingByTitle.touchedSeq = nextSeq++;
					if (existingByTitle.id !== op.id) {
						idAliases.set(op.id, existingByTitle.id);
					}
					break;
				}

				if (entries.some((entry) => entry.id === op.id)) break;

				entries.push({
					id: op.id,
					name: itemName,
					completed: false,
					deleted: false,
					touchedSeq: nextSeq++
				});
				break;
			}
			case 'setItemCompletion': {
				const entry = findById(op.id, false);
				if (!entry) break;
				entry.completed = op.completed;
				entry.touchedSeq = nextSeq++;
				break;
			}
			case 'deleteItem': {
				const entry = findById(op.id, false);
				if (!entry) break;
				entry.deleted = true;
				entry.touchedSeq = nextSeq++;
				break;
			}
			case 'restoreItem': {
				const entry = findById(op.id, true);
				if (entry) {
					entry.deleted = false;
					entry.touchedSeq = nextSeq++;
					break;
				}
				if (op.itemName && !findById(op.id, false)) {
					entries.push({
						id: op.id,
						name: op.itemName,
						completed: op.completed ?? false,
						deleted: false,
						touchedSeq: nextSeq++
					});
				}
				break;
			}
		}
	}

	return entries
		.filter((entry) => !entry.deleted)
		.sort((a, b) => Number(a.completed) - Number(b.completed) || b.touchedSeq - a.touchedSeq)
		.map(({ id, name, completed }) => ({ id, name, completed }));
}

/** Drops operations already saved by the server and keeps the remaining ones in order. */
export function acknowledgeOps(
	pendingOps: readonly SyncOp[],
	ackedOpIds: readonly string[]
): SyncOp[] {
	if (ackedOpIds.length === 0) {
		return [...pendingOps];
	}
	const ackedSet = new Set(ackedOpIds);
	return pendingOps.filter((op) => !ackedSet.has(op.opId));
}

/** Reports whether two item lists have identical id, name, and completed values in the same order. */
export function areItemListsEqual(a: readonly Item[], b: readonly Item[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i].id !== b[i].id || a[i].name !== b[i].name || a[i].completed !== b[i].completed) {
			return false;
		}
	}
	return true;
}
