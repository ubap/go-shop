import type { Item, SyncOp } from './types';

export interface StoredBasket {
	cachedItems: Item[];
	pendingOps: SyncOp[];
}

export function basketStorageKey(basketId: string): string {
	return `goshop:basket:${basketId}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null;
}

function isValidItem(value: unknown): value is Item {
	if (!isRecord(value)) return false;
	return (
		typeof value.id === 'string' &&
		typeof value.name === 'string' &&
		typeof value.completed === 'boolean'
	);
}

function isValidSyncOp(value: unknown): value is SyncOp {
	if (!isRecord(value)) return false;
	if (typeof value.opId !== 'string' || typeof value.id !== 'string') return false;

	switch (value.type) {
		case 'addItem':
			return typeof value.itemName === 'string';
		case 'setItemCompletion':
			return typeof value.completed === 'boolean';
		case 'deleteItem':
			return true;
		case 'restoreItem':
			return (
				(value.itemName === undefined || typeof value.itemName === 'string') &&
				(value.completed === undefined || typeof value.completed === 'boolean')
			);
		default:
			return false;
	}
}

export function loadBasket(basketId: string): StoredBasket {
	if (typeof localStorage === 'undefined' || !basketId) {
		return { cachedItems: [], pendingOps: [] };
	}

	try {
		const raw = localStorage.getItem(basketStorageKey(basketId));
		if (!raw) return { cachedItems: [], pendingOps: [] };

		const parsed: unknown = JSON.parse(raw);
		if (!isRecord(parsed)) return { cachedItems: [], pendingOps: [] };

		const cachedItems = Array.isArray(parsed.cachedItems)
			? parsed.cachedItems.filter(isValidItem)
			: [];
		const pendingOps = Array.isArray(parsed.pendingOps)
			? parsed.pendingOps.filter(isValidSyncOp)
			: [];

		return { cachedItems, pendingOps };
	} catch {
		return { cachedItems: [], pendingOps: [] };
	}
}

export function saveBasket(basketId: string, data: StoredBasket): void {
	if (typeof localStorage === 'undefined' || !basketId) return;

	try {
		localStorage.setItem(basketStorageKey(basketId), JSON.stringify(data));
	} catch (err) {
		// TODO: Decide how to signal storage persistence failures to the user (e.g., warning banner or disabling offline edits).
		console.warn('Failed to save basket to localStorage:', err);
	}
}
