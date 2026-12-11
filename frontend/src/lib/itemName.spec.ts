import { describe, expect, it } from 'vitest';
import { MAX_ITEM_NAME_LENGTH, normalizeItemName } from './itemName';

describe('normalizeItemName', () => {
	it('trims surrounding whitespace', () => {
		expect(normalizeItemName('  Milk  ')).toBe('Milk');
	});

	it('returns empty string for whitespace-only input', () => {
		expect(normalizeItemName('   \t\n  ')).toBe('');
	});

	it('truncates to 55 Unicode code points without splitting surrogate pairs', () => {
		const asciiTooLong = 'a'.repeat(70);
		expect(normalizeItemName(asciiTooLong)).toBe('a'.repeat(MAX_ITEM_NAME_LENGTH));

		const emojis = '🍎'.repeat(60);
		const normalized = normalizeItemName(`  ${emojis}  `);
		expect(Array.from(normalized)).toHaveLength(MAX_ITEM_NAME_LENGTH);
		expect(normalized).toBe('🍎'.repeat(MAX_ITEM_NAME_LENGTH));
	});
});
