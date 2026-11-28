// Cases found by an independent review before the first release. Each one
// leaked, crashed or lied before its fix.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { redact, filterDiff, isPrivateFile, refuseUrl, parseObjections, sameObjection, visibleText, readPage, fileStore, judgeQuota, tallyReports, createSecondReader, Stop, EXIT, LOCALES } from '../src/index.js';
import { refuseResolvedUrl, isPrivateAddress } from '../src/url.js';
import { parseArgs } from '../src/cli.js';

const masked = (text, options) => redact(text, options).text;
// Written in two pieces, so that a secret scanner run on this repository stays quiet.
const KEY = 'PRIVATE' + ' KEY';

test('an unquoted password that only looks like a word or a path is removed', () => {
	assert.equal(masked('DB_PASSWORD=correcthorsebattery'), 'DB_PASSWORD=[token]');
	assert.equal(masked('export API_TOKEN=abcd'), 'export API_TOKEN=[token]');
	assert.equal(masked('password: changeme!2024'), 'password: [token]');
	assert.equal(masked('DB_PASSWORD=Tr0ub4dor' + '.Horse99'), 'DB_PASSWORD=[token]');
	assert.equal(masked('password: correcthorsebattery'), 'password: [token]');
	assert.equal(masked('API_TOKEN=$OTHER_TOKEN'), 'API_TOKEN=$OTHER_TOKEN', 'a reference to another variable is not a value');
});

test('a quoted secret is removed up to its closing quote, short or with spaces and commas', () => {
	assert.equal(masked('password = "my long pass phrase"'), 'password = "[token]"');
	assert.equal(masked('password="abc,defghijklmnop"'), 'password="[token]"');
	assert.equal(masked('password: "hunter2"'), 'password: "[token]"');
	assert.equal(masked("passphrase: 'open sesame'"), "passphrase: '[token]'");
	assert.equal(masked('"client_secret": "s3cr3t-value"'), '"client_secret": "[token]"');
	assert.equal(masked('token: ""'), 'token: ""');
});

test('authorization schemes, URL passwords and more token shapes are removed', () => {
	assert.equal(masked('Authorization: Bearer abcdef1234567890abcdef'), 'Authorization: Bearer [token]');
	assert.equal(masked('Authorization: Basic dXNlcjpwYXNzd29yZA=='), 'Authorization: Basic [token]');
	assert.equal(masked('DATABASE_URL=postgres://admin:S3cretPass99@db.internal:5432/app'), 'DATABASE_URL=postgres://admin:[token]@db.internal:5432/app');
	const shapes = ['sk_live_' + 'a1'.repeat(12), 'ASIA' + 'A1'.repeat(8), 'AIza' + 'b'.repeat(35), 'npm_' + 'c'.repeat(36), 'glpat-' + 'abcdefghij0123456789', 'xoxs-1234567890-abcdef', 'xapp-1-A0123456789-abcdef'];
	for (const shape of shapes) assert.equal(masked(`value ${shape} end`), 'value [token] end', shape);
});

test('a private key is removed even when the text is cut before its last line', () => {
	assert.equal(masked(`-----BEGIN PGP ${KEY} BLOCK-----\nabc\n-----END PGP ${KEY} BLOCK-----\nafter`), '[token]\nafter');
	assert.equal(masked(`before\n-----BEGIN RSA ${KEY}-----\nMIIEvQ\nIBADAN`), 'before\n[token]');
});

test('known secret values: the longest first, no empty value, no mark inside a mark', () => {
	assert.equal(masked('abcdef', { secrets: ['abc', 'abcdef'] }), '[token]');
	assert.equal(masked('abc', { secrets: [''] }), 'abc');
	assert.equal(masked('hunter2x and token', { secrets: ['hunter2x', 'token'] }), '[token] and [token]');
	assert.equal(masked('a.b*c', { secrets: ['a.b*c'] }), '[token]');
	assert.equal(redact('x secretvalue y secretvalue', { secrets: ['secretvalue'] }).removed, 2);
});

test('a token is not mistaken for a phone number', () => {
	assert.equal(masked('id abcdefghij-0123456789'), 'id abcdefghij-0123456789');
	assert.equal(masked('call 01 23 45 67 89 now'), 'call [phone] now');
});

test('a diff block is withheld whatever the shape of its path: spaces, quotes, renames', () => {
	const diff = [
		'diff --git a/my app/.env b/my app/.env',
		'--- a/my app/.env',
		'+++ b/my app/.env',
		'@@ -0,0 +1 @@',
		'+KEY=1',
		'diff --git "a/caf\\303\\251/.env" "b/caf\\303\\251/.env"',
		'+KEY=2',
		'diff --git a/notes.txt b/.npmrc',
		'rename from notes.txt',
		'rename to .npmrc',
		'diff --git a/src/a b.js b/src/a b.js',
		'+kept',
		''
	].join('\n');
	const { diff: kept, withheld } = filterDiff(diff);
	assert.deepEqual(withheld, ['my app/.env', 'caf\u00e9/.env', '.npmrc']);
	assert.equal(kept, 'diff --git a/src/a b.js b/src/a b.js\n+kept\n');
});

test('private files: more names, whatever their case; a public key and a source file are not', () => {
	for (const file of ['.ENV', 'CERT.PEM', '.envrc', '.npmrc', '.netrc', '.aws/credentials', 'gcp/credentials.json', 'service-account-prod.json', 'infra/terraform.tfvars', 'infra/terraform.tfstate', '.git-credentials', 'id_dsa', '.htpasswd', '.ssh/config']) assert.equal(isPrivateFile(file), true, file);
	for (const file of ['id_rsa.pub', 'src/credentials.ts', 'docs/environment.md']) assert.equal(isPrivateFile(file), false, file);
});

test('a host that is private in a less obvious way is refused', () => {
	for (const url of ['http://localhost./', 'http://app.localhost/', 'http://intranet/', 'http://wiki.corp/', 'http://[::ffff:127.0.0.1]/', 'http://[fe80::1]/', 'http://100.64.0.1/', 'http://[fd00::1]/', 'http://0.0.0.0/', 'http://2130706433/']) assert.equal(refuseUrl(url)?.code, 'private-host', url);
	for (const url of ['https://example.org/', 'https://8.8.8.8/', 'https://[2606:4700::1111]/']) assert.equal(refuseUrl(url), null, url);
	assert.equal(isPrivateAddress('172.20.1.1'), true);
	assert.equal(isPrivateAddress('172.32.1.1'), false);
});

test('an authentication parameter is refused in the query or the fragment; an ordinary word is not', () => {
	for (const url of ['https://x.org/?keyword=a', 'https://x.org/?postcode=75001', 'https://x.org/?author=me', 'https://x.org/?design=2']) assert.equal(refuseUrl(url), null, url);
	for (const url of ['https://x.org/#access_token=abc', 'https://x.org/?api_key=1', 'https://x.org/?sid=1', 'https://x.org/?reset_code=1', 'https://x.org/?X-Amz-Signature=1']) assert.equal(refuseUrl(url)?.code, 'auth-parameter', url);
});

test('a public name that resolves to a private address is refused', async () => {
	const lookup = async (host) => (host === 'rebind.example.org' ? [{ address: '127.0.0.1' }] : [{ address: '93.184.216.34' }]);
	assert.deepEqual(await refuseResolvedUrl('https://rebind.example.org/', { lookup }), { code: 'private-host', value: 'rebind.example.org -> 127.0.0.1' });
	assert.equal(await refuseResolvedUrl('https://example.org/', { lookup }), null);
	assert.equal(await refuseResolvedUrl('https://unknown.example.org/', { lookup: async () => Promise.reject(new Error('ENOTFOUND')) }), null);
	assert.equal((await refuseResolvedUrl('http://localhost/', { lookup: () => assert.fail('not asked') })).code, 'private-host');
});

test('a redirect is checked before it is followed', async () => {
	const seen = [];
	const fetcher = async (url, options) => {
		seen.push(url);
		assert.equal(options.redirect, 'manual');
		return url === 'https://x.org/' ? { ok: false, status: 302, headers: new Headers({ location: 'http://169.254.169.254/latest' }) } : { ok: true, status: 200, headers: new Headers(), text: async () => 'metadata' };
	};
	const second = createSecondReader({ reader: { name: 'Fake', ask: () => assert.fail('not asked') }, store: { read: () => ({ dailyLimit: 5, days: {} }), write: () => {} }, fetcher, lookup: async () => [{ address: '93.184.216.34' }] });
	await assert.rejects(second.page('https://x.org/'), (error) => error instanceof Stop && error.code === EXIT.guard && /169\.254\.169\.254/.test(error.message));
	assert.deepEqual(seen, ['https://x.org/']);
	const loop = async () => ({ ok: false, status: 301, headers: new Headers({ location: '/again' }) });
	await assert.rejects(readPage('https://x.org/', { fetcher: loop }), /redirects more than 5 times/);
});

test('a reader may answer asynchronously, as the main reader or as an extra one', async () => {
	let counter = { dailyLimit: 5, days: {} };
	const store = { read: () => counter, write: (next) => (counter = next) };
	const asyncReader = { name: 'mistral', ask: async () => '1. The total is rounded before the discount.' };
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-async-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'Hello');
	const review = await createSecondReader({ reader: asyncReader, store }).text(file);
	assert.deepEqual(review.list, ['The total is rounded before the discount.']);
	const failing = createSecondReader({ reader: { name: 'down', ask: async () => Promise.reject(new Error('503')) }, store });
	await assert.rejects(failing.text(file), /503/);
	assert.equal(Object.values(counter.days)[0], 2, 'a call that fails is still counted');
	fs.rmSync(folder, { recursive: true, force: true });
});

test('personal patterns given to the reader are applied to what it sends', async () => {
	const prompts = [];
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-personal-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'badge EMP-123456');
	const second = createSecondReader({ reader: { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. x') }, store: { read: () => ({ dailyLimit: 5, days: {} }), write: () => {} }, personal: [[/\bEMP-\d{6}\b/g, 'badge']] });
	await second.text(file);
	assert.match(prompts[0], /badge \[badge\]/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a repository name that is not owner/name never reaches a command line', async () => {
	const second = createSecondReader({ reader: { name: 'Fake', ask: () => '1. x' }, store: { read: () => ({ dailyLimit: 5, days: {} }), write: () => {} }, run: () => assert.fail('no command') });
	for (const repo of ['acme/billing; rm -rf /', 'acme', '../x', 'a/b/c', '-u/x', 'acme/-x', undefined]) await assert.rejects(second.pr(repo, '1'), (error) => error instanceof Stop && error.code === EXIT.usage, String(repo));
	await assert.rejects(second.audit('acme/billing && echo'), (error) => error instanceof Stop && error.code === EXIT.usage);
});

test('objections: sub-bullets and continuation lines stay with their objection', () => {
	assert.deepEqual(parseObjections('1. The migration drops `paid_at`\nbefore the backfill has run.\n   - seen in 0042.sql\n   - and in 0043.sql\n2. Second.'), ['The migration drops `paid_at` before the backfill has run. seen in 0042.sql and in 0043.sql', 'Second.']);
	assert.deepEqual(parseObjections('**1.** A\n**2.** B'), ['A', 'B']);
	assert.deepEqual(parseObjections('1. A\n\nThat is all I found.'), ['A']);
	assert.deepEqual(parseObjections('1. The sum is wrong:\n```diff\n- total = a + b\n+ total = a - b\n```\n2. Second.'), ['The sum is wrong:\n```diff\n- total = a + b\n+ total = a - b\n```', 'Second.']);
	assert.deepEqual(parseObjections('**1. Data loss** in the migration'), ['Data loss in the migration']);
	for (const none of ['No objection.', 'none', 'Aucune objection.', 'Nothing to report.', 'No issues found.', 'LGTM']) assert.deepEqual(parseObjections(none), [], none);
	assert.equal(sameObjection('x', 'x'), true);
});

test('visible text: entities are decoded once', () => {
	assert.equal(visibleText('<p>caf&eacute; &#233; &#xe9; &amp;lt; &lt;b&gt;</p>'), 'caf&eacute; \u00e9 \u00e9 &lt; <b>');
	assert.equal(visibleText('<nav class="menu hidden md:flex">Prices</nav>'), 'Prices');
});

test('the counter: the limit given wins over the file, and a broken file says so', () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-counter-'));
	const file = path.join(folder, 'counter.json');
	fileStore(file, 1).write({ dailyLimit: 1, days: { '2026-10-07': 1 } });
	assert.equal(fileStore(file, 50).read().dailyLimit, 50);
	assert.equal(fileStore(file).read().dailyLimit, 1);
	assert.deepEqual(fs.readdirSync(folder), ['counter.json'], 'no draft file left behind');
	fs.writeFileSync(file, '{"dailyLimit": 1, "da');
	assert.throws(() => fileStore(file).read(), /is not readable JSON/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a quota that says a limit is reached stops the call even when half of it is unreadable', () => {
	assert.deepEqual(judgeQuota({ rateLimits: { primary: { usedPercent: 100 }, rateLimitReachedType: 'primary' } }, 90), { read: false, left: false });
});

test('the tally: a reader named with digits, a reply that says fixed, a decider with special characters, a mark of your own', () => {
	const report = '### Second reading (Codex, 2 passes, readers mistral-7) - x\n\n1. [mistral-7] A\n   - Reply of C++ bot (v2): fixed in abc123\n\n2. [mine] B\n   - Reply of C++ bot (v2): dismissed\n';
	assert.deepEqual(tallyReports([report], { locale: LOCALES.en, decider: 'C++ bot (v2)', extraMarks: [{ mark: '[mine]', group: 'my own tool' }] }), {
		'reader mistral-7, seen once': { kept: 1, dismissed: 0, open: 0 },
		'my own tool': { kept: 0, dismissed: 1, open: 0 }
	});
});

test('the command accepts --lang=fr and refuses an unknown language with the usage code', () => {
	assert.deepEqual(parseArgs(['--lang=fr', 'status']), { flags: { lang: 'fr' }, rest: ['status'] });
	assert.throws(() => createSecondReader({ locale: 'de' }), (error) => error instanceof Stop && error.code === EXIT.usage && /unknown locale "de": en or fr/.test(error.message));
});

test('the command runs when it is installed as a symbolic link, as npm does', () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-bin-'));
	const link = path.join(folder, 'second-reader');
	fs.symlinkSync(fileURLToPath(new URL('../src/cli.js', import.meta.url)), link);
	const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^HTTPS?_PROXY$/i.test(name)));
	const r = spawnSync(process.execPath, [link, 'unknown-mode'], { encoding: 'utf8', env: clean });
	assert.equal(r.status, EXIT.usage);
	assert.match(r.stderr, /^usage: second-reader page <url>/);
	fs.rmSync(folder, { recursive: true, force: true });
});

const quietStore = () => ({ read: () => ({ dailyLimit: 5, days: {} }), write: () => {} });

test('a diff or a message that is cut says so, to the reader and in the report', async () => {
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. x') };
	const diff = 'diff --git a/src/a.js b/src/a.js\n' + '+line\n'.repeat(40);
	const run = (command, args) => ({ status: 0, stdout: args[1] === 'view' ? JSON.stringify({ title: 't', body: '', url: 'u' }) : diff });
	const second = createSecondReader({ reader, store: quietStore(), run, maxDiff: 100, maxText: 10 });
	const review = await second.pr('acme/billing', '1');
	assert.match(prompts[0], new RegExp(`The diff below is cut: 100 of ${diff.length} characters\\.`));
	assert.match(second.render(review), new RegExp(`_Cut: the diff was sent up to 100 of ${diff.length} characters\\._`));
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-cut-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'A message longer than ten characters.');
	assert.match(second.render(await second.text(file)), /_Cut: the message was sent up to 10 of 37 characters\._/);
	const whole = createSecondReader({ reader, store: quietStore(), run });
	assert.doesNotMatch(whole.render(await whole.pr('acme/billing', '1')), /Cut:/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('no screenshot is taken unless asked for', async () => {
	const options = [];
	const reader = { name: 'Fake', ask: (prompt, given) => (options.push(given), '1. x') };
	const fetcher = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => '<p>page</p>' });
	const lookup = async () => [{ address: '93.184.216.34' }];
	await createSecondReader({ reader, store: quietStore(), fetcher, lookup, chrome: '/nonexistent/chrome' }).page('https://example.org/');
	assert.equal(options[0].image, null);
});

test('a reader with a quota but no judge is bounded by the daily count', async () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-judge-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'Hello');
	const reader = { name: 'Fake', quota: async () => ({ used: 3 }), ask: () => '1. x' };
	const review = await createSecondReader({ reader, store: quietStore(), warn: () => {} }).text(file);
	assert.deepEqual(review.list, ['x']);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('the command prints its usage on --help, and refuses --lang without a value', async () => {
	const { main } = await import('../src/cli.js');
	const lines = [];
	await main(['--help'], { log: (line) => lines.push(line) });
	assert.match(lines[0], /^usage: second-reader page <url>/);
	await assert.rejects(main(['status', '--lang']), (error) => error instanceof Stop && error.code === EXIT.usage);
});
