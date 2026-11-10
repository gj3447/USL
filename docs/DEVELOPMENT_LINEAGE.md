# USL 개발 변천사와 남은 작업

기존 그래프는 CP03 작업 상태 복원·재연결 제안의 인수 근거까지 갖고 있다. 이번 뷰는 흩어진 계획·실행 기록을 Git 이력과 연결한다. **철학적 HSWM 최적화 정도와 특정 HSWM 소프트웨어의 실행 준비는 별도 평가다.** live HSWM 실행·학습 미입증을 철학적 HSWM 점수 0으로 해석하지 않는다.

기준 Git `0ae7596bc4c7ee9eb1ce91a168b84c240e6af1da`, 기록일 2026-11-09. 이 기준에서 도달 가능한 **213개 커밋과 부모 관계 전체**, AI가 선정한 **64개 주요 단계**, 기존 **23개 CP 작업**, **9개 세부 작업 명세**, **6개 HSWM 연결 평가**를 담았다.

Git 메시지는 저장소 기록이고 단계 분류는 SECONDARY_AI다. 사용자 원문은 별도 UserStatement이며, 연결이나 분류가 canon·권한·실행 성공을 만들지 않는다. 아래 전체 파일 색인은 기준 revision의 저장소 범위이며 비공개·ignored 파일, 외부 저장소 원문, 기록되지 않은 대화·실행은 포함하지 않는다.

커밋 노드는 전체 Git object ID·tree·부모·제목과 `authoredAt`(작성자 시각), `committedAt`(커미터 시각)을 시간대와 함께 보존한다. `git://github.com/gj3447/USL@<전체 커밋 ID>`는 커밋을, 뒤에 `:파일경로`를 붙이면 해당 판본의 파일을 가리킨다. Source → Commit의 `source_revision` 관계로 파일과 커밋을 탐색한다. Git의 replace overlay를 배제한 원래 객체를 기준으로 수집한다.

두 시각은 Git 객체에 기록된 값이며 작성자가 지정할 수 있다. 실제 작업 시각·서버 수신 시각·서명된 타임스탬프를 증명하지 않는다. 일반 resolver 응답의 `resolvedAt`은 조회 시각이다. 커밋 시각은 이 이력 그래프/`inventory.json`의 metadata로 별도 조회한다. 범용 Git metadata 조회 명령이 자동 추가된 것은 아니다.

## 최신 저장소 내용과 개별 그래프

기준 revision의 추적 파일 **1014개 전부**를 경로·Git object·mode·bytes·SHA-256으로 연결했다. **21개 USL resource graph**의 native resource/meaning/link ID 전체와 **121개 작업 참조**를 `research/development-lineage/inventory.json` (inventory; 재생성)에 보존한다. 모든 파일은 섹션 → Source → Commit으로 탐색하고, 개별 그래프는 Snapshot → GraphDocument → WorkReference로 탐색한다.

파일 색인은 모든 문장을 의미 관계로 자동 분해했다는 뜻이 아니다. 실제 의미·역할·출처는 연결된 원본 그래프에 유지한다. 동일한 native ID가 여러 문서에 있어도 합치지 않으며 `graphPath + nativeId + selector`로 정확한 원문을 가리킨다. 과거 계획의 PLANNED와 후속 구현의 IMPLEMENTED_BOUNDED/VERIFIED를 모두 보존한다. 아래 상태는 해당 원문 선언이며 이번 실행의 검증 결과가 아니다.

| 저장소 영역 | 추적 파일 |
|---|---:|
| `.github` | 2 |
| `agent-rules` | 1 |
| `archive` | 25 |
| `audit` | 85 |
| `connections` | 19 |
| `docs` | 89 |
| `examples` | 70 |
| `lean` | 13 |
| `licenses` | 5 |
| `observations` | 20 |
| `repository-root` | 16 |
| `research` | 283 |
| `schemas` | 31 |
| `scripts` | 70 |
| `skills` | 5 |
| `src` | 116 |
| `test` | 164 |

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
| `research/development-lineage/bindings-extra.json` | `sha256:cad283653d7d554fd63f46a91a9756a2aad76f3923317195995f62f6781698db` | 399364 |
| `research/development-lineage/bindings.json` | `sha256:dac297abe7c78cb48aee7743d16085f2558bf62bf45f73019e491c1537597827` | 444082 |
| `research/development-lineage/graph.json` | `sha256:3541f88171777a056a0441bf87d5ab8cba8a7609dcabdd0fc1f343467cf17ba5` | 3719628 |
| `research/development-lineage/host.json` | `sha256:b5fd120a8207c21b8c5ad3fd2ea0a4cbd254017fa8cd0c2a2bf8c6a02fc0e35e` | 153 |
| `research/development-lineage/inventory.json` | `sha256:061e96bb63ca6441d4a7bbb111dbf4d8cc571136b3714ea48d80ba1376ac99f5` | 1407859 |
| `research/development-lineage/mcp.json` | `sha256:9d084736400abc0d4c70a46652607653c612d995f76d83a8f919a29b68f15907` | 11215 |
| `research/development-lineage/next.graph.json` | `sha256:70340a7f2cd12661b784018496d39ab6f61d412b574a636eab32a45de3031a72` | 58217 |
| `research/development-lineage/philosophy.graph.json` | `sha256:4ddb4a670037088482e791390b6c505e3eec6d09aebb4dc3f381036064f5bdcb` | 44389 |
| `research/development-lineage/profile.json` | `sha256:36439128b8ea3318ca7059eb825356bd0f238880c10f6236bd8af98f198d988f` | 24156 |
| `research/development-lineage/selections.json` | `sha256:2868f9656acccd25808f436c274ac780fc6ed4a8ff5289aac50c4f2bff848afc` | 263482 |
| `research/development-lineage/trace.jsonld` | `sha256:b38f097b58a0f097c38a99c1716af9c6fbab30cdf90bcb5f374bd814b9124031` | 3581178 |
| `research/development-lineage/views/overview.graph.json` | `sha256:bfd58c0eee240cdc76d69fd9e48f2a7da283b8a5ebfa779b1776ad9c9ad8d0bb` | 372226 |
| `research/development-lineage/views/page-001.graph.json` | `sha256:6dee26b4a1872131d078d725b57f60d4d7d18da244d88a38a3a1086d6c51ceac` | 146158 |
| `research/development-lineage/views/page-002.graph.json` | `sha256:26fb1c5420c3ce9d0449b00b4afa0683939086e31d0e85355ad02eee065423e0` | 146146 |
| `research/development-lineage/views/page-003.graph.json` | `sha256:ecf5c4d08a9a8ac988f27a6edfd359a0b75f236e32b8859efb58c3af0f511457` | 140222 |
| `research/development-lineage/views/page-004.graph.json` | `sha256:56bfe04ac9058d38d4135afbbca631c356569076b471b013b1f0f5b6ce05001b` | 137188 |
| `research/development-lineage/views/page-005.graph.json` | `sha256:b1f733657ab1c284671ba0d3aa57d0e796268d605182b188b61a448dab50222c` | 151322 |
| `research/development-lineage/views/page-006.graph.json` | `sha256:1205599bdc21787763d347d316a8d98d8f0b372ca9014ced636368aa17c545a6` | 181084 |
| `research/development-lineage/views/page-007.graph.json` | `sha256:2bd3e6f8bd665fcf3a35fa84789eeb670ecb0c207d1c426836c298f630288510` | 156857 |
| `research/development-lineage/views/page-008.graph.json` | `sha256:adb7245ec82c0ec21b9ef58e56630169291c54183290b15d9ecf9735c9522d13` | 160341 |
| `research/development-lineage/views/page-009.graph.json` | `sha256:ff3a3ed55da22655699a8af1f72149faa2d6e4782c138658562521ddef412df8` | 164309 |
| `research/development-lineage/views/page-010.graph.json` | `sha256:dcb9e09d5408f0b06af0d2cbcf76632a78c8cf68fb75c66bed0c4efc9de6e7a1` | 115141 |
| `research/development-lineage/views/page-011.graph.json` | `sha256:126337556beee9b16dc2332ea4b6f548f6d3fcdfad9ddc4b36eac15497baef3d` | 156167 |
| `research/development-lineage/views/page-012.graph.json` | `sha256:ac5e32dbb57d26f7dd92ed466bc89b8e3451b9b87e1d753d59ab9ceb523f779b` | 153828 |
| `research/development-lineage/views/page-013.graph.json` | `sha256:0636183592be5b9b35e6fd46514eb1fafe1822abf859e436e55afe4b3bddca80` | 150711 |
| `research/development-lineage/views/page-014.graph.json` | `sha256:a141bdeed9d56a76ffa624e6cae304cd7485bd64dafad5ec386d815c3b339124` | 147999 |
| `research/development-lineage/views/page-015.graph.json` | `sha256:98db2cde0a30a1487ba65ee1c0390a08e457e63018343f0dd2750c7e2bdcf5b5` | 153687 |
| `research/development-lineage/views/page-016.graph.json` | `sha256:692084ab1424f15189113ceba7446a8042ba976fdacd94710b0f1c0162d8f54e` | 154577 |
| `research/development-lineage/views/page-017.graph.json` | `sha256:d29564fc831aed4c1035f0e0b5da150b3166d0975cf4fad6fc0f80236d39527c` | 155358 |
| `research/development-lineage/views/page-018.graph.json` | `sha256:7f31be938eaea6eeae0c6b4becec48f8df5f27a76030b62211682627ac1dd368` | 154917 |
| `research/development-lineage/views/page-019.graph.json` | `sha256:20cbe7de54b6373986967003b4a96cff18e26e27a44687f61b6fabb9aa4d9aa0` | 150088 |
| `research/development-lineage/views/page-020.graph.json` | `sha256:fb0722e822720ca18f3b5b38dd3cb25e14405cb6b33b67998b8cf41c111b9939` | 147262 |
| `research/development-lineage/views/page-021.graph.json` | `sha256:ebde514862144a118cc8722630713930dbaaf724933b64e474a340088704f66b` | 147222 |
| `research/development-lineage/views/page-022.graph.json` | `sha256:f2b05df6162c6c083c6862512bbf73533cd1313f84eadbecd0712e095bb5eac1` | 151182 |
| `research/development-lineage/views/page-023.graph.json` | `sha256:9c2abf205a16d9ae5184e6448194b9504d3b6d1a183c38bfd58238ce0c8d0bb6` | 175743 |
| `research/development-lineage/views/page-024.graph.json` | `sha256:18bb3d4b47a27c7613ec8e78cfc4f6abb56f128a812f185cfc9eab23622eabb1` | 186842 |
| `research/development-lineage/views/page-025.graph.json` | `sha256:2a2c0dc999a8dec940dd45d3049f2f6cb16a98b433ea3bb41932a297d4313287` | 153564 |
| `research/development-lineage/views/page-026.graph.json` | `sha256:8650b4460688ee6356afb92737d03be865c4ef5f2c6029d8ed33d9ab543a3415` | 153483 |
| `research/development-lineage/views/page-027.graph.json` | `sha256:bdee14a05660c6abacd8e3ddf71de2498e1c2f900c681c20e27a63ab2d42342f` | 150558 |
| `research/development-lineage/views/page-028.graph.json` | `sha256:d7f441da0feef773c2e6cecab43063f42cd12d08d85ec84f3c97936706f53776` | 152552 |
| `research/development-lineage/views/page-029.graph.json` | `sha256:873d60fe4435f7b8088f0c76254c3eadbcc406686e20fa2c93c2ea37db5aea8d` | 155802 |
| `research/development-lineage/views/page-030.graph.json` | `sha256:4d748a601d1dded2b573a108caca8a47c7c6e3cfc8c1c7196ffc0f41217a010a` | 157363 |
| `research/development-lineage/views/page-031.graph.json` | `sha256:9f0c6fbcf5457a3761fa6256bb7312c86d45abb4f358798b8bb8cf6c7fcac12d` | 157519 |
| `research/development-lineage/views/page-032.graph.json` | `sha256:9c56a96f2c2ec7bc8deea7678c5fad05714d0d871346e8d36576289c647ddb1f` | 153585 |
| `research/development-lineage/views/page-033.graph.json` | `sha256:eb14cc2122573f82b0400ab1f8d40cd6214864149c49d6b62e0cb7a79468a062` | 151232 |
| `research/development-lineage/views/page-034.graph.json` | `sha256:30b2dddb204d14ecf22914ee68cfcecce85129bee6b0a895ed097a77d1d9b2d0` | 148995 |
| `research/development-lineage/views/page-035.graph.json` | `sha256:d91445dd374826b6bb2c6ba4a4d140c4b0b91f30ddbfcf826d1367d568233cb2` | 150835 |
| `research/development-lineage/views/page-036.graph.json` | `sha256:546f30701278b84de61ef6c2674b8156699e292ba987b555d74a77fb5528709e` | 56726 |
| `research/development-lineage/views/page-037.graph.json` | `sha256:855fd552a02918a11da8d3a57e6279c808d9884558ee4e59acffca4cc75aef49` | 13439 |
| `research/development-lineage/views/section-.github.graph.json` | `sha256:7c4803e5c334f9b60439066ced9522acb4d1ae2523c0e574f654bdfe9d707da9` | 16297 |
| `research/development-lineage/views/section-agent-rules.graph.json` | `sha256:e3ff5f7d156c35bb37e5c063ef5d522baf424dcd59d0e0f9ce6a6090f053329d` | 14199 |
| `research/development-lineage/views/section-archive.graph.json` | `sha256:2567d836535d000c9b2fdcbfe660e7d2e8ba1cbf0adc1a36301ca66a3b49ccbf` | 66508 |
| `research/development-lineage/views/section-audit.graph.json` | `sha256:4ce45d12840169c016e659520a957df1135d701fd92a2fa36a2aa971e8f4e0c0` | 192331 |
| `research/development-lineage/views/section-connections.graph.json` | `sha256:55199039fa47c12988e89dc2e768e56168f7ebb751c1c40fefcf46cb0b22159e` | 55137 |
| `research/development-lineage/views/section-docs.graph.json` | `sha256:a1aba4fa634c4886cc9b3eac52e4ac7746fa275a2a41c95950aa4a6c8f316a6f` | 198801 |
| `research/development-lineage/views/section-examples.graph.json` | `sha256:a566fdeb82a0cc62a275ac6e8e98c1cf4c79080904679d2fc4f5c763ccd74d01` | 163843 |
| `research/development-lineage/views/section-lean.graph.json` | `sha256:9ef18d6a941ad000d54c8164b2473b5878f4abb0ff81e4b7cba3db3f4c20d34e` | 39182 |
| `research/development-lineage/views/section-licenses.graph.json` | `sha256:32133787a5da52959f982cfe2b94aad600fcd12344b4f62b172bb840000bcab2` | 22687 |
| `research/development-lineage/views/section-observations.graph.json` | `sha256:aceb47c955ba5963904bd81674b53d33da899ea6e8455d8a6c4f5437b89571f0` | 55730 |
| `research/development-lineage/views/section-repository-root.graph.json` | `sha256:9da9b116ff7950d142485e439b327bc64c93d16d9d35adb1e848d13af22f8692` | 45509 |
| `research/development-lineage/views/section-research.graph.json` | `sha256:1baf9f4c684d91e8dbda12d4741f85a4d0c0f5c22e90d77a2aa994213b49c183` | 639067 |
| `research/development-lineage/views/section-schemas.graph.json` | `sha256:b925d51015472b2b7e5bfe8d0ac4d9a6ff80a5a6bc2c7a66638e9b350eff5126` | 78118 |
| `research/development-lineage/views/section-scripts.graph.json` | `sha256:828eb066a52ebc613941f8c79bf0e226788aff77a34bdc2d7c0cae3c4e6caa08` | 160290 |
| `research/development-lineage/views/section-skills.graph.json` | `sha256:38cb3999b7bfee7395d846eb560c9899e9361ceb87c2007bc2310982762dd1b6` | 22655 |
| `research/development-lineage/views/section-src.graph.json` | `sha256:3661bae38798c7b3cf96eaef68791cc4e157eb2e27a7e3108660e0482f368ca8` | 255294 |
| `research/development-lineage/views/section-test.graph.json` | `sha256:0b116c5791d9d22991cfbf4386563b3042567ba40a63c14d41724f6e01f2c499` | 357364 |
