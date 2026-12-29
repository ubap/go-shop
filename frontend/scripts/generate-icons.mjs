import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const scriptDir = path.dirname(fileURLToPath(import.meta.url));
const iconsDir = path.resolve(scriptDir, '../static/icons');

const outputs = [
	{ svg: 'icon.svg', png: 'icon-192.png', size: 192, omitBackground: true },
	{ svg: 'icon.svg', png: 'icon-512.png', size: 512, omitBackground: true },
	{ svg: 'icon-maskable.svg', png: 'icon-maskable-512.png', size: 512, omitBackground: false },
	{ svg: 'icon-maskable.svg', png: 'apple-touch-icon.png', size: 180, omitBackground: false }
];

const browser = await chromium.launch({ headless: true });
try {
	const page = await browser.newPage({ deviceScaleFactor: 1 });
	for (const { svg, png, size, omitBackground } of outputs) {
		const svgMarkup = readFileSync(path.join(iconsDir, svg), 'utf-8');
		const background = omitBackground ? 'transparent' : '#007bff';
		await page.setViewportSize({ width: size, height: size });
		await page.setContent(
			`<!doctype html><html><body style="margin:0;padding:0;width:${size}px;height:${size}px;overflow:hidden;background:${background};display:flex;align-items:center;justify-content:center;">${svgMarkup.replace(/<svg\b/, `<svg style="width:${size}px;height:${size}px;display:block;"`)}</body></html>`
		);
		await page.screenshot({
			path: path.join(iconsDir, png),
			omitBackground,
			clip: { x: 0, y: 0, width: size, height: size }
		});
		console.log(`Generated ${png} (${size}x${size})`);
	}
} finally {
	await browser.close();
}
