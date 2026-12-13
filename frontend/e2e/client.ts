import {
	expect,
	type Browser,
	type BrowserContext,
	type Locator,
	type Page,
	type TestInfo
} from '@playwright/test';

export interface ClientContextHandle {
	context: BrowserContext;
	page: Page;
	close: () => Promise<void>;
}

export async function openClientContext(
	browser: Browser,
	testInfo: TestInfo,
	attachmentName: string
): Promise<ClientContextHandle> {
	const recordVideo =
		testInfo.project.use.video && testInfo.project.use.video !== 'off'
			? { dir: testInfo.outputDir }
			: undefined;
	const context = await browser.newContext(recordVideo ? { recordVideo } : {});
	let page: Page | undefined;

	try {
		page = await context.newPage();
	} catch (err) {
		await context.close();
		throw err;
	}

	const close = async () => {
		const video = page?.video();
		await context.close();
		if (video) {
			const videoPath = await video.path();
			await testInfo.attach(attachmentName, {
				path: videoPath,
				contentType: 'video/webm'
			});
		}
	};

	return { context, page, close };
}

export async function addItem(page: Page, name: string): Promise<void> {
	await page.getByPlaceholder('Add item...').fill(name);
	await page.getByRole('button', { name: 'Add' }).click();
}

export function deleteButtonFor(page: Page, name: string): Locator {
	return page
		.getByRole('listitem')
		.filter({ has: page.getByRole('checkbox', { name, exact: true }) })
		.getByRole('button', { name: '✕' });
}

export async function getPendingOps(
	page: Page,
	basketId: string
): Promise<Array<{ opId: string; type: string }>> {
	return page.evaluate((id) => {
		const raw = localStorage.getItem(`goshop:basket:${id}`);
		if (!raw) return [];
		const parsed = JSON.parse(raw) as { pendingOps?: Array<{ opId: string; type: string }> };
		return parsed.pendingOps ?? [];
	}, basketId);
}

export async function waitForSyncIdle(page: Page, basketId: string): Promise<void> {
	await expect.poll(() => getPendingOps(page, basketId)).toEqual([]);
}

export async function triggerReconnect(page: Page): Promise<void> {
	await page.evaluate(() => {
		document.dispatchEvent(new Event('visibilitychange'));
	});
}
