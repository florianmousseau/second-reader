import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseObjections, merge, sameObjection, changedLines, toMarkdown, tallyReports, visibleText, callsOn, countCall, nextReview, noteReview, fileStore, dayIn, LOCALES } from '../src/index.js';

const { en, fr } = LOCALES;

test('an answer becomes numbered objections, with the place of the reply', () => {
	const list = parseObjections('1. The button leads nowhere.\n2) The title does not say for whom\n   nor for what.\n- Too much text.');
	assert.deepEqual(list, ['The button leads nowhere.', 'The title does not say for whom nor for what.', 'Too much text.']);
	assert.deepEqual(parseObjections('Nothing to object, the page is clear.'), ['Nothing to object, the page is clear.']);
	assert.deepEqual(parseObjections('  \n'), []);
	const md = toMarkdown({ subject: 'https://x.org', day: '2026-10-07', list, removed: 1, withheld: ['.env'] }, { locale: en });
	assert.match(md, /^### Second reading \(Codex\) - https:\/\/x\.org$/m);
	assert.match(md, /^1\. The button/m);
	assert.match(md, /^3\. Too much text\./m);
	assert.equal((md.match(/Reply of Claude: to write/g) ?? []).length, 3);
	assert.match(md, /Guards: 1 value\(s\) redacted; not sent: \.env/);
});

test('a report without objection says so, and names passes, readers and silent readers', () => {
	const md = toMarkdown({ subject: 's', day: 'd', list: [], passes: 2, readers: ['mistral'], silent: ['groq: 429'] }, { locale: en, decider: 'the agent' });
	assert.match(md, /Second reading \(Codex, 2 passes, readers mistral\)/);
	assert.match(md, /No objection\./);
	assert.match(md, /the agent decides/);
	assert.match(md, /Silent readers: groq: 429/);
});

test('two readings: what both saw comes first, marked, without duplicate', () => {
	const first = ['The `saveInvoice` write is not atomic: a crash between the two files loses the invoice total.', 'The date parser accepts the 31st of February.'];
	const second = ['A crash between the two files of `saveInvoice` loses the invoice total: the write is not atomic.', 'The export button has no error state.'];
	const merged = merge(first, second, en.seenTwice);
	assert.equal(merged.length, 3);
	assert.match(merged[0], /^\[seen by two readings\] The `saveInvoice`/);
	assert.equal(merged[1], first[1]);
	assert.equal(merged[2], second[1]);
});

test('unrelated objections do not merge, and three readings do not double the mark', () => {
	assert.equal(sameObjection('The cache is never invalidated after a write.', 'The footer link is broken on mobile.'), false);
	const a = ['The cache is never invalidated after a write to the store.'];
	const merged = [a, a, a].reduce((x, y) => merge(x, y, en.seenTwice));
	assert.deepEqual(merged, [`${en.seenTwice} ${a[0]}`]);
});

test('changed lines count additions and removals, not file headers', () => {
	assert.equal(changedLines('--- a/x\n+++ b/x\n+one\n-two\n context\n+three'), 3);
});

test('the tally counts verdicts by kind of reading', () => {
	const single = '### Second reading (Codex) - x\n\n1. A\n   - Reply of Claude: kept, fixed in abc\n\n2. B\n   - **Dismissed.** false\n\n3. C\n   - Reply of Claude: to write\n';
	const double = `### Second reading (Codex, 2 passes, readers mistral) - y\n\n1. ${en.seenTwice} D\n   - Reply of Claude: kept\n\n2. E\n   - Reply of Claude: dismissed, no stakes\n\n3. [mistral] F\n   - Reply of Claude: dismissed\n`;
	assert.deepEqual(tallyReports([single, double], { locale: en }), {
		'one pass': { kept: 1, dismissed: 1, open: 1 },
		'two passes, seen twice': { kept: 1, dismissed: 0, open: 0 },
		'two passes, seen once': { kept: 0, dismissed: 1, open: 0 },
		'reader mistral, seen once': { kept: 0, dismissed: 1, open: 0 }
	});
});

test('the French locale reads French reports, accents or not', () => {
	const report = '### Second avis (Codex) - x\n\n1. A\n   - Reponse de Claude : retenue\n\n2. B\n   - Reponse de Claude : \u00e9cart\u00e9e\n\n3. C\n   - **Ecartee.** faux\n\n4. D\n   - Reponse de Claude : a ecrire\n';
	assert.deepEqual(tallyReports([report], { locale: fr }), { 'un passage': { kept: 1, dismissed: 2, open: 1 } });
});

test('the visible text of a page leaves scripts and styles', () => {
	assert.equal(visibleText('<html><style>a{}</style><script>var s=1</script><h1>Title</h1><p>A&nbsp;paragraph &amp; end</p></html>'), 'Title\n A paragraph & end');
	assert.equal(visibleText('<p>abcdef</p>', 3), 'abc');
});

test('the daily limit cuts, and the counter keeps thirty days only', () => {
	let counter = { dailyLimit: 2, days: {} };
	counter = countCall(countCall(counter, '2026-10-07'), '2026-10-07');
	assert.deepEqual(callsOn(counter, '2026-10-07'), { day: '2026-10-07', made: 2, limit: 2, left: 0 });
	assert.equal(callsOn(counter, '2026-10-08').left, 2);
	const old = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`2026-08-${String(i + 1).padStart(2, '0')}`, 1]));
	assert.equal(Object.keys(countCall({ dailyLimit: 2, days: old }, '2026-10-07').days).length, 30);
});

test('the day follows the time zone', () => {
	const instant = new Date('2026-10-07T22:30:00Z');
	assert.equal(dayIn('UTC', instant), '2026-10-07');
	assert.equal(dayIn('Europe/Paris', instant), '2026-10-08');
});

test('the next whole-repo review goes to a repository never reviewed, else to the oldest', () => {
	assert.equal(nextReview(['a/x', 'a/y'], { 'a/x': '2026-10-01' }), 'a/y');
	assert.equal(nextReview(['a/x', 'a/y'], { 'a/x': '2026-10-05', 'a/y': '2026-10-01' }), 'a/y');
	assert.equal(nextReview([]), null);
	assert.deepEqual(noteReview({ dailyLimit: 1 }, 'a/x', '2026-10-07'), { dailyLimit: 1, reviewed: { 'a/x': '2026-10-07' } });
});

test('the file store starts empty and keeps what it is given', () => {
	const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'sr-store-')), 'counter.json');
	const store = fileStore(file, 4);
	assert.deepEqual(store.read(), { dailyLimit: 4, days: {} });
	store.write(countCall(store.read(), '2026-10-07'));
	assert.deepEqual(store.read(), { dailyLimit: 4, days: { '2026-10-07': 1 } });
	fs.rmSync(path.dirname(file), { recursive: true, force: true });
});
