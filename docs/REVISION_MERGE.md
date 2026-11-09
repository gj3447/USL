# Revision DAG와 충돌 보존

`src/addons/revision-merge.ts`는 CP12의 선택형 in-memory revision consumer다.
설치한 패키지의 import 경로는 `usl/revision-merge`다.
원본 파일·Git 저장소·registry·외부 owner 상태를 변경하지 않는다. 호출한 host가 저장,
현재 상태 확인, 인증과 durable CAS를 담당한다. 이력의 구조·bytes 검증이 사람의 의도나
원본의 진실성, 장치 인증 또는 활성화 권한을 증명하지 않는다.

## 정체성과 원문

- resource: 기존 portable identity인 `ownerNamespace + nativeId`.
- revision: 별도 IRI ID, parent revision ID 목록, 불변 JSON contract digest.
- representation: revision에 속하는 별도 IRI ID, role·media type·raw-byte digest·length.
- payload: 원래 bytes의 canonical base64와 SHA-256. 같은 bytes만 중복 제거한다.
- actor/operation: actor ID·incarnation·writer ID·counter와 owner 범위의 operation ID.

revision/representation ID는 경로나 payload hash와 같지 않다. 두 동시 revision의 bytes가
같아도 별도 결정과 출처로 보존한다. `declaredAt`은 선언된 provenance이며 causal 순서나
승자를 결정하는 값이 아니다. header/history/policy의 digest는 USL JSON contract hash다.
payload digest는 원시 bytes의 hash이며 Git OID나 RDFC digest로 해석하지 않는다.

이력은 parent가 모두 있는 닫힌 DAG를 요구한다. missing parent, cycle, cross-resource
parent, 같은 revision/operation/representation ID의 재사용, actor counter 재사용·역행,
incarnation의 actor/writer 변경을 구별한다. 구조상 유효하지만 서로 충돌하는 기록은
양쪽 bytes와 provenance를 유지한 채 `integrity: HOLD`로 남긴다. 빠진 parent는 이후
수입으로 채울 수 있다. 잘못된 byte/hash/schema는 수입을 거부하고 기존 상태를 유지한다.

## 생성과 offline 수입

```ts
const consumer = createRevisionConsumer({ ownerNamespace: "urn:example:owner" })
const writer = consumer.issueWriter({
  actorId: "urn:example:actor", writerId: "urn:example:writer-session",
  resources: ["memory"], policies: [], allowWithdraw: false,
})
const recorded = consumer.author(writer, {
  schema: "usl-revision-author/v1",
  operationId: "urn:example:operation:1",
  expectedHistoryDigest: consumer.snapshot().digest,
  nativeId: "memory", parents: [], kind: "CONTENT",
  content: [{ role: "body", mediaType: "text/plain",
    payload: createRevisionPayload(new TextEncoder().encode("content")) }],
  sources: ["urn:example:source"], declaredAt: null,
})
```

후속 변경은 정확한 parent `{id, digest}`와 현재 history digest를 지정한다. 한 parent에서
새 branch를 만들 수 있지만, 여러 parent를 소비해 충돌을 없애려면 별도 merge 정책이
필요하다. 반환값은 `IN_MEMORY_ONLY`, `activation: NOT_PERFORMED`다.

새 consumer에 이력을 복원할 때는 `initialHistory`와 독립 `expectedHistoryDigest`를 함께
제공한다. `issueWriter`는 매번 새로운 incarnation을 만든다. 공개 JSON을 복사한 handle이나
다른 consumer의 handle은 쓸 수 없다. 쓰기 가능한 복제/복원 장치는 host가 새 writer를
발급해야 한다. 전체 VM 메모리 이미지나 실제 peer의 인증을 이 process-local 장치가 대신하지
않는다. 동일 incarnation/counter의 다른 기록이 합쳐지면 충돌을 보존한다.

`consumer.importHistory(envelope, independentlyPinnedDigest)`와 `combineRevisionHistories`
는 이력을 합친다. 같은 기록의 재수입은 멱등이며 순서가 달라도 같은 논리적 이력 digest를
얻는다. 같은 operation ID의 다른 payload/metadata는 멱등으로 무시하지 않는다. 과거 이력의
actor 정보는 새 쓰기 capability가 아니다. 현재 live writer의 incarnation으로 새 외부 기록이
들어오면 그 writer를 철회해 counter를 재사용하지 못하게 한다.

정확한 같은 로컬 author command의 재시도는 기존 revision을 반환한다. command가 바뀌면
`OPERATION_RETRY_CHANGED`다. 이 replay는 과거 기록의 존재를 확인할 뿐이며 현재 head가
되거나 철회를 취소하지 않는다. 반환된 최신 analysis를 함께 확인해야 한다.

## 충돌과 명시적 병합

기본 import는 병합 값을 만들지 않는다. observed frontier가 여러 개면 `CONFLICT`이며
mtime·clock·LWW로 값을 고르지 않는다. 한 head만 있어도 `SINGLE_KNOWN_HEAD`일 뿐,
관측하지 못한 다른 장치까지 포함한 전역 최신성을 주장하지 않는다.

host는 `createRevisionMergePolicy`로 정책을 만들고 consumer 생성 시 등록한다. writer에도
허용할 policy ID/version/digest를 명시한다. merge request는 현재 history·정확한 frontier·
policy pin·선택 revision을 지정한다.

| 정책 | 동작 |
|---|---|
| `PRESERVE_CONFLICTS` | 원문과 frontier 유지. 새 revision이나 counter를 만들지 않음 |
| `SELECT_REPRESENTATION` | owner가 허용한 정책 아래 명시적으로 고른 parent의 role/media representation을 새 revision으로 기록 |
| `GROW_ONLY_STRING_SET` | `application/vnd.usl.gset+json`의 정확한 Unicode string set만 합집합. 모든 선택 ancestry에서 원소 제거가 없어야 함 |

자동 set 병합은 임의 JSON object/list/text에 적용하지 않는다. 중복 원소, 잘못된 UTF-8/JSON,
unpaired surrogate, 과거 parent에 있던 원소의 제거는 거부한다. Unicode 정규화나 문자열의
사용자 의미 판단을 하지 않는다. 출력은 정렬된 고유 string 배열과 LF로 고정한다.
입력 표현의 원래 bytes는 이력에 그대로 남는다.

merge revision에는 policy/version/digest, selector, 모든 입력 parent의 ID/digest,
선택 방식과 plan digest가 기록된다. 결과는 선택한 representation에 한정된다. 나머지
과거 표현은 원래 revision에 남으며, 새 revision의 최신 표현으로 자동 승격하지 않는다.
수입한 merge 기록도 parent bytes에 대해 재계산하므로 metadata digest만 다시 붙인 잘못된
결과는 HOLD다. 같은 set 결과에 수렴해도 별도 actor의 revision/결정 이력을 합쳐 없애지 않는다.

## 삭제 경계와 CP13

withdrawal은 writer의 명시적 `allowWithdraw`와 전체 known frontier를 요구한다.
tombstone은 기존 ID를 withdrawn으로 유지한다. 삭제 전 backup의 재수입, 동시 update,
tombstone 뒤의 외부 CONTENT 기록을 자동 활성화하지 않는다. 상태는 `WITHDRAWN`,
`DELETE_CONFLICT`, `REVIVAL_BLOCKED`로 구별하며 원문 bytes는 보존한다.

서로 다른 history epoch는 `EPOCH_REJOIN_REQUIRED`다. 후속
[CP13 retention consumer](REVISION_RETENTION.md)는 서명된 peer ack, monotonic retention,
archive-backed payload GC와 epoch 재가입을 다룬다. `restoreAsNew`는 독립 source pin과
새 native ID/새 revision/`derivedFrom` lineage를 요구하며 원래 ID를 활성화하지 않는다.
peer 인증·실제 durable 저장·owner CAS는 이 core의 선언만으로 얻어지지 않는다.

## 한도와 검증

기본 한도는 revision 1,024개, writer 발급 128회, decoded payload 합계 2 MiB,
payload 하나 1 MiB, parent edge 8,192개, depth 256, graph/merge work step 250,000이다.
history JSON은 4 MiB 이내다. 작업 중 graph 분석과 merge는 한 step budget을 공유하며,
writer 철회로 발급 예산을 초기화하지 않는다. budget 실패는 기존 상태를 바꾸지 않는다.
이 값은 CPU wall time 보장이나 process 전체 RSS 제한이 아니다.

동일 payload의 typed-set 해석은 한 작업 안에서 공유해 같은 큰 bytes를 계속 decode하지
않는다. 900,002-byte 입력을 포함한 **21개 검사**가 Linux Node 22.23.4/24.20.0 각각
통과했고, 엄격한 타입 검사·declaration 생성도 통과했다. 원본/출처 충돌 보존, import 순서·
중복·재시도, actor clone, DAG/정책 위조 및 삭제 경계를 다룬다.
[검증 기록](../audit/README.md)을 실제 실행 범위로 사용한다. 실제 장치 간 동기화,
durable 저장, peer 인증 또는 전체 CP13 완료의 근거는 아니다.
