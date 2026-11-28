// The five readings: a page, a pull request, an outage drill, a whole
// repository, a message. Each one holds the same order: guards first, then the
// reader's state, then the budget, and only then a call.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import en from './locales/en.js';
import fr from './locales/fr.js';
import { redact, redactDiff, contextOf } from './redact.js';
import { isPrivateFile, filterDiff, pathsOfBlock, copyForReview, repoAsText, sourcesAsText } from './files.js';
import { refuseResolvedUrl } from './url.js';
import { dayIn, callsOn, countCall, noteReview, fileStore } from './budget.js';
import { parseObjections, changedLines, merge } from './objections.js';
import { readPage, readBody, screenshot, MAX_TEXT, MAX_BODY } from './page.js';
import { toMarkdown, tallyReports } from './report.js';
import { codexReader } from './readers/codex.js';
import { runSync } from './run.js';

export const LOCALES = { en, fr };

/** Exit codes of the command: a caller tells a refusal from a failure. */
export const EXIT = { ok: 0, error: 1, usage: 2, access: 3, limit: 4, guard: 5 };

/** A refusal with its exit code. */
export class Stop extends Error {
	constructor(code, message) {
		super(message);
		this.code = code;
	}
}

/**
 * Ask the extra readers in parallel. Each marks its objections with its name;
 * a reader that fails stays silent, with its reason.
 */
export async function listen(prompt, readers) {
	const answers = await Promise.allSettled(readers.map(async (reader) => reader.ask(prompt)));
	const heard = [];
	const silent = [];
	answers.forEach((answer, i) => {
		if (answer.status === 'rejected') return silent.push(String(answer.reason?.message ?? answer.reason));
		heard.push({ name: readers[i].name, model: readers[i].model, list: parseObjections(String(answer.value ?? '')).map((o) => `[${readers[i].name}] ${o}`) });
	});
	return { heard, silent };
}

/**
 * Build the second reader.
 *
 * - `locale`: 'en', 'fr' or a locale object; `messages` overrides some of its messages.
 * - `decider`: who answers each objection in the report.
 * - `store`: where the daily count lives (`fileStore`), `timeZone`: the day it counts in.
 * - `quotaCeiling`: percent of the reader's own quota at which no call is made.
 * - `secrets()`: known secret values, removed from everything sent: a string or an array of strings, or a promise of one.
 * - `personal`: `[pattern, markName]` pairs of personal data to remove, added to the built-in ones.
 * - `extraPrivate`: path patterns never sent, added to the built-in ones.
 * - `extraMarks`: `[{ mark, group }]`, marks your own tooling puts at the head of an objection, counted apart by the tally.
 * - `reader`: the second model (`codexReader()`); `extraReaders()`: other models asked on large reviews.
 * - `defaultOwner`: the owner of a repository named without one.
 * - `screenshot`: also send a screenshot of a page. Off by default: the browser follows what the page
 *   tells it to (a script, a meta refresh), which no guard here can check.
 */
export function createSecondReader(options = {}) {
	const c = {
		locale: en,
		messages: {},
		decider: 'Claude',
		timeZone: 'UTC',
		store: fileStore('.second-reader.json'),
		quotaCeiling: 90,
		secrets: () => [],
		personal: [],
		extraPrivate: [],
		extraMarks: [],
		lookup: undefined,
		reader: codexReader(),
		extraReaders: () => [],
		defaultOwner: null,
		twoPassThreshold: 300,
		maxDiff: 80_000,
		maxText: MAX_TEXT,
		maxProbe: 40_000,
		maxBody: MAX_BODY,
		auditTimeoutMs: 20 * 60_000,
		screenshot: false,
		chrome: undefined,
		run: runSync,
		fetcher: (...args) => fetch(...args),
		warn: (line) => console.error(line),
		...options
	};
	const locale = typeof c.locale === 'string' ? LOCALES[c.locale] : c.locale;
	if (!locale?.message) throw new Stop(EXIT.usage, `unknown locale "${c.locale}": ${Object.keys(LOCALES).join(' or ')}`);
	const m = { ...locale.message, ...c.messages, usage: { ...locale.message.usage, ...c.messages.usage } };
	const today = () => dayIn(c.timeZone);
	const clean = (text, secrets, file) => redact(text ?? '', { secrets, marks: locale.marks, personal: c.personal, context: file ? contextOf(file) : 'auto' });
	/**
	 * Cut a text that is already redacted, and say so: a secret is never cut in two before it is looked for.
	 * `cap.max` is set when the body was cut before redaction, at `maxBody`.
	 */
	const cutTo = (text, max, what, cap = {}) => {
		const said = [];
		if (cap.max) said.push([locale.capped(what, cap.max), locale.cappedNote(what, cap.max)]);
		if (text.length > max) said.push([locale.cut(what, max, text.length), locale.cutNote(what, max, text.length)]);
		return { text: text.slice(0, max), told: said.map(([told]) => `\n${told}`).join(''), notes: said.map(([, note]) => note) };
	};
	const guard = (refusal) => {
		if (refusal) throw new Stop(EXIT.guard, m.guard(locale.refusal(refusal)));
	};
	/** A URL is checked on its text, then on what its name resolves to. */
	const guardUrl = async (url) => guard(await refuseResolvedUrl(url ?? '', c.lookup ? { lookup: c.lookup } : {}));
	/** A body is cut at `maxBody` before it is redacted: a hostile diff or page must not keep the redactor busy for minutes. */
	const capText = (text, cap) => (text.length > c.maxBody ? ((cap.max = c.maxBody), text.slice(0, c.maxBody)) : text);
	const readPublicPage = (url, cap = {}) => readPage(url, { fetcher: c.fetcher, check: guardUrl, maxBody: c.maxBody, onCut: (max) => (cap.max = max) });
	async function knownSecrets() {
		const given = await c.secrets();
		const list = typeof given === 'string' ? [given] : given;
		if (!Array.isArray(list) || list.some((v) => typeof v !== 'string')) throw new Stop(EXIT.usage, m.badSecrets);
		return list;
	}

	/** The reader's state, checked against its account when it exposes one. */
	async function verifiedState() {
		const base = c.reader.state?.() ?? { state: 'ok' };
		if (base.state !== 'ok' || !c.reader.quota) return base;
		const response = await c.reader.quota();
		if (c.reader.expired?.(response)) return { state: 'signed-out', detail: m.expired };
		return { ...base, response };
	}

	function requireReader() {
		const state = c.reader.state?.() ?? { state: 'ok' };
		if (state.state !== 'ok') throw new Stop(EXIT.access, m.access(state.detail ?? (state.state === 'absent' ? m.absent : m.signedOut)));
	}

	async function requireBudget() {
		const calls = callsOn(c.store.read(), today());
		if (!calls.left) throw new Stop(EXIT.limit, m.dailyLimit(calls));
		if (!c.reader.quota) return;
		const response = await c.reader.quota();
		if (c.reader.expired?.(response)) throw new Stop(EXIT.access, m.access(m.expired));
		const quota = c.reader.judge?.(response, c.quotaCeiling) ?? { read: false, left: true };
		if (!quota.left) throw new Stop(EXIT.limit, m.quotaReached(m.quota(quota)));
		if (!quota.read) c.warn(`second-reader: ${m.quota(quota)}`);
	}

	/** The call is counted before it is made: one that fails has still spent quota. */
	async function countAndAsk(prompt, askOptions) {
		c.store.write(countCall(c.store.read(), today()));
		return parseObjections(String((await c.reader.ask(prompt, askOptions)) ?? ''));
	}

	/**
	 * One reading, or two under the two angles when `twice` and the daily count
	 * leaves room for two, then the extra readers on `forExtra`.
	 */
	async function read(prompt, twice, askOptions, forExtra = prompt) {
		if (!twice) return { list: await countAndAsk(prompt, askOptions), passes: 1 };
		const main = [];
		const failed = [];
		if (callsOn(c.store.read(), today()).left < 2) main.push(await countAndAsk(prompt, askOptions));
		else {
			// A second pass that fails does not lose the first: it is named among the silent readers.
			for (const angle of locale.angles) {
				try {
					main.push(await countAndAsk(`${prompt}\n${angle}`, askOptions));
				} catch (error) {
					if (!main.length) throw error;
					failed.push(`${c.reader.name}: ${error.message}`);
				}
			}
		}
		const extra = await c.extraReaders();
		const { heard, silent } = extra.length ? await listen(typeof forExtra === 'function' ? forExtra() : forExtra, extra) : { heard: [], silent: [] };
		const list = [...main, ...heard.map((h) => h.list)].reduce((a, b) => merge(a, b, locale.seenTwice));
		return { list, passes: main.length, readers: heard.map((h) => h.name), silent: [...failed, ...silent] };
	}

	function gh(args) {
		const r = c.run('gh', args, { maxBuffer: 64 * 1024 * 1024 });
		if (r.status !== 0) throw new Error(`gh ${args.slice(0, 2).join(' ')} exits with ${r.status ?? r.error?.code}: ${String(r.stderr).trim().slice(0, 160)}`);
		return r.stdout;
	}

	function git(args) {
		const r = c.run('git', args, { maxBuffer: 64 * 1024 * 1024 });
		if (r.status !== 0) throw new Error(`git ${args.slice(2, 3).join(' ')} exits with ${r.status ?? r.error?.code}: ${String(r.stderr).trim().slice(0, 160)}`);
		return r.stdout;
	}

	/** `owner/name`, with the default owner when none is given; anything else is refused before it reaches a command line. */
	function fullName(repo, usage) {
		const name = repo && !repo.includes('/') && c.defaultOwner ? `${c.defaultOwner}/${repo}` : repo;
		if (!/^(?![.-])[\w.-]+\/(?![.-]|\.+$)[\w.-]+$/.test(name ?? '')) throw new Stop(EXIT.usage, usage);
		return name;
	}

	/** A new reader looks at a public page: who it is for, what one can do, where a visitor gets stuck. */
	async function page(url) {
		if (!url) throw new Stop(EXIT.usage, m.usage.all);
		await guardUrl(url);
		requireReader();
		await requireBudget();
		const cap = {};
		const { text, removed } = clean(await readPublicPage(url, cap), await knownSecrets());
		const cut = cutTo(text, c.maxText, locale.what.pageText, cap);
		const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'second-reader-shot-'));
		try {
			const image = c.screenshot ? screenshot(url, path.join(folder, 'page.png'), c.chrome ? { chrome: c.chrome } : {}) : null;
			return { subject: url, list: await countAndAsk(locale.page(url, cut.text) + cut.told, { image }), removed, notes: cut.notes };
		} finally {
			fs.rmSync(folder, { recursive: true, force: true });
		}
	}

	/** One question on a pull request: what breaks? Read twice, under two angles, above the threshold. */
	async function pr(repo, number) {
		if (!/^\d+$/.test(number ?? '')) throw new Stop(EXIT.usage, m.usage.pr);
		const name = fullName(repo, m.usage.pr);
		requireReader();
		await requireBudget();
		const view = JSON.parse(gh(['pr', 'view', number, '--repo', name, '--json', 'title,body,url']));
		const cap = {};
		const { diff, withheld } = filterDiff(capText(gh(['pr', 'diff', number, '--repo', name]), cap), c.extraPrivate);
		const secrets = await knownSecrets();
		const parts = [clean(view.title, secrets), clean(view.body, secrets), redactDiff(diff, { secrets, marks: locale.marks, personal: c.personal, pathOf: (block) => pathsOfBlock(block).at(-1) })];
		const [title, body, cleanDiff] = parts.map((p) => p.text);
		const removed = parts.reduce((n, p) => n + p.removed, 0);
		const cut = cutTo(cleanDiff, c.maxDiff, locale.what.diff, cap);
		const reading = await read(locale.pr({ title, body, url: view.url }, cut.text) + cut.told, changedLines(cut.text) > c.twoPassThreshold);
		return { subject: view.url, ...reading, removed, withheld, notes: cut.notes };
	}

	/** The outage drill: three ways to break a visitor's path that the health probe would leave green. */
	async function outage(healthUrl, pageUrl, files = []) {
		if (!healthUrl || !pageUrl) throw new Stop(EXIT.usage, m.usage.outage);
		for (const url of [healthUrl, pageUrl]) await guardUrl(url);
		const secrets = await knownSecrets();
		let removed = 0;
		const redactFile = (text, file) => {
			const done = clean(text, secrets, file);
			removed += done.removed;
			return done.text;
		};
		const { sources, withheld, length } = sourcesAsText(files, { extra: c.extraPrivate, maxChars: c.maxProbe, clean: redactFile });
		requireReader();
		await requireBudget();
		const healthAnswer = await c.fetcher(healthUrl, { signal: AbortSignal.timeout(60_000), headers: { 'cache-control': 'no-cache' }, redirect: 'error' });
		const caps = [{}, {}];
		const parts = [await readBody(healthAnswer, c.maxBody, (max) => (caps[0].max = max)), await readPublicPage(pageUrl, caps[1])].map((t) => clean(t, secrets));
		removed += parts.reduce((n, p) => n + p.removed, 0);
		const health = cutTo(parts[0].text, c.maxText, locale.what.probeAnswer, caps[0]);
		const page = cutTo(parts[1].text, c.maxText, locale.what.pageText, caps[1]);
		const told = health.told + page.told + (length > c.maxProbe ? `\n${locale.cut(locale.what.probeCode, c.maxProbe, length)}` : '');
		const notes = [...health.notes, ...page.notes, length > c.maxProbe ? locale.cutNote(locale.what.probeCode, c.maxProbe, length) : null].filter(Boolean);
		const list = await countAndAsk(locale.outage({ healthUrl, health: health.text, pageUrl, text: page.text, sources }) + told);
		return { subject: locale.subject.outage(healthUrl, pageUrl), list, removed, withheld, notes };
	}

	/** The recipient reads a message before it leaves. A private file is never sent. */
	async function text(file, recipient = '') {
		if (!file) throw new Stop(EXIT.usage, m.usage.text);
		const normal = file.replaceAll('\\', '/');
		// A link is judged on what it points to as well.
		const target = fs.existsSync(file) ? fs.realpathSync(file).replaceAll('\\', '/') : normal;
		for (const name of [normal, target]) if (isPrivateFile(name, c.extraPrivate)) throw new Stop(EXIT.guard, m.privateFile(name));
		requireReader();
		await requireBudget();
		const { text: cleanText, removed } = clean(fs.readFileSync(file, 'utf8'), await knownSecrets(), normal);
		const cut = cutTo(cleanText, c.maxText, locale.what.message);
		const list = await countAndAsk(locale.text({ recipient, text: cut.text }) + cut.told);
		return { subject: locale.subject.text(path.basename(file), recipient), list, removed, notes: cut.notes };
	}

	/**
	 * The whole-repository review: what will cost in six months? The reader gets a
	 * redacted copy and reads it with its own commands; the extra readers get the
	 * same copy as one text. `promptOptions`: `since`, `judged`, `priority`.
	 */
	async function audit(repo, promptOptions = {}) {
		const name = fullName(repo, m.usage.audit);
		if (c.reader.readsFiles !== true) throw new Stop(EXIT.access, m.access(m.noFileReader));
		requireReader();
		await requireBudget();
		const root = fs.mkdtempSync(path.join(os.tmpdir(), 'second-reader-audit-'));
		try {
			const clone = path.join(root, 'clone');
			const copy = path.join(root, 'copy');
			gh(['repo', 'clone', name, clone, '--', '--depth', '1', '--quiet']);
			const files = git(['-C', clone, 'ls-files', '-z']).split('\0').filter(Boolean);
			const { copied, removed, withheld } = copyForReview(clone, copy, files, { secrets: await knownSecrets(), marks: locale.marks, personal: c.personal, extra: c.extraPrivate });
			fs.rmSync(clone, { recursive: true, force: true });
			if (!copied) throw new Stop(EXIT.error, m.nothingToReview(name));
			const prompt = locale.audit(name, promptOptions);
			const asText = () => [locale.auditAsText(name), ...prompt.split('\n').slice(1)].join('\n') + `\n\n${locale.repoSeparator}\n${repoAsText(copy)}`;
			const reading = await read(prompt, true, { cwd: copy, timeoutMs: c.auditTimeoutMs }, asText);
			c.store.write(noteReview(c.store.read(), name, today()));
			return { subject: locale.subject.audit(name, copied), ...reading, removed, withheld };
		} finally {
			fs.rmSync(root, { recursive: true, force: true });
		}
	}

	/** Is the reader there, how many calls today, where the quota stands. */
	async function status() {
		const state = await verifiedState();
		const calls = callsOn(c.store.read(), today());
		const ok = state.state === 'ok';
		const quota = ok && c.reader.judge ? m.quota(c.reader.judge(state.response, c.quotaCeiling)) : m.quotaUnread;
		const detail = state.detail ?? (ok ? '' : state.state === 'absent' ? m.absent : m.signedOut);
		return m.status({ reader: c.reader.name, state: state.state, detail, day: calls.day, made: calls.made, limit: calls.limit, quota });
	}

	/** Count the verdicts of the answered reports of a folder, one line per kind of reading. */
	function tally(folder) {
		if (!folder) throw new Stop(EXIT.usage, m.usage.tally);
		const reports = fs.readdirSync(folder).filter((f) => f.endsWith('.md')).map((f) => fs.readFileSync(path.join(folder, f), 'utf8'));
		const lines = Object.entries(tallyReports(reports, { locale, decider: c.decider, extraMarks: c.extraMarks })).map(([group, n]) => locale.report.tally(group, n));
		return lines.join('\n') || locale.report.noReport;
	}

	/** The Markdown report of a review, dated today. */
	const render = (review) => toMarkdown({ ...review, day: today(), engine: c.reader.name }, { locale, decider: c.decider });

	return { page, pr, outage, text, audit, status, tally, render, verifiedState, locale, messages: m };
}
