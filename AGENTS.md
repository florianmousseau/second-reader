# Working on second-reader

Rules for a person or an agent changing this repository.

- No runtime dependency. `esbuild` is a development dependency, for the bundle only.
- Every behaviour has a test, and the tests make no model call and no network call: readers, `gh` and `fetch` are faked.
- A guard only gets stricter. A change that lets one more value or file through needs the case that justifies it, as a test.
- The README claims only what a test holds. A limit found is written in its "Not covered" list the same day.
- Every sentence sent to a model, written in a report or printed as a refusal lives in `src/locales/`, in English and in French. A new sentence is added to both. Errors of the tools it calls (`gh`, `git`, `codex`) are passed on in English.
- `dist/second-reader.mjs` is built by `npm run bundle`. It is never edited by hand.
- Commits follow Conventional Commits, in English.
