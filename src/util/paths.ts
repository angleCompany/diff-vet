/**
 * Small path helpers shared by the diff parser and the rules.
 */

const TEST_DIR = /(^|\/)(__tests__|__test__|tests?|specs?)\//i;
const TEST_FILE = /\.(test|spec|e2e|cy)\.[cm]?[jt]sx?$/i;
const JAVA_TEST = /(?:Test|Tests|IT|ITCase)\.java$/;
const GO_TEST = /_test\.go$/;
const PY_TEST = /(?:^|\/)test_[^/]*\.py$|_test\.py$/;
const RB_TEST = /_spec\.rb$/;
const CS_TEST = /(?:Tests?|Spec)\.cs$/;
const PHP_TEST = /Test\.php$/i;
const KT_TEST = /Test\.kt$/;

export function looksLikeTestPath(path: string): boolean {
  const p = path.replace(/\\/g, '/');
  if (TEST_DIR.test(p)) return true;
  if (TEST_FILE.test(p)) return true;
  if (JAVA_TEST.test(p)) return true;
  if (GO_TEST.test(p)) return true;
  if (PY_TEST.test(p)) return true;
  if (RB_TEST.test(p)) return true;
  if (CS_TEST.test(p)) return true;
  if (PHP_TEST.test(p)) return true;
  if (KT_TEST.test(p)) return true;
  return false;
}

export function extname(path: string): string {
  const base = path.replace(/\\/g, '/').split('/').pop() ?? path;
  const dot = base.lastIndexOf('.');
  return dot <= 0 ? '' : base.slice(dot).toLowerCase();
}

export const TS_EXTS = new Set(['.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs', '.mts', '.cts']);
export const JAVA_EXTS = new Set(['.java', '.kt', '.kts', '.scala']);
export const PY_EXTS = new Set(['.py', '.pyi']);
export const GO_EXTS = new Set(['.go']);

export function isScriptLike(path: string): boolean {
  return TS_EXTS.has(extname(path));
}

export function displayPath(path: string, max = 64): string {
  const p = path.replace(/\\/g, '/');
  if (p.length <= max) return p;
  const parts = p.split('/');
  let out = parts[parts.length - 1];
  for (let i = parts.length - 2; i >= 0; i--) {
    const next = parts[i] + '/' + out;
    if (next.length > max) break;
    out = next;
  }
  return '…/' + out;
}
