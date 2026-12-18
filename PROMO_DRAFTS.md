# Promo drafts — NOT POSTED

> **Status: drafts only.** Nothing here has been published. Every text below is a
> draft for 승주 님 to review, edit and post in his own name (or to tell me to post).
> Posting anywhere public is an outward action in his name, so it waits for his go.
>
> Before posting, check:
> - [ ] `npm view diff-vet` succeeds (npm publish done) — every draft below says `npx @anglecompany/diff-vet`.
> - [ ] Repo is public and the README renders (badges, examples links, rule tables).
> - [ ] `gh repo edit` description/topics applied.
> - [ ] Optional but strongly recommended: a 15–20s terminal GIF at the top of the README.
> - [ ] Replace the placeholder numbers (stars/usage) — do not invent metrics.
> - [ ] Tone check: these are written as a working backend dev who built a tool for his own team, not as a vendor.

---

## 1. Show HN

**Title:** Show HN: diff-vet – a diff reviewer that reads the lines AI deleted

**URL:** https://github.com/angleCompany/diff-vet

**Body:**

I review a lot of AI-generated pull requests. The `+` lines are usually fine — verbose, but fine. The expensive ones are the `-` lines: a permission check that used to `throw`, a null guard in front of a payment, a `catch` that used to rethrow. And nobody catches those, because the line is gone and every linter works on added lines.

diff-vet reads both sides of a git diff and reports when a guard disappears, or when its body was replaced by `return null` / `pass` / a log line / a `// TODO`. It also flags the test version of the same problem: `expect(x).toBe(x)`, tests with zero assertions, tests that were newly `.skip`ped, and concrete assertions downgraded to `toBeDefined()`.

Implementation notes, since HN will ask:
- TypeScript, zero runtime dependencies, Node 18+. `npx @anglecompany/diff-vet` and it's done.
- 33 rules. Java/Spring, TS/JS, Python, Go, plus universal ones (AI chat remnants, secrets, local paths).
- No AST, no compiler, no network. It is a heuristic diff reader over `-`/`+` hunks. It suppresses a finding when the same block adds another guard, so moved guards do not produce noise.
- Output: text, JSON, or GitHub annotations (`--format github-pr`, with a job summary).
- MIT.

Known limitation: it can't see a guard moved into a helper that lives outside the diff, so it points at what disappeared and lets you check in seconds. I'd rather have that than a clean report I don't trust.

Feedback very welcome, especially false positives from real diffs — that is the whole game for this kind of tool.

---

## 2. Reddit — r/programming

**Title:** I built a diff checker that reads the lines AI deleted, because that's where the bugs are

**Body:**

Every "AI slop detector" I found works the same way: regex the added lines for `catch {}`, `as any`, `// Here is the code`. That catches the obvious mess. It does not catch the thing that actually pages you at 3am.

The pattern I kept seeing in AI-generated PRs:

```diff
-        if (!auth.hasRole("ADMIN")) {
-            throw new ForbiddenException();
-        }
         try {
             return repo.findByToken(token);
         } catch (Exception e) {
-            throw new IllegalStateException("cannot open session", e);
+            log.warn("session lookup failed", e);
+            return null;
         }
```

Nothing in the `+` lines is wrong. Every added line is defensible. The `-` lines are a privilege escalation and a swallowed DB error. Reviewers skim the additions and approve.

So I wrote `diff-vet`: it parses the whole hunk and compares removed guards against what replaced them. Guard gone with no replacement → error. Guard replaced by `return null` / `pass` / a log line → error. Same block adds another guard → it stays quiet (you moved it, fine).

It also handles fake tests: tautologies (`expect(x).toBe(x)`, `assertTrue(true)`), added test bodies with zero assertions, newly skipped tests, and assertions weakened from `toBe(3)` to `toBeDefined()`.

```bash
npx @anglecompany/diff-vet --staged
npx @anglecompany/diff-vet --base origin/main --format github-pr
```

TypeScript, no runtime deps, 33 rules across Java/Spring, TS/JS, Python, Go. MIT, PRs welcome.

The honest caveat: it's heuristics, not a type checker. If you move a guard into a helper defined outside the diff, it can't see the helper — it tells you what disappeared so you can verify.

Happy to hear which false positives you hit. Repo: https://github.com/angleCompany/diff-vet

---

## 3. Reddit — r/ExperiencedDevs

**Title:** Our team's review rule for AI PRs: prove what the diff stopped doing

**Body:**

We've had AI-assisted PRs in the review queue for a while now, and the failure mode is not "ugly code". It's silent behaviour change: code that used to fail now succeeds. A `throw` becomes `return null`. A validation block disappears entirely. A test is skipped "temporarily" and the suite stays green.

The rule we landed on: **for every removed line that had a guard, the PR must add something that replaces it, or say in the description why it's gone.** Mechanically that's easy to check, and I got tired of checking it by hand, so I wrote a small CLI that does it: it diffs the `-` lines against the `+` lines and reports removed throws/validations/auth checks with no replacement, plus the test-side equivalents (tautological asserts, zero-assertion tests, new skips, weakened assertions).

Two things that made it usable for a team rather than a toy:
- It stays quiet when the same block adds another guard, so refactors that move a check don't spam the PR.
- `--fail-on warn` is opt-in. We ran it as a non-blocking annotation for two weeks and looked at what it flagged before we made it block anything.

It's on npm as `diff-vet` (MIT). Not trying to sell anything — genuinely curious how other teams are handling review load now that the diff volume went up 5x. Are you reviewing differently, or just reviewing more?

---

## 4. X / Twitter thread

**1/**
AI writes diffs faster than you can read them.

The bug is rarely on the `+` lines.
It's on the `-` lines — the guard that used to throw, the `catch` that used to rethrow.

Nobody lints those. So I built one: diff-vet 🧵

**2/**
Every slop checker I tried does this:

grep added lines for `catch {}`, `as any`, `// Here is the code`

Which is fine. Except the PR that actually hurts looks like this 👇

```
-  if (!auth.hasRole("ADMIN")) throw new ForbiddenException();
   try {
     return repo.findByToken(token);
   } catch (Exception e) {
-    throw new IllegalStateException(e);
+    log.warn("lookup failed", e);
+    return null;
   }
```

Nothing added is wrong. The deletions are.

**3/**
diff-vet reads both sides of the hunk:

- guard removed, nothing replaces it → error
- guard replaced by `return null` / `pass` / log line / TODO → error
- auth check swapped for a non-auth guard → error
- guard moved in the same block → silent (no false alarm)

**4/**
And the test equivalent, which AI is *very* good at:

- `expect(x).toBe(x)`, `assertTrue(true)`
- test body with zero assertions (mocks all the way down)
- newly added `it.skip` / `@Disabled`
- `expect(x).toBe(3)` → `expect(x).toBeDefined()`

**5/**
```
npx @anglecompany/diff-vet --staged
npx @anglecompany/diff-vet --base origin/main --format github-pr
```

TypeScript · 0 runtime deps · Java/Spring, TS/JS, Python, Go · 33 rules
Annotations land on the exact line in the PR. MIT.

⭐ https://github.com/angleCompany/diff-vet

Tell me the false positives; that's the only way this gets good.

---

## 5. GeekNews (긱뉴스)

**제목:** AI가 만든 PR에서 위험한 건 추가된 줄이 아니라 지워진 줄입니다 — diff-vet

**본문:**

AI 코딩 도구를 쓰면서 리뷰 방식이 하나 바뀌었습니다. 추가된 줄(`+`)은 대개 읽을 만합니다. 문제는 삭제된 줄(`-`)입니다.

- 예전에 `throw`하던 권한 검사가 사라짐
- 결제 앞 null 가드가 없어짐
- 예외를 다시 던지던 `catch`가 `log.warn` + `return null`로 바뀜

`+` 줄만 보는 린터는 이걸 못 잡습니다. 줄이 없으니까요. 그래서 diff의 양쪽을 같이 보는 CLI를 만들었습니다.

```
$ npx @anglecompany/diff-vet --staged

src/api/checkout.ts
      5  ✖ error silent-deletion/guard
         Removed validation that throws Error with no replacement — a check that used to stop bad input is gone.
         - if (!cart.items.length) throw new Error('cart is empty');
```

잡는 것:
- 가드 삭제: `throw`·검증·null/범위 검사·권한 검사가 대체 없이 사라진 경우
- 가드 무력화: `return null`, `pass`, 빈 `catch`, 로그 한 줄, `// TODO`로 바뀐 경우
- 가짜 테스트: `expect(x).toBe(x)`, 어서션 없는 테스트, 새로 추가된 `it.skip`/`@Disabled`, `toBe(3)` → `toBeDefined()`
- 언어별: Java/Spring(`catch (Exception e) {}`, `@Transactional` 안에서 로그만 남기는 catch), TS/JS(`as any`, `@ts-ignore`, `.catch(() => {})`), Python(`except: pass`), Go(`_ = err`)
- 공통: AI 대화 잔재("Here is the updated code"), 커밋된 키·토큰(값은 출력에서 가림), 로컬 경로

특징:
- TypeScript, 런타임 의존성 0개, Node 18+
- 같은 블록에서 다른 가드가 추가되면 조용합니다(가드를 옮긴 리팩터링에 소음 없음)
- `--format github-pr`로 PR의 정확한 줄에 애노테이션
- `--fail-on`으로 차단 기준 조절, `--ignore`로 규칙 제외

한계는 분명합니다. AST도 타입 체커도 아닌 휴리스틱이고, diff 밖 헬퍼로 옮겨진 가드는 볼 수 없습니다. 대신 무엇이 사라졌는지 그대로 보여 줍니다.

저장소: https://github.com/angleCompany/diff-vet (MIT)

실제 diff에서 나온 오탐 제보를 특히 환영합니다.

---

## Posting order (suggested)

1. **GeekNews** — Korean audience, most forgiving of a v0.1, good place to catch early false positives.
2. **X thread** — same day, pin it.
3. **Show HN** — a weekday morning US time (Tue–Thu), after the npm publish is live and the README has a GIF.
4. **r/programming**, then **r/ExperiencedDevs** a day or two later with a different framing (tool vs. practice).

## Reply kit (short, honest)

- *"This is just regexes"* → Correct, it is heuristics over diff hunks, no AST. The part that is not regex is comparing removed guards with what replaced them and staying quiet when a guard moved. False positives are the metric I care about.
- *"My team uses X"* → Good, keep it. diff-vet's angle is the `-` lines; it can run next to anything.
- *"Does it work on <language>?"* → Rules for Java/Kotlin, TS/JS, Python, Go today; the engine is language-agnostic (diff parsing + guard model), adding a language is one file.
- *"npm install failed"* → check Node ≥18; `npx -y @anglecompany/diff-vet@latest`.
- *"Can it block merges?"* → `--fail-on warn` in the Action; start non-blocking.
