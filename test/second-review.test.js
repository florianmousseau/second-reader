// Cases found by a second independent review, before the repository went
// public. Each one leaked, hung or was ignored before its fix.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redact, readPage, createSecondReader, Stop, EXIT, LOCALES } from '../src/index.js';

const masked = (text, options) => redact(text, options).text;
const quietStore = () => ({ read: () => ({ dailyLimit: 9, days: {} }), write: () => {} });
const publicLookup = async () => [{ address: '93.184.216.34' }];
const S = 'Hunter2hunter2';
// Written in two pieces, so that a secret scanner run on this repository stays quiet.
const Q = 'abcdef' + '123456';

test('a secret in the query string of a URL is removed, the rest of the URL stays', () => {
	assert.equal(masked(`fetch("https://api.x.com/v1?api_key=${Q}")`), 'fetch("https://api.x.com/v1?api_key=[token]")');
	assert.equal(masked(`curl https://x.io/hook?token=${Q}`), 'curl https://x.io/hook?token=[token]');
	assert.equal(masked(`GET /cb?code=1&access_token=${Q} HTTP/1.1`), 'GET /cb?code=1&access_token=[token] HTTP/1.1');
	assert.equal(masked('https://x.io/a?sig=abcdef123456&page=2#top'), 'https://x.io/a?sig=[token]&page=2#top');
	assert.equal(masked('<a href="/cb?x=1&amp;session=abcdef123456">'), '<a href="/cb?x=1&amp;session=[token]">');
	assert.equal(masked('https://x.io/search?q=password&page=2'), 'https://x.io/search?q=password&page=2');
	assert.equal(masked('`${base}?token=${token}`'), '`${base}?token=${token}`');
});

test('a bare value outside a URL still runs past an ampersand', () => {
	assert.equal(masked('DB_PASSWORD=abc&def123'), 'DB_PASSWORD=[token]');
});

test('known secrets given by an async function are removed', async () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-async-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'Hello Zq9-known-async-value');
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. x') };
	const review = await createSecondReader({ reader, store: quietStore(), secrets: async () => ['Zq9-known-async-value'] }).text(file);
	assert.doesNotMatch(prompts[0], /Zq9/);
	assert.equal(review.removed, 1);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('secrets that are not strings are refused, not ignored', async () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-bad-secrets-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'Hello');
	const reader = { name: 'Fake', ask: () => assert.fail('not asked') };
	for (const secrets of [() => [undefined], () => 42, async () => ({ token: 'x' }), () => ['ok', 3]]) {
		await assert.rejects(createSecondReader({ reader, store: quietStore(), secrets }).text(file), (error) => error instanceof Stop && error.code === EXIT.usage && /secrets/.test(error.message));
	}
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a quoted secret is removed whatever its first character', () => {
	for (const first of ['.', '+', ',', ';', ')', ']', '}', '&', '*']) {
		assert.equal(masked(`password = "${first}${S}"`), 'password = "[token]"', first);
		assert.equal(masked(`password: '${first}${S}'`), "password: '[token]'", first);
	}
	assert.equal(masked(`DB_PASSWORD=*${S}`), 'DB_PASSWORD=[token]');
	assert.equal(masked(`DB_PASSWORD=&${S}`), 'DB_PASSWORD=[token]');
});

test('what sits between two strings is still code, and a YAML alias is still a reference', () => {
	for (const line of ['console.log("token: " + token + " ok");', 'throw new Error("Invalid password: " + reason + ".");', "log('it\\'s the token: ' + token + ' ok');", 'msg = "it\'s"; x = "token: " + token + " ok"']) assert.equal(masked(line), line);
	assert.equal(masked('db_password: *default_password', { context: 'config' }), 'db_password: *default_password');
	assert.equal(masked('db_password: &default_password', { context: 'config' }), 'db_password: &default_password');
});

test('an authorization credential is removed whole, whatever characters it holds', () => {
	assert.equal(masked('Authorization: Basic YWxhZGRpbjpvcGVu+c2VzYW1lc2VzYW1l'), 'Authorization: Basic [token]');
	assert.equal(masked('Authorization: Bearer abc$defghijkl123456'), 'Authorization: Bearer [token]');
	assert.equal(masked('Authorization: Bearer $API_TOKEN'), 'Authorization: Bearer $API_TOKEN');
	assert.equal(masked('authorization: `Bearer ${token}`,'), 'authorization: `Bearer ${token}`,');
	assert.equal(masked('Authorization: Bearer <token>'), 'Authorization: Bearer <token>');
});

test('a page body is read up to a bound, and the cut is said', async () => {
	const big = `<p>${'x'.repeat(3_000_000)}</p>`;
	const fetcher = async () => new Response(big, { status: 200 });
	const cuts = [];
	const text = await readPage('https://x.org/', { fetcher, maxBody: 1000, onCut: (max) => cuts.push(max) });
	assert.ok(text.length <= 1000);
	assert.deepEqual(cuts, [1000]);
	const fake = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => big });
	assert.ok((await readPage('https://x.org/', { fetcher: fake, maxBody: 1000 })).length <= 1000);
});

test('a diff, a page and a probe answer longer than the bound are cut before redaction, and the report says so', async () => {
	const prompts = [];
	const reader = { name: 'Fake', ask: (prompt) => (prompts.push(prompt), '1. x') };
	const diff = 'diff --git a/src/a.js b/src/a.js\n' + '+a-a-a\n'.repeat(1000);
	const run = (command, args) => ({ status: 0, stdout: args[1] === 'view' ? JSON.stringify({ title: 't', body: '', url: 'u' }) : diff });
	const fetcher = async () => ({ ok: true, status: 200, headers: new Headers(), text: async () => 'y'.repeat(5000) });
	const second = createSecondReader({ reader, store: quietStore(), run, fetcher, lookup: publicLookup, maxBody: 2000 });
	const pr = second.render(await second.pr('acme/billing', '1'));
	assert.match(pr, /_Cut: the diff was longer than 2000 characters; only the first 2000 were read\._/);
	assert.match(prompts[0], /The diff below was longer than 2000 characters/);
	const page = second.render(await second.page('https://example.org/'));
	assert.match(page, /the page text was longer than 2000 characters/);
	const outage = second.render(await second.outage('https://example.org/health', 'https://example.org/'));
	assert.match(outage, /the probe answer was longer than 2000 characters/);
	const fr = createSecondReader({ reader, store: quietStore(), run, locale: 'fr', maxBody: 2000 });
	assert.match(fr.render(await fr.pr('acme/billing', '1')), /_Coupé avant lecture : le diff, 2000 premiers caractères seulement\._/);
});

test('the labels of a cut are in the language of the report', async () => {
	const reader = { name: 'Fake', ask: () => '1. x' };
	const run = (command, args) => ({ status: 0, stdout: args[1] === 'view' ? JSON.stringify({ title: 't', body: '', url: 'u' }) : 'diff --git a/a b/a\n' + '+x\n'.repeat(100) });
	const second = createSecondReader({ reader, store: quietStore(), run, locale: 'fr', maxDiff: 50 });
	assert.match(second.render(await second.pr('acme/billing', '1')), /_Coupé : le diff, 50 caractères envoyés sur \d+\._/);
	for (const locale of Object.values(LOCALES)) for (const key of ['pageText', 'diff', 'probeAnswer', 'probeCode', 'message']) assert.equal(typeof locale.what[key], 'string', `${locale.name} ${key}`);
});

test('the reply placeholder reads as English, and a reply written either way is counted', async () => {
	const { toMarkdown, tallyReports } = await import('../src/report.js');
	const md = toMarkdown({ subject: 's', day: 'd', list: ['A', 'B'] }, { locale: LOCALES.en });
	assert.match(md, /_d, 2 objections\. Claude decides/);
	assert.match(md, /- Claude's reply: TODO/);
	const answered = md.replace("Claude's reply: TODO", "Claude's reply: kept").replace("Claude's reply: TODO", 'Reply of Claude: dismissed');
	assert.deepEqual(tallyReports([answered], { locale: LOCALES.en }), { 'one pass': { kept: 1, dismissed: 1, open: 0 } });
	assert.match(toMarkdown({ subject: 's', day: 'd', list: ['A'] }, { locale: LOCALES.en }), /1 objection\. /);
	const fr = toMarkdown({ subject: 's', day: 'd', list: ['A'] }, { locale: LOCALES.fr });
	assert.match(fr, /1 objection\. Claude décide/);
	assert.deepEqual(tallyReports([fr.replace('à écrire', 'retenue')], { locale: LOCALES.fr }), { 'un passage': { kept: 1, dismissed: 0, open: 0 } });
});

test('known harm, written in the README: a query parameter named like a credential loses its value', () => {
	assert.equal(masked('https://x.io/?zip_code=75001'), 'https://x.io/?zip_code=[token]');
	for (const word of ['https://x.io/?country_code=FRA', '/hello?key=value', 'authorize?token_access_type=offline&scope=read']) assert.equal(masked(word), word);
});

test('a French answer that has nothing to say is read as none, accents or not', async () => {
	const { parseObjections } = await import('../src/objections.js');
	for (const none of ['Rien à signaler.', 'Rien a signaler.']) assert.deepEqual(parseObjections(none), [], none);
});

test('the body bound written in the README is the default', async () => {
	const { MAX_BODY } = await import('../src/page.js');
	assert.equal(MAX_BODY, 2_000_000);
});
