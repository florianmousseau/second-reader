// What a visitor sees of a page: its visible text, and a screenshot when a browser is at hand.

import fs from 'node:fs';
import { spawnSync } from 'node:child_process';

export const MAX_TEXT = 12_000;
/** What is read of a body before redaction: a hostile page or diff must not keep the redactor busy for minutes. */
export const MAX_BODY = 2_000_000;

const NAMED = { nbsp: ' ', lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' };

/** Decode the entities of a text once: `&amp;lt;` stays `&lt;`. */
const decoded = (text) =>
	text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, name) => {
		if (name[0] !== '#') return NAMED[name.toLowerCase()] ?? all;
		const code = name[1].toLowerCase() === 'x' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
		return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : all;
	});

/** Remove what lies between each `open` and the `close` that follows it, in one pass. An unclosed block runs to the end. */
function without(html, open, closeOf) {
	const lower = html.toLowerCase();
	let out = '';
	let from = 0;
	for (let match; (match = open.exec(lower)); ) {
		if (match.index < from) continue;
		out += `${html.slice(from, match.index)} `;
		const close = closeOf(match);
		const end = lower.indexOf(close, match.index + match[0].length);
		from = end < 0 ? html.length : end + close.length;
		open.lastIndex = from;
	}
	return out + html.slice(from);
}

/**
 * The text of an HTML document: no script, no style, entities decoded. An
 * element hidden by an attribute or a style is still read. The text is cut at
 * `maxChars` when one is given.
 */
export function visibleText(html, maxChars = Infinity) {
	const noComment = without(html, /<!--/g, () => '-->');
	const noBlock = without(noComment, /<(script|style|noscript|svg|template)\b/g, (match) => `</${match[1]}>`);
	const text = noBlock.replace(/<(br|\/p|\/div|\/li|\/h\d|\/tr)\b[^<>]*>/gi, '\n').replace(/<[^<>]+>/g, ' ');
	return decoded(text)
		.replace(/\u00a0/g, ' ')
		.replace(/[ \t]+/g, ' ')
		.replace(/\n\s*\n+/g, '\n')
		.trim()
		.slice(0, maxChars);
}

const MAX_REDIRECTS = 5;

/**
 * The text of a response, `max` characters at most: the rest is not downloaded.
 * `onCut(max)` is called when the body was longer.
 */
export async function readBody(response, max = MAX_BODY, onCut = () => {}) {
	const reader = response.body?.getReader?.();
	let text = '';
	if (!reader) text = await response.text();
	else {
		const decoder = new TextDecoder();
		for (let chunk; text.length <= max && !(chunk = await reader.read()).done; ) text += decoder.decode(chunk.value, { stream: true });
		await reader.cancel().catch(() => {});
	}
	if (text.length <= max) return text;
	onCut(max);
	return text.slice(0, max);
}

/**
 * Fetch a page and return its visible text, whole up to `maxBody` characters
 * of HTML (`onCut(maxBody)` is called beyond): it is cut after it is redacted,
 * not before. Redirects are followed by hand: `check(url)` is asked before
 * each hop and throws to refuse it.
 */
export async function readPage(url, { fetcher = fetch, maxChars = Infinity, maxBody = MAX_BODY, onCut, check = async () => {} } = {}) {
	let current = url;
	for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
		await check(current);
		const response = await fetcher(current, { signal: AbortSignal.timeout(30_000), redirect: 'manual' });
		const next = response.status >= 300 && response.status < 400 ? response.headers?.get('location') : null;
		if (next) {
			current = new URL(next, current).href;
			continue;
		}
		if (!response.ok) throw new Error(`${current} answers ${response.status}`);
		return visibleText(await readBody(response, maxBody, onCut), maxChars);
	}
	throw new Error(`${url} redirects more than ${MAX_REDIRECTS} times`);
}

/**
 * A screenshot of the first screen, taken by a headless Chromium (`chrome`, else
 * the CHROME variable, else `chromium`). Returns null when no browser answers:
 * the review then runs on the text alone.
 */
export function screenshot(url, file, { chrome = process.env.CHROME || 'chromium', proxy = process.env.HTTPS_PROXY } = {}) {
	const viaProxy = proxy ? [`--proxy-server=${proxy}`] : [];
	const r = spawnSync(chrome, ['--headless=new', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--window-size=1280,2000', ...viaProxy, `--screenshot=${file}`, url], { timeout: 60_000 });
	return r.status === 0 && fs.existsSync(file) ? file : null;
}
