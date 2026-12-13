import { expect, test, type Page, type WebSocketRoute } from '@playwright/test';
import { startBackend } from './backend';
import {
	addItem,
	deleteButtonFor,
	getPendingOps,
	openClientContext,
	triggerReconnect,
	waitForSyncIdle
} from './client';

interface WsGate {
	setBlocked: (blocked: boolean) => Promise<void>;
	dropNextSyncResult: () => void;
	droppedSyncResultCount: () => number;
}

async function installWsGate(page: Page): Promise<WsGate> {
	let blocked = false;
	let dropRemainingSyncResults = 0;
	let droppedSyncResults = 0;
	const activePairs = new Set<{ ws: WebSocketRoute; server: WebSocketRoute }>();

	await page.routeWebSocket(/\/ws/, (ws) => {
		if (blocked) {
			void ws.close().catch(() => {});
			return;
		}

		const server = ws.connectToServer();
		const pair = { ws, server };
		activePairs.add(pair);

		server.onMessage((message) => {
			if (dropRemainingSyncResults > 0 && typeof message === 'string') {
				try {
					const parsed = JSON.parse(message) as { type?: string };
					if (parsed.type === 'sync_result') {
						dropRemainingSyncResults -= 1;
						droppedSyncResults += 1;
						activePairs.delete(pair);
						void ws.close().catch(() => {});
						void server.close().catch(() => {});
						return;
					}
				} catch {
					// Ignore non-JSON payloads and forward as-is.
				}
			}
			ws.send(message);
		});

		ws.onClose(() => {
			activePairs.delete(pair);
			void server.close().catch(() => {});
		});

		server.onClose(() => {
			activePairs.delete(pair);
			void ws.close().catch(() => {});
		});
	});

	return {
		setBlocked: async (nextBlocked: boolean) => {
			blocked = nextBlocked;
			if (!nextBlocked) return;

			const pairs = Array.from(activePairs);
			activePairs.clear();
			await Promise.all(
				pairs.flatMap(({ ws, server }) => [
					ws.close().catch(() => {}),
					server.close().catch(() => {})
				])
			);
		},
		dropNextSyncResult: () => {
			dropRemainingSyncResults += 1;
		},
		droppedSyncResultCount: () => droppedSyncResults
	};
}

test.describe('Real backend offline sync E2E', () => {
	test('adds and completes items offline, then syncs to real backend and a second client on reconnect', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			await addItem(page, 'Eggs');
			await expect(page.getByRole('listitem')).toHaveText(['Eggs ✕']);
			await waitForSyncIdle(page, basketId);

			await backend.stop();
			await expect(page.getByText('Offline')).toBeVisible();

			await addItem(page, 'Milk');
			await addItem(page, 'Bread');
			await page.getByRole('checkbox', { name: 'Eggs', exact: true }).check();

			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
			await expect(page.getByRole('checkbox', { name: 'Eggs', exact: true })).toBeChecked();

			const pendingTypes = (await getPendingOps(page, basketId)).map((op) => op.type);
			expect(pendingTypes).toEqual(['addItem', 'addItem', 'setItemCompletion']);

			await backend.restart();
			await triggerReconnect(page);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForSyncIdle(page, basketId);

			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
			await expect(page.getByRole('checkbox', { name: 'Eggs', exact: true })).toBeChecked();

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
			await expect(page2.getByRole('checkbox', { name: 'Eggs', exact: true })).toBeChecked();

			await page.reload();
			await expect(page.getByText('Online')).toBeVisible();
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
			await expect(page.getByRole('checkbox', { name: 'Eggs', exact: true })).toBeChecked();
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('preserves pending offline queue across tab close and reopen before sync', async ({
		page,
		context,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			const gate1 = await installWsGate(page);
			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			await gate1.setBlocked(true);
			await expect(page.getByText('Offline')).toBeVisible();

			await addItem(page, 'Coffee');
			await addItem(page, 'Tea');
			await expect(page.getByRole('listitem')).toHaveText(['Tea ✕', 'Coffee ✕']);
			expect((await getPendingOps(page, basketId)).map((op) => op.type)).toEqual([
				'addItem',
				'addItem'
			]);

			await page.close();

			const reopened = await context.newPage();
			const gate2 = await installWsGate(reopened);
			await gate2.setBlocked(true);
			await reopened.goto(basketUrl);

			await expect(reopened.getByText('Offline')).toBeVisible();
			await expect(reopened.getByRole('listitem')).toHaveText(['Tea ✕', 'Coffee ✕']);
			expect((await getPendingOps(reopened, basketId)).map((op) => op.type)).toEqual([
				'addItem',
				'addItem'
			]);

			await gate2.setBlocked(false);
			await triggerReconnect(reopened);
			await expect(reopened.getByText('Online')).toBeVisible();
			await waitForSyncIdle(reopened, basketId);

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();
			await expect(page2.getByRole('listitem')).toHaveText(['Tea ✕', 'Coffee ✕']);
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('converges concurrent offline edits against another client online deletes and adds', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			const gate = await installWsGate(page);
			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			await addItem(page, 'Milk');
			await addItem(page, 'Eggs');
			await waitForSyncIdle(page, basketId);

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();
			await expect(page2.getByRole('listitem')).toHaveText(['Eggs ✕', 'Milk ✕']);

			await gate.setBlocked(true);
			await expect(page.getByText('Offline')).toBeVisible();

			await deleteButtonFor(page2, 'Eggs').click();
			await addItem(page2, 'Butter');
			await expect(page2.getByRole('listitem')).toHaveText(['Butter ✕', 'Milk ✕']);

			await addItem(page, 'Bread');
			await page.getByRole('checkbox', { name: 'Eggs', exact: true }).check();
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕', 'Eggs ✕']);
			expect((await getPendingOps(page, basketId)).map((op) => op.type)).toEqual([
				'addItem',
				'setItemCompletion'
			]);

			await gate.setBlocked(false);
			await triggerReconnect(page);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForSyncIdle(page, basketId);

			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Butter ✕', 'Milk ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕', 'Butter ✕', 'Milk ✕']);
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('syncs delete, undo, and re-delete performed offline in one batch', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			const gate = await installWsGate(page);
			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			await addItem(page, 'Milk');
			await addItem(page, 'Bread');
			await waitForSyncIdle(page, basketId);

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕']);

			await gate.setBlocked(true);
			await expect(page.getByText('Offline')).toBeVisible();

			await deleteButtonFor(page, 'Milk').click();
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕']);

			const undoButton = page.getByRole('button', { name: 'Undo' });
			await expect(undoButton).toBeVisible();
			await undoButton.click();
			await expect(page.getByRole('listitem')).toHaveText(['Milk ✕', 'Bread ✕']);

			await deleteButtonFor(page, 'Milk').click();
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕']);
			expect((await getPendingOps(page, basketId)).map((op) => op.type)).toEqual([
				'deleteItem',
				'restoreItem',
				'deleteItem'
			]);

			await gate.setBlocked(false);
			await triggerReconnect(page);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForSyncIdle(page, basketId);

			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕']);
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('handles case-insensitive re-add and completion of a deleted item offline without duplication', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			const gate = await installWsGate(page);
			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			await addItem(page, 'Milk');
			await addItem(page, 'Bread');
			await waitForSyncIdle(page, basketId);

			await deleteButtonFor(page, 'Milk').click();
			await waitForSyncIdle(page, basketId);
			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕']);

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕']);

			await gate.setBlocked(true);
			await expect(page.getByText('Offline')).toBeVisible();

			await addItem(page, 'milk');
			await page.getByRole('checkbox', { name: 'milk', exact: true }).check();
			expect((await getPendingOps(page, basketId)).map((op) => op.type)).toEqual([
				'addItem',
				'setItemCompletion'
			]);

			await gate.setBlocked(false);
			await triggerReconnect(page);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForSyncIdle(page, basketId);

			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'milk ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕', 'milk ✕']);
			await expect(page.getByRole('checkbox', { name: 'milk', exact: true })).toBeChecked();
			await expect(page2.getByRole('checkbox', { name: 'milk', exact: true })).toBeChecked();

			// Verify client 1 adopted the canonical server item ID by toggling again online.
			await page.getByRole('checkbox', { name: 'milk', exact: true }).uncheck();
			await expect(page.getByRole('listitem')).toHaveText(['milk ✕', 'Bread ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['milk ✕', 'Bread ✕']);
			await expect(page2.getByRole('checkbox', { name: 'milk', exact: true })).not.toBeChecked();
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});

	test('recovers idempotently when the first sync_result acknowledgment is lost on the wire', async ({
		page,
		browser
	}, testInfo) => {
		const backend = await startBackend();
		let client2: Awaited<ReturnType<typeof openClientContext>> | undefined;

		try {
			const basketId = crypto.randomUUID();
			const basketUrl = `${backend.baseUrl}/basket/${basketId}`;

			const gate = await installWsGate(page);
			await page.goto(basketUrl);
			await expect(page.getByText('Online')).toBeVisible();

			client2 = await openClientContext(browser, testInfo, 'client2-video');
			const page2 = client2.page;
			await page2.goto(basketUrl);
			await expect(page2.getByText('Online')).toBeVisible();

			await gate.setBlocked(true);
			await expect(page.getByText('Offline')).toBeVisible();

			await addItem(page, 'Milk');
			await addItem(page, 'Bread');
			await page.getByRole('checkbox', { name: 'Milk', exact: true }).check();

			gate.dropNextSyncResult();
			await gate.setBlocked(false);
			await triggerReconnect(page);

			await expect.poll(() => gate.droppedSyncResultCount()).toBe(1);
			await triggerReconnect(page);
			await expect(page.getByText('Online')).toBeVisible();
			await waitForSyncIdle(page, basketId);

			await expect(page.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕']);
			await expect(page2.getByRole('listitem')).toHaveText(['Bread ✕', 'Milk ✕']);
			await expect(page.getByRole('checkbox', { name: 'Milk', exact: true })).toBeChecked();
			await expect(page2.getByRole('checkbox', { name: 'Milk', exact: true })).toBeChecked();
		} finally {
			await client2?.close();
			await backend.cleanup();
		}
	});
});
