import type { AnalysisResult, FailOn } from '../types';

export interface JsonOptions {
  failOn: FailOn;
}

export function renderJson(result: AnalysisResult, options: JsonOptions): string {
  const payload = {
    tool: 'diff-vet',
    version: result.version,
    failOn: options.failOn,
    ok: result.summary.blocking === 0,
    summary: result.summary,
    findings: result.findings.map((f) => ({
      rule: f.rule,
      severity: f.severity,
      file: f.file,
      line: f.line,
      side: f.side ?? null,
      message: f.message,
      snippet: f.snippet ?? null,
    })),
  };
  return JSON.stringify(payload, null, 2);
}
