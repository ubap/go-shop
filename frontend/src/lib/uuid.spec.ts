import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateUUID } from './uuid';

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('generateUUID', () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	it('uses crypto.randomUUID when available and returns distinct canonical UUIDv4 values', () => {
		const id1 = generateUUID();
		const id2 = generateUUID();

		expect(id1).toMatch(UUID_V4_REGEX);
		expect(id2).toMatch(UUID_V4_REGEX);
		expect(id1).not.toBe(id2);
	});

	it('falls back to crypto.getRandomValues when crypto.randomUUID is unavailable', () => {
		const realCrypto = globalThis.crypto;
		const getRandomValues = vi.fn((buf: Uint8Array<ArrayBuffer>) =>
			realCrypto.getRandomValues(buf)
		);
		vi.stubGlobal('crypto', { getRandomValues });

		const id = generateUUID();

		expect(getRandomValues).toHaveBeenCalledTimes(1);
		expect(id).toMatch(UUID_V4_REGEX);
	});

	it('sets RFC 4122 version 4 and variant bits in fallback mode', () => {
		vi.stubGlobal('crypto', {
			getRandomValues(buf: Uint8Array) {
				buf.fill(0x00);
				return buf;
			}
		});
		expect(generateUUID()).toBe('00000000-0000-4000-8000-000000000000');

		vi.stubGlobal('crypto', {
			getRandomValues(buf: Uint8Array) {
				buf.fill(0xff);
				return buf;
			}
		});
		expect(generateUUID()).toBe('ffffffff-ffff-4fff-bfff-ffffffffffff');
	});

	it('throws when crypto is unavailable or lacks randomUUID and getRandomValues', () => {
		vi.stubGlobal('crypto', undefined);
		expect(() => generateUUID()).toThrow('Crypto API is unavailable for UUID generation');

		vi.stubGlobal('crypto', {});
		expect(() => generateUUID()).toThrow('Crypto API is unavailable for UUID generation');
	});
});
