import type { DiffLine, FileDiff, Finding, Hunk, Severity } from '../types';

/** Collapse whitespace, drop a trailing comment and semicolons, lowercase. */
export function normalize(input: string): string {
  let s = stripTrailingComment(input).replace(/\s+/g, ' ').trim();
  s = s.replace(/[;{}]+$/g, '').trim();
  return s.toLowerCase();
}

/** Remove a trailing `//` or `#` comment that is not inside a string literal. */
export function stripTrailingComment(input: string): string {
  let quote: string | null = null;
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '/' && input[i + 1] === '/') return input.slice(0, i);
    if (ch === '#') return input.slice(0, i);
  }
  return input;
}

export function isBlankOrComment(text: string): boolean {
  const t = text.trim();
  if (t === '') return true;
  if (t.startsWith('//') || t.startsWith('#') || t.startsWith('*') || t.startsWith('/*')) return true;
  return false;
}

export interface StreamItem {
  kind: 'add' | 'del' | 'ctx';
  text: string;
  /** Line in the new file for add/ctx, the old file for del. */
  line: number;
  /** Display line used for findings that point at this item. */
  fileLine: number;
  hunk: number;
}

/** A file's diff lines flattened in order. */
export function fileStream(file: FileDiff): StreamItem[] {
  const out: StreamItem[] = [];
  file.hunks.forEach((hunk: Hunk, hi: number) => {
    for (const l of hunk.lines) {
      out.push({
        kind: l.kind,
        text: l.text,
        line: l.kind === 'del' ? (l.oldLine ?? 0) : (l.newLine ?? 0),
        fileLine: findLine(l),
        hunk: hi,
      });
    }
  });
  return out;
}

export function findLine(line: DiffLine): number {
  return line.newLine ?? line.oldLine ?? 0;
}

export interface Block {
  dels: DiffLine[];
  adds: DiffLine[];
  /** First line of the block, used as the finding anchor. */
  anchor: DiffLine;
}

/** Maximal runs of removed/added lines inside each hunk. */
export function changeBlocks(file: FileDiff): Block[] {
  const blocks: Block[] = [];
  for (const hunk of file.hunks) {
    let dels: DiffLine[] = [];
    let adds: DiffLine[] = [];
    const flush = (): void => {
      if (dels.length === 0 && adds.length === 0) return;
      blocks.push({ dels, adds, anchor: dels[0] ?? adds[0] });
      dels = [];
      adds = [];
    };
    for (const line of hunk.lines) {
      if (line.kind === 'del') {
        if (adds.length > 0) flush();
        dels.push(line);
      } else if (line.kind === 'add') {
        adds.push(line);
      } else {
        flush();
      }
    }
    flush();
  }
  return blocks;
}

/** All added lines of a file, tagged with their new-file line number. */
export function addedLines(file: FileDiff): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  for (const hunk of file.hunks) {
    for (const l of hunk.lines) {
      if (l.kind === 'add') out.push({ text: l.text, line: l.newLine ?? 0 });
    }
  }
  return out;
}

export function removedLines(file: FileDiff): { text: string; line: number }[] {
  const out: { text: string; line: number }[] = [];
  for (const hunk of file.hunks) {
    for (const l of hunk.lines) {
      if (l.kind === 'del') out.push({ text: l.text, line: l.oldLine ?? 0 });
    }
  }
  return out;
}

export function makeFinding(
  rule: string,
  severity: Severity,
  file: string,
  line: number,
  message: string,
  extra: { snippet?: string; side?: Finding['side'] } = {},
): Finding {
  const f: Finding = { rule, severity, file, line, message };
  if (extra.snippet !== undefined) f.snippet = extra.snippet.trim();
  if (extra.side !== undefined) f.side = extra.side;
  return f;
}

export function snippetOf(text: string, max = 120): string {
  const t = text.trim();
  return t.length > max ? t.slice(0, max - 1) + '…' : t;
}
