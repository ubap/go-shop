import { self } from '$app/service-worker';
import { assets, immutable, prerendered } from '$app/manifest';
import { version } from '$app/env';
import { asset, resolve } from '$app/paths';
import {
	buildCacheName,
	buildPrecacheList,
	cleanupOldCaches,
	handleFetch,
	isBypassedRequest,
	isSkipWaitingMessage,
	precacheAssets
} from '../lib/pwa/swCache';

const APP_SHELL_URL = resolve('/');
const CACHE_NAME = buildCacheName(version);

const PRECACHE_URLS = buildPrecacheList(
	[
		...immutable.map((entry) => entry.path),
		...assets.map((entry) => asset(entry.path)),
		...prerendered.map((entry) => resolve(entry.path))
	],
	APP_SHELL_URL
);
const PRECACHE_SET = new Set(PRECACHE_URLS);

self.addEventListener('install', (event) => {
	event.waitUntil(precacheAssets(self.caches, CACHE_NAME, PRECACHE_URLS));
});

self.addEventListener('activate', (event) => {
	event.waitUntil(cleanupOldCaches(self.caches, CACHE_NAME).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (event) => {
	if (isBypassedRequest(event.request, self.location.origin)) return;

	event.respondWith(
		handleFetch(event.request, {
			caches: self.caches,
			cacheName: CACHE_NAME,
			precacheUrls: PRECACHE_SET,
			fetchFn: (req) => fetch(req),
			appShellPath: APP_SHELL_URL
		})
	);
});

self.addEventListener('message', (event) => {
	if (isSkipWaitingMessage(event.data)) {
		event.waitUntil(self.skipWaiting());
	}
});
