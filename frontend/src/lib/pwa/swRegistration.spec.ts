import { describe, expect, it, vi } from 'vitest';
import {
	registerServiceWorker,
	shouldRegisterServiceWorker,
	type DocumentLike,
	type ServiceWorkerContainerLike,
	type ServiceWorkerLike,
	type ServiceWorkerRegistrationLike,
	type WindowLike
} from './swRegistration';

type Listener = (...args: unknown[]) => void;

class MockEventTarget {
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

class MockWorker extends MockEventTarget implements ServiceWorkerLike {
	state: ServiceWorkerState;
	postMessage = vi.fn();

	constructor(state: ServiceWorkerState = 'installing') {
		super();
		this.state = state;
	}

	setState(next: ServiceWorkerState) {
		this.state = next;
		this.dispatch('statechange');
	}
}

class MockRegistration extends MockEventTarget implements ServiceWorkerRegistrationLike {
	installing: MockWorker | null = null;
	waiting: MockWorker | null = null;
	update = vi.fn(async () => {});
}

class MockContainer extends MockEventTarget implements ServiceWorkerContainerLike {
	controller: ServiceWorkerLike | null;
	register = vi.fn();

	constructor(controller: ServiceWorkerLike | null, registration?: MockRegistration) {
		super();
		this.controller = controller;
		if (registration) {
			this.register.mockResolvedValue(registration);
		}
	}
}

class MockWindow extends MockEventTarget implements WindowLike {}

class MockDocument extends MockEventTarget implements DocumentLike {
	visibilityState: DocumentVisibilityState = 'visible';
}

async function flushMicrotasks() {
	await Promise.resolve();
	await Promise.resolve();
}

describe('swRegistration', () => {
	it('shouldRegisterServiceWorker returns true only outside dev and test', () => {
		expect(shouldRegisterServiceWorker(false, false)).toBe(true);
		expect(shouldRegisterServiceWorker(true, false)).toBe(false);
		expect(shouldRegisterServiceWorker(false, true)).toBe(false);
		expect(shouldRegisterServiceWorker(true, true)).toBe(false);
	});

	it('does not register when enabled is false and returns safe no-op methods', () => {
		const container = new MockContainer(null, new MockRegistration());
		const controller = registerServiceWorker({
			enabled: false,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument()
		});

		expect(controller.supported).toBe(true);
		expect(container.register).not.toHaveBeenCalled();
		expect(() => controller.applyUpdate()).not.toThrow();
		expect(() => controller.dispose()).not.toThrow();
	});

	it('returns supported: false when serviceWorker is unavailable', () => {
		const controller = registerServiceWorker({
			enabled: true,
			serviceWorker: undefined,
			win: new MockWindow(),
			doc: new MockDocument()
		});

		expect(controller.supported).toBe(false);
		expect(() => controller.applyUpdate()).not.toThrow();
		expect(() => controller.checkForUpdate()).not.toThrow();
		expect(() => controller.dispose()).not.toThrow();
	});

	it('registers /service-worker.js as an ES module with updateViaCache: none', async () => {
		const registration = new MockRegistration();
		const container = new MockContainer(null, registration);

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument()
		});

		await flushMicrotasks();
		expect(container.register).toHaveBeenCalledWith('/service-worker.js', {
			type: 'module',
			updateViaCache: 'none'
		});
	});

	it('catches registration rejection, warns, and calls onError', async () => {
		const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
		const onError = vi.fn();
		const error = new Error('SW blocked');
		const container = new MockContainer(null);
		container.register.mockRejectedValue(error);

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument(),
			onError
		});

		await flushMicrotasks();
		expect(warnSpy).toHaveBeenCalledTimes(1);
		expect(onError).toHaveBeenCalledWith(error);
		warnSpy.mockRestore();
	});

	it('does not notify update or reload during the first installation', async () => {
		const registration = new MockRegistration();
		const container = new MockContainer(null, registration);
		const onUpdateAvailable = vi.fn();
		const onReload = vi.fn();

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument(),
			onUpdateAvailable,
			onReload
		});

		await flushMicrotasks();
		const installing = new MockWorker('installing');
		registration.installing = installing;
		registration.dispatch('updatefound');
		installing.setState('installed');
		container.dispatch('controllerchange');

		expect(onUpdateAvailable).not.toHaveBeenCalled();
		expect(onReload).not.toHaveBeenCalled();
	});

	it('detects a later update and reloads once after initial install claims the tab', async () => {
		const registration = new MockRegistration();
		const container = new MockContainer(null, registration);
		const onUpdateAvailable = vi.fn();
		const onReload = vi.fn();

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument(),
			onUpdateAvailable,
			onReload
		});

		await flushMicrotasks();
		// First install activates and claims the tab — no update prompt, no reload.
		const v1 = new MockWorker('activated');
		container.controller = v1;
		container.dispatch('controllerchange');
		expect(onUpdateAvailable).not.toHaveBeenCalled();
		expect(onReload).not.toHaveBeenCalled();

		// Later deploy installs v2 while tab stays open.
		const v2 = new MockWorker('installing');
		registration.installing = v2;
		registration.dispatch('updatefound');
		v2.setState('installed');
		expect(onUpdateAvailable).toHaveBeenCalledTimes(1);

		// User accepts update -> controllerchange triggers single reload.
		container.dispatch('controllerchange');
		container.dispatch('controllerchange');
		expect(onReload).toHaveBeenCalledTimes(1);
	});

	it('notifies update immediately when waiting worker already exists under active controller', async () => {
		const registration = new MockRegistration();
		registration.waiting = new MockWorker('installed');
		const container = new MockContainer(new MockWorker('activated'), registration);
		const onUpdateAvailable = vi.fn();

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument(),
			onUpdateAvailable
		});

		await flushMicrotasks();
		expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
	});

	it('notifies update when a new worker installs under active controller', async () => {
		const registration = new MockRegistration();
		const container = new MockContainer(new MockWorker('activated'), registration);
		const onUpdateAvailable = vi.fn();

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument(),
			onUpdateAvailable
		});

		await flushMicrotasks();
		const installing = new MockWorker('installing');
		registration.installing = installing;
		registration.dispatch('updatefound');
		installing.setState('installed');

		expect(onUpdateAvailable).toHaveBeenCalledTimes(1);
	});

	it('posts SKIP_WAITING to waiting worker on applyUpdate and safely no-ops when missing', async () => {
		const registration = new MockRegistration();
		const container = new MockContainer(new MockWorker('activated'), registration);

		const controller = registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument()
		});

		await flushMicrotasks();
		expect(() => controller.applyUpdate()).not.toThrow();

		const waiting = new MockWorker('installed');
		registration.waiting = waiting;
		controller.applyUpdate();

		expect(waiting.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
	});

	it('calls onReload at most once on controllerchange when previously controlled', async () => {
		const registration = new MockRegistration();
		const container = new MockContainer(new MockWorker('activated'), registration);
		const onReload = vi.fn();

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win: new MockWindow(),
			doc: new MockDocument(),
			onReload
		});

		await flushMicrotasks();
		container.dispatch('controllerchange');
		container.dispatch('controllerchange');

		expect(onReload).toHaveBeenCalledTimes(1);
	});

	it('checks for updates on visible visibilitychange and online events and swallows errors', async () => {
		const registration = new MockRegistration();
		registration.update.mockRejectedValueOnce(new Error('offline'));
		const container = new MockContainer(new MockWorker('activated'), registration);
		const win = new MockWindow();
		const doc = new MockDocument();

		registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win,
			doc
		});

		await flushMicrotasks();
		doc.visibilityState = 'hidden';
		doc.dispatch('visibilitychange');
		expect(registration.update).not.toHaveBeenCalled();

		doc.visibilityState = 'visible';
		doc.dispatch('visibilitychange');
		win.dispatch('online');
		await flushMicrotasks();

		expect(registration.update).toHaveBeenCalledTimes(2);
	});

	it('removes all registered listeners on dispose', async () => {
		const registration = new MockRegistration();
		const installing = new MockWorker('installing');
		const container = new MockContainer(new MockWorker('activated'), registration);
		const win = new MockWindow();
		const doc = new MockDocument();

		const controller = registerServiceWorker({
			enabled: true,
			serviceWorker: container,
			win,
			doc
		});

		await flushMicrotasks();
		registration.installing = installing;
		registration.dispatch('updatefound');

		expect(container.listenerCount('controllerchange')).toBe(1);
		expect(registration.listenerCount('updatefound')).toBe(1);
		expect(installing.listenerCount('statechange')).toBe(1);
		expect(doc.listenerCount('visibilitychange')).toBe(1);
		expect(win.listenerCount('online')).toBe(1);

		controller.dispose();

		expect(container.listenerCount('controllerchange')).toBe(0);
		expect(registration.listenerCount('updatefound')).toBe(0);
		expect(installing.listenerCount('statechange')).toBe(0);
		expect(doc.listenerCount('visibilitychange')).toBe(0);
		expect(win.listenerCount('online')).toBe(0);
	});
});
