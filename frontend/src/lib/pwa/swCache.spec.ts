import { describe, expect, it, vi } from 'vitest';
import {
	buildCacheName,
	buildPrecacheList,
	cleanupOldCaches,
	handleFetch,
	isBypassedRequest,
	isSkipWaitingMessage,
	precacheAssets,
	type CacheLike,
	type CacheStorageLike
} from './swCache';

const ORIGIN = 'https://shop.example.com';

function createMemoryCacheStorage(initial: Record<string, Record<string, Response>> = {}) {
	const stores = new Map<string, Map<string, Response>>();
	const addAllCalls = new Map<string, string[][]>();
	const deletedKeys: string[] = [];

	for (const [name, entries] of Object.entries(initial)) {
		const map = new Map<string, Response>();
		for (const [key, res] of Object.entries(entries)) {
			map.set(key, res);
		}
		stores.set(name, map);
	}

	const getOrCreate = (name: string): Map<string, Response> => {
		let map = stores.get(name);
		if (!map) {
			map = new Map<string, Response>();
			stores.set(name, map);
		}
		return map;
	};

	const normalizeKey = (request: Request | string): string => {
		const raw = typeof request === 'string' ? request : request.url;
		try {
			const url = new URL(raw, ORIGIN);
			return url.pathname + url.search;
		} catch {
			return raw;
		}
	};

	const caches: CacheStorageLike = {
		async open(name: string): Promise<CacheLike> {
			const map = getOrCreate(name);
			return {
				async addAll(requests: string[]) {
					const history = addAllCalls.get(name) ?? [];
					history.push([...requests]);
					addAllCalls.set(name, history);
					for (const req of requests) {
						map.set(normalizeKey(req), new Response(`cached:${req}`, { status: 200 }));
					}
				},
				async match(request: Request | string) {
					const found = map.get(normalizeKey(request));
					return found ? found.clone() : undefined;
				},
				async put(request: Request | string, response: Response) {
					map.set(normalizeKey(request), response.clone());
				}
			};
		},
		async keys() {
			return Array.from(stores.keys());
		},
		async delete(name: string) {
			deletedKeys.push(name);
			return stores.delete(name);
		}
	};

	return { caches, stores, addAllCalls, deletedKeys };
}

function makeRequest(url: string, init: { method?: string; mode?: RequestMode } = {}): Request {
	const req = new Request(url, { method: init.method ?? 'GET' });
	if (init.mode) {
		Object.defineProperty(req, 'mode', { value: init.mode });
	}
	return req;
}

describe('swCache', () => {
	it('builds versioned cache name with goshop-cache- prefix', () => {
		expect(buildCacheName('v123')).toBe('goshop-cache-v123');
	});

	it('normalizes, deduplicates, includes app shell, and excludes SW and version.json in precache list', () => {
		const list = buildPrecacheList([
			'/_app/immutable/entry/app.js',
			'_app/immutable/entry/app.js',
			'/icons/icon-192.png',
			'/service-worker.js',
			'service-worker.js',
			'/_app/version.json',
			'_app/version.json',
			'/'
		]);

		expect(list).toEqual(['/', '/_app/immutable/entry/app.js', '/icons/icon-192.png']);
	});

	it('precaches assets into the versioned cache via addAll', async () => {
		const { caches, addAllCalls } = createMemoryCacheStorage();
		const urls = ['/', '/_app/immutable/entry/app.js'];

		await precacheAssets(caches, 'goshop-cache-v1', urls);

		expect(addAllCalls.get('goshop-cache-v1')).toEqual([urls]);
	});

	it('deletes only outdated goshop-cache-* caches and keeps current and unrelated caches', async () => {
		const { caches, stores, deletedKeys } = createMemoryCacheStorage({
			'goshop-cache-old': {},
			'goshop-cache-current': {},
			'third-party-cache': {}
		});

		await cleanupOldCaches(caches, 'goshop-cache-current');

		expect(deletedKeys).toEqual(['goshop-cache-old']);
		expect(Array.from(stores.keys()).sort()).toEqual(['goshop-cache-current', 'third-party-cache']);
	});

	it('bypasses non-GET, cross-origin, non-http(s), /ws, /service-worker.js, and /_app/version.json', () => {
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/`, { method: 'POST' }), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/`, { method: 'PUT' }), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest('https://github.com/ubap/go-shop'), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest('chrome-extension://abc/page.html'), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/ws`), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/ws?id=123`), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/service-worker.js`), ORIGIN)).toBe(true);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/_app/version.json`), ORIGIN)).toBe(true);

		expect(isBypassedRequest(makeRequest(`${ORIGIN}/`), ORIGIN)).toBe(false);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/basket/123`), ORIGIN)).toBe(false);
		expect(isBypassedRequest(makeRequest(`${ORIGIN}/_app/immutable/entry/app.js`), ORIGIN)).toBe(
			false
		);
	});

	it('serves online navigation from network without caching basket HTML', async () => {
		const { caches, stores } = createMemoryCacheStorage({
			'goshop-cache-v1': {
				'/': new Response('shell', { status: 200 })
			}
		});
		const fetchFn = vi.fn(async () => new Response('live-basket', { status: 200 }));
		const req = makeRequest(`${ORIGIN}/basket/123`, { mode: 'navigate' });

		const response = await handleFetch(req, {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});

		expect(fetchFn).toHaveBeenCalledTimes(1);
		expect(await response.text()).toBe('live-basket');
		expect(stores.get('goshop-cache-v1')?.has('/basket/123')).toBe(false);
	});

	it('falls back to precached app shell on offline navigation', async () => {
		const { caches } = createMemoryCacheStorage({
			'goshop-cache-v1': {
				'/': new Response('cached-shell', { status: 200 })
			}
		});
		const fetchFn = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		const req = makeRequest(`${ORIGIN}/basket/123`, { mode: 'navigate' });

		const response = await handleFetch(req, {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});

		expect(response.status).toBe(200);
		expect(await response.text()).toBe('cached-shell');
	});

	it('falls back to precached app shell on offline navigation to /?source=pwa', async () => {
		const { caches } = createMemoryCacheStorage({
			'goshop-cache-v1': {
				'/': new Response('cached-shell', { status: 200 })
			}
		});
		const fetchFn = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		const req = makeRequest(`${ORIGIN}/?source=pwa`, { mode: 'navigate' });

		const response = await handleFetch(req, {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});

		expect(response.status).toBe(200);
		expect(await response.text()).toBe('cached-shell');
	});

	it('returns 503 Response on offline navigation when cache is empty', async () => {
		const { caches } = createMemoryCacheStorage({
			'goshop-cache-v1': {}
		});
		const fetchFn = vi.fn(async () => {
			throw new TypeError('Failed to fetch');
		});
		const req = makeRequest(`${ORIGIN}/basket/123`, { mode: 'navigate' });

		const response = await handleFetch(req, {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});

		expect(response).toBeInstanceOf(Response);
		expect(response.status).toBe(503);
	});

	it('uses cache-first for static assets, caches only basic ok responses, and falls back to 503', async () => {
		const { caches, stores } = createMemoryCacheStorage({
			'goshop-cache-v1': {
				'/_app/immutable/entry/app.js': new Response('cached-js', { status: 200 })
			}
		});
		const fetchFn = vi.fn(async () => new Response('network-js', { status: 200 }));

		// Cache hit does not hit network
		const hit = await handleFetch(makeRequest(`${ORIGIN}/_app/immutable/entry/app.js`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(await hit.text()).toBe('cached-js');
		expect(fetchFn).not.toHaveBeenCalled();

		// Cache miss with basic ok response stores in cache
		const basicOk = new Response('icon-bytes', { status: 200 });
		Object.defineProperty(basicOk, 'type', { value: 'basic' });
		fetchFn.mockResolvedValueOnce(basicOk);
		const missBasic = await handleFetch(makeRequest(`${ORIGIN}/icons/icon-192.png`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(await missBasic.text()).toBe('icon-bytes');
		expect(stores.get('goshop-cache-v1')?.has('/icons/icon-192.png')).toBe(true);

		// Cache miss with non-ok response is NOT cached
		const notFound = new Response('missing', { status: 404 });
		Object.defineProperty(notFound, 'type', { value: 'basic' });
		fetchFn.mockResolvedValueOnce(notFound);
		const miss404 = await handleFetch(makeRequest(`${ORIGIN}/icons/missing.png`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(miss404.status).toBe(404);
		expect(stores.get('goshop-cache-v1')?.has('/icons/missing.png')).toBe(false);

		// Cache miss with network error returns 503
		fetchFn.mockRejectedValueOnce(new TypeError('offline'));
		const missOffline = await handleFetch(makeRequest(`${ORIGIN}/manifest.webmanifest`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(missOffline.status).toBe(503);
	});

	it('uses network-first with cache fallback and 503 for other same-origin GET requests', async () => {
		const { caches } = createMemoryCacheStorage({
			'goshop-cache-v1': {
				'/api/cached': new Response('cached-data', { status: 200 })
			}
		});
		const fetchFn = vi.fn(async () => new Response('fresh-data', { status: 200 }));

		const onlineRes = await handleFetch(makeRequest(`${ORIGIN}/api/cached`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(await onlineRes.text()).toBe('fresh-data');

		fetchFn.mockRejectedValueOnce(new TypeError('offline'));
		const offlineCached = await handleFetch(makeRequest(`${ORIGIN}/api/cached`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(await offlineCached.text()).toBe('cached-data');

		fetchFn.mockRejectedValueOnce(new TypeError('offline'));
		const offlineMiss = await handleFetch(makeRequest(`${ORIGIN}/api/uncached`), {
			caches,
			cacheName: 'goshop-cache-v1',
			precacheUrls: new Set(['/']),
			fetchFn
		});
		expect(offlineMiss.status).toBe(503);
	});

	it('recognizes only { type: "SKIP_WAITING" } messages', () => {
		expect(isSkipWaitingMessage({ type: 'SKIP_WAITING' })).toBe(true);
		expect(isSkipWaitingMessage({ type: 'OTHER' })).toBe(false);
		expect(isSkipWaitingMessage(null)).toBe(false);
		expect(isSkipWaitingMessage(undefined)).toBe(false);
		expect(isSkipWaitingMessage('SKIP_WAITING')).toBe(false);
		expect(isSkipWaitingMessage(123)).toBe(false);
	});
});
