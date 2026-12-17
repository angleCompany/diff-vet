import type { FileDiff, Finding } from '../types';
import type { Rule, RuleContext } from './types';
import { extname } from '../util/paths';
import { addedLines, isBlankOrComment, makeFinding, snippetOf } from './util';

/** Universal smells: AI chat remnants, leaked secrets, local paths, placeholder code. */

const CODE_EXTS = new Set([
  '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.java', '.kt', '.py', '.go', '.rb', '.cs', '.php', '.rs', '.swift', '.scala', '.sql', '.sh', '.yml', '.yaml', '.json',
]);

const AI_REMNANTS: { re: RegExp; label: string }[] = [
  { re: /(?:\/\/|#|\/\*|\*)\s*(?:sure|certainly|of course)[,!.]?\s*(?:here|below)/i, label: 'chat preamble ("Sure, here is…")' },
  { re: /(?:\/\/|#|\/\*|\*)\s*here(?:'s| is| are)\b/i, label: '"Here is …" narration' },
  { re: /(?:\/\/|#|\/\*|\*)\s*(?:the\s+)?(?:rest|remaining)\s+of\s+(?:the\s+|your\s+)?(?:code|file|method|function|implementation|class)/i, label: '"rest of the code" placeholder' },
  { re: /(?:\/\/|#|\/\*|\*)\s*(?:\.\.\.\s*)?(?:existing|original|unchanged|other)\s+(?:code|methods?|implementation|logic)\b/i, label: '"existing code" placeholder' },
  { re: /(?:\/\/|#|\/\*|\*)\s*\.{3}\s*(?:rest|remaining|etc)\b/i, label: 'ellipsis placeholder' },
  { re: /(?:\/\/|#|\/\*|\*)\s*\.{3}\s*$/i, label: 'line ending in "…" (omitted code)' },
  { re: /(?:\/\/|#|\/\*|\*)\s*(?:your|insert|add|put)\s+(?:your\s+)?(?:code|logic|implementation|business logic)\s+here/i, label: '"your code here" placeholder' },
  { re: /(?:\/\/|#|\/\*|\*)\s*(?:implementation|logic)\s+(?:goes\s+)?here/i, label: '"implementation goes here" placeholder' },
  { re: /<\/?your[-_ ]?(?:code|name|api|key|project|company)/i, label: 'unfilled `<your-…>` template marker' },
  { re: /(?:\/\/|#|\/\*|\*)\s*todo\s*:?\s*(?:implement|add implementation|fill in|write the)/i, label: 'TODO to implement later' },
  { re: /(?:\/\/|#|\/\*|\*)\s*(?:not|un)implemented\b/i, label: '"not implemented" comment left in place' },
  { re: /^\s*```/, label: 'markdown code fence inside a source file' },
  { re: /(?:\/\/|#)\s*step\s*\d+\s*:/i, label: '"Step 1:" scaffold comment' },
];

interface SecretPattern {
  re: RegExp;
  label: string;
  placeholder?: RegExp;
  /** Capture group index that holds the secret value itself. */
  valueGroup?: number;
}

const SECRETS: SecretPattern[] = [
  { re: /\bAKIA[0-9A-Z]{16}\b/, label: 'AWS access key id' },
  { re: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/, label: 'OpenAI-style API key', placeholder: /sk-(?:xxx|your|test|example|\.\.\.)/i },
  { re: /\bgh[pousr]_[A-Za-z0-9]{20,}\b/, label: 'GitHub token' },
  { re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/, label: 'Slack token' },
  { re: /\bAIza[0-9A-Za-z_-]{35}\b/, label: 'Google API key' },
  { re: /-----BEGIN (?:[A-Z ]+ )?PRIVATE KEY-----/, label: 'private key block' },
  { re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/, label: 'JWT' },
  { re: /\b(?:postgres|postgresql|mysql|mongodb(?:\+srv)?|redis|amqp):\/\/[^/\s:@]+:[^/\s@]+@/i, label: 'database URL with credentials' },
  {
    re: /\b(?:password|passwd|pwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|private[_-]?key|client[_-]?secret)\b\s*[:=]\s*(["'])([^"'\s]{6,})(["'])/i,
    label: 'hardcoded credential',
    placeholder: /(?:your|xxx|todo|change[-_ ]?me|example|sample|placeholder|dummy|test|\$\{|\$\(|<|secret[-_]?here|password123|123456)/i,
    valueGroup: 2,
  },
];

const LOCAL_PATHS: { re: RegExp; label: string }[] = [
  { re: /(?:\/Users\/[A-Za-z0-9._-]+\/|\/home\/[A-Za-z0-9._-]+\/)/, label: 'home directory path' },
  { re: /[A-Za-z]:\\\\?Users\\\\?[A-Za-z0-9._-]+/, label: 'Windows user path' },
  { re: /file:\/\/\/(?:Users|home)\//, label: 'local file:// URL' },
];

function aiRemnantOf(text: string): string | null {
  for (const r of AI_REMNANTS) if (r.re.test(text)) return r.label;
  return null;
}

interface SecretHit {
  label: string;
  match: string;
  replacement: string;
}

function secretOf(text: string): SecretHit | null {
  for (const s of SECRETS) {
    if (s.placeholder && s.placeholder.test(text)) continue;
    const m = s.re.exec(text);
    if (!m) continue;
    let replacement = '[redacted]';
    if (s.valueGroup && m[s.valueGroup]) {
      replacement = m[0].replace(m[s.valueGroup], '[redacted]');
    }
    return { label: s.label, match: m[0], replacement };
  }
  return null;
}

function localPathOf(text: string): string | null {
  for (const p of LOCAL_PATHS) if (p.re.test(text)) return p.label;
  return null;
}

function redact(text: string, hit: SecretHit): string {
  const masked = text.trim().replace(hit.match, hit.replacement);
  return masked.slice(0, 120);
}

function analyzeFile(file: FileDiff): Finding[] {
  if (file.isBinary || file.isDeleted) return [];
  const ext = extname(file.path);
  if (!CODE_EXTS.has(ext) && !file.isTest) {
    // Still scan unknown text files for secrets, but not for AI comments.
  }
  const out: Finding[] = [];
  for (const a of addedLines(file)) {
    if (isBlankOrComment(a.text)) {
      // AI remnants are often pure comments.
      const remnant = aiRemnantOf(a.text);
      if (remnant && CODE_EXTS.has(ext)) {
        out.push(makeFinding('ai-remnant', 'warn', file.path, a.line, `AI chat remnant in the diff: ${remnant}.`, { snippet: snippetOf(a.text), side: 'added' }));
      }
      continue;
    }

    const remnant = aiRemnantOf(a.text);
    if (remnant && CODE_EXTS.has(ext)) {
      out.push(makeFinding('ai-remnant', 'warn', file.path, a.line, `AI chat remnant in the diff: ${remnant}.`, { snippet: snippetOf(a.text), side: 'added' }));
    }

    const secret = secretOf(a.text);
    if (secret) {
      out.push(
        makeFinding('secret', 'error', file.path, a.line, `Looks like a committed ${secret.label} — rotate it and load it from the environment.`, {
          snippet: redact(a.text, secret),
          side: 'added',
        }),
      );
    }

    const localPath = localPathOf(a.text);
    if (localPath) {
      out.push(makeFinding('local-path', 'warn', file.path, a.line, `Hardcoded local ${localPath} — this breaks on every other machine and CI.`, { snippet: snippetOf(a.text), side: 'added' }));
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

export const universalRules: Rule[] = [
  {
    id: 'ai-remnant',
    severity: 'warn',
    title: 'AI chat remnant',
    summary: '"Here is the updated code", "… rest of the file", "your code here", code fences pasted into source.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'ai-remnant'),
  },
  {
    id: 'secret',
    severity: 'error',
    title: 'Committed secret',
    summary: 'API keys, tokens, private keys, credential-bearing URLs and hardcoded passwords.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'secret'),
  },
  {
    id: 'local-path',
    severity: 'warn',
    title: 'Local machine path',
    summary: '`/Users/...`, `C:\\Users\\...`, `file:///home/...` hardcoded into code or config.',
    run: (ctx) => collect(ctx).filter((f) => f.rule === 'local-path'),
  },
];
