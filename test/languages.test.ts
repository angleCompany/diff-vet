import test from 'node:test';
import assert from 'node:assert/strict';
import { findingFor, rules, simpleDiff } from './helpers';

test('java: empty catch block', () => {
  const diff = simpleDiff('src/main/java/com/acme/A.java', ['  void run() {', '    try {', '      work();', '    } catch (Exception e) {', '      throw new IllegalStateException(e);', '    }', '  }'], ['  void run() {', '    try {', '      work();', '    } catch (Exception e) {}', '  }']);
  const finding = findingFor(diff, 'java/empty-catch');
  assert.ok(finding);
  assert.equal(finding.severity, 'error');
});

test('java: empty catch block on several lines', () => {
  const diff = simpleDiff('src/main/java/com/acme/B.java', ['    try { work(); } catch (Exception e) { log(e); }'], ['    try {', '      work();', '    } catch (Exception e) {', '    }']);
  assert.ok(findingFor(diff, 'java/empty-catch'));
});

test('java: catch that only logs inside @Transactional', () => {
  const diff = simpleDiff(
    'src/main/java/com/acme/Pay.java',
    ['  public void pay(Order o) {', '    gateway.charge(o);', '  }'],
    ['  @Transactional', '  public void pay(Order o) {', '    try {', '      gateway.charge(o);', '    } catch (Exception e) {', '      log.error("charge failed", e);', '    }', '  }'],
  );
  const finding = findingFor(diff, 'java/swallowed-exception');
  assert.ok(finding);
  assert.equal(finding.severity, 'warn');
  assert.match(finding.message, /@Transactional/);
});

test('java: catch that logs and rethrows is clean', () => {
  const diff = simpleDiff(
    'src/main/java/com/acme/Pay2.java',
    ['    gateway.charge(o);'],
    ['    try {', '      gateway.charge(o);', '    } catch (Exception e) {', '      log.error("charge failed", e);', '      throw new IllegalStateException("charge failed", e);', '    }'],
  );
  assert.deepEqual(rules(diff), []);
});

test('java: printStackTrace and System.out', () => {
  const diff = simpleDiff('src/main/java/com/acme/C.java', ['  void run() {', '    work();', '  }'], ['  void run() {', '    try { work(); } catch (Exception e) { e.printStackTrace(); }', '    System.out.println("done");', '  }']);
  const found = rules(diff);
  assert.ok(found.includes('java/print-stack-trace'));
  assert.ok(found.includes('java/system-out'));
});

test('java: suppressed warnings', () => {
  const diff = simpleDiff('src/main/java/com/acme/D.java', ['  List<String> all() {', '    return repo.all();', '  }'], ['  @SuppressWarnings("unchecked")', '  List<String> all() {', '    return repo.all();', '  }']);
  assert.ok(findingFor(diff, 'java/suppress-warnings'));
});

test('typescript: any, ts-ignore and swallowed rejection', () => {
  const diff = simpleDiff(
    'src/api/checkout.ts',
    ['export async function checkout(cart: Cart) {', '  const order = await api.post("/orders", cart);', '  return order;', '}'],
    ['export async function checkout(cart: Cart) {', '  // @ts-ignore', '  const payload = cart as any;', '  const order = await api.post("/orders", payload).catch(() => {});', '  console.log("order", order);', '  return order;', '}'],
  );
  const found = rules(diff);
  assert.ok(found.includes('ts/ts-ignore'));
  assert.ok(found.includes('ts/as-any'));
  assert.ok(found.includes('ts/empty-catch'));
  assert.ok(found.includes('ts/console-log'));
});

test('typescript: a handled rejection is clean', () => {
  const diff = simpleDiff(
    'src/api/refund.ts',
    ['  return api.post("/refunds", body);'],
    ['  return api.post("/refunds", body).catch((err) => {', '    throw new Error(`refund failed: ${err.message}`);', '  });'],
  );
  assert.deepEqual(rules(diff), []);
});

test('python: bare except and pass', () => {
  const bare = simpleDiff('jobs/sync.py', ['def run(rows):', '    push(rows)'], ['def run(rows):', '    try:', '        push(rows)', '    except:', '        pass']);
  assert.ok(findingFor(bare, 'python/bare-except'));

  const passOnly = simpleDiff('jobs/sync2.py', ['def run(rows):', '    push(rows)'], ['def run(rows):', '    try:', '        push(rows)', '    except ValueError as e:', '        pass']);
  const finding = findingFor(passOnly, 'python/pass-except');
  assert.ok(finding);
  assert.equal(finding.severity, 'error');
});

test('python: a logged and re-raised exception is clean', () => {
  const diff = simpleDiff(
    'jobs/sync3.py',
    ['def run(rows):', '    push(rows)'],
    ['def run(rows):', '    try:', '        push(rows)', '    except ValueError as e:', '        logging.warning("bad row: %s", e)', '        raise'],
  );
  assert.deepEqual(rules(diff), []);
});

test('python: type: ignore', () => {
  const diff = simpleDiff('jobs/sync4.py', ['value = load()'], ['value = load()  # type: ignore']);
  assert.ok(findingFor(diff, 'python/type-ignore'));
});

test('go: discarded error and empty err block', () => {
  const discarded = simpleDiff('internal/store/store.go', ['\tdata, err := os.ReadFile(path)', '\tif err != nil {', '\t\treturn nil, err', '\t}'], ['\tdata, err := os.ReadFile(path)', '\t_ = err', '\treturn data, nil']);
  const finding = findingFor(discarded, 'go/error-ignored');
  assert.ok(finding);
  assert.equal(finding.severity, 'error');

  const empty = simpleDiff('internal/store/load.go', ['\tif err != nil {', '\t\treturn nil, err', '\t}'], ['\tif err != nil {', '\t}', '\treturn data, nil']);
  assert.ok(findingFor(empty, 'go/empty-err-block'));

  const singleLine = simpleDiff('internal/store/load2.go', ['\tif err != nil {', '\t\treturn nil, err', '\t}'], ['\tif err != nil {}']);
  assert.ok(findingFor(singleLine, 'go/empty-err-block'));
});

test('go: error returned normally is clean', () => {
  const diff = simpleDiff('internal/store/load3.go', ['\tdata, err := os.ReadFile(path)', '\treturn data, err'], ['\tdata, err := os.ReadFile(path)', '\tif err != nil {', '\t\treturn nil, fmt.Errorf("read store: %w", err)', '\t}', '\treturn data, nil']);
  assert.deepEqual(rules(diff), []);
});
