<script lang="ts">
	import { goto } from '$app/navigation';
	import { resolve } from '$app/paths';
	import {
		extractBasketIdFromInput,
		getAutoOpenBasketId,
		getLastBasketId,
		getRecentBasketSummary,
		isPwaSessionActive,
		isStandaloneDisplayMode,
		loadRecentBaskets,
		markPwaSessionActive,
		removeRecentBasket,
		type RecentBasket,
		type RecentBasketSummary
	} from '#lib/recentBaskets.ts';
	import { generateUUID } from '#lib/uuid.ts';

	interface RecentBasketView extends RecentBasket, RecentBasketSummary {}

	function readRecentBaskets(): RecentBasketView[] {
		return loadRecentBaskets().map((basket) => ({
			...basket,
			...getRecentBasketSummary(basket.id)
		}));
	}

	let recentBaskets = $state<RecentBasketView[]>([]);
	let openInput = $state('');
	let openError = $state('');

	$effect(() => {
		const autoOpenId = getAutoOpenBasketId(window.location.search, getLastBasketId(), {
			standalone: isStandaloneDisplayMode(),
			sessionActive: isPwaSessionActive()
		});
		markPwaSessionActive();
		if (autoOpenId) {
			goto(resolve('/basket/[id]', { id: autoOpenId }), { replaceState: true });
			return;
		}
		recentBaskets = readRecentBaskets();
	});

	function createNewBasket() {
		const uniqueId = generateUUID();
		goto(resolve('/basket/[id]', { id: uniqueId }));
	}

	function handleRemoveRecent(basketId: string) {
		removeRecentBasket(basketId);
		recentBaskets = readRecentBaskets();
	}

	function handleOpenShared(event: SubmitEvent) {
		event.preventDefault();
		const basketId = extractBasketIdFromInput(openInput);
		if (!basketId) {
			openError = 'Enter a valid basket URL or ID';
			return;
		}
		openError = '';
		goto(resolve('/basket/[id]', { id: basketId }));
	}

	function formatItemCount(count: number): string {
		return count === 1 ? '1 item' : `${count} items`;
	}
</script>

<div class="landing-container">
	<div class="main-content">
		<h1 class="title">Shopping List</h1>
		<p class="subtitle">
			Create a private basket and share the URL with others to collaborate in real-time.
		</p>

		<button type="button" class="btn-create" onclick={createNewBasket}> Create New Basket </button>

		{#if recentBaskets.length > 0}
			<section class="recent-section" aria-labelledby="recent-baskets-heading">
				<h2 id="recent-baskets-heading" class="section-heading">Recent Baskets</h2>
				<ul class="recent-list">
					{#each recentBaskets as basket (basket.id)}
						<li class="recent-item">
							<a class="recent-link" href={resolve('/basket/[id]', { id: basket.id })}>
								<span class="recent-preview">
									{#if basket.preview.length > 0}
										{basket.preview.join(', ')}
									{:else}
										Empty basket
									{/if}
								</span>
								<span class="recent-meta">
									<span>{formatItemCount(basket.itemCount)}</span>
									<span class="recent-id">{basket.id.slice(0, 8)}</span>
								</span>
							</a>
							<button
								type="button"
								class="btn-remove-recent"
								aria-label={`Remove basket ${basket.id}`}
								onclick={() => handleRemoveRecent(basket.id)}
							>
								✕
							</button>
						</li>
					{/each}
				</ul>
			</section>
		{/if}

		<section class="open-section" aria-labelledby="open-shared-heading">
			<h2 id="open-shared-heading" class="section-heading">Open Shared Basket</h2>
			<form class="open-form" onsubmit={handleOpenShared}>
				<input
					class="open-input"
					type="text"
					autocomplete="off"
					placeholder="Paste basket link or ID..."
					bind:value={openInput}
					oninput={() => {
						if (openError) openError = '';
					}}
				/>
				<button type="submit" class="btn-open">Open</button>
			</form>
			{#if openError}
				<p class="open-error" role="alert">{openError}</p>
			{/if}
		</section>
	</div>

	<a
		class="source-link"
		href="https://github.com/ubap/go-shop"
		target="_blank"
		rel="noopener noreferrer"
	>
		<svg
			viewBox="0 0 24 24"
			width="20"
			height="20"
			stroke="currentColor"
			stroke-width="2"
			fill="none"
			stroke-linecap="round"
			stroke-linejoin="round"
			class="github-icon"
		>
			<path
				d="M9 19c-5 1.5-5-2.5-7-3m14 6v-3.87a3.37 3.37 0 0 0-.94-2.61c3.14-.35 6.44-1.54 6.44-7A5.44 5.44 0 0 0 20 4.77 5.07 5.07 0 0 0 19.91 1S18.73.65 16 2.48a13.38 13.38 0 0 0-7 0C6.27.65 5.09 1 5.09 1A5.07 5.07 0 0 0 5 4.77a5.44 5.44 0 0 0-1.5 3.78c0 5.42 3.3 6.61 6.44 7A3.37 3.37 0 0 0 9 18.13V22"
			></path>
		</svg>
		View Source Code
	</a>
</div>

<style>
	.landing-container {
		max-width: 600px;
		margin: 0 auto;
		padding: 40px 20px;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
		box-sizing: border-box;
		text-align: center;
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: space-between;
		min-height: 80vh;
	}

	.main-content {
		display: flex;
		flex-direction: column;
		align-items: center;
		justify-content: center;
		flex-grow: 1;
		width: 100%;
	}

	.title {
		font-size: 2.5rem;
		margin-bottom: 16px;
		color: #333;
		font-weight: 800;
		margin-top: 0;
	}

	.subtitle {
		font-size: 1.1rem;
		color: #666;
		margin-bottom: 32px;
		line-height: 1.5;
		max-width: 400px;
	}

	.btn-create {
		padding: 16px 32px;
		font-size: 1.2rem;
		font-weight: 600;
		background-color: #007bff;
		color: white;
		border: none;
		border-radius: 8px;
		cursor: pointer;
		transition:
			background-color 0.2s,
			transform 0.1s;
		box-shadow: 0 4px 12px rgba(0, 123, 255, 0.2);
	}

	.btn-create:hover {
		background-color: #0056b3;
	}

	.btn-create:active {
		transform: translateY(2px);
	}

	.recent-section,
	.open-section {
		width: 100%;
		max-width: 440px;
		margin-top: 32px;
		text-align: left;
	}

	.section-heading {
		font-size: 0.9rem;
		font-weight: 700;
		text-transform: uppercase;
		letter-spacing: 0.04em;
		color: #666;
		margin: 0 0 12px;
	}

	.recent-list {
		list-style: none;
		margin: 0;
		padding: 0;
		display: flex;
		flex-direction: column;
		gap: 8px;
	}

	.recent-item {
		display: flex;
		align-items: center;
		justify-content: space-between;
		background-color: #f9f9f9;
		border: 1px solid #eaeaea;
		border-radius: 8px;
		transition: background-color 0.2s;
	}

	.recent-item:hover {
		background-color: #f1f5f9;
	}

	.recent-link {
		flex-grow: 1;
		min-width: 0;
		padding: 12px 14px;
		text-decoration: none;
		color: inherit;
		display: flex;
		flex-direction: column;
		gap: 4px;
	}

	.recent-preview {
		font-size: 0.95rem;
		font-weight: 600;
		color: #333;
		white-space: nowrap;
		overflow: hidden;
		text-overflow: ellipsis;
	}

	.recent-meta {
		display: flex;
		align-items: center;
		gap: 10px;
		font-size: 0.8rem;
		color: #777;
	}

	.recent-id {
		font-family: monospace;
	}

	.btn-remove-recent {
		background: transparent;
		border: none;
		color: #999;
		font-size: 16px;
		cursor: pointer;
		padding: 10px 14px;
		border-radius: 6px;
		transition:
			color 0.2s,
			background-color 0.2s;
	}

	.btn-remove-recent:hover {
		color: #ff4d4f;
		background-color: #ffe6e6;
	}

	.open-form {
		display: flex;
		gap: 8px;
		width: 100%;
	}

	.open-input {
		flex-grow: 1;
		min-width: 0;
		padding: 10px 14px;
		font-size: 15px;
		border: 1px solid #ccc;
		border-radius: 8px;
		outline: none;
		transition: border-color 0.2s;
	}

	.open-input:focus {
		border-color: #007bff;
	}

	.btn-open {
		flex-shrink: 0;
		padding: 10px 18px;
		font-size: 15px;
		font-weight: 600;
		background-color: #ffffff;
		color: #007bff;
		border: 1px solid #007bff;
		border-radius: 8px;
		cursor: pointer;
		transition:
			background-color 0.2s,
			color 0.2s;
	}

	.btn-open:hover {
		background-color: #007bff;
		color: #ffffff;
	}

	.open-error {
		margin: 8px 0 0;
		font-size: 0.85rem;
		color: #d93025;
	}

	.source-link {
		display: flex;
		align-items: center;
		gap: 8px;
		color: #888;
		text-decoration: none;
		font-size: 0.95rem;
		font-weight: 500;
		padding: 12px;
		border-radius: 6px;
		transition:
			color 0.2s,
			background-color 0.2s;
		margin-top: 40px;
	}

	.source-link:hover {
		color: #333;
		background-color: #f5f5f5;
	}
</style>
