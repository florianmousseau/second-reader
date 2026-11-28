import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redact, isCodeValue, filterDiff, isPrivateFile, isReviewable, refuseUrl, sourcesAsText, copyForReview, repoAsText } from '../src/index.js';

test('known secret values and token shapes are removed', () => {
	const token = 'ghp_' + 'a'.repeat(36);
	const text = `const key = "value-from-the-vault-123";\nAuthorization: ${token}\napi_key = "${'abcdefgh' + '12345'}"\n`;
	const { text: clean, removed } = redact(text, { secrets: ['value-from-the-vault-123'] });
	assert.ok(!clean.includes('value-from-the-vault-123'));
	assert.ok(!clean.includes(token));
	assert.ok(!clean.includes('abcdefgh12345'));
	assert.ok(removed >= 3);
});

test('a variable name is not a secret: code keeps its identifiers', () => {
	const code = [
		'\t\tsecret: r.secret',
		'\tconst token = env.RELAY_SECRET ?? "";',
		'\tconst apiKey = process.env.OPENAI_API_KEY;',
		'\tauthorization: siteSignature,',
		'\tsecret = readSecret(env);',
		'\tconst secretKey = RELAY_SECRET;',
		'async function allowed(request: Request, secret: string): Promise<boolean> {'
	].join('\n');
	const { text, removed } = redact(code);
	assert.equal(text, code);
	assert.equal(removed, 0);
	const leaks = 'token = "plain-password"\nAPI_KEY=Xk29fL' + 'q8Zp41mW\nsecret: a8f3c9' + 'e1d7b2';
	const masked = redact(leaks);
	assert.doesNotMatch(masked.text, /plain-password|Xk29fLq8Zp41mW|a8f3c9e1d7b2/);
	assert.equal(masked.removed, 3);
	assert.match(masked.text, /token = "\[token\]"/);
});

test('isCodeValue tells a name or an expression from a random string', () => {
	for (const code of ['env.SECRET', 'r?.secret', 'readSecret(env)', 'siteSignature', 'RELAY_SECRET', 'string):']) assert.equal(isCodeValue(code), true, code);
	for (const secret of ['Xk29fLq8Zp41mW', 'a8f3c9e1d7b2', '12345678', 'wJalrXUtnFEMIK7MDENGbPxRfiCYEXAMPLEKEY', 'changeme!2024']) assert.equal(isCodeValue(secret), false, secret);
});

test('personal data is removed, ordinary code is not', () => {
	const text = 'Write to jean.dupont@example.fr or call 06 12 34 56 78, IBAN FR76 3000 6000 0112 3456 7890 189. const n = 1234567;';
	const { text: clean } = redact(text);
	assert.match(clean, /\[email\]/);
	assert.match(clean, /\[phone\]/);
	assert.match(clean, /\[iban\]/);
	assert.match(clean, /const n = 1234567;/);
});

test('a phone number that ends a sentence is removed, a decimal number is kept', () => {
	assert.equal(redact('Call me on 06 12 34 56 78.').text, 'Call me on [phone].');
	assert.equal(redact('ratio 0612345678.5 and 1.0612345678').text, 'ratio 0612345678.5 and 1.0612345678');
});

test('marks and personal patterns can be replaced or extended', () => {
	const { text } = redact('mail a@b.fr, badge EMP-123456', { marks: { token: '[x]', email: '[mail]' }, personal: [[/\bEMP-\d{6}\b/g, 'badge']] });
	assert.equal(text, 'mail [mail], badge [badge]');
});

test('a diff loses its private files and keeps the rest', () => {
	const diff = ['diff --git a/src/app.js b/src/app.js', '+ok', 'diff --git a/.env b/.env', '+SECRET=1', 'diff --git a/docs/private/claim.md b/docs/private/claim.md', '+address', 'diff --git a/certs/server.pem b/certs/server.pem', '+key', ''].join('\n');
	const { diff: kept, withheld } = filterDiff(diff, [/^docs\/private\//]);
	assert.deepEqual(withheld, ['.env', 'docs/private/claim.md', 'certs/server.pem']);
	assert.match(kept, /src\/app\.js/);
	assert.doesNotMatch(kept, /SECRET|address/);
	assert.deepEqual(filterDiff(diff).withheld, ['.env', 'certs/server.pem']);
});

test('private files: environment, keys, sessions, secrets folders', () => {
	for (const file of ['.env', '.env.production', 'app/.dev.vars', 'id_rsa', 'a/auth.json', 'secrets/x.txt', 'config/secret.json', 'tls/site.key']) assert.equal(isPrivateFile(file), true, file);
	for (const file of ['src/environment.js', 'docs/keys.md', 'src/auth.js']) assert.equal(isPrivateFile(file), false, file);
});

test('a private, authenticated or tokenised URL is refused; a public page passes', () => {
	assert.equal(refuseUrl('https://example.org/paris'), null);
	assert.equal(refuseUrl('http://localhost:5173/').code, 'private-host');
	assert.equal(refuseUrl('http://192.168.1.10/').code, 'private-host');
	assert.equal(refuseUrl('https://u:p@site.fr/').code, 'credentials');
	assert.deepEqual(refuseUrl('https://site.fr/?token=abc'), { code: 'auth-parameter', value: 'token' });
	assert.equal(refuseUrl('file:///etc/passwd').code, 'protocol');
	assert.equal(refuseUrl('not a url').code, 'unreadable');
});

test('probe sources: a private file is never read', () => {
	const read = [];
	const { sources, withheld } = sourcesAsText(['src/health/probe.ts', 'C:\\repo\\.dev.vars', 'certs/key.pem'], { read: (f) => (read.push(f), 'export const x = 1;') });
	assert.deepEqual(read, ['src/health/probe.ts']);
	assert.deepEqual(withheld, ['C:/repo/.dev.vars', 'certs/key.pem']);
	assert.match(sources, /---- probe\.ts\nexport const x = 1;/);
});

test('a whole-repo review reads no secret, no generated file, no lockfile', () => {
	assert.equal(isReviewable('src/app.ts', 100), true);
	for (const file of ['.env', 'package-lock.json', 'dist/app.js', 'node_modules/x/index.js', 'logo.png', 'app.min.js']) assert.equal(isReviewable(file, 100), false, file);
	assert.equal(isReviewable('src/big.ts', 300_000), false);
});

test('the copy for review is redacted and leaves private files behind', () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sr-copy-'));
	try {
		const [source, target] = [path.join(root, 'a'), path.join(root, 'b')];
		fs.mkdirSync(path.join(source, 'src'), { recursive: true });
		fs.writeFileSync(path.join(source, 'src', 'app.js'), 'const password = "hunter2-hunter2";\n');
		fs.writeFileSync(path.join(source, '.env'), 'KEY=1\n');
		fs.writeFileSync(path.join(source, 'blob.js'), 'a\u0000b');
		const result = copyForReview(source, target, ['src/app.js', '.env', 'blob.js', 'missing.js']);
		assert.deepEqual(result, { copied: 1, removed: 1, withheld: ['.env'] });
		assert.equal(fs.existsSync(path.join(target, '.env')), false);
		assert.match(repoAsText(target), /^\/\/ ---- src\/app\.js\nconst password = "\[token\]";/);
	} finally {
		fs.rmSync(root, { recursive: true, force: true });
	}
});
