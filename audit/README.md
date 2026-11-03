# 검증 기록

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
