import { applyOps } from './basketState';
import { loadBasket } from './basketStorage';

export const RECENT_BASKETS_KEY = 'goshop:recentBaskets';
export const PWA_SESSION_KEY = 'goshop:pwaSessionActive';
export const MAX_RECENT_BASKETS = 20;

const UUID_V4_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const BASKET_PATH_REGEX = /^\/basket\/([^/?#]+)\/?$/;

export interface RecentBasket {
	id: string;
	lastVisitedAt: number;
}

export interface RecentBasketSummary {
	itemCount: number;
	preview: string[];
}

export function isValidBasketId(value: string): boolean {
	return UUID_V4_REGEX.test(value);
}

function normalizeBasketId(value: string): string | null {
	const trimmed = value.trim().toLowerCase();
	return isValidBasketId(trimmed) ? trimmed : null;
}

function saveRecentBaskets(baskets: readonly RecentBasket[]): void {
	if (typeof localStorage === 'undefined') return;

	try {
		localStorage.setItem(RECENT_BASKETS_KEY, JSON.stringify(baskets));
	} catch (err) {
		console.warn('Failed to save recent baskets to localStorage:', err);
	}
}

export function loadRecentBaskets(): RecentBasket[] {
	if (typeof localStorage === 'undefined') return [];

	try {
		const raw = localStorage.getItem(RECENT_BASKETS_KEY);
		if (!raw) return [];

		const parsed: unknown = JSON.parse(raw);
		if (!Array.isArray(parsed)) return [];

		const byId = new Map<string, number>();
		for (const entry of parsed) {
			if (typeof entry !== 'object' || entry === null) continue;
			const candidate = entry as { id?: unknown; lastVisitedAt?: unknown };
			if (typeof candidate.id !== 'string' || typeof candidate.lastVisitedAt !== 'number') {
				continue;
			}
			if (!Number.isFinite(candidate.lastVisitedAt)) continue;
			const id = normalizeBasketId(candidate.id);
			if (!id) continue;

			const existing = byId.get(id);
			if (existing === undefined || candidate.lastVisitedAt > existing) {
				byId.set(id, candidate.lastVisitedAt);
			}
		}

		return Array.from(byId, ([id, lastVisitedAt]) => ({ id, lastVisitedAt })).sort(
			(a, b) => b.lastVisitedAt - a.lastVisitedAt
		);
	} catch {
		return [];
	}
}

export function recordRecentBasket(basketId: string, visitedAt: number = Date.now()): void {
	const id = normalizeBasketId(basketId);
	if (!id) return;

	const current = loadRecentBaskets().filter((entry) => entry.id !== id);
	const next = [{ id, lastVisitedAt: visitedAt }, ...current].slice(0, MAX_RECENT_BASKETS);
	saveRecentBaskets(next);
}

export function removeRecentBasket(basketId: string): void {
	const id = normalizeBasketId(basketId);
	if (!id) return;

	const current = loadRecentBaskets();
	const next = current.filter((entry) => entry.id !== id);
	if (next.length !== current.length) {
		saveRecentBaskets(next);
	}
}

export function getLastBasketId(): string | null {
	const [first] = loadRecentBaskets();
	return first ? first.id : null;
}

export function getRecentBasketSummary(basketId: string): RecentBasketSummary {
	const id = normalizeBasketId(basketId);
	if (!id) return { itemCount: 0, preview: [] };

	const stored = loadBasket(id);
	const items = applyOps(stored.cachedItems, stored.pendingOps);
	return {
		itemCount: items.length,
		preview: items.slice(0, 3).map((item) => item.name)
	};
}

export function extractBasketIdFromInput(input: string): string | null {
	const trimmed = input.trim();
	if (!trimmed) return null;

	const directId = normalizeBasketId(trimmed);
	if (directId) return directId;

	let pathname = trimmed;
	try {
		const url = new URL(trimmed);
		pathname = url.pathname;
	} catch {
		// Treat as a relative path candidate.
		pathname = trimmed.split(/[?#]/)[0];
	}

	const match = BASKET_PATH_REGEX.exec(pathname);
	return match ? normalizeBasketId(match[1]) : null;
}

export interface AutoOpenOptions {
	standalone?: boolean;
	sessionActive?: boolean;
}

export interface MatchMediaWindowLike {
	matchMedia?: (query: string) => { matches: boolean };
}

export interface StandaloneNavigatorLike {
	standalone?: boolean;
}

export interface SessionStorageLike {
	getItem(key: string): string | null;
	setItem(key: string, value: string): void;
}

export function isStandaloneDisplayMode(
	win: MatchMediaWindowLike | undefined = typeof window !== 'undefined' ? window : undefined,
	nav: StandaloneNavigatorLike | undefined = typeof navigator !== 'undefined'
		? (navigator as StandaloneNavigatorLike)
		: undefined
): boolean {
	if (win?.matchMedia?.('(display-mode: standalone)').matches) return true;
	return nav?.standalone === true;
}

export function isPwaSessionActive(
	storage: SessionStorageLike | undefined = typeof sessionStorage !== 'undefined'
		? sessionStorage
		: undefined
): boolean {
	if (!storage) return false;
	try {
		return storage.getItem(PWA_SESSION_KEY) === '1';
	} catch {
		return false;
	}
}

export function markPwaSessionActive(
	storage: SessionStorageLike | undefined = typeof sessionStorage !== 'undefined'
		? sessionStorage
		: undefined
): void {
	if (!storage) return;
	try {
		storage.setItem(PWA_SESSION_KEY, '1');
	} catch {
		// Ignore storage restrictions (e.g., private mode).
	}
}

export function getAutoOpenBasketId(
	search: string,
	lastBasketId: string | null,
	options: AutoOpenOptions = {}
): string | null {
	if (!lastBasketId) return null;
	const id = normalizeBasketId(lastBasketId);
	if (!id) return null;

	const params = new URLSearchParams(search);
	if (params.get('source') === 'pwa') return id;
	if (options.standalone && !options.sessionActive) return id;

	return null;
}
