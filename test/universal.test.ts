import test from 'node:test';
import assert from 'node:assert/strict';
import { findingFor, rules, simpleDiff, vet } from './helpers';

test('AI chat remnants are reported', () => {
  const cases = [
    '  // Here is the updated function',
    '  // ... rest of the code stays the same',
    '  // existing code unchanged',
    '  # your code here',
    '  // TODO: implement',
  ];
  for (const line of cases) {
    const diff = simpleDiff('src/service.ts', ['export const a = 1;'], ['export const a = 1;', line]);
    const finding = findingFor(diff, 'ai-remnant');
    assert.ok(finding, `expected ai-remnant for: ${line}`);
    assert.equal(finding.severity, 'warn');
  }
});

test('ordinary comments are not AI remnants', () => {
  const diff = simpleDiff('src/service.ts', ['export const a = 1;'], ['// Retries use exponential backoff (see ADR-12).', 'export const a = 1;']);
  assert.deepEqual(rules(diff), []);
});

test('committed API keys are errors and the value is redacted', () => {
  const secret = 'sk-proj-9f3aB7cD2eF1gH4iJ6kL8mN0oP2qR4sT6uV8wX';
  const diff = simpleDiff('config/prod.yml', ['service: checkout'], ['service: checkout', `openai_key: "${secret}"`]);
  const result = vet(diff);
  const finding = result.findings.find((f) => f.rule === 'secret');
  assert.ok(finding);
  assert.equal(finding.severity, 'error');
  assert.equal(finding.snippet?.includes(secret), false, 'the secret must not be echoed back');
  assert.match(finding.snippet ?? '', /\[redacted\]/);
});

test('credential-looking assignments keep the key name but hide the value', () => {
  const diff = simpleDiff('src/db.ts', ['export const pool = createPool();'], ['export const pool = createPool({ password: "hunter2secret" });']);
  const finding = findingFor(diff, 'secret');
  assert.ok(finding);
  assert.match(finding.snippet ?? '', /password/);
  assert.equal(finding.snippet?.includes('hunter2secret'), false);
});

test('placeholder credentials are ignored', () => {
  const diff = simpleDiff('config/dev.yml', ['service: checkout'], ['service: checkout', 'password: "your-password-here"', 'api_key: "${API_KEY}"']);
  assert.deepEqual(rules(diff), []);
});

test('private keys and database URLs are detected', () => {
  const pem = simpleDiff('deploy/key.pem', [], ['-----BEGIN RSA PRIVATE KEY-----', 'MIIEowIBAAKCAQEA', '-----END RSA PRIVATE KEY-----'], { isNew: true });
  assert.ok(findingFor(pem, 'secret'));

  const url = simpleDiff('src/config.ts', ['export const cfg = {};'], ['export const cfg = { db: "postgres://app:s3cretpw@db.internal:5432/app" };']);
  assert.ok(findingFor(url, 'secret'));
});

test('hardcoded local paths are reported', () => {
  const diff = simpleDiff('internal/store/store.go', ['\treturn parse(data)'], ['\tlocalPath := "/Users/seungju/dev/store.json"', '\treturn parse(data)']);
  const finding = findingFor(diff, 'local-path');
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
});

test('rule ids can be ignored', () => {
  const diff = simpleDiff('config/prod.yml', ['service: checkout'], ['service: checkout', 'openai_key: "sk-proj-9f3aB7cD2eF1gH4iJ6kL8mN0oP2qR4sT6uV8wX"']);
  assert.deepEqual(rules(diff, { ignore: ['secret'] }), []);
});
