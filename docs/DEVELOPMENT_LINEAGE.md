# USL 개발 변천사와 남은 작업

기존 그래프는 CP03 작업 상태 복원·재연결 제안의 인수 근거까지 갖고 있다. 이번 뷰는 흩어진 계획·실행 기록을 Git 이력과 연결한다. **철학적 HSWM 최적화 정도와 특정 HSWM 소프트웨어의 실행 준비는 별도 평가다.** live HSWM 실행·학습 미입증을 철학적 HSWM 점수 0으로 해석하지 않는다.

기준 Git `0ba27ec186586220787df10fb32b6f7b352a25fd`, 기록일 2026-11-09. 이 기준에서 도달 가능한 **185개 커밋과 부모 관계 전체**, AI가 선정한 **64개 주요 단계**, 기존 **23개 CP 작업**, **9개 세부 작업 명세**, **6개 HSWM 연결 평가**를 담았다.

Git 메시지는 저장소 기록이고 단계 분류는 SECONDARY_AI다. 사용자 원문은 별도 UserStatement이며, 연결이나 분류가 canon·권한·실행 성공을 만들지 않는다. 아래 전체 파일 색인은 기준 revision의 저장소 범위이며 비공개·ignored 파일, 외부 저장소 원문, 기록되지 않은 대화·실행은 포함하지 않는다.

커밋 노드는 전체 Git object ID·tree·부모·제목과 `authoredAt`(작성자 시각), `committedAt`(커미터 시각)을 시간대와 함께 보존한다. `git://github.com/gj3447/USL@<전체 커밋 ID>`는 커밋을, 뒤에 `:파일경로`를 붙이면 해당 판본의 파일을 가리킨다. Source → Commit의 `source_revision` 관계로 파일과 커밋을 탐색한다. Git의 replace overlay를 배제한 원래 객체를 기준으로 수집한다.

두 시각은 Git 객체에 기록된 값이며 작성자가 지정할 수 있다. 실제 작업 시각·서버 수신 시각·서명된 타임스탬프를 증명하지 않는다. 일반 resolver 응답의 `resolvedAt`은 조회 시각이다. 커밋 시각은 이 이력 그래프/`inventory.json`의 metadata로 별도 조회한다. 범용 Git metadata 조회 명령이 자동 추가된 것은 아니다.

## 최신 저장소 내용과 개별 그래프

기준 revision의 추적 파일 **792개 전부**를 경로·Git object·mode·bytes·SHA-256으로 연결했다. **21개 USL resource graph**의 native resource/meaning/link ID 전체와 **121개 작업 참조**를 `research/development-lineage/inventory.json` (inventory; 재생성)에 보존한다. 모든 파일은 섹션 → Source → Commit으로 탐색하고, 개별 그래프는 Snapshot → GraphDocument → WorkReference로 탐색한다.

파일 색인은 모든 문장을 의미 관계로 자동 분해했다는 뜻이 아니다. 실제 의미·역할·출처는 연결된 원본 그래프에 유지한다. 동일한 native ID가 여러 문서에 있어도 합치지 않으며 `graphPath + nativeId + selector`로 정확한 원문을 가리킨다. 과거 계획의 PLANNED와 후속 구현의 IMPLEMENTED_BOUNDED/VERIFIED를 모두 보존한다. 아래 상태는 해당 원문 선언이며 이번 실행의 검증 결과가 아니다.

| 저장소 영역 | 추적 파일 |
|---|---:|
| `.github` | 2 |
| `agent-rules` | 1 |
| `archive` | 25 |
| `audit` | 85 |
| `connections` | 19 |
| `docs` | 85 |
| `examples` | 70 |
| `lean` | 13 |
| `licenses` | 4 |
| `observations` | 20 |
| `repository-root` | 16 |
| `research` | 99 |
| `schemas` | 31 |
| `scripts` | 65 |
| `skills` | 5 |
| `src` | 100 |
| `test` | 152 |

| 원본 그래프 | 자원 / 연결 | 작업 참조 |
|---|---:|---:|
| [connections/chu/graph.json](../connections/chu/graph.json) | 14 / 5 | 0 |
| [connections/hswm/graph.json](../connections/hswm/graph.json) | 8 / 3 | 0 |
| [connections/omc-internet/graph.json](../connections/omc-internet/graph.json) | 22 / 26 | 5 |
| [examples/fixtures/addon-binding.json](../examples/fixtures/addon-binding.json) | 5 / 1 | 0 |
| [examples/fixtures/resource-graph.json](../examples/fixtures/resource-graph.json) | 14 / 4 | 0 |
| [examples/fixtures/rule-policy/graph.json](../examples/fixtures/rule-policy/graph.json) | 7 / 3 | 0 |
| [research/agent-context/research.graph.json](../research/agent-context/research.graph.json) | 29 / 19 | 0 |
| [research/architecture/syntax-cli.graph.json](../research/architecture/syntax-cli.graph.json) | 97 / 92 | 7 |
| [research/completion-plan/graph.json](../research/completion-plan/graph.json) | 329 / 968 | 37 |
| [research/development-plan/graph.json](../research/development-plan/graph.json) | 165 / 413 | 14 |
| [research/ecosystem-completion/plan.graph.json](../research/ecosystem-completion/plan.graph.json) | 43 / 56 | 9 |
| [research/engineering/binding-progress.graph.json](../research/engineering/binding-progress.graph.json) | 30 / 28 | 3 |
| [research/engineering/current-state.graph.json](../research/engineering/current-state.graph.json) | 59 / 59 | 6 |
| [research/engineering/graph.json](../research/engineering/graph.json) | 271 / 241 | 0 |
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

현재 다음 작업은 **git-profiles**다. 각 CP 의존 조건을 유지하며, 실제 HSWM 접근·실행·적용은 owner workflow의 별도 범위다.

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
npm run usl -- adapt --format resource-graph --graph research/development-lineage/next.graph.json --profile research/development-lineage/profile.json --namespace usl.development.lineage --operation context --focus lineage:usl-development-2026-10-07 --target task:usl-remaining:git-profiles --compact
```

전체 `graph.json`은 검증·교환용 색인이다. 전체를 한 번에 컴파일하면 코어 contract 한도를 넘으므로 실행용 MCP는 `views/overview.graph.json`을 기본으로 사용한다. `usl-lineage-section-src` 같은 영역별 연결과 `usl-lineage-page-001` 같은 완전 커버리지 페이지를 같은 설정에 등록한다. 각 뷰는 원본 ID·역할·metadata·출처를 보존하고, 페이지 합집합의 자원·관계가 전체 색인과 정확히 일치하는지 검증한다. 허용 locator는 비어 있고 외부 HSWM 연결이나 쓰기 동작을 등록하지 않는다.

```sh
npm run usl -- mcp --config research/development-lineage/mcp.json
```

MCP `context` 입력 예: `{"connection":"usl-development-lineage","query":{"focus":"lineage:usl-development-2026-10-07","target":"task:usl-remaining:git-profiles","maxHops":1,"maxResources":64},"compact":true}`. 설정은 `research/development-lineage/mcp.json` (mcp.json; 재생성)에 있다.

Python RDF 검증은 기존 `scripts/requirements-standards.txt` 환경을 사용한다. TypeScript 검사는 기존 USL adapter/profile과 JSON-LD 변환, 두 임시 root 사이 바인딩 이동 시 ID·역할·원문 locator 보존을 검사한다. Python 검사는 실제 RDF/SHACL, 질의의 정확한 결과 집합, Git 부모·소스 hash·작업 의존성, 과장된 완료/권한 주장을 포함한 음성 사례를 검사한다. 런타임 기능 구현 인수와는 별도다.

[catalog](../research/development-lineage/catalog.json) → [생성기](../scripts/build-development-lineage.py) → `research/development-lineage/graph.json` (USL graph; 재생성) · JSON-LD/RDF `research/development-lineage/trace.jsonld` · [SHACL](../schemas/development-lineage/lineage.shacl.ttl). JSON-LD/RDF와 PROV-O 매핑·SHACL 구조 검증을 실제 사용하지만 프로젝트 어휘 자체가 보편 표준이거나 USL이 모든 그래프 표준의 상위호환이라는 주장은 하지 않는다.

갱신할 때는 catalog의 기준 commit과 새 단계·남은 작업을 실제 근거로 수정한 뒤 생성·검증한다. 미래 PASS를 쓰거나 옛 receipt를 덮어쓰지 않는다. 모든 커밋을 매번 포함하려고 생성 결과 자신의 commit을 재귀적으로 pin할 필요는 없다.

그래프·색인·바인딩·MCP 설정·실행용 뷰는 모두 재생성 산출물이라 Git에 중복 저장하지 않는다. 원본 catalog·코드·Git revision과 아래 digest lock을 보존한다. `python3 -B scripts/build-development-lineage.py`로 생성하며, `--check`는 메모리에서 다시 만든 bytes의 SHA-256을 lock과 비교한다(파일이 있으면 bytes도 비교). 기존 커밋의 역사적 산출물은 Git 이력에 남는다.

| 재생성 산출물 (Git 제외) | SHA-256 | bytes |
|---|---|---|
| `research/development-lineage/bindings-extra.json` | `sha256:b34afbd99676ea0b0054d2a7b2588a6d77f03861a436bb7a6d95221ed0d3a3d0` | 270433 |
| `research/development-lineage/bindings.json` | `sha256:17439b1970998eba09cd0d2bcd07c2695288f2c852bf0611c4ecb49b38c1c463` | 448625 |
| `research/development-lineage/graph.json` | `sha256:6d58dbb686183c6e5f072f5436714c9d204169de00c24acc67426d96dc914971` | 3197370 |
| `research/development-lineage/host.json` | `sha256:b5fd120a8207c21b8c5ad3fd2ea0a4cbd254017fa8cd0c2a2bf8c6a02fc0e35e` | 153 |
| `research/development-lineage/inventory.json` | `sha256:897b39f3a0d797c4de5e0b1e7c748af25573e9c9376e35b17db8dd137be130dc` | 1196717 |
| `research/development-lineage/mcp.json` | `sha256:b29b6b30577ea16ef9f50a5c2fca9bacac93bd0ca3ee3e4ef0adedce03d4624d` | 10250 |
| `research/development-lineage/next.graph.json` | `sha256:bf7a95abf17915f9ce5966da53ae08ebcfc3520930e2e3a57db416f4ade7b210` | 58217 |
| `research/development-lineage/philosophy.graph.json` | `sha256:b137d4dfd2a7a20bd0f93123c71e0cfab62ca326b287a19eac97e0f7b9fc5d52` | 44389 |
| `research/development-lineage/profile.json` | `sha256:36439128b8ea3318ca7059eb825356bd0f238880c10f6236bd8af98f198d988f` | 24156 |
| `research/development-lineage/selections.json` | `sha256:4a60ffce873e21765a75450920de2447914126c49712a5c9e9986e54d8b960ae` | 225570 |
| `research/development-lineage/trace.jsonld` | `sha256:7c57c6c0da3fd4dea54792a5579ec76931ec9deb510cf3199c7600533a62f897` | 3067551 |
| `research/development-lineage/views/overview.graph.json` | `sha256:09e26635f052c7906d167c964b6c793c8da148de5cdaf19a77e1f2b77cce4413` | 372225 |
| `research/development-lineage/views/page-001.graph.json` | `sha256:a415e840415a7f5537db48a83f425272db9f9a37c01145b55d9e238604c962cc` | 146158 |
| `research/development-lineage/views/page-002.graph.json` | `sha256:864f89d9d2acd4110048c4eeb441a464af2f04a1092a8859ed21e971341b4841` | 146672 |
| `research/development-lineage/views/page-003.graph.json` | `sha256:8e5b3b2c7d950e6f29c73938b0a6ba8747cabff0c22b6ad37194316101ecd1d1` | 137823 |
| `research/development-lineage/views/page-004.graph.json` | `sha256:03e56c5ac09a9fd77dc5e0c6be89629e24d53349c8d79195b6e6149eb30f3804` | 141008 |
| `research/development-lineage/views/page-005.graph.json` | `sha256:3a353e951db3d76a6498ba3f630c9207c5f0b0bde7214ee51765e4ab17c70045` | 159295 |
| `research/development-lineage/views/page-006.graph.json` | `sha256:589d04be53a93eba11b68d8d8363474c8f504b37539885cb526758511d7a6b3f` | 146572 |
| `research/development-lineage/views/page-007.graph.json` | `sha256:928e25a0aee2f8fb1ec4e58f4dee0412cb60bd2de972afada52571ff57e56c42` | 160775 |
| `research/development-lineage/views/page-008.graph.json` | `sha256:63630a0b5a813f90c638e3db9b1e9112e9b814f04ac203f771dbb0a19ef5362d` | 164622 |
| `research/development-lineage/views/page-009.graph.json` | `sha256:3b6beabbdeff1d1df16cf3f1b14f2efb4c88a44af5404aa2b6dc8e7285bfdf88` | 160840 |
| `research/development-lineage/views/page-010.graph.json` | `sha256:a7a2b2eabc60b4d11ca390d1faa752e7ac6341c9e1aedfb2dbe9fa344e60bef0` | 117914 |
| `research/development-lineage/views/page-011.graph.json` | `sha256:942a067c334b726edf8b8b52b1b93d327a816864688a848dd091e3928b4e08d1` | 149325 |
| `research/development-lineage/views/page-012.graph.json` | `sha256:4e8fabd29a00f280f8d49bd933743eab883a1e3ebbf7228e1c3624460fc9a88a` | 149684 |
| `research/development-lineage/views/page-013.graph.json` | `sha256:6f8919e700ac34270f10c681ad1d6148f47afbd60c3f3502a806660b5f3a124b` | 149717 |
| `research/development-lineage/views/page-014.graph.json` | `sha256:da5c8e2e1f7beb1a1ef74b60e1bd112f26830cdc04863e488ba297e8a6f869a3` | 150125 |
| `research/development-lineage/views/page-015.graph.json` | `sha256:48fdf30c743bccd866ed577ea508a9f381198231fad43bf3493fe7d4cc5a6d05` | 154133 |
| `research/development-lineage/views/page-016.graph.json` | `sha256:e24586153e2eccf4f5bfbb00f7a4cf0d183cebb5ea6ec124844e4ee5dfd8cccd` | 153283 |
| `research/development-lineage/views/page-017.graph.json` | `sha256:9e34cb171337be9ecad978c134059fc330258c6d11864de954c182abe3486b5e` | 149606 |
| `research/development-lineage/views/page-018.graph.json` | `sha256:28cdc1e57f40c303f4cb93d752aec7d55d93651f5e5934d285931249b8652af3` | 146750 |
| `research/development-lineage/views/page-019.graph.json` | `sha256:9baea9ea9381cc76cd6d5de2d6d75824a92c7339ad857400c3a3144fac3656df` | 147810 |
| `research/development-lineage/views/page-020.graph.json` | `sha256:0e6adcf4c66ac002148cae54b13318e8811a58e30805cec35661a19f36a1a33d` | 166957 |
| `research/development-lineage/views/page-021.graph.json` | `sha256:ac301a016873a860fb09226edef51fad7c31057756cd0218b53373dbf67e2e9d` | 172249 |
| `research/development-lineage/views/page-022.graph.json` | `sha256:479a5fea74adec9c86693593d85f8b1ab8f267d7a856de85b4351ff1637dc3a7` | 179588 |
| `research/development-lineage/views/page-023.graph.json` | `sha256:20751d2c5c6a4b83b26adc0ea96f2e17fac00897525e3c7748000b27d03c4ca7` | 150240 |
| `research/development-lineage/views/page-024.graph.json` | `sha256:9a08f9b4fd883169a93559469803308dcccdedcc5dcdae562044f988fea297d6` | 151882 |
| `research/development-lineage/views/page-025.graph.json` | `sha256:713527529999bf033a3f2446e194ec7a3348911d04cd5c93a4461a904faf0b06` | 151556 |
| `research/development-lineage/views/page-026.graph.json` | `sha256:922ac300d8cc2c6d072083f83944ff6b39c9e7503625ac8097e323b14b4219a0` | 153919 |
| `research/development-lineage/views/page-027.graph.json` | `sha256:fc2205cc4ea91d70980e5814f75aeb285cd1f3f8d5c9dd8a47d9bc8625ca9545` | 155379 |
| `research/development-lineage/views/page-028.graph.json` | `sha256:21d9653c47f11fa3d837a964b0534c8d5a663d63a761ffd301634aebba064f6a` | 151209 |
| `research/development-lineage/views/page-029.graph.json` | `sha256:20e1cd38bc2516a75e30df24d62948d674fa8e04ee6e841c7f5dbf49d1ec83eb` | 149457 |
| `research/development-lineage/views/page-030.graph.json` | `sha256:3f00b1dbc2849540b1e7a918bae62b8129eef752bf7a643946a08acf20e97648` | 150228 |
| `research/development-lineage/views/page-031.graph.json` | `sha256:ea7212407d4944d9464dd148d89184a9f3e69b9bbb35db5c0ac352de8fb90fe1` | 68751 |
| `research/development-lineage/views/page-032.graph.json` | `sha256:1853dbd4e4f49fe633e0731b369dbad5114f450f398c0c5dcc8a522a4c7c1aec` | 13439 |
| `research/development-lineage/views/section-.github.graph.json` | `sha256:ba821a98519e0edd3e934ccb65f349225f9a5c816f0706793841ac843ef699a2` | 16280 |
| `research/development-lineage/views/section-agent-rules.graph.json` | `sha256:e2ef737dc409ade414da6c0681f3fc8c952bb035b26ce70d2ea50b8de4cf32be` | 14182 |
| `research/development-lineage/views/section-archive.graph.json` | `sha256:e2166a31cecc249e1286cf9c22f1604210e3df94aa6bbfd9fb549d82ed63f41b` | 66491 |
| `research/development-lineage/views/section-audit.graph.json` | `sha256:756fc094784971fc335ec57fbd4eeed1d29dab67c26770531b2eada8d58c7f09` | 192313 |
| `research/development-lineage/views/section-connections.graph.json` | `sha256:9fcbcd86dfd1abaff59862fb5a08e66451231972dcfd78c9f3e1090ea8a26b99` | 55120 |
| `research/development-lineage/views/section-docs.graph.json` | `sha256:36d02666e08d4968feebd4a1e4b981ce47df355336c7202f18ff56842ecd50d1` | 190395 |
| `research/development-lineage/views/section-examples.graph.json` | `sha256:b5439e03638fe7b71f8387de6a9620898938ad97a15a0c1311c463ad44389f72` | 163826 |
| `research/development-lineage/views/section-lean.graph.json` | `sha256:81374a86189f302782e2696b6f09d5b1a1fb7f0144610455b7b75346c905c344` | 39165 |
| `research/development-lineage/views/section-licenses.graph.json` | `sha256:c147ebb20dd0b4aaf642b2196314877f1c7336a146dd50c37ca1deeab00cefb3` | 20544 |
| `research/development-lineage/views/section-observations.graph.json` | `sha256:b76718b241e4b4b6f1a068b4a89dc20cacdd667eacb1b062a92ac91a27d55523` | 55713 |
| `research/development-lineage/views/section-repository-root.graph.json` | `sha256:272ba9a550a32b1ee3f4c840d3ed9a30201d39a12eecf0ae6b099a0df20af23b` | 45492 |
| `research/development-lineage/views/section-research.graph.json` | `sha256:f406fe55273985b3922879d34d66ce93ba99633eee3c1826257b8bdccb9f45f0` | 236822 |
| `research/development-lineage/views/section-schemas.graph.json` | `sha256:5673976abc27b83c8bc86730f48319e871ed8bdf393895c9d59dea45a8e7bdd2` | 78101 |
| `research/development-lineage/views/section-scripts.graph.json` | `sha256:afa21c7bb890a2878352e5b607694bc0f5f407589932d38c3d0bbc31b0436c1e` | 149672 |
| `research/development-lineage/views/section-skills.graph.json` | `sha256:6f8150a3a47fafcc0e3d3cde5000a9e1eed7810a95471cd364f5dc7717be77b4` | 22638 |
| `research/development-lineage/views/section-src.graph.json` | `sha256:7d717b7539715ae18e05c106d35d73b2c249c9222f2b7e048dde80c5d07276de` | 221522 |
| `research/development-lineage/views/section-test.graph.json` | `sha256:0390497a7899d90d7ba168fa16bbed2adad2aa1c2ee73dd7680673948b080a0b` | 332003 |
