import { describe, expect, it, vi } from 'vitest';
import {
	getInitialOnlineStatus,
	subscribeNetworkStatus,
	type NetworkWindowLike
} from './networkStatus';

type Listener = () => void;

class MockNetworkWindow implements NetworkWindowLike {
	private listeners = new Map<string, Set<Listener>>();

	addEventListener(type: string, listener: Listener) {
		let set = this.listeners.get(type);
		if (!set) {
			set = new Set();
			this.listeners.set(type, set);
		}
		set.add(listener);
	}

	removeEventListener(type: string, listener: Listener) {
		this.listeners.get(type)?.delete(listener);
	}

	dispatch(type: string) {
		for (const listener of this.listeners.get(type) ?? []) {
			listener();
		}
	}

	listenerCount(type: string): number {
		return this.listeners.get(type)?.size ?? 0;
	}
}

describe('networkStatus', () => {
	it('reads initial online status from navigator and defaults to true when unavailable', () => {
		expect(getInitialOnlineStatus({ onLine: true })).toBe(true);
		expect(getInitialOnlineStatus({ onLine: false })).toBe(false);
		expect(getInitialOnlineStatus(undefined)).toBe(true);
	});

	it('emits initial status, reacts to offline/online events, and removes listeners on unsubscribe', () => {
		const win = new MockNetworkWindow();
		const onChange = vi.fn();

		const unsubscribe = subscribeNetworkStatus(onChange, win, { onLine: true });
		expect(onChange).toHaveBeenCalledTimes(1);
		expect(onChange).toHaveBeenLastCalledWith(true);

		win.dispatch('offline');
		expect(onChange).toHaveBeenLastCalledWith(false);

		win.dispatch('online');
		expect(onChange).toHaveBeenLastCalledWith(true);
		expect(onChange).toHaveBeenCalledTimes(3);

		expect(win.listenerCount('offline')).toBe(1);
		expect(win.listenerCount('online')).toBe(1);

		unsubscribe();

		expect(win.listenerCount('offline')).toBe(0);
		expect(win.listenerCount('online')).toBe(0);
		win.dispatch('offline');
		expect(onChange).toHaveBeenCalledTimes(3);
	});
});
