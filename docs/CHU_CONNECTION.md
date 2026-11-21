# gj3447/CHU · HSWM · USL 생태계 연결

2026-09-29 사용자 지시: **HSWM과 USL과 CHU가 긴밀히 연결돼야 한다.** 이 문서는 그 연결을 기존 USL
바인딩으로 기록한다. [HSWM 연결](HSWM_CONNECTION.md)과 같은 형식·검증 방법을 쓴다.

| 저장소 | 정체성 (각 저장소 자체 정의) |
|---|---|
| [CHU](https://github.com/gj3447/CHU) | Computable Hyper Universe — 계산가능한 것을 모두 포함하는 철학 개념(월드모델·HSWM 포함). 철학·사용자 원문·Lean 정본 |
| [CHU_OS](https://github.com/gj3447/CHU_OS) | 그 개념을 컴퓨터에서 구현하는 **하이퍼그래프 OS** 구현 저장소 |
| [HSWM](https://github.com/gj3447/HSWM) | CHU 안의 **LLM 전용** 하이퍼그래프 AI |
| USL | 자원을 의미와 역할로 연결하는 바인딩 문법 (별도 DB 없음) |

2026-10-07 사용자 정정: 위 표의 HSWM은 소프트웨어 저장소의 자기 정의다.
철학적 HSWM은 주어진 범위·목적·제약에서 CHU가 얼마나 최적화됐는가로 별도
평가한다. 표준 그래프 엔지니어링 기반 구성이 현재 HSWM 소프트웨어보다 높은
평가를 받을 가능성도 열어 둔다. 저장소 연결 여부나 실행 준비 상태가 이
최적화 정도의 점수는 아니다. [원문과 적용 결정](DECISIONS.md) ·
[비교 평가 초안](DEVELOPMENT_LINEAGE.md).

2026-11-21: CHU의 2026-10-12 저장소 분리에 맞춰 OS 자원(`chu:os-plan`, `chu:kernel-prototype`)의 표현을
CHU_OS로 옮기고 네 저장소를 현재 판본으로 다시 고정했다. 자원 ID는 그대로다. 이전 고정 판본은 Git 이력에 있다.

CHU 쪽 관계 설명: [CHU `ECOSYSTEM.md`](https://github.com/gj3447/CHU/blob/main/ECOSYSTEM.md).

## USL과 CHU의 관계

USL 링크 하나는 `meaning + participants[{role, resource}]`, 곧 **역할 있는 n항 하이퍼엣지**다.
CHU OS는 저장소 밖 자원과 저장소 사이의 연결을 이 문법으로 표기한다(`SECONDARY_AI` 대응).
자원 ID를 유지하고 표현만 고르는 USL 원칙은 CHU의 "정체성은 ID, 경로는 뷰"와 같다.
이 대응은 USL을 CHU의 저장소나 DB로 바꾸지 않는다. 상태의 정본은 각 시스템이 갖는다.

## 바로 사용하기

USL 루트에서 실행한다. 기본 host는 CHU·CHU_OS·HSWM·USL이 같은 부모 디렉터리에 있는 배치를 사용한다.

```sh
npm run example:chu
```

네 저장소의 15개 자원을 로컬 경로에 결속하고, 선택한 11개 파일의 content pin과 각 저장소의 Git HEAD·dirty 상태를
조회한다. 이어서 CHU 3대원칙에서 HSWM Lean 모델까지의 역할 문맥을 반환한다. 어떤 프로그램·Lean 증명도 실행하지 않는다.

## 연결한 자료

| USL 자원 ID | 저장소 | 내용 |
|---|---|---|
| `github:repo:1394029753` | CHU | 저장소·로컬 작업 트리 |
| `github:repo:1414944916` | CHU_OS | 저장소·로컬 작업 트리 |
| `github:repo:1305437076` | HSWM | 저장소·로컬 작업 트리 ([HSWM 연결](HSWM_CONNECTION.md)과 같은 ID) |
| `github:repo:1369458368` | USL | 저장소·로컬 작업 트리 |
| `chu:ecosystem` | CHU | 세 저장소 관계와 연결 지점 |
| `chu:three-principles` | CHU | AI native 3대원칙 (사용자 원문 + 증명 상태) |
| `chu:why-hypergraph` | CHU | Wolfram · ZFC · Transformer · HSWM 근거 지도 |
| `chu:os-plan` | CHU_OS | CHU OS 작업계획 하이퍼그래프 |
| `chu:rewrite-model` | CHU | Wolfram 재작성 동역학 Lean 모델 |
| `chu:kernel-prototype` | CHU_OS | multiway 재작성 커널 프로토타입 |
| `hswm:chu-scope-canon` | HSWM | CHU ⊇ HSWM 범위 사용자 정전 |
| `hswm:three-philosophies` | HSWM | 세 철학 Lean 번역 |
| `hswm:semantic-software-model` | HSWM | 의미 그래프 = 프로그램 Lean 모델 |
| `usl:resource-graph-spec` | USL | 범용 자원 연결 문법 |
| `usl:workspace-linking` | USL | 작업환경 연결 계약 |

[그래프](../connections/chu/graph.json)의 링크 5개:

| 링크 | 의미 | 참여 역할 |
|---|---|---|
| `chu:scope-link` | CHU가 HSWM을 개념적으로 포함 (USER_PRIMARY 범위) | container · contained_llm_ai · user_source · restatement |
| `chu:principles-link` | 3대원칙과 그 Lean 번역 | principles · rationale · formal_translation · lean_model |
| `chu:link-layer-link` | USL = CHU의 n항 연결 문법 (SECONDARY_AI 대응) | hypergraph_os · link_grammar · grammar_spec · mapping |
| `chu:workspace-link` | 네 저장소가 공유하는 작업환경 연결 계약 | contract · chu/chu_os/hswm/usl_repository |
| `chu:kernel-link` | CHU_OS 계획·커널 프로토타입과 CHU의 동역학 모델 | repository(CHU_OS) · plan · dynamics_model · prototype · theory_repository(CHU) |

`chu:*`·`hswm:*`·`usl:*` 파일 ID는 이 연결의 탐색 ID다. 기존 `connections/hswm/`의 `hswm:*` ID와 겹치지 않는다.
파일은 GitHub Contents API에서 고정 commit의 바이트를 받아 로컬 파일과 비교했고, SHA-256은
[bindings.json](../connections/chu/bindings.json)과 [조회 기록](../connections/chu/source-receipt.json)에 있다.
고정 commit(2026-11-21 재고정, 같은 날 CHU의 OS 경로 정리 뒤 다시 고정): CHU `0871ce0`, CHU_OS `61990a0`, HSWM `c3eccdb`, USL `40ab9c2`.
CHU는 이 정리로 `os/`·`plan/`을 제거했고 `chu:os-plan`·`chu:kernel-prototype`은 이미 CHU_OS에 결속돼 있어 결속 대상은 바뀌지 않았다.
USL `40ab9c2`는 관측 시점에 origin에 없어 USL 파일 2개는 로컬 Git 객체로만 대조했다. 나머지 9개는 GitHub contents API 바이트와 대조했다.
CHU_OS는 `feat/systemd-job-executor`의 판본이며 작업계획 파일이 자주 바뀌므로 `SELECTED_CONTENT_DRIFT`가 다시 날 수 있다.

## 이동·변경 시

[HSWM 연결](HSWM_CONNECTION.md#작업-폴더가-이동했을-때)과 같다. 폴더가 옮겨지면
[host.json](../connections/chu/host.json)의 `workspaces.{chu,chu_os,hswm,usl}`만 바꾼다. 내용이 바뀌면 예제가
`SELECTED_CONTENT_DRIFT`와 exit 2를 내며, 변경을 검토한 뒤 새 기준 snapshot·digest를 기록한다.
