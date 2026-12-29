import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ICONS_DIR = path.resolve(process.cwd(), 'static/icons');
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readPngDimensions(filePath: string): { width: number; height: number } {
	const buf = readFileSync(filePath);
	expect(buf.subarray(0, 8).equals(PNG_SIGNATURE)).toBe(true);
	expect(buf.subarray(12, 16).toString('ascii')).toBe('IHDR');
	return {
		width: buf.readUInt32BE(16),
		height: buf.readUInt32BE(20)
	};
}

describe('PWA icon assets', () => {
	it.each(['icon.svg', 'icon-maskable.svg'])('%s exists and contains an <svg element', (file) => {
		const filePath = path.join(ICONS_DIR, file);
		expect(existsSync(filePath)).toBe(true);
		const contents = readFileSync(filePath, 'utf-8');
		expect(contents).toContain('<svg');
	});

	it.each<[string, number, number]>([
		['icon-192.png', 192, 192],
		['icon-512.png', 512, 512],
		['icon-maskable-512.png', 512, 512],
		['apple-touch-icon.png', 180, 180]
	])('%s exists as a valid PNG with dimensions %dx%d', (file, expectedWidth, expectedHeight) => {
		const filePath = path.join(ICONS_DIR, file);
		expect(existsSync(filePath)).toBe(true);
		expect(readPngDimensions(filePath)).toEqual({
			width: expectedWidth,
			height: expectedHeight
		});
	});
});
