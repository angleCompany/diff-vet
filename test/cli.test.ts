import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { runCli } from './helpers';

const SLOPPY = readFileSync(resolve(__dirname, '..', '..', 'examples', 'sloppy-pr.diff'), 'utf8');
const CLEAN = readFileSync(resolve(__dirname, '..', '..', 'examples', 'clean-pr.diff'), 'utf8');

test('--version prints the version and exits 0', () => {
  const res = runCli(['--version']);
  assert.equal(res.code, 0);
  assert.match(res.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

test('--help documents the flags', () => {
  const res = runCli(['--help']);
  assert.equal(res.code, 0);
  for (const flag of ['--staged', '--base', '--format', '--fail-on', '--init-action', '--stdin']) {
    assert.ok(res.stdout.includes(flag), `help should mention ${flag}`);
  }
});

test('an unknown flag exits 2', () => {
  const res = runCli(['--nope']);
  assert.equal(res.code, 2);
  assert.match(res.stderr, /unknown option/);
});

test('a clean diff exits 0 and reports LGTM', () => {
  const res = runCli(['--stdin'], { input: CLEAN });
  assert.equal(res.code, 0);
  assert.match(res.stdout, /LGTM/);
  assert.match(res.stdout, /100\/100/);
});

test('a sloppy diff exits 1 with findings', () => {
  const res = runCli(['--stdin'], { input: SLOPPY });
  assert.equal(res.code, 1);
  assert.match(res.stdout, /Do not merge/);
  assert.match(res.stdout, /silent-deletion\/gutted/);
  assert.match(res.stdout, /fake-test\/tautological/);
});

test('--fail-on none never fails the build', () => {
  const res = runCli(['--stdin', '--fail-on', 'none'], { input: SLOPPY });
  assert.equal(res.code, 0);
});

test('--fail-on warn fails on warnings only', () => {
  const warningOnly = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -1,1 +1,2 @@',
    ' export const a = 1;',
    '+// Here is the updated code',
    '',
  ].join('\n');
  assert.equal(runCli(['--stdin'], { input: warningOnly }).code, 0);
  assert.equal(runCli(['--stdin', '--fail-on', 'warn'], { input: warningOnly }).code, 1);
});

test('--format json returns parseable machine output', () => {
  const res = runCli(['--stdin', '--format', 'json'], { input: SLOPPY });
  assert.equal(res.code, 1);
  const payload = JSON.parse(res.stdout);
  assert.equal(payload.tool, 'diff-vet');
  assert.equal(payload.ok, false);
  assert.equal(payload.failOn, 'error');
  assert.equal(typeof payload.summary.score, 'number');
  assert.ok(Array.isArray(payload.findings));
  assert.ok(payload.findings.length > 0);
  for (const finding of payload.findings) {
    assert.equal(typeof finding.rule, 'string');
    assert.equal(typeof finding.file, 'string');
    assert.equal(typeof finding.line, 'number');
    assert.ok(['error', 'warn', 'info'].includes(finding.severity));
  }
  assert.equal(res.stdout.includes('sk-proj-9f3aB7cD2eF1gH4iJ6kL8mN0oP2qR4sT6uV8wX'), false, 'json must not leak the secret');
});

test('--format github-pr emits workflow annotations', () => {
  const res = runCli(['--stdin', '--format', 'github-pr'], { input: SLOPPY });
  const lines = res.stdout.trim().split('\n');
  assert.ok(lines.length > 0);
  assert.ok(lines.some((line) => line.startsWith('::error file=')), res.stdout.slice(0, 200));
  assert.ok(lines.some((line) => line.startsWith('::warning file=')));
  assert.match(lines[0], /title=diff-vet\//);
});

test('--format github-pr writes a job summary when the env var is set', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-vet-summary-'));
  const summary = join(dir, 'summary.md');
  const res = runCli(['--stdin', '--format', 'github-pr'], { input: SLOPPY, env: { GITHUB_STEP_SUMMARY: summary } });
  assert.equal(res.code, 1);
  assert.ok(existsSync(summary));
  const body = readFileSync(summary, 'utf8');
  assert.match(body, /## diff-vet/);
  assert.match(body, /Vet score/);
});

test('--ignore drops the named rules', () => {
  const res = runCli(['--stdin', '--format', 'json', '--ignore', 'silent-deletion/guard,silent-deletion/gutted'], { input: SLOPPY });
  const payload = JSON.parse(res.stdout);
  const ids = payload.findings.map((f: { rule: string }) => f.rule);
  assert.equal(ids.includes('silent-deletion/guard'), false);
  assert.equal(ids.includes('silent-deletion/gutted'), false);
  assert.ok(ids.length > 0);
});

test('--max-findings caps the printed findings', () => {
  const res = runCli(['--stdin', '--max-findings', '2'], { input: SLOPPY });
  assert.match(res.stdout, /and \d+ more finding/);
});

test('an empty diff is not an error', () => {
  const res = runCli(['--stdin'], { input: '' });
  assert.equal(res.code, 0);
  assert.match(res.stdout, /no changes to review/);
});

test('--init-action writes a workflow file and refuses to overwrite it', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-vet-action-'));
  const first = runCli(['--init-action'], { cwd: dir });
  assert.equal(first.code, 0);
  const target = join(dir, '.github', 'workflows', 'diff-vet.yml');
  assert.ok(existsSync(target));
  const yaml = readFileSync(target, 'utf8');
  assert.match(yaml, /npx -y @anglecompany\/diff-vet@latest/);
  assert.match(yaml, /--format github-pr/);
  assert.match(yaml, /fetch-depth: 0/);

  const second = runCli(['--init-action'], { cwd: dir });
  assert.equal(second.code, 2);
  assert.match(second.stderr, /already exists/);

  const forced = runCli(['--init-action', '--force'], { cwd: dir });
  assert.equal(forced.code, 0);
});

test('--list-rules prints the whole rule catalogue', () => {
  const res = runCli(['--list-rules']);
  assert.equal(res.code, 0);
  assert.match(res.stdout, /silent-deletion\/guard/);
  assert.match(res.stdout, /fake-test\/tautological/);
  assert.match(res.stdout, /go\/error-ignored/);
});

test('text output is colourless when NO_COLOR is set', () => {
  const res = runCli(['--stdin'], { input: SLOPPY });
  assert.equal(res.stdout.includes('\u001b['), false);
});

test('running outside a git repository exits 2', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-vet-nogit-'));
  const res = runCli([], { cwd: dir });
  assert.equal(res.code, 2);
  assert.match(res.stderr, /not a git repository/);
});
