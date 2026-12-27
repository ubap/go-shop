<script lang="ts">
	import { page } from '$app/state';
	import { dev } from '$app/env';
	import { afterNavigate } from '$app/navigation';
	import { resolve } from '$app/paths';
	import { flip } from 'svelte/animate';
	import { fade, fly } from 'svelte/transition';
	import type { Item, SyncOp } from '#lib/types.ts';
	import { acknowledgeOps, applyOps, areItemListsEqual } from '#lib/basketState.ts';
	import { loadBasket, saveBasket } from '#lib/basketStorage.ts';
	import { normalizeItemName } from '#lib/itemName.ts';
	import { markPwaSessionActive, recordRecentBasket } from '#lib/recentBaskets.ts';
	import { generateUUID } from '#lib/uuid.ts';

	let activeBasketId = page.params.id ?? '';
	const stored = loadBasket(activeBasketId);
	let initialServerItems: Item[] = stored.cachedItems;
	if (typeof window !== 'undefined' && Array.isArray(window.__INITIAL_DATA__)) {
		console.log('__INITIAL_DATA__:', window.__INITIAL_DATA__);
		initialServerItems = window.__INITIAL_DATA__;
	}

	let serverItems: Item[] = $state(initialServerItems);
	let pendingOps: SyncOp[] = $state(stored.pendingOps);
	let items: Item[] = $state.raw(applyOps(initialServerItems, stored.pendingOps));

	$effect.pre(() => {
		const nextItems = applyOps(serverItems, pendingOps);
		if (!areItemListsEqual(items, nextItems)) {
			items = nextItems;
		}
	});
	let newItem: string = $state('');
	let inputRef: HTMLInputElement | undefined = $state();

	let socket: WebSocket | undefined;
	let isConnected = $state(false);
	let isSyncing = false;

	let showUndo = $state(false);
	let lastDeletedItem = $state<Item | null>(null);
	let undoTimeout: ReturnType<typeof setTimeout> | undefined;

	$effect(() => {
		const basketId = page.params.id ?? '';
		if (basketId !== activeBasketId) {
			activeBasketId = basketId;
			const nextStored = loadBasket(basketId);
			serverItems = nextStored.cachedItems;
			pendingOps = nextStored.pendingOps;
			isSyncing = false;
		}
		recordRecentBasket(basketId);
		markPwaSessionActive();

		const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
		let wsUrl = '';
		if (dev) {
			const hostname = window.location.hostname;
			wsUrl = `${protocol}//${hostname}:9090/ws?id=${basketId}`;
		} else {
			const host = window.location.host;
			wsUrl = `${protocol}//${host}/ws?id=${basketId}`;
		}

		let isMounted = true;
		let reconnectTimeout: ReturnType<typeof setTimeout>;

		function connect() {
			if (!isMounted || isSocketActive()) return;
			clearTimeout(reconnectTimeout);
			console.log(`Connecting to ws ...`);
			const ws = new WebSocket(wsUrl);
			socket = ws;
			ws.onopen = () => {
				if (socket !== ws) return;
				isConnected = true;
				isSyncing = false;
				flushPendingOps();
			};
			ws.onmessage = (event) => {
				if (socket !== ws) return;
				const data = JSON.parse(event.data);
				if (data.type === 'full_list') {
					serverItems = data.items;
					persist();
				} else if (data.type === 'sync_result') {
					serverItems = data.items;
					pendingOps = acknowledgeOps(pendingOps, data.ackedOpIds ?? []);
					isSyncing = false;
					persist();
					flushPendingOps();
				}
			};
			ws.onclose = () => {
				if (socket !== ws) return;
				isConnected = false;
				isSyncing = false;
				if (isMounted) {
					console.log('WebSocket disconnected. Reconnecting in 2 seconds...');
					clearTimeout(reconnectTimeout);
					reconnectTimeout = setTimeout(connect, 2000);
				}
			};
			ws.onerror = () => {
				if (socket !== ws) return;
				ws.close();
			};
		}
		const onVisibilityChange = () => {
			// connect instantly after the page is unminimized on mobile
			if (document.visibilityState === 'visible') {
				connect();
			}
		};
		const onOffline = () => {
			clearTimeout(reconnectTimeout);
			isConnected = false;
			isSyncing = false;
			if (socket) {
				const staleSocket = socket;
				socket = undefined;
				staleSocket.close();
			}
		};
		const onOnline = () => {
			connect();
		};
		document.addEventListener('visibilitychange', onVisibilityChange);
		window.addEventListener('offline', onOffline);
		window.addEventListener('online', onOnline);
		connect();

		return () => {
			isMounted = false;
			clearTimeout(reconnectTimeout);
			document.removeEventListener('visibilitychange', onVisibilityChange);
			window.removeEventListener('offline', onOffline);
			window.removeEventListener('online', onOnline);
			if (socket) {
				const activeSocket = socket;
				socket = undefined;
				activeSocket.close();
			}
		};
	});

	afterNavigate(() => {
		inputRef?.focus();
	});

	function isSocketReady() {
		return socket && socket.readyState === WebSocket.OPEN;
	}

	function isSocketActive() {
		return Boolean(
			socket && (socket.readyState === WebSocket.OPEN || socket.readyState === WebSocket.CONNECTING)
		);
	}

	function persist() {
		saveBasket(activeBasketId, { cachedItems: serverItems, pendingOps });
	}

	function flushPendingOps() {
		if (!isSocketReady() || isSyncing || pendingOps.length === 0) return;

		isSyncing = true;
		socket!.send(
			JSON.stringify({
				type: 'sync',
				ops: pendingOps
			})
		);
	}

	function enqueueOp(op: SyncOp) {
		pendingOps = [...pendingOps, op];
		persist();
		flushPendingOps();
	}

	function addItem() {
		const itemName = normalizeItemName(newItem);
		if (!itemName) return;

		enqueueOp({
			opId: generateUUID(),
			type: 'addItem',
			id: generateUUID(),
			itemName
		});

		newItem = '';
		inputRef?.focus();
	}

	function toggleItem(itemId: string, currentState: boolean) {
		enqueueOp({
			opId: generateUUID(),
			type: 'setItemCompletion',
			id: itemId,
			completed: !currentState
		});
	}

	function removeItem(item: Item) {
		lastDeletedItem = item;
		showUndo = true;
		clearTimeout(undoTimeout);
		undoTimeout = setTimeout(() => {
			showUndo = false;
		}, 5000);

		enqueueOp({
			opId: generateUUID(),
			type: 'deleteItem',
			id: item.id
		});
	}

	function restoreItem() {
		if (lastDeletedItem == null) return;
		const item = lastDeletedItem;
		showUndo = false;
		clearTimeout(undoTimeout);
		lastDeletedItem = null;

		enqueueOp({
			opId: generateUUID(),
			type: 'restoreItem',
			id: item.id,
			itemName: item.name,
			completed: item.completed
		});
	}
</script>

<header class="app-header">
	<div class="header-content">
		<a class="header-brand-link" href={resolve('/')}>
			<div class="header-brand">
				<span class="logo">🛒</span>
				<div>
					<h1 class="app-title">Shopping List</h1>
				</div>
			</div>
		</a>

		<div class="header-status" title={isConnected ? 'Connected' : 'Disconnected'}>
			<span class="status-dot" class:connected={isConnected} class:disconnected={!isConnected}
			></span>
			<span class="status-text">{isConnected ? 'Online' : 'Offline'}</span>
		</div>
	</div>
</header>

<div class="shoplist-container">
	<div class="input-group">
		<input
			class="item-input"
			type="search"
			autocomplete="off"
			enterkeyhint="done"
			bind:this={inputRef}
			bind:value={newItem}
			placeholder="Add item..."
			on:keydown={(e) => e.key === 'Enter' && addItem()}
		/>
		<button class="btn-add" on:click={addItem}>Add</button>
	</div>

	<ul class="item-list">
		{#each items as item (item.id)}
			<li
				class={item.completed ? 'completed' : ''}
				animate:flip={{ duration: 200 }}
				transition:fade={{ duration: 150 }}
			>
				<label class="row-label">
					<input
						class="checkbox"
						type="checkbox"
						checked={item.completed}
						on:change={() => toggleItem(item.id, item.completed)}
					/>
					<span class="title">{item.name}</span>
				</label>

				<button class="btn-delete" on:click={() => removeItem(item)}>✕</button>
			</li>
		{/each}
	</ul>

	<div class="list-footer">
		<span class="footer-id">List ID: {page.params.id}</span>
		<br />
		<button
			class="btn-copy"
			on:click={() => {
				navigator.clipboard.writeText(window.location.href);
			}}
		>
			Copy Share URL
		</button>
	</div>
</div>

{#if showUndo}
	<div class="undo-toast" transition:fly={{ y: 50, duration: 300 }}>
		<span class="undo-text">Deleted: <strong>{lastDeletedItem?.name}</strong></span>
		<button class="undo-button" on:click={restoreItem}> Undo </button>
	</div>
{/if}

<style>
	.shoplist-container {
		max-width: 600px;
		margin: 0 auto;
		padding: 20px;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
		box-sizing: border-box;
		position: relative;
	}

	.connection-overlay {
		position: absolute;
		top: 0;
		left: 0;
		width: 100%;
		height: 100%;
		background-color: rgba(255, 255, 255, 0.75);
		backdrop-filter: blur(2px);
		z-index: 10;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		border-radius: 8px;
	}

	.loader {
		border: 4px solid #f3f3f3;
		border-top: 4px solid #007bff;
		border-radius: 50%;
		width: 36px;
		height: 36px;
		animation: spin 1s linear infinite;
		margin-bottom: 12px;
	}

	.loader-text {
		color: #007bff;
		font-weight: 600;
		margin: 0;
	}

	@keyframes spin {
		0% {
			transform: rotate(0deg);
		}
		100% {
			transform: rotate(360deg);
		}
	}

	.header-title {
		font-size: 1.5rem;
		margin-bottom: 24px;
		color: #333;
	}

	.input-group {
		display: flex;
		gap: 10px;
		margin-bottom: 24px;
		width: 100%;
	}

	.item-input {
		flex-grow: 1;
		min-width: 0;
		box-sizing: border-box;
		padding: 12px 16px;
		font-size: 16px;
		border: 1px solid #ccc;
		border-radius: 8px;
		outline: none;
		transition: border-color 0.2s;
	}

	.item-input:focus {
		border-color: #007bff;
	}

	.btn-add {
		flex-shrink: 0;
		box-sizing: border-box;
		padding: 12px 24px;
		font-size: 16px;
		font-weight: 600;
		background-color: #007bff;
		color: white;
		border: none;
		border-radius: 8px;
		cursor: pointer;
		transition: background-color 0.2s;
	}

	.btn-add:hover:not(:disabled) {
		background-color: #0056b3;
	}

	.item-list {
		list-style: none;
		padding: 0;
		margin: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	li {
		display: flex;
		align-items: center;
		justify-content: space-between;
		padding: 12px 16px;
		border-radius: 8px;
		background-color: #f9f9f9;
		border: 1px solid #eaeaea;
		transition:
			background-color 0.2s,
			opacity 0.2s;
	}

	.row-label {
		display: flex;
		align-items: center;
		gap: 12px;
		cursor: pointer;
		flex-grow: 1;
		user-select: none;
	}

	.checkbox {
		width: 20px;
		height: 20px;
		cursor: pointer;
		margin: 0;
	}

	.title {
		font-size: 16px;
		color: #333;
		transition: color 0.2s;
	}

	.completed {
		background-color: #f1f1f1;
		border-color: #f1f1f1;
		opacity: 0.7;
	}

	.completed .title {
		text-decoration: line-through;
		color: #888;
	}

	.btn-delete {
		background: transparent;
		border: none;
		color: #ff4d4f;
		font-size: 18px;
		cursor: pointer;
		padding: 8px;
		border-radius: 4px;
		display: flex;
		align-items: center;
		justify-content: center;
		transition: background-color 0.2s;
	}

	.btn-delete:hover:not(:disabled) {
		background-color: #ffe6e6;
	}

	input:disabled,
	button:disabled {
		cursor: not-allowed;
	}

	.list-footer {
		margin-top: 32px;
		padding-top: 16px;
		border-top: 1px dashed #ddd;
		display: flex;
		justify-content: space-between;
		align-items: center;
		font-size: 12px;
		color: #888;
	}

	.footer-id {
		font-family: monospace;
	}

	.btn-copy {
		background: none;
		border: 1px solid #ccc;
		padding: 6px 12px;
		border-radius: 4px;
		font-size: 12px;
		color: #555;
		cursor: pointer;
		transition: all 0.2s;
	}

	.btn-copy:hover {
		background: #e9ecef;
		color: #333;
	}

	.header-content {
		max-width: 600px;
		margin: 0 auto;

		padding: 6px 20px;

		box-sizing: border-box;
		width: 100%;
		display: flex;
		justify-content: space-between;
		align-items: center;

		height: 32px;
	}

	.header-user {
		display: flex;
		align-items: center;
		gap: 8px;
		cursor: pointer;
	}

	.app-header {
		font-family:
			system-ui,
			-apple-system,
			sans-serif;

		border-bottom: 1px solid #eaeaea;
		background-color: #ffffff;
		padding: 12px 20px;
	}

	.header-brand-link {
		text-decoration: none;
		color: inherit;
		display: flex;
		align-items: center;
		gap: 12px;
		border-radius: 6px;
		padding: 2px 4px;
		margin-left: -4px;
		transition: background-color 0.2s;
	}

	.header-brand-link:hover {
		background-color: #f5f5f5;
	}

	.header-brand {
		display: flex;
		align-items: center;
		gap: 12px;
	}

	.logo {
		font-size: 20px;
		line-height: 1;
		display: flex;
		align-items: center;
	}

	.app-title {
		margin: 0 !important;
		font-size: 1.15rem;
		font-weight: 600;
		line-height: 1;
		color: #333;
	}

	.undo-toast {
		position: fixed;
		bottom: 20px; /* Odstęp od dołu ekranu */
		left: 50%;
		transform: translateX(-50%); /* Centrowanie w poziomie */

		background-color: #333; /* Ciemne tło, żeby się odróżniało */
		color: white;
		padding: 12px 20px;
		border-radius: 12px;
		display: flex;
		align-items: center;
		gap: 16px;
		z-index: 9999; /* Musi być nad wszystkim innym */
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.15);
		min-width: 280px;
		justify-content: space-between;

		font-family:
			system-ui,
			-apple-system,
			sans-serif;
	}

	.undo-text {
		font-size: 14px;
	}

	.undo-button {
		background: none;
		border: none;
		color: #4dabf7; /* Jasnoniebieski kolor akcji */
		font-weight: 800;
		cursor: pointer;
		padding: 4px 8px;
		font-size: 13px;
		letter-spacing: 0.5px;
	}

	.undo-button:hover {
		background-color: rgba(255, 255, 255, 0.1);
		border-radius: 4px;
	}

	.header-status {
		display: flex;
		align-items: center;
		gap: 6px;
		font-size: 13px;
		font-weight: 500;
		user-select: none;
	}

	.status-dot {
		width: 10px;
		height: 10px;
		border-radius: 50%;
		display: inline-block;
		transition:
			background-color 0.3s ease,
			box-shadow 0.3s ease;
	}

	.status-dot.connected {
		background-color: #52c41a; /* GREEN */
		box-shadow: 0 0 8px rgba(82, 196, 26, 0.4);
	}

	.status-dot.disconnected {
		background-color: #ff4d4f; /* RED */
		box-shadow: 0 0 8px rgba(255, 77, 79, 0.4);
	}

	.status-text {
		color: #666;
	}
</style>
