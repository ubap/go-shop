import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { Item } from '$lib/types';
import Page from './+page.svelte';

vi.mock('$app/stores', () => ({
	page: {
		subscribe(run: (value: { params: { id: string } }) => void) {
			run({ params: { id: '7d74de4b-dd45-4aa8-b6ba-11484bc92a93' } });
			return () => {};
		}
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
		MockWebSocket.instances = [];
		vi.stubGlobal('WebSocket', MockWebSocket);
	});

	afterEach(() => {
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

	it('sends a valid UUIDv4 id over WebSocket when adding an item', async () => {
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
		expect(payload.type).toBe('addItem');
		expect(payload.itemName).toBe('Milk');
		expect(payload.id).toMatch(
			/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
		);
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

	it('does not send restoreItem when socket is disconnected', async () => {
		window.__INITIAL_DATA__ = [
			{ id: '11111111-1111-4111-8111-111111111111', name: 'Milk', completed: false }
		];

		render(Page);
		const ws = MockWebSocket.instances[0];
		ws.open();

		await page.getByRole('button', { name: '✕' }).click();
		expect(ws.send).toHaveBeenCalledTimes(1);

		const undoButton = page.getByRole('button', { name: 'Undo' });
		await expect.element(undoButton).toBeVisible();

		ws.disconnect();
		await undoButton.click();

		expect(ws.send).toHaveBeenCalledTimes(1);
		await expect.element(undoButton).toBeVisible();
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
		expect(payload.itemName).toBe('a'.repeat(55));
	});
});
