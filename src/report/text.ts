import type { AnalysisResult, Finding, FailOn } from '../types';
import { displayPath } from '../util/paths';

export interface TextOptions {
  color: boolean;
  failOn: FailOn;
  maxFindings?: number;
  command?: string;
}

const CODES = {
  reset: '\u001b[0m',
  bold: '\u001b[1m',
  dim: '\u001b[2m',
  red: '\u001b[31m',
  green: '\u001b[32m',
  yellow: '\u001b[33m',
  blue: '\u001b[34m',
  magenta: '\u001b[35m',
  cyan: '\u001b[36m',
  gray: '\u001b[90m',
};

function paint(text: string, code: keyof typeof CODES, enabled: boolean): string {
  return enabled ? CODES[code] + text + CODES.reset : text;
}

function severityPaint(severity: Finding['severity'], text: string, color: boolean): string {
  if (severity === 'error') return paint(text, 'red', color);
  if (severity === 'warn') return paint(text, 'yellow', color);
  return paint(text, 'cyan', color);
}

function severityMark(severity: Finding['severity']): string {
  if (severity === 'error') return '✖';
  if (severity === 'warn') return '⚠';
  return 'ℹ';
}

function verdictPaint(verdict: string, color: boolean): string {
  if (verdict === 'LGTM') return paint(verdict, 'green', color);
  if (verdict === 'Review carefully') return paint(verdict, 'yellow', color);
  return paint(verdict, 'red', color);
}

function scoreBar(score: number, color: boolean): string {
  const filled = Math.round(score / 5);
  const bar = '█'.repeat(filled) + '░'.repeat(Math.max(0, 20 - filled));
  const code = score >= 90 ? 'green' : score >= 70 ? 'yellow' : 'red';
  return paint(bar, code, color);
}

function plural(n: number, word: string): string {
  return `${n} ${word}${n === 1 ? '' : 's'}`;
}

export function renderText(result: AnalysisResult, options: TextOptions): string {
  const color = options.color;
  const max = options.maxFindings ?? 50;
  const lines: string[] = [];
  const s = result.summary;

  const header = `${paint('diff-vet', 'bold', color)} ${paint('v' + result.version, 'dim', color)}  ·  ${plural(s.files, 'file')}  ${paint('+' + s.additions, 'green', color)} ${paint('-' + s.deletions, 'red', color)}`;
  lines.push(header);
  lines.push('');

  if (result.findings.length === 0) {
    lines.push(paint('  ✓ No findings. Nothing added, nothing silently removed. ', 'green', color));
  }

  let shown = 0;
  let currentFile = '';
  for (const finding of result.findings) {
    if (shown >= max) break;
    if (finding.file !== currentFile) {
      if (currentFile !== '') lines.push('');
      currentFile = finding.file;
      lines.push(paint(displayPath(finding.file, 72), 'bold', color));
    }
    const loc = finding.line > 0 ? String(finding.line).padStart(5) : '    -';
    const sev = severityPaint(finding.severity, `${severityMark(finding.severity)} ${finding.severity.padEnd(5)}`, color);
    lines.push(`  ${paint(loc, 'gray', color)}  ${sev} ${paint(finding.rule, 'magenta', color)}`);
    lines.push(`         ${finding.message}`);
    if (finding.snippet) {
      const marker = finding.side === 'removed' ? '-' : finding.side === 'added' ? '+' : ' ';
      const snippetColor = finding.side === 'removed' ? 'red' : 'green';
      lines.push(`         ${paint(marker + ' ' + finding.snippet, snippetColor, color)}`);
    }
    shown++;
  }

  if (result.findings.length > shown) {
    lines.push('');
    lines.push(paint(`  … and ${result.findings.length - shown} more finding(s). Re-run with --format json to see all.`, 'dim', color));
  }

  lines.push('');
  lines.push(paint('─'.repeat(64), 'gray', color));
  const counts = [
    s.errors > 0 ? paint(`${severityMark('error')} ${plural(s.errors, 'error')}`, 'red', color) : paint('0 errors', 'green', color),
    paint(`${severityMark('warn')} ${plural(s.warnings, 'warning')}`, s.warnings > 0 ? 'yellow' : 'gray', color),
    paint(`${severityMark('info')} ${s.infos} note${s.infos === 1 ? '' : 's'}`, 'gray', color),
  ].join('   ');
  lines.push(`${paint('Vet score', 'bold', color)}  ${paint(String(s.score).padStart(3) + '/100', 'bold', color)}  ${scoreBar(s.score, color)}  ${counts}`);
  lines.push(`${paint('Verdict', 'bold', color)}    ${verdictPaint(s.verdict, color)}`);

  if (options.failOn === 'none') {
    lines.push(paint('         (--fail-on none: exit code will be 0)', 'dim', color));
  } else if (s.blocking > 0) {
    lines.push(paint(`         FAIL — ${s.blocking} blocking finding(s) at --fail-on ${options.failOn}`, 'red', color));
  } else {
    lines.push(paint(`         PASS — no blocking findings at --fail-on ${options.failOn}`, 'green', color));
  }

  if (options.command) {
    lines.push('');
    lines.push(paint(`  ${options.command}`, 'gray', color));
  }

  return lines.join('\n');
}
