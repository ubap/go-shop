<script lang="ts">
	import { dev } from '$app/env';
	import OfflineBanner from '#lib/components/OfflineBanner.svelte';
	import UpdatePrompt from '#lib/components/UpdatePrompt.svelte';
	import { getInitialOnlineStatus, subscribeNetworkStatus } from '#lib/pwa/networkStatus.ts';
	import {
		registerServiceWorker,
		shouldRegisterServiceWorker,
		type SwController
	} from '#lib/pwa/swRegistration.ts';

	let { children } = $props();

	let isOnline = $state(getInitialOnlineStatus());
	let updateAvailable = $state(false);
	let swController: SwController | undefined;

	$effect(() => {
		return subscribeNetworkStatus((online) => {
			isOnline = online;
		});
	});

	$effect(() => {
		const controller = registerServiceWorker({
			enabled: shouldRegisterServiceWorker(dev, Boolean(import.meta.env.VITEST)),
			onUpdateAvailable: () => {
				updateAvailable = true;
			}
		});
		swController = controller;

		return () => {
			controller.dispose();
			swController = undefined;
		};
	});
</script>

<OfflineBanner visible={!isOnline} />

{@render children()}

<UpdatePrompt
	visible={updateAvailable}
	onReload={() => swController?.applyUpdate()}
	onDismiss={() => {
		updateAvailable = false;
	}}
/>

<footer class="build-footer">
	{__BUILD_COMMIT_HASH__} · {__BUILD_COMMIT_DATE__}
</footer>

<style>
	.build-footer {
		max-width: 600px;
		margin: 24px auto 0;
		padding: 12px 20px;
		text-align: center;
		font-family: monospace;
		font-size: 11px;
		color: #999;
	}
</style>
