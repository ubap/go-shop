<script lang="ts">
	interface Props {
		visible: boolean;
		onReload: () => void;
		onDismiss: () => void;
	}

	let { visible, onReload, onDismiss }: Props = $props();
</script>

{#if visible}
	<div class="update-toast" role="status" aria-live="polite">
		<span class="update-text">New version available</span>
		<div class="update-actions">
			<button type="button" class="btn-reload" onclick={onReload}>Reload</button>
			<button type="button" class="btn-dismiss" onclick={onDismiss}>Dismiss</button>
		</div>
	</div>
{/if}

<style>
	.update-toast {
		position: fixed;
		bottom: 20px;
		left: 50%;
		transform: translateX(-50%);
		background-color: #222;
		color: #fff;
		padding: 12px 16px;
		border-radius: 12px;
		display: flex;
		align-items: center;
		justify-content: space-between;
		gap: 16px;
		z-index: 9998;
		box-shadow: 0 4px 12px rgba(0, 0, 0, 0.2);
		max-width: calc(100vw - 32px);
		box-sizing: border-box;
		font-family:
			system-ui,
			-apple-system,
			sans-serif;
	}

	.update-text {
		font-size: 14px;
		white-space: nowrap;
	}

	.update-actions {
		display: flex;
		align-items: center;
		gap: 8px;
	}

	.btn-reload,
	.btn-dismiss {
		background: none;
		border: none;
		cursor: pointer;
		padding: 4px 8px;
		border-radius: 4px;
		font-size: 13px;
		font-weight: 700;
	}

	.btn-reload {
		color: #4dabf7;
	}

	.btn-reload:hover {
		background-color: rgba(77, 171, 247, 0.15);
	}

	.btn-dismiss {
		color: #ccc;
	}

	.btn-dismiss:hover {
		background-color: rgba(255, 255, 255, 0.1);
	}
</style>
