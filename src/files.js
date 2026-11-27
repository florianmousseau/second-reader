// Which files never leave, and how a repository is prepared for a whole-repo review.

import fs from 'node:fs';
import path from 'node:path';
import { redact, contextOf } from './redact.js';

const PRIVATE_FILES = [
	/(^|\/)\.env([._-]|$)/i,
	/\.env$/i,
	/(^|\/)\.envrc$/i,
	/\.dev\.vars$/i,
	/\.(pem|key|crt|cer|der|p8|p12|pfx|keystore|jks)$/i,
	/\.(tfvars|tfstate)(\.|$)/i,
	/(^|\/)id_(rsa|dsa|ed25519|ecdsa)$/,
	/(^|\/)\.(npmrc|netrc|pgpass|htpasswd|git-credentials)$/i,
	/(^|\/)\.(aws|ssh|gnupg|kube|docker)\//,
	/(^|\/)(auth|credentials|service-account[\w.-]*)\.json$/i,
	/(^|\/)credentials$/i,
	/(^|\/)secrets?(\/|\.|$)/i
];

/** True when the path holds a secret or personal data: it is never sent. `extra` adds patterns. */
export const isPrivateFile = (file, extra = []) => [...PRIVATE_FILES, ...extra].some((pattern) => pattern.test(file));

/** A path as git quotes it (`"a/caf\303\251/x"`), decoded. */
function unquoted(text) {
	if (!text.startsWith('"')) return text;
	const bytes = [];
	const body = text.slice(1, text.lastIndexOf('"'));
	for (let i = 0; i < body.length; i++) {
		if (body[i] !== '\\') bytes.push(...Buffer.from(body[i]));
		else if (/[0-7]/.test(body[i + 1])) (bytes.push(parseInt(body.slice(i + 1, i + 4), 8)), (i += 3));
		else bytes.push(...Buffer.from({ n: '\n', t: '\t' }[body[++i]] ?? body[i]));
	}
	return Buffer.from(bytes).toString('utf8');
}

/**
 * Every path a diff block names: its header, read at each place where it can
 * be cut (a path may hold spaces), and its `---`, `+++` and rename lines.
 */
export function pathsOfBlock(block) {
	const lines = block.split('\n');
	const paths = new Set();
	const header = lines[0].replace(/^diff --git /, '');
	const quoted = header.match(/^("(?:[^"\\]|\\.)*"|\S+) ("(?:[^"\\]|\\.)*")$|^("(?:[^"\\]|\\.)*") (\S+)$/);
	if (quoted) for (const part of quoted.slice(1).filter(Boolean)) paths.add(unquoted(part).replace(/^[ab]\//, ''));
	else for (let cut = header.indexOf(' b/'); cut >= 0; cut = header.indexOf(' b/', cut + 1)) (paths.add(header.slice(2, cut)), paths.add(header.slice(cut + 3)));
	for (const line of lines.slice(1)) {
		if (line.startsWith('@@')) break;
		const named = line.match(/^(?:--- |\+\+\+ |rename (?:from|to) |copy (?:from|to) )(.+)$/)?.[1];
		if (named && named !== '/dev/null') paths.add(unquoted(named.replace(/\t.*$/, '')).replace(/^[ab]\//, ''));
	}
	return [...paths];
}

/** Drop the private files from a unified diff. A block is dropped when any path it names is private. Returns the diff and the withheld paths. */
export function filterDiff(diff, extra = []) {
	const blocks = diff.split(/^(?=diff --git )/m);
	const withheld = [];
	const kept = blocks.filter((block) => {
		if (!block.startsWith('diff --git ')) return true;
		const secret = pathsOfBlock(block).filter((file) => isPrivateFile(file, extra));
		if (!secret.length) return true;
		withheld.push(secret.at(-1));
		return false;
	});
	return { diff: kept.join(''), withheld };
}

const NOT_REVIEWED = [
	/(^|\/)(node_modules|dist|build|vendor|\.svelte-kit|\.astro|coverage)\//,
	/(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|go\.sum|Cargo\.lock|poetry\.lock)$/,
	/\.(png|jpe?g|gif|webp|avif|ico|pdf|zip|gz|tgz|woff2?|ttf|otf|eot|mp[34]|webm|wasm|sqlite|db|parquet|bin|exe|dll)$/i,
	/\.min\.(js|css)$/
];

export const MAX_REVIEWED_FILE = 200_000;

/** True when a file goes to a whole-repo review: public, readable, neither generated nor a lockfile. */
export const isReviewable = (file, size, { extra = [], maxBytes = MAX_REVIEWED_FILE } = {}) =>
	!isPrivateFile(file, extra) && size <= maxBytes && !NOT_REVIEWED.some((pattern) => pattern.test(file));

/** Copy the reviewable files, redacted, from `source` to `target`. Returns the counts and the withheld paths. */
export function copyForReview(source, target, files, { secrets = [], marks, personal = [], extra = [] } = {}) {
	let copied = 0;
	let removed = 0;
	const withheld = [];
	for (const file of files) {
		const origin = path.join(source, file);
		const stat = fs.lstatSync(origin, { throwIfNoEntry: false });
		if (!stat?.isFile()) continue;
		if (!isReviewable(file, stat.size, { extra })) {
			if (isPrivateFile(file, extra)) withheld.push(file);
			continue;
		}
		const content = fs.readFileSync(origin, 'utf8');
		if (content.includes('\u0000')) continue;
		const clean = redact(content, { secrets, marks, personal, context: contextOf(file) });
		removed += clean.removed;
		fs.mkdirSync(path.dirname(path.join(target, file)), { recursive: true });
		fs.writeFileSync(path.join(target, file), clean.text);
		copied++;
	}
	return { copied, removed, withheld };
}

/** A prepared copy as one text, for a reader that cannot open files. Smallest files first. */
export function repoAsText(directory) {
	const files = fs.readdirSync(directory, { recursive: true }).filter((f) => fs.statSync(path.join(directory, f)).isFile());
	return files
		.map((f) => ({ f, size: fs.statSync(path.join(directory, f)).size }))
		.sort((a, b) => a.size - b.size)
		.map(({ f }) => `// ---- ${f.replaceAll('\\', '/')}\n${fs.readFileSync(path.join(directory, f), 'utf8')}`)
		.join('\n');
}

/**
 * Read the given source files as one text. A private file is never read.
 * `clean(text, file)` redacts each file before the whole is cut to `maxChars`.
 */
export function sourcesAsText(files, { read = (f) => fs.readFileSync(f, 'utf8'), extra = [], maxChars = 40_000, clean = (text) => text } = {}) {
	const withheld = [];
	const parts = [];
	for (const file of files) {
		const normal = file.replaceAll('\\', '/');
		const target = fs.existsSync(file) ? fs.realpathSync(file).replaceAll('\\', '/') : normal;
		if (isPrivateFile(normal, extra) || isPrivateFile(target, extra)) {
			withheld.push(normal);
			continue;
		}
		parts.push(`// ---- ${path.basename(normal)}\n${clean(read(file), normal)}`);
	}
	const whole = parts.join('\n');
	return { sources: whole.slice(0, maxChars), withheld, length: whole.length };
}
