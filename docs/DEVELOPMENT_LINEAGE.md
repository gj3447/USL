# USL 개발 변천사와 남은 작업

기존 그래프는 CP03 작업 상태 복원·재연결 제안의 인수 근거까지 갖고 있다. 이번 뷰는 흩어진 계획·실행 기록을 Git 이력과 연결한다. **철학적 HSWM 최적화 정도와 특정 HSWM 소프트웨어의 실행 준비는 별도 평가다.** live HSWM 실행·학습 미입증을 철학적 HSWM 점수 0으로 해석하지 않는다.

기준 Git `47bbb23e144dc45e8c10ebc7187660416f958806`, 기록일 2026-12-09. 이 기준에서 도달 가능한 **278개 커밋과 부모 관계 전체**, AI가 선정한 **101개 주요 단계**, 기존 **23개 CP 작업**, **10개 세부 작업 명세**, **6개 HSWM 연결 평가**를 담았다.

Git 메시지는 저장소 기록이고 단계 분류는 SECONDARY_AI다. 사용자 원문은 별도 UserStatement이며, 연결이나 분류가 canon·권한·실행 성공을 만들지 않는다. 아래 전체 파일 색인은 기준 revision의 저장소 범위이며 비공개·ignored 파일, 외부 저장소 원문, 기록되지 않은 대화·실행은 포함하지 않는다.

## 이전 작업의 기록 마감

당시 내용 판정 기준은 `4ca0affbc20c5234915f2e3a5114daa190ccc4de`다. 후속 실행 결과는 [검증 기록](../audit/README.md)에서 확인한다.

### 범위 내 산출물

- Linux 선택 Git 상태·복원·owner 바인딩 및 scoped snapshot/recovery
- CP08 fragment·CP10 domain 교환·CP11 canonical digest
- CP12 revision merge·CP13 retention·CP14 owner 대조의 bounded 계약
- CP18 query/validation/inference/update와 P1/P2/P4 및 EXISTS 후속 수정
- CP19 SKOS·DQV/DCAT/VoID의 명시된 부분 검사와 registry revision 9 (104 definitions, 74 active IDs)
- loop-guide와 test/loop-tools 조건부 문맥 선택
- CP20 실행 기반 74개 판정: bounded PASS 27·fixture 위임 PASS 7·HOLD 3·미지원 3·미확립 34

### 검증 근거와 한계

- 38002ed Node 24 전체: 1,132 중 1,131 PASS / stale native pin 1 FAIL; 실패 보존
- 04a9962: native 162 PASS 및 projection/RDF/SHACL 후속 PASS; 이후 전체 회귀 재실행 아님
- fc6f901: 현재 source 공학 반례 25 PASS
- CP18 설치 gate PASS는 29b16c4 소스의 기록; 그 이후 모든 변경의 설치 검증이 아님
- Node 22 최신 전체·교차 OS·실기기·live outcome·owner 적용은 미실행 또는 별도 조건
- 4ca0aff 기록: source 369e03c의 repository suite 225 PASS; 독립 적합성은 모든 항목 NOT_ESTABLISHED

### 남은 구현·검증

- CP04 고급 profile 잔여(stash/reflog·진행 중 명령·native owner activation 등)
- CP05 실제 DB/FS snapshot·전원 차단 인수
- CP19 일반 어휘 mapping 및 미지원 CSVW/R2RML/RML/LDP의 owner/engine 연결
- CP20 공식/독립 suite와 74개 범위 판정의 HOLD 3건의 실제 검사 연결·공식 suite/출처 보강
- CP23 최신 통합 release evidence; P3 CPU floor/P5 no-op owner 정책/P6 독립 oracle 확대

### 외부 조건

- CP06 실제 macOS/Windows runner
- CP07 독립 두 기기
- CP21 owner 제공 실제 운영 outcome
- CP22 범위·만료·철회가 있는 owner 승인/접근·적용·rollback

사용자의 기록·마무리 요청에 따라 이 세션의 구현 루프를 종료한다. 미완료를 완료로 승격하지 않는다.

재개할 경우: CP20 HOLD 3건의 검사 연결과 공식/독립 suite 근거를 국소 확인하고 필요한 구현만 선택한다.

커밋 노드는 전체 Git object ID·tree·부모·제목과 `authoredAt`(작성자 시각), `committedAt`(커미터 시각)을 시간대와 함께 보존한다. `git://github.com/gj3447/USL@<전체 커밋 ID>`는 커밋을, 뒤에 `:파일경로`를 붙이면 해당 판본의 파일을 가리킨다. Source → Commit의 `source_revision` 관계로 파일과 커밋을 탐색한다. Git의 replace overlay를 배제한 원래 객체를 기준으로 수집한다.

두 시각은 Git 객체에 기록된 값이며 작성자가 지정할 수 있다. 실제 작업 시각·서버 수신 시각·서명된 타임스탬프를 증명하지 않는다. 일반 resolver 응답의 `resolvedAt`은 조회 시각이다. 커밋 시각은 이 이력 그래프/`inventory.json`의 metadata로 별도 조회한다. 범용 Git metadata 조회 명령이 자동 추가된 것은 아니다.

## 최신 저장소 내용과 개별 그래프

기준 revision의 추적 파일 **1072개 전부**를 경로·Git object·mode·bytes·SHA-256으로 연결했다. **23개 USL resource graph**의 native resource/meaning/link ID 전체와 **121개 작업 참조**를 `research/development-lineage/inventory.json` (inventory; 재생성)에 보존한다. 모든 파일은 섹션 → Source → Commit으로 탐색하고, 개별 그래프는 Snapshot → GraphDocument → WorkReference로 탐색한다.

파일 색인은 모든 문장을 의미 관계로 자동 분해했다는 뜻이 아니다. 실제 의미·역할·출처는 연결된 원본 그래프에 유지한다. 동일한 native ID가 여러 문서에 있어도 합치지 않으며 `graphPath + nativeId + selector`로 정확한 원문을 가리킨다. 과거 계획의 PLANNED와 후속 구현의 IMPLEMENTED_BOUNDED/VERIFIED를 모두 보존한다. 아래 상태는 해당 원문 선언이며 이번 실행의 검증 결과가 아니다.

| 저장소 영역 | 추적 파일 |
|---|---:|
| `.github` | 4 |
| `agent-rules` | 1 |
| `archive` | 25 |
| `audit` | 85 |
| `connections` | 20 |
| `docs` | 91 |
| `examples` | 71 |
| `lean` | 15 |
| `licenses` | 5 |
| `observations` | 20 |
| `repository-root` | 16 |
| `research` | 292 |
| `schemas` | 32 |
| `scripts` | 87 |
| `skills` | 5 |
| `src` | 120 |
| `test` | 183 |

| 원본 그래프 | 자원 / 연결 | 작업 참조 |
|---|---:|---:|
| [connections/chu/graph.json](../connections/chu/graph.json) | 15 / 5 | 0 |
| [connections/hswm/graph.json](../connections/hswm/graph.json) | 8 / 3 | 0 |
| [connections/omc-internet/graph.json](../connections/omc-internet/graph.json) | 22 / 26 | 5 |
| [examples/fixtures/addon-binding.json](../examples/fixtures/addon-binding.json) | 5 / 1 | 0 |
| [examples/fixtures/resource-graph.json](../examples/fixtures/resource-graph.json) | 14 / 4 | 0 |
| [examples/fixtures/rule-policy/graph.json](../examples/fixtures/rule-policy/graph.json) | 7 / 3 | 0 |
| [research/agent-context/research.graph.json](../research/agent-context/research.graph.json) | 29 / 19 | 0 |
| [research/architecture/syntax-cli.graph.json](../research/architecture/syntax-cli.graph.json) | 97 / 92 | 7 |
| [research/completion-plan/graph.json](../research/completion-plan/graph.json) | 329 / 968 | 37 |
| [research/context-remediation/graph.json](../research/context-remediation/graph.json) | 33 / 31 | 0 |
| [research/development-plan/graph.json](../research/development-plan/graph.json) | 165 / 413 | 14 |
| [research/ecosystem-completion/plan.graph.json](../research/ecosystem-completion/plan.graph.json) | 43 / 56 | 9 |
| [research/engineering/binding-progress.graph.json](../research/engineering/binding-progress.graph.json) | 30 / 28 | 3 |
| [research/engineering/current-state.graph.json](../research/engineering/current-state.graph.json) | 59 / 59 | 6 |
| [research/engineering/graph.json](../research/engineering/graph.json) | 271 / 241 | 0 |
| [research/graph-engine-adapter/defect-graph.json](../research/graph-engine-adapter/defect-graph.json) | 33 / 34 | 0 |
| [research/native-development/graph.json](../research/native-development/graph.json) | 107 / 206 | 12 |
| [research/native-development/implementation/graph.json](../research/native-development/implementation/graph.json) | 86 / 106 | 12 |
| [research/portability-plan/graph.json](../research/portability-plan/graph.json) | 82 / 105 | 7 |
| [research/portability-research/graph.json](../research/portability-research/graph.json) | 112 / 197 | 7 |
| [research/rule-policy/graph.json](../research/rule-policy/graph.json) | 28 / 20 | 1 |
| [research/rule-weight-evidence/graph.json](../research/rule-weight-evidence/graph.json) | 56 / 40 | 1 |
| [research/standards-coverage/graph.json](../research/standards-coverage/graph.json) | 177 / 268 | 0 |

### 최근 작업 상태

| 원본 그래프 | native 작업 ID | 선언된 상태 |
|---|---|---|
| `research/architecture/syntax-cli.graph.json` | `task:P01` | `COMPLETED` |
| `research/architecture/syntax-cli.graph.json` | `task:P02` | `COMPLETED` |
| `research/architecture/syntax-cli.graph.json` | `task:P03` | `COMPLETED` |
| `research/architecture/syntax-cli.graph.json` | `task:C01` | `COMPLETED` |
| `research/architecture/syntax-cli.graph.json` | `task:C02` | `COMPLETED` |
| `research/architecture/syntax-cli.graph.json` | `task:C03` | `COMPLETED` |
| `research/architecture/syntax-cli.graph.json` | `task:C04` | `COMPLETED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T01` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T02` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T03` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T04` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T05` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T06` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T07` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T08` | `VERIFIED` |
| `research/ecosystem-completion/plan.graph.json` | `urn:usl:ecosystem-completion:workitem:T09` | `VERIFIED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P01` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P02` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P03` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P05` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P06` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P08` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P09` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P10` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P04` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P07` | `IMPLEMENTED_BOUNDED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P11` | `PLANNED` |
| `research/native-development/implementation/graph.json` | `urn:usl:native-implementation:work:P12` | `PLANNED` |

Native의 P04/P07/P11/P12는 원문에서 PLANNED다. CLI C02/C03/C04의 현재 완료 상태와 검증 판본은 위 작업 표와 [Core CLI 기록](CORE_CLI_PLAN.md)을 따른다. 생태계 T01–T09의 VERIFIED는 각 원문이 제한한 실행 범위다. CP 잔여 작업과 이들 작업은 서로 다른 범위이며 한쪽의 완료를 다른 쪽에 자동 적용하지 않는다. 과거 native 계획의 DGX 미실행 선언은 이후 DGX 검증 근거를 대체하지 않는다. 최신 근거는 [native 구현](NATIVE_IMPLEMENTATION.md)과 [생태계 통합](ECOSYSTEM_INTEGRATION.md)을 함께 따라간다.

### 갱신과 최신성 검사

`--check`는 고정 revision의 재현성만 검사한다. `--check-current`는 HEAD·index·작업 트리·미추적 파일까지 대조해 새 내용이나 변경·삭제가 있으면 STALE로 실패한다. 이 뷰를 만드는 정확한 입력/생성물 경로만 자기 참조 예외다. 입력은 별도 `projectionInputs`에 현재 bytes digest를 보존하고 생성물은 재생성 일치를 검사한다. 커밋 이후 이력 변경만 있어도 파일 내용이 같으면 같은 내용 범위이며, 추가 커밋 수를 출력한다.

```sh
python3 -B scripts/build-development-lineage.py --check-current
python3 -B scripts/test_lineage_coverage.py
```

## 철학적 HSWM과 소프트웨어 구현

철학적 HSWM을 주어진 범위·목적·제약에서 CHU 구성의 최적화 정도로 해석한다. 특정 HSWM 소프트웨어는 그 관점에서 평가할 후보이며 정의나 자동 만점 기준이 아니다.

사용자는 주어진 범위에서 CHU가 최대로 최적화된 정도를 HSWM 수치로 볼 수 있다고 설명했다. 이어 현재 HSWM 소프트웨어는 미약하며 표준 그래프 엔지니어링의 HSWM 정도가 더 높을 수도 있다고 평가했다. 두 발화는 [결정 기록](DECISIONS.md)과 catalog의 `philosophy.userStatements`에 원문으로 보존했다. **사용자가 제시한 철학적 방향·평가와, 실제 비교 측정 결과는 구분한다.**

현재 HSWM 소프트웨어를 만점의 정의나 유일한 구현으로 두지 않는다. 표준 그래프 기술을 조합한 구성도 같은 목적·제약에서 더 좋은 결과를 낼 수 있다. 이는 비교 가능한 가설이며 이번 작업이 특정 구현의 우위를 입증한 것은 아니다. 규격 문서나 기술 계열 자체를 실행 가능한 후보와 동일시하지 않고 각각 구체적 구성·revision을 선택해야 한다.

평가 초안의 목적: USL 개발 근거와 작업환경 자원을 정확히 연결·탐색·이동하고 결과를 이용해 더 나은 구성을 선택한다. 범위: USL의 선택된 자원·바인딩·개발 근거 그래프; CHU 전체나 일반 지능의 절대 척도가 아니다.

| 제안한 평가 축 | 측정할 내용 | 근거를 제공할 기존 작업 |
|---|---|---|
| 목적 적합성 | 동일한 실제 작업에서 요구사항을 만족한 비율과 실패 유형을 분리한다. | package:CP07, package:CP23 |
| 의미·출처 보존 | ID·역할·맥락·원문 pin·변환 손실을 검사한다. 필수 의미 보존 위반은 집계 전 자격 조건으로 다룬다. | package:CP09, package:CP10, package:CP20 |
| 탐색·판단 품질 | 정답과 근거가 지정된 질의에서 실제 target 도달·근거 지지·잘못된 연결을 측정한다. 노드·링크 수 자체를 점수로 쓰지 않는다. | package:CP08, package:CP15 |
| 이동·변화에 대한 강건성 | 선택 profile에서 이동·worktree 분기·원본 부재·손상 이후 의미와 작업 상태가 보존되는지를 측정한다. | package:CP03, package:CP04, package:CP05, package:CP06, package:CP07 |
| 결과에 근거한 개선 | 작업 결과로 구성을 바꿨을 때 baseline·holdout·replay 대비 개선되는지를 평가한다. 수동 또는 자동이라는 이름만으로 우열을 정하지 않는다. | package:CP21, package:CP22 |
| 제약 안에서의 자원 효율 | 동일 정확도·지원 범위·예산 아래 시간·메모리·bytes·실제 비용을 각각 측정한다. token 추정과 실제 청구는 분리한다. | package:CP07, package:CP17 |

위 여섯 축과 측정 방법은 SECONDARY_AI 설계 제안이다. 철학 전체의 완성된 수학적 정의나 사용자가 지정한 가중치가 아니다. 먼저 축별 결과를 보존하고, 숫자 하나로 집계하려면 정규화·가중치·집계 규칙과 선택 주체를 명시한다. 이 평가 가중치를 HSWM의 canonical W와 자동으로 동일시하지 않는다.

수치 비교 전에 고정할 항목:

- 목적·scope·제약·평가 profile version
- 비교할 실행 가능한 구성과 각각의 revision·artifact digest
- 같은 workload·입력 digest·환경·예산
- 측정법·오류 처리·측정 시각·raw 결과와 evidence pin
- 정규화·집계 방식·가중치 및 선택 주체
- 반복 측정의 변동성과 평가 한계

필수 의미·출처·owner 범위 제약 위반은 다른 축의 높은 값으로 상쇄하지 않는다. 같은 조건의 유한 시험으로 해당 작업 범위에서의 우위는 평가할 수 있지만, 관측된 최고값을 CHU 전체의 전역 최적점이라고 부르지 않는다.

현재 두 후보의 점수는 **null / NOT_MEASURED**, 우위는 **UNDETERMINED**, 최적성은 **NOT_PROVEN**이다. workload·구성 revision·측정법·정규화·가중치가 아직 정해지지 않았기 때문이다. HSWM 프로그램에 연결되지 않았거나 `NOT_READY`라는 이유만으로 0점을 부여하지 않는다. 노드 수·표준 이름·HSWM이라는 명칭에도 자동 가산점을 주지 않는다.

`research/development-lineage/philosophy.graph.json` (철학적 평가 뷰; 재생성)에서 두 후보와 비교 가설을 기존 USL로 조회한다:

```sh
npm run usl -- adapt --format resource-graph --graph research/development-lineage/philosophy.graph.json --profile research/development-lineage/profile.json --namespace usl.development.lineage --operation context --focus evaluation:hswm-philosophy:usl-v1 --target comparison:hswm-philosophy:standards-vs-software --compact
```

새 평가 엔진이나 학습기를 만든 것은 아니다. USL은 기준·대상·맥락·원문·측정 근거의 연결을 보존하고, 실제 측정과 최적화는 선택한 소비자 프로그램이 수행하는 기존 경계를 유지한다. 기존 CP 개발 순서도 이 관점으로 평가하되 새 점수 체계가 완성될 때까지 개발을 중단하지 않는다.

## 연결 구조

```mermaid
flowchart LR
  Requirement[기존 요구사항] --> Task[원래 과제] --> Package[기존 CP 작업]
  Package --> Remaining[세부 잔여 작업과 NOT_RUN 인수 조건]
  Milestone[주요 개발 단계] --> Package
  Milestone --> Commit[Git 커밋과 부모]
  Milestone --> Source[revision과 digest가 고정된 원문]
  Assessment[현재 범위 평가] --> Package
  Assessment --> Run[과거 검증 실행] --> Test[개별 테스트] --> Acceptance[기존 인수 조건]
  Run --> Commit
  Run --> Source
  HSWM[HSWM 연결 수준 평가] --> Source
```

그림은 읽기 순서다. 실제 관계 방향·역할·타입·필수 cardinality는 `research/development-lineage/profile.json` (profile; 재생성)에 명시했다. 각 관계는 두 역할을 정확히 하나씩 갖는다. `parent`는 자식→부모, 의존 관계는 후속→선행이다. Git 부모 관계와 개별 의존 관계에만 비순환 검사를 적용하며, 그래프 전체에 DAG를 강제하지 않는다.

## 기존 CP 계획의 잔여 작업

기존 [CP01–CP23 계획](COMPLETION_PLAN.md)을 대체하거나 범위를 줄이지 않는다. 아래는 CP 범위의 우선순위이며 위 native·CLI·생태계 작업과 함께 확인한다. CP08–20 등의 메모리 anchor·표준 교환·다기기 revision·CLI 호환성도 원래 ID와 의존성·인수 조건 그대로 연결되어 있다.

| 세부 작업 | 원래 작업 | 선행 | 완료 조건 / 반드시 거부할 경우 |
|---|---|---|---|
| `coordinated-export` · 미커밋 작업 상태와 base Git bundle 통합 내보내기 | package:CP03 | 없음 | 별도 clean checkout 준비 없이 동일 owner/repo/HEAD/ref의 bundle+sidecar를 한 결과로 생성하고 기존 CP03 importer로 원본 제거 후 복원한다. / 수집 중 HEAD/index/파일이 바뀌거나 budget을 넘으면 성공 artifact를 게시하지 않는다. 원자 snapshot이라고 주장하지 않는다. |
| `state-cli` · 통합 export·state import·검증을 CLI와 package surface로 제공 | package:CP03 | coordinated-export | build된 package에서 문서의 export→복원→검증 명령을 실행하고 staged/working/untracked를 구분한다. / 잘못된 옵션·pin·owner·기존 목적지·권한 없는 입력을 거부하고 기존 파일을 보존한다. |
| `binding-registration` · 복원 제안의 명시적 로컬 바인딩 등록 흐름 | package:CP02 | state-cli | owner가 선택한 로컬 registry만 갱신하고 stable ID·역할·선택하지 않은 표현을 보존하며 적용 전후 조회로 확인한다. / 오래된 restore 검증·충돌 workspace·잘못된 revision은 적용을 거부한다. 자동 원격 등록·접근 권한 승격은 없다. |
| `git-profiles` · 고급 Git 상태와 제외 데이터의 profile별 지원표 | package:CP04 | 없음 | symlink/submodule/LFS/alternates/partial/sparse 및 진행 중 작업·stash/reflog/ignored/empty-directory를 지원·별도 의존·의도적 제외로 나누고 각 지원 profile에 실제 왕복 근거를 붙인다. / 미포함 데이터가 있는데 full workspace/self-contained로 성공 표시하지 않는다. |
| `snapshot-crash` · 일관성·중단·재시작 복구 계약 | package:CP05 | coordinated-export | source 일관성 방법을 명시하고 게시 전후 강제 종료에서 부분 결과 식별·자기 소유 staging 정리·재시작 동작을 검사한다. / 프로세스 실패 처리만으로 원자 snapshot이나 crash durability를 PASS로 처리하지 않는다. |
| `platform-matrix` · Linux·macOS·Windows 실제 실행 증거 | package:CP06 | 없음 | 대소문자·Unicode·실행 비트·경로·Git object format 차이를 지원 OS별 실제 runner에서 측정한다. / 미실행 OS는 NOT_RUN으로 남기며 Linux 성공을 복제하지 않는다. |
| `device-roundtrip` · 실기기 왕복 이동·원본 부재·규모 예산 | package:CP07 | binding-registration, git-profiles, snapshot-crash, platform-matrix | 서로 다른 두 장치에서 선택 profile의 export→복원→바인딩 조회와 원본 부재 시나리오를 실행하고 시간·메모리·크기를 기록한다. / 같은 호스트 임시 디렉터리 이동을 실기기 인수로 간주하지 않는다. |
| `operational-outcomes` · 실제 운영 outcome 기반 W 후보 검토 | package:CP21 | 없음 | owner가 제공한 versioned 실제 outcome에서 baseline/holdout/replay를 비교하고 근거와 맥락·제안을 연결한다. / 합성 fixture 결과를 metahumotonic_dashboard나 live HSWM 개선으로 승격하지 않는다. |
| `owner-application` · HSWM 현재 접근·검토·적용·rollback 근거 | package:CP22 | operational-outcomes | 기존 owner workflow에서 선택 자원 등록·수신자·범위·만료·철회·허가된 도달성·검토 결정·적용 및 rollback을 별도 기록한다. / 이 그래프나 바인딩만으로 접근·실행·학습 권한을 생성하지 않는다. 복원 outcome을 쓰면 CP14 대조가 선행한다. |
| `standards-conformance` · 74개 profile 판정·독립 suite·미확립 범위 기록 | package:CP20 | 없음 | 현재 validator의 결과를 실제 실행/출처에 연결하고 지원·부분·위임·미지원·미확립을 각각 유지한다. / 구조 검사나 validator 구현만으로 domain conformance 또는 FULL_SUPPORT를 선언하지 않는다. |

현재 다음 작업은 **standards-conformance**다. 각 CP 의존 조건을 유지하며, 실제 HSWM 접근·실행·적용은 owner workflow의 별도 범위다.

위 세부 명세의 PLANNED / NOT_RUN은 원래 계획 상태로 보존한다. 현재 구현·실행 결과는 [감사 기록](../audit/README.md)과 [native 구현](NATIVE_IMPLEMENTATION.md)을 함께 확인한다. 이 계획 노드 수를 현재 미완료 개수로 집계하지 않는다. CP의 `NO_NEW_ACCEPTANCE_IMPORTED`는 기존 CP 인수 그래프에 추가 실행 근거를 가져오지 않았다는 뜻이며, 실패·미구현을 새로 전수 확인했다는 뜻이 아니다.

## 개발 변천사

아래는 주요 변화만 추린 해설이다. 중간 수정·근거 갱신을 포함한 전체 커밋과 정확한 부모는 `research/development-lineage/inventory.json` (inventory; 재생성)에 있다. GitHub 게시 여부는 확인하지 않았으며 모든 source hash는 로컬 Git 객체의 파일 바이트로 검사한다.

| 주요 단계 | Git revision | 원문 경로 (해당 revision) |
|---|---|---|
| Git 정체성과 초기 USL 기록 | `1b2ab8bf94b9` | `README.md` |
| 문법·어댑터 통합과 Lean 연결 | `6a9834704d59` | `docs/DECISIONS.md` |
| Lean 그래프·읽기 범위 계약 증명 | `250b493308f4` | `docs/LEAN4_INTEGRATION.md` |
| 공학 계약과 적대적 검증 그래프 | `85c41d7d6228` | `research/engineering/graph.json` |
| SDK·CLI·MCP capability 발견 | `3c2c810d52bc` | `docs/CAPABILITY_CATALOG.md` |
| portable resource bindings와 그래프 CLI | `01239ca94aba` | `docs/RESOURCE_BINDINGS.md` |
| 바인딩 관측과 작업 기록 대조 | `aaca7c4d9089` | `docs/BINDING_OPERATIONS.md` |
| 선택 HSWM 자료 연결 | `ee0af92f6a9f` | `connections/hswm/source-receipt.json` |
| 단순 바인딩과 상위 CLI 프로그램으로 범위 명확화 | `ae5210b1ec14` | `docs/DECISIONS.md` |
| CLI 도움말 C01 검증 기록 | `0b90a37d6196` | `research/architecture/core-cli-c01.receipt.json` |
| 공유 KG 최신 근거 안내 draft | `20aa6ac1f137` | `research/architecture/kg-bridge.publication.json` |
| 선택형 규칙 강제 수준과 soft weight | `bb3f58e24908` | `docs/RULE_POLICY.md` |
| 맥락·outcome·W 변경 제안 연결 | `05d4c68de0f4` | `docs/RULE_WEIGHT_EVIDENCE.md` |
| 오프라인 학습기 검토와 replay | `fa6b6d382fbb` | `research/rule-weight-evidence/learner-execution.json` |
| PT01 이식 identity·revision 명세 | `f7a93226f1ed` | `docs/PORTABLE_TRANSFER.md` |
| 표준 적용 범위와 상위호환 주장 감사 | `32a20fcf1336` | `research/standards-coverage/coverage.json` |
| 분기 worktree 격리·이식 한계 감사 | `2576eef7df08` | `research/worktree-audit/receipt.json` |
| 선택형 checkout guard | `4d9a175b994f` | `docs/CHECKOUT_GUARD.md` |
| 선택 파일 복원과 로컬 재바인딩 | `8845156644b9` | `docs/PORTABLE_TRANSFER_IMPORT.md` |
| 미완료 작업 CP01–CP23 계획 | `d0959ec7b6c3` | `research/completion-plan/plan.json` |
| CP01 clean Git export | `330b663af420` | `docs/PORTABLE_TRANSFER_GIT.md` |
| CP02 여러 clean worktree 복원 | `f6a684c396da` | `docs/PORTABLE_TRANSFER_GIT_IMPORT.md` |
| CP03 index·working 상태 수집 | `e0caa66b8ed5` | `docs/PORTABLE_TRANSFER_GIT_STATE.md` |
| HSWM_LIKENESS 세션 탐색 설정 | `aeaa0cb1dc6d` | `connections/hswm-likeness/session-2026-10-06.json` |
| CP03 작업 상태 복원·재연결 제안 | `10fd5d47efee` | `docs/PORTABLE_TRANSFER_GIT_STATE.md` |
| CP03 복원 인수검사 근거 | `fd0cd87d9445` | `research/clean-git-progress/receipt.json` |
| 복원 구현 이후 연구 근거 pin 갱신 | `0ba9e4191e8c` | `research/portability-research/research.json` |
| 개발 이력과 CP 잔여 작업 연결 | `96bf6989bacc` | `docs/DEVELOPMENT_LINEAGE.md` |
| 철학적 HSWM 평가와 소프트웨어 준비도 분리 | `64468abef053` | `docs/DEVELOPMENT_LINEAGE.md` |
| 기존 허락을 보존한 라이선스 전환 | `2565759c37a1` | `LICENSE-NOTICE.md` |
| 참여·정산 설계의 고정 연결 | `ed1ec88d3751` | `connections/metahumocoin/README.md` |
| 메모리 이동 검증과 조건부 바인딩 갱신 | `25a1489a944b` | `docs/MEMORY_RELOCATION.md` |
| 입운구와 인터넷 접합 그래프 | `4732e540e0c7` | `connections/omc-internet/graph.json` |
| Native 요구·작업·수용 기준 그래프 | `be6e87f45016` | `research/native-development/graph.json` |
| Native 프로필 전환과 관측·필수 전달 | `1ece09b4d3dc` | `docs/NATIVE_PROFILE.md` |
| Owner dispatcher와 지속 admission 검사 | `e4260bc3dcc8` | `src/addons/native-dispatch.ts` |
| 필수 문맥과 모델·owner 실행 연결 | `1682ab78110f` | `docs/NATIVE_AGENT.md` |
| 재생성 RDF의 Git 제외와 digest lock | `f1dd4f5d6d25` | `scripts/build-development-lineage.py` |
| 역사적 영수증의 원래 revision 검증 | `0946da940aef` | `scripts/validate-development-lineage.py` |
| Windows 파일 locator 경계 수정 | `7cc23982c9a9` | `src/resource-bindings.ts` |
| 실제로 로드한 소스 폐포로 증거 pin 제한 | `7d1a3f1a1d6d` | `scripts/source-closure.ts` |
| DGX native 도구 제한된 실행 검증 | `2e065df0ddf6` | `docs/NATIVE_AGENT.md` |
| HOH·인역강·입운구 그래프 연합 연결 | `6b9b8bb67a08` | `src/integrations/federation.ts` |
| Native 구현 근거 갱신 | `ec79ed62b22a` | `research/native-development/implementation/graph.json` |
| 생태계 종단 작업과 실행 근거 연결 | `2baff13aa782` | `research/ecosystem-completion/plan.graph.json` |
| 생태계 실행·회귀 검증 근거 | `ff087b6bf35e` | `docs/ECOSYSTEM_INTEGRATION.md` |
| 고정된 입운구 배치의 USL 소비 | `8aa6194fa464` | `src/integrations/omc-placement.ts` |
| MCP 등록 그래프 원문 pin | `a340f41ae8a6` | `src/mcp-config.ts` |
| MCP owner 저장공간 매핑 검증 | `be31f7f23fd0` | `docs/ECOSYSTEM_INTEGRATION.md` |
| 입운구 현재 workspace 소비자 | `f3a5e9521e1d` | `src/integrations/omc-workspace.ts` |
| Workspace 소비자 대기열 제한 | `068dac253e44` | `src/integrations/omc-workspace.ts` |
| Native 저장공간 이동 후 연결 연속성 검증 | `ee5a0b994c78` | `research/ecosystem-completion/plan.graph.json` |
| 최신 전체 파일·native 그래프·작업 참조와 누락 검사 통합 | `fc406dad7bb5` | `scripts/lineage_coverage.py` |
| 현재 구현 적대적 검증: 문맥 누락·owner 호출 누적과 관련 연구 | `8fc1ee0afda2` | `docs/ADVERSARIAL_REVIEW_2026-10-24.md` |
| 문맥 보존 결함 수정과 HSWM 에이전트 역할·색인·메시지 연구 계약 | `ec6765594253` | `docs/AGENT_CONTEXT_RESEARCH_2026-10-24.md` |
| 기능 완전성 범위·반례·출시 근거 계약 | `b7a91cf01321` | `docs/FUNCTIONAL_COMPLETENESS.md` |
| 핵심 작업 실행 단위·입출력·선행 조건 계획 | `7a5a544690d0` | `docs/FUNCTIONAL_COMPLETENESS.md` |
| C02/C03/C04 구현·두 Node 버전 회귀·Lean 반복 timeout 보존 | `ded1a94c1bfa` | `audit/README.md` |
| Lean import 범위·timeout 자식 정리·UTF-8/출력 한도 수정 | `e62640a5687e` | `src/integrations/lean4.ts` |
| B4 Linux 코어 인수·Node 22/24 각 661 PASS·Lean 반복 검증 | `e27501c9189c` | `audit/README.md` |
| dirty Git 통합 package·설치 SDK/CLI | `1d49f0cad82a` | `src/addons/portable-transfer-git-package.ts` |
| P04 복원 재검사·owner profile CAS 및 읽기 관측 index 갱신 방지 | `e11458912174` | `src/addons/native-profile-restore.ts` |
| Linux owner snapshot lease·SIGKILL 복구·미확인 게시 대조 | `efaeda107a91` | `docs/PORTABLE_SNAPSHOT_OWNER.md` |
| 완료 루프의 실행 근거 갱신·로컬 의존성 closure pin | `b45220b902c7` | `audit/README.md` |
| CP04 선택 recursive·dirty·sparse workspace 복원 | `7ea2a2d702a9` | `src/addons/portable-transfer-git-workspace.ts` |
| GitHub owner profile·dispatcher와 SDK 연결 | `ec34b18d96a1` | `src/addons/native-github-profile.ts` |
| 74개 baseline ID의 versioned 지원 선언 | `2b86c5c4c8bd` | `research/standard-profiles/registry.json` |
| revision DAG·충돌 보존·명시적 merge | `c2f394ff0461` | `src/addons/revision-merge.ts` |
| 서명 ack·보존 checkpoint·epoch 재가입 | `b145c3a455e2` | `src/addons/revision-retention.ts` |
| owner 효과 대조·조건부 복구 계획 | `7376a7050e59` | `src/addons/owner-reconciliation.ts` |
| CP08 source anchor와 실제 경과시간 제한 | `2da34562355c` | `src/addons/fragment-bindings.ts` |
| CP10 RDF·JSON-LD·LPG domain 교환 | `83b89170a998` | `src/addons/standard-interchange.ts` |
| CP11 RDFC digest와 원본/계약 digest 분리 | `b87146693867` | `src/addons/rdf-canonical-digest.ts` |
| CP18 owner 그래프 엔진·권한·조건부 update | `82a17e2e5feb` | `src/addons/graph-engine-adapter.ts` |
| 국소 검증 우선·명시적 범위 확대 규칙 | `ecbb1bf3a628` | `docs/agent-rules/OWNER.md` |
| 루프 CLI 사용 상황·입출력·출처 조회 그래프 | `7971f712d461` | `connections/loop-tools/catalog.json` |
| 문자열·blank node·EXISTS·복구 예산 결함 수정 검증 | `29b16c49db89` | `audit/README.md` |
| CP18 build·실제 tarball CLI/SDK/MCP gate PASS 기록 | `77e14da83f5f` | `audit/README.md` |
| SKOS 무결성·DQV/DCAT/VoID 로컬 export 계약 | `683eee34a4ec` | `src/addons/standard-profile-adapters.ts` |
| registry 9: catalog 부분 구현·tabular/RML/LDP 미지원 보존 | `38002ede27ff` | `research/standard-profiles/registry.json` |
| native 162개 실제 재실행과 stale pin 해소 | `04a9962762fc` | `research/native-development/implementation/checks.json` |
| 공학 반례 25개 현재 소스 재실행 기록 | `fc6f901c22f6` | `research/engineering/receipt.json` |
| CP20 판정 validator·known-wrong 사례 구현, 실행 기록 대기 | `369e03c3b8cb` | `scripts/validate-standard-profiles.ts` |
| CP20 74개 실행 기반 판정 — 독립 적합성 미확립 보존 | `4ca0affbc20c` | `research/completion-execution/standard-profiles.json` |
| 이번 작업 기록 마감 — 부분 구현·검증 범위·미완료와 외부 조건 분리 | `4ca0affbc20c` | `audit/README.md` |
| 표준 registry revision 11 정정과 CP20 재실행 기록 | `21d3f3ad8f03` | `research/completion-execution/standard-profiles.json` |
| 에이전트 문맥 입력 검사·직접 대상 우선 탐색·수신 캐시 | `f059f980b8a1` | `research/context-remediation/graph.json` |
| CHU_OS 분리 이후 네 저장소 자원 표현 재고정 | `8a6a3a964864` | `connections/chu/graph.json` |
| 가중 감점의 작은 수 보존과 정책 대상·RDF 선언 ID 반례 수정 | `622ca08cd38d` | `schemas/resource-graph.shacl.ttl` |
| PINNED_FILES 인수의 그래프 대조 강화와 Node 24 행 추가 | `f684374be65c` | `.github/workflows/portable-transfer.yml` |
| 표준 74개·Linux 이동 인수·Native 실행 근거 재기록 | `d86868102e8f` | `research/completion-execution/standard-profiles.json` |
| Linux 최종 Node 22 전체 회귀와 제한된 W3C SHACL 비교 기록 | `d1a48bc768e3` | `audit/README.md` |
| Node 24 전체 회귀·Lean 단독 재검증·독립 SHACL 비교 근거 | `3fa1326696ef` | `audit/README.md` |
| 요구사항 추적 A/B와 8 KiB 문맥 예산 검증 | `609f8abff788` | `audit/README.md` |
| 인덱스 문맥의 정확한 복원·수신 캐시와 8 KiB 인수 검증 | `40ae7e96ae1a` | `audit/README.md` |
| USL 설계 원칙과 적용 문법을 선택하고 인덱스 전송 근거를 결속 | `7e79f28425e3` | `examples/indexed-context-application.usl` |
| SPARQL 1.1 EXISTS 매니페스트 6건의 공식 기대 결과와 USL 어댑터 대조 | `3308caa01736` | `docs/STANDARD_PROFILES.md` |
| EXISTS 사례 누락과 오답 판별·이동한 Git worktree의 저장소 판정 회귀 검증 | `daf1f84b6b2c` | `docs/STANDARD_PROFILES.md` |
| Lean 모델 정리 54개와 교차 대조 444건의 누락 검출 및 원문·자원 바인딩 검증 | `2adb71cd8761` | `docs/LEAN4_INTEGRATION.md` |
| 추적 자원 그래프 전체 RDF 대조·SHACL 검증과 Lean 지상 조건의 범위·시작 시간 계측 | `e91068f322eb` | `docs/ARCHITECTURE.md` |
| SQLite owner 백업 복원·운영 표본 범위·이식성 산출물과 미확립 표준 경계 검증 | `24715fc35bec` | `audit/README.md` |

## 검증 근거를 읽는 방법

최신 clean Git receipt는 `7d1a3f1a1d6d101273a97c70731e75f10c9026ba`에서 실행한 **51개 PASS**를 기록한다. 이를 RecordedRun·TestObservation으로 가져와 각각 CP 인수 조건 및 당시 소스 pin과 연결했다. **이번에 51개 런타임 테스트를 다시 실행했다는 뜻은 아니다.** 과거 receipt·원래 PLANNED/NOT_RUN 계획은 수정하지 않는다.

파일 전용 PT03의 `GIT_PENDING`과 CP03 Git 복원 성공은 서로 다른 profile의 관측이다. CP03의 LOCAL_STATE_PROFILE_CASES_PASS도 통합 dirty exporter·CLI·고급 Git 상태·다른 OS·실기기·crash recovery 완료를 뜻하지 않는다.

## HSWM화 감사

| 확인한 연결 | 증거 수준 | 한계 |
|---|---|---|
| `source-links` | `SELECTED_FILES_PINNED_HISTORICALLY` | 2026-09-28 선택 파일 관측이며 전체 USL 개발사나 현재 HSWM 동작 증거가 아니다. |
| `navigation` | `NAVIGATION_ONLY_NOT_EXECUTED` | SECONDARY_AI_NAVIGATION / NOT_EXECUTED / NOT_ESTABLISHED; host actions는 비어 있다. |
| `adapter` | `ARGUMENT_PREPARATION_ONLY` | caller 소유 policy·allowed_reads·resource pins가 필요하며 준비 함수는 권한/credit/learning을 만들지 않는다. |
| `likeness-session` | `EXTERNAL_DESCRIPTOR_ONLY` | 외부 host-local graph를 가리키는 설정만 확인했다. allowedLocators=[]; 이번 작업은 외부 graph를 읽거나 실행하지 않는다. |
| `weight-learning` | `OFFLINE_SYNTHETIC_REVIEW_ONLY` | SYNTHETIC_OFFLINE_LEARNER_NO_LIVE_HSWM; 실제 운영 효과나 canonical W 갱신 증거가 아니다. |
| `kg-bridge` | `PUBLISHED_PRELIMINARY_HISTORICALLY` | 2026-10-01 PUBLISHED_DRAFT 관측; ABOUT는 PROPOSED. 새 이력 그래프의 원격 게시나 canon 승격을 뜻하지 않는다. |

원문 근거: [HSWM 연결](HSWM_CONNECTION.md), [adapter 경계](HSWM_INTEGRATION.md), [W 검토](RULE_WEIGHT_REVIEW.md), [세션 연결](../connections/hswm-likeness/README.md). H/S/W/M 약자의 의미를 이 작업에서 새로 정의하지 않았다. soft coefficient·후보 제안·합성 outcome을 canonical W·실제 개선·적용 결과와 동일시하지 않는다.

현재 이 개발 이력의 `hswmExecution=NOT_READY`, `hswmAuthority=NOT_GRANTED`, `operationalLearning=NOT_ESTABLISHED`는 **특정 소프트웨어 통합·실행 경로**의 상태다. 철학적 최적화 정도는 별도 `NOT_MEASURED`이며 이 값들을 0점으로 환산하지 않는다. 원격 KG에는 새 그래프를 쓰지 않았고 HSWM 외부 경로를 읽거나 실행하지 않았다. 기존 KG bridge의 PUBLISHED_DRAFT / PROPOSED는 그 당시의 예비 안내 기록으로 보존한다.

## USL 바인딩과 재현

모든 graph resource는 `research/development-lineage/bindings.json` (bindings; 재생성) 또는 재생성 `research/development-lineage/bindings-extra.json`에 바인딩되고 명시적 `research/development-lineage/selections.json` (selections; 재생성)를 가진다. 각 바인딩 문서는 SDK의 1,024자원 한도를 지킨다. 두 문서를 하나의 SDK 문서로 합쳐 실행하지 않고, 필요한 자원·관계·출처로 범위를 좁혀 실행한다. 검증기는 모든 자원과 모든 관계를 나눠 두 root 사이 이동을 검사한다. Git commit·원문 snapshot은 immutable Git locator를 사용하고, 현재 생성 입력은 별도의 workspace 표현과 digest를 가진다. 설명 표현을 고른 것은 원문 증거를 읽은 것이 아니다.

`research/development-lineage/host.json` (host; 재생성)의 root는 저장소 상대 경로 `../..`이고 actions는 비어 있다. 개인 절대 경로·credential을 저장하지 않는다. 별도 폴더 배치에서는 owner가 root mapping을 바꾸되 기존 resource ID·역할은 유지한다. 실제 source 파일 내용 검사는 Git pin 검사로 수행하며, binding 자체는 파일 읽기 권한이나 내용 검증을 대신하지 않는다.

```sh
python3 -B scripts/build-development-lineage.py
python3 -B scripts/build-development-lineage.py --check
node --import tsx scripts/validate-development-lineage.ts
python3 -B scripts/validate-development-lineage.py
```

다음 작업 조회는 기본 CLI 한도 안의 유도 부분 그래프를 사용한다. 원래 노드 ID·metadata·역할을 바꾸지 않고 선택된 노드 사이 관계만 담는다.

```sh
npm run usl -- adapt --format resource-graph --graph research/development-lineage/next.graph.json --profile research/development-lineage/profile.json --namespace usl.development.lineage --operation context --focus lineage:usl-development-2026-10-07 --target task:usl-remaining:standards-conformance --compact
```

전체 `graph.json`은 검증·교환용 색인이다. 전체를 한 번에 컴파일하면 코어 contract 한도를 넘으므로 실행용 MCP는 `views/overview.graph.json`을 기본으로 사용한다. `usl-lineage-section-src` 같은 영역별 연결과 `usl-lineage-page-001` 같은 완전 커버리지 페이지를 같은 설정에 등록한다. 각 뷰는 원본 ID·역할·metadata·출처를 보존하고, 페이지 합집합의 자원·관계가 전체 색인과 정확히 일치하는지 검증한다. 허용 locator는 비어 있고 외부 HSWM 연결이나 쓰기 동작을 등록하지 않는다.

```sh
npm run usl -- mcp --config research/development-lineage/mcp.json
```

MCP `context` 입력 예: `{"connection":"usl-development-lineage","query":{"focus":"lineage:usl-development-2026-10-07","target":"task:usl-remaining:standards-conformance","maxHops":1,"maxResources":64},"compact":true}`. 설정은 `research/development-lineage/mcp.json` (mcp.json; 재생성)에 있다.

Python RDF 검증은 기존 `scripts/requirements-standards.txt` 환경을 사용한다. TypeScript 검사는 기존 USL adapter/profile과 JSON-LD 변환, 두 임시 root 사이 바인딩 이동 시 ID·역할·원문 locator 보존을 검사한다. Python 검사는 실제 RDF/SHACL, 질의의 정확한 결과 집합, Git 부모·소스 hash·작업 의존성, 과장된 완료/권한 주장을 포함한 음성 사례를 검사한다. 런타임 기능 구현 인수와는 별도다.

[catalog](../research/development-lineage/catalog.json) → [생성기](../scripts/build-development-lineage.py) → `research/development-lineage/graph.json` (USL graph; 재생성) · JSON-LD/RDF `research/development-lineage/trace.jsonld` · [SHACL](../schemas/development-lineage/lineage.shacl.ttl). JSON-LD/RDF와 PROV-O 매핑·SHACL 구조 검증을 실제 사용하지만 프로젝트 어휘 자체가 보편 표준이거나 USL이 모든 그래프 표준의 상위호환이라는 주장은 하지 않는다.

갱신할 때는 catalog의 기준 commit과 새 단계·남은 작업을 실제 근거로 수정한 뒤 생성·검증한다. 미래 PASS를 쓰거나 옛 receipt를 덮어쓰지 않는다. 모든 커밋을 매번 포함하려고 생성 결과 자신의 commit을 재귀적으로 pin할 필요는 없다.

그래프·색인·바인딩·MCP 설정·실행용 뷰는 모두 재생성 산출물이라 Git에 중복 저장하지 않는다. 원본 catalog·코드·Git revision과 아래 digest lock을 보존한다. `python3 -B scripts/build-development-lineage.py`로 생성하며, `--check`는 메모리에서 다시 만든 bytes의 SHA-256을 lock과 비교한다(파일이 있으면 bytes도 비교). 기존 커밋의 역사적 산출물은 Git 이력에 남는다.

| 재생성 산출물 (Git 제외) | SHA-256 | bytes |
|---|---|---|
| `research/development-lineage/bindings-extra.json` | `sha256:05279bf4ea8040801ae66e5d4e063d6d0f642b34807cd6309e157016c2e9ec74` | 497070 |
| `research/development-lineage/bindings.json` | `sha256:f4dab40429fee3d0605e730e13176f4410f5e170ac433376e2f27dd66dbf9c06` | 431710 |
| `research/development-lineage/graph.json` | `sha256:0a58b285635082b5821f2157580ae0a1f9c6cb511279b61d86b620b9ba6db997` | 4123035 |
| `research/development-lineage/host.json` | `sha256:b5fd120a8207c21b8c5ad3fd2ea0a4cbd254017fa8cd0c2a2bf8c6a02fc0e35e` | 153 |
| `research/development-lineage/inventory.json` | `sha256:1b1d501af05cc56f7c776876ffecf2be903d71d2e76f9c176d8729a91b5899c4` | 1506454 |
| `research/development-lineage/mcp.json` | `sha256:159b098c08f26cc9568d17e3ee7d0511074d45913a61f6fafe5bbe8d0e468825` | 11987 |
| `research/development-lineage/next.graph.json` | `sha256:3354b87eae786560c00d0fa0b167d2cb7805e93feb1b43f2a5e81118d59d9c9f` | 62439 |
| `research/development-lineage/philosophy.graph.json` | `sha256:e9d677120d37927ccd71887bd769bc8cb7064654976acfce0367cc5368e4652b` | 44398 |
| `research/development-lineage/profile.json` | `sha256:36439128b8ea3318ca7059eb825356bd0f238880c10f6236bd8af98f198d988f` | 24156 |
| `research/development-lineage/selections.json` | `sha256:abc47cd3bcdc526f6e40e66b509d8b0d7683e330e9102913a0dababfbfa25cd0` | 291847 |
| `research/development-lineage/trace.jsonld` | `sha256:04b233eda5ffed66953d7e025820055ff6858959f24220304d27d2b31575fb63` | 3975823 |
| `research/development-lineage/views/overview.graph.json` | `sha256:b8e4da1aea2987fb10a70f33fc14aeeeff365b85e11cabacfbef83972aee7b8c` | 381774 |
| `research/development-lineage/views/page-001.graph.json` | `sha256:f6e32c381d109ad6bb04020d20b4a6683967cd55f917bf24b7268be16eb233c6` | 146193 |
| `research/development-lineage/views/page-002.graph.json` | `sha256:ab7141d419a4bcfd67b3eb8085e9aa7c76bc31bbec31a07bc7a01eb24568df48` | 146146 |
| `research/development-lineage/views/page-003.graph.json` | `sha256:efc1cf72baac2e45e5346ce7205f60d4e90148d2b815f9456bb526da02361cc4` | 146844 |
| `research/development-lineage/views/page-004.graph.json` | `sha256:fea0c8f53f8262baa16ec7f3ccc0080254adf20b4b446d6032519f4dc1e95a4b` | 137906 |
| `research/development-lineage/views/page-005.graph.json` | `sha256:4069428193d8fae595240a3174dc9f0d1d85b6658199eb4fddec38a699bd480b` | 139844 |
| `research/development-lineage/views/page-006.graph.json` | `sha256:8d25123fcedaadae953af1af45281c50c1384b552ae59a7a9d7e47e420c854eb` | 146148 |
| `research/development-lineage/views/page-007.graph.json` | `sha256:a6cc5371960b3b4aa26e2d9a0195fa3b80cd2dbdae910558351f94cc3d5fad6f` | 154979 |
| `research/development-lineage/views/page-008.graph.json` | `sha256:5fbdbb29f3d09f4468fe4e860a89283c2587e0b0036a7cd5f098bf91dac7e4d5` | 177585 |
| `research/development-lineage/views/page-009.graph.json` | `sha256:19bdb61fc7862f306a7252485fc3328a8e311a82ba3e4dc3708359b422403e69` | 143089 |
| `research/development-lineage/views/page-010.graph.json` | `sha256:db1a2830674337e728504ac305af37347b2c85afa1f4768044ff5bf33eaf8a8e` | 161728 |
| `research/development-lineage/views/page-011.graph.json` | `sha256:4b6ee7f3c2220e7487833ba3d8eec066d27c6e5dc875b8f70c0150b5bc3b9e4f` | 160984 |
| `research/development-lineage/views/page-012.graph.json` | `sha256:fd6719de3d1a4568a387a235f7827d6ef79f929256533142d0ccd3115e0a4493` | 124461 |
| `research/development-lineage/views/page-013.graph.json` | `sha256:337c2d568b23b038c8c5ec0761c11e7e2cfeadd5af209139bf682f5e88f159be` | 134912 |
| `research/development-lineage/views/page-014.graph.json` | `sha256:66d8e775ccca130a55f7f31bef1984bb6e5248544dc381765e998fbb929bf40d` | 158923 |
| `research/development-lineage/views/page-015.graph.json` | `sha256:1503e952859932d6dbf33a5f2c9a9f7e3160f6b7ec73ee8121aacf529d09a157` | 150697 |
| `research/development-lineage/views/page-016.graph.json` | `sha256:0d4ab852c9262572d8bb799554cdd5b85c17190937ad4f0bdc362392e86afc4b` | 149205 |
| `research/development-lineage/views/page-017.graph.json` | `sha256:68878c11e01bc960370cd7fc57ac619570df1e40478ba1ea5f267d5007ab5038` | 150895 |
| `research/development-lineage/views/page-018.graph.json` | `sha256:7f581f4c55c834f40388dee8c33745fa0402231cfe3d1a0532efc9b399771203` | 155309 |
| `research/development-lineage/views/page-019.graph.json` | `sha256:6b9b73c919bf139efb286bfb29c6493831c09cf34c7d92b86f1ee64f7d10f1d3` | 154840 |
| `research/development-lineage/views/page-020.graph.json` | `sha256:9a097fe477827dc10fb393a5724458b74d25a23cf19352f7efe10fd898c2b49b` | 155003 |
| `research/development-lineage/views/page-021.graph.json` | `sha256:456951f95eb2bdb79c440da99df22a13b7b373b8057f4de023502bda49b91c84` | 153078 |
| `research/development-lineage/views/page-022.graph.json` | `sha256:d8dde9186e4ed6a6de3ac6c123cb53ca08c2ca1e142b9abead6d999e7105055a` | 149469 |
| `research/development-lineage/views/page-023.graph.json` | `sha256:83c69431637ea5838e40dc25e5049fd6182fa5bb515f6a1c04b7457b53af449a` | 146864 |
| `research/development-lineage/views/page-024.graph.json` | `sha256:6e28b3bfb9ce9f19947a5e91cbc32d1cf220ca072c1a1a9ee296017a93f953af` | 147539 |
| `research/development-lineage/views/page-025.graph.json` | `sha256:5bd005f3168a2e6cf6378bcc563c2ca6da61a66d0f8335d193413de101a08d3d` | 151496 |
| `research/development-lineage/views/page-026.graph.json` | `sha256:63887765a980396681543412584da4ebe00576edac8618f1ae561bcf556a2e16` | 175826 |
| `research/development-lineage/views/page-027.graph.json` | `sha256:4f47f22ef3bea1a128df9bc3426c50c3a4bbd00a7efefa1d165385409af27bf4` | 186393 |
| `research/development-lineage/views/page-028.graph.json` | `sha256:ed2679ec9de65d2591fc506f42ebcb277480aab7014719dbfaafd7873d2d6758` | 179532 |
| `research/development-lineage/views/page-029.graph.json` | `sha256:68d0db5ad0452256e55d9d8d001d72c1d5336fa56979b65d75a5b0306b75d0ac` | 150270 |
| `research/development-lineage/views/page-030.graph.json` | `sha256:aa5cf6f82cf5b5b0156ca382a482942c9b79a0619f510c73a18cf94cbef6a4ab` | 151934 |
| `research/development-lineage/views/page-031.graph.json` | `sha256:b8921ae9b6e304fe30dabed04a374539c12aed6eb3e40cbc1f77926a1bd8802e` | 150691 |
| `research/development-lineage/views/page-032.graph.json` | `sha256:2cb733550c7de84bdcafa2a9b660e6c35f3b31769ab4cca7e6c94be9e4e31f4e` | 153691 |
| `research/development-lineage/views/page-033.graph.json` | `sha256:30fe9e60438b8a655d728ac4b825629fddb4e2686104b3d9ce61ddf8e8962b56` | 157564 |
| `research/development-lineage/views/page-034.graph.json` | `sha256:30b7b53f32547aeb2c0489a1d1411b60e22408eeba6bdefbfa2bc66c53a93e19` | 157726 |
| `research/development-lineage/views/page-035.graph.json` | `sha256:7fb22335dcefb635614e1758b7b3d96c1433710e15bdd8a4edeadce606ea0959` | 156660 |
| `research/development-lineage/views/page-036.graph.json` | `sha256:4bff08eee116b5e111979fb9503fc7c9a41643fec37fd3071a09f5ab9bdfaaea` | 151650 |
| `research/development-lineage/views/page-037.graph.json` | `sha256:97b4dec2c505596ec3b2aac2dbb2429877c151e6471157e981326ec384e71e04` | 150537 |
| `research/development-lineage/views/page-038.graph.json` | `sha256:4e8c172c454e2905efe92277d5a891be7418a1e1e6edffb1098dd0634488afec` | 149677 |
| `research/development-lineage/views/page-039.graph.json` | `sha256:50b9c1ec92fae8dfae5d0751670d84f2b3ff38e83b5c8ed3cd4dc9aef191165f` | 150875 |
| `research/development-lineage/views/page-040.graph.json` | `sha256:0b6bff6ba40be384138f2bf7a58b2eb4743d38c9eebc9ff04beebf1e3121212b` | 56742 |
| `research/development-lineage/views/page-041.graph.json` | `sha256:ba923658a165ad807b3a41ba8c865cb1b100fe8a548b01ce16d45ac76ecd05e8` | 13439 |
| `research/development-lineage/views/section-.github.graph.json` | `sha256:6470d43a746548dd2d9d9e38726c78951c6cdd1b38b2fe77c9cf254fe138a50f` | 20522 |
| `research/development-lineage/views/section-agent-rules.graph.json` | `sha256:dfc3878f274eab3313b34454fe9a83dc74e6893fd1ffce370cc6478bfb04bfeb` | 14189 |
| `research/development-lineage/views/section-archive.graph.json` | `sha256:7a018112f6e7862d78e9dd2c9941ecdd0a75189b528f81d10fd209ba0f1101a3` | 66498 |
| `research/development-lineage/views/section-audit.graph.json` | `sha256:ece77a31e7727ccae1ebf2248c125c52d6a789a0ce8f4af49b941c05e85bfd73` | 192321 |
| `research/development-lineage/views/section-connections.graph.json` | `sha256:37fc26c22fb5ccd1242270c5ddde4a9bf0652729ac06bae69db80a921ea069b4` | 57253 |
| `research/development-lineage/views/section-docs.graph.json` | `sha256:81045fc6d9e7f4f36ed7f081af6747d3194db1b1ccb4dc6bcf44e7d89e3182eb` | 202990 |
| `research/development-lineage/views/section-examples.graph.json` | `sha256:0e8e94c91c64326be738bc4fdb69704ab15ef45f8a53493e2e55305f8c51076c` | 165963 |
| `research/development-lineage/views/section-lean.graph.json` | `sha256:32ad1d0364a0cf7df79be89e59b510d017f360cd586f964f967c1d2837846795` | 43366 |
| `research/development-lineage/views/section-licenses.graph.json` | `sha256:e8bc0d5eecb87f3959823313259715f438f747a5396ec2bb8b61d08fd5152374` | 22677 |
| `research/development-lineage/views/section-observations.graph.json` | `sha256:5dfefdb52bcd11e41794ff1a892b2d4daa5d9ccc77c4a82595165fdc2bbe6bc6` | 55720 |
| `research/development-lineage/views/section-repository-root.graph.json` | `sha256:8423adfde7f21964db5be77d5065e99effe4532cb34a01b6649baca90ca66f23` | 45499 |
| `research/development-lineage/views/section-research.graph.json` | `sha256:a17713b8540e55cc3151c57a48abe906277f4e1cbc02e51d7cb97057c3e70c6b` | 660171 |
| `research/development-lineage/views/section-schemas.graph.json` | `sha256:7c8e4e1836b0ae9f783a4a47912c6ea260685e1a8355bd6fd9d6b74216d3b8a7` | 80230 |
| `research/development-lineage/views/section-scripts.graph.json` | `sha256:45d78d02220541f304e4da2944552656621bd5b0dbd6618b1e683675e95bd109` | 196303 |
| `research/development-lineage/views/section-skills.graph.json` | `sha256:29fca59a2b5b8d83359b451d015fe7910c98799855cc1b4d272a90f45f095dfd` | 22645 |
| `research/development-lineage/views/section-src.graph.json` | `sha256:be2b1a64b3683401c6219a09a7ac12ba5adfce1a506b482f820dbccc4891ecfc` | 263734 |
| `research/development-lineage/views/section-test.graph.json` | `sha256:52ff9aed74d5e005acb513aead09c2c3d31d7de7d292c13d18cbd75cc685c642` | 397649 |
