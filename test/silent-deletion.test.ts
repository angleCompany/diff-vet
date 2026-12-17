import test from 'node:test';
import assert from 'node:assert/strict';
import { findingFor, rules, simpleDiff, vet } from './helpers';

test('a removed throw with no replacement is an error', () => {
  const diff = simpleDiff(
    'src/service.ts',
    ['export function charge(amount: number) {', "  if (amount <= 0) throw new Error('amount must be positive');", '  return gateway.charge(amount);', '}'],
    ['export function charge(amount: number) {', '  return gateway.charge(amount);', '}'],
  );
  const finding = findingFor(diff, 'silent-deletion/guard');
  assert.ok(finding, 'expected a silent-deletion/guard finding');
  assert.equal(finding.severity, 'error');
  assert.match(finding.message, /throws Error/);
  assert.equal(finding.side, 'removed');
  assert.match(finding.snippet ?? '', /amount must be positive/);
});

test('a guard moved elsewhere in the same file is not reported', () => {
  const diff = [
    'diff --git a/src/service.ts b/src/service.ts',
    '--- a/src/service.ts',
    '+++ b/src/service.ts',
    '@@ -1,4 +1,3 @@',
    ' function charge(amount) {',
    "-  if (amount <= 0) throw new Error('bad amount');",
    '   return gateway.charge(amount);',
    ' }',
    '@@ -10,3 +9,4 @@',
    ' function refund(amount) {',
    "+  if (amount <= 0) throw new Error('bad amount');",
    '   return gateway.refund(amount);',
    ' }',
    '',
  ].join('\n');
  assert.deepEqual(rules(diff), []);
});

test('a guard replaced by `return null` is reported as gutted', () => {
  const diff = simpleDiff(
    'src/cart.ts',
    ['export function total(cart: Cart) {', "  if (cart.total < 0) throw new Error('negative total');", '  return cart.total;', '}'],
    ['export function total(cart: Cart) {', '  return null;', '}'],
  );
  const finding = findingFor(diff, 'silent-deletion/gutted');
  assert.ok(finding, 'expected a gutted finding');
  assert.equal(finding.severity, 'error');
  assert.match(finding.message, /return null/);
});

test('a permission check replaced by a non-auth guard is gutted', () => {
  const diff = simpleDiff(
    'src/main/java/com/acme/DocService.java',
    ['  public Doc read(String id, User user) {', '    if (!user.hasRole("ADMIN")) {', '      throw new ForbiddenException();', '    }', '    return repo.find(id);', '  }'],
    ['  public Doc read(String id, User user) {', '    if (id == null) {', '      return null;', '    }', '    return repo.find(id);', '  }'],
  );
  const finding = findingFor(diff, 'silent-deletion/gutted');
  assert.ok(finding);
  assert.match(finding.message, /does not check permissions/);
});

test('a permission check rewritten with the same intent is not reported', () => {
  const diff = simpleDiff(
    'src/main/java/com/acme/DocService.java',
    ['  public Doc read(String id, User user) {', '    if (!user.hasRole("ADMIN")) {', '      throw new ForbiddenException();', '    }', '    return repo.find(id);', '  }'],
    ['  public Doc read(String id, User user) {', '    if (!user.hasRole("SUPERUSER")) {', '      throw new ForbiddenException();', '    }', '    return repo.find(id);', '  }'],
  );
  assert.deepEqual(rules(diff), []);
});

test('a deleted try/catch is reported as a removed error handler', () => {
  const diff = simpleDiff(
    'src/main/java/com/acme/SessionService.java',
    ['  public Session open(String token) {', '    try {', '      return repo.findByToken(token);', '    } catch (Exception e) {', '      throw new IllegalStateException("cannot open", e);', '    }', '  }'],
    ['  public Session open(String token) {', '    return repo.findByToken(token);', '  }'],
  );
  const found = rules(diff);
  assert.ok(found.includes('silent-deletion/error-handler'), `expected error-handler, got ${found.join(', ')}`);
  assert.ok(!found.includes('silent-deletion/guard'), 'the throw inside the deleted handler should not be reported twice');
});

test('a value return replaced with null is reported', () => {
  const diff = simpleDiff('src/order.ts', ['export function total(cart: Cart) {', '  return computeTotal(cart);', '}'], ['export function total(cart: Cart) {', '  return null;', '}']);
  const finding = findingFor(diff, 'silent-deletion/null-return');
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
});

test('a deleted source file is not analysed line by line', () => {
  const diff = simpleDiff(
    'src/auth/SessionService.java',
    ['  public Session open(String token) {', '    if (!auth.hasRole("ADMIN")) {', '      throw new ForbiddenException();', '    }', '    return repo.find(token);', '  }'],
    [],
    { isDeleted: true },
  );
  assert.deepEqual(rules(diff), []);
});

test('an assertion removed in production code is a warning', () => {
  const diff = simpleDiff('jobs/report.py', ['def total(rows):', '    assert len(rows) > 0', '    return sum(rows)'], ['def total(rows):', '    return sum(rows)']);
  const finding = findingFor(diff, 'silent-deletion/guard');
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
});

test('assertions removed from a test file are left to the fake-test rules', () => {
  const diff = simpleDiff(
    'tests/order.test.ts',
    ["it('totals the cart', () => {", '  expect(order.total).toBe(19900);', '});'],
    ["it('totals the cart', () => {", '  expect(order).toBeDefined();', '});'],
  );
  const found = rules(diff);
  assert.ok(!found.includes('silent-deletion/guard'), found.join(', '));
  assert.ok(found.includes('fake-test/weakened'));
});

test('a query filter dropped without replacement is reported', () => {
  const diff = simpleDiff(
    'src/repo.ts',
    ['export async function list(tenantId: string) {', '  if (!tenantId) {', "    throw new Error('tenant required');", '  }', '  return db.query({ where: { tenantId } });', '}'],
    ['export async function list(tenantId: string) {', '  return db.query({});', '}'],
  );
  const result = vet(diff);
  assert.ok(result.findings.some((f) => f.rule === 'silent-deletion/guard'));
  assert.equal(result.summary.errors >= 1, true);
});
