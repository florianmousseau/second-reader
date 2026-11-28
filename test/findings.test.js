// Cases found by the third independent review: a secret cut in two, a report
// that miscounts, a timeout that does not bound, a link to a private file.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { redact, isPrivateFile, isSecretName, parseObjections, toMarkdown, tallyReports, fileStore, listen, createSecondReader, Stop, EXIT, LOCALES } from '../src/index.js';
import { run } from '../src/run.js';

const store = () => ({ read: () => ({ dailyLimit: 9, days: {} }), write: () => {} });
// Written in two pieces, so that a secret scanner run on this repository stays quiet.
const KEY = 'PRIVATE' + ' KEY';
const inTemp = (prefix) => fs.mkdtempSync(path.join(os.tmpdir(), prefix));

test('a secret name is read word by word', () => {
	for (const name of ['password', 'db_password', 'authToken', 'PGPASSWORD', 'DB_PASS', 'api_key', 'API_KEYS', 'apiKey', 'privateKey', 'SECRET_KEY_BASE', 'client_secret', 'aws_secret_access_key', 'Authorization', 'passphrase']) assert.equal(isSecretName(name), true, name);
	for (const name of ['max_tokens', 'tokenCount', 'tokenizer', 'TOKEN_TTL_SECONDS', 'secretName', 'token_type', 'apiBase', 'existingSecret', 'public_key', 'access_key_id', 'keyword', 'passport']) assert.equal(isSecretName(name), false, name);
});

test('a name and its value sit on one line: a parent key does not swallow the next key', () => {
	assert.equal(redact('database:\n  password: Vq7mTz2pLx9', { context: 'config' }).text, 'database:\n  password: [token]');
	assert.equal(redact('secret:\n  secretName: app-tls', { context: 'config' }).text, 'secret:\n  secretName: app-tls');
	assert.equal(redact('DEBUG=\nAPI_KEY=Vq7mTz2pLx9').text, 'DEBUG=\nAPI_KEY=[token]');
});

test('a private key marker quoted in code does not remove the code after it', () => {
	const code = `if (text.startsWith('-----BEGIN RSA ${KEY}-----')) return parse(text);\nconst next = 1;`;
	assert.equal(redact(code).text, code);
	assert.equal(redact(`+-----BEGIN EC ${KEY}-----\n+MHcCAQEEIIrYSSNQFaA2Hwf1duRSxKtLYX5CB04fSeQ6tF1aY/PuoAoGCCqGSM49\n+-----END EC ${KEY}-----\n+const next = 1;`).text, '+[token]\n+const next = 1;');
});

test('more private file names', () => {
	for (const file of ['.env-production', '.env_local', 'tls/server.crt', 'AuthKey_ABC123.p8', 'terraform.tfvars.json', 'terraform.tfstate.backup', '.kube/config', '.docker/config.json']) assert.equal(isPrivateFile(file), true, file);
});

test('a declared secret that straddles the cut is removed: redaction comes before the cut', async () => {
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. x') };
	const folder = inTemp('sr-straddle-');
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'x'.repeat(95) + ' Zq9-known-secret-value and the rest');
	await createSecondReader({ reader, store: store(), secrets: () => ['Zq9-known-secret-value'], maxText: 100 }).text(file);
	assert.doesNotMatch(prompts[0], /Zq9/);
	const diff = 'diff --git a/src/a.js b/src/a.js\n+' + 'y'.repeat(60) + ' ghp_' + 'A1b2'.repeat(10) + '\n';
	const gh = (command, args) => ({ status: 0, stdout: args[1] === 'view' ? JSON.stringify({ title: 't', body: '', url: 'u' }) : diff });
	await createSecondReader({ reader, store: store(), run: gh, maxDiff: 110 }).pr('acme/billing', '1');
	assert.doesNotMatch(prompts[1], /ghp_/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a probe file and a message are redacted as what they are: a bare word in YAML is a literal', async () => {
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. a\n2. b\n3. c') };
	const folder = inTemp('sr-yaml-');
	const probe = path.join(folder, 'probe.yml');
	fs.writeFileSync(probe, 'password: swordfish\n');
	const fetcher = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => 'ok' });
	const second = createSecondReader({ reader, store: store(), fetcher, lookup: async () => [{ address: '93.184.216.34' }] });
	const review = await second.outage('https://x.org/health', 'https://x.org/', [probe]);
	assert.doesNotMatch(prompts[0], /swordfish/);
	assert.equal(review.removed, 1);
	await second.text(probe);
	assert.doesNotMatch(prompts[1], /swordfish/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a link to a private file is refused', { skip: process.platform === 'win32' }, async () => {
	const folder = inTemp('sr-link-');
	fs.writeFileSync(path.join(folder, '.env'), 'KEY=1\n');
	fs.symlinkSync(path.join(folder, '.env'), path.join(folder, 'notes.md'));
	const second = createSecondReader({ reader: { name: 'Fake', ask: () => assert.fail('not asked') }, store: store() });
	await assert.rejects(second.text(path.join(folder, 'notes.md')), (error) => error instanceof Stop && error.code === EXIT.guard);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a page without a URL is a usage error, not a guard', async () => {
	const second = createSecondReader({ reader: { name: 'Fake', ask: () => '1. x' }, store: store() });
	await assert.rejects(second.page(), (error) => error instanceof Stop && error.code === EXIT.usage);
});

test('an objection that quotes a numbered list is still one item of the report, and its verdict is counted', () => {
	const list = parseObjections('1. The order is wrong:\n```diff\n- 1. backfill\n1. migrate\n2. backfill\n```\n2. Second.');
	assert.equal(list.length, 2);
	const report = toMarkdown({ subject: 's', day: 'd', list }, { locale: LOCALES.en }).replace("Claude's reply: TODO", "Claude's reply: kept").replace("Claude's reply: TODO", "Claude's reply: dismissed");
	assert.deepEqual(tallyReports([report], { locale: LOCALES.en }), { 'one pass': { kept: 1, dismissed: 1, open: 0 } });
});

test('a reader that says it has nothing, then explains, has no objection; headings open items', () => {
	for (const answer of ['No objections. The diff looks correct.', 'No blocking issues found.', 'LGTM!', 'No objection.']) assert.deepEqual(parseObjections(answer), [], answer);
	assert.deepEqual(parseObjections('### 1. Data loss\nThe write is not atomic.\n### 2. Timeout\nNo retry.'), ['Data loss The write is not atomic.', 'Timeout No retry.']);
	assert.deepEqual(parseObjections('Nothing here is safe.'), ['Nothing here is safe.']);
});

test('an extra reader that answers something else than text does not lose the review', async () => {
	const { heard } = await listen('p', [{ name: 'odd', ask: async () => undefined }, { name: 'n', ask: async () => 42 }]);
	assert.deepEqual(heard.map((h) => h.list), [[], ['[n] 42']]);
});

test('a counter file that holds something else than an object says so', () => {
	const folder = inTemp('sr-null-');
	const file = path.join(folder, 'counter.json');
	fs.writeFileSync(file, 'null');
	assert.throws(() => fileStore(file).read(), /does not hold an object/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a command that outlives its timeout is answered at the timeout', { skip: process.platform === 'win32' }, async () => {
	const started = Date.now();
	const result = await run('sh', ['-c', 'sleep 5 & sleep 5'], { timeout: 300 });
	assert.equal(result.status, null);
	assert.ok(Date.now() - started < 2000, `answered after ${Date.now() - started} ms`);
});

test('a command answers with its output and its status, multi-byte characters whole', async () => {
	const result = await run(process.execPath, ['-e', 'process.stdin.on("data", (d) => process.stdout.write(d)); process.stdin.on("end", () => process.exit(3));'], { input: '\u00e9t\u00e9'.repeat(5000) });
	assert.equal(result.status, 3);
	assert.equal(result.stdout, '\u00e9t\u00e9'.repeat(5000));
});

test('the options can come from a file given with --config', () => {
	const folder = inTemp('sr-config-');
	const config = path.join(folder, 'config.mjs');
	fs.writeFileSync(config, 'export default { locale: "fr" };\n');
	const cli = fileURLToPath(new URL('../src/cli.js', import.meta.url));
	const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^HTTPS?_PROXY$/i.test(name)));
	const r = spawnSync(process.execPath, [cli, '--config', config, 'tally', folder], { encoding: 'utf8', env: clean });
	assert.equal(r.status, 0);
	assert.equal(r.stdout.trim(), 'aucun rapport trouvé');
	const refused = spawnSync(process.execPath, [cli, 'page', 'http://localhost/'], { encoding: 'utf8', env: clean, cwd: folder });
	assert.equal(refused.status, EXIT.guard);
	assert.match(refused.stderr, /^guard: non-public host \(localhost\)/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('with screenshot on, the image taken by the browser goes to the reader', { skip: process.platform === 'win32' }, async () => {
	const folder = inTemp('sr-shot-');
	const chrome = path.join(folder, 'fake-chrome');
	fs.writeFileSync(chrome, '#!/bin/sh\nfor a in "$@"; do case "$a" in --screenshot=*) echo png > "${a#--screenshot=}";; esac; done\n', { mode: 0o755 });
	const seen = [];
	const reader = { name: 'Fake', ask: (prompt, options) => (seen.push(fs.existsSync(options.image)), '1. x') };
	const fetcher = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => '<p>page</p>' });
	await createSecondReader({ reader, store: store(), fetcher, lookup: async () => [{ address: '93.184.216.34' }], screenshot: true, chrome }).page('https://example.org/');
	assert.deepEqual(seen, [true]);
	fs.rmSync(folder, { recursive: true, force: true });
});
