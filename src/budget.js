// A second opinion costs quota. Two bounds hold before every call: a daily
// count kept in a file, and the account's own quota when the reader exposes it.

import fs from 'node:fs';

export const KEPT_DAYS = 30;

/** The calendar day of an instant in a time zone, as YYYY-MM-DD. */
export const dayIn = (timeZone, instant = new Date()) => new Intl.DateTimeFormat('sv-SE', { timeZone }).format(instant);

/** The calls made on a day and what is left. `left` at zero: no more calls. */
export function callsOn(counter, day) {
	const made = counter.days?.[day] ?? 0;
	return { day, made, limit: counter.dailyLimit, left: Math.max(0, counter.dailyLimit - made) };
}

/** Count one call. Only the last thirty days are kept. */
export function countCall(counter, day) {
	const days = { ...counter.days, [day]: (counter.days?.[day] ?? 0) + 1 };
	const kept = Object.keys(days).sort().slice(-KEPT_DAYS);
	return { ...counter, days: Object.fromEntries(kept.map((d) => [d, days[d]])) };
}

/** Record the day a repository was last reviewed as a whole. */
export const noteReview = (counter, repo, day) => ({ ...counter, reviewed: { ...counter.reviewed, [repo]: day } });

/** The next repository to review: one never reviewed first, else the one reviewed longest ago. */
export function nextReview(repos, reviewed = {}) {
	const never = repos.find((r) => !reviewed[r]);
	return never ?? [...repos].sort((a, b) => reviewed[a].localeCompare(reviewed[b]))[0] ?? null;
}

/**
 * A counter kept in a JSON file: `{ dailyLimit, days, reviewed }`. `dailyLimit`,
 * when given, wins over the one in the file; else the file's, else 10. The file
 * is replaced in one rename, so a reader never sees it half written. There is
 * no lock: two processes counting at the same instant can lose one call.
 */
export function fileStore(file, dailyLimit) {
	return {
		file,
		read() {
			let kept = {};
			if (fs.existsSync(file)) {
				try {
					kept = JSON.parse(fs.readFileSync(file, 'utf8'));
				} catch (error) {
					throw new Error(`the counter ${file} is not readable JSON (${error.message}): fix or delete it`);
				}
			}
			if (kept === null || typeof kept !== 'object' || Array.isArray(kept)) throw new Error(`the counter ${file} does not hold an object: fix or delete it`);
			return { days: {}, ...kept, dailyLimit: dailyLimit ?? kept.dailyLimit ?? 10 };
		},
		write(counter) {
			const draft = `${file}.${process.pid}.tmp`;
			fs.writeFileSync(draft, JSON.stringify(counter, null, '\t') + '\n');
			fs.renameSync(draft, file);
		}
	};
}
