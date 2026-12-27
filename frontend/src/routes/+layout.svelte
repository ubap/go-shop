<script lang="ts">
	let { children } = $props();
</script>

{@render children()}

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
