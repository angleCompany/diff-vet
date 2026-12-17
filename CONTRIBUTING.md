# Contributing

Thanks for looking. This project has one quality bar: **a report you can trust**. A rule that fires on clean, correct code is worse than a missing rule, because people uninstall the tool and never come back.

## Setup

```bash
npm install
npm run build
npm test          # build + node:test suite
node dist/cli.js --stdin < examples/sloppy-pr.diff
```

Node 18+ is required. There are no runtime dependencies and there will not be: the CLI must stay a few hundred kilobytes and start instantly.

## How it fits together

```
src/diff/parse.ts     unified diff  → FileDiff[] with hunk line numbers (old + new)
src/rules/*.ts        rules; each gets { files } and returns Finding[]
src/analyze.ts        runs the rules, dedupes, sorts, scores, decides the verdict
src/report/*.ts       text / json / github-pr renderers
src/cli.ts            argument parsing, git diff sources, exit codes
```

A rule is a plain object:

```ts
export const myRules: Rule[] = [{
  id: 'group/name',          // stable: users put it in --ignore
  severity: 'error',         // error | warn | info
  title: 'Short title',
  summary: 'One sentence for --list-rules and the README table.',
  run: (ctx) => ctx.files.flatMap(myCheck),   // Finding[]
}];
```

`ctx.files` gives you `hunks` with `{ kind: 'add' | 'del' | 'ctx', text, oldLine, newLine }`. The helpers in `src/rules/util.ts` (`changeBlocks`, `fileStream`, `addedLines`, `removedLines`, `normalize`, `isBlankOrComment`) exist because nearly every rule needs them — use them instead of re-parsing lines.

## Adding a rule

1. Put it in the file that matches its family (`silent-deletion.ts`, `fake-tests.ts`, `languages.ts`, `universal.ts`).
2. Add it to the exported array with a stable id, and to the README rule table (English and Korean).
3. Write tests in `test/` using the helpers: `simpleDiff(path, before, after)` builds a one-hunk diff, `rules(diff)` returns the rule ids that fired, `findingFor(diff, id)` returns the finding.
4. Add at least one **negative** test — the same shape of code that should stay quiet. This is the part reviewers care about most.
5. If the rule needs the surrounding block (a catch body, an if body), use the brace/indent scanners in `languages.ts` or `fake-tests.ts` rather than regexing a single line.

Severity guidance: `error` = a behaviour change a reviewer would refuse (a removed auth check, a swallowed failure, a committed key). `warn` = likely-wrong, worth a question. `info` = style-adjacent, never blocking.

## Reporting a false positive

That is the most useful issue you can open. Include:

- the rule id from the output,
- a minimal diff that reproduces it (a `git diff` of a scratch repo is perfect),
- what the code actually does, and why the finding is wrong.

Use the *False positive* issue template.

## Pull requests

- One behaviour per PR; keep the diff readable.
- `npm test` and `npm run typecheck` must pass.
- Keep the zero-dependency promise: a new dependency needs a very good reason and a maintainer discussion first.
- Match the existing style: small modules, explicit types, comments that explain *why* a check exists, not what the line does.

## Commit messages

`<type>: <what changed>` — `feat:`, `fix:`, `docs:`, `test:`, `chore:`. Body explains the motivation and mentions the false-positive case you were chasing, if any.

## License

By contributing you agree your work is released under the MIT license (see [LICENSE](LICENSE)).
