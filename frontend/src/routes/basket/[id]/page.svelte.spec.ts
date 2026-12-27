import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadBasket } from '#lib/basketStorage.ts';
import { getLastBasketId, isPwaSessionActive, loadRecentBaskets } from '#lib/recentBaskets.ts';
import type { Item } from '#lib/types.ts';
import Page from './+page.svelte';

const TEST_BASKET_ID = vi.hoisted(() => '7d74de4b-dd45-4aa8-b6ba-11484bc92a93');
const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

vi.mock('$app/state', () => ({
	page: {
		params: { id: TEST_BASKET_ID }
	}
}));

vi.mock('$app/navigation', () => ({
	afterNavigate: vi.fn()
}));

// Never connects automatically, so existing tests can observe initial data without WS updates.
class MockWebSocket {
	static readonly CONNECTING = 0;
	static readonly OPEN = 1;
	static readonly CLOSED = 3;
	static instances: MockWebSocket[] = [];
	readyState = MockWebSocket.CONNECTING;
	onopen: (() => void) | null = null;
	onmessage: ((event: { data: string }) => void) | null = null;
	onclose: (() => void) | null = null;
	send = vi.fn();
	close = vi.fn();

	constructor() {
		MockWebSocket.instances.push(this);
	}

	open() {
		this.readyState = MockWebSocket.OPEN;
		this.onopen?.();
	}

	receive(msg: unknown) {
		this.onmessage?.({ data: JSON.stringify(msg) });
	}

	disconnect() {
		this.readyState = MockWebSocket.CLOSED;
		this.onclose?.();
	}
}

const listItemTexts = () =>
	page
		.getByRole('listitem')
		.elements()
		.map((el) => el.textContent?.trim());

describe('/basket/[id]/+page.svelte', () => {
	beforeEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		MockWebSocket.instances = [];
		vi.stubGlobal('WebSocket', MockWebSocket);
	});

	afterEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		delete window.__INITIAL_DATA__;
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('renders items from window.__INITIAL_DATA__ in the given order', async () => {
		window.__INITIAL_DATA__ = [
			{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false },
			{ id: '22222222-2222-4222-8222-222222222222', name: 'Bread', completed: true }
		];

		render(Page);

		await expect.element(page.getByRole('checkbox', { name: 'Milk' })).not.toBeChecked();
		await expect.element(page.getByRole('checkbox', { name: 'Bread' })).toBeChecked();
		expect(listItemTexts()).toEqual(['Milk ✕', 'Bread ✕']);
	});

	it.each<[string, Item[] | null | undefined]>([
		['null', null],
		['undefined', undefined],
		['an empty array', []]
	])('renders an empty list when window.__INITIAL_DATA__ is %s', async (label, data) => {
		window.__INITIAL_DATA__ = data;

		render(Page);

		await expect.element(page.getByRole('list')).toBeInTheDocument();
		expect(listItemTexts()).toEqual([]);
	});

	it('sends a sync batch with valid UUIDv4 opId and item id when adding an item online', async () => {
		render(Page);

		const ws = MockWebSocket.instances[0];
		expect(ws).toBeDefined();
		ws.open();

		const input = page.getByPlaceholder('Add item...');
		await expect.element(input).toBeEnabled();
		await input.fill('Milk');
		await page.getByRole('button', { name: 'Add' }).click();

		expect(ws.send).toHaveBeenCalledTimes(1);
		const payload = JSON.parse(ws.send.mock.calls[0][0]);
		expect(payload.type).toBe('sync');
		expect(payload.ops).toHaveLength(1);
		expect(payload.ops[0].type).toBe('addItem');
		expect(payload.ops[0].itemName).toBe('Milk');
		expect(payload.ops[0].opId).toMatch(UUID_V4_REGEX);
		expect(payload.ops[0].id).toMatch(UUID_V4_REGEX);
	});

	it('removes visibilitychange listener when unmounted', async () => {
		const addSpy = vi.spyOn(document, 'addEventListener');
		const removeSpy = vi.spyOn(document, 'removeEventListener');

		const { unmount } = render(Page);
		await expect.element(page.getByRole('list')).toBeInTheDocument();

		const visibilityCall = addSpy.mock.calls.find(([type]) => type === 'visibilitychange');
		expect(visibilityCall).toBeDefined();

		unmount();

		expect(removeSpy).toHaveBeenCalledWith('visibilitychange', visibilityCall![1]);
	});

	it('does not open a duplicate WebSocket when visibilitychange fires while connecting', async () => {
		render(Page);
		await expect.element(page.getByRole('list')).toBeInTheDocument();

		expect(MockWebSocket.instances).toHaveLength(1);
		expect(document.visibilityState).toBe('visible');

		document.dispatchEvent(new Event('visibilitychange'));

		expect(MockWebSocket.instances).toHaveLength(1);
	});

	it('queues restoreItem locally when offline and syncs on reconnect', async () => {
		window.__INITIAL_DATA__ = [
			{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false }
		];

		render(Page);
		const ws1 = MockWebSocket.instances[0];
		ws1.open();

		await page.getByRole('button', { name: '✕' }).click();
		expect(ws1.send).toHaveBeenCalledTimes(1);
		const deletePayload = JSON.parse(ws1.send.mock.calls[0][0]);
		ws1.receive({
			type: 'sync_result',
			items: [],
			ackedOpIds: [deletePayload.ops[0].opId]
		});

		await expect.element(page.getByRole('checkbox', { name: 'Milk' })).not.toBeInTheDocument();
		const undoButton = page.getByRole('button', { name: 'Undo' });
		await expect.element(undoButton).toBeVisible();

		ws1.disconnect();
		await undoButton.click();

		expect(ws1.send).toHaveBeenCalledTimes(1);
		await expect.element(page.getByRole('checkbox', { name: 'Milk' })).toBeVisible();

		document.dispatchEvent(new Event('visibilitychange'));
		const ws2 = MockWebSocket.instances[1];
		expect(ws2).toBeDefined();
		ws2.open();

		expect(ws2.send).toHaveBeenCalledTimes(1);
		const restorePayload = JSON.parse(ws2.send.mock.calls[0][0]);
		expect(restorePayload.type).toBe('sync');
		expect(restorePayload.ops).toHaveLength(1);
		expect(restorePayload.ops[0]).toMatchObject({
			type: 'restoreItem',
			id: '11111111-1111-4111-8111-111111111111'
		});
	});

	it('normalizes item name (trims and truncates to 55 chars) and ignores blank input on add', async () => {
		render(Page);
		const ws = MockWebSocket.instances[0];
		ws.open();

		const input = page.getByPlaceholder('Add item...');
		const addButton = page.getByRole('button', { name: 'Add' });
		await expect.element(input).toBeEnabled();

		await input.fill('   ');
		await addButton.click();
		expect(ws.send).not.toHaveBeenCalled();

		await input.fill(`  ${'a'.repeat(70)}  `);
		await addButton.click();
		expect(ws.send).toHaveBeenCalledTimes(1);
		const payload = JSON.parse(ws.send.mock.calls[0][0]);
		expect(payload.ops[0].itemName).toBe('a'.repeat(55));
	});

	it('allows adding and toggling items while offline with correct sorting and enabled checkboxes', async () => {
		render(Page);
		const ws = MockWebSocket.instances[0];

		const input = page.getByPlaceholder('Add item...');
		const addButton = page.getByRole('button', { name: 'Add' });
		await expect.element(input).toBeEnabled();
		await expect.element(addButton).toBeEnabled();

		await input.fill('Milk');
		await addButton.click();
		await input.fill('Bread');
		await addButton.click();

		const milkCheckbox = page.getByRole('checkbox', { name: 'Milk' });
		const breadCheckbox = page.getByRole('checkbox', { name: 'Bread' });
		await expect.element(milkCheckbox).toBeEnabled();
		await expect.element(breadCheckbox).toBeEnabled();
		expect(listItemTexts()).toEqual(['Bread ✕', 'Milk ✕']);

		await breadCheckbox.click();

		await expect.element(breadCheckbox).toBeChecked();
		expect(listItemTexts()).toEqual(['Milk ✕', 'Bread ✕']);
		expect(ws.send).not.toHaveBeenCalled();

		const stored = loadBasket(TEST_BASKET_ID);
		expect(stored.pendingOps.map((op) => op.type)).toEqual([
			'addItem',
			'addItem',
			'setItemCompletion'
		]);
	});

	it('syncs queued offline ops on connect and clears acknowledged ops on sync_result', async () => {
		render(Page);
		const ws = MockWebSocket.instances[0];

		const input = page.getByPlaceholder('Add item...');
		const addButton = page.getByRole('button', { name: 'Add' });
		await input.fill('Milk');
		await addButton.click();
		await input.fill('Bread');
		await addButton.click();
		await page.getByRole('checkbox', { name: 'Bread' }).click();

		ws.open();

		expect(ws.send).toHaveBeenCalledTimes(1);
		const syncPayload = JSON.parse(ws.send.mock.calls[0][0]);
		expect(syncPayload.type).toBe('sync');
		expect(syncPayload.ops).toHaveLength(3);

		const ackedIds = syncPayload.ops.map((op: { opId: string }) => op.opId);
		const serverItems: Item[] = [
			{ id: syncPayload.ops[0].id, name: 'Milk', completed: false },
			{ id: syncPayload.ops[1].id, name: 'Bread', completed: true }
		];
		ws.receive({
			type: 'sync_result',
			items: serverItems,
			ackedOpIds: ackedIds
		});

		await expect.element(page.getByRole('checkbox', { name: 'Milk' })).toBeEnabled();
		await expect.element(page.getByRole('checkbox', { name: 'Bread' })).toBeChecked();
		expect(listItemTexts()).toEqual(['Milk ✕', 'Bread ✕']);

		const stored = loadBasket(TEST_BASKET_ID);
		expect(stored.cachedItems).toEqual(serverItems);
		expect(stored.pendingOps).toEqual([]);
	});

	it('restores cached items and pending ops from localStorage on remount while offline', async () => {
		window.__INITIAL_DATA__ = [
			{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false }
		];
		const first = render(Page);
		const ws1 = MockWebSocket.instances[0];
		ws1.open();
		ws1.receive({
			type: 'full_list',
			items: [{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false }]
		});
		ws1.disconnect();

		await page.getByPlaceholder('Add item...').fill('Bread');
		await page.getByRole('button', { name: 'Add' }).click();
		expect(listItemTexts()).toEqual(['Bread ✕', 'Milk ✕']);

		first.unmount();
		delete window.__INITIAL_DATA__;

		render(Page);
		await expect.element(page.getByRole('checkbox', { name: 'Bread' })).toBeEnabled();
		await expect.element(page.getByRole('checkbox', { name: 'Milk' })).toBeEnabled();
		expect(listItemTexts()).toEqual(['Bread ✕', 'Milk ✕']);
	});

	it('flushes ops queued while a sync is in flight after sync_result arrives', async () => {
		render(Page);
		const ws = MockWebSocket.instances[0];
		ws.open();

		const input = page.getByPlaceholder('Add item...');
		const addButton = page.getByRole('button', { name: 'Add' });

		await input.fill('Milk');
		await addButton.click();
		expect(ws.send).toHaveBeenCalledTimes(1);
		const firstPayload = JSON.parse(ws.send.mock.calls[0][0]);

		await input.fill('Bread');
		await addButton.click();
		expect(ws.send).toHaveBeenCalledTimes(1);

		ws.receive({
			type: 'sync_result',
			items: [{ id: firstPayload.ops[0].id, name: 'Milk', completed: false }],
			ackedOpIds: [firstPayload.ops[0].opId]
		});

		expect(ws.send).toHaveBeenCalledTimes(2);
		const secondPayload = JSON.parse(ws.send.mock.calls[1][0]);
		expect(secondPayload.type).toBe('sync');
		expect(secondPayload.ops).toHaveLength(1);
		expect(secondPayload.ops[0].itemName).toBe('Bread');
	});

	it('switches to Offline immediately on window offline event, resets in-flight sync, and reconnects on window online event', async () => {
		render(Page);
		const ws1 = MockWebSocket.instances[0];
		ws1.open();
		await expect.element(page.getByText('Online')).toBeVisible();

		const input = page.getByPlaceholder('Add item...');
		const addButton = page.getByRole('button', { name: 'Add' });
		await input.fill('Milk');
		await addButton.click();
		expect(ws1.send).toHaveBeenCalledTimes(1);

		window.dispatchEvent(new Event('offline'));

		await expect.element(page.getByText('Offline')).toBeVisible();
		expect(ws1.close).toHaveBeenCalledTimes(1);

		await input.fill('Bread');
		await addButton.click();
		expect(ws1.send).toHaveBeenCalledTimes(1);

		window.dispatchEvent(new Event('online'));

		expect(MockWebSocket.instances).toHaveLength(2);
		const ws2 = MockWebSocket.instances[1];
		ws2.open();

		await expect.element(page.getByText('Online')).toBeVisible();
		expect(ws2.send).toHaveBeenCalledTimes(1);
		const resyncPayload = JSON.parse(ws2.send.mock.calls[0][0]);
		expect(resyncPayload.type).toBe('sync');
		expect(resyncPayload.ops.map((op: { itemName: string }) => op.itemName)).toEqual([
			'Milk',
			'Bread'
		]);

		ws1.disconnect();
		await expect.element(page.getByText('Online')).toBeVisible();
	});

	it('removes offline and online window listeners when unmounted', async () => {
		const addSpy = vi.spyOn(window, 'addEventListener');
		const removeSpy = vi.spyOn(window, 'removeEventListener');

		const { unmount } = render(Page);
		await expect.element(page.getByRole('list')).toBeInTheDocument();

		const offlineCall = addSpy.mock.calls.find(([type]) => type === 'offline');
		const onlineCall = addSpy.mock.calls.find(([type]) => type === 'online');
		expect(offlineCall).toBeDefined();
		expect(onlineCall).toBeDefined();

		unmount();

		expect(removeSpy).toHaveBeenCalledWith('offline', offlineCall![1]);
		expect(removeSpy).toHaveBeenCalledWith('online', onlineCall![1]);
	});

	it('preserves existing list item DOM nodes and avoids restarting flip animations when sync_result matches optimistic state', async () => {
		window.__INITIAL_DATA__ = [
			{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false }
		];

		render(Page);
		const ws = MockWebSocket.instances[0];
		ws.open();

		const initialMilkRow = page.getByRole('listitem').elements()[0];
		expect(initialMilkRow).toBeDefined();

		await page.getByPlaceholder('Add item...').fill('Bread');
		await page.getByRole('button', { name: 'Add' }).click();

		const syncPayload = JSON.parse(ws.send.mock.calls[0][0]);
		const addedOp = syncPayload.ops[0];
		const rowsAfterOptimisticAdd = page.getByRole('listitem').elements();
		const milkAnimationsBeforeAck = rowsAfterOptimisticAdd[1].getAnimations();
		const abortSpy = vi.spyOn(milkAnimationsBeforeAck[0] ?? new Animation(), 'cancel');

		ws.receive({
			type: 'sync_result',
			items: [
				{ id: addedOp.id, name: 'Bread', completed: false },
				{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false }
			],
			ackedOpIds: [addedOp.opId]
		});

		await expect.element(page.getByRole('checkbox', { name: 'Bread' })).toBeVisible();
		const rowsAfterAck = page.getByRole('listitem').elements();
		expect(rowsAfterAck).toHaveLength(2);
		expect(rowsAfterAck[0]).toBe(rowsAfterOptimisticAdd[0]);
		expect(rowsAfterAck[1]).toBe(initialMilkRow);
		expect(abortSpy).not.toHaveBeenCalled();
		expect(listItemTexts()).toEqual(['Bread ✕', 'Milk ✕']);
	});

	it('records the opened basket ID in recent baskets', async () => {
		render(Page);
		await expect.element(page.getByRole('list')).toBeInTheDocument();

		expect(getLastBasketId()).toBe(TEST_BASKET_ID);
		expect(loadRecentBaskets().map((b) => b.id)).toContain(TEST_BASKET_ID);
		expect(isPwaSessionActive()).toBe(true);
	});

	it('renders a home link in the basket header pointing to /', async () => {
		render(Page);

		const homeLink = page.getByRole('link', { name: /Shopping List/i });
		await expect.element(homeLink).toBeVisible();
		await expect.element(homeLink).toHaveAttribute('href', '/');
	});
});
