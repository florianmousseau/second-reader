// A hostile pull request or page must not hang the tool: each of these inputs
// once took more than ten seconds.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redact, visibleText, createSecondReader } from '../src/index.js';

const SIZE = 200_000;
const hostile = {
	'dotted names': 'a.'.repeat(SIZE / 2),
	versions: 'v1.2.3.'.repeat(SIZE / 7),
	'a key marker then spaces': `-----BEGIN PRIVATE KEY-----${' '.repeat(SIZE)}x`,
	'a config value then spaces': `password: v${' '.repeat(SIZE)}x`,
	'colons': 'a:'.repeat(SIZE / 2),
	'base64': 'QUJD'.repeat(SIZE / 4),
	'slashes of a URL': `https://${'a/'.repeat(SIZE / 2)}`,
	'at signs': 'a@'.repeat(SIZE / 2),
	'quotes': '"'.repeat(SIZE),
	'equal signs': 'token='.repeat(SIZE / 6),
	'hyphens between letters': 'a-'.repeat(SIZE / 2),
	'plus signs between letters': 'a+'.repeat(SIZE / 2),
	'hyphens then an at sign': `${'a-'.repeat(SIZE / 2)}@x`,
	'an address with endless labels': `a@${'b-'.repeat(SIZE / 2)}`,
	'query parameters': '?token=a&'.repeat(SIZE / 10)
};

for (const [name, text] of Object.entries(hostile)) {
	test(`200 KB of ${name} is redacted in under two seconds`, () => {
		const started = Date.now();
		for (const context of ['auto', 'config']) redact(text, { context });
		assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
	});
}

test('200 KB of unclosed tags or comments is read in under two seconds', () => {
	const started = Date.now();
	for (const html of ['<'.repeat(SIZE), '<!--'.repeat(SIZE / 4), '<script'.repeat(SIZE / 7), '<p '.repeat(SIZE / 3), '&'.repeat(SIZE)]) visibleText(html);
	assert.ok(Date.now() - started < 2000, `${Date.now() - started} ms`);
});

test('the text of a page is redacted whole, then cut: a secret that straddles the cut is removed', async () => {
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. x') };
	const html = `<p>${'x'.repeat(95)} Zq9-known-secret-value and the rest</p>`;
	const fetcher = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => html });
	const second = createSecondReader({ reader, store: { read: () => ({ dailyLimit: 9, days: {} }), write: () => {} }, fetcher, lookup: async () => [{ address: '93.184.216.34' }], secrets: () => ['Zq9-known-secret-value'], maxText: 100 });
	const review = await second.page('https://example.org/');
	assert.doesNotMatch(prompts[0], /Zq9/);
	assert.match(second.render(review), /_Cut: the page text was sent up to 100 of \d+ characters\._/);
	await second.outage('https://example.org/health', 'https://example.org/');
	assert.doesNotMatch(prompts[1], /Zq9/);
});

test('a probe file that is a link to a private file is withheld', { skip: process.platform === 'win32' }, async () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-link-'));
	fs.writeFileSync(path.join(folder, '.env'), 'KEY=value-of-the-key\n');
	fs.symlinkSync(path.join(folder, '.env'), path.join(folder, 'probe.js'));
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. a') };
	const fetcher = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => 'ok' });
	const second = createSecondReader({ reader, store: { read: () => ({ dailyLimit: 9, days: {} }), write: () => {} }, fetcher, lookup: async () => [{ address: '93.184.216.34' }] });
	const review = await second.outage('https://x.org/health', 'https://x.org/', [path.join(folder, 'probe.js')]);
	assert.equal(review.withheld.length, 1);
	assert.doesNotMatch(prompts[0], /value-of-the-key/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a second pass that fails keeps the first, and says so', async () => {
	let calls = 0;
	const reader = { name: 'Fake', ask: async () => (++calls === 1 ? '1. The first finding.' : Promise.reject(new Error('503'))) };
	const diff = 'diff --git a/src/a.js b/src/a.js\n' + '+line\n'.repeat(301);
	const run = (command, args) => ({ status: 0, stdout: args[1] === 'view' ? JSON.stringify({ title: 't', body: '', url: 'u' }) : diff });
	const review = await createSecondReader({ reader, store: { read: () => ({ dailyLimit: 9, days: {} }), write: () => {} }, run }).pr('acme/billing', '1');
	assert.deepEqual(review.list, ['The first finding.']);
	assert.equal(review.passes, 1);
	assert.deepEqual(review.silent, ['Fake: 503']);
});

test('secrets given as one string, or a reader that answers nothing, do not crash', async () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-odd-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'Hello known-value');
	const reader = { name: 'Fake', ask: async () => undefined };
	const review = await createSecondReader({ reader, store: { read: () => ({ dailyLimit: 9, days: {} }), write: () => {} }, secrets: () => 'known-value' }).text(file);
	assert.deepEqual(review.list, []);
	assert.equal(review.removed, 1);
	fs.rmSync(folder, { recursive: true, force: true });
});
