# USL 기능 완전성 계약과 실행 순서

**USL을 완전하게 만드는 목표는, 선언한 지원 범위의 모든 기능·실패 상태·자원 한계에 대해 같은 후보 판본의 근거를 갖추는 것이다.** 모든 시스템·미래 입력에서 절대 결함이 없다는 증명은 별개의 주장이다. 현재 결과는 완전성을 향한 **SECONDARY_AI 제안과 검증 가능한 그래프**이며 제품 완료 선언이 아니다.

2026-11-03 기준 `1cb134b`의 원문을 고정했다. 최근 감사 6종의 수정은 `989276e`, `a68c46b`에 연결한다. 기존 23개 CP 작업과 C02/C03/C04, native P04/P07/P11/P12의 ID·원래 상태를 그대로 참조한다. 소스는 Git revision·경로·SHA-256으로, 개별 작업은 해당 JSON Pointer로 확인한다. 과거 계획을 현재 구현 상태로 덮어쓰지 않는다.

## 2026-11-09 B4 Linux 코어 인수 완료

구현 후보 `e62640a5687e49364140061632c699005c5df30e`에서 Node 22.23.4/24.20.0 각각
661개 회귀·실제 설치 패키지·Lean 4개 검사를 통과했다. Lean의 광범위한 import 읽기를
줄이고 timeout·취소 시 자식 프로세스까지 정리했다. 기존 30초 제한은 유지한다.
코어의 14개 인수 명세별 근거, 독립 RDF/SHACL·부정 검사와 고정 workload의 p50/p95
측정은 [검증 기록](../audit/README.md)에 있다. 초기 검증 명령이 다른 기본 toolchain을
선택한 실패도 보존하고, `lean/`에서 고정 4.33.1을 사용한 빌드·연동을 다시 확인했다.

완료 범위는 **B4의 Linux Node 22/24 코어 인수**다. 다른 OS·운영 부하·원격 서비스·
`symbols/portable/interchange/native/product` profile 전체 완료를 뜻하지 않는다.
아래 원래 계획 및 `functional_assurance.py status`의 NOT_READY/NOT_RUN은 당시 계획
snapshot이며 실행 결과를 자동 수집하는 출시 판정기가 아니다. 원래 native/CP 작업의
ID와 인수 조건은 유지한다. 후속 루프에서 CP03의 통합 bundle+sidecar SDK/CLI와 P04의
복원 후 owner profile CAS를 구현했다. CP05의 Linux 협력 잠금·프로세스 중단 복구도
구현했으며 실제 DB/FS snapshot owner·전원 차단·교차 OS 인수는 별도다. 최신 결과는
[감사 기록](../audit/README.md)을 따른다. 다음 새 구현은 고급 Git profile 및 P07/P11/P12다.

## 2026-11-06 구현 반영 — 당시 기록

C02 탐색·compact 옵션, C03 bounded stdin, C04 실제 설치 패키지 gate를 구현했다.
현재 작업 상태와 source pin은 [Core CLI 계획](CORE_CLI_PLAN.md) 및
[구현 영수증](../research/architecture/core-cli-c02-c04.receipt.json)에 연결한다.
최종 구현 `1523f27`에서 Node 22/24 각 657개 회귀와 설치 패키지 검사는 통과했다. Lean은 한 차례 4 PASS 이후 30초 timeout이 다시 재현되어 B4 전체 완료를 선언하지 않는다.
아래 2026-11-03/04의 계획 입력·NOT_RUN 인수 명세는 당시 계약으로 유지하며,
현재 구현 결과를 그 원문에 소급해서 덮어쓰지 않는다. CLI 작업 완료와 전체 제품의
`NOT_READY`는 서로 다른 범위다. 이번 실행의 상세 검증 결과는 [감사 기록](../audit/README.md)을 따른다.

## 어떤 범위에서 완전해질 것인가

기존 사용자 결정은 USL을 단순 바인딩 문법과 CLI로 두고 도메인 규칙을 애드온에 맡긴다. [원문과 경계](SYNTAX_CLI_GRAPH_ARCHITECTURE.md)를 유지한다. KG `sym:Concept:usl`은 조회 시 UID 충돌 없이 확인했지만, 2026-09-07의 정의와 “개발 예정” 설명이다. 현재 구현은 저장소 판본으로 판단하며 그 옛 설명을 최신 제품 상태로 쓰지 않는다.

| 범위 | 반드시 포함할 것 | 아직 필요한 것 |
|---|---|---|
| `core` | 정체성·n항 역할·원문 보존, 제한된 읽기, provenance, SDK/CLI/MCP의 문서화한 계약 | C02 옵션 동등성, C03 stdin, C04 실제 package bin gate, 동일 후보의 전체 qualification |
| `symbols` | core + 선택한 언어의 심볼 해석 | TypeScript부터 parser/index 판본·overload·rename·stale index를 실제 선언에 결속 |
| `portable` | core + 선택 OS/Git 상태의 복원 | CP01–07·12–14의 남은 orchestration, 장애·실기기·OS별 증거 |
| `interchange` | core + 선택한 표준 교환 profile | CP09–11·18–19의 데이터형·원문·역할·손실·외부 engine 계약 |
| `native` | core + 선택 owner 서비스 연동 | P04/P07/P11/P12 및 CP21/22의 정확한 owner 입력·수신·결과·대조 |
| `product` | 위 범위 전체 + 실제 종단 사용자 흐름 | CP23에서 동일 후보·배포 artifact·profile 조합으로 최종 인수 |

코어의 첫 qualification은 Linux + Node 22/24를 제안한다. 이것이 macOS/Windows를 완료 처리하거나 기존 이식성 계획을 없애지는 않는다. `portable`은 주장하는 OS와 장치에서 직접 검사해야 한다. `product`는 이 문서의 선언된 범위 전체이며 모든 W3C 표준이나 모든 언어를 포함한다는 뜻이 아니다. profile을 추가하거나 범위를 바꾸면 계약 판본과 필요한 근거도 갱신한다.

## 완료 조건: 테스트 개수 대신 닫아야 하는 의무

12개 요구에 **정상 인수와 적대적 인수를 각각 하나씩**, 총 24개 명세를 붙였다. 각 명세 안에 검사할 환경·상태 matrix가 있다. 이들은 현재 `NOT_RUN`이다. 과거 집중 테스트 통과는 관련 근거로 남지만 이번 후보의 통합 인수 결과를 대신하지 않는다.

출시 판정은 다음의 논리곱이어야 한다.

1. 지원하는 입력·표현·CLI/SDK/MCP 표면·OS/도구 판본·권한·예산을 고정한다.
2. 선택 profile의 모든 요구가 구현되고, 정상·경계·실패·중단 상태가 문서 계약과 일치한다.
3. 같은 후보 commit에서 필수 검사를 실제 실행한다. 누락·skip·timeout·flaky·stale은 해결되거나 명시적으로 지원 범위 밖이어야 한다. 선택했던 요구를 빼서 통과율을 올리면 안 된다.
4. 생산 코드와 다른 oracle, 입력 변이, metamorphic 검사로 검증기 자체의 허점을 검사한다. 코드 coverage나 테스트 개수만으로 의미 보존을 판단하지 않는다.
5. 설치된 패키지에서 사용자가 수행할 흐름을 실행한다. 원래 source tree와 개발용 tsx에 기대어 통과한 결과를 배포 인수로 대체하지 않는다.
6. 정해 둔 workload에서 bytes·p50/p95 latency·메모리·잔여 프로세스/연결을 측정하고 설정한 한도를 지킨다. 미측정 값에 임의 점수를 주지 않는다. 수치 예산은 1단계에서 workload와 함께 확정한다.
7. 결과와 원문·소스 pin·실행 환경을 묶는다. 코드/계약/환경이 바뀌면 영향받는 근거를 무효화하고 다시 검사한다.

관측 성공은 의미 진실성이나 접근권한을 증명하지 않는다. Git 작성/커밋 날짜도 Git에 기록된 값이다. 외부 효과의 exactly-once, 임의 OS crash 내구성, 모델 이해도·HSWM 학습 효과는 해당 owner의 별도 계약과 실험이 필요하다.

## 구현 순서와 선택 이유

| 순서 | 기존 작업 | 완료 시 얻는 것 |
|---|---|---|
| 1. baseline과 범위 | CP09·CP20의 현재 baseline 부분 | 현재 소스의 전체 검사·지원표·실패 목록을 확보한다. CP20 전체 완료를 뜻하지 않는다. 자원 부족으로 미실행된 전체 회귀를 먼저 분리해 해결한다. 실행 예산을 우회하지 않는다. |
| 2. 실제 사용 입구 | C04 → C02/C03, CP17/15/16 | 먼저 배포 bin을 검사해 개발 환경의 우연한 성공을 제거한다. 그 뒤 그래프 탐색 옵션과 bounded stdin을 완성해 코어의 사용 경로를 닫는다. C02/C03의 원래 선행 관계는 유지한다. |
| 3. 선택 기능 | CP08, CP01–14/18–19, native 작업 | 심볼·복원·표준 교환·owner 연동을 각 profile의 범위와 독립 oracle로 검증한다. CP08과 심볼 resolver는 동일 작업이라고 단정하지 않고 관련 범위를 연결했다. |
| 4. 조합 인수 | CP23 | 같은 candidate에서 전체 연결을 시험한다. 구성 요소별 PASS가 조합 전체의 PASS라는 가정을 없앤다. |

단계 사이의 선행 관계는 이번 실행 제안이다. `maps_to`는 해당 요구에 기여하는 작업을, `schedules`는 단계의 exit에서 선택한 작업 부분을 연결한다. 전체 package와의 동치나 전체 완료를 뜻하지 않는다. 예를 들어 CP20 전체는 CP11/CP18/CP19에 의존하므로 단계 1에서 CP20 전체가 끝났다고 처리하면 안 된다. 원래 의존성·조건부 의존성은 WorkReference metadata와 고정 원문에 보존하며 그 전체 dependency closure가 이 뷰에 포함됐다고 주장하지 않는다. 개별 작업의 owner 경계도 원래 계획을 따른다. 이 그래프는 기능을 자동 실행하거나 새 workflow engine을 추가하지 않는다.

## 핵심 작업의 구체적인 실행 계획 — 2026-11-04

입력 계약의 `coreExecution`을 추가했다. 구현 문맥은 `440ea90`의 package·CI·CLI·adapter·입력 reader 원문에 고정했으며, 기존 요구·작업·반례 ID를 재사용한다. 구현 담당은 `USL_CORE_MAINTAINER` 역할이다. 각 단위에 입력, 산출물, 변경 후보 파일, 실행 단계, 정상/적대적 완료 기준, 검사 명령, 중단 조건을 넣었다.

```mermaid
flowchart LR
  B0["B0 · baseline/범위"] --> B1["B1 · C04 배포 bin"]
  B1 --> B2["B2 · C02 adapt"]
  B1 --> B3["B3 · C03 stdin"]
  B2 --> B4["B4 · 최종 코어 인수"]
  B3 --> B4
```

C02와 C03 사이에는 직접 의존성을 만들지 않았다. 논리상 병행할 수 있지만 실제 쓰기는 checkout별 한 명, 무거운 작업은 기존 관리형 runner의 admission·동시 실행 제한을 따른다. 위 순서는 이번 구현 제안이며 기존 C/CP 작업의 원래 dependency를 대체하지 않는다.

| 단위 | 받는 것 → 내보낼 것 | 주요 변경 후보 | 작업 종료 기준 |
|---|---|---|---|
| **B0 baseline** | 현재 SHA·환경·검사 목록 → 지원표와 baseline 결과 | package/CI 설정은 우선 조회 | 현재 결과와 FAIL/NOT_RUN이 구분되고, 뒤 작업이 같은 기준으로 비교할 수 있다. CP09/CP20의 baseline 부분만 수행한다. |
| **B1 C04** | baseline → 설치된 패키지 gate | 새 `test/cli-package-bin.test.ts`, package script, CI, 시작 문서 | 원래 checkout 밖에서 bin·SDK·MCP가 동작하고 build 이후 CI 검사가 있다. |
| **B2 C02** | baseline·bin gate → adapt 동등성 구현 | `src/cli-adapter.ts`, 도움말, 새 parity 검사, CLI 문서 | query/delivery 옵션·native ID·역할·불완전 상태·compact budget이 공통 의미에서 source context와 일치한다. |
| **B3 C03** | baseline·bin gate → bounded stdin 구현 | 새 `src/cli-io.ts`, CLI entry, 도움말, 새 stdin 검사 | pure 명령에만 stdin을 허용하며 byte/UTF-8/중단·출처·출력 계약을 지킨다. |
| **B4 코어 인수** | B0/B1/B2/B3 결과 → 같은 후보의 통합 검증 묶음 | CI·실제 결과가 연결될 문서 | 최종 조합 SHA에서 코어 14개 인수 명세의 증거가 갖춰진다. 다른 브랜치의 개별 PASS를 합산하지 않는다. |

**B1에서 검사할 것:** build → pack → 격리 consumer에 로컬 설치 → 실제 bin의 help/check/context → 공개 SDK exports → fixture MCP 초기화. 테스트 harness가 tsx를 쓰더라도 검사 대상 설치 bin은 tsx나 원래 source tree에 의존하면 안 된다. 잘못된 shebang, 누락된 dist/export, cwd 의존, stdout 오염, 잘못된 exit를 반례로 둔다. 현재 없는 검사 파일과 script는 계획이며 실행했다고 기록하지 않는다.

**B2에서 구현할 것:** max-hops/max-links/max-visits/via, compact max-bytes/known-context/stats를 기존 SDK로 전달한다. max-resources의 host policy와 query 한도를 구분하고 기존 상한을 넓히지 않는다. property/resource/federation의 native ID와 선택 profile을 보존한다. malformed 옵션은 읽기 전에 거부하고 stats는 stderr로 보낸다.

**B3에서 구현할 것:** check/compile/context의 `--source -`만 지원한다. parser 전에 source byte 한도를 적용하고 UTF-8 손상을 조용히 보정하지 않는다. stdin source label·digest와 stdout/exit를 유지한다. EOF가 오지 않는 입력의 deadline/취소·정리 계약도 명시한다. file/stdin의 공통 허용 입력에서 의미를 비교하되 file 경로 호환성 변경은 별도 검토한다.

**B4에서 확인할 것:** C02/C03를 합친 최종 candidate에서 pack/install과 전체 코어 회귀를 다시 수행한다. Node 22/24의 실제 결과, source/descriptor pin, 도구 판본, 실행 명령, 실패·skip·미실행 상태와 비용을 묶는다. CP20/CP23의 코어 기여 부분이며 해당 package 전체 또는 `product` profile 완료를 뜻하지 않는다.

실행 단위별 제안 중단 한도는 B0/B4 1,200초, B1/B2/B3 900초, scratch 1 GiB, 단위당 동시 job 1개다. **예상 소요 시간이나 성능 측정값이 아니다.** 실행 시 admission과 환경을 다시 확인하고 한도를 넘으면 HOLD/재계획한다. 원천 pin이 바뀌거나 필수 입력·검사가 실패하면 후속 완료 근거로 넘기지 않는다.

### 입력·출력과 계획 상태를 검사하는 방법

5개 `PlannedArtifact`는 내용 계약이며 아직 `NOT_PRODUCED`다. 각각 생산자가 정확히 하나여야 한다. 입력 산출물의 생산자가 선행 단위가 아니거나, 최종 인수가 C03 결과 등을 누락하거나, 단위 의존성이 순환하면 계획 검증이 실패한다. 실행 단위는 `PLANNED`, 전체 실행은 `NOT_RUN`을 유지한다.

새 관계는 `has_execution`(Plan→ExecutionPlan), `execution_request`(ExecutionPlan→UserStatement), `execution_profile`(ExecutionPlan→Profile), `has_unit`(ExecutionPlan→ExecutionUnit), `unit_depends_on`(Unit→Unit), `unit_input/output`(Unit→PlannedArtifact), `unit_source/work/requirement/case`(Unit→Source/WorkReference/Requirement/AcceptanceCase)다. 각 관계는 이름 있는 역할을 하나씩 가지며, 산출물 선언을 실제 생성 사실로 읽지 않는다. 원래 사용자 요청은 보존하고 이번 요청을 별도 원문 노드로 연결했다.

```sh
python3 -B scripts/functional_assurance.py work-plan
```

이 명령은 의존성 순서만 출력한다. `EXISTING`/`PLANNED`로 구분한 검사 recipe를 자동 실행하지 않으며, `CHECK_AT_EXECUTION`은 runner 가용성이나 실행 승인을 확인했다는 뜻이 아니다.

## 그래프가 표현하는 것

```mermaid
flowchart LR
  U[사용자 요청] --> P[기능 완전성 제안]
  P --> S[지원 profile]
  S --> R[요구사항]
  R --> W[기존 C · CP · native 작업 참조]
  R --> T[정상 · 적대적 인수 명세]
  F[재현한 결함] --> R
  F --> C[수정 커밋 · 작성/커밋 시각]
  F --> E[소스 · 회귀 테스트 · 감사 기록]
  W --> E
  E --> C
```

그림의 화살표는 읽는 방향이다. 저장된 관계는 아래 domain/range와 named role을 따른다. 각 link는 두 역할을 정확히 하나씩 가지며, 의미를 뒤집어 탐색해도 원래 역할을 바꾸지 않는다. 모든 그래프에 DAG를 강제하지 않고 profile 상속과 단계 의존에만 순환을 금지한다.

| 관계 | domain → range | 역할 |
|---|---|---|
| `has_profile` / `requires` | Plan → Profile / Profile → Requirement | plan/profile, profile/requirement |
| `extends` | Profile → Profile | profile/prerequisite |
| `maps_to` / `has_case` | Requirement → WorkReference / AcceptanceCase | requirement/work, requirement/case |
| `based_on` | Requirement → Source | requirement/source |
| `documents` / `fixed_by` / `supported_by` | Finding → Requirement / Commit / Source | finding/requirement, finding/commit, finding/source |
| `references` / `source_revision` | WorkReference → Source / Source → Commit | work/source, source/commit |
| `has_stage` / `depends_on` / `schedules` | Plan → Stage / Stage → Stage / WorkReference | plan/stage, stage/prerequisite, stage/work |
| `responds_to` / `about` / `uses_standard` / `asks` | Plan → UserStatement / ConceptReference / StandardReference / CompetencyQuestion | plan/statement, plan/subject, plan/standard, plan/question |

`urn:usl:functional-assurance:`는 프로젝트 고유 어휘다. 교환은 [JSON-LD 1.1](https://www.w3.org/TR/json-ld11/), 출처는 [PROV-O](https://www.w3.org/TR/prov-o/)의 Entity/Activity/Agent·파생 관계, 제약 검사는 [SHACL](https://www.w3.org/TR/shacl/)을 사용한다. 표준 어휘를 빌려 자체 모델 전체를 W3C 인증 모델이라고 부르지 않는다. `prov:wasGeneratedBy`는 이번 계획 projection에만 붙이고 사용자 원문이나 과거 커밋을 이번 실행이 생성했다고 표현하지 않는다.

## 파일과 실제 조회

원천은 [functional-assurance.json](../research/completion-plan/functional-assurance.json) 하나다. [컴파일러/검증기](../scripts/functional_assurance.py)가 기존 `usl-resource-graph/v1`, 닫힌 role profile, JSON-LD를 만든다. [SHACL](../schemas/completion-plan/functional-assurance.shacl.ttl)과 [회귀 검사](../scripts/test_functional_assurance.py)는 따로 검증한다. 새 DB나 KG writer는 추가하지 않았다.

이 파일들의 독자는 다음 구현 담당자와 CI다. 기존 2026-10-04 계획은 현재 결함·profile별 완료 의무를 표현하지 않으므로 **그 원문을 고치지 않는 작은 추가 계약**으로 연결했다. 그래프/JSON-LD/profile은 재생성 가능하므로 Git에서 제외하고 원천·코드·shape만 보존한다.

```sh
python3 -B scripts/functional_assurance.py build
python3 -B scripts/functional_assurance.py check
python3 -B scripts/functional_assurance.py status --profile core
python3 -B scripts/functional_assurance.py status --profile product
python3 -B scripts/functional_assurance.py work-plan
python3 -B scripts/test_functional_assurance.py
uv run --offline --no-project --with-requirements scripts/requirements-standards.txt \
  python3 -B scripts/functional_assurance.py validate
```

`build/check/validate`의 PASS는 **계획·변환·구조 검증 PASS**다. 제품 인수 실행기가 아니다. `status`는 코어의 14개, product의 24개 미실행 명세를 `NOT_READY`로 출력한다. 향후 qualification 실행·증거 연결은 CP20/CP23의 구현 사항이며, 계획 파일의 `NOT_RUN`을 그냥 PASS로 바꾸면 현재 검증기가 거부한다.

```sh
node dist/src/cli.js adapt --format resource-graph \
  --graph research/completion-plan/functional.core.graph.json \
  --profile research/completion-plan/functional.profile.json \
  --namespace usl.functional.assurance --operation context \
  --focus urn:usl:functional-assurance:profile:core --target task:C02 --compact
```

`functional.core.graph.json`은 현재 CLI 입력 예산에 맞춘 코어 작업 뷰다. 선택한 자원의 원래 metadata·ID와 그 사이의 모든 link를 그대로 보존한다. 전체 표준 검증은 `functional.graph.json`/`functional.jsonld`에 수행하고, 작은 뷰는 코어 계획 조회에 사용한다. 전체 그래프를 읽을 때 SDK의 descriptor 표현과 명시적 예산을 사용한다. 뷰 자체가 전체 profile 집합을 담았다고 해석하지 않는다.

위 명령에서 `--focus urn:usl:functional-assurance:core-execution:v1 --target task:C04`를 사용하면 실행 계획에서 C04까지 조회할 수 있다.

확인할 질문은 “core를 막는 요구는 무엇인가?”, “C02/C03/C04 원래 작업과 완료 조건은 무엇인가?”, “Git 결함 3종의 수정 SHA·날짜·반례는 무엇인가?”, “focused PASS가 전체 완료로 승격되는가?”다. 검증기는 실제 USL adapter/탐색, RDF의 정확한 관계 tuple과 SPARQL 질의, source pin·role reversal·scope 축소·authority 승격·날짜의 출처를 검사한다. CI에도 재생성·원천 일치·부정 검사를 연결했다.

다음 작업은 단계 1의 같은 후보 전체 baseline과 지원표 확정이며, 첫 코어 구현은 C04의 실제 package bin gate다. 이 계획을 만들었다는 사실로 C02–C04나 native 잔여 작업의 완료 상태는 바뀌지 않는다.
