import { RULES } from './rules';
import type { AnalysisResult, FailOn, FileDiff, Finding, Severity, Summary } from './types';

export const VERSION = '0.1.0';

export interface AnalyzeOptions {
  failOn?: FailOn;
  ignore?: Iterable<string>;
}

const WEIGHT: Record<Severity, number> = { error: 15, warn: 6, info: 2 };
const RANK: Record<Severity, number> = { error: 0, warn: 1, info: 2 };

function dedupe(findings: Finding[]): Finding[] {
  const seen = new Set<string>();
  const out: Finding[] = [];
  for (const f of findings) {
    const key = `${f.rule}|${f.file}|${f.line}|${f.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(f);
  }
  return out;
}

function sortFindings(findings: Finding[]): Finding[] {
  return findings.slice().sort((a, b) => {
    if (a.file !== b.file) return a.file < b.file ? -1 : 1;
    if (a.line !== b.line) return a.line - b.line;
    if (RANK[a.severity] !== RANK[b.severity]) return RANK[a.severity] - RANK[b.severity];
    return a.rule < b.rule ? -1 : 1;
  });
}

export function scoreOf(findings: Finding[]): number {
  const perRule = new Map<string, number>();
  for (const f of findings) perRule.set(f.rule, (perRule.get(f.rule) ?? 0) + 1);
  let penalty = 0;
  for (const [rule, count] of perRule) {
    const finding = findings.find((f) => f.rule === rule);
    if (!finding) continue;
    penalty += WEIGHT[finding.severity] * Math.min(count, 3);
  }
  return Math.max(0, Math.min(100, 100 - penalty));
}

export function verdictOf(score: number, errors: number): string {
  if (score >= 90 && errors === 0) return 'LGTM';
  if (score >= 70) return 'Review carefully';
  if (score >= 40) return 'Risky';
  return 'Do not merge';
}

export function summarize(files: FileDiff[], findings: Finding[], failOn: FailOn = 'error'): Summary {
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warn').length;
  const infos = findings.filter((f) => f.severity === 'info').length;
  const score = scoreOf(findings);
  const blocking = findings.filter((f) => (failOn === 'warn' ? f.severity !== 'info' : f.severity === 'error')).length;
  return {
    files: files.length,
    additions: files.reduce((n, f) => n + f.additions, 0),
    deletions: files.reduce((n, f) => n + f.deletions, 0),
    errors,
    warnings,
    infos,
    score,
    verdict: verdictOf(score, errors),
    blocking,
  };
}

export function analyze(files: FileDiff[], options: AnalyzeOptions = {}): AnalysisResult {
  const ignore = new Set(options.ignore ?? []);
  const ctx = { files };
  const findings: Finding[] = [];
  for (const rule of RULES) {
    if (ignore.has(rule.id)) continue;
    for (const finding of rule.run(ctx)) {
      if (ignore.has(finding.rule)) continue;
      findings.push(finding);
    }
  }
  const deduped = sortFindings(dedupe(findings));
  return {
    version: VERSION,
    findings: deduped,
    summary: summarize(files, deduped, options.failOn ?? 'error'),
  };
}

export function exitCodeFor(result: AnalysisResult, failOn: FailOn): number {
  if (failOn === 'none') return 0;
  return result.summary.blocking > 0 ? 1 : 0;
}
