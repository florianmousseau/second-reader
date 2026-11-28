// Every text is redacted before it is sent to the second model. The rules work
// on shapes and on names: they lower the risk, they prove nothing. `bench/`
// measures them both ways, on real code and on planted secrets.

import { SECRET_PARAMETER } from './url.js';

// ---------------------------------------------------------------- shapes

// A private key: its first line, the encoded lines that follow, its last line
// when the text was not cut before it. The marker alone, quoted in code, is not a key.
const PRIVATE_KEY = /-----BEGIN [A-Z ]*PRIVATE KEY(?: BLOCK)?-----((?:(?:\\[nr]|\s)+(?:[+-][ \t]*)?(?:[A-Za-z0-9+/=]+(?=\\[nr]|[ \t]*\r?\n|[ \t]*$)|[A-Za-z-]+: [^\n]*))*)((?:\\[nr]|\s)*(?:[+-][ \t]*)?-----END [A-Z ]*PRIVATE KEY(?: BLOCK)?-----)?/g;

const SECRET_SHAPES = [
	/\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
	/\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
	/\bglpat-[A-Za-z0-9_-]{20,}/g,
	/\bnpm_[A-Za-z0-9]{30,}\b/g,
	/(?<![\w.-])sk-(?:[a-z0-9]+-)*[A-Za-z0-9_]{20,}[A-Za-z0-9_-]*/g,
	/\b[sr]k_(?:live|test)_[A-Za-z0-9]{16,}\b/g,
	/\bwhsec_[A-Za-z0-9]{16,}\b/g,
	/\bA[KS]IA[0-9A-Z]{16}\b/g,
	/\bAIza[A-Za-z0-9_-]{35}\b/g,
	/\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g,
	/\bxapp-[A-Za-z0-9-]{10,}\b/g,
	/https:\/\/hooks\.slack\.com\/services\/[A-Za-z0-9/]+/g,
	/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{10,}\b/g
];

// ---------------------------------------------------------------- names

const SECRET_WORDS = new Set(['password', 'passwd', 'pwd', 'pass', 'passphrase', 'secret', 'secrets', 'token', 'apikey', 'authorization', 'credential', 'credentials']);
const QUALIFIERS = new Set(['secret', 'password', 'private', 'api', 'access', 'auth', 'signing', 'encryption', 'master', 'license', 'account', 'app', 'storage', 'shared', 'client', 'consumer', 'session', 'jwt', 'hmac', 'ssh', 'deploy', 'service']);
const STRONG_QUALIFIERS = new Set(['secret', 'password', 'private', 'token']);
// Written in one word: `authtoken`, `clientsecret`, `SECRETKEY`, `requirepass`.
const SECRET_ENDING = /(?:password|passwd|passphrase|token|secret|secretkey|apikey)$|^(?:db|pg|my|user|root|admin|require)pass$/;

/**
 * True when a name says its value is a secret. The name is read word by word.
 * A number at the end of a word is ignored (`password2`, `API_KEY_2`).
 * Its last word decides (`db_password`, `authToken`, `PGPASSWORD`), or `key`
 * after a qualifier (`api_key`, `signing_keys`), or `base`, `value`, `string`
 * after `secret`, `password` or `private` (`SECRET_KEY_BASE`). `max_tokens`,
 * `tokenCount`, `secretName`, `apiBase` and `existingSecret` are not secrets.
 */
export function isSecretName(name) {
	const words = name
		.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
		.split(/[\s_.-]+/)
		.map((w) => w.toLowerCase().replace(/\d+$/, ''))
		.filter(Boolean);
	const last = words.at(-1) ?? '';
	if (words.includes('existing')) return false;
	if (SECRET_WORDS.has(last) || SECRET_ENDING.test(last)) return true;
	const before = words.slice(0, -1);
	if (last === 'key' || last === 'keys') return before.some((w) => QUALIFIERS.has(w));
	return ['base', 'value', 'string'].includes(last) && before.some((w) => STRONG_QUALIFIERS.has(w));
}

// ---------------------------------------------------------------- values

/** True when a value points to a secret kept elsewhere: a variable, a template, a placeholder. */
export function isReference(value) {
	return /^\$[A-Za-z_{(0-9@*#?]|\$\{|\{\{|^\{[\w.]*\}$|^%[(sd]|^<[^>\s]+>$|^<%|^\{%|^#\{|^!(?:Ref|Sub|GetAtt|ENV|vault)\b|^(?:vault|op|ssm|arn):/i.test(value);
}

const KEYWORD = /^(?:true|false|null|undefined|None|nil|void|string|str|String|number|boolean|bool|any|unknown|never|int|bytes|object|self|this)$/;
// camelCase, PascalCase, snake_case, UPPER_SNAKE, or one short lowercase word.
const NAME = /^(?:[a-z]{1,10}|[a-z]+(?:[A-Z][a-z0-9]*)+|[A-Z][a-z]+(?:[A-Z][a-z0-9]*)*|[a-z]+(?:_[a-z0-9]+)+|[A-Z]+(?:_[A-Z0-9]+)+|[A-Z]{2,})$/;

/**
 * True when an unquoted value reads as code, not as a literal: a keyword, a
 * name, a member access, a call, an index, a bound parameter. `secret: r.secret`
 * once became `secret: [token]`, and the reviewer reported `token` as an
 * undefined variable.
 */
export function isCodeValue(value) {
	if (/^[!~([{<&*@`\\:?]/.test(value)) return true;
	const head = value.match(/^[A-Za-z_$][\w$]*/)?.[0];
	if (!head) return false;
	const rest = value.slice(head.length);
	// A lone name: long or full of digits, it is a key, not an identifier.
	if (rest === '') return KEYWORD.test(head) || (NAME.test(head) && head.length <= 30 && head.replace(/\D/g, '').length <= 3);
	if (/^(?:\?\.|\.|::|->)[A-Za-z_$]/.test(rest)) return true;
	if (/^[([<]/.test(rest)) return true;
	return (/^[)\]}>|&?:=]/.test(rest) || /^!(?:[.=)]|$)/.test(rest)) && !/\d/.test(head);
}

/** `password: *default_password`: a YAML alias or anchor, kept after a colon only. */
const YAML_ALIAS = /^[*&]\w/;

/** A bare word of configuration that is a setting, not a secret. */
const SETTING = /^(?:true|false|null|~|yes|no|on|off|none|read|write|inherit|required|optional|enabled|disabled|always|never|auto|default)$/i;

/** A quoted value that is not a secret: empty, a scheme alone, a template, a row of stars. */
function isHarmlessLiteral(value, name) {
	if (!value.trim()) return true;
	if (/^(?:Bearer|Basic|Token|Digest)\s*$/i.test(value) || /^[*xX.\u2022-]+$/.test(value)) return true;
	if (isReference(value) || /^(?:%[sd]|\{\w*\})$/.test(value) || /\$\(/.test(value)) return true;
	if (/^https?:\/\/[^\s@]+$/.test(value.trim())) return true; // an endpoint, not a credential
	if (/^[\^~]?\d+\.\d+\.\d+/.test(value)) return true; // a version, in a manifest
	return /^credentials?$/i.test(name) && /^(?:include|omit|same-origin)$/.test(value);
}

/**
 * True when the quote at `at` closes a string opened before it on its line.
 * An apostrophe after a letter (`it's`) opens nothing.
 */
function closesString(text, at) {
	let open = null;
	for (let i = text.lastIndexOf('\n', at - 1) + 1; i < at; i++) {
		const char = text[i];
		if (open) {
			if (char === '\\') i++;
			else if (char === open) open = null;
		} else if (char === '"' || char === '`' || (char === "'" && !/\w/.test(text[i - 1] ?? ''))) open = char;
	}
	return open === text[at];
}

// ---------------------------------------------------------------- where a secret sits

const QUOTED = '[bBrRuU]{0,2}"(?!"")((?:[^"\\\\\\n]|\\\\.)*)"|[bBrRuU]{0,2}\'((?:[^\'\\\\\\n]|\\\\.)*)\'|`([^`$\\n]*)`';
// The lookahead comes first: the lookbehinds, one of them of any length, are only tried where a name starts.
const NAMED = '(?=[$"\'`A-Za-z_])(?<![\\w])(?<![\\w$]-)(?<!\\btype[ \\t]+)\\$?(["\'`]?)([A-Za-z_][\\w-]*)\\1\\]?';
const OPERATOR = '([ \\t]*)(=>|:=|[!=]==?|:|=)(?![=>])([ \\t]*)';

// `name: value`, `name = value`, `"name": "value"`, `'name' => 'value'`,
// `config['name'] = 'value'`, `name := "value"`, `name === 'value'`. Name and
// value sit on the same line. A bare value stops at the first space; in a
// configuration file `redact` extends it to the end of the line or of the item.
const ASSIGNMENT = new RegExp(`${NAMED}${OPERATOR}(?:${QUOTED}|([^\\s"'\`,;][^\\s"'\`,;&#?]*))`, 'g');
const BARE_TAIL = /(?:[&#?][^\s"'`,;&#?]*)*/y;

// `secret || 'fallback'`: the fallback is a secret written in the code.
const FALLBACK = new RegExp(`(?<![\\w.])([A-Za-z_][\\w.]*)([ \\t]*(?:\\|\\||\\?\\?|\\bor\\b)[ \\t]*)(?:${QUOTED})`, 'g');
// `define('DB_PASSWORD', 'value')`, `setenv("API_KEY", "value")`: an upper-case name anywhere,
// any name when it is the first argument of a call (`setItem('token', 'value')`).
const PAIR = new RegExp(`(\\([ \\t]*)?(["'])([A-Za-z_][\\w-]*)\\2([ \\t]*,[ \\t]*)(?:${QUOTED})`, 'g');
// `setPassword("value")`, `withToken('value')`.
const SETTER = new RegExp(`\\b((?:set|with|use)([A-Z]\\w*)\\([ \\t]*)(?:${QUOTED})`, 'g');
// `const password: string = "value"`, `password: str = "value"`, `val apiKey: String = "value"`.
const TYPED = new RegExp(`(?<![\\w.])([A-Za-z_]\\w*)([ \\t]*:[ \\t]*[&*]?[A-Za-z_][\\w.<>\\[\\], |?&']{0,60}?[ \\t]*=[ \\t]*)(?:${QUOTED})`, 'g');
// `storePassword "value"`, at the start of a line: Gradle, nginx.
const SPACED = new RegExp(`^([ \\t]*[+-]?[ \\t]*)([A-Za-z_]\\w*)([ \\t]+)(?:${QUOTED})`, 'gm');
// `requirepass value`, in a configuration file.
const SPACED_BARE = /^([ \t]*[+-]?[ \t]*)([A-Za-z_]\w*)([ \t]+)([^\s"'`#=:]{3,})[ \t]*$/gm;
// A JSON document inside a string: `"{\\"password\\":\\"value\\"}"`.
const ESCAPED_JSON = /(\\"([\w-]+)\\"\s*:\s*\\")((?:[^"\\]|\\[^"])+)(\\")/g;
// Kubernetes: `- name: DB_PASSWORD` then `value: ...` on the next line.
const NAME_THEN_VALUE = /(name:[ \t]*["']?([A-Za-z_][\w-]*)["']?[ \t]*\r?\n[ \t]*value:[ \t]*["']?)([^\s"'#]+)/g;
const XML = /<([\w:.-]+)>([^<\n]{1,200})<\/\1>/g;
const SQL = /\b(PASSWORD|IDENTIFIED\s+BY)(\s+)(['"])([^'"\n]+)\3/gi;
const DOCKER_ENV = /^([ \t]*[+-]?[ \t]*ENV[ \t]+)([A-Z_][A-Z0-9_]*)([ \t]+)([^\s=]+)$/gm;

// `Authorization: Bearer abc`: the scheme stays, the credential goes.
const AUTHORIZATION = /(\bauthorization["'`]?\s*[:=]\s*["'`]?\s*(?:Bearer|Basic|Token|Digest|ApiKey)\s+)([A-Za-z0-9._~+/=$-]{4,})(?![{(])/gi;
const LONE_SCHEME = /\b(Bearer|Basic)(\s+)([A-Za-z0-9._~+/=-]{16,})/g;
// `postgres://user:password@host`, `redis://:password@host`: up to the last `@`.
const URL_PASSWORD = /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]{0,30}:\/\/[^\s:/@]*:)([^\s/]+)@(?=[\w.[-])/gi;
// `?api_key=value`, `&amp;token=value`: a parameter named like a secret, up to the next one.
const QUERY_PARAMETER = /([?&#](?:amp;)?)([\w.-]+)=([^&#\s"'`<>)]{3,})/g;
// `https://token@github.com/owner/repo`.
const URL_USER = /(?<![a-z0-9+.-])(https?:\/\/)([^\s:/@]{8,})@(?=[\w.[-])/gi;
// `--password value`, `--client-secret=value`, `"--token", "value"`: the flag is read as a name.
const FLAG = /(--([a-z][a-z0-9-]*)(?:=|\s+|["'],\s*)["']?)([^\s"']{3,})/gi;
const FLAG_HELP = /^(?:string|str|int|value|file|path|name|[A-Z_]+|<.*|\[.*)$/;
const CURL_USER = /(\bcurl\b[^\n]*?(?:\s-u\s*|--user[=\s])["']?[^\s:"']+:)([^\s"']{3,})/g;
const LOGIN_PASSWORD = /(\b(?:docker|podman|helm registry)\s+login\b[^\n]*?\s-p\s+["']?)([^\s"']{3,})/g;
const MYSQL_PASSWORD = /(\bmysql(?:dump|admin)?\b[^\n]*?\s-p)([^\s"']{3,})/g;

/** Where a text comes from: in a `config` file a bare word is a literal; elsewhere (`auto`) it may be code. */
export function contextOf(file) {
	return /\.(ya?ml|env|ini|toml|properties|conf|cfg|tfvars|sh|bash|zsh)$|(^|\/)(Dockerfile[^/]*|docker-compose[^/]*|\.env[^/]*|Makefile)$/i.test(file) ? 'config' : 'auto';
}

// ---------------------------------------------------------------- personal data

const NOT_A_DOMAIN = /^(?:png|jpe?g|gif|svg|webp|avif|ico|css|m?js|ts|json|md|html?|map|git)$/i;
// The local part starts with a letter or a digit: `+@decorator.name` in a diff is not an address.
// No label of the domain is a number (`pkg@2.0.0-rc.beta`), and no call follows (`this@Activity.finish()`).
// The local part and each label are bounded (64 and 63 characters, as in RFC 5321): unbounded, `a-a-a-...` took quadratic time.
const EMAIL = /(?<![\w/@.+-])([A-Za-z0-9_][\w.+-]{0,63})@((?:[\w-]{1,63}\.)+)([a-z]{2,})\b(?!:[^\d\s])(?!\()/gi;

// The phone and national-id shapes are the French ones: the tool was born on
// French repositories. Other shapes are added with `personal`.
const PERSONAL = [
	[/\bFR\d{2}(?:\s?[\dA-Z]{4}){5}\s?[\dA-Z]{3}\b/g, 'iban'],
	// Ten digits, in pairs divided by one same separator or by none.
	[/(?<![\w.-])(?<!\d[\s.-])(?:\+33\s?[1-9]|0[1-9])(?:([\s.-])\d{2}(?:\1\d{2}){3}|\d{8})(?![A-Za-z\d]|[\s.-]\d)/g, 'phone']
];

// A French social security number: fifteen digits whose last two are a check key.
// Thirteen digits alone are not removed: a timestamp in milliseconds has the same shape.
const NATIONAL_ID = /\b([12]\d{2}(?:0[1-9]|1[0-2])(?:\d{2}|2[AB])\d{6})\s?(\d{2})\b/g;
const validNationalId = (body, key) => 97n - (BigInt(body.replace('2A', '19').replace('2B', '18')) % 97n) === BigInt(key);

/** What replaces each removed value. The prompts tell the model these are not code. */
export const MARKS = { token: '[token]', email: '[email]', iban: '[iban]', phone: '[phone]', nationalId: '[national-id]' };

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** One pattern for the known values, longest first, so that a value never leaks the tail of a longer one. */
function knownValues(secrets) {
	const values = [...new Set(secrets.filter((v) => typeof v === 'string' && v.length >= 4))].sort((a, b) => b.length - a.length);
	return values.length ? new RegExp(values.map(escaped).join('|'), 'g') : null;
}

/** The literal among the three quoted forms of QUOTED, and the quote it was written with. */
const quotedOf = (double, single, backtick) => (double !== undefined ? [double, '"'] : single !== undefined ? [single, "'"] : backtick !== undefined ? [backtick, '`'] : [undefined, '']);

/**
 * Remove secrets and personal data from a text.
 *
 * - `secrets`: known values (a vault, an environment), removed wherever they
 *   appear, four characters at least.
 * - `context`: `'config'` for a file where a bare word is a literal (YAML,
 *   dotenv, shell); `'auto'` elsewhere, where an unquoted value is kept when it
 *   reads as code.
 * - `personal`: `[pattern, markName]` pairs added to the built-in ones.
 * - `onRemove(rule, value)`: called for each removal, for a measure.
 *
 * Returns the redacted text and how many values were removed.
 */
export function redact(text, { secrets = [], marks = MARKS, personal = [], context = 'auto', onRemove } = {}) {
	let removed = 0;
	const mask = (rule, value, replacement) => {
		removed++;
		onRemove?.(rule, value);
		return replacement;
	};
	const done = (value) => value.includes(marks.token);
	const kept = (value) => done(value) || isReference(value);

	const known = knownValues(secrets);
	let out = known ? text.replace(known, (value) => mask('known', value, marks.token)) : text;
	out = out.replace(PRIVATE_KEY, (all, body, end) => (body || end ? mask('shape', all, marks.token) : all));
	for (const shape of SECRET_SHAPES) out = out.replace(shape, (value) => mask('shape', value, marks.token));
	out = out.replace(AUTHORIZATION, (all, start, value) => (done(value) || isReference(value) ? all : mask('authorization', value, `${start}${marks.token}`)));
	out = out.replace(LONE_SCHEME, (all, scheme, gap, value) => (done(value) || !/\d/.test(value) ? all : mask('authorization', value, `${scheme}${gap}${marks.token}`)));
	out = out.replace(URL_PASSWORD, (all, start, value) => (kept(value) ? all : mask('url', value, `${start}${marks.token}@`)));
	out = out.replace(URL_USER, (all, start, value) => (kept(value) ? all : mask('url', value, `${start}${marks.token}@`)));
	out = out.replace(FLAG, (all, start, name, value) => (!isSecretName(name) || kept(value) || /^\w+=/.test(value) || FLAG_HELP.test(value) ? all : mask('flag', value, `${start}${marks.token}`)));
	for (const flag of [CURL_USER, LOGIN_PASSWORD, MYSQL_PASSWORD]) out = out.replace(flag, (all, start, value) => (kept(value) ? all : mask('flag', value, `${start}${marks.token}`)));

	// Under a name that is not a secret name by itself (`key`, `zip_code`), a value without a digit and short is a word (`?key=value`).
	const queryValue = (name, value) => SECRET_PARAMETER.test(name) && (isSecretName(name) || /\d/.test(value) || value.length >= 16) && !kept(value);
	out = out.replace(QUERY_PARAMETER, (all, start, name, value) => (queryValue(name, value) ? mask('url', value, `${start}${name}=${marks.token}`) : all));

	/**
	 * The masked form of a quoted literal, or null when it stays. `end` is where its closing quote
	 * ends in `source`: in `"token: " + token + " ok"` the quote before ` + token + ` closes a
	 * string, so what follows it is code. Judged on the text around it, not on the literal.
	 */
	const literalOf = (name, double, single, backtick, rebuild, source, end) => {
		const [literal, quote] = quotedOf(double, single, backtick);
		if (literal === undefined || done(literal) || isHarmlessLiteral(literal, name)) return null;
		if (/^\s*[+.,;)\]}]/.test(literal) && closesString(source, end - literal.length - 2)) return null;
		return mask('quoted', literal, rebuild(`${quote}${marks.token}${quote}`));
	};

	out = out.replace(TYPED, (all, name, middle, double, single, backtick, at, source) => (isSecretName(name) ? (literalOf(name, double, single, backtick, (masked) => `${name}${middle}${masked}`, source, at + all.length) ?? all) : all));
	out = out.replace(ESCAPED_JSON, (all, start, name, value, end) => (isSecretName(name) && !kept(value) ? mask('quoted', value, `${start}${marks.token}${end}`) : all));
	out = out.replace(NAME_THEN_VALUE, (all, start, name, value) => (isSecretName(name) && !kept(value) && !YAML_ALIAS.test(value) ? mask('bare', value, `${start}${marks.token}`) : all));

	const judge = (all, quote, name, before, operator, after, double, single, backtick, rest, end) => {
		if (!isSecretName(name)) return all;
		// In a configuration file the value runs to the end of the line, less a trailing comment.
		const comment = rest === undefined || context !== 'config' ? -1 : rest.search(/[ \t]#/);
		const bare = rest === undefined || context !== 'config' ? rest : (comment < 0 ? rest : rest.slice(0, comment)).trimEnd();
		const tail = rest === undefined ? '' : rest.slice(bare.length);
		const lead = all.match(/^\$?(["'`]?)[A-Za-z_][\w-]*\1\]?/)[0];
		const head = `${lead}${before}${operator}${after}`;
		if (bare === undefined) {
			// Compared with a literal: `typeof token === 'string'` names a type, `password === 'hunter2hunter2'` gives a secret away.
			const compared = /^[!=]==?$/.test(operator);
			const literal = double ?? single ?? backtick;
			if (compared && literal.length < 12 && !/\d/.test(literal)) return all;
			// After a colon, backticks are the inline code of a comment or of a document, not a template literal.
			if (backtick !== undefined && operator === ':') return all;
			// A shell command substitution, not a literal.
			if (backtick !== undefined && /^[A-Z][A-Z0-9_]*$/.test(name) && !before && !after) return all;
			return literalOf(name, double, single, backtick, (masked) => `${head}${all.slice(head.length).match(/^[bBrRuU]{0,2}/)[0]}${masked}`, out, end) ?? all;
		}
		if (operator !== ':' && operator !== '=' && operator !== ':=') return all;
		if (kept(bare) || (operator === ':' && YAML_ALIAS.test(bare))) return all;
		// `NAME=value` with an upper-case name and no space is the syntax of an environment: the value is a string.
		const isLiteral = context === 'config' || (operator === '=' && !before && !after && /^[A-Z][A-Z0-9_]*$/.test(name));
		if (isLiteral) return bare.length < 3 || SETTING.test(bare) ? all : mask('bare', bare, `${head}${marks.token}${tail}`);
		return bare.length < 6 || /^\d+$/.test(bare) || isCodeValue(bare) ? all : mask('bare', bare, `${head}${marks.token}`);
	};
	// One assignment after the other. In a configuration file the bare value of a secret name is
	// extended to the end of the line, or to the end of its item inside `{ a: 1, b: 2 }`.
	const assignment = new RegExp(ASSIGNMENT.source, 'g');
	let rebuilt = '';
	let from = 0;
	for (let m; (m = assignment.exec(out)); ) {
		let [all, , , , , , , , , rest] = m;
		// `https://host/path`: a scheme is not a name. The parameters of the URL are read after it.
		if (m[4] === ':' && !m[5] && rest?.startsWith('//') && !isSecretName(m[2])) {
			assignment.lastIndex = m.index + all.length - rest.length + 2;
			continue;
		}
		// A parameter of a query string ends where the next one starts; any other bare value runs on.
		if (rest !== undefined && !/[?&#;]/.test(out[m.index - 1] ?? '')) {
			BARE_TAIL.lastIndex = m.index + all.length;
			const more = BARE_TAIL.exec(out)[0];
			all += more;
			rest += more;
		}
		if (rest !== undefined && context === 'config' && isSecretName(m[2])) {
			const lineStart = out.lastIndexOf('\n', m.index) + 1;
			const newline = out.indexOf('\n', m.index + all.length);
			const more = out.slice(m.index + all.length, newline < 0 ? out.length : newline);
			const extra = /\{[^}]*$/.test(out.slice(lineStart, m.index)) ? more.match(/^[^,}]*/)[0] : more;
			all += extra;
			rest += extra;
		}
		// `ok ? token : "text"`: the colon of a conditional gives nothing to the name before it.
		const conditional = m[4] === ':' && /\?[^:\n]*$/.test(out.slice(out.lastIndexOf('\n', m.index) + 1, m.index));
		rebuilt += out.slice(from, m.index) + (conditional ? all : judge(all, m[1], m[2], m[3], m[4], m[5], m[6], m[7], m[8], rest, m.index + all.length));
		from = m.index + all.length;
		assignment.lastIndex = from;
	}
	out = rebuilt + out.slice(from);
	out = out.replace(FALLBACK, (all, name, operator, double, single, backtick, at, source) => (isSecretName(name.split('.').at(-1)) ? (literalOf(name, double, single, backtick, (masked) => `${name}${operator}${masked}`, source, at + all.length) ?? all) : all));
	out = out.replace(PAIR, (all, call = '', quote, name, comma, double, single, backtick, at, source) => ((call || /^[A-Z][A-Z0-9_]*$/.test(name)) && isSecretName(name) ? (literalOf(name, double, single, backtick, (masked) => `${call}${quote}${name}${quote}${comma}${masked}`, source, at + all.length) ?? all) : all));
	out = out.replace(SETTER, (all, start, name, double, single, backtick, at, source) => (isSecretName(name) ? (literalOf(name, double, single, backtick, (masked) => `${start}${masked}`, source, at + all.length) ?? all) : all));
	out = out.replace(SPACED, (all, indent, name, gap, double, single, backtick, at, source) => (backtick === undefined && !/^[A-Z][a-z]/.test(name) && isSecretName(name) ? (literalOf(name, double, single, backtick, (masked) => `${indent}${name}${gap}${masked}`, source, at + all.length) ?? all) : all));
	if (context === 'config') out = out.replace(SPACED_BARE, (all, indent, name, gap, value) => (isSecretName(name) && !kept(value) && !SETTING.test(value) ? mask('bare', value, `${indent}${name}${gap}${marks.token}`) : all));
	out = out.replace(XML, (all, tag, value) => (isSecretName(tag.split(':').at(-1)) && !kept(value) && value.trim() ? mask('quoted', value, `<${tag}>${marks.token}</${tag}>`) : all));
	out = out.replace(SQL, (all, word, gap, quote, value) => (kept(value) ? all : mask('quoted', value, `${word}${gap}${quote}${marks.token}${quote}`)));
	out = out.replace(DOCKER_ENV, (all, start, name, gap, value) => (isSecretName(name) && !kept(value) ? mask('bare', value, `${start}${name}${gap}${marks.token}`) : all));

	out = out.replace(EMAIL, (all, local, domain, tld) => (NOT_A_DOMAIN.test(tld) || /(?:^|\.)\d+\./.test(domain) ? all : mask('email', all, marks.email)));
	out = out.replace(NATIONAL_ID, (all, body, key) => (validNationalId(body, key) ? mask('nationalId', all, marks.nationalId) : all));
	for (const [pattern, name] of [...PERSONAL, ...personal]) out = out.replace(pattern, (value) => mask(name, value, marks[name] ?? `[${name}]`));
	return { text: out, removed };
}

/**
 * Redact a unified diff file by file, each one in the context of its path.
 * `pathOf(block)` gives the path of a block; without one the block is `auto`.
 */
export function redactDiff(diff, { pathOf, ...options } = {}) {
	let removed = 0;
	const text = diff
		.split(/^(?=diff --git )/m)
		.map((block) => {
			const file = block.startsWith('diff --git ') ? pathOf?.(block) : null;
			const clean = redact(block, { ...options, context: file ? contextOf(file) : 'auto' });
			removed += clean.removed;
			return clean.text;
		})
		.join('');
	return { text, removed };
}
