#!/usr/bin/env node
import { readFileSync, existsSync, mkdirSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { analyze, exitCodeFor, VERSION } from './analyze';
import { getDiff, type DiffMode } from './diff/git';
import { parseDiff } from './diff/parse';
import { RULES } from './rules';
import { renderGithubPr, renderMarkdownSummary } from './report/github';
import { renderJson } from './report/json';
import { renderText } from './report/text';
import type { FailOn, OutputFormat } from './types';

const USAGE = `diff-vet ${VERSION} — Vet AI-generated diffs before your reviewers do.

Usage:
  diff-vet [options]

Diff source (default: uncommitted changes vs HEAD, i.e. \`git diff HEAD\`):
  --staged              Review staged changes only (\`git diff --cached\`)
  --base <ref>          Review <ref>...HEAD, e.g. --base origin/main
  --stdin               Read a unified diff from stdin

Output:
  --format <fmt>        text | json | github-pr        (default: text)
  --fail-on <level>     error | warn | none            (default: error)
  --ignore <ids>        Comma-separated rule ids to skip
  --max-findings <n>    Cap the number of printed findings (text)
  --no-color            Disable ANSI colors (also honours NO_COLOR)
  --list-rules          Print every rule with its severity

Setup:
  --init-action         Write .github/workflows/diff-vet.yml
  --force               Overwrite an existing workflow file

  -h, --help            Show this help
  -v, --version         Print the version

Exit codes:
  0  no blocking findings
  1  blocking findings (severity at or above --fail-on)
  2  usage error, not a git repository, or git failed
`;

export const ACTION_TEMPLATE = `name: diff-vet

on:
  pull_request:
    types: [opened, synchronize, reopened]

permissions:
  contents: read
  pull-requests: read

concurrency:
  group: diff-vet-\${{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  vet:
    name: Vet AI-generated diffs
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - name: diff-vet
        run: >-
          npx -y @anglecompany/diff-vet@latest
          --base origin/\${{ github.event.pull_request.base.ref }}
          --format github-pr
          --fail-on warn
`;

interface CliOptions {
  mode: DiffMode;
  base?: string;
  stdin: boolean;
  format: OutputFormat;
  failOn: FailOn;
  ignore: string[];
  maxFindings?: number;
  color: boolean;
  initAction: boolean;
  force: boolean;
  listRules: boolean;
  help: boolean;
  version: boolean;
}

class UsageError extends Error {}

function parseFormat(value: string): OutputFormat {
  if (value === 'text' || value === 'json' || value === 'github-pr') return value;
  throw new UsageError(`unknown --format "${value}" (expected text, json or github-pr)`);
}

function parseFailOn(value: string): FailOn {
  if (value === 'error' || value === 'warn' || value === 'none') return value;
  throw new UsageError(`unknown --fail-on "${value}" (expected error, warn or none)`);
}

export function parseArgs(argv: string[]): CliOptions {
  const opts: CliOptions = {
    mode: 'worktree',
    stdin: false,
    format: 'text',
    failOn: 'error',
    ignore: [],
    color: true,
    initAction: false,
    force: false,
    listRules: false,
    help: false,
    version: false,
  };

  const take = (i: number, name: string): string => {
    const next = argv[i + 1];
    if (next === undefined || next.startsWith('--')) throw new UsageError(`${name} requires a value`);
    return next;
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    switch (arg) {
      case '--staged':
        opts.mode = 'staged';
        break;
      case '--base': {
        const value = take(i, '--base');
        opts.mode = 'base';
        opts.base = value;
        i++;
        break;
      }
      case '--stdin':
        opts.stdin = true;
        break;
      case '--format':
        opts.format = parseFormat(take(i, '--format'));
        i++;
        break;
      case '--fail-on':
        opts.failOn = parseFailOn(take(i, '--fail-on'));
        i++;
        break;
      case '--ignore': {
        const value = take(i, '--ignore');
        opts.ignore.push(...value.split(',').map((s) => s.trim()).filter(Boolean));
        i++;
        break;
      }
      case '--max-findings': {
        const value = Number(take(i, '--max-findings'));
        if (!Number.isFinite(value) || value < 0) throw new UsageError('--max-findings requires a non-negative number');
        opts.maxFindings = Math.floor(value);
        i++;
        break;
      }
      case '--no-color':
        opts.color = false;
        break;
      case '--init-action':
        opts.initAction = true;
        break;
      case '--force':
        opts.force = true;
        break;
      case '--list-rules':
        opts.listRules = true;
        break;
      case '-h':
      case '--help':
        opts.help = true;
        break;
      case '-v':
      case '--version':
        opts.version = true;
        break;
      default:
        throw new UsageError(`unknown option "${arg}"`);
    }
  }
  return opts;
}

function wantsColor(explicit: boolean): boolean {
  if (!explicit) return false;
  if (process.env.NO_COLOR !== undefined) return false;
  if (process.env.FORCE_COLOR !== undefined) return true;
  return Boolean(process.stdout.isTTY);
}

function listRules(): string {
  const rows = RULES.map((r) => `${r.id.padEnd(32)} ${r.severity.padEnd(6)} ${r.summary}`);
  return ['diff-vet rules', '', ...rows].join('\n');
}

function initAction(cwd: string, force: boolean): number {
  const target = join(cwd, '.github', 'workflows', 'diff-vet.yml');
  if (existsSync(target) && !force) {
    process.stderr.write(`diff-vet: ${resolve(target)} already exists (use --force to overwrite)\n`);
    return 2;
  }
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, ACTION_TEMPLATE, 'utf8');
  process.stdout.write(`diff-vet: wrote ${resolve(target)}\n`);
  process.stdout.write('Next: commit it and open a pull request — the workflow runs on PRs automatically.\n');
  return 0;
}

function readStdin(): string {
  try {
    return readFileSync(0, 'utf8');
  } catch {
    return '';
  }
}

export function main(argv: string[] = process.argv.slice(2)): number {
  const cwd = process.cwd();
  let opts: CliOptions;
  try {
    opts = parseArgs(argv);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`diff-vet: ${message}\n\n${USAGE}`);
    return 2;
  }

  if (opts.help) {
    process.stdout.write(USAGE);
    return 0;
  }
  if (opts.version) {
    process.stdout.write(VERSION + '\n');
    return 0;
  }
  if (opts.listRules) {
    process.stdout.write(listRules() + '\n');
    return 0;
  }
  if (opts.initAction) {
    return initAction(cwd, opts.force);
  }

  let diffText: string;
  let command = '';
  if (opts.stdin) {
    diffText = readStdin();
    command = 'diff-vet --stdin';
  } else {
    const result = getDiff({ mode: opts.mode, base: opts.base, cwd });
    if (!result.ok) {
      process.stderr.write(`diff-vet: ${result.error ?? 'failed to read git diff'}\n`);
      return 2;
    }
    diffText = result.diff;
    command = result.command;
  }

  const files = parseDiff(diffText);
  if (files.length === 0) {
    if (opts.format === 'json') {
      process.stdout.write(
        JSON.stringify(
          {
            tool: 'diff-vet',
            version: VERSION,
            failOn: opts.failOn,
            ok: true,
            summary: { files: 0, additions: 0, deletions: 0, errors: 0, warnings: 0, infos: 0, score: 100, verdict: 'Nothing to review', blocking: 0 },
            findings: [],
          },
          null,
          2,
        ) + '\n',
      );
    } else if (opts.format === 'text') {
      process.stdout.write('diff-vet: no changes to review.\n');
    }
    return 0;
  }

  const result = analyze(files, { failOn: opts.failOn, ignore: opts.ignore });

  if (opts.format === 'json') {
    process.stdout.write(renderJson(result, { failOn: opts.failOn }) + '\n');
  } else if (opts.format === 'github-pr') {
    process.stdout.write(renderGithubPr(result) + '\n');
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;
    if (summaryPath) {
      try {
        appendFileSync(summaryPath, renderMarkdownSummary(result) + '\n', 'utf8');
      } catch {
        /* the summary file is a nicety, never fail the run over it */
      }
    }
  } else {
    process.stdout.write(
      renderText(result, { color: wantsColor(opts.color), failOn: opts.failOn, maxFindings: opts.maxFindings, command }) + '\n',
    );
  }

  return exitCodeFor(result, opts.failOn);
}

if (require.main === module) {
  process.exitCode = main();
}
