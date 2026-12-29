import { page } from 'vitest/browser';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import OfflineBanner from './OfflineBanner.svelte';

describe('OfflineBanner.svelte', () => {
	it('renders nothing when visible is false', async () => {
		render(OfflineBanner, { visible: false });

		await expect.element(page.getByRole('status')).not.toBeInTheDocument();
	});

	it('renders offline notice without conflicting Online/Offline substrings when visible is true', async () => {
		render(OfflineBanner, { visible: true });

		const status = page.getByRole('status');
		await expect.element(status).toBeInTheDocument();
		await expect.element(status).toHaveAttribute('aria-live', 'polite');
		await expect
			.element(status)
			.toHaveTextContent('No internet connection — changes are saved locally');
		const text = status.element().textContent ?? '';
		expect(text).not.toMatch(/offline|online/i);
	});
});
