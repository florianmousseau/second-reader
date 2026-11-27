// The report the decider answers, and the count of what it answered.

/** The Markdown of a review: each objection numbered, with the place of the decider's reply under it. */
export function toMarkdown({ subject, day, list, removed = 0, withheld = [], passes = 1, readers = [], silent = [], notes = [], engine = 'Codex' }, { locale, decider = 'Claude' }) {
	const r = locale.report;
	const lines = [r.title({ engine, passes, readers, subject }), '', r.lead({ day, count: list.length, decider }), ''];
	// Continuation lines are indented: a line of a quoted block never reads as the next item.
	list.forEach((objection, i) => lines.push(`${i + 1}. ${objection.replace(/\n/g, '\n     ')}`, `   - ${r.reply(decider)}`, ''));
	if (!list.length) lines.push(r.none, '');
	const guards = [removed ? r.redacted(removed) : '', withheld.length ? r.withheld(withheld) : ''].filter(Boolean);
	if (guards.length) lines.push(r.guards(guards), '');
	if (silent.length) lines.push(r.silent(silent), '');
	for (const note of notes) lines.push(note, '');
	return lines.join('\n');
}

const unaccented = (t) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

/**
 * Count the verdicts written in answered reports: kept, dismissed or left open,
 * by kind of reading (one pass, two passes seen once or twice, each extra reader).
 * A reply counts as kept or dismissed by its first word; anything else is open.
 * This is the measure that says whether a second reading earns its place.
 */
export function tallyReports(reports, { locale, decider = 'Claude', extraMarks = [] }) {
	const r = locale.report;
	const groups = {};
	const note = (group, verdict) => {
		groups[group] ??= { kept: 0, dismissed: 0, open: 0 };
		groups[group][verdict]++;
	};
	for (const text of reports) {
		const twoPasses = r.twoPasses.test(text.split('\n')[0]);
		for (const block of text.split(/^\d+\. /m).slice(1)) {
			// The reply is the first sub-line: "Reply of Claude: kept..." or "**Dismissed.** ...".
			// Exactly three spaces: a deeper line belongs to the objection, whatever it starts with.
			const subLine = block.match(/^ {3}-\s+(.*)$/m)?.[1] ?? block.match(/^\s+-\s+(.*)$/m)?.[1] ?? '';
			const reply = unaccented(subLine.replace(r.replyPrefix(decider), '').replace(/^\*+/, ''));
			const verdict = r.dismissed.test(reply) ? 'dismissed' : r.kept.test(reply) ? 'kept' : 'open';
			const own = extraMarks.find(({ mark }) => block.startsWith(mark));
			const reader = block.match(/^\[([\w.-]+)\] /)?.[1];
			const group = own ? own.group : block.startsWith(locale.seenTwice) ? r.groups.twice : reader ? r.groups.reader(reader) : twoPasses ? r.groups.once : r.groups.single;
			note(group, verdict);
		}
	}
	return groups;
}
