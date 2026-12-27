<script lang="ts">
	interface Props {
		visible: boolean;
	}

	let { visible }: Props = $props();
</script>

{#if visible}
	<div class="offline-banner" role="status" aria-live="polite">
		No internet connection — changes are saved locally
	</div>
{/if}

<style>
	.offline-banner {
		background-color: #fff3cd;
		color: #664d03;
		border-bottom: 1px solid #ffecb5;
		font-size: 13px;
		font-weight: 500;
		text-align: center;
		padding: 6px 12px;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
	}
</style>
