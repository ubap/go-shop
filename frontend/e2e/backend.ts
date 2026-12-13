import { spawn, type ChildProcess } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import net from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';

const BACKEND_BINARY = path.resolve(process.cwd(), '../backend/target/goShop');

export interface Backend {
	baseUrl: string;
	stop: () => Promise<void>;
	restart: () => Promise<void>;
	cleanup: () => Promise<void>;
}

function getFreePort(): Promise<number> {
	return new Promise((resolve, reject) => {
		const srv = net.createServer();
		srv.on('error', reject);
		srv.listen(0, '127.0.0.1', () => {
			const address = srv.address();
			if (!address || typeof address === 'string') {
				srv.close(() => reject(new Error('Failed to allocate a free TCP port')));
				return;
			}
			const { port } = address;
			srv.close((err) => (err ? reject(err) : resolve(port)));
		});
	});
}

async function waitForHttpReady(url: string, timeoutMs = 5000): Promise<void> {
	const deadline = Date.now() + timeoutMs;
	let lastErr: unknown;

	while (Date.now() < deadline) {
		try {
			const res = await fetch(url);
			if (res.ok) return;
			lastErr = new Error(`HTTP ${res.status}`);
		} catch (err) {
			lastErr = err;
		}
		await new Promise((r) => setTimeout(r, 50));
	}

	throw new Error(`Backend did not become ready at ${url}: ${String(lastErr)}`);
}

async function spawnBackend(port: number, dataDir: string): Promise<() => Promise<void>> {
	if (!existsSync(BACKEND_BINARY)) {
		throw new Error(`Backend binary not found at ${BACKEND_BINARY}. Run "make build" first.`);
	}

	const logs: string[] = [];
	const proc: ChildProcess = spawn(BACKEND_BINARY, ['-p', String(port)], {
		cwd: dataDir,
		stdio: ['ignore', 'pipe', 'pipe']
	});

	proc.stdout?.on('data', (chunk) => logs.push(String(chunk)));
	proc.stderr?.on('data', (chunk) => logs.push(String(chunk)));

	let exited = false;
	const exitPromise = new Promise<void>((resolve) => {
		proc.once('exit', () => {
			exited = true;
			resolve();
		});
	});

	const stop = async () => {
		if (exited) return;
		proc.kill('SIGTERM');
		await Promise.race([
			exitPromise,
			new Promise<void>((resolve) => {
				setTimeout(() => {
					if (!exited) proc.kill('SIGKILL');
					resolve();
				}, 2000);
			})
		]);
		await exitPromise;
	};

	try {
		await waitForHttpReady(`http://127.0.0.1:${port}/`);
	} catch (err) {
		await stop();
		throw new Error(`${String(err)}\nBackend logs:\n${logs.join('')}`);
	}

	return stop;
}

export async function startBackend(): Promise<Backend> {
	const dataDir = mkdtempSync(path.join(tmpdir(), 'goshop-e2e-'));
	try {
		const port = await getFreePort();
		let stopCurrent = await spawnBackend(port, dataDir);
		return {
			baseUrl: `http://127.0.0.1:${port}`,
			stop: () => stopCurrent(),
			restart: async () => {
				await stopCurrent();
				stopCurrent = await spawnBackend(port, dataDir);
			},
			cleanup: async () => {
				try {
					await stopCurrent();
				} finally {
					rmSync(dataDir, { recursive: true, force: true });
				}
			}
		};
	} catch (err) {
		rmSync(dataDir, { recursive: true, force: true });
		throw err;
	}
}
