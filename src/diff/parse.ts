import type { DiffLine, FileDiff, Hunk } from '../types';
import { looksLikeTestPath } from '../util/paths';

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(.*)$/;

function unquote(raw: string): string {
  let s = raw.trim();
  if (s.startsWith('"') && s.endsWith('"') && s.length >= 2) {
    s = s.slice(1, -1);
    s = s.replace(/\\(["\\/])/g, '$1').replace(/\\([0-7]{1,3})/g, (_m, oct: string) =>
      String.fromCharCode(parseInt(oct, 8)),
    );
    s = s.replace(/\\t/g, '\t').replace(/\\n/g, '\n');
  }
  // Plain `diff -u` appends a timestamp after a tab.
  const tab = s.indexOf('\t');
  if (tab >= 0) s = s.slice(0, tab);
  return s;
}

function stripPrefix(path: string): string {
  if (path === '/dev/null') return '';
  if (path.startsWith('a/') || path.startsWith('b/')) return path.slice(2);
  return path;
}

function parsePathLine(raw: string): string | null {
  const p = unquote(raw);
  if (p === '' || p === '/dev/null') return null;
  return stripPrefix(p);
}

function splitGitHeaderPaths(rest: string): [string | null, string | null] {
  // `a/path b/path`, each part optionally quoted.
  const tokens: string[] = [];
  let i = 0;
  while (i < rest.length && tokens.length < 2) {
    while (i < rest.length && rest[i] === ' ') i++;
    if (i >= rest.length) break;
    if (rest[i] === '"') {
      let j = i + 1;
      while (j < rest.length) {
        if (rest[j] === '\\') { j += 2; continue; }
        if (rest[j] === '"') break;
        j++;
      }
      tokens.push(rest.slice(i, Math.min(j + 1, rest.length)));
      i = j + 1;
    } else {
      let j = rest.indexOf(' ', i);
      if (j < 0) j = rest.length;
      tokens.push(rest.slice(i, j));
      i = j;
    }
  }
  const a = tokens[0] ? parsePathLine(tokens[0]) : null;
  const b = tokens[1] ? parsePathLine(tokens[1]) : null;
  return [a, b];
}

function newFile(oldPath: string | null, newPath: string | null): FileDiff {
  const path = newPath ?? oldPath ?? '(unknown)';
  return {
    oldPath,
    newPath,
    path,
    isNew: oldPath === null,
    isDeleted: newPath === null,
    isBinary: false,
    isTest: looksLikeTestPath(path),
    hunks: [],
    additions: 0,
    deletions: 0,
  };
}

function finalize(file: FileDiff): void {
  if (file.oldPath === null) file.isNew = true;
  if (file.newPath === null) file.isDeleted = true;
  file.path = file.newPath ?? file.oldPath ?? '(unknown)';
  file.isTest = looksLikeTestPath(file.path);
  for (const hunk of file.hunks) {
    for (const line of hunk.lines) {
      if (line.kind === 'add') file.additions++;
      else if (line.kind === 'del') file.deletions++;
    }
  }
}

/**
 * Parse a unified diff (as produced by `git diff`, `git show`, or `diff -u`)
 * into per-file structures with hunk line numbers.
 */
export function parseDiff(input: string): FileDiff[] {
  const files: FileDiff[] = [];
  const lines = input.split(/\r?\n/);
  let cur: FileDiff | null = null;
  let hunk: Hunk | null = null;
  let oldNo = 0;
  let newNo = 0;
  let sawNewFileMarker = false;

  const start = (oldPath: string | null, newPath: string | null): FileDiff => {
    const f = newFile(oldPath, newPath);
    files.push(f);
    return f;
  };

  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];

    if (raw.startsWith('diff --git ')) {
      const [a, b] = splitGitHeaderPaths(raw.slice('diff --git '.length));
      cur = start(a, b);
      hunk = null;
      continue;
    }

    if (raw.startsWith('--- ')) {
      const p = parsePathLine(raw.slice(4));
      if (!cur || cur.hunks.length > 0) {
        cur = start(p, null);
      } else {
        cur.oldPath = p;
        cur.isNew = p === null;
      }
      hunk = null;
      continue;
    }

    if (raw.startsWith('+++ ')) {
      const p = parsePathLine(raw.slice(4));
      if (!cur) cur = start(null, p);
      cur.newPath = p;
      if (p === null) cur.isDeleted = true;
      hunk = null;
      continue;
    }

    const m = HUNK_HEADER.exec(raw);
    if (m) {
      if (!cur) cur = start(null, null);
      hunk = {
        header: raw,
        oldStart: parseInt(m[1], 10),
        oldCount: m[2] === undefined ? 1 : parseInt(m[2], 10),
        newStart: parseInt(m[3], 10),
        newCount: m[4] === undefined ? 1 : parseInt(m[4], 10),
        lines: [],
      };
      cur.hunks.push(hunk);
      oldNo = hunk.oldStart;
      newNo = hunk.newStart;
      continue;
    }

    if (!hunk || !cur) {
      if (raw.startsWith('Binary files ') || raw.startsWith('GIT binary patch')) {
        if (cur) cur.isBinary = true;
      }
      if (raw.startsWith('new file mode')) sawNewFileMarker = true;
      continue;
    }

    if (raw.startsWith('\\')) {
      // "\ No newline at end of file" — metadata, not a content line.
      continue;
    }

    const hunkDone = oldNo - hunk.oldStart >= hunk.oldCount && newNo - hunk.newStart >= hunk.newCount;
    if (raw === '') {
      if (hunkDone) {
        hunk = null;
        continue;
      }
      hunk.lines.push({ kind: 'ctx', text: '', oldLine: oldNo++, newLine: newNo++ });
      continue;
    }

    const marker = raw[0];
    const text = raw.slice(1);
    let line: DiffLine;
    if (marker === '+') {
      line = { kind: 'add', text, newLine: newNo++ };
    } else if (marker === '-') {
      line = { kind: 'del', text, oldLine: oldNo++ };
    } else if (marker === ' ') {
      line = { kind: 'ctx', text, oldLine: oldNo++, newLine: newNo++ };
    } else {
      // Something ended the hunk without a proper marker (e.g. next file header).
      hunk = null;
      i--;
      continue;
    }

    hunk.lines.push(line);

    const oldLeft = oldNo - hunk.oldStart;
    const newLeft = newNo - hunk.newStart;
    if (oldLeft >= hunk.oldCount && newLeft >= hunk.newCount) {
      hunk = null;
    }
  }

  for (const f of files) finalize(f);
  return files.filter((f) => f.hunks.length > 0 || f.isBinary || f.isNew || f.isDeleted || f.oldPath !== null || f.newPath !== null);
}
