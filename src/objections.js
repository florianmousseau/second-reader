// A reader answers in prose. The decider needs a list it can answer line by line,
// and what two independent readings both saw comes first.

const ITEM = /^(?:#{1,6}\s*)?(?:\*\*)?(?:\d+[.)]|[-*\u2022])(?:\*\*)?\s+(.*)$/;
// A reader that has nothing to say, whatever it adds after saying so.
const NOTHING = /^(?:no (?:blocking |major |real )?(?:objections?|issues?|problems?)(?: found)?(?: in [^.]{1,40})?|none|nothing(?: to (?:report|object))?|lgtm|looks good(?: to me)?|aucune objection|rien(?: [aà] signaler)?)(?:[.!](?:\s.*)?)?$/i;

/**
 * The objections of a free-form answer, one per entry, without their numbers.
 * A list item opens an objection. What follows it without a blank line stays
 * with it: an indented line, a sub-bullet, a fenced block. A paragraph after
 * a blank line is a conclusion and is left out. An answer without a list is
 * one objection, unless it says there is none (`nothing`).
 */
export function parseObjections(answer, { nothing = NOTHING } = {}) {
	const items = [];
	let open = false;
	let fenced = false;
	for (const line of answer.split('\n')) {
		const fence = /^\s*(```|~~~)/.test(line);
		if (fence || fenced) {
			if (fence) fenced = !fenced;
			if (items.length && (open || fenced || fence)) items[items.length - 1] += `\n${line.trimEnd()}`;
			continue;
		}
		const indented = /^\s{2,}/.test(line);
		const start = indented ? null : line.trim().match(ITEM);
		if (start) (items.push(start[1].trim().replace(/^([^*]*)\*\*(?!.*\*\*)/, '$1')), (open = true));
		else if (!line.trim()) open = false;
		else if (items.length && (open || indented)) items[items.length - 1] += ` ${line.trim().replace(/^[-*\u2022]\s+/, '')}`;
	}
	const plain = (text) => text.trim().replace(/\s+/g, ' ').replace(/^[*_]+|[*_]+$/g, '');
	if (items.length === 1 && nothing.test(plain(items[0]))) return [];
	const raw = plain(answer);
	return items.length ? items : raw && !nothing.test(raw) ? [raw] : [];
}

/** The added or removed lines of a diff, file headers excluded. */
export const changedLines = (diff) => diff.split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---) /.test(l)).length;

const unaccented = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const words = (t) => new Set(unaccented(t).match(/[a-z0-9_]{4,}/g) ?? []);
const flat = (t) => unaccented(t).replace(/\s+/g, ' ').trim();
const codeSpans = (t) => new Set([...t.matchAll(/`([^`]+)`/g)].map((m) => m[1].toLowerCase()));
const shared = (a, b) => [...a].filter((x) => b.has(x)).length;

/** True when two objections name the same defect: many shared words, or the same code span and a few words. */
export function sameObjection(a, b) {
	if (flat(a) === flat(b)) return true;
	const [wa, wb] = [words(a), words(b)];
	const jaccard = shared(wa, wb) / (new Set([...wa, ...wb]).size || 1);
	return jaccard >= 0.35 || (shared(codeSpans(a), codeSpans(b)) > 0 && jaccard >= 0.15);
}

/**
 * Merge two readings: what both saw first, marked with `mark`, then the rest
 * of the first, then of the second. Reduce over several readings to merge more.
 */
export function merge(first, second, mark) {
	const unmarked = (o) => o.replace(mark, '').trim();
	const remaining = [...second];
	const twice = [];
	const onlyFirst = [];
	for (const objection of first) {
		const i = remaining.findIndex((other) => sameObjection(unmarked(objection), unmarked(other)));
		if (i < 0) {
			onlyFirst.push(objection);
			continue;
		}
		twice.push(`${mark} ${unmarked(objection)}`);
		remaining.splice(i, 1);
	}
	return [...twice, ...onlyFirst, ...remaining];
}
