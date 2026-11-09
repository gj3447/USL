# Peer ack·보존 기간·revision compaction

`src/addons/revision-retention.ts`는 CP13의 owner-controlled retention consumer다.
설치한 패키지에서는 `usl/revision-retention`에서 가져온다.
retired payload를 별도 archive로 옮기는 **active-payload GC**를 수행하며, 모든 revision
header·tombstone·operation identity는 checkpoint에 유지한다. archive의 실제 bytes를
다시 읽어 검증한 뒤에만 controller의 in-memory 상태를 compaction 결과로 바꾼다.

Node 22.23.4/24.20.0에서 CP12/CP13 묶음 **47개 검사**와 엄격한 타입·declaration 검사가
통과했다. [검증 기록](../audit/README.md)에 실패와 판본별 결과를 남긴다.
실제 장치, production archive, durable owner CAS 또는 전원 차단 인수의 근거는 아니다.

## Owner 정책과 peer 문맥

`createRevisionRetentionPolicy`는 owner namespace, 고정 policy ID/version, owner와 peer의
Ed25519 public key, `CLOSED`/`OPEN` membership, 보존 시간과 예산을 묶는다.
owner/peer key와 peer ID는 각각 고유해야 한다. private key는 정책·checkpoint·로그에
넣지 않고 host의 signer callback이나 실제 peer 내부에 둔다.

`CLOSED`는 owner가 정한 이번 epoch의 전체 참여자 집합이다. 모든 실제 장치를 탐지했다는
증명이 아니다. `OPEN`이거나 등록 peer의 현재 ack가 빠지면 GC를 거부한다. 미등록 peer는
문맥을 열 수 없고, 등록되지 않은 외부 장치가 돌아오면 owner의 새 membership/재가입
절차가 필요하다. 이 profile은 **whole-owner-history** 복제를 다루며 부분 자원 ACL을
대신하지 않는다.

```ts
const retention = createRevisionRetentionController({
  policy: independentlyRegisteredPolicy,
  history: currentHistory,
  expectedHistoryDigest: independentlyPinnedHistoryDigest,
  // epoch > 1이면 owner의 현재 checkpoint/epoch anchor를 별도로 제공한다.
  ...(independentlyPinnedEpochAnchor ? { anchorDigest: independentlyPinnedEpochAnchor } : {}),
}, {
  readArchive: ownerBoundedImmutableArchiveReader,
  signCheckpoint: ownerPrivateEd25519Signer,
})

const joined = retention.openPeer(registeredPeerId)
// peer가 실제 전달받은 history/anchor와 challenge를 확인한 후 서명한다.
const signatureBase64 = await peerSignBase64(revisionPeerAcknowledgementMessage(joined.challenge))
retention.acknowledge(joined.handle, {
  challenge: joined.challenge, signatureBase64,
})
```

host는 `handle`을 해당 authenticated transport/channel 문맥에 보관해야 한다. client가
보낸 peer ID로 다른 문맥을 찾아 주거나 handle JSON을 credential로 취급해서는 안 된다.
challenge는 새로운 incarnation과 nonce에 묶인다. 인증 전 재접속 요청은 기존 live 문맥을
철회하지 않으며, 정확한 key의 ack가 확인된 뒤에만 교체한다.

서명에는 owner/policy·peer/key/incarnation·epoch/anchor/history digest·challenge가 모두
포함된다. 다른 peer의 key, 변경된 challenge, 복사한 문맥, 만료된 ack는 거부한다.
같은 ack의 replay는 최초 만료 시간을 연장하지 않는다. 서명은 등록된 key의 assertion을
확인할 뿐, 실제 장치 identity·악의 없는 peer·물리적인 durable 수신을 증명하지 않는다.

## 보존 기간과 compaction

보존 시간은 source의 `declaredAt`이나 mtime이 아니라 owner가 해당 payload를 known
frontier 밖에서 처음 관측한 **monotonic 시간**으로 잰다. 다시 live frontier에 사용되면
retirement 시계를 지운다. integrity가 불명확해지면 기존 retirement 관측을 초기화한다.
controller 재시작에서는 원문 timestamp로 지난 기간을 추정하지 않고 새 관측부터 시작한다.
wall clock은 감사 metadata로만 기록한다.

```ts
const prepared = retention.prepareCompaction({
  operationId: ownerChosenOperationId,
  expectedHistoryDigest: retention.descriptor().historyDigest,
})
if (prepared.status === "PREPARED" && prepared.archiveBytes) {
  // owner가 승인한 저장 경로로 별도 보관한다. 이 모듈은 archive를 자동 업로드하지 않는다.
  await ownerPersistArchive(prepared.prepared.archiveByteDigest, prepared.archiveBytes)
  const result = await retention.commitCompaction(prepared.prepared)
  // COMPACTED 이후에도 checkpoint 저장과 owner current-pointer CAS가 별도로 필요하다.
}
```

prepare는 closed membership, 모든 현재 peer ack, 정확한 history/anchor와 retention
경계를 확인한다. live/conflict frontier의 representation bytes는 archive로 보내지 않는다.
대상 payload와 headers는 고정하고, 재시도는 같은 plan·attempt 예산을 사용한다.

commit은 host archive reader가 반환한 bytes의 길이·raw SHA-256을 대조하고, owner key로
checkpoint를 서명한다. 서명 및 hydration 검증 후 같은 state/ack/만료 조건인지 다시
확인한 다음 in-memory 상태를 교체한다. 도중 owner update, peer 철회, timeout, 잘못된
archive나 signature가 있으면 원래 full history를 보존한다. 늦은 read/sign 응답은 새
checkpoint를 적용하지 못한다. 같은 성공 operation의 replay는 다시 GC하지 않는다.

**물리적인 파일 삭제, archive의 durable 저장 보장, owner current-pointer CAS는 수행하지
않는다.** host는 archive를 보관하고 checkpoint와 CAS를 durable하게 확정한 뒤 자신의
storage 정책으로 과거 active copies를 정리해야 한다. 반환된 `reclaimedPayloadBytes`는
active payload에서 제외한 bytes이며 전체 파일 크기/RSS/디스크 절약의 측정값이 아니다.
header·tombstone을 지우는 metadata GC는 이 profile에 없다.

## Epoch 재가입과 archive 복원

성공한 checkpoint는 epoch를 1 올리고 새로운 anchor digest를 만든다. 이전 peer 문맥과
ack는 새 epoch에서 사용할 수 없다. `beginRejoin(peerId)`로 owner가 새 문맥/challenge를
열고, peer가 최신 state를 수신한 뒤 서명해야 한다.

`importPeerHistory`는 해당 owner channel의 private handle만 받는다. 옛 epoch의 backup,
새 envelope 안에 숨긴 미관측 old-epoch revision은 재가입/검토 대상으로 거부한다. 이전에
이미 아는 record의 재수입은 멱등이며 tombstone을 없애지 않는다. 현재 epoch를 쓰는 새
revision도 과거 incarnation을 재사용하거나 미래 epoch를 parent로 삼을 수 없다.

`hydrateRevisionCheckpoint`는 독립 checkpoint pin·등록된 policy·owner/peer 서명·정확한
archive bytes를 확인한다. 재구성한 과거 이력의 digest와 새 epoch 이력의 digest를 각각
대조하므로 tombstone/header 누락이나 위조된 partition이 드러난다. 결과의 freshness는
`HISTORICAL_CHECKPOINT_ONLY`이며 현재 owner state나 활성화 권한으로 간주하지 않는다.
archive가 사라지면 HOLD/거부하고 옛 live backup으로 fallback하지 않는다.

snapshot의 `checkpoint`는 마지막 epoch anchor다. 이후 새 full history를 관측했다면
checkpoint가 현재 history와 같다고 추정하면 안 된다. `current.historyDigest`를 대조한다.

## 명시적인 restore-as-new

CP12 consumer의 `restoreAsNew`는 독립 source-history pin과 정확한 source revision/selector를
확인해 **아직 사용되지 않은 새 native ID**에 새 revision을 만든다. 원래 withdrawn ID를
재사용할 수 없다. writer가 새 ID에 대한 scope를 갖고 있어야 한다.

새 record는 원래 bytes를 복사하고 `derivedFrom`에 source resource와 revision pin을
기록한다. 원래 provenance와 전체 source archive도 반환해 보존하도록 한다.
`sourceArchiveRequired: true`는 caller의 보관 의무이며 자동 durable 저장 완료가 아니다.
옛 ID의 tombstone은 계속 남고, 새 ID도 owner의 별도 binding/activation 결정이 필요하다.

## 한도와 실패 기록

기본값은 peer 64개 이하, challenge 발급 1,024회·pending 128개, plan 16개,
pending 선언 bytes 16 MiB, archive read 128회, plan별 read/sign 시도 3회다.
재시도·discard·새 operation ID로 controller 전체 예산을 초기화하지 않는다.
기본 archive/sign deadline은 15초이며 host가 최대 60초까지 명시할 수 있다.
callback은 AbortSignal과 maxBytes 계약을 지켜야 한다. 임의 host callback을 격리하는
sandbox는 아니며 process 전체의 자원 제한은 실행 환경에서 별도로 적용해야 한다.

검사 정의는 `test/revision-tombstone.test.ts`다. 실제 Ed25519 key/sign/verify와 가짜
owner archive를 사용해 위조·만료·누락·경쟁·budget·GC 전후 replay·다중 epoch·restart·
restore-as-new를 검증한다. 실제 peer/production archive 인수와 구별한다.

암호 API 근거: [Node 22.23.4 crypto](https://github.com/nodejs/node/blob/v22.23.4/doc/api/crypto.md).
SPKI DER key를 Ed25519로 고정하고 `sign`/`verify`에는 `null` algorithm을 사용한다.
