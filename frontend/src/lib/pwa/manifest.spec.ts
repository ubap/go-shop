import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const STATIC_DIR = path.resolve(process.cwd(), 'static');
const MANIFEST_PATH = path.join(STATIC_DIR, 'manifest.webmanifest');
const APP_HTML_PATH = path.resolve(process.cwd(), 'src/app.html');

interface ManifestIcon {
	src: string;
	sizes: string;
	type: string;
	purpose?: string;
}

interface WebAppManifest {
	name: string;
	short_name: string;
	description: string;
	start_url: string;
	scope: string;
	display: string;
	background_color: string;
	theme_color: string;
	icons: ManifestIcon[];
}

describe('Web App Manifest and PWA meta tags', () => {
	it('defines a valid manifest.webmanifest with required PWA fields and icons', () => {
		expect(existsSync(MANIFEST_PATH)).toBe(true);
		const manifest = JSON.parse(readFileSync(MANIFEST_PATH, 'utf-8')) as WebAppManifest;

		expect(manifest.name).toBe('Shopping List');
		expect(manifest.short_name).toBe('ShopList');
		expect(manifest.description.trim().length).toBeGreaterThan(0);
		expect(manifest.start_url).toBe('/?source=pwa');
		expect(manifest.scope).toBe('/');
		expect(manifest.display).toBe('standalone');
		expect(manifest.background_color).toBe('#ffffff');
		expect(manifest.theme_color).toBe('#007bff');

		expect(manifest.icons).toEqual(
			expect.arrayContaining([
				{
					src: '/icons/icon-192.png',
					sizes: '192x192',
					type: 'image/png',
					purpose: 'any'
				},
				{
					src: '/icons/icon-512.png',
					sizes: '512x512',
					type: 'image/png',
					purpose: 'any'
				},
				{
					src: '/icons/icon-maskable-512.png',
					sizes: '512x512',
					type: 'image/png',
					purpose: 'maskable'
				}
			])
		);

		for (const icon of manifest.icons) {
			const iconPath = path.join(STATIC_DIR, icon.src.replace(/^\//, ''));
			expect(existsSync(iconPath), icon.src).toBe(true);
		}
	});

	it('includes required PWA meta tags and manifest link in app.html', () => {
		const html = readFileSync(APP_HTML_PATH, 'utf-8');

		expect(html).toContain('<title>Shopping List</title>');
		expect(html).toMatch(/<meta\s+name="description"\s+content="[^"]+"\s*\/?>/);
		expect(html).toContain('<meta name="theme-color" content="#007bff" />');
		expect(html).toContain('<link rel="manifest" href="/manifest.webmanifest" />');
		expect(html).toContain('<link rel="icon" type="image/svg+xml" href="/icons/icon.svg" />');
		expect(html).toContain('<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png" />');
		expect(html).toContain('<meta name="mobile-web-app-capable" content="yes" />');
		expect(html).toContain('<meta name="apple-mobile-web-app-capable" content="yes" />');
		expect(html).toContain(
			'<meta name="apple-mobile-web-app-status-bar-style" content="default" />'
		);
		expect(html).toContain('<meta name="apple-mobile-web-app-title" content="Shopping List" />');
		expect(html).toContain('%sveltekit.head%');
		expect(html).toContain('window.__INITIAL_DATA__ = null /* INJECT_INITIAL_DATA */;');
	});
});
