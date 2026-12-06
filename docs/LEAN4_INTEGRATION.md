# Lean 4와 USL

2026-11-09: NFS에 있는 toolchain의 광범위한 import 읽기에서 30초 초과를 재현했다.
`Usl.Export`는 `Lean` 전체 대신 command elaboration·pretty printer·공리 수집에 필요한
모듈만 import한다. 명제·54개 정리·허용 공리·444건 대조 및 30초 제한은 유지한다.
`readLean4Export`는 공통 bounded process runner를 사용해 POSIX에서는 timeout·취소·출력
초과 때 Lake와 Lean의 프로세스 그룹을 종료한다. Windows에서는 직접 자식 종료만
지원하며 이번 검증 대상은 Linux다. stdout과 stderr의 **합계**에 `maxOutputBytes`를
적용하고 잘못된 UTF-8은 거부한다. 실제 실행·실패와 반복 검증은 [감사 기록](../audit/README.md)을 따른다.

2026-11-06: `readLean4Export`의 Lean 프로세스는 `--threads=1`로 실행한다.
호스트 CPU 수와 무관하게 관측용 elaborator의 worker 수를 제한하며, 기존 30초
마감시간·출력 한도·정리와 공리 검사는 유지한다. 큰 호스트에서 기본 스레드 설정이
시간 초과한 뒤 단일 스레드 probe가 통과한 것이 변경 근거이며, 이 관측만으로
모든 지연의 근본 원인을 확정하지 않는다. 이후 같은 단일 worker의 memory/disk scratch 실행에서도 timeout이 재현되었으므로 worker 제한만으로 해결됐다고 판단하지 않는다. 최신 실패와 통과 범위는 [감사 기록](../audit/README.md)에 있다.

2026-09-28의 [Lean 범위 감사](../audit/LEAN_SCOPE_2026-09-28.md)는 당시 37개 그래프 모델 정리에 대한 역사 기록이다. 현재 실행 상태·자원 바인딩 모델의 범위와 수치는 이 문서의 아래 내용을 기준으로 한다. 실행 상태 모델을 우선하는 후속 계획은 [현재 상태와 다음 작업](CURRENT_STATE_AND_NEXT_STEPS.md)을 참고한다.

Lean 선언·증명과 외부 자원을 연결하는 경로, USL 자체 모델의 형식 검증을 모두 제공한다. 런타임은 TypeScript + Effect이며 Lean은 기존 증명 환경과 형식 검증을 담당한다. 새 DB는 만들지 않는다.

## Lean에서 연결할 선언 내보내기

`lean/Usl/Export.lean`의 `#usl_export`는 Lean 환경에 실제 존재하는 선언의 전체 이름, 종류, pretty-printed 타입, 전이적 공리 의존성, unsafe/partial 여부를 출력한다.

```lean
import Usl.Export

namespace Demo
def canDash (grounded : Bool) := grounded
theorem grounded (g : Bool) : canDash g = true → g = true := by
  intro h
  exact h
end Demo

#usl_export [Demo.canDash, Demo.grounded]
```

저장소 예제:

```sh
(cd lean && lake build)
npm run example:lean
```

`lean/` 안에서 실행해야 elan이 이 저장소의 `lean-toolchain`을 먼저 선택한다.
루트의 `lake --dir lean build`는 shim이 다른 기본 toolchain을 먼저 선택할 수 있다.

외부 Lake 프로젝트에서는 이 저장소의 `lean` 디렉터리를 로컬 Lake 의존성으로 등록한 뒤 `import Usl`을 사용한다. 프로젝트의 Lean 버전과 맞게 빌드해야 한다. 이 저장소에서 검증한 toolchain은 `lean/lean-toolchain`의 **4.33.1**이다. 기존 4.29/4.32 프로젝트까지 테스트했다고 주장하지 않는다.

선언 내보내기만 쓰는 파일은 `import Usl.Export`로 시작할 수 있다.
실행 예제는 [Dash.lean](../lean/Examples/Dash.lean)의 대시 선언 두 개만 읽는다.
기존 [Connections.lean](../lean/Examples/Connections.lean)은 같은 두 선언과 모델 정리 열 개를 함께 내보낸다.

## TypeScript와 연결

```ts
import { connectUsl } from "usl/adapters"
import { adaptLean4Export, readLean4Export } from "usl/lean4"

const connection = connectUsl({
  read: () => readLean4Export({ cwd: "/project", file: "Proofs/Export.lean" }),
  adapt: raw => adaptLean4Export(raw, {
    namespace: "project.proofs",
    source: { id: "project:proofs", locator: "file://my-host/project/Proofs/Export.lean" },
    bindings: [{
      declaration: "Demo.grounded", description: "이 정리는 명세의 지상 조건 문장을 형식화한다.",
      resource: { id: "spec:dash:grounded", types: ["urn:game:RequirementClause"], locator: "file://fixture/dash-spec.md" },
    }],
  }),
})
```

`readLean4Export`는 호스트가 지정한 `lake env lean --threads=1 --json FILE`을 실행한다. 쉘 문자열은 사용하지 않는다. 성공 종료, 정확히 한 개의 export, 입력 크기·출력 크기·시간 한도를 검사하고, 실행 전후 export 파일의 바이트가 같아야 결과를 반환한다. 잘못된 UTF-8 입력과 export 이후 컴파일 오류는 거부한다. `check.sourceDigest`는 BOM을 포함한 원본 파일 바이트의 SHA-256이다.

`adaptLean4Export` 자체는 순수 함수다. 이미 만들어진 export JSON을 읽을 수도 있다. 이 경우 실행 기록이 없는 보고를 검증된 실행으로 표시하지 않는다. 선언은 `leanDeclarationId(sourceId, fullName)`로 식별하고 원래 명제와 공리 목록을 metadata로 보존한다. locator는 export 소스의 증거 위치이지 일반 파일 resolver가 Lean 심볼을 해석한다는 주장이 아니다.

`lean4ResourceGraph`로 공통 자원 문법을 얻어 JSON-LD나 기존 MCP 파일 연결에 넘길 수 있다. 호스트가 명시적으로 구성한 MCP callback에서는 `connection.snapshot(undefined)`를 호출해 새 Lean 응답을 연결할 수 있다. 일반 MCP 클라이언트에는 실행 명령을 노출하지 않는다.

## 증명 결과의 해석

`#usl_export`는 `Lean.collectAxioms`를 사용한다. `sorryAx`가 직접·간접 의존성에 있으면 `USES_SORRY`로 보존한다. 사용자 정의 공리도 지우지 않는다. Lean 공식 문서의 [공리 의존성](https://lean-lang.org/doc/reference/latest/Axioms/)과 [증명 검증 범위](https://lean-lang.org/doc/reference/latest/ValidatingProofs/)를 따른다.

정리와 KG 개념·코드 사이의 `formalizes` 연결은 작성자의 대응 주장이다. Lean이 명제를 받아들였다는 사실과 실제 코드가 그 명제에 대응한다는 사실은 다르다. `observe`의 `semanticTruth`는 계속 `NOT_EVALUATED`다.

[실행 예제](../examples/lean4-workflow.ts)는 로컬 KG 예시 응답의 `game:dash` 개념, 명세 파일,
그중 “The player may dash only while grounded.”라는 문장을 구별한다. 정리의 `formalizes`
대상은 이 문장(`spec:dash:grounded`)이다. 원본 명세와 KG 예시 응답의 바이트 해시를 기록하고,
개념과 문장 사이에는 명세·KG 예시 응답의 역할도 보존한다. 이 대응은 로컬 fixture 범위다.
Lean에서 대시 허용이 지상 상태를 함의하는 타입을 검사하고, 허용·거부 양쪽의 예를 확인한다.
TS 구현에서는 지상·공중 × 음수·0·양수 쿨다운을 대조한다. 공중 대시를 허용하는 기존 반례는
이 조건에 실패한다. 0.35초 쿨다운 자체와 실제 게임의 시간 경과는 이 정리의 증명 범위 밖이다.
[명세 원문](../examples/fixtures/game-workflow/dash-spec.md) · [통합 시험](../test/lean4.integration.ts)

### Linux 실행 시간 진단

저장소 루트에서 `python3 -B scripts/diagnose-lean-startup.py Conformance`를 실행하면 임시 사본의
import 직후와 마지막 명령 직후에 Lean의 monotonic 시각을 기록한다. 같은 본문에 `--umbrella`를
주면 기존 `import Usl`로 비교한다. 두 실행 모두 1개 Lean 스레드와 30초 제한을 사용한다.
실행기는 전체 시간, 첫 Lean 프로세스 관측, import 직후까지의 시간, 본문 시간과 Linux
스레드가 NFS/RPC 대기 상태였던 표본 수를 출력한다. 표본 수는 I/O 대기 시간의 합이 아니다.

2026-12-06 NFS 도구체인에서 두 모드를 번갈아 3회씩 실행했다. 중앙값은 다음과 같다.

| Conformance 입력 | 실행 시작부터 import 직후 | 본문 | 프로세스 전체 |
|---|---:|---:|---:|
| 기존 `import Usl` | 2.669초 | 0.448초 | 3.974초 |
| 필요한 모듈만 import | 1.128초 | 0.456초 | 2.325초 |

두 모드에서 실제 Lean 스레드의 RPC 대기를 관측했다. 이 비교에서 줄어든 구간은 import 쪽이다.
같은 두 import 헤더에 대한 Lean `--stats`의 `number of imported bytes`는
1,067,992,816에서 730,819,680으로 줄었다. 이는 Lean이 보고한 매핑 크기이며 네트워크 전송량은 별도다.
과거 4건의 30초 초과 당시에는 구간 계측이 없어 그 실행의 원인을 확정할 수 없다. 이번 작업 중에도
혼합 예제의 일반 호출에서 30초 초과가 한 번 발생했다. 원격 파일시스템의 응답 시간에는 변동이 있다.
시간 진단은 성능 측정이고, 원본의 정리·444건 대응에 대한 합격 판정은 `npm run test:lean`이 수행한다.

이 실행은 신뢰한 호스트의 Lean/Lake 코드이며 sandbox가 아니다. import한 모듈과 `.olean`, 플러그인·toolchain을 포함한 전체 의존성 pin은 프로젝트 소유자가 관리한다. export 파일 digest 하나로 전체 증명 환경의 재현성·무결성을 인증하지 않는다. pretty-printed 타입 문자열의 digest는 Lean의 definitional equality 판정이 아니다.

## 형식 검증 범위

역할 이름을 가진 하이퍼그래프, 순수 실행 시도 상태, 휴대 가능한 자원 바인딩의 일부를 형식화하고 **54개 정리**를 Lean 4.33.1로 검증한다.

| Lean 소스 | 정리 수 | 모델 범위 |
|---|---:|---|
| [Core.lean](../lean/Usl/Core.lean) | 10 | 기본 하이퍼그래프, 링크 선택, 허용 읽기, 유한 홉 탐색 soundness |
| [Verification.lean](../lean/Usl/Verification.lean) | 20 | 경로·선택·읽기 예산의 정확성, 완전성, 보존성 |
| [Contracts.lean](../lean/Usl/Contracts.lean) | 7 | 구조 검사와 역할 방향 |
| [Attempt.lean](../lean/Usl/Attempt.lean) | 11 | durable intent, pin 일치 후 실행 권한, 종료 상태의 재시도 불가 |
| [Bindings.lean](../lean/Usl/Bindings.lean) | 6 | resource/representation ID와 환경 address 분리, 단일 선택, address 재바인딩 |

| 정리 | 보장 |
|---|---|
| `adjacent_symmetric` | 같은 링크의 참여자 사이를 역방향으로 탐색 가능 |
| `reachable_transitive` | 경로 합성 |
| `reachable_symmetric` | 역할 경로 제한이 없는 구조적 경로의 역방향 |
| `selected_link_original` | 선택한 링크는 원래 링크 그대로이며 참여자·역할을 보존 |
| `selection_preserves_wellformed` | 유효한 그래프의 링크를 선택해도 참조 무결성 유지 |
| `selected_read_allowed` | 선택한 읽기는 독립 허용 범위 안에 있음 |
| `deny_all` | 빈 허용 범위에서는 읽기 없음 |
| `narrower_reads` | 허용 범위 축소가 읽기를 확대하지 않음 |
| `reachableWithin_reflexive` | 시작 자원 자신은 홉 수와 무관하게 도달 |
| `reachableWithin_sound` | 실행 가능한 유한 홉 탐색의 성공에는 실제 경로 증거가 있음 |
| `reachableWithin_correct` | 탐색 성공 **↔ 해당 홉 예산 안에 경로 존재**, 모든 그래프·자원·자연수 예산에 대해 성립 |
| `reachableWithin_complete`, `reachable_iff_exists_budget` | 유한 경로가 있으면 충분한 홉 예산에서 반드시 찾음 |
| `PathWithin.mono/trans/symm`, `reachableWithin_monotone/symmetric/composition` | 예산 증가 시 도달성 유지, 경로 합성 시 예산 합산, 무방향 경로의 같은 예산 역방향 탐색 |
| `reachableWithin_false_iff` | 실패는 해당 홉 예산 안에 경로가 없다는 뜻이며 더 긴 경로를 배제하지 않음 |
| `reachableWithin_stays_in_graph` | 참조가 유효한 그래프의 선언된 자원에서 출발하면 도착 자원도 선언되어 있음 |
| `selected_link_iff`, `selectLinks_idempotent/commute` | 링크 ID 선택의 정확성, 반복 선택의 안정성, 선택 순서 독립성 |
| `selectReads_exact/idempotent/commute` | 읽기는 요청과 허용 범위의 교집합이며 반복·순서에 대해 안정적 |
| `admitted_read_exact`, `admitted_reads_budget`, `oversized_reads_rejected` | 중복 제거한 요청 수를 먼저 검사하고, 승인 결과는 요청·권한 안에 있으며 예산 이하; 초과 요청은 거부 |
| `validateGraph_correct` | 실행 가능한 구조 검사 성공 ↔ 모델의 구조 조건 만족 |
| `validGraph_wellformed`, `selection_preserves_validGraph/validation` | 구조 검사는 참조 무결성을 함의하며 링크 선택 후에도 유효성 유지 |
| `routedStep_correct`, `routedStep_original`, `no_routes_no_step` | 지정한 의미·진입 역할·이탈 역할에 맞는 원래 참여자 사이에서만 한 단계 이동; 빈 역할 정책은 이동을 허용하지 않음 |
| `authorize_requires_durable_intent_and_matching_pins` | `AUTHORIZED` 전이는 durable intent 상태와 `pinsMatch = true`일 때에만 가능 |
| `finished_attempt_cannot_retry`, `terminal_immutable` | 성공·불명확·거절 종료 상태에서 후속 전이는 없으며, 순수 상태 계약은 자동 재시도 권한을 만들지 않음 |
| `explicit_selection_requires_exactly_one`, `omitted_selection_requires_exactly_one` | 표현을 명시했을 때와 생략했을 때 모두 후보가 정확히 하나일 때에만 선택됨 |
| `rebind_preserves_resource_id`, `rebind_preserves_representation_ids`, `rebind_preserves_wellformedness`, `rebind_selected_locator_replaced` | 재바인딩은 resource ID와 representation ID를 보존하고, well-formed ID 목록을 유지하며 선택된 address만 바꿈 |

핵심 명제는 다음처럼 **실행 함수와 경로 명세의 동치**로 작성되어 있다. 유한한 예시만 열거한 정리가 아니다.

```lean
theorem reachableWithin_correct {graph : Graph} {start target : String} {hops : Nat} :
    reachableWithin graph start target hops = true ↔ PathWithin graph hops start target
```

`GraphValid`는 비어 있지 않은 자원 목록, 고유 자원·링크 ID, 비어 있지 않은 참여자 목록, 링크 내 고유 역할, 선언된 자원 참조를 검사한다. 문자열 문법, 의미 선언 목록, locator 파싱, metadata, 출처 참조와 descriptor ID 충돌은 이 모델 밖이다. `RoutedAdjacent`는 원래 링크와 참여자 및 일치하는 정책의 존재 증거를 요구한다. 방향을 지정한 역할 탐색에는 무방향 경로의 대칭성 정리를 적용하지 않는다.

```sh
npm run test:lean
```

위 명령은 라이브러리를 빌드하고 [ProofAudit.lean](../lean/Examples/ProofAudit.lean)의 54개 정리를 export한다. [ModelTheorems.lean](../lean/Examples/ModelTheorems.lean)은 다섯 모델 모듈의 컴파일 색인(`.ilean`)에서 공개 선언을 읽고 Lean 환경에서 종류가 정리인 이름을 모은다. 두 목록은 정확히 일치해야 한다. 각 정리가 unsafe/partial이 아니며 전이적 공리 의존성이 `propext`, `Classical.choice`, `Quot.sound` 안에만 있는지도 검사한다. `sorryAx` 및 사용자 정의 공리 의존성은 이 감사에서 실패 처리한다. 일반 export는 외부 선언의 사용자 공리를 보존한다.

[Conformance.lean](../lean/Examples/Conformance.lean)의 실행 결과를 실제 TS 구현과 다음 **444건** 대조하고 별도로 Lean 경계 예시를 검사한다.

- 100개 경로: 순환, 고립 자원, 다자 관계, 0–3 홉.
- 80개 역할 이동: 서로 다른 출발·도착 자원 20쌍 × 빈 정책·정방향·역방향·양방향 정책. 발견된 TS 경로의 의미와 진입·이탈 역할도 검사한다.
- 192개 읽기 예산: 허용 목록 32조합 × 예산 0–5. 초과 요청은 resolver 호출 전에 실패하고, 승인 시 실제 호출 자원이 모델과 일치한다.
- 11개 구조 검사: 정상·빈 자원 목록·중복 ID·빈 참여자·중복 역할·미선언 자원·링크 선택·단항 링크·여러 역할에 같은 자원·빈 링크 목록.
- 7개 상태 trace: 계획·intent 기록·권한 부여·실행 전 거절·미시작 종료·성공·불명확 종료.
- 48개 상태 전이: 6개 phase × 8개 event의 전 표. Lean의 `none`은 TypeScript의 전이 거절과 대조한다.
- 5개 표현 선택: 명시 선택, 누락 선택, 없는 표현, 여러 표현의 모호성을 대조한다.
- 1개 실제 relocation: 임시 workspace의 `before/item.txt`와 `after/item.txt`를 `resolveResourceRepresentation`으로 해석해 resource ID와 representation ID는 같고 locator만 달라지는지 확인한다.

실제 Lean 실행의 간접 `sorry`, export 이후 오류, 중복 export, 실행 제한도 검사한다. 홉 예산 초과와 전역 비도달성의 차이, 역할 탐색의 비대칭성, 도달성이 읽기 권한을 부여하지 않는다는 세 경계 예시도 Lean에서 검사한다. [검증 기록](../audit/LEAN_PROOFS_2026-09-14.md)을 참고한다.

2026-12-06 적대적 검증에서 기존 대조기는 전체 행 수가 같으면 일부 입력 조합의 누락을 놓쳤다. 현재 대조기는 각 묶음에 필요한 입력 조합과 출현 횟수를 먼저 확인한다. 일곱 묶음에서 각각 한 행을 다른 행으로 대체한 경우와, 실제 이동 사례의 자원 ID 또는 표현 ID를 바꾼 경우를 모두 거부했다. 별도 빌드에서 속성이 붙은 공개 정리를 하나 추가하고 감사 목록에서 생략한 경우에도 누락된 이름이 검출됐다. [통합 시험](../test/lean4.integration.ts)

54개 정리는 **Lean의 순수 모델에 대한 증명**이다. `Attempt.lean`은 OS 프로세스가 실제로 시작·종료했는지, fsync가 영속됐는지, 영수증이 외부 효과와 원자적인지를 모델링하지 않는다. `Bindings.lean`은 ID 선택과 address 교체만 모델링하며 filesystem realpath·symlink containment, Git/HTTP 내용, worktree, 네트워크를 증명하지 않는다. TypeScript의 parser·compiler·해시·BFS 전체 구현, locator 정규화, 외부 resolver, 사용자 의미 대응도 형식 증명하지 않았다. 모델의 일반 탐색은 홉 예산만 다루며 TS의 자원·링크·방문 예산과 최대 32홉 제한까지 완전성을 주장하지 않는다. 역할 정책의 증명은 한 단계 이동에 관한 것이다. TS와 모델의 연결은 444개의 유한 대조 테스트이며 전 프로그램 refinement proof나 OS·외부 시스템 보증으로 표기하지 않는다.
