import { expect, test, type Page } from '@playwright/test';
import { startBackend } from './backend';
import { addItem, openClientContext, triggerReconnect, waitForSyncIdle } from './client';

interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose?: string;
}

interface WebAppManifest {
	name: string;
	short_name: string;
	start_url: string;
	icons: ManifestIcon[];
}

async function waitForServiceWorkerControl(page: Page): Promise<void> {
	await page.evaluate(async () => {
		await navigator.serviceWorker.ready;
	});
	await expect
		.poll(async () => page.evaluate(() => navigator.serviceWorker.controller !== null))
		.toBe(true);
}

test.describe('PWA manifest, service worker, and offline navigation E2E', () => {
	test('serves manifest, service worker, and icons with expected HTTP headers', async ({
		request
	}) => {
		const backend = await startBackend();

		try {
			const manifestRes = await request.get(`${backend.baseUrl}/manifest.webmanifest`);
			expect(manifestRes.status()).toBe(200);
			expect(manifestRes.headers()['content-type']).toContain('application/manifest+json');

			const manifest = (await manifestRes.json()) as WebAppManifest;
			expect(manifest.name).toBe('Shopping List');
			expect(manifest.start_url).toBe('/?source=pwa');
			expect(manifest.icons.length).toBeGreaterThanOrEqual(3);

			for (const icon of manifest.icons) {
				const iconRes = await request.get(`${backend.baseUrl}${icon.src}`);
				expect(iconRes.status(), icon.src).toBe(200);
				expect(iconRes.headers()['content-type'], icon.src).toContain('image/png');
			}

			const swRes = await request.get(`${backend.baseUrl}/service-worker.js`);
			expect(swRes.status()).toBe(200);
			expect(swRes.headers()['content-type']).toContain('application/javascript');
			expect(swRes.headers()['cache-control']).toContain('no-cache');
		} finally {
			await backend.cleanup();
		}
	});

	test('activates service worker and precaches app shell and immutable assets', async ({
		page
	}) => {
		const backend = await startBackend();

		try {
			await page.goto(`${backend.baseUrl}/`);
			await waitForServiceWorkerControl(page);

			const cacheInfo = await page.evaluate(async () => {
				const keys = await caches.keys();
				const appCacheKey = keys.find((key) => key.startsWith('goshop-cache-'));
				if (!appCacheKey) {
					return { keys, paths: [] as string[] };
				}
				const cache = await caches.open(appCacheKey);
				const cachedRequests = await cache.keys();
				return {
					keys,
					paths: cachedRequests.map((req) => new URL(req.url).pathname)
				};
			});

			expect(cacheInfo.keys.some((key) => key.startsWith('goshop-cache-'))).toBe(true);
			expect(cacheInfo.paths).toContain('/');
			expect(cacheInfo.paths.some((p) => p.startsWith('/_app/immutable/'))).toBe(true);
		} finally {
			await backend.cleanup();
		}
	});

	test('reloads and opens a basket in a cold tab while backend is stopped, then syncs on restart', async ({
		page,
		context,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForServiceWorkerControl(page);

			await addItem(page, 'Eggs');
			await addItem(page, 'Milk');
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕']);
			await waitForSyncIdle(page, basketId);

			await backend.stop();
			await page.reload();
			await expect(page.getByText('Offline')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕']);

			const coldTab = await context.newPage();
			await coldTab.goto(basketUrl);
			await expect(coldTab.getByText('Offline')).toBeVisible();
			await expect(coldTab.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕']);

			await addItem(coldTab, 'Bread');
			await expect(coldTab.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);

			await backend.restart();
			await triggerReconnect(coldTab);
			await expect(coldTab.getByText('Online')).toBeVisible();
			await waitForSyncIdle(coldTab, basketId);

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			await client2.page.goto(basketUrl);
			await expect(client2.page.getByText('Online')).toBeVisible();
			await expect(client2.page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('creates a new basket offline from the landing page and syncs after backend restarts', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			await page.goto(`${backend.baseUrl}/`);
			await waitForServiceWorkerControl(page);

			await backend.stop();
			await page.reload();
			await page.getByRole('button', { name: 'Create New Basket' }).click();

			await expect(page).toHaveURL(
				/\/basket\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
			);
			const basketId = page.url().split('/').pop() ?? '';
			await expect(page.getByText('Offline')).toBeVisible();

			await addItem(page, 'Coffee');
			await expect(page.getByRole('listitem')).toHaveText(['Coffee ✕']);

			await backend.restart();
			await triggerReconnect(page);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForSyncIdle(page, basketId);

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			await client2.page.goto(`${backend.baseUrl}/basket/${basketId}`);
			await expect(client2.page.getByText('Online')).toBeVisible();
			await expect(client2.page.getByRole('listitem')).toHaveText(['Coffee ✕']);
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('auto-resumes last basket on /?source=pwa (online and offline) and switches via Recent Baskets', async ({
		page
	}) => {
		const backend = await startBackend();

		try {
			await page.goto(`${backend.baseUrl}/`);
			await waitForServiceWorkerControl(page);

			await page.getByRole('button', { name: 'Create New Basket' }).click();
			await expect(page).toHaveURL(
				/\/basket\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
			);
			const basket1Url = page.url();
			const basket1Id = basket1Url.split('/').pop() ?? '';
			await expect(page.getByText('Online')).toBeVisible();

			await addItem(page, 'Eggs');
			await addItem(page, 'Milk');
			await waitForSyncIdle(page, basket1Id);

			await page.getByRole('link', { name: /Shopping List/i }).click();
			await expect(page.getByRole('heading', { name: 'Recent Baskets' })).toBeVisible();
			await expect(page.getByText('Milk, Eggs')).toBeVisible();

			await page.getByRole('button', { name: 'Create New Basket' }).click();
			await expect(page).toHaveURL(
				/\/basket\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
			);
			const basket2Url = page.url();
			const basket2Id = basket2Url.split('/').pop() ?? '';
			await expect(page.getByText('Online')).toBeVisible();

			await addItem(page, 'Coffee');
			await waitForSyncIdle(page, basket2Id);

			// Online PWA launch auto-resumes the last active basket.
			await page.goto(`${backend.baseUrl}/?source=pwa`);
			await expect(page).toHaveURL(basket2Url);
			await expect(page.getByRole('listitem')).toHaveText(['Coffee ✕']);

			// Cold offline PWA launch also auto-resumes the last active basket.
			await backend.stop();
			await page.goto(`${backend.baseUrl}/?source=pwa`);
			await expect(page).toHaveURL(basket2Url);
			await expect(page.getByText('Offline')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveText(['Coffee ✕']);

			// Navigate back via header link while offline and switch to Basket 1.
			await page.getByRole('link', { name: /Shopping List/i }).click();
			await expect(page.getByRole('heading', { name: 'Recent Baskets' })).toBeVisible();
			await page.getByRole('link', { name: /Milk, Eggs/ }).click();
			await expect(page).toHaveURL(basket1Url);
			await expect(page.getByText('Offline')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕']);
		} finally {
			await backend.cleanup();
		}
	});
});
