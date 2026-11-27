// The Codex CLI as a second reader: `codex exec`, in an empty folder, read-only
// sandbox, without the shell's environment. Its account quota is read without
// a model call, through `codex app-server`.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { run as runAsync, runSync } from '../run.js';

const CALL_TIMEOUT_MS = 10 * 60_000;
const QUOTA_TIMEOUT_MS = 45_000;

/** The minimal environment Codex gets: nothing else of the shell goes with it, no token. */
export function minimalEnv(env = process.env) {
	const kept = ['PATH', 'HOME', 'USERPROFILE', 'APPDATA', 'SYSTEMROOT', 'TEMP', 'TMP', 'LANG', 'CODEX_HOME', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE'];
	return Object.fromEntries(kept.filter((n) => env[n]).map((n) => [n, env[n]]));
}

/** True when the `codex` command answers. */
export function codexInstalled(run = runSync) {
	const version = run('codex', ['--version']);
	return !(version.error || version.status === null);
}

/** True when `codex login status` says a session file is there. It does not prove the session is alive: see `sessionExpired`. */
export const codexSignedIn = (run = runSync) => run('codex', ['login', 'status']).status === 0;

/** `ok` when Codex is installed AND signed in; else `absent` or `signed-out`. */
export function codexState({ run = runSync } = {}) {
	if (!codexInstalled(run)) return { state: 'absent' };
	return { state: codexSignedIn(run) ? 'ok' : 'signed-out' };
}

/**
 * Judge the quota returned by `account/rateLimits/read` against a ceiling, in percent.
 * Unreadable: `read` false, and `left` true unless the account itself says a
 * limit is reached; the daily count then bounds alone.
 */
export function judgeQuota(response, ceiling) {
	const limits = response?.rateLimits;
	const fiveHours = limits?.primary?.usedPercent;
	const week = limits?.secondary?.usedPercent;
	const flagged = Boolean(limits?.rateLimitReachedType) || limits?.spendControlReached === true;
	if (typeof fiveHours !== 'number' || typeof week !== 'number') return { read: false, left: !flagged };
	const reached = fiveHours >= ceiling || week >= ceiling || flagged;
	return { read: true, fiveHours, week, ceiling, left: !reached };
}

/**
 * True when app-server says the session is dead. `codex login status` only reads
 * the PRESENCE of the session file: a copied session whose refresh token was
 * already used elsewhere passed as signed in, and the next call spent a slot
 * of the daily count on a 401.
 */
export function sessionExpired(response) {
	return /401|token_expired|refresh token|sign in again/i.test(response?.error ?? '');
}

/**
 * Read the account quota through `codex app-server`, without a model call.
 * Returns null when nothing answers, `{ error }` when the account refuses.
 */
export function readQuota({ launch = spawn, timeoutMs = QUOTA_TIMEOUT_MS } = {}) {
	return new Promise((resolve) => {
		let done = false;
		let buffer = '';
		const p = launch('codex', ['app-server'], { shell: process.platform === 'win32', env: minimalEnv(), stdio: ['pipe', 'pipe', 'ignore'] });
		const finish = (value) => {
			if (done) return;
			done = true;
			clearTimeout(timer);
			p.kill();
			resolve(value);
		};
		const timer = setTimeout(() => finish(null), timeoutMs);
		const send = (message) => p.stdin.write(JSON.stringify(message) + '\n');
		p.stdin.on?.('error', () => finish(null));
		p.on('error', () => finish(null));
		p.on('exit', () => finish(null));
		p.stdout.on('data', (chunk) => {
			buffer += chunk;
			let end;
			while ((end = buffer.indexOf('\n')) >= 0) {
				const line = buffer.slice(0, end);
				buffer = buffer.slice(end + 1);
				let message;
				try {
					message = JSON.parse(line);
				} catch {
					continue;
				}
				if (message.id === 1) {
					send({ method: 'initialized' });
					send({ id: 2, method: 'account/rateLimits/read' });
				} else if (message.id === 2) finish(message.result ?? (message.error ? { error: String(message.error.message ?? '') } : null));
			}
		});
		send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'second-reader', version: '1' } } });
	});
}

/**
 * Ask Codex one prompt. It runs in `cwd` (an empty temporary folder by default),
 * read-only, and answers in a file. `image` attaches a screenshot. `run` may
 * answer at once or with a promise; by default it does not block the event loop.
 */
export async function askCodex(prompt, { image, cwd, timeoutMs = CALL_TIMEOUT_MS, run = runAsync } = {}) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'second-reader-'));
	try {
		const answer = path.join(folder, 'answer.md');
		const args = ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--color', 'never', '-o', answer];
		if (image) args.push('-i', image);
		args.push('--', '-');
		const r = await run('codex', args, { cwd: cwd ?? folder, input: prompt, env: minimalEnv(), timeout: timeoutMs });
		if (r.status !== 0) throw new Error(`codex exec exits with ${r.status ?? r.signal ?? r.error?.code}${r.stderr ? `: ${String(r.stderr).trim().slice(-300)}` : ''}`);
		return fs.existsSync(answer) ? fs.readFileSync(answer, 'utf8') : r.stdout;
	} finally {
		fs.rmSync(folder, { recursive: true, force: true });
	}
}

/**
 * The Codex CLI as a reader. A reader of another vendor only needs `name` and
 * `ask(prompt, options)`; `state`, `quota`, `judge` and `expired` are optional.
 */
export const codexReader = () => ({
	name: 'Codex',
	readsFiles: process.platform !== 'win32',
	state: codexState,
	quota: readQuota,
	judge: judgeQuota,
	expired: sessionExpired,
	ask: askCodex
});
