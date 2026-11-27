// One file for a host that installs scripts one by one: `dist/second-reader.mjs`,
// with the version and the hash of the sources it was built from.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { build } from 'esbuild';

const root = path.resolve(import.meta.dirname, '..');
const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const sources = fs.readdirSync(path.join(root, 'src'), { recursive: true }).filter((f) => f.endsWith('.js') && f !== 'cli.js').sort();
const hash = crypto.createHash('sha256');
for (const file of sources) hash.update(file.replaceAll('\\', '/')).update(fs.readFileSync(path.join(root, 'src', file)));
const banner = `// second-reader ${version} - sources sha256 ${hash.digest('hex')}\n// Built file, do not edit: https://github.com/florianmousseau/second-reader`;

await build({ entryPoints: [path.join(root, 'src', 'index.js')], bundle: true, format: 'esm', platform: 'node', target: 'node20', outfile: path.join(root, 'dist', 'second-reader.mjs'), banner: { js: banner }, legalComments: 'none' });
console.log(banner.split('\n')[0]);
