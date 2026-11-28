// The five readings, offline: a fake reader, a fake `gh`, a fake fetch.
// What they hold: a guard refuses before any call, the budget is checked before
// the reader is asked, every call is counted, and nothing secret is sent.

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSecondReader, listen, Stop, EXIT, LOCALES } from '../src/index.js';
import { parseArgs, main } from '../src/cli.js';

/** A counter kept in memory. */
function memoryStore(counter = { dailyLimit: 10, days: {} }) {
	const store = { counter, read: () => store.counter, write: (next) => (store.counter = next) };
	return store;
}

/** A reader that records its prompts and answers from a list. */
function fakeReader(answers = ['1. An objection.'], extra = {}) {
	const reader = { name: 'Fake', prompts: [], options: [], ask: (prompt, options) => (reader.prompts.push(prompt), reader.options.push(options), answers[Math.min(reader.prompts.length, answers.length) - 1]), ...extra };
	return reader;
}

const pageFetcher = (html = '<h1>Compute your rent</h1>') => async () => ({ ok: true, status: 200, text: async () => html });

/** A fake `gh` serving one pull request. */
function fakeGh({ title = 'fix: rounding', body = '', diff }) {
	return (command, args) => {
		assert.equal(command, 'gh');
		if (args[1] === 'view') return { status: 0, stdout: JSON.stringify({ title, body, url: `https://github.com/${args[4]}/pull/${args[2]}` }) };
		if (args[1] === 'diff') return { status: 0, stdout: diff };
		return { status: 1, stderr: 'unexpected' };
	};
}

/** The DNS, faked: every name is public. */
const publicLookup = async () => [{ address: '93.184.216.34' }];

const stopsWith = (code) => (error) => error instanceof Stop && error.code === code;

test('a page: the visible text goes to the reader, redacted, and the call is counted', async () => {
	const reader = fakeReader(['1. The title does not say for whom.\n2. No call to action.']);
	const store = memoryStore();
	const second = createSecondReader({ lookup: publicLookup, reader, store, fetcher: pageFetcher('<p>Contact jean@example.fr</p>'), chrome: '/nonexistent/chrome' });
	const review = await second.page('https://example.org/');
	assert.deepEqual(review, { subject: 'https://example.org/', list: ['The title does not say for whom.', 'No call to action.'], removed: 1, notes: [] });
	assert.match(reader.prompts[0], /You are a new reader/);
	assert.match(reader.prompts[0], /Contact \[email\]/);
	assert.doesNotMatch(reader.prompts[0], /jean@example/);
	assert.equal(reader.options[0].image, null, 'no browser: the review runs on the text alone');
	assert.equal(Object.values(store.counter.days)[0], 1);
	assert.match(second.render(review), /^### Second reading \(Fake\) - https:\/\/example\.org\/$/m);
});

test('a private URL is refused before the reader is asked or the count moves', async () => {
	const reader = fakeReader();
	const store = memoryStore();
	const second = createSecondReader({ lookup: publicLookup, reader, store, fetcher: () => assert.fail('no fetch') });
	await assert.rejects(second.page('http://localhost:3000/'), stopsWith(EXIT.guard));
	await assert.rejects(second.page('https://site.fr/?token=abc'), /guard: authentication parameter in the URL \(token\)/);
	await assert.rejects(second.outage('https://site.fr/health', 'http://10.0.0.1/'), stopsWith(EXIT.guard));
	assert.equal(reader.prompts.length, 0);
	assert.deepEqual(store.counter.days, {});
});

test('the daily limit stops before any call', async () => {
	const reader = fakeReader();
	const second = createSecondReader({ lookup: publicLookup, reader, store: memoryStore({ dailyLimit: 0, days: {} }), fetcher: pageFetcher() });
	await assert.rejects(second.page('https://example.org/'), (error) => stopsWith(EXIT.limit)(error) && /daily limit reached: 0\/0 calls/.test(error.message));
	assert.equal(reader.prompts.length, 0);
});

test('a reader that is absent, signed out or expired stops with the access code', async () => {
	const withState = (state, extra = {}) => createSecondReader({ lookup: publicLookup, reader: fakeReader(['x'], { state: () => state, ...extra }), store: memoryStore(), fetcher: pageFetcher() });
	await assert.rejects(withState({ state: 'absent' }).page('https://example.org/'), (error) => stopsWith(EXIT.access)(error) && /not installed/.test(error.message));
	await assert.rejects(withState({ state: 'signed-out' }).page('https://example.org/'), /codex login/);
	await assert.rejects(withState({ state: 'signed-out', detail: 'custom reason' }).page('https://example.org/'), /custom reason/);
	const expired = withState({ state: 'ok' }, { quota: async () => ({ error: '401' }), expired: () => true, judge: () => assert.fail('not judged') });
	await assert.rejects(expired.page('https://example.org/'), (error) => stopsWith(EXIT.access)(error) && /expired/.test(error.message));
});

test('the reader quota stops at the ceiling; unreadable, it warns and the call goes', async () => {
	const warnings = [];
	const quotaReader = (judged) => fakeReader(['1. x'], { quota: async () => ({}), expired: () => false, judge: (_, ceiling) => ({ ...judged, ceiling }) });
	const full = createSecondReader({ lookup: publicLookup, reader: quotaReader({ read: true, fiveHours: 95, week: 10, left: false }), store: memoryStore(), fetcher: pageFetcher(), quotaCeiling: 90 });
	await assert.rejects(full.page('https://example.org/'), (error) => stopsWith(EXIT.limit)(error) && /quota 95 % over five hours, 10 % over the week \(ceiling 90 %\)/.test(error.message));
	const blind = createSecondReader({ lookup: publicLookup, reader: quotaReader({ read: false, left: true }), store: memoryStore(), fetcher: pageFetcher(), chrome: '/nonexistent/chrome', warn: (line) => warnings.push(line) });
	assert.equal((await blind.page('https://example.org/')).list.length, 1);
	assert.match(warnings[0], /quota unreadable/);
});

test('a small pull request is read once, with one question and its diff, private files withheld', async () => {
	const diff = ['diff --git a/src/a.js b/src/a.js', '+const total = round(sum);', 'diff --git a/.env b/.env', '+API_KEY=Xk29fL' + 'q8Zp41mW', ''].join('\n');
	const reader = fakeReader(['1. `round` is undefined for null.']);
	const second = createSecondReader({ lookup: publicLookup, reader, store: memoryStore(), run: fakeGh({ diff }), defaultOwner: 'acme', extraReaders: () => assert.fail('no extra reader on a small pull request') });
	const review = await second.pr('billing', '12');
	assert.equal(review.subject, 'https://github.com/acme/billing/pull/12');
	assert.deepEqual(review.withheld, ['.env']);
	assert.equal(review.passes, 1);
	assert.equal(reader.prompts.length, 1);
	assert.match(reader.prompts[0], /One question only: what breaks\?/);
	assert.match(reader.prompts[0], /\+const total = round\(sum\);/);
	assert.doesNotMatch(reader.prompts[0], /Xk29fLq8Zp41mW/);
	await assert.rejects(second.pr('billing', 'twelve'), stopsWith(EXIT.usage));
});

test('a large pull request is read twice under two angles, then by the extra readers, and what two saw comes first', async () => {
	const diff = 'diff --git a/src/a.js b/src/a.js\n' + Array.from({ length: 301 }, (_, i) => `+line ${i}`).join('\n');
	const shared = 'The `saveInvoice` write is not atomic: a crash between the two files loses the invoice total.';
	const reader = fakeReader([`1. ${shared}\n2. The date parser accepts the 31st of February.`, `1. A crash between the two files of \`saveInvoice\` loses the invoice total: the write is not atomic.`]);
	const store = memoryStore();
	const extra = [{ name: 'mistral', ask: async () => '1. The export button has no error state.' }, { name: 'down', ask: async () => Promise.reject(new Error('down: 503')) }];
	const second = createSecondReader({ lookup: publicLookup, reader, store, run: fakeGh({ diff }), extraReaders: () => extra });
	const review = await second.pr('acme/billing', '7');
	assert.equal(review.passes, 2);
	assert.match(reader.prompts[0], /Angle of this reading: what loses money or data/);
	assert.match(reader.prompts[1], /Angle of this reading: what the user or the visitor would see break/);
	assert.equal(review.list[0], `[seen by two readings] ${shared}`);
	assert.deepEqual(review.list.slice(1), ['The date parser accepts the 31st of February.', '[mistral] The export button has no error state.']);
	assert.deepEqual(review.readers, ['mistral']);
	assert.deepEqual(review.silent, ['down: 503']);
	assert.equal(Object.values(store.counter.days)[0], 2, 'the extra readers do not count against the main reader');
	const md = second.render(review);
	assert.match(md, /Second reading \(Fake, 2 passes, readers mistral\)/);
	assert.match(md, /Silent readers: down: 503/);
});

test('with one call left today, a large pull request is read once', async () => {
	const diff = 'diff --git a/src/a.js b/src/a.js\n' + Array.from({ length: 301 }, (_, i) => `+line ${i}`).join('\n');
	const reader = fakeReader(['1. x']);
	const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'UTC' }).format(new Date());
	const second = createSecondReader({ lookup: publicLookup, reader, store: memoryStore({ dailyLimit: 3, days: { [day]: 2 } }), run: fakeGh({ diff }) });
	assert.equal((await second.pr('acme/billing', '7')).passes, 1);
	assert.doesNotMatch(reader.prompts[0], /Angle of this reading/);
});

test('extra readers mark their objections; one that fails stays silent with its reason', async () => {
	const { heard, silent } = await listen('p', [{ name: 'a', model: 'm1', ask: async () => '1. One.\n2. Two.' }, { name: 'b', ask: async () => Promise.reject(new Error('b: 429')) }]);
	assert.deepEqual(heard, [{ name: 'a', model: 'm1', list: ['[a] One.', '[a] Two.'] }]);
	assert.deepEqual(silent, ['b: 429']);
});

test('the outage drill sends the probe answer, its code and the page, and asks for three failures', async () => {
	const reader = fakeReader(['1. a\n2. b\n3. c']);
	const fetcher = async (url) => ({ ok: true, status: 200, text: async () => (url.endsWith('/health') ? '{"status":"ok"}' : '<h1>Compute</h1>') });
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-probe-'));
	const probe = path.join(folder, 'probe.js');
	fs.writeFileSync(probe, 'export const probe = 1;');
	const second = createSecondReader({ lookup: publicLookup, reader, store: memoryStore(), fetcher });
	const review = await second.outage('https://x.org/health', 'https://x.org/', [probe, path.join(folder, '.env')]);
	assert.equal(review.list.length, 3);
	assert.deepEqual(review.withheld, [path.join(folder, '.env').replaceAll('\\', '/')]);
	assert.match(reader.prompts[0], /exactly THREE ways/);
	assert.match(reader.prompts[0], /\{"status":"ok"\}/);
	assert.match(reader.prompts[0], /export const probe = 1;/);
	assert.match(reader.prompts[0], /Compute/);
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a message is read by its recipient, and never from a private file', async () => {
	const reader = fakeReader(['1. I do not know what you ask me.']);
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-text-'));
	const file = path.join(folder, 'mail.md');
	fs.writeFileSync(file, 'Hello, call me on 06 12 34 56 78.');
	const second = createSecondReader({ lookup: publicLookup, reader, store: memoryStore(), extraPrivate: [/(^|\/)legal\//] });
	const review = await second.text(file, 'a journalist');
	assert.equal(review.subject, 'mail.md, read by a journalist');
	assert.match(reader.prompts[0], /You are the person this message is addressed to: a journalist\./);
	assert.match(reader.prompts[0], /call me on \[phone\]/);
	await assert.rejects(second.text('docs/legal/notice.md'), (error) => stopsWith(EXIT.guard)(error) && /holds personal data/.test(error.message));
	await assert.rejects(second.text('.env'), stopsWith(EXIT.guard));
	fs.rmSync(folder, { recursive: true, force: true });
});

test('a whole-repository review is refused by a reader that cannot read files', async () => {
	for (const reader of [fakeReader(['x'], { readsFiles: false }), fakeReader(['x'])]) {
		const second = createSecondReader({ lookup: publicLookup, reader, store: memoryStore() });
		await assert.rejects(second.audit('acme/billing'), (error) => stopsWith(EXIT.access)(error) && /cannot read files/.test(error.message));
		assert.equal(reader.prompts.length, 0);
	}
});

test('a whole-repository review sends a redacted copy, reads it twice, and notes the day', async () => {
	const reader = fakeReader(['1. `src/pay.js` has no test on the total.', '1. Nothing else.'], { readsFiles: true });
	const store = memoryStore();
	const seenByExtra = [];
	const run = (command, args) => {
		if (command === 'gh') {
			const clone = args[3];
			fs.mkdirSync(path.join(clone, 'src'), { recursive: true });
			fs.writeFileSync(path.join(clone, 'src', 'pay.js'), 'const password = "hunter2-hunter2";\n');
			fs.writeFileSync(path.join(clone, '.env'), 'KEY=1\n');
			return { status: 0, stdout: '' };
		}
		return { status: 0, stdout: 'src/pay.js\0.env\0' };
	};
	const second = createSecondReader({ lookup: publicLookup, reader, store, run, extraReaders: () => [{ name: 'mistral', ask: async (prompt) => (seenByExtra.push(prompt), '1. Nothing.') }] });
	const review = await second.audit('acme/billing', { priority: 'This product is sold: put first what would lose a sale.' });
	assert.equal(review.subject, 'whole-repository review of acme/billing (1 files read)');
	assert.deepEqual(review.withheld, ['.env']);
	assert.equal(review.removed, 1);
	assert.equal(review.passes, 2);
	assert.match(reader.prompts[0], /^The current folder is a read-only copy of the repository acme\/billing\./);
	assert.match(reader.prompts[0], /put first what would lose a sale/);
	assert.match(reader.prompts[0], /Do NOT report what tooling already measures/);
	assert.ok(reader.options[0].cwd.endsWith('copy'));
	assert.match(seenByExtra[0], /^Here is the repository acme\/billing, file by file\./);
	assert.match(seenByExtra[0], /--- the repository ---\n\/\/ ---- src\/pay\.js\nconst password = "\[token\]";/);
	assert.doesNotMatch(seenByExtra[0], /hunter2|KEY=1/);
	assert.match(Object.values(store.counter.reviewed)[0], /^\d{4}-\d{2}-\d{2}$/);
	assert.equal(fs.existsSync(reader.options[0].cwd), false, 'the copy is removed after the review');
});

test('the audit prompt names the findings already judged and the files changed since', () => {
	const prompt = LOCALES.en.audit('acme/billing', { since: { commit: 'abcdef1234567890', files: ['src/a.js'] }, judged: [{ verdict: 'dismissed', finding: 'no retry on the export' }] });
	assert.match(prompt, /already reviewed at commit abcdef123456 /);
	assert.match(prompt, /- \[dismissed\] no retry on the export/);
});

test('every prompt tells the model that a mark is a redaction, not code, in both locales', () => {
	for (const locale of Object.values(LOCALES)) {
		const prompts = [locale.page('https://x.org/', 't'), locale.pr({ title: 't', body: '', url: 'u' }, 'd'), locale.outage({ healthUrl: 'a', health: '', pageUrl: 'b', text: '', sources: '' }), locale.audit('o/r'), locale.text({ recipient: '', text: 't' })];
		for (const prompt of prompts) assert.ok(prompt.includes(locale.redactionNote), locale.name);
		for (const mark of Object.values(locale.marks)) assert.ok(locale.redactionNote.includes(mark), `${locale.name} ${mark}`);
	}
});

test('the status says the reader state, the calls of the day and the quota', async () => {
	const reader = fakeReader(['x'], { state: () => ({ state: 'ok' }), quota: async () => ({}), expired: () => false, judge: (_, ceiling) => ({ read: true, fiveHours: 3, week: 7, ceiling, left: true }) });
	const status = await createSecondReader({ lookup: publicLookup, reader, store: memoryStore(), quotaCeiling: 80 }).status();
	assert.match(status, /^Fake: ok\ncalls on \d{4}-\d{2}-\d{2}: 0\/10\nquota 3 % over five hours, 7 % over the week \(ceiling 80 %\)$/);
	const absent = await createSecondReader({ lookup: publicLookup, reader: fakeReader(['x'], { state: () => ({ state: 'absent' }) }), store: memoryStore() }).status();
	assert.match(absent, /^Fake: absent, codex is not installed here/);
	assert.match(absent, /quota not read$/);
});

test('the tally reads a folder of answered reports', () => {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-tally-'));
	fs.writeFileSync(path.join(folder, 'a.md'), '### Second reading (Codex) - x\n\n1. A\n   - Reply of Claude: kept\n');
	const second = createSecondReader({ lookup: publicLookup, store: memoryStore() });
	assert.equal(second.tally(folder), 'one pass: 1 kept, 0 dismissed, 0 unanswered');
	fs.rmSync(path.join(folder, 'a.md'));
	assert.equal(second.tally(folder), 'no report found');
	fs.rmSync(folder, { recursive: true, force: true });
});

test('messages can be overridden, and the French locale answers in French', async () => {
	const second = createSecondReader({ lookup: publicLookup, locale: 'fr', reader: fakeReader(['x'], { state: () => ({ state: 'absent' }) }), store: memoryStore(), messages: { access: (detail) => `WAITING FOR codex: ${detail}` } });
	await assert.rejects(second.page('https://example.org/'), /^Error: WAITING FOR codex: codex non installé ici/);
	await assert.rejects(second.page('http://localhost/'), /garde-fou : hôte non public \(localhost\)/);
});

test('the command splits its flags and refuses an unknown mode with the usage', async () => {
	assert.deepEqual(parseArgs(['pr', '--lang', 'fr', 'acme/x', '3', '--config', 'c.js']), { flags: { lang: 'fr', config: 'c.js' }, rest: ['pr', 'acme/x', '3'] });
	await assert.rejects(main(['unknown']), (error) => stopsWith(EXIT.usage)(error) && /^usage: second-reader page <url>/.test(error.message));
	const lines = [];
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-cli-'));
	await main(['tally', folder, '--lang', 'fr'], { log: (line) => lines.push(line) });
	assert.deepEqual(lines, ['aucun rapport trouvé']);
	fs.rmSync(folder, { recursive: true, force: true });
});
