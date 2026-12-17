import type { FileDiff, Finding } from '../types';
import type { Rule, RuleContext } from './types';
import { extname, GO_EXTS, JAVA_EXTS, PY_EXTS, TS_EXTS } from '../util/paths';
import { fileStream, isBlankOrComment, makeFinding, type StreamItem } from './util';

/** Per-language slop: the patterns AI models reach for when they make a build go green. */

function countBraces(text: string): { open: number; close: number } {
  let open = 0;
  let close = 0;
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
  }
  return { open, close };
}

/**
 * Lines inside the brace block that opens on `startIndex`.
 * The line that closes the block is not part of the body.
 */
function braceBlock(stream: StreamItem[], startIndex: number): { items: StreamItem[]; closed: boolean } {
  const items: StreamItem[] = [];
  // `} catch (...) {` and `} else {` first close the parent block; ignore that brace.
  const first = countBraces(stream[startIndex].text.replace(/^\s*\}+/, ''));
  let depth = first.open - first.close;
  if (first.open === 0) return { items, closed: false };
  if (depth <= 0) return { items, closed: true };

  for (let i = startIndex + 1; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind === 'del') continue;
    const before = depth;
    const c = countBraces(item.text);
    depth += c.open - c.close;
    if (before > 0 && depth <= 0) return { items, closed: true };
    items.push(item);
  }
  return { items, closed: false };
}

function bodyStatements(items: StreamItem[]): StreamItem[] {
  return items.filter((it) => !isBlankOrComment(it.text));
}

function hasTransactional(stream: StreamItem[]): boolean {
  return stream.some((it) => /@Transactional/.test(it.text));
}

function javaFindings(file: FileDiff): Finding[] {
  const stream = fileStream(file);
  const out: Finding[] = [];
  const tx = hasTransactional(stream);

  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind !== 'add' || isBlankOrComment(item.text)) continue;
    const t = item.text;

    const inlineCatch = /catch\s*(?:\([^)]*\))?\s*\{([^}]*)\}/.exec(t);
    if (inlineCatch) {
      const body = inlineCatch[1].trim();
      if (body === '') {
        out.push(
          makeFinding(
            'java/empty-catch',
            'error',
            file.path,
            item.line,
            'Empty catch block — the exception is swallowed with no log, no rethrow and no fallback.' + (tx ? ' This runs inside a @Transactional context, so the transaction still commits.' : ''),
            { snippet: t, side: 'added' },
          ),
        );
        continue;
      }
      const handled = /\bthrow\b|return\b/.test(body);
      const onlyLogs = /^(?:log(?:ger)?\.|LOG\.|printStackTrace|System\.(?:out|err)\.print)/i.test(body);
      if (!handled && onlyLogs) {
        out.push(
          makeFinding(
            'java/swallowed-exception',
            'warn',
            file.path,
            item.line,
            'Exception is caught and only logged — nothing is rethrown or compensated.' + (tx ? ' Inside @Transactional the write still commits, so callers see success after a failure.' : ''),
            { snippet: t, side: 'added' },
          ),
        );
        continue;
      }
      // Real handling on one line: still check the line for printStackTrace / System.out below.
    } else if (/catch\s*(?:\([^)]*\))?\s*\{/.test(t)) {
      const block = braceBlock(stream, i);
      const statements = bodyStatements(block.items);
      if (block.closed && statements.length === 0) {
        out.push(
          makeFinding(
            'java/empty-catch',
            'error',
            file.path,
            item.line,
            'Empty catch block — the exception is swallowed with no log, no rethrow and no fallback.' + (tx ? ' This runs inside a @Transactional context, so the transaction still commits.' : ''),
            { snippet: t, side: 'added' },
          ),
        );
        continue;
      }
      const rethrows = statements.some((s) => /\bthrow\b/.test(s.text));
      const onlyLogs = statements.every((s) => /(?:log(?:ger)?\.\w+|printStackTrace|System\.(?:out|err)\.print|LOG\.\w+)/i.test(s.text));
      if (block.closed && !rethrows && onlyLogs && statements.length > 0) {
        out.push(
          makeFinding(
            'java/swallowed-exception',
            'warn',
            file.path,
            item.line,
            'Exception is caught and only logged — nothing is rethrown or compensated.' + (tx ? ' Inside @Transactional the write still commits, so callers see success after a failure.' : ''),
            { snippet: t, side: 'added' },
          ),
        );
        continue;
      }
    }

    if (/\.printStackTrace\s*\(/.test(t)) {
      out.push(makeFinding('java/print-stack-trace', 'warn', file.path, item.line, 'printStackTrace() instead of a logger — stack traces go to an unstructured stream.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/\bSystem\.(?:out|err)\.print/.test(t) && !file.isTest) {
      out.push(makeFinding('java/system-out', 'warn', file.path, item.line, 'System.out/err in production code — use the logger.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/@SuppressWarnings\s*\(\s*"(?:unchecked|rawtypes|all|deprecation)"/.test(t)) {
      out.push(makeFinding('java/suppress-warnings', 'warn', file.path, item.line, 'Compiler warnings suppressed — this hides exactly the types of mistakes a reviewer would catch.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/\b(?:e|ex|t)\.getMessage\s*\(\s*\)/.test(t) && /\bthrow\s+new\s+\w*Exception\s*\(\s*\w+\.getMessage/.test(t)) {
      out.push(makeFinding('java/exception-message-only', 'warn', file.path, item.line, 'Exception rethrown with only getMessage() — the cause chain is lost.', { snippet: t, side: 'added' }));
    }
  }
  return out;
}

function tsFindings(file: FileDiff): Finding[] {
  const stream = fileStream(file);
  const out: Finding[] = [];

  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind !== 'add') continue;
    const t = item.text;

    if (/@ts-nocheck|@ts-ignore/.test(t)) {
      out.push(makeFinding('ts/ts-ignore', 'warn', file.path, item.line, 'TypeScript checking disabled for this line/file.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/@ts-expect-error/.test(t)) {
      out.push(makeFinding('ts/ts-expect-error', 'info', file.path, item.line, '@ts-expect-error added — fine if intentional, easy to leave behind.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/eslint-disable(?:-next-line|-line)?\b/.test(t)) {
      out.push(makeFinding('ts/eslint-disable', 'info', file.path, item.line, 'Lint rule disabled on this line.', { snippet: t, side: 'added' }));
      continue;
    }
    if (isBlankOrComment(t)) continue;
    if (/\bas\s+any\b|:\s*any\b|<any>|Array<any>|any\[\]/.test(t)) {
      out.push(makeFinding('ts/as-any', 'warn', file.path, item.line, 'Type escape hatch (`any`) — the compiler stops checking this value.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/catch\s*(?:\([^)]*\))?\s*\{\s*\}/.test(t) || /\.catch\s*\(\s*(?:\([^)]*\)|\w+)?\s*=>\s*(?:\{\s*\}|null|undefined|void 0)\s*\)/.test(t) || /\.catch\s*\(\s*function\s*\([^)]*\)\s*\{\s*\}\s*\)/.test(t)) {
      out.push(makeFinding('ts/empty-catch', 'error', file.path, item.line, 'Promise rejection swallowed — the failure disappears and callers think it succeeded.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/\bconsole\.(?:log|debug)\s*\(/.test(t) && !file.isTest) {
      out.push(makeFinding('ts/console-log', 'info', file.path, item.line, 'Leftover console.log in production code.', { snippet: t, side: 'added' }));
    }
  }
  return out;
}

function pythonFindings(file: FileDiff): Finding[] {
  const stream = fileStream(file);
  const out: Finding[] = [];

  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind !== 'add' || isBlankOrComment(item.text)) continue;
    const t = item.text;
    const indent = (/^[ \t]*/.exec(t)?.[0] ?? '').replace(/\t/g, '    ').length;

    if (/^\s*except\b.*:/.test(t)) {
      const bare = /^\s*except\s*(?:\*)?\s*(?:as\s+\w+)?\s*:/.test(t);
      let body: StreamItem[] = [];
      for (let j = i + 1; j < stream.length; j++) {
        const it = stream[j];
        if (it.kind === 'del') continue;
        if (it.text.trim() === '') continue;
        const ind = (/^[ \t]*/.exec(it.text)?.[0] ?? '').replace(/\t/g, '    ').length;
        if (ind <= indent) break;
        body.push(it);
      }
      const statements = body.filter((b) => !isBlankOrComment(b.text));
      const onlyPass = statements.length > 0 && statements.every((s) => /^\s*(?:pass|\.\.\.|return None)\s*$/.test(s.text));
      if (bare) {
        out.push(makeFinding('python/bare-except', 'error', file.path, item.line, 'Bare `except:` catches everything, including KeyboardInterrupt and SystemExit.', { snippet: t, side: 'added' }));
        continue;
      }
      if (onlyPass) {
        out.push(makeFinding('python/pass-except', 'error', file.path, item.line, 'Exception caught and `pass`ed — the error is silently dropped.', { snippet: t, side: 'added' }));
        continue;
      }
    }
    if (/#\s*type:\s*ignore/.test(t)) {
      out.push(makeFinding('python/type-ignore', 'warn', file.path, item.line, 'Type checker silenced with `# type: ignore`.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/\bexcept\s+Exception\s*(?:as\s+\w+)?\s*:/.test(t)) {
      out.push(makeFinding('python/broad-except', 'info', file.path, item.line, 'Catching broad `Exception` — narrow it to what can actually be raised.', { snippet: t, side: 'added' }));
    }
  }
  return out;
}

function goFindings(file: FileDiff): Finding[] {
  const stream = fileStream(file);
  const out: Finding[] = [];

  for (let i = 0; i < stream.length; i++) {
    const item = stream[i];
    if (item.kind !== 'add' || isBlankOrComment(item.text)) continue;
    const t = item.text;

    if (/^\s*_\s*=\s*\w*[Ee]rr\w*\s*$|^\s*_\s*,\s*_\s*=|^\s*_\s*=\s*\w+\(.*\)\s*$/.test(t)) {
      out.push(makeFinding('go/error-ignored', 'error', file.path, item.line, 'Error value assigned to `_` — the failure is discarded.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/^\s*if\s+\w*[Ee]rr\w*\s*!=\s*nil\s*\{\s*(?:\/\*.*\*\/)?\s*\}\s*$/.test(t)) {
      out.push(makeFinding('go/empty-err-block', 'error', file.path, item.line, 'Empty `if err != nil {}` — the error is checked and then ignored.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/^\s*if\s+\w*[Ee]rr\w*\s*!=\s*nil\s*\{/.test(t)) {
      const block = braceBlock(stream, i);
      const statements = bodyStatements(block.items);
      if (block.closed && statements.length === 0) {
        out.push(makeFinding('go/empty-err-block', 'error', file.path, item.line, 'Empty `if err != nil` block — the error is checked and then ignored.', { snippet: t, side: 'added' }));
        continue;
      }
      if (block.closed && statements.every((s) => /(?:log\.|fmt\.Print|println)/.test(s.text))) {
        out.push(makeFinding('go/error-logged-only', 'warn', file.path, item.line, 'Error is logged but not returned — the caller continues as if it succeeded.', { snippet: t, side: 'added' }));
        continue;
      }
    }
    if (/\/\/\s*nolint/.test(t)) {
      out.push(makeFinding('go/nolint', 'warn', file.path, item.line, '`//nolint` suppresses the linter.', { snippet: t, side: 'added' }));
      continue;
    }
    if (/^\s*panic\s*\(/.test(t) && !file.isTest && !/main\.go$/.test(file.path)) {
      out.push(makeFinding('go/panic', 'info', file.path, item.line, 'panic() outside main/test — returned errors are usually the idiom.', { snippet: t, side: 'added' }));
    }
  }
  return out;
}

function analyzeFile(file: FileDiff): Finding[] {
  if (file.isBinary || file.isDeleted) return [];
  const ext = extname(file.path);
  if (JAVA_EXTS.has(ext)) return javaFindings(file);
  if (PY_EXTS.has(ext)) return pythonFindings(file);
  if (GO_EXTS.has(ext)) return goFindings(file);
  if (TS_EXTS.has(ext)) return tsFindings(file);
  return [];
}

let memo: { files: FileDiff[]; findings: Finding[] } | null = null;

function collect(ctx: RuleContext): Finding[] {
  if (memo && memo.files === ctx.files) return memo.findings;
  const findings = ctx.files.flatMap(analyzeFile);
  memo = { files: ctx.files, findings };
  return findings;
}

const IDS = [
  ['java/empty-catch', 'error', 'Empty catch block', 'Java/Kotlin `catch (Exception e) {}` with no log, rethrow or fallback.'],
  ['java/swallowed-exception', 'warn', 'Swallowed exception', 'Catch block that only logs, especially inside @Transactional.'],
  ['java/print-stack-trace', 'warn', 'printStackTrace', '`e.printStackTrace()` instead of a logger.'],
  ['java/system-out', 'warn', 'System.out in production code', 'Printing to stdout instead of the logger.'],
  ['java/suppress-warnings', 'warn', 'Suppressed compiler warnings', '`@SuppressWarnings("unchecked")` and friends.'],
  ['java/exception-message-only', 'warn', 'Cause chain dropped', '`throw new X(e.getMessage())` loses the original exception.'],
  ['ts/as-any', 'warn', '`any` type escape hatch', '`as any`, `: any`, `<any>` added.'],
  ['ts/ts-ignore', 'warn', 'TypeScript checking disabled', '`@ts-ignore` / `@ts-nocheck`.'],
  ['ts/ts-expect-error', 'info', '@ts-expect-error added', 'Expected error suppressed inline.'],
  ['ts/empty-catch', 'error', 'Swallowed promise rejection', '`.catch(() => {})`, empty `catch {}`.'],
  ['ts/eslint-disable', 'info', 'ESLint rule disabled', '`eslint-disable` added.'],
  ['ts/console-log', 'info', 'Leftover console.log', 'Debug logging left in production code.'],
  ['python/bare-except', 'error', 'Bare except', '`except:` catches everything.'],
  ['python/pass-except', 'error', 'Exception passed', '`except ...: pass`.'],
  ['python/type-ignore', 'warn', 'type: ignore', 'Type checker silenced.'],
  ['python/broad-except', 'info', 'Broad except', '`except Exception:` is broader than needed.'],
  ['go/error-ignored', 'error', 'Error discarded', '`_ = err`.'],
  ['go/empty-err-block', 'error', 'Empty error block', '`if err != nil {}`.'],
  ['go/error-logged-only', 'warn', 'Error only logged', '`if err != nil { log.Println(err) }` without returning.'],
  ['go/nolint', 'warn', 'nolint', '`//nolint` suppresses the linter.'],
  ['go/panic', 'info', 'panic()', '`panic()` outside main/test.'],
] as const;

export const languageRules: Rule[] = IDS.map(([id, severity, title, summary]) => ({
  id,
  severity,
  title,
  summary,
  run: (ctx: RuleContext) => collect(ctx).filter((f) => f.rule === id),
}));
