import { page } from 'vitest/browser';
import { describe, expect, it, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import UpdatePrompt from './UpdatePrompt.svelte';

describe('UpdatePrompt.svelte', () => {
	it('renders nothing when visible is false', async () => {
		render(UpdatePrompt, {
			visible: false,
			onReload: vi.fn(),
			onDismiss: vi.fn()
		});

		await expect.element(page.getByRole('status')).not.toBeInTheDocument();
	});

	it('renders status banner with Reload and Dismiss buttons when visible is true', async () => {
		const onReload = vi.fn();
		const onDismiss = vi.fn();

		render(UpdatePrompt, {
			visible: true,
			onReload,
			onDismiss
		});

		const status = page.getByRole('status');
		await expect.element(status).toBeInTheDocument();
		await expect.element(status).toHaveAttribute('aria-live', 'polite');
		await expect.element(status).toHaveTextContent('New version available');

		await page.getByRole('button', { name: 'Reload' }).click();
		expect(onReload).toHaveBeenCalledTimes(1);

		await page.getByRole('button', { name: 'Dismiss' }).click();
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});
});
