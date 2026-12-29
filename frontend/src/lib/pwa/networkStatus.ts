export interface NavigatorOnlineLike {
	onLine: boolean;
}

export interface NetworkWindowLike {
	addEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
	removeEventListener(type: string, listener: EventListenerOrEventListenerObject): void;
}

export function getInitialOnlineStatus(
	nav: NavigatorOnlineLike | undefined = typeof navigator !== 'undefined' ? navigator : undefined
): boolean {
	return typeof nav?.onLine === 'boolean' ? nav.onLine : true;
}

export function subscribeNetworkStatus(
	onChange: (isOnline: boolean) => void,
	win: NetworkWindowLike | undefined = typeof window !== 'undefined' ? window : undefined,
	nav: NavigatorOnlineLike | undefined = typeof navigator !== 'undefined' ? navigator : undefined
): () => void {
	onChange(getInitialOnlineStatus(nav));

	if (!win) {
		return () => {};
	}

	const handleOffline = () => onChange(false);
	const handleOnline = () => onChange(true);

	win.addEventListener('offline', handleOffline);
	win.addEventListener('online', handleOnline);

	return () => {
		win.removeEventListener('offline', handleOffline);
		win.removeEventListener('online', handleOnline);
	};
}
