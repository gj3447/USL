# 고정 원문의 fragment anchor와 재탐색

`usl/fragment-bindings`는 CP08의 UTF-8 source-text profile이다. fragment ID와 처음 선택한
원문/provenance를 유지하면서, owner가 등록한 revision들에서 exact/prefix/suffix가 일치하는
모든 위치를 관측한다. 문서 내용이나 binding을 자동 변경하지 않는다. Linux의 실제 파일
reader는 `usl/fragment-local`에서 별도로 등록한다.

이 profile은 [Web Annotation의 text quote/position](https://www.w3.org/TR/2017/REC-annotation-model-20170223/#text-quote-selector)
형태를 사용한다. 위치는 Unicode code point이며, grapheme을 자르는 선택은 거부한다.
HTML/XML rendering, entity 해석, CSS/XPath/SVG/media selector, 일반 Annotation/JSON-LD
processor는 구현했다고 주장하지 않는다. plain text와 Markdown의 **원시 source text**를
대상으로 하며, Markdown 표시 결과를 추출하는 기능이 아니다.

## 원문과 anchor 생성

```ts
import { createFragmentAnchor } from "usl/fragment-bindings"

const anchor = createFragmentAnchor({
  schema: "usl-fragment-anchor-input/v1",
  id: "urn:example:fragment:decision",
  source: independentlyPinnedSource,
  position: { type: "TextPositionSelector", start: 20, end: 38 },
  provenance: ["urn:example:human-selection"],
  contextCodePoints: 32,
}, originalUtf8Bytes)
```

source pin에는 `ownerNamespace`, `sourceId`, `revisionId`, `representationId`, `mediaType`,
`byteDigest`, `byteLength`가 모두 필요하다. ID들은 IRI이며 revision ID는 owner가 고정한
snapshot을 뜻한다. 새 파일을 읽은 결과로 기대 digest/revision을 자동 채우지 않는다.
파일명·mtime·줄 번호로 revision을 추정하지 않는다. 실제 bytes가 독립 pin과 같고 UTF-8이
유효해야 quote를 만든다. source의 시작/끝 위치는 반열린 code-point 구간이다.

anchor는 원래 source pin, `TextPositionSelector`, byte range/digest, exact/prefix/suffix,
provenance와 contract digest를 보관한다. `parseFragmentAnchor`는 선언 구조와 digest를
검사하지만 source를 읽지 않는다. 따라서 parse나 owner 등록만으로 selector가 원문에
있었다고 인증하지 않는다. search는 원문 bytes를 다시 읽어 그 위치·문맥을 확인한다.

원문 bytes가 새 등록 경로에 그대로 있다면 그곳에서 origin을 확인할 수 있다. 예전 물리
경로가 꼭 남아 있어야 하는 것은 아니다. 다른 revision을 찾을 때에는 원래 snapshot의
bytes도 필요하며, quote 사본과 hash만으로 없어진 원문을 검증한 것처럼 처리하지 않는다.

UTF-8 BOM·대소문자·줄바꿈·공백·NFC/NFD를 임의로 바꾸지 않는다. Byte offset과 code-point
offset을 구분하며, UTF-16 index를 code-point 위치로 사용하지 않는다. Grapheme 경계는
host의 `Intl.Segmenter`로 계산하고 Node/ICU/Unicode/실제 locale을 관측에 기록한다.
이는 [Intl 처리 API](https://tc39.es/ecma402/#segmenter-objects)의 해당 runtime 동작이며
모든 Unicode 판본/언어 환경에서 같은 segmentation을 보장한다는 뜻은 아니다.

## 별도로 등록한 owner reader

```ts
import { createFragmentResolver, createFragmentResolverPolicy } from "usl/fragment-bindings"
import { createLocalFragmentReader } from "usl/fragment-local"

const reader = createLocalFragmentReader({
  schema: "usl-local-fragment-reader/v1",
  id: "urn:example:reader", ownerNamespace, scopeDigest,
  roots: { notes: ownerPrivateRoot },
  sources: [
    { key: "urn:example:origin", pin: originalPin, workspace: "notes", path: "archive/original.md" },
    { key: "urn:example:current", pin: currentPin, workspace: "notes", path: "current.md" },
  ],
})
const policy = createFragmentResolverPolicy({
  schema: "usl-fragment-resolver-policy/v1",
  id: "urn:example:policy", version: 1, ownerNamespace, scopeDigest,
  reader: reader.descriptor, validFrom, validUntil,
  sources: [
    { key: "urn:example:origin", pin: originalPin },
    { key: "urn:example:current", pin: currentPin },
  ],
  anchors: [{ id: anchor.id, digest: anchor.digest, originKey: "urn:example:origin" }],
})
const resolver = createFragmentResolver(policy, reader)
const observed = await resolver.search(anchor, {
  schema: "usl-fragment-search/v1", id: "urn:example:query:1",
  policyDigest: policy.digest, scopeDigest, expectedAnchorDigest: anchor.digest,
  sourceKeys: ["urn:example:current"],
})
```

constructor와 reader는 신뢰한 owner host가 구성해야 한다. client JSON, link, 복사한 policy
또는 observation은 transport·root·credential을 설치할 수 없다. read port에는 등록된 key와
source pin만 전달하며 request의 URL/path를 따라가지 않는다. 일반 read port는 정확한
source metadata와 bounded bytes를 반환한다. 없으면 `null`, revision을 모르면 `source: null`
을 반환해야 하며 요청의 revision을 확인 없이 되풀이해서는 안 된다. byte pin과 revision
대조는 source owner의 identity assertion 자체가 참인지 증명하지 않는다.

Linux local reader는 `/proc/self/fd`와 no-follow open을 사용해 등록 경로의 directory
descriptor를 유지한 채 읽는다. root·parent·leaf symlink를 추종하지 않고 regular file만
bounded/nonblocking read한다. directory/file identity와 변경 여부를 다시 대조하고 모든
descriptor를 닫는다. private roots/paths는 reader 설정에만 남기며 portable 관측에는 넣지
않는다. 다른 OS의 local reader를 검증했다고 주장하지 않는다. 다른 owner transport는 같은
port 계약으로 별도 제공하며 abort와 byte 한도를 준수해야 한다.

## 결과와 명시적 읽기

| 결과 | 판정 |
|---|---|
| `MATCHED` | 요청한 모든 후보 source를 검증하고, profile 안의 exact match가 하나 |
| `MISSING` | 전체 요청 범위를 검증했으며 유효한 exact match가 0개 |
| `AMBIGUOUS` | 유효한 exact match가 여러 개; 오래된 위치나 거리로 임의 선택하지 않음 |
| `HOLD` | 원문/후보 부재, revision·bytes·owner pin 불일치, 만료/철회/취소/예산 등으로 미완료 |

같은 원문 위치 근처의 첫 후보도 우선하지 않는다. 반복/overlapping quote를 모두 찾고,
모든 후보 source가 확인되지 않으면 앞에서 한 개를 찾았어도 complete로 바꾸지 않는다.
KMP와 크기가 제한된 offset ring을 사용해 반복 prefix 입력에서도 비교 작업을 제한한다.
부분 grapheme 안의 text occurrence는 제외하며 그 수를 별도로 기록한다.

각 후보는 원래 fragment ID·anchor digest, 등록 source key/pin digest, code-point/byte range를
담는다. 다른 등록 문서의 동일 quote도 별개의 후보이며 동일 엔티티나 alias를 주장하지 않는다.
원래 anchor는 고쳐 쓰지 않고 새 observation을 생성한다. source ID가 같다는 표시 역시 owner가
등록한 ID 비교이며 의미적 동일성 판정이 아니다.

```ts
if (observed.status === "MATCHED") {
  const selected = await resolver.readMatch(observed, observed.candidates[0].id)
  // READ일 때만 selected.text와 pinned source/byte range를 사용한다.
}
```

`readMatch`는 이 resolver의 complete live observation과 명시적 candidate 선택만 받는다.
AMBIGUOUS에서도 owner가 특정 candidate를 명시적으로 선택해 읽을 수 있지만 자동 alias나
binding 변경은 없다. source bytes/revision을 다시 검사하므로 삭제·변경된 파일에 cached quote를
반환해 성공으로 표시하지 않는다. 복사/재시작한 observation JSON은 live handle이 아니다.

## 수명·누적 예산·표준 선언

기본 한도는 source당 1 MiB, host lifetime request 32회, read reservation 128회/64 MiB,
명시적 비교 작업 32 Mi steps, 검색당 match 128개, report 256 KiB, operation 15초다.
원문 생성의 quote 상한은 64 KiB이고 문맥은 기본 양쪽 32 code points다. schema가 허용한
상한 안에서 owner가 예산을 조정할 수 있다. 등록 source 128개·anchor 256개, UTF-8 source
하드 상한 16 MiB이며 metadata도 제한한다.

실행 전 read를 예약하고 실패·timeout 후에도 비용을 돌려주지 않는다. `readReservations`와
실제 `readCalls`, 예약/청구/반환 byte 수를 구분한다. reader가 넘겨준 초과 bytes도 청구하고
남은 예산을 늘리지 않는다. 단계 수는 명시적 scalar/비교 작업이며 CPU instruction/OS I/O
계측은 아니다. native UTF-8/hash/ICU 작업은 전후에 deadline을 확인한다.
owner가 제공한 clock과 별도로 실제 monotonic 경과 시간도 상한으로 사용한다. timer callback이
대기 중인 CPU 검색이나 정지한 test clock이 deadline을 연장하지 못한다. `actualReadBytes`는
취소 전에 반환받아 검사한 buffer의 bytes이며 물리 IO나 늦은 미채택 응답의 계측은 아니다.

같은 request ID와 입력은 같은 관측을 재사용하고 freshness를 갱신하지 않는다. 입력이 바뀌면
ID 재사용을 거부한다. 새 request나 readMatch도 같은 lifetime 예산을 소비한다. 이 예산과
handle은 process-local이며 durable owner quota나 분산 실행 보장이 아니다. 정책/경로를
교체하는 owner는 기존 resolver를 철회하고 새 등록을 제공해야 한다. `revoke()`는 진행 중
reader에 abort를 전달하고 이후 접근을 차단한다. 늦은 응답으로 HOLD를 성공으로 바꾸지 않는다.

report byte budget을 넘으면 `HOLD`, `complete: false`, `outputTruncated: true`를 반환한다.
불완전한 후보 목록을 unique 또는 missing으로 표시하지 않는다. 원문 문자열은 데이터이며
owner 권한이나 실행 지시가 아니다. 자동 fetch·retry·쓰기·source migration·binding CAS는 없다.

CP09의 annotation/S37 선언은 기존 v1 원문과 초기 v2를 보존하고, deadline 보완은 별도 v3와
migration record로 연결한다.
registry의 `DECLARATION_MATCH`는 processor 실행이나 전체 Web Annotation 적합성 인증이 아니다.
HTML/일반 selector/state와 독립 conformance는 CP19/CP20 등 별도 범위에 남긴다.

검사 정의: [정확한 검색·Unicode·예산](../test/fragment-bindings.test.ts),
[실제 파일 이동과 owner 경계](../test/fragment-local.test.ts),
[설치 SDK gate](../test/cli-package-bin.integration.ts).
실패한 판본의 source snapshots와 로그도 [검증 기록](../audit/README.md)에 남긴다.
