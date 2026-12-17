import type { AnalysisResult } from '../types';

/** GitHub Actions workflow-command annotations + an optional job summary. */

function escapeData(value: string): string {
  return value.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function escapeProperty(value: string): string {
  return escapeData(value).replace(/:/g, '%3A').replace(/,/g, '%2C');
}

export function renderGithubPr(result: AnalysisResult): string {
  const lines: string[] = [];
  for (const f of result.findings) {
    const kind = f.severity === 'error' ? 'error' : f.severity === 'warn' ? 'warning' : 'notice';
    const props: string[] = [];
    if (f.file) props.push(`file=${escapeProperty(f.file)}`);
    if (f.line > 0) {
      props.push(`line=${f.line}`);
      props.push(`endLine=${f.line}`);
    }
    props.push(`title=${escapeProperty('diff-vet/' + f.rule)}`);
    lines.push(`::${kind} ${props.join(',')}::${escapeData(f.message)}`);
  }
  if (lines.length === 0) {
    lines.push(`::notice title=diff-vet::No findings. Vet score ${result.summary.score}/100 (${result.summary.verdict}).`);
  }
  return lines.join('\n');
}

export function renderMarkdownSummary(result: AnalysisResult): string {
  const s = result.summary;
  const rows = result.findings.slice(0, 50).map((f) => `| ${f.severity} | \`${f.rule}\` | \`${f.file}:${f.line}\` | ${f.message.replace(/\|/g, '\\|')} |`);
  const out = [
    `## diff-vet — ${s.verdict}`,
    '',
    `**Vet score:** ${s.score}/100 · **files:** ${s.files} · **+${s.additions} −${s.deletions}**`,
    `**errors:** ${s.errors} · **warnings:** ${s.warnings} · **notes:** ${s.infos}`,
    '',
  ];
  if (rows.length > 0) {
    out.push('| severity | rule | location | finding |', '| --- | --- | --- | --- |', ...rows);
    if (result.findings.length > rows.length) out.push('', `_… and ${result.findings.length - rows.length} more._`);
  } else {
    out.push('No findings. Nothing added, nothing silently removed.');
  }
  out.push('');
  return out.join('\n');
}
