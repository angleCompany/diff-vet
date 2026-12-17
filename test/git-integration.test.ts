import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { runCli } from './helpers';

function git(cwd: string, args: string[]): string {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (res.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${res.stderr}`);
  return res.stdout;
}

const BEFORE = [
  'export function charge(amount: number) {',
  '  if (amount <= 0) {',
  "    throw new Error('amount must be positive');",
  '  }',
  '  return gateway.charge(amount);',
  '}',
  '',
].join('\n');

const AFTER = [
  'export function charge(amount: number) {',
  '  return gateway.charge(amount);',
  '}',
  '',
].join('\n');

test('works against a real git repository', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-vet-git-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'diff-vet@example.com']);
  git(dir, ['config', 'user.name', 'diff-vet test']);
  writeFileSync(join(dir, 'service.ts'), BEFORE);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'base']);

  // Clean repository: nothing to review.
  const clean = runCli(['--format', 'json'], { cwd: dir });
  assert.equal(clean.code, 0);
  const cleanPayload = JSON.parse(clean.stdout);
  assert.equal(cleanPayload.summary.files, 0);

  // A staged change that drops a guard.
  writeFileSync(join(dir, 'service.ts'), AFTER);
  git(dir, ['add', 'service.ts']);

  const staged = runCli(['--staged', '--format', 'json'], { cwd: dir });
  assert.equal(staged.code, 1, staged.stderr);
  const stagedPayload = JSON.parse(staged.stdout);
  const ids = stagedPayload.findings.map((f: { rule: string }) => f.rule);
  assert.ok(ids.includes('silent-deletion/guard'), ids.join(', '));
  const guard = stagedPayload.findings.find((f: { rule: string }) => f.rule === 'silent-deletion/guard');
  assert.equal(guard.file, 'service.ts');
  assert.equal(guard.line, 3);
  assert.equal(stagedPayload.summary.blocking > 0, true);

  // Default mode compares against HEAD, so the staged change shows up too.
  const worktree = runCli(['--format', 'json'], { cwd: dir });
  assert.equal(worktree.code, 1);

  // --base compares commits.
  git(dir, ['commit', '-q', '-m', 'sloppy']);
  const based = runCli(['--base', 'HEAD~1', '--format', 'json'], { cwd: dir });
  assert.equal(based.code, 1, based.stderr);
  assert.ok(based.stdout.includes('silent-deletion/guard'));

  // Nothing staged after the commit.
  const empty = runCli(['--staged'], { cwd: dir });
  assert.equal(empty.code, 0);
  assert.match(empty.stdout, /no changes to review/);

  // Unknown base ref is a usage error.
  const badRef = runCli(['--base', 'no-such-ref'], { cwd: dir });
  assert.equal(badRef.code, 2);
  assert.match(badRef.stderr, /unknown git ref/);
});

test('text output of a real repo run points at the file and line', () => {
  const dir = mkdtempSync(join(tmpdir(), 'diff-vet-git-text-'));
  git(dir, ['init', '-b', 'main']);
  git(dir, ['config', 'user.email', 'diff-vet@example.com']);
  git(dir, ['config', 'user.name', 'diff-vet test']);
  writeFileSync(join(dir, 'service.ts'), BEFORE);
  git(dir, ['add', '.']);
  git(dir, ['commit', '-q', '-m', 'base']);
  writeFileSync(join(dir, 'service.ts'), AFTER);

  const res = runCli([], { cwd: dir });
  assert.equal(res.code, 1);
  assert.match(res.stdout, /service\.ts/);
  assert.match(res.stdout, /silent-deletion\/guard/);
  assert.match(res.stdout, /git diff HEAD/);
});
