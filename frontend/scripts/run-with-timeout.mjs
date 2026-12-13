import { spawn } from 'node:child_process';

const [secondsArg, command, ...args] = process.argv.slice(2);
const seconds = Number(secondsArg);

if (!Number.isFinite(seconds) || seconds <= 0 || !command) {
	console.error('Usage: node scripts/run-with-timeout.mjs <seconds> <command> [...args]');
	process.exit(2);
}

const child = spawn(command, args, {
	stdio: 'inherit',
	detached: true
});

let timedOut = false;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let killTimer;

/** @param {NodeJS.Signals} signal */
function killGroup(signal) {
	if (child.pid === undefined) return;
	try {
		process.kill(-child.pid, signal);
	} catch {
		// Process group may have already exited.
	}
}

function clearTimers() {
	clearTimeout(timeoutTimer);
	if (killTimer !== undefined) {
		clearTimeout(killTimer);
		killTimer = undefined;
	}
}

const timeoutTimer = setTimeout(() => {
	timedOut = true;
	const fullCommand = [command, ...args].join(' ');
	console.error(`[timeout] Command "${fullCommand}" exceeded ${seconds}s, terminating...`);
	killGroup('SIGTERM');
	killTimer = setTimeout(() => {
		killGroup('SIGKILL');
	}, 5000);
	killTimer.unref();
}, seconds * 1000);

process.on('SIGINT', () => killGroup('SIGINT'));
process.on('SIGTERM', () => killGroup('SIGTERM'));

child.on('error', (err) => {
	clearTimers();
	console.error(err);
	process.exit(1);
});

child.on('exit', (code, signal) => {
	clearTimers();
	if (timedOut) {
		process.exit(124);
	}
	process.exit(code ?? (signal ? 1 : 0));
});
