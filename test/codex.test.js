import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { codexState, judgeQuota, sessionExpired, readQuota, askCodex, minimalEnv } from '../src/index.js';

test('Codex absent says absent, signed out says signed-out, signed in says ok', () => {
	const absent = () => ({ error: new Error('ENOENT'), status: null });
	assert.equal(codexState({ run: absent }).state, 'absent');
	const signedOut = (_, args) => ({ status: args[0] === 'login' ? 1 : 0 });
	assert.equal(codexState({ run: signedOut }).state, 'signed-out');
	assert.equal(codexState({ run: () => ({ status: 0 }) }).state, 'ok');
});

test('Codex only gets the minimal environment, never a token', () => {
	const kept = minimalEnv({ PATH: '/bin', HOME: '/root', CLOUDFLARE_API_TOKEN: 'x', VAULT_KEY: 'y', GH_TOKEN: 'z' });
	assert.deepEqual(Object.keys(kept).sort(), ['HOME', 'PATH']);
});

test('the account quota cuts at the ceiling; unreadable, the daily count bounds alone', () => {
	const quota = (fiveHours, week, extra = {}) => ({ rateLimits: { primary: { usedPercent: fiveHours }, secondary: { usedPercent: week }, ...extra } });
	assert.deepEqual(judgeQuota(quota(0, 1), 90), { read: true, fiveHours: 0, week: 1, ceiling: 90, left: true });
	assert.equal(judgeQuota(quota(90, 0), 90).left, false);
	assert.equal(judgeQuota(quota(0, 90), 90).left, false);
	assert.equal(judgeQuota(quota(0, 0, { rateLimitReachedType: 'primary' }), 90).left, false);
	assert.equal(judgeQuota(quota(0, 0, { spendControlReached: true }), 90).left, false);
	for (const unreadable of [null, {}, { rateLimits: { primary: {} } }]) assert.deepEqual(judgeQuota(unreadable, 90), { read: false, left: true });
});

/** A fake `codex app-server`: answers `initialize`, then the quota read when `answers`. */
function fakeAppServer({ answers = true, refusal = null } = {}) {
	return (command, args) => {
		assert.equal(command, 'codex');
		assert.deepEqual(args, ['app-server']);
		const p = new EventEmitter();
		p.stdout = new EventEmitter();
		p.kill = () => true;
		p.stdin = {
			write: (line) => {
				const message = JSON.parse(line);
				if (message.id === 1) setImmediate(() => p.stdout.emit('data', JSON.stringify({ id: 1, result: {} }) + '\n'));
				if (message.id === 2 && refusal) setImmediate(() => p.stdout.emit('data', JSON.stringify({ id: 2, error: { code: -32603, message: refusal } }) + '\n'));
				else if (message.id === 2 && answers) setImmediate(() => p.stdout.emit('data', 'noise\n' + JSON.stringify({ id: 2, result: { rateLimits: { primary: { usedPercent: 3 }, secondary: { usedPercent: 7 } } } }) + '\n'));
			}
		};
		return p;
	};
}

test('the quota is read through the app-server handshake, without a model call', async () => {
	const response = await readQuota({ launch: fakeAppServer() });
	assert.equal(judgeQuota(response, 90).week, 7);
	assert.equal(await readQuota({ launch: fakeAppServer({ answers: false }), timeoutMs: 50 }), null, 'silent: null at the timeout, never a hang');
});

test('a session whose refresh token was already used says expired', async () => {
	const dead = 'failed to fetch codex rate limits: GET https://chatgpt.com/backend-api/wham/usage failed: 401 Unauthorized; body={"error":{"code":"token_expired"}}';
	const response = await readQuota({ launch: fakeAppServer({ refusal: dead }) });
	assert.equal(sessionExpired(response), true);
	assert.equal(sessionExpired(null), false, 'a silent quota is not a dead session');
	assert.equal(sessionExpired({ error: 'rate limit backend unavailable' }), false);
});

test('Codex is asked in a read-only sandbox, on stdin, without the shell environment', async () => {
	const calls = [];
	const run = (command, args, options) => (calls.push({ command, args, options }), { status: 0, stdout: '1. An objection.' });
	assert.equal(await askCodex('the prompt', { image: '/tmp/page.png', run }), '1. An objection.');
	const [{ command, args, options }] = calls;
	assert.equal(command, 'codex');
	assert.deepEqual(args.slice(0, 5), ['exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only']);
	assert.deepEqual(args.slice(-4), ['-i', '/tmp/page.png', '--', '-']);
	assert.equal(options.input, 'the prompt');
	assert.ok(!Object.keys(options.env).some((name) => /TOKEN|KEY|SECRET/.test(name)));
	await assert.rejects(askCodex('p', { run: async () => ({ status: 1, stderr: 'not signed in' }) }), /codex exec exits with 1: not signed in/);
});
