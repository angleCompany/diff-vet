import test from 'node:test';
import assert from 'node:assert/strict';
import { findingFor, rules, simpleDiff, vet } from './helpers';

test('tautological assertions are errors', () => {
  const cases = [
    'expect(order).toBe(order);',
    'expect(true).toBe(true);',
    'expect(total).toEqual(total);',
    'assertTrue(true);',
    'assertEquals(1, 1);',
    'assert x == x',
    'self.assertEqual(value, value)',
  ];
  for (const line of cases) {
    const diff = simpleDiff('tests/sample.test.ts', [], ["it('does something', () => {", '  ' + line, '});'], { isNew: true });
    const finding = findingFor(diff, 'fake-test/tautological');
    assert.ok(finding, `expected tautological finding for: ${line}`);
    assert.equal(finding.severity, 'error');
  }
});

test('a real assertion is not tautological', () => {
  const diff = simpleDiff('tests/sample.test.ts', [], ["it('totals', () => {", '  expect(order.total).toBe(19900);', '});'], { isNew: true });
  assert.deepEqual(rules(diff), []);
});

test('a test body without assertions is reported', () => {
  const diff = simpleDiff(
    'tests/checkout.test.ts',
    [],
    ["it('validates the cart', async () => {", "  jest.mock('../src/api');", '  await checkout(cart);', '});'],
    { isNew: true },
  );
  const finding = findingFor(diff, 'fake-test/no-assertion');
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
  assert.match(finding.message, /no assertion/);
});

test('newly skipped tests are reported', () => {
  for (const line of ['  it.skip("handles empty carts", () => {});', '  xit("later", () => {});', '  @Disabled("flaky")', '  @Ignore']) {
    const diff = simpleDiff('tests/sample.test.ts', ['it("x", () => {});'], [line]);
    const found = rules(diff);
    assert.ok(found.includes('fake-test/skipped'), `expected skipped finding for: ${line} (got ${found.join(', ')})`);
  }
});

test('a concrete assertion replaced by an existence check is weakened', () => {
  const diff = simpleDiff(
    'tests/order.test.ts',
    ["it('totals the cart', () => {", '  expect(order.total).toBe(19900);', '});'],
    ["it('totals the cart', () => {", '  expect(order.total).toBeDefined();', '});'],
  );
  const finding = findingFor(diff, 'fake-test/weakened');
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
});

test('a deleted test case is reported', () => {
  const diff = simpleDiff(
    'tests/order.test.ts',
    ["it('keeps the total', () => {", '  expect(order.total).toBe(19900);', '});', "it('rejects empty carts', () => {", "  expect(() => checkout([])).toThrow('cart is empty');", '});'],
    ["it('keeps the total', () => {", '  expect(order.total).toBe(19900);', '});'],
  );
  const findings = vet(diff).findings.filter((f) => f.rule === 'fake-test/deleted');
  assert.equal(findings.length, 1);
  assert.match(findings[0].message, /rejects empty carts/);
});

test('a deleted test file is reported', () => {
  const diff = simpleDiff('tests/legacy.test.ts', ["it('works', () => {", '  expect(1).toBe(1);', '});'], [], { isDeleted: true });
  const findings = vet(diff).findings.filter((f) => f.rule === 'fake-test/deleted');
  assert.ok(findings.length >= 1);
  assert.equal(findings[0].severity, 'warn');
});

test('a test with assertions and no mocks stays clean', () => {
  const diff = simpleDiff(
    'tests/refund.test.ts',
    [],
    ["describe('refund', () => {", "  it('refunds a positive amount', async () => {", '    const result = await refund(order, 1000);', '    expect(result.status).toBe("refunded");', '  });', '});'],
    { isNew: true },
  );
  assert.deepEqual(rules(diff), []);
});
