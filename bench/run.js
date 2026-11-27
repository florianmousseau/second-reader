// Measure the redactor, both ways.
//
//   node bench/run.js                 the two lists of bench/cases.js
//   node bench/run.js <folder>...     and every text file of these folders: each
//                                     removal is printed, to be judged by hand
//
// On published source code a removal is almost always a mistake: the listing is
// the over-redaction of the tool on real code.

import fs from 'node:fs';
import path from 'node:path';
import { redact, contextOf } from '../src/redact.js';
import { isReviewable } from '../src/files.js';
import { PLANTED, ORDINARY } from './cases.js';

/** The planted secrets that survive, and the ordinary lines that are changed. */
export function measureCases() {
	const leaked = PLANTED.filter((c) => redact(c.text, { context: c.context ?? 'auto' }).text.includes(c.secret));
	const changed = ORDINARY.filter((c) => redact(c.text).text !== c.text);
	return { planted: PLANTED.length, leaked, ordinary: ORDINARY.length, changed };
}

/** Every removal made in the text files of a folder, with the rule that made it. */
export function measureFolder(folder) {
	const removals = [];
	let files = 0;
	let lines = 0;
	for (const entry of fs.readdirSync(folder, { recursive: true })) {
		const file = path.join(folder, entry);
		const stat = fs.statSync(file);
		const relative = entry.replaceAll('\\', '/');
		if (!stat.isFile() || !isReviewable(relative, stat.size)) continue;
		const content = fs.readFileSync(file, 'utf8');
		if (content.includes('\u0000')) continue;
		files++;
		lines += content.split('\n').length;
		redact(content, { context: contextOf(relative), onRemove: (rule, value) => removals.push({ file: relative, rule, value }) });
	}
	return { folder, files, lines, removals };
}

function main(folders) {
	const { planted, leaked, ordinary, changed } = measureCases();
	console.log(`planted secrets: ${planted - leaked.length} of ${planted} removed`);
	for (const c of leaked) console.log(`  leaks${c.miss ? ' (known)' : ' (NEW)'}: ${JSON.stringify(c.text)}`);
	console.log(`ordinary lines: ${ordinary - changed.length} of ${ordinary} unchanged`);
	for (const c of changed) console.log(`  changed${c.harmed ? ' (known)' : ' (NEW)'}: ${JSON.stringify(c.text)} -> ${JSON.stringify(redact(c.text).text)}`);
	for (const folder of folders) {
		const { files, lines, removals } = measureFolder(folder);
		const counts = {};
		for (const r of removals) counts[r.rule] = (counts[r.rule] ?? 0) + 1;
		const byRule = Object.entries(counts).map(([rule, n]) => `${rule} ${n}`);
		console.log(`\n${folder}: ${files} files, ${lines} lines, ${removals.length} removals (${byRule.join(', ') || 'none'})`);
		for (const r of removals) console.log(`  ${r.rule}\t${r.file}\t${JSON.stringify(r.value.slice(0, 70))}`);
	}
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.dirname, 'run.js')) main(process.argv.slice(2));
