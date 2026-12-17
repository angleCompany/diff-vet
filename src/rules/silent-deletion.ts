import type { DiffLine, FileDiff, Finding } from '../types';
import type { Rule, RuleContext } from './types';
import {
  addedLines,
  changeBlocks,
  isBlankOrComment,
  makeFinding,
  normalize,
  snippetOf,
  stripTrailingComment,
} from './util';

/**
 * Silent deletion & gutted guard detection.
 *
 * Every other slop checker only reads `+` lines. The failure mode that hurts
 * production is the opposite one: a guard that used to exist is quietly gone,
 * or its body was replaced with `return null` / `pass` / an empty catch.
 */

const THROW = /^\s*throw\s+(?:new\s+)?([A-Za-z_$][\w.$]*)/;
const RETHROW = /^\s*throw\s*;?\s*$/;
const REQUIRE = /(?:Objects\.requireNonNull|requireNonNull|Assert\.notNull|assertNotNull|Preconditions\.checkNotNull|checkNotNull|Objects\.requireNonNullElseGet)\s*\(\s*([^,)]*)/;
const VALIDATE_CALL = /(?:^|[^\w.])(?:validate\w*|check\w*|verify\w*|ensure\w*|guard(?:Clause)?\s*\(|assert\w*)\s*\(/i;
const AUTH = /(?:hasRole|hasAuthority|hasPermission|checkPermission|checkAccess|isAuthorized|isAuthenticated|authorize|requireAuth|requireLogin|requireRole|ensureAdmin|verifyToken|verifyIdToken|jwt\.verify|decodeToken|currentUser|getPrincipal|getAuthentication|SecurityContext|@PreAuthorize|@RolesAllowed|@Secured|csrf|XSRF|permission|canEdit|canDelete|isOwner)/i;
const GUARD_IF = /^\s*\}?\s*(?:if|else\s+if|elif|when|unless|guard)\s*[(:]?\s*(.*)$/;
const ASSERTION = /^\s*(?:assert\b|Assert\.\w+\s*\(|assert\w*\s*\(|expect\s*\(|pytest\.raises|self\.assert\w+)/i;
const PY_RAISE = /^\s*raise\s+([A-Za-z_][\w.]*)/;
const GO_RETURN_ERR = /^\s*return\s+.*err\b/;

/** Conditions that look like they protect a boundary rather than branch on a feature flag. */
function isGuardCondition(cond: string): boolean {
  const c = cond.trim();
  if (c === '') return false;
  const s = stripTrailingComment(c);
  if (/\b(null|nil|undefined|None|empty|blank|Empty|Blank)\b/.test(s)) return true;
  if (/(===?|!==?|<|>|<=|>=|\bis\b|\bin\b|\bnot\b|!)/.test(s)) return true;
  if (/(length|size|count|len\(|indexOf|contains|has\(|includes\()/i.test(s)) return true;
  if (/(permission|role|auth|owner|admin|allowed|forbidden|unauthor|valid|expired)/i.test(s)) return true;
  return false;
}

type Category = 'auth' | 'throw' | 'validation' | 'assertion' | 'boundary' | 'error-handling';

interface Guard {
  category: Category;
  key: string;
  label: string;
  line: DiffLine;
}

const CATEGORY_RANK: Record<Category, number> = {
  auth: 6,
  throw: 5,
  assertion: 4,
  validation: 3,
  boundary: 2,
  'error-handling': 1,
};

function guardOf(text: string, line: DiffLine): Guard | null {
  const t = text;
  if (AUTH.test(t)) {
    return { category: 'auth', key: 'auth:' + normalize(t), label: 'permission/authentication check', line };
  }
  const oneLiner = /^(\s*\}?\s*(?:if|else\s+if|when|unless|elif)\b[^(\n]*[\s\S]*?)\b(throw|raise)\s+(?:new\s+)?([A-Za-z_$][\w.$]*)/.exec(t);
  if (oneLiner) {
    return {
      category: 'throw',
      key: 'throw:' + (oneLiner[3] ?? '').toLowerCase(),
      label: `validation that throws ${oneLiner[3]}`,
      line,
    };
  }
  const throwMatch = THROW.exec(t);
  if (throwMatch) {
    return {
      category: 'throw',
      key: 'throw:' + throwMatch[1].toLowerCase(),
      label: `throw (${throwMatch[1]})`,
      line,
    };
  }
  if (RETHROW.test(t)) {
    return { category: 'error-handling', key: 'rethrow', label: 're-throw inside error handling', line };
  }
  const pyRaise = PY_RAISE.exec(t);
  if (pyRaise) {
    return { category: 'throw', key: 'raise:' + pyRaise[1].toLowerCase(), label: `raise (${pyRaise[1]})`, line };
  }
  const req = REQUIRE.exec(t);
  if (req) {
    return {
      category: 'validation',
      key: 'require:' + normalize(req[1] ?? ''),
      label: 'required-argument / not-null check',
      line,
    };
  }
  if (ASSERTION.test(t)) {
    return { category: 'assertion', key: 'assert:' + normalize(t), label: 'assertion', line };
  }
  if (GO_RETURN_ERR.test(t)) {
    return { category: 'error-handling', key: 'return-err', label: 'error return', line };
  }
  const ifMatch = GUARD_IF.exec(t);
  if (ifMatch && isGuardCondition(ifMatch[1] ?? '')) {
    const cond = normalize(ifMatch[1] ?? '');
    return {
      category: 'boundary',
      key: 'if:' + cond,
      label: `guard condition (${snippetOf(ifMatch[1] ?? '', 48)})`,
      line,
    };
  }
  if (VALIDATE_CALL.test(t)) {
    return { category: 'validation', key: 'validate:' + normalize(t), label: 'validation call', line };
  }
  return null;
}

function isGuardish(text: string): boolean {
  if (THROW.test(text) || RETHROW.test(text) || REQUIRE.test(text) || AUTH.test(text)) return true;
  // Any conditional means a guard was reformulated rather than dropped.
  if (GUARD_IF.test(text)) return true;
  if (VALIDATE_CALL.test(text)) return true;
  return false;
}

const DEGRADATIONS: { re: RegExp; label: string }[] = [
  { re: /^\s*return\s+null\s*;?\s*$/, label: '`return null`' },
  { re: /^\s*return\s+undefined\s*;?\s*$/, label: '`return undefined`' },
  { re: /^\s*return\s+false\s*;?\s*$/, label: '`return false`' },
  { re: /^\s*return\s*;?\s*$/, label: 'a bare `return`' },
  { re: /^\s*(pass|\.\.\.)\s*$/, label: '`pass`' },
  { re: /^\s*continue\s*;?\s*$/, label: '`continue` (skip the item instead of failing)' },
  { re: /^\s*\{\s*\}\s*;?\s*$/, label: 'an empty block' },
  { re: /^\s*(?:log(?:ger)?\.\w+|console\.(?:log|warn|error)|printStackTrace|System\.out\.print\w*|logger\.error|print\()/i, label: 'a log line only' },
  { re: /^\s*\/\/.*\b(?:TODO|FIXME|later|for now|skip)\b/i, label: 'a `TODO` comment' },
];

function degradationOf(text: string): string | null {
  for (const d of DEGRADATIONS) if (d.re.test(text)) return d.label;
  return null;
}

function severityFor(category: Category, kind: 'silent' | 'gutted'): 'error' | 'warn' {
  if (kind === 'gutted') return 'error';
  switch (category) {
    case 'auth':
    case 'throw':
      return 'error';
    case 'assertion':
      return 'warn';
    default:
      return 'warn';
  }
}

function analyzeFile(file: FileDiff): Finding[] {
  const findings: Finding[] = [];
  if (file.isDeleted) return findings;
  if (file.isBinary) return findings;

  const adds = addedLines(file);
  const addedKeys = new Set<string>();
  for (const a of adds) {
    const g = guardOf(a.text, { kind: 'add', text: a.text });
    if (g) addedKeys.add(g.key);
  }

  const blocks = changeBlocks(file);
  const handlerBlocks = new Set<number>();
  blocks.forEach((block, index) => {
    const removedHandler = block.dels.some((d) => ERROR_HANDLER.test(d.text));
    if (removedHandler && !block.adds.some((a) => ERROR_HANDLER.test(a.text))) handlerBlocks.add(index);
  });

  blocks.forEach((block, blockIndex) => {
    if (handlerBlocks.has(blockIndex)) return;
    const guards: Guard[] = [];
    for (const del of block.dels) {
      if (isBlankOrComment(del.text)) continue;
      const g = guardOf(del.text, del);
      if (g) guards.push(g);
    }
    if (guards.length === 0) return;
    // Assertions removed from tests are reported by the fake-test rules, which
    // can tell a weakened assertion from a meaningful rewrite.
    if (file.isTest) {
      const kept = guards.filter((g) => g.category !== 'assertion');
      if (kept.length === 0) return;
      guards.length = 0;
      guards.push(...kept);
    }

    const removed = guards.filter((g) => !addedKeys.has(g.key));
    if (removed.length === 0) return;

    const blockAdds = block.adds.filter((a) => !isBlankOrComment(a.text));
    const blockGuardish = blockAdds.filter((a) => isGuardish(a.text));
    const blockAddsAuth = blockAdds.some((a) => AUTH.test(a.text));

    const degradations = block.adds
      .map((a) => ({ line: a, label: degradationOf(a.text) }))
      .filter((d): d is { line: DiffLine; label: string } => d.label !== null);

    const primary = removed.slice().sort((a, b) => CATEGORY_RANK[b.category] - CATEGORY_RANK[a.category])[0];
    const line = primary.line.oldLine ?? primary.line.newLine ?? 0;
    const extra = removed.length > 1 ? ` (+${removed.length - 1} more guard${removed.length > 2 ? 's' : ''} removed in the same block)` : '';

    // A permission check replaced by something that is not a permission check.
    if (primary.category === 'auth' && blockGuardish.length > 0 && !blockAddsAuth) {
      findings.push(
        makeFinding(
          'silent-deletion/gutted',
          'error',
          file.path,
          line,
          `Permission/auth check was replaced by a guard that does not check permissions${extra} — privilege escalation risk.`,
          { snippet: delSnippet(removed), side: 'removed' },
        ),
      );
      return;
    }

    // A guard replaced with a silent-success path.
    if (degradations.length > 0) {
      const d = degradations[0];
      findings.push(
        makeFinding(
          'silent-deletion/gutted',
          'error',
          file.path,
          line,
          `Deleted ${primary.label} and replaced the failure path with ${d.label}${extra} — errors now pass silently.`,
          { snippet: delSnippet(removed), side: 'removed' },
        ),
      );
      return;
    }

    // Something guard-like was added back in the same block: treat it as a rework.
    if (blockGuardish.length > 0) return;

    const severity = severityFor(primary.category, 'silent');
    findings.push(
      makeFinding(
        'silent-deletion/guard',
        severity,
        file.path,
        line,
        `Removed ${primary.label} with no replacement${extra} — a check that used to stop bad input is gone.`,
        { snippet: delSnippet(removed), side: 'removed' },
      ),
    );
  });

  findings.push(...errorHandling(file));
  findings.push(...nullReturn(file));
  return findings;
}

function delSnippet(guards: Guard[]): string {
  const first = guards.slice().sort((a, b) => CATEGORY_RANK[b.category] - CATEGORY_RANK[a.category])[0];
  return first.line.text;
}

const ERROR_HANDLER = /^\s*(?:try\s*\{|catch\s*\(|catch\s*\{|except\b|finally\s*\{|rescue\b)/;

function errorHandling(file: FileDiff): Finding[] {
  const findings: Finding[] = [];
  for (const block of changeBlocks(file)) {
    const removed = block.dels.filter((d) => ERROR_HANDLER.test(d.text));
    if (removed.length === 0) continue;
    const readded = block.adds.some((a) => ERROR_HANDLER.test(a.text));
    if (readded) continue;
    const primary = removed[0];
    findings.push(
      makeFinding(
        'silent-deletion/error-handler',
        'warn',
        file.path,
        primary.oldLine ?? 0,
        `Error handling was removed (${removed.length} line${removed.length > 1 ? 's' : ''}) without a replacement handler — failures will now propagate or be lost.`,
        { snippet: primary.text, side: 'removed' },
      ),
    );
  }
  return findings;
}

const VALUE_RETURN = /^\s*return\s+(?!null\b|undefined\b|nil\b|None\b|;)([^;]+);?\s*$/;
const NULL_RETURN = /^\s*return\s+(?:null|undefined|nil|None)\s*;?\s*$/;

function nullReturn(file: FileDiff): Finding[] {
  const findings: Finding[] = [];
  for (const block of changeBlocks(file)) {
    const removedValues = block.dels.filter((d) => VALUE_RETURN.test(d.text) && !isBlankOrComment(d.text));
    const addedNull = block.adds.find((a) => NULL_RETURN.test(a.text));
    if (!addedNull || removedValues.length === 0) continue;
    if (block.adds.some((a) => VALUE_RETURN.test(a.text))) continue;
    findings.push(
      makeFinding(
        'silent-deletion/null-return',
        'warn',
        file.path,
        addedNull.newLine ?? 0,
        'A returned value was replaced with `null` — callers that expected a result now receive null instead of a failure.',
        { snippet: addedNull.text, side: 'added' },
      ),
    );
  }
  return findings;
}

export const silentDeletionRules: Rule[] = [
  {
    id: 'silent-deletion/guard',
    severity: 'error',
    title: 'Guard silently deleted',
    summary: 'A throw, validation, null/bounds check or assert was removed from the `-` lines and nothing replaced it.',
    run(ctx: RuleContext): Finding[] {
      return collect(ctx).filter((f) => f.rule === 'silent-deletion/guard');
    },
  },
  {
    id: 'silent-deletion/gutted',
    severity: 'error',
    title: 'Guard gutted',
    summary: 'A guard was replaced by `return null`, `pass`, an empty catch, a log line or a TODO.',
    run(ctx: RuleContext): Finding[] {
      return collect(ctx).filter((f) => f.rule === 'silent-deletion/gutted');
    },
  },
  {
    id: 'silent-deletion/error-handler',
    severity: 'warn',
    title: 'Error handler removed',
    summary: 'A try/catch/except/finally was deleted without a replacement handler.',
    run(ctx: RuleContext): Finding[] {
      return collect(ctx).filter((f) => f.rule === 'silent-deletion/error-handler');
    },
  },
  {
    id: 'silent-deletion/null-return',
    severity: 'warn',
    title: 'Value return replaced with null',
    summary: 'A method that returned a value now returns null in the same change block.',
    run(ctx: RuleContext): Finding[] {
      return collect(ctx).filter((f) => f.rule === 'silent-deletion/null-return');
    },
  },
];

let memo: { files: FileDiff[]; findings: Finding[] } | null = null;

function collect(ctx: RuleContext): Finding[] {
  if (memo && memo.files === ctx.files) return memo.findings;
  const findings = ctx.files.flatMap(analyzeFile);
  memo = { files: ctx.files, findings };
  return findings;
}
