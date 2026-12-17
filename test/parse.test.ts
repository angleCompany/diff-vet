import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseDiff } from '../src/diff/parse';
import { simpleDiff } from './helpers';

const FIXTURE = resolve(__dirname, '..', '..', 'examples', 'sloppy-pr.diff');

test('parses every file in a realistic git diff', () => {
  const files = parseDiff(readFileSync(FIXTURE, 'utf8'));
  assert.equal(files.length, 6);
  const paths = files.map((f) => f.path).sort();
  assert.deepEqual(paths, [
    'config/prod.yml',
    'internal/store/store.go',
    'jobs/sync.py',
    'src/api/checkout.ts',
    'src/main/java/com/acme/auth/SessionService.java',
    'tests/checkout.test.ts',
  ]);
});

test('counts additions and deletions per file', () => {
  const files = parseDiff(simpleDiff('src/a.ts', ['const a = 1;', 'const b = 2;'], ['const a = 1;', 'const b = 3;', 'const c = 4;']));
  assert.equal(files.length, 1);
  assert.equal(files[0].additions, 3);
  assert.equal(files[0].deletions, 2);
});

test('assigns old and new line numbers inside a hunk', () => {
  const diff = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '@@ -10,3 +10,3 @@ function f() {',
    ' const keep = 1;',
    '-const removed = 2;',
    '+const added = 2;',
    ' const tail = 3;',
    '',
  ].join('\n');
  const [file] = parseDiff(diff);
  const lines = file.hunks[0].lines;
  assert.deepEqual(
    lines.map((l) => [l.kind, l.oldLine, l.newLine]),
    [
      ['ctx', 10, 10],
      ['del', 11, undefined],
      ['add', undefined, 11],
      ['ctx', 12, 12],
    ],
  );
});

test('detects a new file', () => {
  const [file] = parseDiff(simpleDiff('jobs/sync.py', [], ['import os'], { isNew: true }));
  assert.equal(file.isNew, true);
  assert.equal(file.isDeleted, false);
  assert.equal(file.path, 'jobs/sync.py');
  assert.equal(file.hunks[0].lines[0].newLine, 1);
});

test('detects a deleted file', () => {
  const [file] = parseDiff(simpleDiff('tests/old.test.ts', ['it("x", () => {});'], [], { isDeleted: true }));
  assert.equal(file.isDeleted, true);
  assert.equal(file.newPath, null);
  assert.equal(file.isTest, true);
});

test('ignores the "No newline at end of file" marker', () => {
  const diff = [
    'diff --git a/a.txt b/a.txt',
    '--- a/a.txt',
    '+++ b/a.txt',
    '@@ -1 +1 @@',
    '-old',
    '\\ No newline at end of file',
    '+new',
    '\\ No newline at end of file',
    '',
  ].join('\n');
  const [file] = parseDiff(diff);
  assert.equal(file.hunks[0].lines.length, 2);
  assert.deepEqual(file.hunks[0].lines.map((l) => l.kind), ['del', 'add']);
});

test('flags binary files and keeps them out of line counts', () => {
  const diff = [
    'diff --git a/logo.png b/logo.png',
    'index 1111111..2222222 100644',
    'Binary files a/logo.png and b/logo.png differ',
    '',
  ].join('\n');
  const [file] = parseDiff(diff);
  assert.equal(file.isBinary, true);
  assert.equal(file.additions, 0);
});

test('handles renames and quoted paths', () => {
  const diff = [
    'diff --git "a/src/old name.ts" "b/src/new name.ts"',
    'similarity index 90%',
    'rename from src/old name.ts',
    'rename to src/new name.ts',
    '--- "a/src/old name.ts"',
    '+++ "b/src/new name.ts"',
    '@@ -1 +1 @@',
    '-const a = 1;',
    '+const a = 2;',
    '',
  ].join('\n');
  const [file] = parseDiff(diff);
  assert.equal(file.path, 'src/new name.ts');
  assert.equal(file.oldPath, 'src/old name.ts');
  assert.equal(file.additions, 1);
});

test('marks test files by path convention', () => {
  const files = parseDiff(
    simpleDiff('test/foo.test.ts', ['a'], ['b']) +
      simpleDiff('src/main/java/com/acme/FooTest.java', ['a'], ['b']) +
      simpleDiff('internal/store/store_test.go', ['a'], ['b']) +
      simpleDiff('src/app.py', ['a'], ['b']),
  );
  assert.deepEqual(
    files.map((f) => f.isTest),
    [true, true, true, false],
  );
});

test('returns nothing for empty input', () => {
  assert.deepEqual(parseDiff(''), []);
  assert.deepEqual(parseDiff('not a diff at all\n'), []);
});
