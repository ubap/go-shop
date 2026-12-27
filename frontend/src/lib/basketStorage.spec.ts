import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { basketStorageKey, loadBasket, saveBasket } from './basketStorage';
import type { Item, SyncOp } from './types';

const BASKET_1 = '7d74de4b-dd45-4aa8-b6ba-11484bc92a93';
const BASKET_2 = 'afde3d43-b023-42dd-80bb-9bf36d09d83c';
const ITEM_1 = '11111111-1111-4111-8111-111111111111';
const OP_1 = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

function createMemoryStorage(): Storage {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, value);
		}
	};
}

describe('basketStorage', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', createMemoryStorage());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('returns empty state when basket is not stored', () => {
		expect(loadBasket(BASKET_1)).toEqual({ cachedItems: [], pendingOps: [] });
	});

	it('saves and loads cached items and pending ops isolated per basket ID', () => {
		const cachedItems: Item[] = [{ id: ITEM_1, name: 'Milk', completed: false }];
		const pendingOps: SyncOp[] = [
			{ opId: OP_1, type: 'setItemCompletion', id: ITEM_1, completed: true }
		];

		saveBasket(BASKET_1, { cachedItems, pendingOps });
		saveBasket(BASKET_2, { cachedItems: [], pendingOps: [] });

		expect(loadBasket(BASKET_1)).toEqual({ cachedItems, pendingOps });
		expect(loadBasket(BASKET_2)).toEqual({ cachedItems: [], pendingOps: [] });
	});

	it('drops corrupted JSON or malformed items/ops safely', () => {
		localStorage.setItem(basketStorageKey(BASKET_1), '{not-valid-json');
		expect(loadBasket(BASKET_1)).toEqual({ cachedItems: [], pendingOps: [] });

		localStorage.setItem(
			basketStorageKey(BASKET_1),
			JSON.stringify({
				cachedItems: [{ id: ITEM_1, name: 'Milk', completed: false }, { bad: true }],
				pendingOps: [
					{ opId: OP_1, type: 'addItem', id: ITEM_1, itemName: 'Milk' },
					{ opId: 'x', type: 'unknownOp' },
					{ opId: 'x', type: 'setItemCompletion', id: ITEM_1 }
				]
			})
		);

		expect(loadBasket(BASKET_1)).toEqual({
			cachedItems: [{ id: ITEM_1, name: 'Milk', completed: false }],
			pendingOps: [{ opId: OP_1, type: 'addItem', id: ITEM_1, itemName: 'Milk' }]
		});
	});

	it('accepts restoreItem ops with optional itemName/completed and drops malformed optional fields', () => {
		localStorage.setItem(
			basketStorageKey(BASKET_1),
			JSON.stringify({
				cachedItems: [],
				pendingOps: [
					{ opId: 'r-1', type: 'restoreItem', id: ITEM_1 },
					{ opId: 'r-2', type: 'restoreItem', id: ITEM_1, itemName: 'Milk', completed: true },
					{ opId: 'r-3', type: 'restoreItem', id: ITEM_1, itemName: 42 },
					{ opId: 'r-4', type: 'restoreItem', id: ITEM_1, completed: 'yes' }
				]
			})
		);

		expect(loadBasket(BASKET_1)).toEqual({
			cachedItems: [],
			pendingOps: [
				{ opId: 'r-1', type: 'restoreItem', id: ITEM_1 },
				{ opId: 'r-2', type: 'restoreItem', id: ITEM_1, itemName: 'Milk', completed: true }
			]
		});
	});

	it('does not throw when localStorage throws', () => {
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubGlobal('localStorage', {
			getItem() {
				throw new Error('SecurityError');
			},
			setItem() {
				throw new Error('QuotaExceededError');
			}
		});

		expect(loadBasket(BASKET_1)).toEqual({ cachedItems: [], pendingOps: [] });
		expect(() => saveBasket(BASKET_1, { cachedItems: [], pendingOps: [] })).not.toThrow();
		expect(warnSpy).toHaveBeenCalledTimes(1);
	});
});
