# 복원된 실행 이력과 owner 현재 상태 대조

`src/addons/owner-reconciliation.ts`는 CP14의 등록 owner 조회 계약이다. 과거 intent와
receipt를 불변으로 보관하고, 현재 operation status와 state를 별도 observation으로
append한다. 복원된 성공 영수증으로 현재 성공을 추정하거나 불명 결과를 자동 재실행하지 않는다.
설치한 패키지에서는 `usl/owner-reconciliation`에서 가져온다. Linux managed-run reader는
`usl/storage-guard-reconciliation`이며, import만으로 등록·조회·명령 실행을 하지 않는다.

## 이력·조회·권한

`createOwnerOperationIntent`는 owner/action/resource/namespace/payload에서 semantic digest를
계산하고 operation namespace/key와 묶는다. 시간과 key는 의미 hash 자체에 넣지 않는다.
`createOwnerReconciliationHistory`는 원래 document, intent, receipt의 digest를 따로 고정한다.
`parseOwnerReconciliationHistory`는 digest와 의미 binding을 다시 계산한다. 문서의 URL,
credential처럼 생긴 값이나 성공 assertion은 owner port에 전달하지 않는다. 실제 credential을
이력에 저장해서는 안 된다. URI의 userinfo/query/fragment는 evidence locator에서 거부한다.

| 입력/상태 | 의미 |
|---|---|
| `OWNER_OPERATION_RECORD` | 원래 operation document의 불변 보관. 현재 상태나 재실행 권한이 아니다. |
| `DERIVED_OWNER_REFERENCE` | owner ledger에서 만든 참조임을 표시. 실제 원래 제출 intent라고 주장하지 않는다. |
| `CLI_CALLBACK_CONTEXT` | 기존 recovery primitive의 검증된 callback metadata. 원래 receipt bytes 자체라고 주장하지 않는다. |
| `OBSERVED` | 등록 scope에서 정확한 operation tuple·terminal outcome·현재 state 관측을 얻었다. |
| `HOLD` | unknown/비terminal/unsupported, pin 불일치, drift, 만료, 철회, timeout 또는 예산 부족. |

`createOwnerReconciliationProfile`은 ID/version, owner/scope digest, 유효 기간, 정확한 operation
allowlist와 effect domain을 고정한다. status 조회, owner가 선언한 idempotency namespace/scope,
conditional update scope는 각각 독립 capability다. `UNKNOWN`/`UNSUPPORTED`를 구현됨으로
승격하지 않는다. 등록 자체는 인증이 아니며 host가 이미 승인받은 reader를 제공해야 한다.

```ts
const host = createOwnerReconciliationHost({ profile: registeredProfile }, {
  query: ownerBoundedStatusReader, // mutation port는 없다.
})
const result = await host.reconcile(immutableHistory, {
  schema: "usl-owner-reconciliation-request/v1",
  id: ownerChosenRequestId,
  profileDigest: registeredProfile.digest,
  scopeDigest: registeredProfile.scopeDigest,
  expectedHistoricalDigest: independentlyPinnedHistoryDigest,
  expectedStateDigest: independentlyPinnedCurrentStateDigestOrNull,
  expectedOwnerTokenDigest: independentlyPinnedTokenDigestOrNull,
})
```

조회에는 allowlist의 operation/action/resource/effectDomain 및 provenance pin만 전달한다.
response의 owner/scope/resource/domain, operation namespace/key/semantic digest를 모두 비교한다.
state projection은 SDK가 직접 digest를 계산하고 owner token은 owner/scope/resource에 묶어
hash한다. journal에는 raw state/token을 복사하지 않는다. state digest는 관측한 projection의
byte-level JSON 계약이며 전체 owner DB, 동시성 원자 snapshot이나 의미적 진리의 증명이 아니다.
`APPLIED`/`NOT_APPLIED`도 owner가 terminal로 명시하고 exact operation에 연결한 경우만 관측한다.

## 재시작·취소·예산

조회 전에 `QUERY_INTENT`를 append하고 응답 뒤 `OBSERVATION`을 append한다. hash chain,
sequence, 과거 document/receipt pin, profile version, 관측 시각을 유지한다. hash는 무결성
비교 수단이며 owner 서명이나 접근 권한이 아니다. ordering은 로컬 append 순서다.

같은 request ID와 같은 입력의 동시/완료 재호출은 한 번의 조회 결과를 공유한다. 입력을
바꾸면 거부한다. `snapshotJournal()`과 독립 `expectedJournalDigest`로 재시작하면 완료 관측은
historical로, 미완료 예약은 unresolved로 HOLD한다. 어느 쪽도 owner를 자동 호출하지 않는다.
기존 query 수·미완료 예약 bytes·event 예산을 이어받고 historical ID의 다른 bytes 재사용을 거부한다.
host는 원문 archive와 journal을 따로 보존할 책임이 있다.

기본 한도는 query 64회, 동시 1개, 응답 64 KiB, journal 2 MiB/256 events, 보관 원문 1 MiB,
조회 15초다. 매 조회에 종료 observation 공간을 미리 예약한다. wall/monotonic clock 역행,
유효기간 전후, caller 취소, owner 철회를 검사한다. timeout과 scope lease 중 빠른 deadline에
AbortSignal을 보낸다. 늦은 응답은 journal을 다시 바꾸지 못한다. callback은 취소를 준수하고
자기 IO를 제한해야 한다. 프로세스 외부 durable reservation/CAS나 정확히 한 번 실행은 제공하지 않는다.

## 조건부 변경 계획과 기존 CLI recovery

`prepareConditionalUpdate(liveObservation, plan)`은 같은 host의 live observation과 owner가
선언한 idempotency/CAS 범위를 요구한다. 기존 operation key를 재사용하지 못한다. 지정한
현재 state/token pin으로 owner 상태를 다시 대조한 뒤 `OWNER_REVIEW_REQUIRED`인 dry plan만
반환한다. 같은 plan request의 재호출은 같은 조회를 공유하므로 새 freshness 증명이 아니다.
plan의 desired/change digest는 payload 실행 검증을 뜻하지 않는다. 복사한 observation,
재시작 journal, drift, unsupported capability로는 이 계획을 얻지 못한다.

실제 적용은 owner의 별도 권한 및 실제 conditional API가 필요하다. 이 모듈에는 apply callback이
없고 `ownerMutationsRequested`는 항상 0이다. owner가 선언한 idempotency 범위 밖의 exactly-once,
분산 중복 방지 완료나 CP22 적용 성공을 주장하지 않는다.

`host.connectCliRecovery(registrationId)`는 기존 `connectCliReconciler`와 연결한다. action,
host/bindings digest는 등록 profile에서 고정한다. 기존 primitive가 receipt 디렉터리와 intent를
검증하고 permanent recovery lock을 만든 뒤 이 adapter에 정확한 operation을 전달한다.
원래 intent/result는 바꾸지 않고 별도 reconciliation receipt를 쓴다. operation 없는 옛 이력은
UNKNOWN으로 남긴다. filesystem lock이 남은 작업은 기존 owner recovery 절차를 따른다.

## 실제 owner 검증의 제한된 범위

`src/addons/storage-guard-reconciliation.ts`는 이미 실행한, 명시적으로 등록된 USL managed run을
읽는 Linux adapter다. private registration의 canonical receipt directory·project·run ID만
사용한다. history/query에서 파일 경로·실행 명령·credentials를 받지 않는다. receipt를
nonblocking/no-follow regular-file read로 128 KiB 이내에서 읽고, handle/path identity와 bytes
안정성을 검사한다. 로컬 owner 디렉터리와 systemd user bus는 host가 신뢰·등록한 경계다.

현재 canonical ledger에서 run identity와 semantic binding을 다시 계산하고 실제
`systemctl --user show`의 LoadState/ActiveState/SubState를 조회한 뒤 ledger digest를 재확인한다.
정상 완료 ledger와 현재 inactive/dead scope가 함께 확인된 경우만
`MANAGED_RUN_LIFECYCLE_ONLY`의 APPLIED다. 누락/변경/실패/실행 중/조회 불가는 UNKNOWN 또는 HOLD다.
job이 수행한 업무 효과, 결과물의 현재 유효성, HSWM 적용은 평가하지 않는다. idempotency와
conditional update는 UNSUPPORTED이며 원자 snapshot은 주장하지 않는다.

실제 owner integration은 자동 기본 test glob에 넣지 않는다. 승인된 로컬 registration JSON
경로를 `USL_OWNER_RECONCILIATION_REGISTRATION`으로 명시해서 실행한다. registration은
`.usl/local/`에만 보관하며 source path·private details를 journal이나 public 문서에 옮기지 않는다.

```sh
node --import tsx --test test/owner-reconciliation.test.ts
# 아래 filesystem fixture 검사는 관리형 scratch 안에서 실행한다.
node --import tsx --test test/owner-reconciliation-recovery.test.ts
# 명시한 local owner registration을 쓰는 읽기 전용 실제 조회:
node --import tsx --test test/owner-reconciliation.integration.ts
```

Node 22/24의 mock contract, 실제 receipt IO bridge, 실제 owner read를 구분해서
[검증 기록](../audit/README.md)에 남긴다. 실제 business owner의 API, cross-device identity,
durable reservation/commit, 운영 HSWM outcome은 별도 인수가 필요하다.
