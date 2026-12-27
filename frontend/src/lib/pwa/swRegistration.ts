export interface ServiceWorkerLike {
	state: ServiceWorkerState;
	postMessage(message: unknown): void;
	addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface ServiceWorkerRegistrationLike {
	installing: ServiceWorkerLike | null;
	waiting: ServiceWorkerLike | null;
	update(): Promise<unknown>;
	addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface ServiceWorkerContainerLike {
	controller: ServiceWorkerLike | null;
	register(
		scriptURL: string,
		options?: RegistrationOptions
	): Promise<ServiceWorkerRegistrationLike>;
	addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface WindowLike {
	addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface DocumentLike {
	visibilityState: DocumentVisibilityState;
	addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export interface RegisterSwOptions {
	enabled?: boolean;
	scriptUrl?: string;
	serviceWorker?: ServiceWorkerContainerLike;
	win?: WindowLike;
	doc?: DocumentLike;
	onUpdateAvailable?: () => void;
	onReload?: () => void;
	onError?: (error: unknown) => void;
}

export interface SwController {
	supported: boolean;
	applyUpdate: () => void;
	checkForUpdate: () => void;
	dispose: () => void;
}

export function shouldRegisterServiceWorker(isDev: boolean, isTest: boolean): boolean {
	return !isDev && !isTest;
}

export function registerServiceWorker(options: RegisterSwOptions = {}): SwController {
	const {
		enabled = true,
		scriptUrl = '/service-worker.js',
		serviceWorker = typeof navigator !== 'undefined' ? navigator.serviceWorker : undefined,
		win = typeof window !== 'undefined' ? window : undefined,
		doc = typeof document !== 'undefined' ? document : undefined,
		onUpdateAvailable,
		onReload = () => {
			if (typeof window !== 'undefined') {
				window.location.reload();
			}
		},
		onError
	} = options;

	if (!serviceWorker) {
		return {
			supported: false,
			applyUpdate: () => {},
			checkForUpdate: () => {},
			dispose: () => {}
		};
	}

	if (!enabled) {
		return {
			supported: true,
			applyUpdate: () => {},
			checkForUpdate: () => {},
			dispose: () => {}
		};
	}

	let hasController = serviceWorker.controller !== null;
	let disposed = false;
	let hasReloaded = false;
	let activeRegistration: ServiceWorkerRegistrationLike | undefined;
	const cleanups: Array<() => void> = [];

	const addListener = (
		target: {
			addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
			removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
		},
		type: string,
		handler: () => void
	) => {
		target.addEventListener(type, handler);
		cleanups.push(() => target.removeEventListener(type, handler));
	};

	const checkForUpdate = () => {
		if (disposed || !activeRegistration) return;
		activeRegistration.update().catch(() => {});
	};

	const applyUpdate = () => {
		if (disposed || !activeRegistration?.waiting) return;
		activeRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
	};

	addListener(serviceWorker, 'controllerchange', () => {
		if (disposed) return;
		if (!hasController) {
			hasController = true;
			return;
		}
		if (hasReloaded) return;
		hasReloaded = true;
		onReload();
	});

	if (doc) {
		addListener(doc, 'visibilitychange', () => {
			if (doc.visibilityState === 'visible') {
				checkForUpdate();
			}
		});
	}

	if (win) {
		addListener(win, 'online', checkForUpdate);
	}

	const watchInstalling = (worker: ServiceWorkerLike | null) => {
		if (!worker) return;
		const onStateChange = () => {
			if (disposed) return;
			if (worker.state === 'installed' && serviceWorker.controller !== null) {
				onUpdateAvailable?.();
			}
		};
		addListener(worker, 'statechange', onStateChange);
	};

	serviceWorker
		.register(scriptUrl, { type: 'module', updateViaCache: 'none' })
		.then((registration) => {
			if (disposed) return;
			activeRegistration = registration;

			if (registration.waiting && serviceWorker.controller !== null) {
				onUpdateAvailable?.();
			}

			addListener(registration, 'updatefound', () => {
				if (disposed) return;
				watchInstalling(registration.installing);
			});
		})
		.catch((error: unknown) => {
			if (disposed) return;
			console.warn('Service worker registration failed:', error);
			onError?.(error);
		});

	return {
		supported: true,
		applyUpdate,
		checkForUpdate,
		dispose: () => {
			if (disposed) return;
			disposed = true;
			for (const cleanup of cleanups) {
				cleanup();
			}
			cleanups.length = 0;
		}
	};
}
