# second-reader

A coding agent wrote a pull request. Before it ships, a model from another
vendor reads it and lists what breaks. The agent then answers each objection:
kept and fixed, or dismissed with the reason.

`second-reader` is the command and the library that run this second reading,
on five kinds of work: a pull request, a public page, a health probe, a whole
repository, a message about to be sent.

## Install

```sh
npm i -g second-reader
npm i -g @openai/codex && codex login   # the default second reader
```

```sh
second-reader pr acme/billing 42
```

```md
### Second reading (Codex) - https://github.com/acme/billing/pull/42

_2026-11-27, 2 objections. Claude decides: each one is kept and fixed, or dismissed with the reason._

1. `roundTotal` is called before the discount is applied: an invoice with a 100 % discount is stored with a negative total.
   - Claude's reply: TODO

2. The migration drops `paid_at` before the backfill has run.
   - Claude's reply: TODO
```

It needs Node 20.12 or later and has no runtime dependency. Behind an HTTPS
proxy, `page` and `outage` need a Node that reads `NODE_USE_ENV_PROXY`. The built-in
second reader is the [Codex CLI](https://github.com/openai/codex), signed in.
`gh` reads pull requests and clones repositories; `git` lists their files.

## Where it comes from

This code has reviewed what coding agents ship on my own repositories since
October 2026, first as a script inside a private repository. That repository
now runs this package, built into one file.

## What it measured

Each report keeps the agent's answer under each objection, so the reports can
be counted. `second-reader tally <folder>` does it.

On the 17 reports of the main reader that I kept with their answers, from
2026-10-09 to 2026-11-17:

| reading | answered | kept and fixed | dismissed |
| --- | --- | --- | --- |
| one pass | 102 | 43 | 59 |
| two passes under two angles | 10 | 9 | 1 |
| **main reader, total** | **112** | **52 (46 %)** | **60** |

Small free models added as extra readers produced 1 618 objections. 69 were
answered, 3 of those were kept, and 1 549 were left unanswered. Extra readers
are off unless you add them.

The reports sit in a private repository, so you cannot check these numbers.
Seventeen reports is a small sample, from one person's code, and the verdicts
were given by the agent that wrote that code. Run the tally on your own
reports.

## The five readings

| command | question asked |
| --- | --- |
| `pr <owner/repo> <number>` | What breaks? Bugs, regressions, lost data, security. No style. |
| `page <url>` | A new reader sees the page: who is it for, what can one do, where does a visitor get stuck? |
| `outage <health-url> <page-url> [probe-file...]` | Three ways to break this path that a visitor would see and the health probe would leave green. |
| `audit <owner/repo>` | What will be expensive to fix in this repository six months from now? Not what lint and coverage already measure. |
| `text <file> [recipient...]` | The recipient reads the message on a phone: what is asked, what is unclear, what sounds like a machine? |

`status` says whether the reader is signed in, the calls made today and where
its quota stands. `--lang fr` runs the prompts and the report in French.

A pull request with more than 300 changed lines, and every whole-repository
review, is read twice under two angles: what loses money or data, and what the
user would see break. When one call is left in the day it is read once; when
the second pass fails, the first is kept and the report names the failure. What both readings saw comes first in the report, marked
`[seen by two readings]`. Two objections count as the same when their words
of four letters or more overlap by 35 %, or by 15 % when both quote the same
code. A rephrasing with other words is missed.

## What is removed before sending

The second reader is another company's model. The text sent to it is filtered
by shapes and by names. The lists below show what is caught and what is not.

**Removed from the text**

- The values you declare (`secrets`, from a vault or the environment), wherever
  they appear, when they have four characters or more. `secrets()` returns a
  string or an array of strings, or a promise of one; anything else stops the
  reading.
- Private keys, and tokens by their shape: GitHub, GitLab, npm, OpenAI, Stripe,
  AWS access key ids, Google API keys, Slack tokens and webhooks, JWT.
- The credential after `Authorization: Bearer`, the password of a URL such as
  `postgres://user:password@host`, the token of `https://token@host`, the value
  of a flag named like a secret (`--password`, `--client-secret`),
  `curl -u user:password`, `docker login -p` and `mysql -p`, and the value of
  a query parameter named like a credential (`?api_key=`, `&access_token=`).
- The value given to a name that says it is a secret. The name is read word by
  word: `db_password`, `authToken`, `api_key` and `SECRET_KEY_BASE` are
  secrets; `max_tokens`, `tokenCount` and `secretName` are not. The name and
  its value must sit on one line. A quoted value is removed, unless it is
  empty, a template, a URL or a version number. So is the value of a
  `NAME=value` line, and a bare value in a configuration file (YAML, dotenv,
  shell, Dockerfile), where it runs to the end of the line. In other files a
  bare value is kept when it reads as code: `process.env.API_KEY`,
  `readSecret(env)`, `z.string().min(8)`. Other ways to give a value are read
  too: a typed declaration (`const password: string = "..."`), a fallback
  (`secret || '...'`), a call (`setItem('token', '...')`,
  `setPassword("...")`, `define('DB_PASSWORD', '...')`), XML, SQL
  `PASSWORD '...'`, and a Kubernetes `name:` followed by `value:`.
- E-mail addresses, and the French shapes of an IBAN, a phone number and a
  fifteen-digit social security number with a valid check key. `personal` adds
  your own patterns.

**Never sent**

- Files named like a secret: `.env`, `.env.*`, `.env-*`, `.envrc`, `.npmrc`, `.netrc`, keys and
  certificates (`.pem`, `.key`, `.crt`, `.p8`, `.p12`), `credentials.json`,
  `.aws/`, `.ssh/`, `.kube/`, `.docker/`, Terraform state and variables,
  `secrets/`. `extraPrivate` adds path patterns. Such a file is dropped from a
  diff and from the copy of a repository, and the report names it.
- A page whose host is private: a local name, a private or link-local address,
  or a public name that resolves to one from this machine. Each HTTP redirect
  is checked before it is followed. A URL that carries credentials or an
  authentication parameter is refused too.

**Measured**

`node bench/run.js` plays two lists, and a test fails when either result moves:

- 151 texts holding a planted secret, in code of several languages,
  configuration, diffs, headers, URLs and command lines, some over two lines:
  135 are removed, 16 are not;
- 102 texts of ordinary code and prose that must come out unchanged: 101 do.

Both lists were written by hand, most lines by reviewers looking for a
failure, so the two ratios describe these lists and nothing wider.

`node bench/run.js <folder>` lists every removal made in real files. On the
published code of eight npm packages (express 5.3.0, fastify 5.12.8,
jsonwebtoken 9.0.3, next-auth 4.24.15, passport 0.7.0, pg 8.23.1, stripe
17.7.0, zod 3.25.76: 2 093 files, 353 447 lines) it makes 301 removals: 184
example e-mail addresses, 99 values under a secret name, 9 URL passwords, 2
query parameters, 4 authorization headers, 2 sample JWTs and 1 phone number.
Nearly all are test fixtures such as `secret: 'keyboard cat'`. I judged 4 of
the 301 wrong: a number taken for a phone number, a `urn:uuid` identifier, a
placeholder that was already `[Redacted]`, and a percent-encoded test value
under `?key=`. Runs on this code found nine mistakes the
lists had missed, such as `typeof password === 'string'`; they are fixed and
now in the lists.

**Not covered**

The 16 planted secrets that get through are of these kinds:

- a secret under an ordinary name, or under no name: `retries: "hunter2hunter2"`,
  `login(user, "hunter2hunter2")`, an AWS secret key in `const k = "..."`;
- outside a configuration file, a bare value that could be an identifier:
  `password: swordfish`, `password: changeMe`;
- a value that looks like a variable reference: `PASSWORD=$ecret123`;
- a multi-line value (`client_secret: |` in YAML, `"""..."""` in Python);
- a short literal in a comparison (`password === "opensesame"`), and a
  template literal after a colon (``{ password: `...` }``);
- a social security number written with spaces or without its check key, and
  any phone number that is not French.

Also outside the filter:

- A label under a secret name is removed although it is not one:
  `labels: { password: 'Password' }` loses its text. So does any test fixture,
  and a query parameter whose name ends like a credential:
  `?zip_code=75001` loses `75001`.
- A name that resolves to a private address only on the server side, or after
  the check (DNS rebinding), is not caught. Behind an HTTP proxy the name is
  resolved by the proxy, not here.
- `page` sends text only. With `screenshot: true` it also sends a screenshot,
  taken by a headless Chromium started with `--no-sandbox`, which follows
  whatever the page tells it to: no check applies there, and the image is not
  redacted.
- What the reader does on its side. Codex runs in a read-only sandbox, in an
  empty folder (the redacted copy, for a whole-repository review), with an
  environment cut down to an allow-list of fourteen variables: paths, locale,
  proxy and certificate settings. A password written in the proxy URL goes
  with it. Read-only stops it from writing, not from reading the files of the
  account it runs under.

Each text is redacted in full before it is shortened, so a secret is never
split by the cut. Only then is it cut: a diff at 80 000 characters, a message,
a page text or a probe answer at 12 000, the code of a probe at 40 000. A diff,
a page or a probe answer longer than 2 000 000 characters is first cut to that
length before redaction, so that a hostile input cannot keep the redactor busy.
The prompt tells the reader about each cut, and the report says how much was
sent.
The prompt also tells the reader that `[token]` and `[email]` are redactions,
not code.

## The budget

A second reading spends the quota of an account someone also uses by hand. Two
bounds are checked before each reading:

- a daily count, kept in a JSON file (`.second-reader.json` in the current
  folder, 10 calls by default). Each call of the main reader is counted before
  it is made, so a call that fails is counted too;
- the account's own quota, read through `codex app-server` without a model
  call: at 90 % of the five-hour or weekly window (the default ceiling), no
  call is made. When the quota cannot be read, a warning is printed and the
  daily count bounds alone.

A reading in two passes checks both bounds once, then makes two calls. Extra
readers are not counted: bound them in their own `ask`. The counter file is
replaced atomically but not locked, so two processes started at the same
instant can lose one count.

Exit codes tell a refusal from a failure: `0` done, `1` error, `2` usage,
`3` reader unavailable, `4` daily limit or quota ceiling, `5` guard.

## As a library

```js
import { createSecondReader, fileStore } from 'second-reader';

const second = createSecondReader({
	decider: 'Claude',
	timeZone: 'Europe/Paris',
	store: fileStore('.second-reader.json', 10),
	secrets: () => [process.env.DEPLOY_TOKEN].filter(Boolean),
	extraPrivate: [/^docs\/legal\//],
	defaultOwner: 'acme'
});

const review = await second.pr('billing', '42');
console.log(second.render(review));
```

The same options go in a file given to the command with `--config`: it
default-exports the object.

The guards are exported on their own: `redact`, `filterDiff`, `isPrivateFile`,
`refuseUrl`, and `parseObjections`, `merge` and `tallyReports` for the reports.

### Another reader

A reader is an object with a `name` and an `ask(prompt)` that returns the
answer as text, or a promise of it. This one asks a Mistral model through its
API:

```js
const mistral = {
	name: 'mistral',
	ask: async (prompt) => {
		const response = await fetch('https://api.mistral.ai/v1/chat/completions', {
			method: 'POST',
			headers: { authorization: `Bearer ${process.env.MISTRAL_API_KEY}`, 'content-type': 'application/json' },
			body: JSON.stringify({ model: 'mistral-large-latest', messages: [{ role: 'user', content: prompt }] })
		});
		if (!response.ok) throw new Error(`mistral: ${response.status}`);
		return (await response.json()).choices[0].message.content;
	}
};

createSecondReader({ reader: mistral }); // the main reader
createSecondReader({ extraReaders: () => [mistral] }); // asked on large reviews, after Codex
```

I have not run this reader against the Mistral API: the tests exercise the
reader interface with fakes, synchronous and asynchronous.

A reader without `state` and `quota` is bounded by the daily count alone. The
whole-repository review gives the main reader a folder to read with its own
commands, and is refused unless that reader declares `readsFiles: true`. A
reader that only takes text can serve there as an extra reader: it receives
the repository as one text.

## Limits

- The only built-in reader is the Codex CLI. On Windows its sandbox runs no
  command, so the whole-repository review is refused there.
- The decider is trusted to answer. Nothing checks that a "kept" objection was
  fixed, and the tally reads a verdict from the first word of the reply.
- The personal-data shapes are French, apart from e-mail addresses.

## Development

```sh
npm test              # node --test, offline, no model call
node bench/run.js     # the redactor on its two lists, and on the folders you name
npm run bundle        # dist/second-reader.mjs, one file
```

MIT. Written by Florian Mousseau.
