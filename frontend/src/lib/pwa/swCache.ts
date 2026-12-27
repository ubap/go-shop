export const CACHE_PREFIX = 'goshop-cache-';
export const APP_SHELL_PATH = '/';

const EXCLUDED_PRECACHE_PATHS = new Set(['/service-worker.js', '/_app/version.json']);
const BYPASSED_PATHS = new Set(['/ws', '/service-worker.js', '/_app/version.json']);

export interface CacheLike {
	addAll(requests: string[]): Promise<void>;
	match(request: Request | string): Promise<Response | undefined>;
	put(request: Request | string, response: Response): Promise<void>;
}

export interface CacheStorageLike {
	open(cacheName: string): Promise<CacheLike>;
	keys(): Promise<string[]>;
	delete(cacheName: string): Promise<boolean>;
}

export type FetchFn = (request: Request) => Promise<Response>;

export interface HandleFetchDeps {
	caches: CacheStorageLike;
	cacheName: string;
	precacheUrls: ReadonlySet<string>;
	fetchFn: FetchFn;
	appShellPath?: string;
}

export function buildCacheName(version: string): string {
	return `${CACHE_PREFIX}${version}`;
}

function normalizePath(rawPath: string): string {
	return rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
}

export function buildPrecacheList(
	paths: readonly string[],
	appShellPath: string = APP_SHELL_PATH
): string[] {
	const normalizedShell = normalizePath(appShellPath);
	const seen = new Set<string>([normalizedShell]);

	for (const rawPath of paths) {
		if (!rawPath) continue;
		const normalized = normalizePath(rawPath);
		if (EXCLUDED_PRECACHE_PATHS.has(normalized)) continue;
		seen.add(normalized);
	}

	return Array.from(seen);
}

export async function precacheAssets(
	caches: CacheStorageLike,
	cacheName: string,
	urls: readonly string[]
): Promise<void> {
	const cache = await caches.open(cacheName);
	await cache.addAll([...urls]);
}

export async function cleanupOldCaches(
	caches: CacheStorageLike,
	currentCacheName: string
): Promise<void> {
	const keys = await caches.keys();
	await Promise.all(
		keys
			.filter((key) => key.startsWith(CACHE_PREFIX) && key !== currentCacheName)
			.map((key) => caches.delete(key))
	);
}

export function isBypassedRequest(request: Request, origin: string): boolean {
	if (request.method !== 'GET') return true;

	let url: URL;
	try {
		url = new URL(request.url);
	} catch {
		return true;
	}

	if (url.protocol !== 'http:' && url.protocol !== 'https:') return true;
	if (url.origin !== origin) return true;
	if (BYPASSED_PATHS.has(url.pathname)) return true;

	return false;
}

function isStaticAssetPath(pathname: string, precacheUrls: ReadonlySet<string>): boolean {
	return (
		pathname.startsWith('/_app/immutable/') ||
		pathname.startsWith('/icons/') ||
		pathname === '/manifest.webmanifest' ||
		precacheUrls.has(pathname)
	);
}

function offlineFallbackResponse(): Response {
	return new Response('Service Unavailable', {
		status: 503,
		statusText: 'Service Unavailable',
		headers: { 'Content-Type': 'text/plain; charset=utf-8' }
	});
}

export async function handleFetch(request: Request, deps: HandleFetchDeps): Promise<Response> {
	const { caches, cacheName, precacheUrls, fetchFn, appShellPath = APP_SHELL_PATH } = deps;
	const cache = await caches.open(cacheName);
	const url = new URL(request.url);

	if (request.mode === 'navigate') {
		try {
			// Never cache navigation HTML so /basket/<id> cannot retain stale window.__INITIAL_DATA__.
			return await fetchFn(request);
		} catch {
			const shell = await cache.match(appShellPath);
			return shell ?? offlineFallbackResponse();
		}
	}

	if (isStaticAssetPath(url.pathname, precacheUrls)) {
		const cached = await cache.match(request);
		if (cached) return cached;

		try {
			const response = await fetchFn(request);
			if (response.ok && response.type === 'basic') {
				await cache.put(request, response.clone());
			}
			return response;
		} catch {
			return offlineFallbackResponse();
		}
	}

	try {
		return await fetchFn(request);
	} catch {
		const cached = await cache.match(request);
		return cached ?? offlineFallbackResponse();
	}
}

export function isSkipWaitingMessage(data: unknown): boolean {
	return (
		typeof data === 'object' &&
		data !== null &&
		(data as { type?: unknown }).type === 'SKIP_WAITING'
	);
}
