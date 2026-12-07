import type { Item } from './lib/types';

// See https://svelte.dev/docs/kit/types#app.d.ts
// for information about these interfaces
declare global {
	const __BUILD_COMMIT_HASH__: string;
	const __BUILD_COMMIT_DATE__: string;

	interface Window {
		__INITIAL_DATA__?: Item[] | null;
	}

	namespace App {
		// interface Error {}
		// interface Locals {}
		// interface PageData {}
		// interface PageState {}
		// interface Platform {}
	}
}

export {};
