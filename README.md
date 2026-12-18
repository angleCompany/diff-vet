# diff-vet

**Vet AI-generated diffs before your reviewers do.**

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node: >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](https://nodejs.org)
[![runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen.svg)](#design-principles)
[![rules: 33](https://img.shields.io/badge/rules-33-informational.svg)](#rules)

AI now writes more code than anyone has time to read. The expensive mistakes are rarely on the lines it added. They are on the lines it **removed**: the permission check that used to throw, the null guard around a payment, the `catch` that used to rethrow. Add a `catch {}` and every linter screams; delete a `throw` and every linter is silent, because the line is gone.

`diff-vet` is a diff reviewer for that world. It reads **both sides** of a git diff — `-` lines and `+` lines — and answers one question: *what did this change stop doing?*

```
$ npx @anglecompany/diff-vet --staged
```

```
diff-vet v0.1.0  ·  2 files  +9 -4

src/api/checkout.ts
      5  ✖ error silent-deletion/guard
         Removed validation that throws Error with no replacement — a check that used to stop bad input is gone.
         - if (!cart.items.length) throw new Error('cart is empty');
      5  ⚠ warn  ts/as-any
         Type escape hatch (`any`) — the compiler stops checking this value.
         + const payload = cart as any;

tests/checkout.test.ts
      6  ⚠ warn  fake-test/weakened
         A concrete assertion was replaced by an existence/truthiness check — the test still passes when the value is wrong.
         + expect(order).toBeDefined();
     11  ✖ error fake-test/tautological
         Tautological assertion (expect(order).toBe(same expression)) — this test can never fail.
         + expect(order).toBe(order);

────────────────────────────────────────────────────────────────
Vet score   58/100  ████████████░░░░░░░░  ✖ 2 errors   ⚠ 2 warnings   ℹ 0 notes
Verdict    Risky
         FAIL — 2 blocking finding(s) at --fail-on error
```

That is the exact output for [`examples/pr-review.diff`](examples/pr-review.diff) — a small, believable AI pull request. [`examples/sloppy-pr.diff`](examples/sloppy-pr.diff) is the worst case (16 findings, score 0), and [`examples/clean-pr.diff`](examples/clean-pr.diff) scores 100 and exits 0. Try them:

```bash
npx @anglecompany/diff-vet --stdin < examples/pr-review.diff
```

## Why added-line linters miss the expensive bugs

| | Typical slop regex checker | diff-vet |
|---|---|---|
| Reads added (`+`) lines | ✅ | ✅ |
| Reads removed (`-`) lines | ❌ | ✅ |
| Detects a deleted `throw` / validation / auth check | ❌ — the line no longer exists | ✅ compares the guard against what replaced it |
| Tells "moved the guard" from "deleted the guard" | ❌ | ✅ re-added guards are not reported |
| Detects tests that assert nothing | ⚠️ pattern-only | ✅ scans the whole added test body |
| Knows `expect(x).toBe(3)` → `expect(x).toBeDefined()` is a downgrade | ❌ | ✅ |
| Distinguishes real code from a test from a config file | ❌ | ✅ Java/Kotlin, TS/JS, Python, Go + universal rules |

## Install

```bash
# one-off, no install
npx @anglecompany/diff-vet

# or globally
npm install -g @anglecompany/diff-vet
```

Requires Node 18+. No runtime dependencies, no network calls, no telemetry.

> **On npm:** [`@anglecompany/diff-vet`](https://www.npmjs.com/package/@anglecompany/diff-vet). The package is scoped because npm blocks the unscoped `diff-vet` as too similar to the existing `diffvet`. Prefer a local checkout?
>
> ```bash
> git clone https://github.com/angleCompany/diff-vet.git && cd diff-vet
> npm ci && npm run build
> node dist/cli.js --staged        # or: npm link  →  diff-vet
> ```

## Usage

```bash
diff-vet                     # uncommitted changes vs HEAD (staged + unstaged)
diff-vet --staged            # staged changes only — the pre-commit use case
diff-vet --base origin/main  # this branch vs a base ref — the PR use case
git show HEAD~1 | diff-vet --stdin
```

| Flag | Meaning |
|---|---|
| `--staged` | review `git diff --cached` |
| `--base <ref>` | review `<ref>...HEAD` (merge-base diff, like a PR) |
| `--stdin` | read a unified diff from stdin |
| `--format text\|json\|github-pr` | terminal output, machine output, or GitHub annotations (default `text`) |
| `--fail-on error\|warn\|none` | which severities fail the run (default `error`) |
| `--ignore <ids>` | comma-separated rule ids to skip, e.g. `ts/console-log,go/nolint` |
| `--max-findings <n>` | cap printed findings in text mode |
| `--init-action` | write `.github/workflows/diff-vet.yml` |
| `--list-rules` | print every rule with its severity |
| `--no-color` | disable ANSI colours (also honours `NO_COLOR`) |

Exit codes: `0` nothing blocking, `1` blocking findings, `2` usage error / not a git repo / git failure.

## Rules

33 rules in four groups. Full list with severities: `diff-vet --list-rules`.

### Silent deletion — the reason this tool exists

| Rule | Severity | Catches |
|---|---|---|
| `silent-deletion/guard` | error | a `throw`, validation, null/bounds check, auth check or assert removed from `-` lines with nothing replacing it |
| `silent-deletion/gutted` | error | a guard replaced by `return null`, `pass`, an empty catch, a log line or a `// TODO`; an auth check replaced by a non-auth guard |
| `silent-deletion/error-handler` | warn | a whole `try/catch/except` deleted without a replacement handler |
| `silent-deletion/null-return` | warn | a method that returned a value now returns `null` in the same change block |

### Fake & tautological tests

| Rule | Severity | Catches |
|---|---|---|
| `fake-test/tautological` | error | `assertTrue(true)`, `expect(x).toBe(x)`, `assertEquals(1, 1)`, `assert x == x`, `self.assertEqual(v, v)` |
| `fake-test/no-assertion` | warn | an added test body with no assertion — including the mock-everything test |
| `fake-test/skipped` | warn | `it.skip`, `xit`, `@Disabled`, `@Ignore`, `pytest.mark.skip`, `t.Skip` added in this diff |
| `fake-test/weakened` | warn | `expect(x).toBe(3)` replaced by `expect(x).toBeDefined()` |
| `fake-test/deleted` | warn | a test case or a whole test file deleted without a replacement |

### Language-specific

| Rule | Severity | Catches |
|---|---|---|
| `java/empty-catch` | error | `catch (Exception e) {}` with no log, rethrow or fallback |
| `java/swallowed-exception` | warn | catch that only logs — called out when the file is `@Transactional` |
| `java/exception-message-only` | warn | `throw new X(e.getMessage())` — cause chain dropped |
| `java/print-stack-trace` | warn | `e.printStackTrace()` |
| `java/system-out` | warn | `System.out` in production code |
| `java/suppress-warnings` | warn | `@SuppressWarnings("unchecked")` and friends |
| `ts/as-any` | warn | `as any`, `: any`, `<any>` |
| `ts/ts-ignore` | warn | `@ts-ignore`, `@ts-nocheck` |
| `ts/ts-expect-error` | info | `@ts-expect-error` added |
| `ts/empty-catch` | error | `.catch(() => {})`, empty `catch {}` |
| `ts/eslint-disable` | info | `eslint-disable` added |
| `ts/console-log` | info | `console.log` left in production code |
| `python/bare-except` | error | `except:` |
| `python/pass-except` | error | `except ...: pass` |
| `python/broad-except` | info | `except Exception:` |
| `python/type-ignore` | warn | `# type: ignore` |
| `go/error-ignored` | error | `_ = err` |
| `go/empty-err-block` | error | `if err != nil {}` |
| `go/error-logged-only` | warn | `if err != nil { log.Println(err) }` and no `return` |
| `go/nolint` | warn | `//nolint` |
| `go/panic` | info | `panic()` outside `main`/tests |

### Universal

| Rule | Severity | Catches |
|---|---|---|
| `secret` | error | AWS keys, `sk-…`/`ghp_`/`xox…`/`AIza…` tokens, JWTs, private key blocks, credential-bearing DB URLs, hardcoded passwords (the value is redacted in the output) |
| `ai-remnant` | warn | "Here is the updated code", "… rest of the file", "your code here", code fences pasted into source |
| `local-path` | warn | `/Users/…`, `C:\Users\…`, `file:///home/…` hardcoded into code or config |

## GitHub Actions

```bash
npx @anglecompany/diff-vet --init-action
```

writes `.github/workflows/diff-vet.yml`, which annotates the PR diff itself:

```yaml
name: diff-vet
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: read
jobs:
  vet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npx -y @anglecompany/diff-vet@latest --base origin/${{ github.event.pull_request.base.ref }} --format github-pr --fail-on warn
```

With `--format github-pr` every finding becomes a review annotation on the exact file and line, and the run also appends a markdown table to the job summary. Add `--fail-on warn` only after you have burned down the existing warnings.

## JSON output

```bash
diff-vet --base origin/main --format json
```

```json
{
  "tool": "diff-vet",
  "version": "0.1.0",
  "failOn": "error",
  "ok": false,
  "summary": {
    "files": 6, "additions": 35, "deletions": 12,
    "errors": 9, "warnings": 7, "infos": 0,
    "score": 61, "verdict": "Risky", "blocking": 9
  },
  "findings": [
    {
      "rule": "silent-deletion/guard",
      "severity": "error",
      "file": "src/main/java/com/acme/auth/SessionService.java",
      "line": 19,
      "side": "removed",
      "message": "Removed permission/authentication check with no replacement — a check that used to stop bad input is gone.",
      "snippet": "if (!auth.hasRole(\"ADMIN\")) {"
    }
  ]
}
```

## Library

The CLI is a thin shell around three exported pieces:

```ts
import { parseDiff, analyze, renderGithubPr } from 'diff-vet';

const files = parseDiff(diffText);              // unified diff → per-file hunks with line numbers
const result = analyze(files, { failOn: 'warn' }); // findings + score + verdict
console.log(renderGithubPr(result));            // or renderText / renderJson
```

## How the score works

Start at 100 and subtract per rule: `error` −15, `warn` −6, `info` −2, counting at most three findings per rule so one noisy rule cannot zero the score alone. Verdicts: `≥90` **LGTM**, `≥70` **Review carefully**, `≥40` **Risky**, below that **Do not merge**. The score is a conversation starter, not a gate — `--fail-on` is the gate.

## Design principles

- **Zero runtime dependencies.** Node built-ins only, so `npx @anglecompany/diff-vet` starts in milliseconds and never pulls a supply chain into your CI.
- **Diff-only.** It reads the diff you give it (git, or stdin) and nothing else — no full checkout needed, no network, no telemetry, no account.
- **Both sides or it doesn't ship.** Any rule that cannot look at removed lines is a rule this project does not need.
- **Quiet by default about style.** It reports what changes behaviour, not what changes taste. `--ignore` is one flag away when you disagree.

## Limitations

Honest boundaries, because a linter that overstates itself gets uninstalled:

- It is a **heuristic diff reader**, not a type checker or an AST. No compiler, no semantic model.
- It only sees the lines in the diff (plus context). A guard moved into a helper that is defined outside the diff can still look deleted — the message says *what* disappeared so you can check in seconds.
- Test bodies are analysed only when the whole body is inside the diff.
- Guard detection is deliberately conservative: it suppresses findings when the same block or file adds another guard-like construct.

## Development

```bash
npm install
npm run build      # tsc → dist/
npm test           # builds + runs node:test suite (69 tests)
npm run typecheck
node dist/cli.js --stdin < examples/sloppy-pr.diff
```

The test suite covers diff parsing, every rule family, CLI flags and exit codes, and a real temporary git repository (staged, worktree and `--base` modes).

This repository's own CI workflow is kept in [`templates/diff-vet.yml`](templates/diff-vet.yml) — copy it to `.github/workflows/` to enable it (see [`templates/README.md`](templates/README.md)).

## License

MIT © 2026 angleCompany. See [LICENSE](LICENSE).

한국어 문서: [README.ko.md](README.ko.md).
