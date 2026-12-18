# diff-vet

**AI가 만든 diff를, 리뷰어보다 먼저 검사하세요.**

[![license: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![node: >=18](https://img.shields.io/badge/node-%3E%3D18-brightgreen.svg)](https://nodejs.org)
[![runtime dependencies: 0](https://img.shields.io/badge/runtime%20dependencies-0-brightgreen.svg)](#설계-원칙)
[![rules: 33](https://img.shields.io/badge/rules-33-informational.svg)](#규칙)

AI는 사람이 읽을 수 있는 속도보다 빠르게 코드를 씁니다. 비싼 사고는 AI가 **추가한** 줄에서 잘 나지 않습니다. **지운** 줄에서 납니다. 예전에 `throw`하던 권한 검사, 결제 앞의 null 가드, 예외를 다시 던지던 `catch`. `catch {}`를 추가하면 모든 린터가 소리칩니다. `throw`를 삭제하면 아무도 소리치지 않습니다. 줄 자체가 사라졌으니까요.

`diff-vet`은 그런 환경을 위한 diff 리뷰어입니다. git diff의 **양쪽**을 읽습니다. `-` 줄과 `+` 줄을 함께 보고 한 가지를 답합니다. *이 변경은 무엇을 하지 않게 되었는가?*

```
$ npx @anglecompany/diff-vet --staged
```

```
diff-vet v0.1.0  ·  2 files  +9 -4

src/api/checkout.ts
      5  ✖ error silent-deletion/guard
         Removed validation that throws Error with no replacement — a check that used to stop bad input is gone.
         - if (!cart.items.length) throw new Error('cart is empty');
      5  ⚠ warn  ts/as-any
         Type escape hatch (`any`) — the compiler stops checking this value.
         + const payload = cart as any;

tests/checkout.test.ts
      6  ⚠ warn  fake-test/weakened
         A concrete assertion was replaced by an existence/truthiness check — the test still passes when the value is wrong.
         + expect(order).toBeDefined();
     11  ✖ error fake-test/tautological
         Tautological assertion (expect(order).toBe(same expression)) — this test can never fail.
         + expect(order).toBe(order);

────────────────────────────────────────────────────────────────
Vet score   58/100  ████████████░░░░░░░░  ✖ 2 errors   ⚠ 2 warnings   ℹ 0 notes
Verdict    Risky
         FAIL — 2 blocking finding(s) at --fail-on error
```

위 출력은 [`examples/pr-review.diff`](examples/pr-review.diff)의 실제 결과입니다. [`examples/sloppy-pr.diff`](examples/sloppy-pr.diff)는 최악의 경우(16건, 점수 0), [`examples/clean-pr.diff`](examples/clean-pr.diff)는 100점에 exit 0입니다.

```bash
npx @anglecompany/diff-vet --stdin < examples/pr-review.diff
```

## 추가된 줄만 보는 린터가 놓치는 것

| | 흔한 slop 정규식 검사기 | diff-vet |
|---|---|---|
| 추가된(`+`) 줄 검사 | ✅ | ✅ |
| 삭제된(`-`) 줄 검사 | ❌ | ✅ |
| 사라진 `throw`·검증·권한 검사 탐지 | ❌ — 줄이 없으니 볼 수 없음 | ✅ 남은 것과 무엇이 바뀌었는지 비교 |
| "가드를 옮긴 것"과 "가드를 지운 것" 구분 | ❌ | ✅ 다시 추가된 가드는 보고하지 않음 |
| 아무것도 검증하지 않는 테스트 탐지 | ⚠️ 패턴 수준 | ✅ 추가된 테스트 본문 전체를 스캔 |
| `expect(x).toBe(3)` → `expect(x).toBeDefined()` 하향 탐지 | ❌ | ✅ |
| 코드·테스트·설정 파일 구분 | ❌ | ✅ Java/Kotlin, TS/JS, Python, Go + 공통 규칙 |

## 설치

```bash
# 설치 없이 한 번만
npx @anglecompany/diff-vet

# 또는 전역 설치
npm install -g @anglecompany/diff-vet
```

Node 18+ 필요. 런타임 의존성 0개, 네트워크 호출 없음, 텔레메트리 없음.

> **npm에 올라갔습니다:** [`@anglecompany/diff-vet`](https://www.npmjs.com/package/@anglecompany/diff-vet). 기존 `diffvet` 패키지와 이름이 비슷해 npm이 비스코프 이름을 막아 스코프를 붙였습니다. 소스에서 바로 실행하려면:
>
> ```bash
> git clone https://github.com/angleCompany/diff-vet.git && cd diff-vet
> npm ci && npm run build
> node dist/cli.js --staged        # 또는 npm link 후 diff-vet
> ```

## 사용법

```bash
diff-vet                     # HEAD 기준 커밋 안 된 변경 (staged + unstaged)
diff-vet --staged            # staged 변경만 — pre-commit 용도
diff-vet --base origin/main  # 이 브랜치 vs 기준 ref — PR 용도
git show HEAD~1 | diff-vet --stdin
```

| 플래그 | 의미 |
|---|---|
| `--staged` | `git diff --cached` 검사 |
| `--base <ref>` | `<ref>...HEAD` 검사 (merge-base diff, PR과 동일) |
| `--stdin` | 표준입력에서 unified diff 읽기 |
| `--format text\|json\|github-pr` | 터미널 출력, 머신 출력, GitHub 애노테이션 (기본 `text`) |
| `--fail-on error\|warn\|none` | 어느 심각도에서 실패 처리할지 (기본 `error`) |
| `--ignore <ids>` | 쉼표로 구분한 규칙 id 제외, 예: `ts/console-log,go/nolint` |
| `--max-findings <n>` | text 출력에서 표시할 최대 건수 |
| `--init-action` | `.github/workflows/diff-vet.yml` 생성 |
| `--list-rules` | 전체 규칙과 심각도 출력 |
| `--no-color` | ANSI 색상 끄기 (`NO_COLOR` 환경변수도 지원) |

종료 코드: `0` 차단 항목 없음, `1` 차단 항목 있음, `2` 사용법 오류 / git 저장소 아님 / git 실패.

## 규칙

총 33개, 네 묶음. 전체 목록은 `diff-vet --list-rules`.

### 조용한 삭제 (Silent deletion) — 이 도구가 존재하는 이유

| 규칙 | 심각도 | 잡는 것 |
|---|---|---|
| `silent-deletion/guard` | error | `-` 줄에서 `throw`·검증·null/범위 검사·권한 검사·assert가 사라졌는데 대체가 없음 |
| `silent-deletion/gutted` | error | 가드가 `return null`, `pass`, 빈 catch, 로그 한 줄, `// TODO`로 바뀜. 권한 검사가 권한 없는 가드로 바뀜 |
| `silent-deletion/error-handler` | warn | `try/catch/except` 전체가 대체 없이 삭제됨 |
| `silent-deletion/null-return` | warn | 값을 반환하던 메서드가 같은 변경 블록에서 `null`을 반환 |

### 가짜·항진 테스트

| 규칙 | 심각도 | 잡는 것 |
|---|---|---|
| `fake-test/tautological` | error | `assertTrue(true)`, `expect(x).toBe(x)`, `assertEquals(1, 1)`, `assert x == x`, `self.assertEqual(v, v)` |
| `fake-test/no-assertion` | warn | 어서션이 하나도 없는 추가된 테스트 본문 — 전부 mock만 하는 테스트 포함 |
| `fake-test/skipped` | warn | 이 diff에서 추가된 `it.skip`, `xit`, `@Disabled`, `@Ignore`, `pytest.mark.skip`, `t.Skip` |
| `fake-test/weakened` | warn | `expect(x).toBe(3)` → `expect(x).toBeDefined()` |
| `fake-test/deleted` | warn | 테스트 케이스 또는 테스트 파일 전체가 대체 없이 삭제됨 |

### 언어별

| 규칙 | 심각도 | 잡는 것 |
|---|---|---|
| `java/empty-catch` | error | 로그·재던짐·폴백 없는 `catch (Exception e) {}` |
| `java/swallowed-exception` | warn | 로그만 남기는 catch — 파일에 `@Transactional`이 있으면 함께 경고 |
| `java/exception-message-only` | warn | `throw new X(e.getMessage())` — 원인 예외 사슬 유실 |
| `java/print-stack-trace` | warn | `e.printStackTrace()` |
| `java/system-out` | warn | 운영 코드의 `System.out` |
| `java/suppress-warnings` | warn | `@SuppressWarnings("unchecked")` 계열 |
| `ts/as-any` | warn | `as any`, `: any`, `<any>` |
| `ts/ts-ignore` | warn | `@ts-ignore`, `@ts-nocheck` |
| `ts/ts-expect-error` | info | `@ts-expect-error` 추가 |
| `ts/empty-catch` | error | `.catch(() => {})`, 빈 `catch {}` |
| `ts/eslint-disable` | info | `eslint-disable` 추가 |
| `ts/console-log` | info | 운영 코드에 남은 `console.log` |
| `python/bare-except` | error | `except:` |
| `python/pass-except` | error | `except ...: pass` |
| `python/broad-except` | info | `except Exception:` |
| `python/type-ignore` | warn | `# type: ignore` |
| `go/error-ignored` | error | `_ = err` |
| `go/empty-err-block` | error | `if err != nil {}` |
| `go/error-logged-only` | warn | `if err != nil { log.Println(err) }` 인데 `return`이 없음 |
| `go/nolint` | warn | `//nolint` |
| `go/panic` | info | `main`/테스트 밖의 `panic()` |

### 공통

| 규칙 | 심각도 | 잡는 것 |
|---|---|---|
| `secret` | error | AWS 키, `sk-…`/`ghp_`/`xox…`/`AIza…` 토큰, JWT, 개인키 블록, 자격증명이 들어간 DB URL, 하드코딩 비밀번호 (출력에서는 값이 가려집니다) |
| `ai-remnant` | warn | "Here is the updated code", "… rest of the file", "your code here", 소스에 붙여넣은 코드 펜스 |
| `local-path` | warn | 코드·설정에 하드코딩된 `/Users/…`, `C:\Users\…`, `file:///home/…` |

## GitHub Actions

```bash
npx @anglecompany/diff-vet --init-action
```

PR diff 자체에 애노테이션을 다는 워크플로를 만들어 줍니다.

```yaml
name: diff-vet
on:
  pull_request:
    types: [opened, synchronize, reopened]
permissions:
  contents: read
  pull-requests: read
jobs:
  vet:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with: { fetch-depth: 0 }
      - uses: actions/setup-node@v4
        with: { node-version: 20 }
      - run: npx -y @anglecompany/diff-vet@latest --base origin/${{ github.event.pull_request.base.ref }} --format github-pr --fail-on warn
```

`--format github-pr`을 주면 각 발견이 정확한 파일·줄에 리뷰 애노테이션으로 달리고, 잡 요약에 마크다운 표가 추가됩니다. `--fail-on warn`은 기존 경고를 정리한 뒤에 켜는 편이 좋습니다.

## JSON 출력

```bash
diff-vet --base origin/main --format json
```

```json
{
  "tool": "diff-vet",
  "version": "0.1.0",
  "failOn": "error",
  "ok": false,
  "summary": {
    "files": 2, "additions": 9, "deletions": 4,
    "errors": 2, "warnings": 2, "infos": 0,
    "score": 58, "verdict": "Risky", "blocking": 2
  },
  "findings": [
    {
      "rule": "silent-deletion/guard",
      "severity": "error",
      "file": "src/api/checkout.ts",
      "line": 5,
      "side": "removed",
      "message": "Removed validation that throws Error with no replacement — a check that used to stop bad input is gone.",
      "snippet": "if (!cart.items.length) throw new Error('cart is empty');"
    }
  ]
}
```

## 라이브러리로 쓰기

CLI는 세 개의 export를 감싼 얇은 껍데기입니다.

```ts
import { parseDiff, analyze, renderGithubPr } from 'diff-vet';

const files = parseDiff(diffText);                 // unified diff → 파일별 hunk + 줄 번호
const result = analyze(files, { failOn: 'warn' }); // findings + 점수 + verdict
console.log(renderGithubPr(result));               // 또는 renderText / renderJson
```

## 점수 계산

100점에서 시작해 규칙별로 깎습니다. `error` −15, `warn` −6, `info` −2. 규칙 하나가 최대 3건까지만 반영되어 시끄러운 규칙 하나가 점수를 0으로 만들지 않습니다. 판정: `≥90` **LGTM**, `≥70` **Review carefully**, `≥40` **Risky**, 그 아래는 **Do not merge**. 점수는 대화의 시작점이고, 게이트는 `--fail-on`입니다.

## 설계 원칙

- **런타임 의존성 0개.** Node 내장 모듈만 씁니다. `npx @anglecompany/diff-vet`이 밀리초 단위로 뜨고, CI에 공급망을 끌어들이지 않습니다.
- **diff만 본다.** 건네준 diff(git 또는 stdin)만 읽습니다. 전체 체크아웃도, 네트워크도, 텔레메트리도, 계정도 필요 없습니다.
- **양쪽을 못 보는 규칙은 넣지 않는다.** 삭제된 줄을 볼 수 없는 규칙은 이 프로젝트에 필요 없습니다.
- **스타일에 대해서는 조용하다.** 취향이 아니라 동작이 바뀌는 것만 보고합니다. 동의하지 않으면 `--ignore` 한 번이면 됩니다.

## 한계

과장하지 않습니다. 과장하는 린터는 곧 삭제됩니다.

- **휴리스틱 diff 리더**입니다. 타입 체커도 AST 파서도 아닙니다. 컴파일러도, 시맨틱 모델도 없습니다.
- diff에 있는 줄(과 컨텍스트)만 봅니다. diff 밖에서 정의된 헬퍼로 옮겨진 가드는 여전히 "삭제된 것처럼" 보일 수 있습니다. 그래서 메시지에 *무엇이* 사라졌는지 함께 보여 줍니다.
- 테스트 본문은 전체가 diff 안에 있을 때만 분석합니다.
- 가드 탐지는 의도적으로 보수적입니다. 같은 블록이나 파일에서 가드로 보이는 것이 다시 추가되면 보고하지 않습니다.

## 개발

```bash
npm install
npm run build      # tsc → dist/
npm test           # 빌드 + node:test 스위트 실행
npm run typecheck
node dist/cli.js --stdin < examples/sloppy-pr.diff
```

테스트는 diff 파싱, 규칙 묶음 전부, CLI 플래그와 종료 코드, 그리고 실제 임시 git 저장소(staged·worktree·`--base`)를 다룹니다.

이 저장소의 CI 워크플로는 [`templates/diff-vet.yml`](templates/diff-vet.yml)에 있습니다. 활성화하려면 `.github/workflows/`로 복사하세요([`templates/README.md`](templates/README.md) 참고).

## 라이선스

MIT © 2026 angleCompany. [LICENSE](LICENSE) 참고.

English: [README.md](README.md).
