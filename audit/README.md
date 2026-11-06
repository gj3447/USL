# 검증 기록

## 2026-11-06 B0 → C04 → C02/C03 → 통합 검증

최종 구현·전체 CLI 회귀 판본은 `1523f27822864e8267ef3cb049f346b644648531`다. 최초 CLI 구현은 `4d80a74`다. 구현·테스트·package 파일
210개의 bytes를 그 Git revision과 대조했다. 이후 문서·작업 상태·실행 영수증은 별도
기록 변경이다. 전체 제품의 기능 완전성·모든 OS·성능 qualification을 선언하지 않는다. 특히 마지막 Lean 반복 실패는 미해결이다. 다음 결정은 같은 소스의 Lean 프로세스 대기·자원·환경을 격리 진단하는 것이며, timeout을 늘려 PASS로 바꾸지 않는다.

| 단계 | 결과 |
|---|---|
| B0 | 기존 Node 24.20.0 테스트 **649 PASS**, 실패·skip 0, 타입·빌드 PASS. |
| C04 | tarball을 격리 consumer에 lockfile 판본으로 설치해 실제 bin·모든 SDK export·MCP 초기화/check를 검증했다. 검사 대상은 원래 source tree/tsx를 사용하지 않는다. `npm run test:package-bin`과 CI Node 22/24 matrix에 연결했다. |
| C02 | adapt의 hop/resource/link/visit/via·compact bytes/cache/stats 옵션을 구현했다. 콜론이 있는 native link ID, property/resource/federation, source context 대조와 입력 전 거부를 검사했다. |
| C03 | pure check/compile/context의 stdin을 구현했다. 파일/stdin 원문을 1 MiB·유효한 UTF-8로 제한하고 stdin deadline 기본 15초·설정 1..60000ms, 입력 종료/오류/초과 시 정리를 검사했다. |
| 집중 회귀 | 현재 판본에서 관련 CLI·adapter 검사 **27 PASS**, 실패·skip 0. |
| B4 Node 24 | 전체 **657 PASS**, 실패·skip 0, 타입·빌드·실제 설치 패키지 gate PASS. |
| B4 Node 22 | Node 22.23.4 전체 **657 PASS**, 실패·skip 0, 실제 설치 패키지 gate PASS. |
| Lean / 전체 B4 | 빌드 PASS. `--threads=1`에서 한 차례 **4 PASS**했으나, 최종 후보의 memory/disk scratch 재실행은 모두 **4 timeout**이다. 기존 30초 제한은 유지했다. 반복성이 해결되지 않아 **B4 전체 완료는 미확정**이다. |
| 구조·기존 계약 | engineering 반례 25 PASS, portable-transfer 계약 12 PASS, 선언 RDF/SHACL 및 타입 IRI 충돌 검사 PASS, engineering RDF/SHACL PASS, PT01 질의 8·부정 사례 11 PASS, 기능 계획 24 tests·9 queries·11 RDF 부정 사례 PASS, 현재 architecture 부정 사례 18 PASS. |

실행 환경 문제도 보존한다. 첫 B0 실행은 NFS의 remapped ownership 때문에 Git fixture가
거부되어 중단했다. 관리형 64 MiB 메모리 scratch에서 같은 기준을 다시 실행해 통과했다.
C04 첫 시도는 offline registry metadata 부재, 두 번째는 NFS에서 pack 종료 제한에 걸렸다.
lockfile 기반 `npm ci`, update notifier 비활성화, 관리형 memory scratch를 사용한 실행에서
통과했다. 검사를 약화하거나 전역 Git safe.directory 예외를 만들지 않았다.

관리형 실행 ID: 초기 B0 `4014d5f0f9de4c58a2a7298f189a8081`(중단), B0 PASS
`3c235788161147ea9ebae7f57e6570cf`, 초기 package `c356b0e5f47e401e8d251678c2a57a00`와
`4988e63f3ba547c0b2ae179da4964c7b`(실패), package PASS `a90b18eafd974a2eaa5ec875f2b51aab`,
초기 통합 실행 `061373b056c4463bb63a5426e04df366`, Lean 재검증 `d6a7365d76f2413a9a8f3194378dd97f`, 단일 worker probe `14a23a7992e14d76ab3c864ef609bd3b`, bounded Lean PASS `00d6a4e305be4f989532b822d00c0565`. 최종 후보 실행 `7386cd2db2a747feafa34a77ff83cf69`와 disk Lean 재검증 `04d7d48b644449b2ac31fc1ba6f1e6b5`의 실패도 보존한다. 대기 취소 `32ceb7769f7241dd9b1fbe9244cbda65` 후 슬롯 반환을 확인하고 최종 후보를 재실행했다. 원시 로그는 관리형 artifact store에 둔다.
CI가 소비하는 기존 [코어 CLI 영수증 형식](../research/architecture/core-cli-c02-c04.receipt.json)과
[현재 작업 그래프](../research/architecture/syntax-cli.graph.json)에 완료 근거를 연결했다.

```sh
npm run typecheck
node --import tsx --test --test-concurrency=2 test/*.test.ts
npm run build
npm run test:package-bin
npm run test:lean
```

공유 호스트에서는 위 무거운 검사를 기존 managed runner의 admission·RAM·scratch 한도 안에서
실행한다. 이번 Linux 검증을 macOS/Windows나 원격 서비스 실행으로 집계하지 않는다.
코어 CLI 작업의 완료와 [기능 완전성 계약](../docs/FUNCTIONAL_COMPLETENESS.md)의 각 profile
전체 인수는 구분한다. 성능 workload의 p95·운영 효능·모든 조합의 인수는 미측정이다.

## 2026-11-03 기능 완전성·Git 커밋 연결 후속 검증

**판정: 현재 USL은 기능적으로 완벽하거나 개발 계획 전체가 완료된 상태가 아니다.**
수정 전 기준 `3b872fc`, Linux / Node 24.20.0 / Git 2.47.3 / Effect 3.22.1에서 검사했다.
유한한 로컬 검사는 모든 환경·입력에서의 무결함을 증명하지 않는다. 아래는 SECONDARY_AI 평가다.

### 새로 재현하고 수정한 커밋 연결 결함

| 우선순위 | 반례 | 수정 범위 |
|---|---|---|
| P1 | Git replace ref가 commit 또는 blob을 대체하면 같은 pinned locator에서 다른 내용이 반환된다. | [resolver](../src/resolve.ts)와 이력 수집·검증의 Git 조회에 `--no-replace-objects`를 적용한다. |
| P1 | 상속된 `GIT_DIR`/`GIT_WORK_TREE`가 등록된 저장소 대신 다른 저장소를 읽게 한다. | resolver Git subprocess의 환경을 제한해 등록된 checkout을 사용한다. |
| P1 | 축약 해시와 같은 이름의 branch가 원래 object 대신 선택된다. 존재하지 않는 전체 해시도 같은 이름의 ref로 위장할 수 있다. | ref 이름 해석 대신 object prefix를 직접 열거하고 유일한 commit object인지 확인한다. 실제 객체가 없으면 ORPHAN, 여러 개면 AMBIGUOUS다. blob/tag ID를 commit ID로 승격하지 않는다. |

[Git 회귀 테스트](../test/resolve.test.ts)의 신규 4개 검사가 수정 전 실패하고 수정 후 통과했다.
공통 Git 작업 전체나 외부 서비스의 무결성을 증명한 것은 아니다. 변경 범위는 core resolver와 명시된 이력 수집 경로다.

### 실제 지원과 남은 기능

| 대상 | 이번 확인 |
|---|---|
| 커밋·해당 판본의 파일·줄 범위 | 지원. 실제 빌드 CLI에서 아래 두 자원은 RESOLVES이며 파일 hash를 원래 Git blob과 대조했다. 저장소 ID에 대한 로컬 checkout 등록과 읽기 scope가 필요하다. |
| 커밋 시각·부모·출처 | 기존 `committedAt`에 `authoredAt`을 추가해 시각과 시간대를 구분한다. 다른 작성/커밋 시각 및 replacement ref를 가진 합성 Git 저장소로 검증했다. [개발 이력](../docs/DEVELOPMENT_LINEAGE.md)의 Commit metadata 및 inventory에 보존한다. |
| Git 함수/심볼 선택 | 문법은 보존하지만 `::observeProgram` 실제 조회는 AMBIGUOUS: 별도 symbol adapter가 필요하다. 파일/줄 조회 성공을 심볼 확인으로 집계하지 않는다. |
| adapt 탐색 옵션 | `adapt --operation context --max-hops 1`은 exit 64 / unknown option. C02가 남아 있다. |
| 순수 CLI stdin | 유효한 선언을 stdin으로 보내도 `check --source -`는 exit 1 / ENOENT로 실패한다. C03가 남아 있다. |
| 배포된 package bin 검사 | `node dist/src/cli.js check`는 PASS. 설치된 bin symlink의 지속적인 CI gate(C04)까지 구현됐다는 뜻은 아니다. |
| native 후속 구현 | P04/P07/P11/P12는 기존 계획에서 PLANNED다. 이번 Git 수정을 그 기능들의 완료로 집계하지 않는다. |
| 의미·권한·표준 범위 | 의미 진실성은 NOT_EVALUATED이고 링크는 권한을 주지 않는다. 범용 RDF/OWL 추론·SPARQL 엔진 등은 [명시된 지원 범위](../docs/STANDARDS_COVERAGE.md) 밖이다. 의도적인 범위 경계와 개발 결함을 구별한다. |

```usl
usl "0.1";
namespace "git.commit.audit";
resource revision = "git://github.com/gj3447/USL@989276e9a7570e19d8fd286877be11e6ffb3cbcf";
resource implementation = "git://github.com/gj3447/USL@989276e9a7570e19d8fd286877be11e6ffb3cbcf:src/language/runtime.ts";
meaning snapshot(file: git_repo, revision: git_repo) = "File bytes at this exact Git commit";
link version = snapshot(file: implementation, revision: revision);
```

직전 작업의 `989276e`는 **2026-11-03 05:30:20 UTC**, `3b872fc`는 **05:31:22 UTC**가 커미터 시각이다.
두 시각은 Git 객체의 기록이다. 실제 작업 시각·서버 수신 시각·서명된 시각 증명은 아니다.
resolver의 `resolvedAt`은 조회 시각이므로 커밋 시각으로 사용하지 않는다. 일반 resolver 응답에 커밋 metadata가 자동 포함되는 것은 아니다.

### 검증과 다음 결정

관련 TypeScript **66 PASS**, Python 이력 회귀 **14 PASS**, 기존 공학 반례 **25 PASS**.
타입·빌드 및 실제 빌드 CLI의 커밋/파일 관측을 통과했다.
전체 TypeScript 회귀 실행은 공유 runner의 선행 대기와 memory-reserve 조건 때문에 시작되지 않았다.
따라서 이전 전체 회귀나 Lean 결과를 이번 PASS로 옮기지 않는다.

```sh
node --import tsx --test --test-concurrency=1 \
  test/resolve.test.ts test/locator.test.ts test/permissions.test.ts \
  test/observation.test.ts test/observation-validation.test.ts test/adapters.test.ts \
  test/binding-inspection.test.ts test/native-observation.test.ts
python3 -B scripts/test_lineage_coverage.py
npm run typecheck
npm run build
npm run engineering:check
python3 -B scripts/build-development-lineage.py --check-current
uv run --offline --no-project --with-requirements scripts/requirements-standards.txt \
  python3 -B scripts/validate-development-lineage.py
```

다음 구현 우선순위는 실제 CLI 공백 C02/C03, 배포 bin gate C04, 필요한 심볼 adapter와 native 잔여 작업의 범위 확정이다.
커밋 연결을 쓸 때는 전체 object ID를 기본으로 하고 커밋 날짜·관측 날짜·의미 검증 결과를 분리한다.

## 2026-11-03 SDK 입력·읽기 수명 적대적 검증

**재현한 결함 3종을 수정했다. USL 전체 기능의 완성·전체 회귀 통과 판정은 아니다.**
수정 전 기준은 `264f034`, 환경은 Linux / Node 24.20.0 / Effect 3.22.1이다.
이 절은 다음 구현 담당자를 위한 SECONDARY_AI 검토 기록이다.

| 우선순위·위치 | 수정 전 재현 | 수정 및 회귀 근거 |
|---|---|---|
| P1 · [관측 SDK](../src/language/runtime.ts) | 직접 전달한 `SemanticPlan`에서 참여 자원 선언을 지워도 전체 `status: RESOLVES`가 반환된다. 의미 선언을 지우면 resolver 실행 후 TypeError가 발생한다. | 기존 compiler/host 검증을 관측 전에도 적용한다. 누락·중복·역할/타입 불일치·잘못된 locator·schema/version/status 등 12개 변이를 `ObservationError`로 거부하며 resolver 호출은 0이다. [테스트](../test/observation-boundaries.test.ts)는 원래 필드 순서와 plan digest 보존도 확인한다. 기존 CLI/adapter의 검증을 우회했다는 주장은 아니다. |
| P2 · [native HTTP](../src/addons/native-http.ts) | 큰 Content-Length 또는 Cache-Control을 보고 HOLD를 반환하지만, 본문을 끝내지 않는 서버와의 연결이 timeout 이후에도 남는다. 헤더 단계에서 reader를 얻기 전에 빠져나오고 timer만 해제한다. | 모든 반환 경로의 finally에서 요청을 abort한다. [로컬 실제 HTTP 테스트](../test/native-http.test.ts)는 두 거부 조건에서 상대 응답의 close 이벤트까지 확인한다. 정상 GET·redirect·304/cache 재검사도 통과한다. |
| P2 · [제한 파일 읽기](../src/bounded-read.ts) | writer 없는 FIFO는 `open("r")`에서 멈춰 regular-file 검사와 AbortSignal 확인까지 도달하지 못한다. | nonblocking open 후 같은 handle의 fstat으로 거부한다. [FIFO 테스트](../test/bounded-read.test.ts)는 수정 전 실패하고 수정 후 통과한다. 크기 한도·파일 성장·UTF-8·handle 정리 검사도 유지한다. Linux 재현이며 Windows FIFO 검사는 skip한다. 일반 파일/NFS의 모든 OS 지연을 취소할 수 있다는 보장은 아니다. |

부정 검사를 먼저 실행해 실패를 확인하고, 제품 코드 수정 후 같은 검사와 관련 회귀를 실행했다.

- 집중 회귀 **83 PASS**, 실패·skip 0. 관측·adapter·code·native HTTP·파일 읽기 경계를 포함한다.
- native 구현 묶음 **82 PASS**, 실패·skip 0. 위 83개와 일부 겹치므로 합산하지 않는다. [기존 checks.json](../research/native-development/implementation/checks.json)의 정확한 명령·pin과 기존 TAP 출력으로 재현한다.
- `npm run engineering:build`: 기존 반례 **25 PASS**. 소스 변경으로 실패한 `engineering:check`는 실제 재실행 후 기존 receipt/graph/lock을 갱신하여 PASS로 복구했다.
- `npm run typecheck`, `npm run build`, 문서 링크·archive hash 검사, `git diff --check` PASS.
- 전체 `test/*.test.ts` 묶음은 **NOT_RUN**. 관리형 실행이 `memory-reserve`와 선행 대기로 시작되지 않았고, 세 차례 진전 없는 admission 관측 후 취소했다. 작은 집중 검사를 전체 회귀로 대체 집계하지 않는다. Lean·전체 CI·독립 RDF/SHACL·외부 서비스 실행도 이번 검증 범위에 없다.

```sh
node --import tsx --test --test-concurrency=1 \
  test/observation*.test.ts test/adapters.test.ts test/adapter-boundaries.test.ts \
  test/native-observation.test.ts test/native-http.test.ts test/bounded-read.test.ts test/code.test.ts
npm run typecheck
npm run build
npm run engineering:check
python3 -B scripts/build-native-implementation.py --check
python3 -B scripts/check-docs.py
```

기존 CI와 native 구현 생성기가 소비하는 기록만 갱신했다. 새 영수증 종류나 전체 소스 사본은 추가하지 않았다.
다음 결정은 자원 admission이 가능할 때 전체 회귀/CI를 실행하는 것이다. 이번 수정으로 미완료 native P04/P07/P11/P12, agent transport 연동이나 학습 효능을 완료로 바꾸지 않는다.

## 과거 기록

- [2026-09-28 Lean 증명 범위 감사](LEAN_SCOPE_2026-09-28.md) · [같은 구현의 TS 282개 재실행 로그](current-state-2026-09-28-tests.log) · [현재 상태 그래프와 후속 계획](../docs/CURRENT_STATE_AND_NEXT_STEPS.md)
- [2026-09-28 현재 상태 그래프의 독립 RDF/SHACL 검사](current-state-2026-09-28-standards.json)

- [2026-09-22 기능 카탈로그: SDK·CLI·MCP 통합 검증](CAPABILITY_CATALOG_2026-09-22.md)

- [2026-09-22 공학 보완 계약·40항목 그래프 검증](ENGINEERING_CONTRACTS_2026-09-22.md) · [독립 RDF/SHACL 결과](engineering-standards-2026-09-22.json)

이 디렉터리의 날짜별 보고서·로그·source pin은 **해당 실행 시점의 증거**다. 특히 2026-09-08의 HSWM source pin은 그 시점의 USL 파일을 가리키므로 이후 구현 변경에 대한 최신 pin으로 재사용하지 않는다.

현재 실행 명령과 범위는 [README](../README.md)와 [Lean 검증 안내](../docs/LEAN4_INTEGRATION.md)를 따른다. 역사적 영수증과 관측은 고쳐 쓰지 않는다. 문서 정리 이전 원문은 [아카이브](../archive/README.md)에 보존했다.
