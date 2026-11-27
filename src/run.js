// Running the tools the readings rely on: `gh`, `git`, `codex`.

import { spawn, spawnSync } from 'node:child_process';

/** Run a command and wait for it. Returns `{ status, stdout, stderr }`, as `spawnSync` does. */
export const runSync = (command, args, options = {}) => spawnSync(command, args, { encoding: 'utf8', shell: process.platform === 'win32', ...options });

/** Run a command without blocking the event loop. Resolves like `runSync`; `input` goes to stdin. */
export function run(command, args, { input, timeout, ...options } = {}) {
	return new Promise((resolve) => {
		const child = spawn(command, args, { shell: process.platform === 'win32', ...options });
		let stdout = '';
		let stderr = '';
		// At the timeout the answer is given at once: a grandchild that keeps the pipes open cannot hold it.
		const timer = timeout
			? setTimeout(() => {
					child.kill();
					child.stdout?.destroy();
					child.stderr?.destroy();
					resolve({ status: null, signal: 'SIGTERM', stdout, stderr });
				}, timeout)
			: null;
		child.stdout?.setEncoding('utf8').on('data', (chunk) => (stdout += chunk));
		child.stderr?.setEncoding('utf8').on('data', (chunk) => (stderr += chunk));
		child.stdin?.on('error', () => {});
		child.on('error', (error) => (clearTimeout(timer), resolve({ status: null, error, stdout, stderr })));
		child.on('close', (status, signal) => (clearTimeout(timer), resolve({ status, signal, stdout, stderr })));
		child.stdin?.end(input ?? '');
	});
}
