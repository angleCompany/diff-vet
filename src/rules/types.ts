import type { FileDiff, Finding, Severity } from '../types';

export interface RuleContext {
  files: FileDiff[];
}

export interface Rule {
  id: string;
  severity: Severity;
  title: string;
  summary: string;
  run(ctx: RuleContext): Finding[];
}
