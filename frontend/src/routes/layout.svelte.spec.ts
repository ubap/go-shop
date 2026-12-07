import { page } from 'vitest/browser';
import { createRawSnippet } from 'svelte';
import { describe, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Layout from './+layout.svelte';

describe('/+layout.svelte', () => {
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
});
