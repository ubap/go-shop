import { page } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { saveBasket } from '#lib/basketStorage.ts';
import { loadRecentBaskets, recordRecentBasket } from '#lib/recentBaskets.ts';

const navMocks = vi.hoisted(() => ({
	goto: vi.fn()
}));

vi.mock('$app/navigation', () => ({
	goto: navMocks.goto
}));

import Page from './+page.svelte';

const BASKET_1 = '7d74de4b-dd45-4aa8-b6ba-11484bc92a93';
const BASKET_2 = 'afde3d43-b023-42dd-80bb-9bf36d09d83c';

describe('/+page.svelte', () => {
	const originalUrl = window.location.pathname + window.location.search + window.location.hash;

	beforeEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		navMocks.goto.mockClear();
		window.history.replaceState({}, '', '/');
	});

	afterEach(() => {
		localStorage.clear();
		sessionStorage.clear();
		vi.restoreAllMocks();
		window.history.replaceState({}, '', originalUrl);
	});

	it('should render h1', async () => {
		render(Page);

		const heading = page.getByRole('heading', { level: 1 });
		await expect.element(heading).toBeInTheDocument();
	});

	it('does not render Recent Baskets or redirect on /?source=pwa when none are stored', async () => {
		window.history.replaceState({}, '', '/?source=pwa');

		render(Page);

		await expect
			.element(page.getByRole('heading', { name: 'Recent Baskets' }))
			.not.toBeInTheDocument();
		expect(navMocks.goto).not.toHaveBeenCalled();
	});

	it('auto-redirects to the most recent basket when launched via /?source=pwa', async () => {
		recordRecentBasket(BASKET_1, 100);
		recordRecentBasket(BASKET_2, 200);
		window.history.replaceState({}, '', '/?source=pwa');

		render(Page);

		await expect.poll(() => navMocks.goto.mock.calls.length).toBe(1);
		expect(navMocks.goto).toHaveBeenCalledWith(`/basket/${BASKET_2}`, { replaceState: true });
	});

	it('lists recent baskets newest-first on / without redirecting, previews items, and supports removal', async () => {
		saveBasket(BASKET_1, {
			cachedItems: [
				{ id: '11111111-1111-4111-8111-111111111111', name: 'Eggs', completed: false },
				{ id: '22222222-2222-4222-8222-222222222222', name: 'Milk', completed: false }
			],
			pendingOps: []
		});
		saveBasket(BASKET_2, {
			cachedItems: [
				{ id: '33333333-3333-4333-8333-333333333333', name: 'Coffee', completed: false }
			],
			pendingOps: []
		});
		recordRecentBasket(BASKET_1, 100);
		recordRecentBasket(BASKET_2, 200);

		render(Page);

		expect(navMocks.goto).not.toHaveBeenCalled();
		await expect.element(page.getByRole('heading', { name: 'Recent Baskets' })).toBeVisible();

		const links = page
			.getByRole('list')
			.getByRole('link')
			.elements()
			.map((el) => el.getAttribute('href'));
		expect(links).toEqual([`/basket/${BASKET_2}`, `/basket/${BASKET_1}`]);

		await expect.element(page.getByText('Coffee')).toBeVisible();
		await expect.element(page.getByText('1 item')).toBeVisible();
		await expect.element(page.getByText('Eggs, Milk')).toBeVisible();
		await expect.element(page.getByText('2 items')).toBeVisible();

		await page.getByRole('button', { name: `Remove basket ${BASKET_2}` }).click();

		expect(loadRecentBaskets().map((b) => b.id)).toEqual([BASKET_1]);
		await expect.element(page.getByText('Coffee')).not.toBeInTheDocument();
	});

	it('opens a shared basket by valid URL or UUID and shows an error for invalid input', async () => {
		render(Page);

		const input = page.getByPlaceholder('Paste basket link or ID...');
		const openButton = page.getByRole('button', { name: 'Open' });

		await input.fill('not-a-valid-link');
		await openButton.click();
		await expect.element(page.getByText('Enter a valid basket URL or ID')).toBeVisible();
		expect(navMocks.goto).not.toHaveBeenCalled();

		await input.fill(`https://shop.example.com/basket/${BASKET_1}`);
		await openButton.click();
		expect(navMocks.goto).toHaveBeenCalledWith(`/basket/${BASKET_1}`);
		await expect.element(page.getByText('Enter a valid basket URL or ID')).not.toBeInTheDocument();

		navMocks.goto.mockClear();
		await input.fill(BASKET_2.toUpperCase());
		await openButton.click();
		expect(navMocks.goto).toHaveBeenCalledWith(`/basket/${BASKET_2}`);
	});

	it('auto-redirects on fresh standalone launch without ?source=pwa, then stays on / inside the same session', async () => {
		vi.spyOn(window, 'matchMedia').mockImplementation((query: string) => ({
			matches: query === '(display-mode: standalone)',
			media: query,
			onchange: null,
			addListener: vi.fn(),
			removeListener: vi.fn(),
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			dispatchEvent: vi.fn()
		}));

		recordRecentBasket(BASKET_1, 100);
		recordRecentBasket(BASKET_2, 200);

		const firstRender = render(Page);
		await expect.poll(() => navMocks.goto.mock.calls.length).toBe(1);
		expect(navMocks.goto).toHaveBeenCalledWith(`/basket/${BASKET_2}`, { replaceState: true });
		firstRender.unmount();

		navMocks.goto.mockClear();
		render(Page);
		await expect.element(page.getByRole('heading', { name: 'Recent Baskets' })).toBeVisible();
		expect(navMocks.goto).not.toHaveBeenCalled();
	});
});
