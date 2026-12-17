import type { DiffLine, FileDiff, Finding } from '../types';
import type { Rule, RuleContext } from './types';
import { addedLines, changeBlocks, fileStream, makeFinding, normalize, removedLines, snippetOf, type StreamItem } from './util';

/**
 * Fake & tautological test detection.
 *
 * Tests are where AI-generated diffs hide the most: a test that can never fail
 * looks like coverage, and a newly skipped test looks like a passing suite.
 */

const ASSERTION = /(?:\bassert\b|assert[A-Z_]\w*\s*\(|\bexpect\s*\(|Assert\.\w+\s*\(|assertThat\s*\(|require\.[A-Z]\w*\s*\(|\bt\.(?:Error|Errorf|Fatal|Fatalf|Fail|FailNow)\b|\bverify\s*\(|\bself\.assert\w+|\bpytest\.raises\b|\bassertThatThrownBy\b|\bshould\b|\.to\.(?:be|equal|throw)\b)/;
const MOCK = /(?:\bjest\.mock\b|\bjest\.fn\b|\bvi\.mock\b|\bsinon\.|\bmock\s*\(|\bMockito\.|\b@Mock\b|\bMagicMock\b|\bpatch\s*\(|\bwhen\s*\(|\bdoReturn\b)/;

const TEST_START: { re: RegExp; lang: 'brace' | 'python' }[] = [
  { re: /^\s*@(?:Test|ParameterizedTest|RepeatedTest|TestFactory)\b/, lang: 'brace' },
  { re: /^\s*(?:public\s+|private\s+|internal\s+)?(?:static\s+)?(?:async\s+)?func\s+(?:Test|Benchmark|Fuzz|Example)\w*\s*\(/, lang: 'brace' },
  { re: /^\s*(?:it|test|specify|fit|xit)(?:\.(?:only|each|skip|todo|concurrent|sequential))?\s*(?:<[^>]*>)?\s*\(/, lang: 'brace' },
  { re: /^\s*(?:public\s+)?function\s+test\w*\s*\(/, lang: 'brace' },
  { re: /^\s*\[(?:Test|Fact|Theory|TestMethod|TestCase)\b/, lang: 'brace' },
  { re: /^\s*(?:async\s+)?def\s+test\w*\s*\(/, lang: 'python' },
];

const SKIP = /(?:\bit\.skip\s*\(|\btest\.skip\s*\(|\bdescribe\.skip\s*\(|\bxit\s*\(|\bxdescribe\s*\(|@Disabled\b|@Ignore\b|pytest\.mark\.(?:skip|skipif)\b|\bt\.Skip(?:f|Now)?\s*\(|\bit\.todo\s*\(|\btest\.todo\s*\(|\btest\.fixme\s*\(|@unittest\.skip\b|\bskip\s*=\s*True\b)/;

const WEAK_ASSERT = /\.(?:toBeDefined|toBeTruthy|not\.toBeNull|toBeInstanceOf|toBeGreaterThanOrEqual\(0\))\s*\(|assertNotNull\s*\(|assertTruthy\s*\(|assertIsNotNone\s*\(/;

interface Tautology {
  label: string;
}

function tautologyOf(text: string): Tautology | null {
  const t = text.trim();
  if (/^assert\s*\(\s*(?:true|True|1\s*==\s*1)\s*\)\s*;?\s*$/.test(t)) return { label: 'assert(true)' };
  if (/\bassertTrue\s*\(\s*true\s*\)/.test(t)) return { label: 'assertTrue(true)' };
  if (/\bassertTrue\s*\(\s*1\s*==\s*1\s*\)/.test(t)) return { label: 'assertTrue(1 == 1)' };
  if (/\bassertFalse\s*\(\s*false\s*\)/.test(t)) return { label: 'assertFalse(false)' };
  if (/\bassert(?:Equals|Equal)?\s*\(\s*true\s*,\s*true\s*\)/.test(t)) return { label: 'assertEquals(true, true)' };
  if (/\bexpect\s*\(\s*true\s*\)\s*\.\s*toBeTruthy\s*\(\s*\)/.test(t)) return { label: 'expect(true).toBeTruthy()' };
  if (/\bexpect\s*\(\s*false\s*\)\s*\.\s*toBeFalsy\s*\(\s*\)/.test(t)) return { label: 'expect(false).toBeFalsy()' };

  const expectEq = /\bexpect\s*\((.*?)\)\s*\.\s*(?:toBe|toEqual|toStrictEqual|toBeCloseTo)\s*\((.*?)\)/.exec(t);
  if (expectEq) {
    const a = normalize(expectEq[1]);
    const b = normalize(expectEq[2]);
    if (a !== '' && a === b) return { label: `expect(${snippetOf(expectEq[1], 30)}).toBe(same expression)` };
  }

  const assertEq = /\bassert(?:Equals?)?\s*\(\s*([^,()]+(?:\([^()]*\))?[^,()]*)\s*,\s*([^,()]+(?:\([^()]*\))?[^,()]*)\s*\)/.exec(t);
  if (assertEq) {
    const a = normalize(assertEq[1]);
    const b = normalize(assertEq[2]);
    if (a !== '' && a === b && !/^["'`].*["'`]$/.test(a)) {
      return { label: `assertEquals(x, x)` };
    }
  }

  const pySelfEq = /\bself\.assertEqual\s*\(\s*([^,]+)\s*,\s*([^,()]+)\s*\)/.exec(t);
  if (pySelfEq && normalize(pySelfEq[1]) === normalize(pySelfEq[2]) && normalize(pySelfEq[1]) !== '') {
    return { label: 'self.assertEqual(x, x)' };
  }

  const repeated = /^\s*assert\s+([A-Za-z_][\w.\[\]()]*)\s*==\s*([A-Za-z_][\w.\[\]()]*)\s*$/.exec(t);
  if (repeated && normalize(repeated[1]) === normalize(repeated[2])) return { label: 'assert x == x' };

  return null;
}

interface BodyResult {
  assertions: number;
  mocks: number;
  closed: boolean;
  endLine: number;
}

function countBraces(text: string): { open: number; close: number; parenOpen: number; parenClose: number } {
  let open = 0, close = 0, parenOpen = 0, parenClose = 0;
  let quote: string | null = null;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') { i++; continue; }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === '`') { quote = ch; continue; }
    if (ch === '/' && text[i + 1] === '/') break;
    if (ch === '{') open++;
    else if (ch === '}') close++;
    else if (ch === '(') parenOpen++;
    else if (ch === ')') parenClose++;
  }
  return { open, close, parenOpen, parenClose };
}

function scanBraceBody(stream: StreamItem[], startIndex: number): BodyResult {
  const start = countBraces(stream[startIndex].text);
  let depth = start.open - start.close;
  let parens = start.parenOpen - start.parenClose;
  let assertions = 0;
  let mocks = 0;
  let endLine = stream[startIndex].line;
  // A one-line arrow test (`it('x', () => expect(a).toBe(b))`) closes on the same line.
  if (depth <= 0 && parens <= 0 && start.parenOpen > 0) {
    return { assertions: 0, mocks: 0, closed: true, endLine };
  }
  for (let i = startIndex + 1; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind === 'del') continue;
    const c = countBraces(item.text);
    depth += c.open - c.close;
    parens += c.parenOpen - c.parenClose;
    if (ASSERTION.test(item.text)) assertions++;
    if (MOCK.test(item.text)) mocks++;
    endLine = item.line;
    if (depth <= 0 && parens <= 0) return { assertions, mocks, closed: true, endLine };
  }
  return { assertions, mocks, closed: false, endLine };
}

function indentOf(text: string): number {
  const m = /^[ \t]*/.exec(text);
  return m ? m[0].replace(/\t/g, '    ').length : 0;
}

function scanPythonBody(stream: StreamItem[], startIndex: number): BodyResult {
  const baseIndent = indentOf(stream[startIndex].text);
  let assertions = 0;
  let mocks = 0;
  let endLine = stream[startIndex].line;
  for (let i = startIndex + 1; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind === 'del') continue;
    if (item.text.trim() === '') continue;
    if (indentOf(item.text) <= baseIndent) {
      return { assertions, mocks, closed: true, endLine };
    }
    if (ASSERTION.test(item.text)) assertions++;
    if (MOCK.test(item.text)) mocks++;
    endLine = item.line;
  }
  return { assertions, mocks, closed: false, endLine };
}

function testNameOf(text: string): string {
  const quoted = /['"`]([^'"`]{2,80})['"`]/.exec(text);
  if (quoted) return quoted[1];
  const go = /\bfunc\s+(\w+)\s*\(/.exec(text);
  if (go) return go[1];
  const py = /\bdef\s+(\w+)\s*\(/.exec(text);
  if (py) return py[1];
  const java = /\b(?:void|fun|Task|async\s+Task)\s+(\w+)\s*\(/.exec(text);
  if (java) return java[1];
  return normalize(text).slice(0, 60);
}

function testDeclOf(text: string): { lang: 'brace' | 'python'; name: string } | null {
  for (const t of TEST_START) {
    if (t.re.test(text)) return { lang: t.lang, name: testNameOf(text) };
  }
  return null;
}

function analyzeFile(file: FileDiff): Finding[] {
  const out: Finding[] = [];
  if (file.isBinary) return out;

  if (file.isDeleted && file.isTest && file.deletions > 0) {
    out.push(
      makeFinding(
        'fake-test/deleted',
        'warn',
        file.path,
        0,
        `Entire test file deleted (${file.deletions} lines) — coverage disappears without a single red test.`,
      ),
    );
  }

  const adds = addedLines(file);
  for (const a of adds) {
    const t = tautologyOf(a.text);
    if (t) {
      out.push(
        makeFinding('fake-test/tautological', 'error', file.path, a.line, `Tautological assertion (${t.label}) — this test can never fail.`, {
          snippet: a.text,
          side: 'added',
        }),
      );
    }
    if (SKIP.test(a.text)) {
      out.push(
        makeFinding('fake-test/skipped', 'warn', file.path, a.line, 'A test or suite was disabled in this diff — the suite stays green by not running it.', {
          snippet: a.text,
          side: 'added',
        }),
      );
    }
  }

  // Zero-assertion tests (only when the whole body is visible in the diff).
  const stream = fileStream(file);
  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind !== 'add') continue;
    const decl = testDeclOf(item.text);
    if (!decl) continue;
    if (SKIP.test(item.text)) continue;
    if (!file.isTest) continue;
    const body = decl.lang === 'python' ? scanPythonBody(stream, i) : scanBraceBody(stream, i);
    if (!body.closed) continue;
    if (body.assertions > 0) continue;
    if (body.endLine === item.line) continue; // nothing to look at
    const mockNote = body.mocks > 0 ? ` It mocks ${body.mocks} collaborator${body.mocks > 1 ? 's' : ''} and asserts nothing.` : '';
    out.push(
      makeFinding(
        'fake-test/no-assertion',
        'warn',
        file.path,
        item.line,
        `Test "${snippetOf(decl.name, 40)}" contains no assertion — it passes for any behaviour.${mockNote}`,
        { snippet: item.text, side: 'added' },
      ),
    );
  }

  // Weakened assertions: a concrete expectation replaced by an existence check.
  for (const block of changeBlocks(file)) {
    const removed = block.dels.filter((d) => /\.(?:toBe|toEqual|toStrictEqual)\s*\(|assert(?:Equals?)?\s*\(/.test(d.text));
    if (removed.length === 0) continue;
    const weak = block.adds.find((a) => WEAK_ASSERT.test(a.text));
    if (!weak) continue;
    const removedWeakAlready = removed.every((d) => WEAK_ASSERT.test(d.text));
    if (removedWeakAlready) continue;
    out.push(
      makeFinding(
        'fake-test/weakened',
        'warn',
        file.path,
        weak.newLine ?? 0,
        'A concrete assertion was replaced by an existence/truthiness check — the test still passes when the value is wrong.',
        { snippet: weak.text, side: 'added' },
      ),
    );
  }

  // Deleted test cases.
  const removedTests = removedLines(file)
    .map((r) => ({ ...r, decl: testDeclOf(r.text) }))
    .filter((r): r is { text: string; line: number; decl: { lang: 'brace' | 'python'; name: string } } => r.decl !== null);
  if (removedTests.length > 0 && file.isTest) {
    const addedNames = new Set(adds.map((a) => testDeclOf(a.text)?.name).filter((n): n is string => Boolean(n)));
    for (const r of removedTests) {
      if (addedNames.has(r.decl.name)) continue;
      out.push(
        makeFinding(
          'fake-test/deleted',
          'warn',
          file.path,
          r.line,
          `Test "${snippetOf(r.decl.name, 40)}" was deleted and not replaced — confirm this coverage loss is intentional.`,
          { snippet: r.text, side: 'removed' },
        ),
      );
    }
  }

  return out;
}

let memo: { files: FileDiff[]; findings: Finding[] } | null = null;

function collect(ctx: RuleContext): Finding[] {
  if (memo && memo.files === ctx.files) return memo.findings;
  const findings = ctx.files.flatMap(analyzeFile);
  memo = { files: ctx.files, findings };
  return findings;
}

export const fakeTestRules: Rule[] = [
  {
    id: 'fake-test/tautological',
    severity: 'error',
    title: 'Tautological assertion',
    summary: '`assertTrue(true)`, `expect(x).toBe(x)`, `assertEquals(1, 1)` and friends: assertions that cannot fail.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'fake-test/tautological'),
  },
  {
    id: 'fake-test/no-assertion',
    severity: 'warn',
    title: 'Test without assertions',
    summary: 'An added test body that contains no assertion at all (often a mock-everything test).',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'fake-test/no-assertion'),
  },
  {
    id: 'fake-test/skipped',
    severity: 'warn',
    title: 'Newly skipped test',
    summary: '`it.skip`, `@Disabled`, `@Ignore`, `pytest.mark.skip`, `t.Skip` added in this diff.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'fake-test/skipped'),
  },
  {
    id: 'fake-test/weakened',
    severity: 'warn',
    title: 'Weakened assertion',
    summary: '`expect(x).toBe(3)` replaced by `expect(x).toBeDefined()`.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'fake-test/weakened'),
  },
  {
    id: 'fake-test/deleted',
    severity: 'warn',
    title: 'Deleted test',
    summary: 'A test case or an entire test file removed without a replacement.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'fake-test/deleted'),
  },
];
