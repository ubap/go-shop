import { execSync } from 'node:child_process';
import { defineConfig } from 'vitest/config';
import { playwright } from '@vitest/browser-playwright';
import adapter from '@sveltejs/adapter-static';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

function gitInfo(args: string, fallback: string): string {
	try {
		return execSync(`git ${args}`, { encoding: 'utf-8' }).trim();
	} catch {
		return fallback;
	}
}

const buildCommitHash = gitInfo('rev-parse --short HEAD', 'dev');
const buildCommitDate = gitInfo('show -s --format=%ci HEAD', 'unknown');

export default defineConfig({
	plugins: [
		sveltekit({
			preprocess: vitePreprocess(),
			adapter: adapter({
				pages: '../backend/dist',
				assets: '../backend/dist',
				fallback: 'index.html',
				precompress: false,
				strict: true
			}),
			serviceWorker: {
				register: false
			}
		})
	],

	define: {
		__BUILD_COMMIT_HASH__: JSON.stringify(buildCommitHash),
		__BUILD_COMMIT_DATE__: JSON.stringify(buildCommitDate)
	},

	test: {
		expect: { requireAssertions: true },

		projects: [
			{
				extends: './vite.config.ts',

				test: {
					name: 'client',
					fileParallelism: false,

					browser: {
						enabled: true,
						provider: playwright(),
						instances: [{ browser: 'chromium', headless: true }]
					},

					include: ['src/**/*.svelte.{test,spec}.{js,ts}'],
					exclude: ['src/lib/server/**']
				}
			},

			{
				extends: './vite.config.ts',

				test: {
					name: 'server',
					environment: 'node',
					include: ['src/**/*.{test,spec}.{js,ts}'],
					exclude: ['src/**/*.svelte.{test,spec}.{js,ts}']
				}
			}
		]
	}
});
