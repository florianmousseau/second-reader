// Every sentence the tool writes or sends, in English.

const LIST = 'Answer ONLY with a numbered list of objections, one per line, the most serious first, eight at most. No introduction, no conclusion. If you have none, answer exactly: No objection.';
const FORM = `${LIST} Use no tool and read no file: everything you need is below.`;

const redactionNote = 'The marks [token], [email], [phone], [iban] and [national-id] are values the tool removed before sending, not code: never report them as undefined or broken.';

export default {
	name: 'en',
	marks: { token: '[token]', email: '[email]', iban: '[iban]', phone: '[phone]', nationalId: '[national-id]' },
	redactionNote,
	seenTwice: '[seen by two readings]',

	cut: (what, sent, total) => `The ${what} below is cut: ${sent} of ${total} characters. Say nothing about what you cannot see.`,
	cutNote: (what, sent, total) => `_Cut: the ${what} was sent up to ${sent} of ${total} characters._`,
	capped: (what, max) => `The ${what} below was longer than ${max} characters: only the first ${max} were read. Say nothing about what you cannot see.`,
	cappedNote: (what, max) => `_Cut: the ${what} was longer than ${max} characters; only the first ${max} were read._`,
	what: { pageText: 'page text', diff: 'diff', probeAnswer: 'probe answer', probeCode: 'probe code', message: 'message' },

	angles: [
		'Angle of this reading: what loses money or data, or exposes them (wrong computation, non-atomic write, security, rights or licence).',
		'Angle of this reading: what the user or the visitor would see break (edge case, swallowed error, blocked path, silent failure, recovery after a failure).'
	],

	page: (url, text) =>
		[
			'You are a new reader: you have never seen this site and nobody told you about it.',
			`You are shown the screenshot and the visible text of ${url}. Say what is wrong on four points:`,
			'who this page is for, what one can do on it, where a visitor gets stuck, and which text is filler that does not serve the visitor.',
			FORM,
			redactionNote,
			'',
			'--- visible text ---',
			text
		].join('\n'),

	pr: ({ title, body, url }, diff) =>
		[
			`Here is a pull request (${url}) going to production. One question only: what breaks?`,
			'Bugs, regressions, forgotten edge cases, lost data, security. No style, no naming.',
			FORM,
			redactionNote,
			'',
			`--- title ---\n${title}`,
			`--- description ---\n${body || '(empty)'}`,
			`--- diff ---\n${diff}`
		].join('\n'),

	outage: ({ healthUrl, health, pageUrl, text, sources }) =>
		[
			`Here is the health probe of a site (${healthUrl}): its public answer, then its code. And the visible text of ${pageUrl}, a page of a visitor's path.`,
			'One question only: give exactly THREE ways to break this path that a visitor WOULD SEE and that this probe would leave green.',
			'For each, on one line: what breaks, what the visitor sees, and the check the probe lacks to see it (name the part of the code or of the answer).',
			'A failure the probe already sees does not count: read its code again before proposing it. No whole-host failure (the site is down, everyone sees it).',
			'Answer ONLY with a numbered list of three lines, the most likely first. No introduction, no conclusion. Use no tool and read no file: everything you need is below.',
			redactionNote,
			'',
			`--- answer of ${healthUrl} ---`,
			health,
			'--- code of the probe ---',
			sources || '(not provided: judge on the answer alone)',
			`--- visible text of ${pageUrl} ---`,
			text
		].join('\n'),

	audit: (repo, { since = null, judged = [], priority = '' } = {}) =>
		[
			`The current folder is a read-only copy of the repository ${repo}. Read the files you need, change none.`,
			...(since?.files?.length ? [`The rest of the repository was already reviewed at commit ${since.commit.slice(0, 12)} and its findings are judged. Since then these files changed: ${since.files.slice(0, 60).join(', ')}${since.files.length > 60 ? ` (and ${since.files.length - 60} more)` : ''}. Look into what they change and what they touch; elsewhere, report only a serious defect.`] : []),
			...(judged.length ? ['These findings of earlier reviews are already judged (kept: to fix or fixed; dismissed: false or without stakes). Do not repeat or rephrase them: come back to one only if the code made it worse, and say so.', ...judged.map((j) => `- [${j.verdict}] ${j.finding}`)] : []),
			'One question only: what will cost this repository dearly in six months?',
			'Look for: a misplaced abstraction that will force a rewrite, a critical path (money, data, what the visitor reads) without a test, a swallowed error that will hide a failure, a business rule written in two places that will diverge, a dependency or an external source whose fall breaks everything silently, data that can get corrupted.',
			...(priority ? [priority] : []),
			'Do NOT report what tooling already measures: lint, complexity, dead code, text duplication, coverage, dependency versions. No style, no naming, no formatting.',
			'Each objection names the file (and the function), says what will cost and why, and what should change.',
			LIST,
			redactionNote
		].join('\n'),
	auditAsText: (repo) => `Here is the repository ${repo}, file by file.`,
	repoSeparator: '--- the repository ---',

	text: ({ recipient, text }) =>
		[
			`You are the person this message is addressed to${recipient ? `: ${recipient}` : ''}. You receive it on your phone, between two other things, and you do not have the context of the person who wrote it.`,
			'Say what is wrong, on six points: what you are asked to do (if you do not know, say so); how long it takes you to read it all; what you do not understand (a word, an acronym, a reference); what offends you, bothers you, seems out of place or sounds like an order; what sounds written by a machine or by someone other than the person who signs; each question whose answer the sender could have found alone (a document they have, a public rule).',
			FORM,
			redactionNote,
			'',
			'--- the message ---',
			text
		].join('\n'),

	report: {
		title: ({ engine, passes, readers, subject }) => `### Second reading (${engine}${passes > 1 ? `, ${passes} passes` : ''}${readers.length ? `, readers ${readers.join(', ')}` : ''}) - ${subject}`,
		lead: ({ day, count, decider }) => `_${day}, ${count} objection${count === 1 ? '' : 's'}. ${decider} decides: each one is kept and fixed, or dismissed with the reason._`,
		reply: (decider) => `${decider}'s reply: TODO`,
		// The older form, `Reply of Claude:`, is still read.
		replyPrefix: (decider) => {
			const name = decider.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
			return new RegExp(`^(?:${name}'s reply|Reply of ${name})\\s*:\\s*`, 'i');
		},
		none: 'No objection.',
		redacted: (n) => `${n} value${n === 1 ? '' : 's'} redacted`,
		withheld: (files) => `not sent: ${files.join(', ')}`,
		guards: (parts) => `_Guards: ${parts.join('; ')}._`,
		silent: (names) => `_Silent readers: ${names.join('; ')}._`,
		twoPasses: /\d passes/,
		kept: /^(kept|fixed)/,
		dismissed: /^dismiss/,
		groups: {
			twice: 'two passes, seen twice',
			reader: (name) => `reader ${name}, seen once`,
			once: 'two passes, seen once',
			single: 'one pass'
		},
		tally: (group, n) => `${group}: ${n.kept} kept, ${n.dismissed} dismissed, ${n.open} unanswered`,
		noReport: 'no report found'
	},

	subject: {
		outage: (healthUrl, pageUrl) => `failures ${healthUrl} would not see on ${pageUrl}`,
		audit: (repo, copied) => `whole-repository review of ${repo} (${copied} files read)`,
		text: (file, recipient) => `${file}, read by ${recipient || 'its recipient'}`
	},

	refusal: ({ code, value }) =>
		({
			unreadable: 'unreadable URL',
			protocol: `protocol ${value} refused`,
			credentials: 'URL with credentials',
			'private-host': `non-public host (${value})`,
			'auth-parameter': `authentication parameter in the URL (${value})`
		})[code],

	message: {
		guard: (reason) => `guard: ${reason}`,
		privateFile: (file) => `guard: ${file} holds personal data, it is not sent`,
		access: (detail) => `second reader unavailable: ${detail}`,
		absent: 'codex is not installed here (npm i -g @openai/codex)',
		signedOut: 'codex is not signed in (codex login)',
		expired: 'the Codex session expired: run `codex login` again',
		badSecrets: 'secrets() must return a string or an array of strings',
		noFileReader: 'this reader cannot read files, a whole-repository review would read nothing (the Windows sandbox of Codex runs no command: use Linux or macOS)',
		dailyLimit: ({ made, limit, day }) => `daily limit reached: ${made}/${limit} calls on ${day}`,
		quotaReached: (detail) => `quota ceiling reached: ${detail}`,
		quota: ({ read, fiveHours, week, ceiling }) => (read ? `quota ${fiveHours} % over five hours, ${week} % over the week (ceiling ${ceiling} %)` : 'quota unreadable, the daily count bounds alone'),
		quotaUnread: 'quota not read',
		nothingToReview: (repo) => `${repo}: no file to review`,
		status: ({ reader, state, detail, day, made, limit, quota }) => `${reader}: ${state}${detail ? `, ${detail}` : ''}\ncalls on ${day}: ${made}/${limit}\n${quota}`,
		usage: {
			all: 'usage: second-reader page <url> | pr <owner/repo> <number> | outage <health-url> <page-url> [probe-file...] | audit <owner/repo> | text <file> [recipient...] | status | tally <folder>',
			pr: 'usage: second-reader pr <owner/repo> <number>',
			outage: 'usage: second-reader outage <health-url> <page-url> [probe-file...]',
			audit: 'usage: second-reader audit <owner/repo>',
			text: 'usage: second-reader text <file> [recipient...]',
			tally: 'usage: second-reader tally <folder>'
		}
	}
};
