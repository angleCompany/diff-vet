export type Severity = 'error' | 'warn' | 'info';

export type FailOn = 'error' | 'warn' | 'none';

export type OutputFormat = 'text' | 'json' | 'github-pr';

export interface DiffLine {
  kind: 'add' | 'del' | 'ctx';
  /** Raw line text without the diff marker. */
  text: string;
  oldLine?: number;
  newLine?: number;
}

export interface Hunk {
  header: string;
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  lines: DiffLine[];
}

export interface FileDiff {
  oldPath: string | null;
  newPath: string | null;
  /** Path used for display and annotations. */
  path: string;
  isNew: boolean;
  isDeleted: boolean;
  isBinary: boolean;
  isTest: boolean;
  hunks: Hunk[];
  additions: number;
  deletions: number;
}

export interface Finding {
  rule: string;
  severity: Severity;
  file: string;
  /** Line in the new file when the finding points at an added/context line, otherwise the old line. */
  line: number;
  message: string;
  snippet?: string;
  side?: 'added' | 'removed' | 'context';
}

export interface Summary {
  files: number;
  additions: number;
  deletions: number;
  errors: number;
  warnings: number;
  infos: number;
  score: number;
  verdict: string;
  blocking: number;
}

export interface AnalysisResult {
  version: string;
  findings: Finding[];
  summary: Summary;
}
