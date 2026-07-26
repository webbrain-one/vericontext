---
name: vericontext
description: >-
  AI 에이전트가 문서(README, AGENTS.md, 플랜 등)를 작성·수정할 때 VeriContext
  citation/claim 규칙을 따르고, verify workspace로 모든 claim이 최신 상태인지
  검증하도록 안내한다.
  플러그인으로 설치하면 hook이 (1) 문서 작성 시 리마인더, (2) 턴 종료 시 자동
  일괄 검증을 강제로 실행한다. 스킬만 단독 설치한 경우 이 두 hook은 없다 —
  에이전트가 이 문서의 규칙을 스스로 따라야 하고, 선택적 git hook(커밋/푸시
  차단)만 추가로 쓸 수 있다.
  NOT for: 코드 자체의 수정, 테스트 작성, 빌드 작업.
---

## Phase 1 — 참조 대상 식별 (Detect & Plan)

문서를 작성하거나 수정하기 전에, 참조할 코드와 구조를 먼저 식별한다.

### 1.1 참조 유형 분류

| 참조 유형 | VeriContext 도구 | 토큰 형식 |
|-----------|-----------------|-----------|
| 코드 라인 범위 | `vericontext cite` (라인 범위 지정) | `[[vctx:<path>#L<start>-L<end>@<hash8>]]` |
| 파일 언급 (역할, 코드, 존재) | `vericontext cite` (전체 파일: L1~마지막 줄) | `[[vctx:<path>#L1-L<last>@<hash8>]]` |
| 디렉토리 존재 여부 | `vericontext claim --kind exists-dir` | `[​[vctx-exists-dir:<path>/]]` |
| 파일/디렉토리 부재 확인 | `vericontext claim --kind missing` | `[[vctx-missing:<path>]]` |

> **파일을 언급하면 반드시 해시한다.** 파일의 역할, 코드, 존재 여부 — 어떤 수준이든 파일을 언급하면 `vericontext cite`로 전체 파일을 해시한다. `exists-file` claim은 사용하지 않는다.

### 1.2 행동 규칙

1. **코드 라인을 참조하면 해당 범위를 cite한다.** "이 함수는 X를 한다"라고 쓰려면, 해당 함수의 라인 범위를 `vericontext cite`로 인용한 뒤 토큰을 문서에 삽입한다.
2. **파일을 언급하면 반드시 전체 파일을 해시한다.** 파일의 역할 설명, 코드 예시, 존재 여부 — 어떤 수준이든 파일을 언급하면 `vericontext cite`로 L1부터 마지막 줄까지 전체 파일을 cite한다. **`exists-file` claim은 사용하지 않는다.**
3. **디렉토리를 언급하면 `vericontext claim --kind exists-dir`로 claim을 만든다.** "src/ 디렉토리에는..."이라고 쓰려면 exists-dir claim을 생성한다.
4. **외부 도구(read_file 등)로 코드를 읽었더라도**, 문서에 기술하기 전에 `vericontext cite`를 호출하여 citation 토큰을 확보한다.
5. citation/claim 토큰은 **HTML 주석(`<!-- ... -->`)** 안에 넣거나, 관련 텍스트 바로 뒤에 inline으로 배치한다.

## Phase 2 — Citation/Claim 생성 및 삽입 (Generate & Embed)

### 2.1 CLI 사용법 (에이전트 환경 공통)

**Citation 생성:**
```bash
vericontext cite --root <project-root> --path <file> --start-line <N> --end-line <M> --json
```

응답 예시:
```json
{ "ok": true, "citation": "[​[vctx:src/cli.ts#L30-L36@1625cd2a]]", "sha256_full": "1625cd2a..." }
```

**Structure Claim 생성:**
```bash
vericontext claim --root <project-root> --kind exists-dir --path src/ --json
```

응답 예시:
```json
{ "ok": true, "claim": "[​[vctx-exists-dir:src/]]", "kind": "exists-dir", "normalized_path": "src/" }
```

### 2.2 삽입 패턴

**패턴 A — 인라인 (테이블, 코드맵에서 사용):**

| CLI 진입점 | `src/cli.ts` | <!-- [​[vctx:src/cli.ts#L30-L36@1625cd2a]] --> |

**패턴 B — 섹션 끝 (설명 문단 뒤에 사용):**

검증 로직은 claim 단위로 원자적으로 동작한다. 하나라도 실패하면 전체 결과가 `ok: false`가 된다.
<!-- [​[vctx:src/verify/workspace.ts#L41-L86@bf6e3670]] -->

**패턴 C — 구조 선언 (프로젝트 구조 설명에 사용):**

├── src/          # production logic
<!-- [​[vctx-exists-dir:src/]] -->
├── tests/        # unit + e2e tests
<!-- [​[vctx-exists-dir:tests/]] -->
<!-- [​[vctx:package.json#L1-L<last>@<hash8>]] — 파일 언급 시 해시 필수 -->

### 2.3 절대 금지 사항

- citation 토큰을 수동으로 타이핑하지 않는다. 반드시 도구로 생성한다.
- hash 값을 추측하거나 이전 값을 복사하지 않는다.
- 존재하지 않는 파일에 대한 citation을 만들지 않는다.
- 파일을 언급할 때 `exists-file` claim을 사용하지 않는다. 반드시 `vericontext cite`로 전체 파일 해시를 생성한다.
- citation/claim 없이 "이 파일이 있다/없다"고 단언하지 않는다.

### 2.4 배포되는 문서에는 살아있는 citation을 넣지 않는다

지금까지의 규칙은 **한 프로젝트 안에 머무는 문서**를 위한 것이다. 문서가 그 프로젝트를
떠나 다른 사람의 저장소로 복사된다면 규칙이 뒤집힌다.

**어떤 문서가 여기 해당하는가:** 스킬 정의(`SKILL.md`), 그 `references/`, 배포 패키지에
포함되는 문서, 플러그인 페이로드에 들어가는 문서, 템플릿 — 즉 다른 프로젝트에 설치되어
그곳에서 `verify`의 대상이 되는 모든 문서.

**왜 뒤집히는가:** citation은 "이 저장소의 이 경로가 이 내용이다"라는 주장이다. 그 문서가
남의 프로젝트로 복사되면 그곳에는 그 경로가 없으므로, 주장은 **거짓이 되고 검증에서
실패한다**. 사용자는 자기가 쓴 문서가 아니라 **우리가 보낸 파일에서** 실패를 보게 되고,
합리적으로 도구가 고장났다고 결론 낸다. 도구가 막아야 할 실패를 도구의 배포물이 저지르는
셈이다.

**어떻게 쓰는가:** 배포되는 문서에서 토큰 문법을 예시로 보여줄 때는 실제 경로와 해시를
쓰지 않는다. 둘 중 하나를 쓴다.

1. **플레이스홀더** — `[[vctx:<path>#L<start>-L<end>@<hash8>]]`처럼 `<...>`를 쓴다.
   파서가 유효한 토큰으로 인식하지 않으므로 어디서도 claim이 되지 않는다.
2. **제로폭 공백 이스케이프** — 실제 경로가 든 예시를 보여줘야 한다면 여는 대괄호 사이에
   U+200B를 넣어 `[​[vctx:src/cli.ts#L1-L10@a1b2c3d4]]`로 쓴다. 렌더링에는 영향이 없고
   스캐너는 토큰으로 보지 않는다.

> **판별 질문:** 이 문서가 다른 사람의 저장소에 복사되었을 때, 여기 적힌 citation이
> 여전히 참인가? 아니라면 그것은 예시이므로 이스케이프해야 한다.

## Phase 3 — 검증 및 강제 (Verify & Enforce)

### 3.1 3-Layer 강제 구조

이 표는 **플러그인**으로 설치했을 때 전체 그림이다. Layer 1–2는 플러그인이 등록하는
hook이 실행하며, 스킬만 단독 설치한 경우(`npx skills add` 등) 이 두 hook은 **존재하지
않는다** — 에이전트가 아래 규칙을 스스로 따라야 한다.

| Layer | 시점 | 메커니즘 | 제공 방식 | 강제 수준 |
|-------|------|----------|-----------|-----------|
| **Layer 1** | 문서 작성 시 | PreToolUse hook — .md 수정/생성 시 citation 규칙 리마인더 | 플러그인 전용 | Soft (guidance) |
| **Layer 2** | 턴 종료 시 | Stop hook이 verify workspace --all 자동 실행 | 플러그인 전용 | **Hard (gate)** |
| **Layer 3** | 커밋/푸시 시 | git pre-commit / pre-push hook — 프로젝트 전체 .md 검증 | 어느 쪽이든 3.6을 따라 직접 설치 (opt-in) | Hard (opt-in) |

Layer 1–2는 에이전트가 올바른 습관을 따르도록 유도하고, Layer 3는 기계적으로 차단한다.
**스킬만 설치했다면 Layer 1–2가 없으므로, Phase 1–3의 규칙을 에이전트가 직접 지키고
3.2의 명령을 스스로 실행해야 한다.**

### 3.2 검증 타이밍

다음 시점에 검증을 실행한다:

1. **작업(task) 완료 시** — 하나의 논리적 작업 단위가 끝났을 때, 변경된 문서를 검증
2. **플랜 마무리 시** — 플랜 문서에 포함된 모든 claim 검증
3. **커밋/푸시 시** — git hook을 설치했다면 프로젝트 전체 .md 파일을 자동 검증한다 (opt-in hard gate, 3.6 참고). 설치하지 않았다면 이 시점에도 에이전트가 직접 검증해야 한다.

> **주의:** 코드를 수정할 때마다 즉시 검증하지 않는다. 한 작업이 끝났을 때 일괄 검증한다.

**Layer 2 — 작업 완료 시 검증 방법:**

개별 문서 검증:
```bash
vericontext verify workspace --root <project-root> --in-path <document.md> --json
```

프로젝트 전체 일괄 검증:
```bash
vericontext verify workspace --root <project-root> --all --json
```

### 3.3 검증 결과 해석

**성공:**
```json
{ "ok": true, "total": 3, "ok_count": 3, "fail_count": 0, "results": [...] }
```

**실패:**
```json
{ "ok": false, "total": N, "ok_count": M, "fail_count": N-M,
  "results": [{ "claim": "<token>", "ok": false, "reason": "hash_mismatch|missing|range_invalid" }] }
```

### 3.4 실패 시 대응 절차

1. `hash_mismatch` → 해당 파일의 현재 라인 범위를 다시 읽고, `vericontext cite`로 새 citation을 생성하여 교체한다.
2. `missing` / `not_file` / `not_dir` → 파일/디렉토리가 이동·삭제되었는지 확인하고, 문서 내용을 수정하거나 claim을 제거한다.
3. `range_invalid` → 파일이 줄어들었다면 올바른 범위로 재인용한다.
4. **모든 실패를 해결한 뒤 다시 검증을 실행한다.** `ok: true`가 될 때까지 반복한다.

### 3.5 검증 통과 기준

- `ok: true` — 커밋 또는 플랜 제출 가능
- `ok: false` — **커밋/제출 불가**. 실패한 claim을 모두 수정해야 한다.

> **원칙: Fail Closed.** 검증을 건너뛰거나, 실패한 채로 커밋하는 것은 이 스킬의 위반이다.

### 3.6 Git Hook 설치

git hook은 **선택 사항**이다. 플러그인을 설치했다면 Layer 2(Stop hook)가 이미
턴 종료마다 검증하므로, 커밋 게이트는 사람이 직접 편집한 문서까지 잡기 위한 추가
그물이다. **스킬만 설치한 경우 Layer 1–2가 없으므로, 이 git hook이 유일한 자동
검증 수단이 된다** — 설치를 권장한다.

`git-hooks/`는 이 스킬 디렉토리 안에 있고, 그 위치는 설치 방법에 따라 다르다 —
아래 두 경우 중 자신에게 맞는 쪽을 쓴다.

**이 저장소(vericontext)를 클론해 작업하는 경우:**

```bash
HOOKS_DIR="$(git config core.hooksPath || echo .git/hooks)"
cp skills/vericontext/git-hooks/vctx-verify-docs skills/vericontext/git-hooks/pre-commit "$HOOKS_DIR/"
chmod +x "$HOOKS_DIR/vctx-verify-docs" "$HOOKS_DIR/pre-commit"
```

**`npx skills add`로 다른 프로젝트에 스킬만 설치한 경우:**

스킬은 에이전트/스코프마다 다른 경로에 설치된다 (`.claude/skills/vericontext/`,
`~/.codex/skills/vericontext/` 등). 정확한 경로를 몰라도 되도록, 지금 읽고 있는
이 `SKILL.md` 파일 자신의 위치를 기준으로 `git-hooks/`를 찾는다 — `git-hooks/`는
항상 이 `SKILL.md`와 같은 디렉토리에 있다:

```bash
SKILL_DIR="$(cd "$(dirname "<이 SKILL.md 파일의 실제 경로>")" && pwd)"
HOOKS_DIR="$(git config core.hooksPath || echo .git/hooks)"
cp "$SKILL_DIR/git-hooks/vctx-verify-docs" "$SKILL_DIR/git-hooks/pre-commit" "$HOOKS_DIR/"
chmod +x "$HOOKS_DIR/vctx-verify-docs" "$HOOKS_DIR/pre-commit"
```

> `<이 SKILL.md 파일의 실제 경로>`는 이 문서를 지금 읽고 있는 에이전트가 이미 알고
> 있는 값 — 이 스킬을 로드한 실제 파일 경로 — 로 치환한다.

> `pre-commit`은 같은 디렉토리의 `vctx-verify-docs`를 호출하는 얇은 shim이므로 **두 파일을
> 함께 복사**해야 한다. `pre-push`도 쓰려면 같은 방식으로 추가한다.

> `core.hooksPath`가 설정된 repo(husky, lefthook 등)에서는 `.git/hooks`에 쓴 파일이
> git에 의해 **완전히 무시**된다. 위처럼 실제 hooks 디렉토리를 먼저 확인해야 한다.
> 기존 `pre-commit`이 있으면 덮어쓰지 말고 호출을 추가한다.

## Phase 4 — 에이전트별 설정 가이드

### Claude Code
- 플러그인으로 설치하면 자동으로 로드된다 (Layer 1–2 hook 포함).
- 스킬만 설치한 경우(`npx skills add`) `.claude/skills/vericontext/`에 설치되어 자동 로드되지만, hook은 없다.

### Codex (OpenAI)
- CLI(`vericontext cite`, `vericontext claim`, `vericontext verify workspace`)를 Bash/shell 도구로 실행한다.
- AGENTS.md에 이 스킬의 핵심 규칙이 요약되어 있어 Codex가 자동으로 읽는다.

### OpenCode
- Codex와 동일하게 CLI + AGENTS.md 방식을 사용한다.

### Antigravity / 기타
- CLI 실행만 가능한 환경에서는 `vericontext verify workspace --root . --all --json`을 실행하여 프로젝트 전체 문서를 일괄 검증한다.
- INSTRUCTIONS.md 또는 시스템 프롬프트에 Phase 1~3의 핵심 규칙을 복사하여 사용한다.

## Reference File Index

| File | Read When |
|------|-----------|
| `references/citation-format-guide.md` | citation/claim 문법을 정확히 알아야 할 때 |
| `references/verification-playbook.md` | 검증 실패 시 구체적인 해결 절차가 필요할 때 |
| `references/cross-agent-setup.md` | 새 에이전트 환경에 VeriContext를 설정할 때 |

## Critical Rules

1. **파일을 언급하면 반드시 `vericontext cite`로 전체 파일 해시를 생성한다.** 역할 설명, 코드, 존재 여부 — 수준 무관. `exists-file` claim은 사용 금지.
2. **코드 라인을 참조하면 `vericontext cite`로 해당 범위를 cite한다.** 예외 없음.
3. **디렉토리를 언급하면 `vericontext claim --kind exists-dir`를 사용한다.**
4. **작업 완료 시 `vericontext verify workspace`를 실행한다.** 코드 수정마다가 아니라, 한 작업이 끝났을 때 검증한다. 플러그인이면 Stop hook이 자동 실행하고, 스킬만 설치했다면 에이전트가 직접 실행해야 한다.
5. **git hook을 설치했다면, 커밋/푸시 전에 전체 디렉토리를 검증한다.** `ok: true`가 아니면 커밋/푸시가 차단된다. git hook은 opt-in이므로(3.6 참고) 설치하지 않았다면 이 게이트는 동작하지 않는다.
6. **citation 토큰을 수동으로 작성하지 않는다.** 항상 도구로 생성한다.
7. **코드를 수정하면, 작업 완료 시 해당 코드를 참조하는 문서의 citation도 갱신한다.**
8. **검증 실패를 무시하지 않는다.** Fail closed — 실패는 항상 수정해야 한다.
9. **다른 프로젝트로 복사되는 문서에는 살아있는 citation을 넣지 않는다.** 스킬, 그 references, 배포 패키지·플러그인 페이로드에 포함되는 문서, 템플릿이 해당한다. 예시는 플레이스홀더(`<path>`)나 제로폭 공백 이스케이프로 쓴다 — 2.4 참고. 판별 질문: 이 문서가 남의 저장소에 있을 때 이 citation이 여전히 참인가?
