import { spawnSync } from 'node:child_process';

export type DiffMode = 'worktree' | 'staged' | 'base';

export interface GitDiffResult {
  ok: boolean;
  diff: string;
  error?: string;
  command: string;
}

export interface GitOptions {
  mode: DiffMode;
  base?: string;
  cwd: string;
}

const MAX_BUFFER = 128 * 1024 * 1024;

export function runGit(args: string[], cwd: string): { ok: boolean; stdout: string; stderr: string; status: number } {
  const res = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: MAX_BUFFER });
  if (res.error) {
    return { ok: false, stdout: '', stderr: res.error.message, status: -1 };
  }
  return {
    ok: (res.status ?? 0) === 0,
    stdout: res.stdout ?? '',
    stderr: (res.stderr ?? '').trim(),
    status: res.status ?? -1,
  };
}

export function isGitRepo(cwd: string): boolean {
  const res = runGit(['rev-parse', '--is-inside-work-tree'], cwd);
  return res.ok && res.stdout.trim() === 'true';
}

export function hasCommits(cwd: string): boolean {
  return runGit(['rev-parse', '--verify', 'HEAD'], cwd).ok;
}

const COMMON = ['--no-color', '--no-ext-diff', '-M', '--find-renames'];

export function getDiff(options: GitOptions): GitDiffResult {
  const { mode, base, cwd } = options;
  if (!isGitRepo(cwd)) {
    return { ok: false, diff: '', error: 'not a git repository (run inside a repo or pass --stdin)', command: '' };
  }

  if (mode === 'staged') {
    const args = ['diff', '--cached', ...COMMON];
    const res = runGit(args, cwd);
    return { ok: res.ok, diff: res.stdout, error: res.ok ? undefined : res.stderr, command: 'git ' + args.join(' ') };
  }

  if (mode === 'base') {
    if (!base) return { ok: false, diff: '', error: '--base requires a git ref', command: '' };
    const verify = runGit(['rev-parse', '--verify', '--quiet', base + '^{commit}'], cwd);
    if (!verify.ok) {
      return { ok: false, diff: '', error: `unknown git ref: ${base}`, command: '' };
    }
    const args = ['diff', ...COMMON, `${base}...HEAD`];
    const res = runGit(args, cwd);
    return { ok: res.ok, diff: res.stdout, error: res.ok ? undefined : res.stderr, command: 'git ' + args.join(' ') };
  }

  // worktree: everything not committed yet (staged + unstaged), like `git diff HEAD`.
  if (hasCommits(cwd)) {
    const args = ['diff', 'HEAD', ...COMMON];
    const res = runGit(args, cwd);
    if (res.ok) return { ok: true, diff: res.stdout, command: 'git ' + args.join(' ') };
  }
  const args = ['diff', ...COMMON];
  const res = runGit(args, cwd);
  return { ok: res.ok, diff: res.stdout, error: res.ok ? undefined : res.stderr, command: 'git ' + args.join(' ') };
}
