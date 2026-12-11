import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { getFreePort, startBackend, type BackendHandle } from './backend';

test.describe('Real backend offline sync E2E', () => {
	test('adds and completes items offline, then syncs to real backend and a second client on reconnect', async ({
		page,
		browser
	}, testInfo) => {
		const port = await getFreePort();
		const dataDir = mkdtempSync(path.join(tmpdir(), 'go-shop-e2e-'));
		const basketId = '7d74de4b-dd45-4aa8-b6ba-11484bc92a93';
		const basketUrl = `http://127.0.0.1:${port}/basket/${basketId}`;

		let backend: BackendHandle | undefined;
		const recordVideo =
			testInfo.project.use.video && testInfo.project.use.video !== 'off'
				? { dir: testInfo.outputDir }
				: undefined;
		const context2 = await browser.newContext(recordVideo ? { recordVideo } : {});
		let page2: Page | undefined;

		try {
			backend = await startBackend(port, dataDir);

			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			// Simulate network loss by stopping the real backend server.
			await backend.stop();
			backend = undefined;
			await expect(page.getByText('Offline')).toBeVisible();

			const input = page.getByPlaceholder('Add item...');
			const addButton = page.getByRole('button', { name: 'Add' });
			await expect(input).toBeEnabled();
			await expect(addButton).toBeEnabled();

			await input.fill('Milk');
			await addButton.click();
			await input.fill('Bread');
			await addButton.click();

			const milkCheckbox = page.getByRole('checkbox', { name: 'Milk' });
			const breadCheckbox = page.getByRole('checkbox', { name: 'Bread' });
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕']);
			await expect(milkCheckbox).toBeEnabled();
			await expect(breadCheckbox).toBeEnabled();

			await breadCheckbox.click();
			await expect(breadCheckbox).toBeChecked();
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Bread ✕']);

			await expect
				.poll(async () =>
					page.evaluate((id) => {
						const raw = localStorage.getItem(`goshop:basket:${id}`);
						return raw ? JSON.parse(raw).pendingOps.map((op: { type: string }) => op.type) : null;
					}, basketId)
				)
				.toEqual(['addItem', 'addItem', 'setItemCompletion']);

			// Restart the real backend on the same port and data directory.
			backend = await startBackend(port, dataDir);
			await expect(page.getByText('Online')).toBeVisible();

			await expect
				.poll(async () =>
					page.evaluate((id) => {
						const raw = localStorage.getItem(`goshop:basket:${id}`);
						return raw ? JSON.parse(raw).pendingOps : null;
					}, basketId)
				)
				.toEqual([]);

			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Bread ✕']);
			await expect(milkCheckbox).not.toBeChecked();
			await expect(breadCheckbox).toBeChecked();
			await expect(milkCheckbox).toBeEnabled();
			await expect(breadCheckbox).toBeEnabled();

			// Open a second client and verify it loads the synced state from the real backend.
			page2 = await context2.newPage();
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();

			await expect(page2.getByRole('listitem')).toHaveText(['Milk ✕', 'Bread ✕']);
			await expect(page2.getByRole('checkbox', { name: 'Milk' })).not.toBeChecked();
			await expect(page2.getByRole('checkbox', { name: 'Bread' })).toBeChecked();
		} finally {
			const client2Video = page2?.video();
			await context2.close();
			if (client2Video) {
				await testInfo.attach('client2-video', {
					path: await client2Video.path(),
					contentType: 'video/webm'
				});
			}
			await backend?.stop();
			rmSync(dataDir, { recursive: true, force: true });
		}
	});
});
