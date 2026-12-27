import { describe, expect, it } from 'vitest';
import { acknowledgeOps, applyOps, areItemListsEqual } from './basketState';
import type { Item, SyncOp } from './types';

const ID_1 = '11111111-1111-4111-8111-111111111111';
const ID_2 = '22222222-2222-4222-8222-222222222222';
const ID_3 = '33333333-3333-4333-8333-333333333333';
const ID_4 = '44444444-4444-4444-8444-444444444444';

describe('applyOps', () => {
	it('returns a shallow copy of server items in order without mutating inputs', () => {
		const serverItems: Item[] = [
			{ id: ID_1, name: 'Milk', completed: false },
			{ id: ID_2, name: 'Bread', completed: true }
		];
		const ops: SyncOp[] = [];

		const result = applyOps(serverItems, ops);

		expect(result).toEqual(serverItems);
		expect(result).not.toBe(serverItems);
		expect(result[0]).not.toBe(serverItems[0]);

		result[0].completed = true;
		expect(serverItems[0].completed).toBe(false);
	});

	it('places newly added items at the top (most recently touched first)', () => {
		const result = applyOps(
			[],
			[
				{ opId: 'op-1', type: 'addItem', id: ID_1, itemName: 'Item 1' },
				{ opId: 'op-2', type: 'addItem', id: ID_2, itemName: 'Item 2' }
			]
		);

		expect(result).toEqual([
			{ id: ID_2, name: 'Item 2', completed: false },
			{ id: ID_1, name: 'Item 1', completed: false }
		]);
	});

	it('matches backend sorting when toggling completion across items', () => {
		const result = applyOps(
			[],
			[
				{ opId: 'op-1', type: 'addItem', id: ID_1, itemName: 'Item 1' },
				{ opId: 'op-2', type: 'addItem', id: ID_2, itemName: 'Item 2' },
				{ opId: 'op-3', type: 'addItem', id: ID_3, itemName: 'Item 3' },
				{ opId: 'op-4', type: 'addItem', id: ID_4, itemName: 'Item 4' },
				{ opId: 'op-5', type: 'setItemCompletion', id: ID_1, completed: false },
				{ opId: 'op-6', type: 'setItemCompletion', id: ID_4, completed: true }
			]
		);

		expect(result.map((i) => i.name)).toEqual(['Item 1', 'Item 3', 'Item 2', 'Item 4']);

		const result2 = applyOps(result, [
			{ opId: 'op-7', type: 'setItemCompletion', id: ID_3, completed: true }
		]);
		expect(result2.map((i) => i.name)).toEqual(['Item 1', 'Item 2', 'Item 3', 'Item 4']);
		expect(result2.map((i) => i.completed)).toEqual([false, false, true, true]);
	});

	it('handles case-insensitive re-add by updating title, resetting completion, moving to top, and keeping canonical id', () => {
		const serverItems: Item[] = [
			{ id: ID_2, name: 'Bread', completed: false },
			{ id: ID_1, name: 'Milk', completed: true }
		];

		const result = applyOps(serverItems, [
			{ opId: 'op-1', type: 'addItem', id: ID_3, itemName: 'milk' },
			{ opId: 'op-2', type: 'setItemCompletion', id: ID_3, completed: true }
		]);

		expect(result).toEqual([
			{ id: ID_2, name: 'Bread', completed: false },
			{ id: ID_1, name: 'milk', completed: true }
		]);
	});

	it('removes item on delete and restores it to the top of its completion section', () => {
		const serverItems: Item[] = [
			{ id: ID_2, name: 'Bread', completed: false },
			{ id: ID_1, name: 'Milk', completed: false },
			{ id: ID_3, name: 'Eggs', completed: true }
		];

		const deleted = applyOps(serverItems, [{ opId: 'op-1', type: 'deleteItem', id: ID_1 }]);
		expect(deleted.map((i) => i.name)).toEqual(['Bread', 'Eggs']);

		const restored = applyOps(serverItems, [
			{ opId: 'op-1', type: 'deleteItem', id: ID_1 },
			{ opId: 'op-2', type: 'restoreItem', id: ID_1 }
		]);
		expect(restored.map((i) => i.name)).toEqual(['Milk', 'Bread', 'Eggs']);
	});

	it('reactivates a soft-deleted item when re-added by title (case-insensitive) and aliases subsequent ops', () => {
		const serverItems: Item[] = [{ id: ID_1, name: 'Milk', completed: false }];

		const result = applyOps(serverItems, [
			{ opId: 'op-1', type: 'deleteItem', id: ID_1 },
			{ opId: 'op-2', type: 'addItem', id: ID_2, itemName: 'milk' },
			{ opId: 'op-3', type: 'setItemCompletion', id: ID_2, completed: true }
		]);

		expect(result).toEqual([{ id: ID_1, name: 'milk', completed: true }]);
	});

	it('ignores invalid, blank, duplicate-id, or stale ops without blocking later valid ops', () => {
		const serverItems: Item[] = [{ id: ID_1, name: 'Milk', completed: false }];

		const result = applyOps(serverItems, [
			{ opId: 'op-1', type: 'addItem', id: ID_2, itemName: '' },
			{ opId: 'op-2', type: 'addItem', id: ID_1, itemName: 'DifferentTitleSameUUID' },
			{ opId: 'op-3', type: 'deleteItem', id: ID_1 },
			{ opId: 'op-4', type: 'setItemCompletion', id: ID_1, completed: true },
			{ opId: 'op-5', type: 'restoreItem', id: ID_3 },
			{ opId: 'op-6', type: 'addItem', id: ID_4, itemName: 'Bread' }
		]);

		expect(result).toEqual([{ id: ID_4, name: 'Bread', completed: false }]);
	});

	it('optimistically restores an already-acked deleted item when restoreItem carries itemName', () => {
		const serverItems: Item[] = [{ id: ID_2, name: 'Bread', completed: false }];

		const result = applyOps(serverItems, [
			{ opId: 'op-1', type: 'restoreItem', id: ID_1, itemName: 'Milk', completed: false },
			{ opId: 'op-2', type: 'restoreItem', id: ID_3, itemName: 'Eggs', completed: true },
			{ opId: 'op-3', type: 'restoreItem', id: ID_4 }
		]);

		expect(result).toEqual([
			{ id: ID_1, name: 'Milk', completed: false },
			{ id: ID_2, name: 'Bread', completed: false },
			{ id: ID_3, name: 'Eggs', completed: true }
		]);
	});
});

describe('acknowledgeOps', () => {
	const op1: SyncOp = { opId: 'op-1', type: 'addItem', id: ID_1, itemName: 'Milk' };
	const op2: SyncOp = { opId: 'op-2', type: 'addItem', id: ID_2, itemName: 'Bread' };
	const op3: SyncOp = { opId: 'op-3', type: 'setItemCompletion', id: ID_1, completed: true };
	const op4: SyncOp = { opId: 'op-4', type: 'deleteItem', id: ID_2 };

	it('removes acknowledged ops and preserves remaining ops in order', () => {
		expect(acknowledgeOps([op1, op2, op3, op4], ['op-1', 'op-3'])).toEqual([op2, op4]);
	});

	it('returns equivalent ops when ackedOpIds is empty', () => {
		const ops = [op1, op2];
		const remaining = acknowledgeOps(ops, []);
		expect(remaining).toEqual(ops);
		expect(remaining).not.toBe(ops);
	});
});

describe('areItemListsEqual', () => {
	it('returns true for empty arrays and lists with matching id, name, and completed in the same order', () => {
		expect(areItemListsEqual([], [])).toBe(true);
		expect(
			areItemListsEqual(
				[
					{ id: ID_1, name: 'Milk', completed: false },
					{ id: ID_2, name: 'Bread', completed: true }
				],
				[
					{ id: ID_1, name: 'Milk', completed: false },
					{ id: ID_2, name: 'Bread', completed: true }
				]
			)
		).toBe(true);
	});

	it('returns false on length, order, id, name, or completed mismatch', () => {
		const base: Item[] = [
			{ id: ID_1, name: 'Milk', completed: false },
			{ id: ID_2, name: 'Bread', completed: true }
		];

		expect(areItemListsEqual(base, [base[0]])).toBe(false);
		expect(areItemListsEqual(base, [base[1], base[0]])).toBe(false);
		expect(areItemListsEqual(base, [{ ...base[0], id: ID_3 }, base[1]])).toBe(false);
		expect(areItemListsEqual(base, [{ ...base[0], name: 'milk' }, base[1]])).toBe(false);
		expect(areItemListsEqual(base, [{ ...base[0], completed: true }, base[1]])).toBe(false);
	});
});
