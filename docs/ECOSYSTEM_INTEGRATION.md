# USL · HSWM · HOH · 입운구 · 인역강 통합

USL의 `federation/v1` 어댑터는 여러 owner가 제공한 graph snapshot을 하나의
namespace에서 탐색하고, 명시적으로 선택한 관계를 기존 HSWM 전달 계약으로
넘긴다. SDK, `usl adapt --format federation`, 등록된 MCP file connection에서
사용할 수 있다. 원격 운영 서비스나 학습기를 자동으로 시작하지 않는다.

## 대상과 질문

| Owner | 입력 또는 소비 계약 | 확인하는 질문 |
| --- | --- | --- |
| HOH (`github:repo:1403344750`) | `backendReality` → `realityPropertyGraph` | 선택한 backend component가 어느 원본 owner에 속하는가? |
| THE_GREAT_FLOW, 인역강 (`github:repo:1403344274`) | `workspace.make_graph` → `usl_projection` | 명시적으로 선택한 문맥에서 다른 owner 자원까지 경로가 있는가? |
| orbital_motion_cloud, 입운구 (`github:repo:1403344489`) | `graph/placement.usl.json`; `make_plan`, `validate_plan`, `invariant` | 배치 후보가 등록·관측 조건을 지키고, 위치 변경이 의미를 보존하는가? |
| HSWM | `captureUslNativeSnapshot`; native/Python `hswm-usl project` | 같은 USL snapshot·관측·읽기 범위가 두 구현에서 같은 결과가 되는가? |

위 repository와 KG의 인물/페르소나 개념은 별개다. 페르소나 간 연관성으로
repository 동일성이나 실행 권한을 추론하지 않는다. 통합 시험의 bridge도
owner가 주장한 사실이 아닌, 시험 호출자가 선언한 문맥 연결이다.

```mermaid
flowchart LR
  H[HOH property graph] --> F[USL federation]
  T[인역강 property graph] --> F
  O[입운구 resource graph] --> F
  F --> C[명시 bridge와 제한된 문맥 탐색]
  F --> S[명시 link 선택과 전체 역할 보존]
  S --> R[읽기 정책에 따른 USL 관측]
  R --> P[HSWM snapshot 검증과 두 projector]
  B[별도 USL 배치 시험 graph] --> Q[실제 OMC planner와 invariant]
```

마지막 배치 시험은 합성 host·관측·자원을 사용한다. HSWM 결과가 실제 OMC
이동을 실행하는 운영 파이프라인을 이 다이어그램이 주장하지는 않는다.

## 입력과 정체성

구현은 [federation.ts](../src/integrations/federation.ts), 회귀 검사는
[federation.test.ts](../test/federation.test.ts)에 있다.

`FederationInput`은 다음 필드를 받는다.

- `schema: "usl-federation/v1"`, `namespace`
- `members`: `id`, `format` (`property-graph` 또는 `resource-graph`), 원본 JSON
  문자열 `source`. Property graph에만 `kgSource`를 지정할 수 있다.
- `bridges`: 호출자가 선언하는 `id`, `description`, `participants`.
  각 participant는 `role`, `member`, owner의 native resource ID인 `resource`다.
- 선택적 `selection.links`: 결과에 남길 정확한 link identity 목록.

`federationIdentity(member, nativeId)`는 JSON tuple 문자열을 반환한다.
`federationBridgeIdentity(id)`는 owner ID로 사용할 수 없는 `$bridge` 공간을
사용한다. 같은 native ID 또는 locator를 쓰는 서로 다른 owner를 자동 합치지
않는다. Owner alias와 native ID를 유지하면 checkout 위치를 바꾸어도 identity는
유지된다. Locator를 바꾸면 source/plan digest는 달라지므로 기존 pin은 재검토한다.
이 어댑터 자체는 파일 복사·백업·workspace 재바인딩을 수행하지 않는다.

Bridge는 2~16개의 서로 다른 role, 최소 2개의 owner, 존재하는 resource를
요구한다. Role은 방향을 해석하는 근거이며, bridge 자체에는 자동 실행 순서나
인과 의미가 없다. 의미 설명은 `CALLER_DECLARATION`, `NOT_EVALUATED`,
`NOT_GRANTED`를 기록한다. Bridge가 없어도 각 owner 내부 관계는 보존되지만,
owner 사이 경로를 새로 만들지는 않는다.

선택은 전체 입력 검증 후 적용한다. 선택한 hyperedge의 participant와 meaning을
통째로 보존하며, 다른 incident edge를 자동 추가하지 않는다. 단항 자원 설명이
필요하면 `resourceDescriptorId(nativeId)`로 얻은 link도 명시 선택한다. 빈 목록,
중복, 없는 link는 실패한다. 선택 밖의 잘못된 owner graph도 실패한다.

전체 원문과 선택은 하나의 `source.digest`에 묶인다. 결과 receipt는 기존 계약에
따라 source·plan·identity·결과를 묶는다. 원문 순서만 바뀌어도 raw digest는
달라질 수 있다. Digest로 원문을 복원할 수는 없으므로 재현 가능한 장기 기록에는
owner revision 또는 원문 snapshot의 별도 보존이 필요하다.

입력은 최대 1 MiB, owner는 8개, bridge와 선택 link는 각각 128개다. 소비자의
상한은 별개다. HSWM은 자원·meaning·link 목록마다 최대 64개를 받는다. 실제
세 owner의 전체 snapshot은 57 resources, 67 links였고 bridge를 추가하면
68 links가 되어 이 상한을 넘었다. 통합 시험은 bridge와 선택 OMC 단항 설명만
전달한다. 상한을 올리거나 관계를 조용히 잘라내지 않는다.

## 사용

SDK에서는 기존 `connectUsl`의 `adapt`에 `adaptFederatedGraph`를 넣는다.
원본을 얻는 `read` 콜백과 관측 allowlist는 호출자가 제공한다.

```ts
import { Effect } from "effect"
import { connectUsl } from "usl/adapters"
import { DEFAULT_USL_POLICY } from "usl/application"
import { adaptFederatedGraph, federationIdentity } from "usl/federation"

// raw는 owner가 선택한 source 문자열들과 bridge를 담은 FederationInput JSON.
const usl = connectUsl({
  read: () => Effect.succeed(raw),
  adapt: adaptFederatedGraph,
  policy: { ...DEFAULT_USL_POLICY, allowedLocators: [] },
})
const result = await Effect.runPromise(usl.context(undefined, {
  focus: federationIdentity("hoh", "component:python-feedback"),
  target: federationIdentity("great_flow", "workspace:persona:monsoon"),
}))
```

로컬 원문에는 private 경로가 포함될 수 있으므로 owner의 ignored 설정 영역에
보관한다. 예시 namespace `ecosystem.selected`는 입력값과 정확히 일치해야 한다.

```sh
npm run usl -- adapt --format federation \
  --graph .usl/local/ecosystem.json --namespace ecosystem.selected --operation check
npm run usl -- adapt --format federation \
  --graph .usl/local/ecosystem.json --namespace ecosystem.selected \
  --operation context --focus '["hoh","component:python-feedback"]' \
  --target '["great_flow","workspace:persona:monsoon"]'
```

기존 MCP config의 `connections`에 다음 항목을 등록할 수 있다. 전체 config의
`allowedLocators`, byte/resource 상한과 다른 필수 필드는 기존 계약 그대로다.
Graph 경로는 config 파일 기준이며 tool 입력은 파일 경로를 받지 않는다.

```json
{
  "ecosystem": {
    "graph": "ecosystem.json",
    "namespace": "ecosystem.selected",
    "format": "federation"
  }
}
```

CLI와 MCP는 외부에 지정한 namespace와 graph의 namespace가 다르면 거부한다.
`check`·문맥 탐색 성공은 locator 읽기나 HSWM 실행 권한이 아니다.

## 저장공간과 배치의 상호 연결 — 2026-10-18

입운구의 공간 리밸런싱은 USL 자원 연결을 소비하고, USL은 입운구가 확정한
배치를 소비한다. 각 owner의 원본 ID와 실행 책임은 유지한다.

```mermaid
flowchart LR
  S[storage-tier의 등록·관측·봉인] --> A[입운구 adaptive 어댑터]
  U[명시 USL resource / representation 매핑] --> A
  A --> G[USL 자원·작업 그래프와 순위 제안]
  G --> C[storage-tier 기존 검증·백업·이동·원본 회수]
  P[입운구 closed-file 배치 확정] --> E[export-current]
  E --> R[USL placement 검증·위치 해석]
  R --> U
```

두 이동 경로를 혼동하지 않는다. `placement.py`는 등록된 작은 closed file을
복사·검증하고 locator를 바꾸며 원본을 보존한다. 큰 storage dataset의 실제
이동과 원본 회수는 기존 `storage-tier adaptive cycle`이 담당한다. 새 그래프나
순위 제안만으로 cycle이 실행되거나 데이터가 삭제되지 않는다.

입운구 `scripts/storage_rebalance.py usl-adaptive`는 명시한 owner-local context,
USL 매핑, current-placement 파일만 읽는다. `graph`는 원본 `storage:*` ID를
유지한 `usl-resource-graph/v1`과 작업 목록을 만들고, 매핑한 USL ID와
representation을 별도 매핑 노드와 `explicit-owner-storage-mapping` 관계로
연결한다. 서로 다른 ID를 자동으로 같은 자원으로
합치지 않는다. `submit`은 owner가 허용한 DEMOTE 후보의 기존
`storage-agent-proposal/v1`만 만들며, `lease`는 기존 `storage-tier adaptive use`
호출 제안을 만든다. KEEP 자원도 사용 보호 lease를 제안할 수 있지만 이동
후보로 제출할 수는 없다. 만료·capability·봉인·registry/semantic pin을 검사한다.
회수량은 `estimatedReclaimableBytes`이며 실제 회수 증거가 아니다.

반대 방향은 [omc-placement.ts](../src/integrations/omc-placement.ts)의 공개 SDK
`usl/omc-placement`가 담당한다. 입운구 `placement export-current`는 USL을
호출하지 않고 확정 state와 COMPLETE operation receipt를 검사한 후
`omc-usl-placement-current/v1`을 내보낸다. 부트스트랩 generation 0에는 operation이
없다. 실행 중인 입운구 publisher 자체도 owner tool pin과 일치해야 한다.
설정·state·등록된 도구 파일은 배치 자산으로 선택할 수 없고 hardlink 별칭도
거부한다. 제어 파일을 고정해 두어 export와 USL 해석 사이의 부트스트랩 순환을
피한다. 두 서비스가 서로를 자동 실행하는 구조는 아니다.

소비자는 별도의 신뢰한 owner 경로에서 얻은 다음 expectation을 제공한다.

- 현재 `stateGeneration`, `stateDigest`, `operationDigest`.
- 검토한 `registrationDigest`, `semanticDigest`, `ownerImplementationDigest`.
- 전체 export의 canonical JSON SHA-256인 `exportDigest`.
- 선택적으로 이전 `{stateGeneration, stateDigest}` checkpoint.

`stateDigest`는 원본 state가 없으면 행 내용을 검증할 수 없는 불투명한 해시다.
따라서 전체 export pin도 필수다. 알 수 없는 입력에서 pin을 복사해서 자기 자신과
비교하는 것은 인증이 아니다. 새 사용마다 owner의 현재 상태를 확인해야 하며,
이 SDK가 원격 freshness나 권한을 스스로 조회하지는 않는다. 체크포인트는 rollback과
같은 generation의 fork를 거부한다. 단순 과거 digest만으로 최신성을 증명하지 않는다.

```ts
import { resolveOmcPlacement, bindOmcPlacementGraph } from "usl/omc-placement"

// currentExport와 expected는 신뢰한 owner transport/등록에서 각각 확인한다.
// localRoots는 이 컴퓨터의 기존 등록. 이동 후에는 해당 root만 바꿀 수 있다.
const selected = { resource: "usl:memory:example", representation: "memory-current" }
const location = await resolveOmcPlacement(currentExport, expected, selected, {
  workspaces: localRoots,
})
const rebound = await bindOmcPlacementGraph(ownerGraphJson, currentExport, expected,
  [selected], { workspaces: localRoots })
```

Graph binding은 owner graph의 semantic digest도 비교하고 선택한 locator만 바꾼다.
다른 소비자 graph에 연결할 때는 `resolveOmcPlacement`로 명시한 자원 하나를
해석한 후 해당 소비자의 graph 계약을 적용한다. Workspace root는 export에서
받지 않으며, 기존 resolver의 경로 범위·symlink 검사와 선택 규칙을 유지한다.
Python owner와 JavaScript의 JSON 숫자·문자열 key 정규화가 달라 digest가
일치하지 않는 graph도 거부한다. 이 비교를 범용 RDF/JSON canonicalization으로
주장하지 않으며, 해시를 조용히 다시 발급해 의미 검사를 통과시키지 않는다.

`CURRENT`는 **확정된 배치 상태**라는 뜻이다. `contentDigest`와 `contentBytes`는
등록된 내용 pin이며 export/resolve가 현재 바이트를 읽었다는 뜻이 아니다.
영수증은 `contentVerification: NOT_PERFORMED`, `access: NOT_GRANTED`를 명시한다.
실제 읽기는 기존 scoped owner 권한으로 수행하고 `inspectResourceBinding` 등의
bounded 관측에서 digest와 byte count를 다시 비교해야 한다. 이후 사용까지의
원자적 동일성이나 자동 권한 갱신을 이 receipt가 보장하지 않는다.

[회귀 검사](../test/omc-placement.test.ts)는 컴퓨터/root 변경, graph 의미 보존,
오래된 상태·fork·행 변조·잘못된 등록·누락한 선택·경로 탈출 거부를 검사한다.
배치 후 바이트가 바뀌면 위치 해석과 내용 검증이 서로 다른 결과를 내는 것도
확인한다. 리밸런싱 후보가 없으면 NOT_READY이고, 공간 확보를 성공으로 표시하지 않는다.

실제 기존 canary에서도 새 exporter → `resolveOmcPlacement` → graph binding →
별도 bounded inspection을 실행했다. Fresh owner status·등록·publisher source를
대조했고 generation 1과 stable ID를 유지한 481바이트 파일의 실제 해시가 일치했다.
새 이동이나 원본 회수는 실행하지 않았다.

- Owner exporter 구현: OMC `1bd6a5f`, storage graph와 매핑 관계: `b3dff0a`.
- Current export digest: `sha256:6c4981a3a16ada5934b46cd09a29c66bfc2130cc0903c6ccb928d0b40e3202e7`.
- Content digest: `sha256:aed628e57bb98611fc7a582476801e006609cc3ea6e1963b5d1ca7081e02198a`, inspection `MATCH`.

반대 방향의 Python adapter → 실제 USL `adaptResourceGraph` 시험도 합성 후보로
통과했다. 처음 발견한 미지원 `urn:` locator를 scoped `kg://storage-tier/…`로
고쳐 원본 storage ID를 유지했다. 저장 자원과 OMC 매핑의 scoped KG locator는
`DECLARED_SYMBOLIC_UNRESOLVED`인 graph 주소이며 실제 KG 등록이나 읽기 권한을
만들지 않는다.

**2026-10-18 13:36:40 UTC**의 실제 `storage-tier adaptive plan`은 56개 모두
`KEEP / ALREADY_ON_BULK`, DEMOTE 0개였다. Plan digest는
`sha256:345b9b436c8c8f1b7f7eb1fb0a9811fc78264781950a443a538d3d297b1ca263`이다.
해당 storage ID들과 OMC 자산을 연결하는 실제 owner 매핑도 아직 없으므로 운영
submit/lease/cycle은 실행하지 않았다. 실데이터 리밸런싱을 연결하려면 실제로
어떤 저장 자원과 배치 자원이 연결되는지 owner-local 매핑에 명시하고, 기존 storage owner가 새롭게
허용한 이동 후보와 신선한 context를 받아야 한다. 합성 매핑으로 이 조건을
대체하지 않는다. 현재 공간 여유 문제가 해결됐다는 주장은 하지 않는다.

이번 USL 검증은 새 placement 및 기존 binding 회귀 16건, 실제 Python exporter와
planner 통합 5건, strict typecheck·build·문서 링크 검사를 통과했다.
전체 600건 회귀 결과는 아래의 이전 실행 기록이며 이번 변경 후 재실행한 결과로
표시하지 않는다.

## HOH 매핑과 추가 공간 회수 조사 — 2026-10-18

HOH도 같은 USL 연결 계약을 사용한다. 기존 `backendReality → realityPropertyGraph`
export는 API/MCP에 연결돼 있다. 별도 portable binding에는 현재 parser가 허용하지
않는 root 부가 필드가 남아 있었고, HOH `c125cc4`에서 이를 제거했다. 원래 ID와
representation 세 쌍은 유지했다.

| 논리 자원 | Representation | Workspace 내 경로 |
| --- | --- | --- |
| `repository:hoh` | `hoh-interface-working-copy` | `.` |
| `urn:hoh:recommendation-runtime` | `hoh-native-recommendation` | `backend/ts/src/programFeed/HswmNative.ts` |
| `repository:company-backend` | `hoh-backend-working-copy` | `backend` |

[실제 HOH binding 검사](../test/hoh-bindings.integration.ts)는 owner가 명시한
checkout의 binding을 현재 USL로 읽고, 작은 임시 작업환경에서도 같은 ID·상대
경로를 유지하는지 검증한다. 파일 내용 동일성이나 배포 이미지 갱신을 뜻하지 않는다.
HOH unification 검사와 USL opt-in 검사 1건, typecheck가 통과했다.

실제 배포의 저장 경로도 기존 승인된 대상으로 한정해 읽기 전용으로 확인했다.
HOH의 `scripts/export-usl-storage.py`는 그 관측과 독립된 기대 해시·호스트·container
범위·최대 900초 유효기간을 받아 다음 경로를 property graph로 만든다.

```mermaid
flowchart LR
  H[HOH repository] --> D[관측한 deployment instance]
  D --> M[data bind mount]
  M --> F[VM100 ext4 filesystem]
  F --> V[VM100 virtual disk]
  V --> P[관측한 Proxmox node의 local-lvm pool]
```

관측 시각은 **14:58:34 UTC**이며, 실제 USL에서 repository→pool 경로가 5 hop
`FOUND`였다. Filesystem과 virtual disk를 별도 자원으로 유지하고, pool ID에
Proxmox node를 포함하므로 다른 호스트의 같은 이름인 `local-lvm`과 합쳐지지 않는다.
CT307과 VM100은 별도 디스크지만 같은 pool에 속한다. CT307의 bulk dataset을
HOH 데이터와 같은 것으로 취급하지 않는다. Container mount와 source provenance는
owner-local 0600 관측 파일에 보관했다. 개인 workspace root와 credential을 공개
등록하거나 새 접근 권한을 생성하지 않는다.

- Exporter 보강: HOH `fa181c3`; focused pytest **6 PASS**.
- 실제 관측 digest: `sha256:6a79b2c959448d6fef960522f93f31f4b2965c77f1a9429aac292fc421453d03`.
- USL graph digest: `sha256:d8cc15fe452aeca5d7660e5521688bb01ac47e0af399565839dcb2d2a1296333`.

이 관측은 배포·저장 구조의 당시 상태이며 지속적인 freshness나 바이트 검증이
아니다. Exporter는 호스트를 직접 조회하거나 서비스를 변경하지 않는다. 후속
실행은 새 owner 관측과 기존 scoped authorization을 별도로 확인해야 한다.

저장소에는 작은 closed-file 배치와 독립적인 native registry projection을 추가했다.
실제 `storage-adaptive-graph/v1`의 policy `MANAGES`와 `HOST_ADAPTER_FOR` 관계를
USL graph에 옮긴다. **실제 storage ID 56개 + policy + OMC capability**, 자원 58개와
관계 57개를 해석했고, 특정 등록 자원과 capability를 향한 USL 문맥 질의도 `FOUND`였다.
이는 관리 관계이며 데이터 이동, KG 발행, HSWM 실행이나 접근 권한이 아니다.

입운구 `62246ac`의 registry exporter는 독립된 native graph digest pin과 source
참조·authority·edge endpoint·중복을 검사한다. `HOST_ADAPTER_FOR`를 원래 의미로
보존하며 실행 준비 상태로 승격하지 않는다. 현재 private 원본 digest는
`sha256:9434f293d1c3c45e0fec59b0ad59a34b9d36b56992f76c4372b5f72219c54ef0`이고,
투영한 graph의 canonical digest는
`sha256:b5c3f187cef4aea06cf3929d5d0bbe953db4c39dec64a2b51b0ebc25446a7b5b`이다.
해시는 입력 식별자이며 source 자체의 인증이나 현재 파일 내용 확인을 대신하지 않는다.

두 관측을 ignored `.usl/local/hoh-storage-mapping-20261018/`에 0600 snapshot으로
등록했다. `mcp.json`의 고정 connection은 `hoh-storage`와 `omc-storage`이며,
`allowedLocators`는 비어 있다. **15:06:12 UTC**에 실제 stdio MCP에서 다음을
검증했고 임시 server/client를 종료했다.

- 두 connection의 `check` 성공.
- HOH repository→pool 5 hop, storage policy→등록 dataset 및 OMC capability 각 1 hop `FOUND`.
- `observe`는 설정대로 `DENIED`, resolver 호출 0회.
- OMC connection에서 HOH resource를 요청하면 unknown identity로 거부.

관측 snapshot을 조회하는 로컬 도구 등록이며 백그라운드 service나 자동 갱신을
설치한 것은 아니다. 새 실행의 admission에는 fresh owner 관측이 필요하다.
HOH 저장 그래프 6개 pytest, 실제 portable binding 1개 opt-in 검사, OMC 관련
unit 검사 18개가 통과했다. OMC의 별도 opt-in USL 검사는 기본 unit 실행에서
제외하며 실제 adapter/MCP 호출 결과를 위에 따로 기록했다.

새 용량 관측은 이전 97%대 기록과 구분한다. **14:53:45 UTC**의 `storage-guard`
관측은 thin pool 85.05%, metadata 3.65%, root 여유 약 44.08GB였다. 이 차이를
이번 매핑 작업의 회수 실적으로 귀속하지 않는다. 같은 시점의 등록된 cold dataset
56개는 모두 bulk에 있어 DEMOTE 후보가 없었다.

| 추가 조치 후보 | 현재 근거 | 판단 |
| --- | --- | --- |
| data-01 containerd를 별도 ext4 bulk로 이관 | 할당량 21,066,989,568B; 대상 여유 약 19.08TB | 실제 후보. 18개 container 중 15개 실행 중이며 무중단 failover 미검증 |
| 같은 VG의 free extents로 pool 확장 | 1,652,555,776B | 용량 확장이지 회수가 아님. 80% 목표에 필요한 약 19.70GB를 해결하지 못함 |
| 기존 cold dataset 추가 이동 | 56개 모두 `ALREADY_ON_BULK` | 현재 추가 회수 후보 없음 |

Containerd 할당량 전체가 독점 thin block으로 반환된다는 가정에서만 pool은
계산상 약 79.65%가 된다. `du` 할당량은 실제 반환량이 아니므로 현재 회수량은
미측정이다. Owner plan은 `HOLD_SERVICE_CONTINUITY / NOT_EXECUTABLE`이며
계획 digest는 `sha256:95b984e34db654f26ea5e311d098519515b028063d9463a273659f5cae39d233`이다.
80%는 리밸런싱 해제 목표이고 SSD 작업 admission의 70% 기준과 다르다. 같은
관측에서 70% 미만까지는 약 58.71GB가 필요하므로 이 후보 하나로 SSD 작업이
재허용된다고 볼 수 없다. 현재 정책이 허용하는 작업은 계속 bulk를 사용한다.

무중단 조건에서 다음 순서는 서비스별 임시 대체 경로와 복구를 먼저 검증하고,
등록된 별도 저장소로 일관된 복사본을 만든 뒤 최종 쓰기를 정지·동기화하여 경로를
전환하는 것이다. 기존 이미지·rollback 버전·container identity를 보존하고,
기동·데이터·복구 검사가 통과한 뒤에만 기존 사본을 회수한다. 실제 파일 해제 후
TRIM과 host pool 전후 관측으로 반환량을 확인한다. 현재는 이 전환을 실행하거나
서비스를 중단하지 않았다.

## 매핑 재검증과 원본 고정 — 2026-10-18

등록된 snapshot을 실제 stdio MCP로 검사하면서, 기존 file connection은 내용이
다른 유효 JSON으로 바뀌어도 새 입력으로 받아들인다는 점을 확인했다. 동적
connection에는 의도한 동작이지만, 검토한 owner snapshot에는 고정된 원본 검사가
필요하다. [MCP 설정](MCP.md)에 선택적 `expectedSourceDigest`를 추가했다.
제한된 한 번의 파일 읽기에서 얻은 같은 바이트를 SHA-256으로 비교한 뒤
decode/adapt한다. 내용이나 줄바꿈이 달라도 거부하고 이전 성공 결과로 대체하지
않는다. 기존 pin 없는 connection의 동적 갱신은 유지한다.

실제 두 private connection에도 앞서 검증한 파일 바이트 해시를 등록했다. 기존
sidecar의 `graphDigest`는 key를 정렬한 JSON 해시이고 `sourceAdapterDigest`는
compact JSON 문자열의 해시다. 새 설정의 pin은 **파일의 줄바꿈까지 포함한 원본
바이트 해시**이므로 서로 혼동하지 않는다. 이것은 무결성 비교이며 owner 인증,
관측 최신성, profile 파일의 고정, 읽기·이동 권한을 추가하지 않는다.

[실제 MCP 회귀 검사](../test/owner-storage-mcp.integration.ts)는 private bundle을
명시한 경우에만 실행하며 `historical` 모드를 요구한다. 원본은 읽기만 하고
변조 시험은 0600 임시 사본에 수행한다. 공개 fixture에 private 경로를 복사하지
않으며 실패 로그에도 MCP 응답 본문을 출력하지 않는다.

- 원래 connection의 `check`, HOH repository→mount→filesystem→disk→pool의
  정확한 5단계 경로, 입운구 policy→지정 dataset/capability 경로가 통과했다.
- 두 connection의 `observe`는 모두 `DENIED`, resolver 호출 0이었다. 호출자가
  읽기 범위를 넓히거나 다른 owner의 ID·없는 link·경로를 connection으로 전달하면 거부했다.
- Bundle 전체를 다른 root로 복사해 같은 설정으로 실행했을 때 identity, source
  pin, 문맥 결과가 같았다. 관계 삭제 및 줄바꿈 추가는 거부했고 원본 바이트로
  복구하면 다시 성공했다. 이는 등록 bundle의 이동 시험이며 실제 다른 컴퓨터의
  인증·네트워크·mount 환경까지 시험한 것은 아니다.

현재 owner 입력은 별도로 확인했다. HOH `d8ebfe4`의 exporter는 명시적
`--source-root`에서 관측 provenance의 source 바이트를 다시 해시하고 runtime
host를 별도 pin한다. **15:35:50 UTC**의 새 읽기 전용 관측은 실제 USL에서
repository→pool `FOUND`였고, 추가된 `RUNS_ON` 관계를 따라 최단 경로는 4단계였다.
이전 14:58 관측은 현재 시각의 exporter 검사에서 stale로 거부됐다. 등록된 MCP
bundle은 이전 스냅샷을 계속 명시적으로 조회하며 최신 관측으로 자동 교체하지 않는다.
HOH exporter 검사 7개와 실제 portable binding의 root 이동 검사 1개가 통과했다.

입운구 검사에는 opt-in 실제 USL adapter를 켜서 **19/19, skip 0**을 확인했다.
새 native graph의 전체 digest는 과거 v2와 달랐지만, 선택한 58개 resource ID와
57개 관계는 같았고 policy→지정 dataset/capability 질의가 다시 통과했다.
과거 graph를 현재 원본으로 재핀하지 않았다. 기존 isolated canary도 현재
publisher·등록·확정 state를 확인한 뒤 export→USL resolve→bind→bounded inspect를
다시 수행했다. Generation 1, 동일 stable ID, 481바이트와 기존 content SHA-256이
모두 일치했다. 이 재검증은 새 파일 이동·모델 호출·학습·공간 회수를 실행하지 않았다.

재현 시 private config의 절대 경로와 검사할 dataset ID를 환경 변수로 지정한다.

```sh
USL_ECOSYSTEM_NATIVE_TEST=1 \
USL_OWNER_STORAGE_SNAPSHOT_MODE=historical \
USL_OWNER_STORAGE_MCP_CONFIG="$PWD/.usl/local/hoh-storage-mapping-20261018/mcp.json" \
USL_OWNER_STORAGE_DATASET_ID=storage:dev01:hswm-research-source-20260928 \
TSX_DISABLE_CACHE=1 node --import tsx --test test/owner-storage-mcp.integration.ts
```

최종 USL 검증은 전체 기본 회귀 **608/608, skip 0**, 위 실제 MCP 회귀
**4/4**(상위 검사 1개와 시나리오 3개), strict typecheck·build·문서 링크 검사
통과다. 전체 회귀는 15:41:54–15:46:18 UTC의 managed bulk 실행
`2c47a69481994169a588db38a55d6718`, exit 0으로 기록됐다. 첫 시도는 공유 슬롯
상한으로 시작 전에 거부됐고, 다른 작업이 정상 종료한 뒤 재시도했다. 한도를
우회하거나 다른 작업을 중단하지 않았다.

## 후속 실제 실행과 남은 이동 조건 — 2026-10-18/19

사용자가 추가로 요청한 학습·실데이터 이동·공간 회수는 위 snapshot 검증과
별도로 추적한다. 2026-10-18 23:54:25–23:55:09 UTC에 기존 로컬 모델 transport로
새 HSWM contextual-bandit 상태 학습을 실행했다. 기존 등록은 보존하고 이번 요청을
근거로 같은 authored Boolean 범위·26회 호출·45분 만료의 private 등록을 만들었다.
Managed bulk job `6dd1ba8fa5ba432893a23345eda4b287`은 exit 0이며 임시 worker와
scratch는 종료·정리됐다.

| 새 실행의 관측 | 결과와 한계 |
| --- | --- |
| 실제 모델 호출 | 26회: baseline 8, train 8, final holdout 8, 새 프로세스 restart 2 |
| 저장된 학습 상태 | LinUCB activation policy revision 8, canonical state revision 10 |
| Holdout 정답 | 4/8 → 4/8; 개선 0%p. Restart 과제 정답 1/2 |
| 변경 대상 | Activation 통계. LLM 본체 가중치 변경 없음 |
| 데이터 범위 | 작성된 Boolean 과제. 실제 HOH 사용자 outcome 학습이나 자연 과제 일반화 근거가 아님 |

결과 `summary.json` SHA-256은
`74712ddc55046d4054d25ab56a5b9cfa5ecb512fca0f9e9e8383f0bda0f06f7a`다.
Owner-local `verification-v4.json`은 응답 바이트, 고정 evaluator/inference 계약,
선택한 역할, 상태 A/b 갱신, RDF parse를 재계산했다. 해당 파일 SHA-256은
`f4d3fc26613d3b51a4b733f5e4bd1e8c0fabe18c548c9f017394af1b8daa12bc`다.
과거 v3 checker의 source lock은 변경된 dist 파일 때문에 거부됐고 이를 새 PASS로
바꾸지 않았다. 새 검사도 전체 SHACL 재실행, 독립 outcome 진위 인증, 실행 당시
전체 runtime 바이트 고정이나 모델 revision 증명을 제공하지 않는다. 성능 개선이나
운영 모델 승격을 주장하지 않는다.

이 학습이 만든 **실제 revision-8 activation-policy 체크포인트 563 B**를
2026-10-19에 OMC의 별도 private 등록으로 bulk20와 backup4에 복사했다. 두 대상은
모두 `COPIED_AND_READBACK_VERIFIED`이며 원본은 보존했다. USL 리소스
`usl:hswm:activation-policy:20261018:v4`와 표현 `hswm_activation_policy_v4_json`은
유지되고, 새 배치 generation 1을 capture/resolve/bind한 뒤 primary의 bounded
inspect가 SHA-256 `2ff849dab49898b69bcc5af59136f59060ca5020075eb607ad939c295c66fa1a`와
`MATCH`였다. HSWM의 현재 `decodeActivationPolicy`도 새 primary 위치에서 이 내용을
읽어 revision-8 정책으로 수용했다. 이 복사의 회수 공간은 **0 B**이며 live journal
이전·운영 모델 승격·대용량 containerd 이전을 뜻하지 않는다.

Private OMC apply receipt의 원문 SHA-256은
`58894dff2261daaee6cae49afd656e557a357162109655f2d5126d661d58b9ea`,
USL proof의 원문 SHA-256은
`3f9fe389ccddc13067609503ab5a059e8f9f462513652a7a4293e96877ab7dc5`다.
2026-10-19 13:44 UTC의 별도 native decode readback 기록 SHA-256은
`378d72b546e62f63be80302bd4c2b3ec989fdc6d592369b8c15a4e278fa2a6b7`다.
이는 당시 복사본과 decoder의 관측이며 최초 학습 실행 당시 runtime 고정 증거는 아니다.
등록·계획·실행·현재 배치·검사 원문은 owner-local ignored 기록으로 보존했다.

공간 회수는 기존 Proxmox native 경로에서 CT307 root-only TRIM과 VM100 guest-agent
TRIM을 각각 한 번 실행해 exit 0을 확인했다. 같은 pool의 직접 LVM 관측은 각각
**85.74% → 85.55%**, **85.56% → 85.47%**였다. 서로 다른 두 관측 구간이며
동시 작업과 반올림이 있어 정확한 회수 바이트로 환산하지 않는다. 원본 파일·이미지·
DB 삭제, 서비스 중단 또는 데이터 이동은 이 TRIM 실행에 포함되지 않는다.
이 수치는 실행 담당 agent의 관측 보고다. 원시 실행 영수증과 정밀 타임스탬프는
보존되지 않아, 별도 private 기록에 `ATTRIBUTED_AGENT_OBSERVATION_NO_RAW_RECEIPT`로
표시했다. 위 체크포인트 복사의 보존된 원문 영수증과 같은 수준의 증거로 취급하지 않는다.

대규모 실데이터 이동은 아직 실행되지 않았다. 최신 registry의 56개 dataset은
이미 bulk에 있고, 닫힌 연구 캐시·보관함도 이미 이전됐다. 기존 CLI 판본 이전기의
현재 후보는 0개이며 열려 있는 실행 파일은 보존했다. Data-01 containerd의 보존된
2026-10-18 14:54 UTC 계획은 약 21.07GB와 전체 컨테이너 18개를 기록한다. 이후
실행 중 15개라는 관측 보고는 새 native 계획 원문이 없어 최신 실행 조건으로
확정하지 않았다. 무중단 전환이 검증되지 않아 `HOLD_SERVICE_CONTINUITY`가 유지된다.

**후속 T09 구현 전에는 storage-tier 자동 리밸런싱에서 USL 소비자 연결의 연속성이
보장되지 않았다.** 당시 ORCA의 `storage_relocation.py`는 복사·검증·cutover 후 기존 경로를
심볼릭 링크로 바꾸고 자체 registry의 `resolved_path`를 갱신한다. 현재 이 경로가
OMC placement generation을 발행하거나 USL binding을 자동으로 재설정하지는 않는다.
USL 일반 resolver는 등록 root 밖으로 향하는 링크를 거부하며, native observation은
root 내부 링크라도 거부하므로 기존 consumer는 `HOLD`할 수 있다. ID를 보존하는 것과
실제 파일을 계속 읽을 수 있는 것은 별도 조건이다.

필요한 연결은 이동 완료·목적지 readback 확인 후 owner가 같은 resource/representation
ID에 새 **실제 경로**와 generation을 원자적으로 발행하고, 소비자가 독립적으로
확인한 owner pins 및 이전 checkpoint로 다시 capture한 뒤 내용을 검사하는 것이다.
당시에는 이를 자동화하는 bridge가 미구현이었다. [OMC 회귀 검사](../test/omc-placement.test.ts)는
심볼릭 링크 전환 → 기존 준비 관측 `HOLD` → owner가 명시한 새 물리 배치에서 같은
ID·내용 해시 `PASS` → 이전 generation rollback 거부를 확인한다. 이 fixture는 실제
storage-tier 호출이나 자동 bridge 구현의 증거가 아니다.
이 누락은 [작업 그래프](../research/ecosystem-completion/plan.graph.json)의 T09에
처음 `PLANNED`/`NOT_RUN`으로 연결했다. 아래의 후속 구현·실행으로 한정된 완료 근거를 추가했다.
기존 T01–T08의 과거 한정 검증을 전체 자동 리밸런싱 완료로 확장하지 않는다.

별도 block-level 이전도 조사했다. Proxmox의 [디스크 이동 계약](https://github.com/proxmox/pve-docs/blob/master/generated/qm.1-synopsis.adoc)은
원본 디스크를 기본적으로 보존하며, [실행 중인 VM의 storage 이동](https://pve.proxmox.com/wiki/Migrate_to_Proxmox_VE)도 지원한다.
그러나 현재 등록된 두 NFS backup storage는 같은 서버 endpoint이고 images 용도로
등록되어 있지 않다. 그 서버인 VM200의 boot disk를 자신이 제공하는 NFS에 옮기면
부팅·I/O 순환 의존성이 생긴다. VM100의 이전은 새 images storage의 쓰기·소유권
검증, 네트워크 부팅 의존성, backup/복구 검증을 먼저 해결해야 한다. 단순히 content
설정만 바꾸어 실행 가능으로 표시하지 않는다.

이 과정에서 HOH의 `HSWM_ACCESS_NOT_VERIFIED`는 실제 거부가 아니라 deployed
runtime의 초기 `UNATTEMPTED`를 표시한 상태임도 확인했다. 상태를 구분하는 소스
수정과 focused 검사만 수행했고 배포·재시작은 하지 않았다. HOH `c3ab845`는 공유
`ProgramFeed.ts`에 있던 다른 작성자의 MapleLineage 변경도 함께 포함한 mixed
commit이므로 독립적인 HSWM 수정 배포 단위로 사용하지 않는다. 기존 변경과
history는 보존했다. 위 로컬 학습 결과를 이 HOH 배포의 실사용 학습으로 연결하지 않는다.

## storage-tier workspace 연결 — 2026-10-19

T09는 등록된 닫힌 디렉터리의 이동 결과를 **매 읽기마다 자동 반영**한다. USL의
child resource ID·representation ID·상대 경로는 유지하고 workspace의 실제 root만
바꾼다. 별도 `omc-usl-workspace-current/v1`을 사용하므로 기존 64MiB closed-file
placement 계약에 디렉터리 manifest를 파일 내용 해시처럼 넣지 않는다.

1. ORCA dataset에 미리 명시한 `usl_workspace`가 있으면, 실제 사본·전체 restic
   복원·cutover를 검증한 후 원본 회수 전에 immutable outbox와 current pointer를
   발행한다. 등록이 없는 기존 dataset은 자동으로 USL 읽기 권한이나 매핑을 얻지 않는다.
2. OMC의 등록된 `workspace_placement.py resolve-for-read`가 이 pointer를 매번
   확인한다. 같은 transaction은 재사용하고, rollback/fork·등록 변경·경로 탈출·
   symlink·root inode 변경은 거부한다. 잠금과 상태 비교 후 새 generation을 발행한다.
3. [USL consumer](../src/integrations/omc-workspace.ts)는 owner dataset ID와 child
   USL ID를 구분한다. 독립적으로 등록한 root 범위와 내용 pin으로 최대 16MiB의
   일반 파일을 읽고, 전후 owner snapshot과 경로 identity를 확인한 뒤 복사된 bytes를
   반환한다. 진행·대기 중인 읽기는 consumer당 최대 8개이며 초과 요청은 owner
   호출 없이 `HOLD/CONSUMER_BUSY`를 반환한다. 실패하면 `HOLD`이며 이전 bytes로 대체하지 않는다. 일반 폴더 경로를
   안전상 거부하는 기존 native observation 정책은 유지한다.

OMC의 고정 `workspace_placement_read.mjs --config PRIVATE_HOST`가 위 consumer를
호출한다. 세대별 expectation 파일을 사람이 다시 쓰지 않고, 등록된 owner process가
검증된 committed state에서 최신 expectation을 공급한다. 정적 등록은 config·child
bindings·허용 root·OMC Python/Node adapter·USL 직접 runtime source closure와 lockfile·
Node 판본을 고정한다. 설치된 모든 dependency 바이트나 전체 호스트의 무결성 인증을
뜻하지 않는다. 이 경로는 owner-local이며 shared KG 발행·임의 command 실행을 추가하지 않는다.

실제 검증에는 기존 학습 정책의 **새 닫힌 사본 563 B**를 사용했다. Managed job
`d71bf179215644bca8287b1df19df13c`에서 rsync, restic backup, 전체 복원 대조, 원자
경로 전환, 사본의 이전 원본 회수를 실제 수행했다. Transaction은
`299209b738ff427fa57ab0da87b93125`다. 기존 HSWM 체크포인트 원본은 보존했다.
최종 bytes SHA-256은 `2ff849dab49898b69bcc5af59136f59060ca5020075eb607ad939c295c66fa1a`다.

[실제 소비 검사](../test/storage-workspace.integration.ts)는 이전 compatibility
symlink에서 `HOLD`, 새 owner 배치에서 같은 USL ID·내용 해시 `PASS`, 같은 등록으로
두 번 읽었을 때 같은 checkpoint를 확인했다. HSWM native decoder도 새 root의
`policy.json`을 revision-8 정책으로 수용했다. 이동·USL readback·decode의 private
원문을 묶은 완료 증거 SHA-256은
`79d384d2c98252a959c81b1e831e738c5a9f1ef75d3704b9d346db07d678657c`다.

ORCA 중단 복구 검사는 config→outbox, outbox→pointer, pointer→journal, 부분 회수
단계에서 같은 publication과 pointer를 재사용하는지 확인했다. OMC fixture는 내용과
등록/config 바이트를 그대로 둔 A→B root 전환을 검증했다. 경로·내용·등록 변조와
rollback은 성공으로 승격되지 않는다. 실제 검증 중 최초 admission은 다른 두 작업의
공용 한도 때문에 거부됐으며, 슬롯이 반환된 뒤 정상 admission으로 실행했다.

지원 범위는 명시 등록된 sealed closed directory와 pin이 있는 일반 child 파일이다.
읽기는 `READ_ONLY_NON_ATOMIC`이며 전환 중 재검사 실패는 일시 `HOLD`할 수 있다.
기존 모든 애플리케이션이 이 consumer를 자동 채택하거나 live DB·실행 중 containerd를
무중단 이전한다는 뜻은 아니다. 작은 검증 사본의 회수는 실질적인 순 물리 공간 회수량으로
환산하지 않았으며, 앞서 보류한 Data-01 대규모 이전의 상태를 변경하지 않았다.

이번 변경의 검증은 USL consumer 7건, graph 2건, 실제 owner readback 1건, ORCA
storage 109건, OMC bridge/read 6건 및 기존 placement/storage 52건이 통과했다.
최종 대기열 제한 코드에서도 실제 owner readback을 다시 통과했다. 이 코드 갱신은
새 runtime pin·별도 private state로 명시 등록했으며, 기존 pin의 새 코드 거부와
기존 검증 원문 보존도 확인했다. OMC 기존 검사 중 opt-in 한 건은 별도 환경을 지정해 추가 실행했다. Typecheck·build·
문서 링크도 통과했다. 전체 USL default suite 재실행은 공용 managed job 한도에서
세 차례 시작 전에 거부되어 **미실행**이다. 과거 전체 suite 성공을 이번 판본의
재실행 결과로 사용하지 않는다.

## 운영 종단 검증 — 2026-10-18

[완료 작업 그래프](../research/ecosystem-completion/plan.graph.json)는 사용자 원문,
6개 요구사항, 8개 작업, 인수 조건, 선행 작업, owner 실행 조건과 실제 근거를
연결한다. [검사](../test/ecosystem-completion.test.ts)는 요구사항→작업→인수 조건
질의, 역할·타입·권한 출처, DAG, 다른 작업의 PASS 재사용과 실행 근거 누락을
검증한다. 근거의 SHA-256은 보존한 결과를 식별한다. 이 기록 자체는 서명된
owner 증명이나 새 접근 권한이 아니며, AI의 관측 요약을 사용자 정전으로 승격하지 않는다.
완료 작업은 지정된 정확한 근거 노드와 연결되어야 하며, 실행 관측은 당시
owner 조건의 확인 시점·만료 범위를 만족해야 한다. 만료된 기록으로 새 실행을
승인하지 않는다.

HOH의 기존 배포 승인 기록과 현재 endpoint/model pin을 확인하고, 배포 runtime의
bounded `authorize()` 검사를 통과했다. 이어서 실제 배포 이미지로 loopback에
격리한 합성 사용자를 만들어 **DGX 모델 호출 → 귀속된 피드백 학습 → 중복 무효화 →
재시작 → 학습 상태 유지 및 새 선택**을 실행했다. 모델 호출만으로는 학습 count가
0이고, 피드백 한 번으로 1이 되며, 같은 피드백을 반복해도 늘지 않았다. 시험
컨테이너는 종료 후 제거됐고 기존 서비스는 `chat: READY`,
`hswm: CONNECTED_EXPERIMENTAL` 상태를 유지했다.

- 실행 대상 receipt: `b1d53e2ff74e83be6caf6444e4843ca76f3eb7c9`
- HOH verifier: `5dad0194ea2565dece09628bb297653115645055`, `--run-id 20261018-r1`
- 결과 SHA-256: `05d344e2f0650a3467101702e10101be3eab59d77a814345a4080ff974357279`
- Native HSWM: `1ad599af7cdd0f653078cafc34ca70267db96dee`

`--run-id`는 기존 시험 결과를 덮어쓰지 않고 새 격리 실행을 할 수 있게 추가했다.
잘못된 ID와 `--live --run-id` 조합은 거부한다. 실제 이미지 label과 receipt는
일치한다. 추가 HOH 변경 `ee9f96405757d6e6c632e2e43ce1458b9307697f`는 다음 빌드부터
revision/source label을 읽어 비교한 후 canary와 receipt 단계로 진행하게 한다.

같은 HOH 결과 해시를 담은 **481바이트 합성 자원**을 입운구의 별도 private
등록에 넣어 실제 배치했다. 새로 만든 두 대상에 각각 복사한 뒤 해시를 읽어
검증했으며, 현재 USL resolver도 같은 내용을 해석했다. 안정 ID
`usl:omc:isolated-canary:20261018`과 semantic digest는 유지됐고 locator는 변경됐다.
원본을 보존했으므로 이 시험의 공간 회수량은 0이다. 앞서 기존 자원에 수행한
`MATCH` 확인과 구별되는 실제 새 복사다.

- Payload SHA-256: `aed628e57bb98611fc7a582476801e006609cc3ea6e1963b5d1ca7081e02198a`
- OMC 결과 SHA-256: `17b5198b147b30fe529705404d2ebb27735a98de980c557e6b6d4b7e8f5add42`
- 이동 전후 semantic digest: `sha256:f8f2a3948477bddbbb10ed392716e16b04d4538feb163d3c9403ebcf459f441c`
- 후속 resolver 관측: `2026-10-18T00:42:31.934Z`, `PASS`

이 종단 범위는 실제 모델·학습 메커니즘과 실제 저장소 이동을 사용하는 합성
canary다. 사용자 데이터의 대규모 이동이나 추천 품질 개선을 측정하지 않았다.
인역강은 별도의 실제 source snapshot 계약 검사에 포함되며, 위 canary가
인역강 전체 업무를 실행했다는 뜻은 아니다. 개별 등록과 경로·권한 기록은
owner의 ignored 영역에 남겨 두었다.

HSWM 전체 native `npm run check`는 현재 owner 작업 트리에서 통과했다. 별도
HSWM_LIKENESS 합성 positive control은 64 train/320 holdout episode의 admission,
영속화, 다음 프로세스의 policy 재사용, rollback을 검증했다. 이 local control의
provider 호출은 0이며, 실제 모델 호출의 근거는 위 HOH canary다.

NFS all-squash의 UID 차이는 Git fixture만 관리되는 작은 tmpfs에 두어 해결한다.
ORCA_SETTING `01cbbae`의 `proxmox-scratch --memory-bytes`는 기본값 0, 상한 64MiB로
명시적으로 선택하며 UID·0700·tmpfs를 확인한다. 기존 bulk TMPDIR을 유지하고
별도 memory 경로의 reservation·용량 검사·종료 후 정리를 수행한다. USL은 해당
경로를 검증한 후 시험용 Git 디렉터리를 만든다. 전역 `safe.directory`나 실제
Git 소유권 검사는 변경하지 않았다.

길이가 긴 managed TMPDIR에서는 `tsx` CLI가 만드는 IPC socket도 실패했다.
개발용 npm 명령과 시험 subprocess는 동일한 TypeScript loader를
`node --import tsx`로 직접 실행한다. TMPDIR 위치를 가정하던 경로 검사도
실제 선택된 임시 루트를 기준으로 비교한다.

```sh
proxmox-scratch run usl-regression --max-bytes 536870912 \
  --memory-bytes 67108864 --timeout 900 -- \
  node --import tsx --test --test-concurrency=2 test/*.test.ts
```

저장공간에서는 재생성 가능한 apt 캐시 350,691,328바이트를 정리하고 TRIM 후
새 관측을 얻었다. 당시 pool은 97.62%, metadata 3.93%였다. SSD admission은
계속 차단되고 bulk 작업도 매번 현재 용량과 lease 검사를 통과해야 한다. 이
수치는 여유 공간 문제가 영구 해소됐다는 뜻이 아니다.

검증 결과는 다음과 같다. 첫 전체 실행의 600개 중 8개 실패를 수정한 뒤 다시
실행했고, 이전 실패·중단 기록은 해당 실행의 receipt로 남겼다.

| 최종 검사 | 결과 |
| --- | --- |
| Managed NFS + 제한된 memory scratch에서 전체 default 회귀 | **600/600 PASS**, 실패·skip 0 |
| 실제 HOH·인역강·OMC source와 HSWM native/Python opt-in 계약 검사 | **6/6 PASS**, skip 0 |
| 독립 RDF/SHACL validator | **16/16 PASS** |
| TypeScript, build, 문서 링크 | **PASS** |
| 변경된 native 근거 재실행 | **80/80 PASS**, projection 회귀 **3/3 PASS** |
| 마지막 완료 그래프·근거 교체·권한 기간 변조 검사 | **2/2 PASS** |

최종 managed 실행은 `2baff13`의 코드·fixture 기준으로 수행했다. 이후 강화한
완료 그래프 assertion과 최종 근거 반영은 해당 검사로 다시 검증했다. Managed
실행이 종료된 후 private memory scratch와 lease도 정리됐다.
선택한 8개 작업은 그래프에서 `VERIFIED`다. 과거 native 계획의 미래 인수 항목을
소급 완료 처리하거나, 미실행 optional backend 검사까지 통과했다고 표시하지 않는다.

## 이전 검증 기록 — 2026-10-17

[실제 owner snapshot 검사](../test/ecosystem-native.integration.ts)는 명시한
로컬 checkout에서 HOH·인역강·입운구의 현행 코드를 사용한다. 고정된 시험 시간은
현재 데이터의 관측 시각 또는 owner revision pin이라는 뜻이 아니다.

| 검사 | 결과와 해석 |
| --- | --- |
| 실제 세 owner snapshot → USL → HSWM native/Python | 명시 경로 `FOUND`, resolver 호출 0회, 두 projector `UNRESOLVED` 일치 |
| 합성 memory resolver → 두 HSWM projector | `READY`; 운영 owner 데이터/모델/권한을 검증한 결과는 아님 |
| 실제 CLI·stdio MCP | federation 입력 처리 및 외부 namespace 불일치 거부 |
| 잘못된 bridge·source·selection, receipt 변조, 읽기 범위 취소 | 거부 |
| [실제 OMC planner 함수](../test/ecosystem-omc.integration.ts) + 합성 입력 | 계획 생성; stale 관측·config 변조·미등록 자원·의미 변조 거부 |
| OMC 기존 private 등록과 `status` | 검토한 두 source pin만 갱신한 뒤 로컬 상태 조회 정상 |
| HOH 운영 access record | 이 작업환경의 문서상 기본 위치에 없음. 다른 호스트/컨테이너의 등록 여부는 확인하지 않음 |
| 실제 HSWM 학습, HOH 모델 호출, OMC 이동 | 이번 통합에서 실행·검증하지 않음 |

HSWM은 USL이 이미 지원하는 단항 resource description을 거부하고 있었다.
HSWM commit `c41073c8ecccece83528cd00036ea572c99f1907`에서 Python/native
validator를 1~16 roles에 맞췄다. 0 role·중복 role·participant 불일치 거부는
유지했다. 해당 native 17개, Python 20개 회귀 검사와 native build가 통과했다.
HSWM 전체 `npm run check`는 이 변경 밖의 기존 untracked OMC export 파일의
Effect lint 오류 16건으로 실패했다. 전체 HSWM 검사가 통과했다는 주장은 하지 않는다.

USL의 위 통합·인접 회귀 명령은 27개 모두 통과했다. 이전 DGX 변경 뒤 오래된
두 테스트 pin은 기존 native 시험 묶음을 실제 재실행하여 80 PASS로 갱신했다.
현재 근거는 [checks.json](../research/native-development/implementation/checks.json),
그 근거에 연결된 [개발 graph](../research/native-development/implementation/graph.json)에
있다. 이 갱신은 과거 계획의 `PLANNED` 항목을 완료로 바꾸지 않는다.

전체 USL 회귀는 별도 managed bulk scratch에서 시도했으나 NFS UID 매핑 때문에
Git fixture가 `dubious ownership`으로 반복 실패하여 중단했다. 종료 후 해당
process group의 잔류 process는 없었다. Storage guard가 SSD tier를 허용하지
않는 상태여서 SSD로 우회하지 않았다. 따라서 **전체 회귀 PASS는 미확인**이다.
현재 Python 환경에는 `rdflib`가 없어 갱신된 native 근거의 RDF 검증도 실행되지
못했다. 저장소의 고정 의존성을 임시 managed 환경에 준비하려던 시도는 storage
guard의 `Thin pool is critical` 거부로 시작되지 않았다. RDF PASS로 기록하지 않았다.

별도 로컬 운영 진단인 OMC pin 검토에서는 등록 판본과 현재 `fleet.py`의 기존 `exec` argv·transport와
import 경로가 같음을 확인했다. 추가된 명령은 별도 분기다. `status`는 fleet·USL
실행 없이 source pin과 로컬 state를 읽는다. `resource-bindings.ts`의 경로 정규화도
이 POSIX 환경의 기존 mapping을 바꾸지 않는다. 두 hash 외 private 등록 필드와
파일 mode는 보존했고 private backup 하나를 남겼다. `observe`, `init`, `apply`,
SSH, 이동, HSWM 실행은 이 복구에 포함되지 않았다.

통합 회귀 실행은 다음과 같다. 네 `USL_ECOSYSTEM_*_ROOT` 환경 변수에 owner가
선택한 절대 checkout 경로를 먼저 지정해야 한다. 테스트는 이를 자동 탐색하지 않는다.
USL의 기존 npm 의존성(`tsx` 포함), HSWM native dist build, HOH backend/ts의
TypeScript 실행 의존성이 준비되어 있어야 한다. `/usr/bin/python3`에서 HSWM의
`src`와 OMC placement의 순수 함수 의존성을 import할 수 있어야 한다.

```sh
USL_ECOSYSTEM_NATIVE_TEST=1 TSX_DISABLE_CACHE=1 node --import tsx --test \
  test/federation.test.ts test/federation-cli.test.ts \
  test/ecosystem-native.integration.ts test/ecosystem-omc.integration.ts \
  test/hswm-integration.test.ts test/adapters.test.ts test/adapter-boundaries.test.ts
npm run typecheck
npm run build
python3 -B scripts/check-docs.py
```

필요한 root 변수는 `USL_ECOSYSTEM_HSWM_ROOT`, `USL_ECOSYSTEM_HOH_ROOT`,
`USL_ECOSYSTEM_GREAT_FLOW_ROOT`, `USL_ECOSYSTEM_OMC_ROOT`다. `*.integration.ts`는
기본 `npm test`에서 제외된다. 외부 checkout이 없는 CI를 통합 성공으로 표시하지
않도록 opt-in 실행을 분리했다. Source export와 projector subprocess는 timeout과
입출력 상한을 가지며 parent의 credential 환경을 전달하지 않는다.

다음 운영 연결은 [owner 연결 규칙](agent-rules/OWNER.md)의 등록·수신자·목적·전송·
범위·만료·철회·도달성 확인이 갖춰진 경로에서 진행한다. HOH는 실제 배포 환경의
`hoh/hswm-access@1`과 endpoint/model 일치가 필요하고, OMC 실제 계획/이동에는
등록 자산과 신선한 owner 관측이 필요하다. 이 문서는 grant를 생성하지 않는다.
USL이 지원하지 않는 운영 API나 HSWM W 학습이 graph link만으로 생기지는 않는다.
