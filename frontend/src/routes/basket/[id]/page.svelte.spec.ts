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
	static readonly OPEN = 1;
	static instances: MockWebSocket[] = [];
	readyState = 0;
	onopen: (() => void) | null = null;
	send = vi.fn();
	close = vi.fn();

	constructor() {
		MockWebSocket.instances.push(this);
	}

	open() {
		this.readyState = MockWebSocket.OPEN;
		this.onopen?.();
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
});
