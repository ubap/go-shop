import { page } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import type { RegisterSwOptions, SwController } from '#lib/pwa/swRegistration.ts';

const swMocks = vi.hoisted(() => {
	let capturedOptions: RegisterSwOptions | undefined;
	const controller: SwController = {
		supported: true,
		applyUpdate: vi.fn(),
		checkForUpdate: vi.fn(),
		dispose: vi.fn()
	};
	const registerServiceWorker = vi.fn((options?: RegisterSwOptions) => {
		capturedOptions = options;
		return controller;
	});
	return {
		controller,
		registerServiceWorker,
		getCapturedOptions: () => capturedOptions,
		reset: () => {
			capturedOptions = undefined;
			registerServiceWorker.mockClear();
			vi.mocked(controller.applyUpdate).mockClear();
			vi.mocked(controller.checkForUpdate).mockClear();
			vi.mocked(controller.dispose).mockClear();
		}
	};
});

vi.mock('#lib/pwa/swRegistration.ts', async (importOriginal) => {
	const actual = await importOriginal<typeof import('#lib/pwa/swRegistration.ts')>();
	return {
		...actual,
		registerServiceWorker: swMocks.registerServiceWorker
	};
});

import Layout from './+layout.svelte';

describe('/+layout.svelte', () => {
	beforeEach(() => {
		swMocks.reset();
	});

	it('renders build commit hash and date in footer', async () => {
		const children = createRawSnippet(() => ({
			render: () => '<div>content</div>'
		}));

		render(Layout, { children });

		expect(__BUILD_COMMIT_HASH__).toMatch(/^[0-9a-f]{7,}$/);
		expect(__BUILD_COMMIT_DATE__).toMatch(/^\d{4}-\d{2}-\d{2}/);

		const footer = page.getByRole('contentinfo');
		await expect.element(footer).toBeInTheDocument();
		await expect.element(footer).toHaveTextContent(__BUILD_COMMIT_HASH__);
		await expect.element(footer).toHaveTextContent(__BUILD_COMMIT_DATE__);
	});

	it('wires service worker lifecycle and update prompt actions', async () => {
		const children = createRawSnippet(() => ({
			render: () => '<div>content</div>'
		}));

		const { unmount } = render(Layout, { children });

		expect(swMocks.registerServiceWorker).toHaveBeenCalledTimes(1);
		const options = swMocks.getCapturedOptions();
		expect(options?.enabled).toBe(false);
		expect(options?.onUpdateAvailable).toBeTypeOf('function');

		await expect.element(page.getByText('New version available')).not.toBeInTheDocument();

		options!.onUpdateAvailable!();

		await expect.element(page.getByText('New version available')).toBeVisible();
		await page.getByRole('button', { name: 'Reload' }).click();
		expect(swMocks.controller.applyUpdate).toHaveBeenCalledTimes(1);

		await page.getByRole('button', { name: 'Dismiss' }).click();
		await expect.element(page.getByText('New version available')).not.toBeInTheDocument();

		unmount();
		expect(swMocks.controller.dispose).toHaveBeenCalledTimes(1);
	});

	it('shows OfflineBanner on window offline event and hides it on window online event', async () => {
		const children = createRawSnippet(() => ({
			render: () => '<div>content</div>'
		}));

		render(Layout, { children });

		const bannerText = 'No internet connection — changes are saved locally';
		await expect.element(page.getByText(bannerText)).not.toBeInTheDocument();

		window.dispatchEvent(new Event('offline'));
		await expect.element(page.getByText(bannerText)).toBeVisible();

		window.dispatchEvent(new Event('online'));
		await expect.element(page.getByText(bannerText)).not.toBeInTheDocument();
	});
});
