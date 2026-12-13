import { expect, test } from '@playwright/test';
import { startBackend } from './backend';
import { addItem, deleteButtonFor, openClientContext, waitForSyncIdle } from './client';

test.describe('Real backend happy path E2E', () => {
	test('creates basket, syncs add/check/uncheck/delete/undo between clients, persists on reload, and isolates baskets', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			await page.goto(backend.baseUrl);
			await page.getByRole('button', { name: 'Create New Basket' }).click();

			await expect(page).toHaveURL(
				/\/basket\/[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/
			);
			const basketId = page.url().split('/').pop() ?? '';
			await expect(page.getByText('Online')).toBeVisible();

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(`${backend.baseUrl}/basket/${basketId}`);
			await expect(page2.getByText('Online')).toBeVisible();

			await addItem(page, 'Milk');
			await addItem(page, 'Bread');
			await addItem(page, 'Eggs');

			await waitForSyncIdle(page, basketId);
			await expect(page.getByRole('listitem')).toHaveText(['Eggs ✕', 'Bread ✕', 'Milk ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Eggs ✕', 'Bread ✕', 'Milk ✕']);

			await page.getByRole('checkbox', { name: 'Milk', exact: true }).check();
			await expect(page.getByRole('listitem')).toHaveText(['Eggs ✕', 'Bread ✕', 'Milk ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Eggs ✕', 'Bread ✕', 'Milk ✕']);
			await expect(page2.getByRole('checkbox', { name: 'Milk', exact: true })).toBeChecked();

			await page2.getByRole('checkbox', { name: 'Milk', exact: true }).uncheck();
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕', 'Bread ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕', 'Bread ✕']);
			await expect(page.getByRole('checkbox', { name: 'Milk', exact: true })).not.toBeChecked();

			await deleteButtonFor(page, 'Bread').click();
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Milk ✕', 'Eggs ✕']);

			const undoButton = page.getByRole('button', { name: 'Undo' });
			await expect(undoButton).toBeVisible();
			await undoButton.click();

			await waitForSyncIdle(page, basketId);
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);

			await page.reload();
			await expect(page.getByText('Online')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);

			const secondBasketId = crypto.randomUUID();
			await page.goto(`${backend.baseUrl}/basket/${secondBasketId}`);
			await expect(page.getByText('Online')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveCount(0);

			await addItem(page, 'Apples');
			await waitForSyncIdle(page, secondBasketId);
			await expect(page.getByRole('listitem')).toHaveText(['Apples ✕']);

			await page.goto(`${backend.baseUrl}/basket/${basketId}`);
			await expect(page.getByText('Online')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});
});
