import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveBasket } from './basketStorage';
import {
	MAX_RECENT_BASKETS,
	PWA_SESSION_KEY,
	RECENT_BASKETS_KEY,
	extractBasketIdFromInput,
	getAutoOpenBasketId,
	getLastBasketId,
	getRecentBasketSummary,
	isPwaSessionActive,
	isStandaloneDisplayMode,
	isValidBasketId,
	loadRecentBaskets,
	markPwaSessionActive,
	recordRecentBasket,
	removeRecentBasket
} from './recentBaskets';

const BASKET_1 = '7d74de4b-dd45-4aa8-b6ba-11484bc92a93';
const BASKET_2 = 'afde3d43-b023-42dd-80bb-9bf36d09d83c';
const UUID_V1 = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';

function makeUuidV4(index: number): string {
	return `00000000-0000-4000-8000-${index.toString(16).padStart(12, '0')}`;
}

function createMemoryStorage(): Storage {
	const store = new Map<string, string>();
	return {
		get length() {
			return store.size;
		},
		clear() {
			store.clear();
		},
		getItem(key: string) {
			return store.get(key) ?? null;
		},
		key(index: number) {
			return Array.from(store.keys())[index] ?? null;
		},
		removeItem(key: string) {
			store.delete(key);
		},
		setItem(key: string, value: string) {
			store.set(key, value);
		}
	};
}

describe('recentBaskets', () => {
	beforeEach(() => {
		vi.stubGlobal('localStorage', createMemoryStorage());
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		vi.restoreAllMocks();
	});

	it('validates UUIDv4 basket IDs case-insensitively', () => {
		expect(isValidBasketId(BASKET_1)).toBe(true);
		expect(isValidBasketId(BASKET_1.toUpperCase())).toBe(true);
		expect(isValidBasketId(UUID_V1)).toBe(false);
		expect(isValidBasketId('')).toBe(false);
		expect(isValidBasketId('not-a-uuid')).toBe(false);
	});

	it('loads empty list when missing, corrupted, or when localStorage throws', () => {
		expect(loadRecentBaskets()).toEqual([]);

		localStorage.setItem(RECENT_BASKETS_KEY, '{broken-json');
		expect(loadRecentBaskets()).toEqual([]);

		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		vi.stubGlobal('localStorage', {
			getItem() {
				throw new Error('SecurityError');
			},
			setItem() {
				throw new Error('QuotaExceededError');
			}
		});

		expect(loadRecentBaskets()).toEqual([]);
		expect(() => recordRecentBasket(BASKET_1, 1000)).not.toThrow();
		expect(warnSpy).toHaveBeenCalledTimes(1);
	});

	it('drops malformed entries, deduplicates by lowercase ID keeping newest, and sorts newest-first', () => {
		localStorage.setItem(
			RECENT_BASKETS_KEY,
			JSON.stringify([
				{ id: BASKET_1.toUpperCase(), lastVisitedAt: 100 },
				{ id: BASKET_1, lastVisitedAt: 300 },
				{ id: BASKET_2, lastVisitedAt: 200 },
				{ id: UUID_V1, lastVisitedAt: 999 },
				{ id: 'invalid', lastVisitedAt: 500 },
				{ id: makeUuidV4(1), lastVisitedAt: 'not-a-number' },
				null
			])
		);

		expect(loadRecentBaskets()).toEqual([
			{ id: BASKET_1, lastVisitedAt: 300 },
			{ id: BASKET_2, lastVisitedAt: 200 }
		]);
	});

	it('records visited baskets newest-first, ignores invalid IDs, moves revisited to top, and caps length', () => {
		recordRecentBasket('invalid-id', 100);
		recordRecentBasket(UUID_V1, 200);
		expect(loadRecentBaskets()).toEqual([]);

		recordRecentBasket(BASKET_1, 100);
		recordRecentBasket(BASKET_2, 200);
		expect(loadRecentBaskets()).toEqual([
			{ id: BASKET_2, lastVisitedAt: 200 },
			{ id: BASKET_1, lastVisitedAt: 100 }
		]);

		recordRecentBasket(BASKET_1.toUpperCase(), 300);
		expect(loadRecentBaskets()).toEqual([
			{ id: BASKET_1, lastVisitedAt: 300 },
			{ id: BASKET_2, lastVisitedAt: 200 }
		]);

		for (let i = 1; i <= MAX_RECENT_BASKETS + 5; i++) {
			recordRecentBasket(makeUuidV4(i), 1000 + i);
		}
		const stored = loadRecentBaskets();
		expect(stored).toHaveLength(MAX_RECENT_BASKETS);
		expect(stored[0].id).toBe(makeUuidV4(MAX_RECENT_BASKETS + 5));
	});

	it('removes a basket by ID and ignores unknown IDs', () => {
		recordRecentBasket(BASKET_1, 100);
		recordRecentBasket(BASKET_2, 200);

		removeRecentBasket(makeUuidV4(99));
		expect(loadRecentBaskets()).toHaveLength(2);

		removeRecentBasket(BASKET_2.toUpperCase());
		expect(loadRecentBaskets()).toEqual([{ id: BASKET_1, lastVisitedAt: 100 }]);
	});

	it('returns the most recent basket ID or null when empty', () => {
		expect(getLastBasketId()).toBeNull();
		recordRecentBasket(BASKET_1, 100);
		recordRecentBasket(BASKET_2, 200);
		expect(getLastBasketId()).toBe(BASKET_2);
	});

	it('computes basket summary including pending offline ops and caps preview at 3 names', () => {
		saveBasket(BASKET_1, {
			cachedItems: [
				{ id: makeUuidV4(1), name: 'Milk', completed: false },
				{ id: makeUuidV4(2), name: 'Bread', completed: false }
			],
			pendingOps: [
				{ opId: 'op-1', type: 'addItem', id: makeUuidV4(3), itemName: 'Eggs' },
				{ opId: 'op-2', type: 'addItem', id: makeUuidV4(4), itemName: 'Coffee' }
			]
		});

		expect(getRecentBasketSummary(BASKET_1)).toEqual({
			itemCount: 4,
			preview: ['Coffee', 'Eggs', 'Milk']
		});
		expect(getRecentBasketSummary(BASKET_2)).toEqual({
			itemCount: 0,
			preview: []
		});
	});

	it('extracts canonical lowercase UUIDv4 from bare IDs and basket URLs', () => {
		expect(extractBasketIdFromInput(`  ${BASKET_1.toUpperCase()}  `)).toBe(BASKET_1);
		expect(extractBasketIdFromInput(`/basket/${BASKET_1}`)).toBe(BASKET_1);
		expect(extractBasketIdFromInput(`/basket/${BASKET_1}/`)).toBe(BASKET_1);
		expect(
			extractBasketIdFromInput(`https://shop.example.com/basket/${BASKET_1.toUpperCase()}?a=1#top`)
		).toBe(BASKET_1);

		expect(extractBasketIdFromInput('https://shop.example.com/other/path')).toBeNull();
		expect(extractBasketIdFromInput(`/basket/${UUID_V1}`)).toBeNull();
		expect(extractBasketIdFromInput('not a basket link')).toBeNull();
		expect(extractBasketIdFromInput('')).toBeNull();
	});

	it('returns auto-open basket ID only for source=pwa with a valid lastBasketId', () => {
		expect(getAutoOpenBasketId('?source=pwa', BASKET_1)).toBe(BASKET_1);
		expect(getAutoOpenBasketId('?foo=bar&source=pwa', BASKET_1.toUpperCase())).toBe(BASKET_1);

		expect(getAutoOpenBasketId('', BASKET_1)).toBeNull();
		expect(getAutoOpenBasketId('?source=web', BASKET_1)).toBeNull();
		expect(getAutoOpenBasketId('?source=pwa', null)).toBeNull();
		expect(getAutoOpenBasketId('?source=pwa', UUID_V1)).toBeNull();
	});

	it('detects standalone display mode via matchMedia or navigator.standalone', () => {
		const standaloneWindow = {
			matchMedia: (query: string) => ({ matches: query === '(display-mode: standalone)' })
		};
		const browserWindow = {
			matchMedia: () => ({ matches: false })
		};

		expect(isStandaloneDisplayMode(standaloneWindow, { standalone: false })).toBe(true);
		expect(isStandaloneDisplayMode(browserWindow, { standalone: true })).toBe(true);
		expect(isStandaloneDisplayMode(browserWindow, { standalone: false })).toBe(false);
		expect(isStandaloneDisplayMode(undefined, undefined)).toBe(false);
	});

	it('tracks PWA session flag safely in sessionStorage', () => {
		const storage = createMemoryStorage();
		expect(isPwaSessionActive(storage)).toBe(false);

		markPwaSessionActive(storage);
		expect(storage.getItem(PWA_SESSION_KEY)).toBe('1');
		expect(isPwaSessionActive(storage)).toBe(true);

		const throwingStorage = {
			getItem() {
				throw new Error('SecurityError');
			},
			setItem() {
				throw new Error('SecurityError');
			}
		};
		expect(isPwaSessionActive(throwingStorage)).toBe(false);
		expect(() => markPwaSessionActive(throwingStorage)).not.toThrow();
	});

	it('auto-opens last basket on fresh standalone launch without source=pwa, but not within an active session', () => {
		expect(getAutoOpenBasketId('', BASKET_1, { standalone: true, sessionActive: false })).toBe(
			BASKET_1
		);
		expect(
			getAutoOpenBasketId('', BASKET_1.toUpperCase(), { standalone: true, sessionActive: false })
		).toBe(BASKET_1);
		expect(getAutoOpenBasketId('', BASKET_1, { standalone: true, sessionActive: true })).toBeNull();
		expect(
			getAutoOpenBasketId('', BASKET_1, { standalone: false, sessionActive: false })
		).toBeNull();
		expect(getAutoOpenBasketId('', null, { standalone: true, sessionActive: false })).toBeNull();
	});
});
