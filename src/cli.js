#!/usr/bin/env node
// second-reader <page|pr|outage|audit|text|status|tally> ...
// Prints the report as Markdown on stdout. Exit codes: 0 done, 1 error, 2 usage,
// 3 reader unavailable, 4 daily limit or quota ceiling, 5 guard.

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createSecondReader, Stop, EXIT } from './review.js';

/** Split `--config <file>` and `--lang <en|fr>` from the positional arguments. */
export function parseArgs(argv) {
	const flags = {};
	const rest = [];
	for (let i = 0; i < argv.length; i++) {
		const flag = argv[i].match(/^--(config|lang)(?:=(.*))?$/);
		if (flag) flags[flag[1]] = flag[2] ?? argv[++i] ?? '';
		else if (argv[i] === '--help' || argv[i] === '-h') flags.help = true;
		else rest.push(argv[i]);
	}
	return { flags, rest };
}

async function loadConfig(flags) {
	const file = flags.config ? path.resolve(flags.config) : null;
	const config = file ? (await import(pathToFileURL(file).href)).default : {};
	return flags.lang !== undefined ? { ...config, locale: flags.lang } : config;
}

export async function main(argv, { log = console.log } = {}) {
	const { flags, rest } = parseArgs(argv);
	const [mode, ...args] = rest;
	const second = createSecondReader(await loadConfig(flags));
	if (flags.help || mode === 'help') return log(second.messages.usage.all);
	if (mode === 'status') return log(await second.status());
	if (mode === 'tally') return log(second.tally(args[0]));
	const modes = {
		page: ([url]) => second.page(url),
		pr: ([repo, number]) => second.pr(repo, number),
		outage: ([healthUrl, pageUrl, ...files]) => second.outage(healthUrl, pageUrl, files),
		audit: ([repo]) => second.audit(repo),
		text: ([file, ...recipient]) => second.text(file, recipient.join(' '))
	};
	if (!modes[mode]) throw new Stop(EXIT.usage, second.messages.usage.all);
	log(second.render(await modes[mode](args)));
}

/** Behind a proxy, Node's fetch only follows HTTPS_PROXY when NODE_USE_ENV_PROXY is set: run again with it. */
function behindProxy() {
	if (!process.env.HTTPS_PROXY || process.env.NODE_USE_ENV_PROXY) return false;
	const r = spawnSync(process.execPath, ['--no-warnings', fileURLToPath(import.meta.url), ...process.argv.slice(2)], { stdio: 'inherit', env: { ...process.env, NODE_USE_ENV_PROXY: '1' } });
	process.exit(r.status ?? EXIT.error);
}

// npm installs the command as a symbolic link: compare real paths.
if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
	behindProxy();
	main(process.argv.slice(2)).catch((e) => {
		console.error(e instanceof Stop ? e.message : `second-reader: ${e.message}`);
		process.exit(e instanceof Stop ? e.code : EXIT.error);
	});
}
