import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { analyze } from '../src/analyze';
import { parseDiff } from '../src/diff/parse';
import type { AnalysisResult, FailOn } from '../src/types';

/** Absolute path of the compiled CLI entry point (tests run from build/test). */
export const CLI = resolve(__dirname, '..', '..', 'dist', 'cli.js');

export function vet(diff: string, options: { failOn?: FailOn; ignore?: string[] } = {}): AnalysisResult {
  return analyze(parseDiff(diff), options);
}

export function rules(diff: string, options: { failOn?: FailOn; ignore?: string[] } = {}): string[] {
  return vet(diff, options).findings.map((f) => f.rule);
}

export function findingFor(diff: string, rule: string) {
  return vet(diff).findings.find((f) => f.rule === rule);
}

export interface CliRun {
  code: number | null;
  stdout: string;
  stderr: string;
}

export function runCli(args: string[], options: { cwd?: string; input?: string; env?: NodeJS.ProcessEnv } = {}): CliRun {
  const res = spawnSync(process.execPath, [CLI, ...args], {
    cwd: options.cwd ?? process.cwd(),
    input: options.input,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1', ...options.env },
  });
  return { code: res.status, stdout: res.stdout ?? '', stderr: res.stderr ?? '' };
}

/**
 * Build a single-hunk unified diff that replaces `before` with `after`.
 * Handy for rule tests: every removed line is a `-` line and every new line a `+`.
 */
export function simpleDiff(path: string, before: string[], after: string[], options: { isNew?: boolean; isDeleted?: boolean } = {}): string {
  const oldPath = options.isNew ? '/dev/null' : 'a/' + path;
  const newPath = options.isDeleted ? '/dev/null' : 'b/' + path;
  const oldStart = options.isNew ? 0 : 1;
  const newStart = options.isDeleted ? 0 : 1;
  const lines = [
    `diff --git a/${path} b/${path}`,
    `--- ${oldPath}`,
    `+++ ${newPath}`,
    `@@ -${oldStart},${options.isNew ? 0 : before.length} +${newStart},${options.isDeleted ? 0 : after.length} @@`,
  ];
  if (!options.isNew) for (const line of before) lines.push('-' + line);
  if (!options.isDeleted) for (const line of after) lines.push('+' + line);
  return lines.join('\n') + '\n';
}
