# Owner snapshot과 Git capture 중단 복구

CP05의 현재 구현은 **Linux 협력 파일 잠금과 프로세스 중단 복구**다. 실제 owner의
파일 잠금을 사용하지만 모든 프로세스·DB·파일시스템을 원자적으로 정지시키지는 않는다.
DB transaction/export, filesystem snapshot, 전원 차단 및 다른 OS 검증은 별도 owner
profile과 실행 근거가 필요하다. Git package의 기존 `NON_ATOMIC_RECHECKED` 표기는 유지한다.

## Owner의 변경과 snapshot 경계

`usl/snapshot-owner`의 `openCooperativeSnapshotOwner`는 선택한 source root와 별도의
private control directory를 받는다. control directory는 현재 UID의 Linux 디렉터리이며
다른 사용자 권한 비트가 없어야 한다. 부모 경로의 symlink는 거부한다. Linux와
`/usr/bin/flock`(util-linux)이 필요하며 다른 플랫폼에서 조용히 약한 잠금으로 바꾸지 않는다.

```ts
import { openCooperativeSnapshotOwner } from "usl/snapshot-owner"
import { captureGitStatePackage } from "usl/git-state-recovery"

const owner = await openCooperativeSnapshotOwner({
  sourceRoot, controlDirectory, ownerNamespace: "urn:example:owner",
  resourceId: "repository", initialRevision: "owner:revision:1",
})
const state = await owner.inspect()
const result = await captureGitStatePackage({
  ...gitExportRequest, schema: "usl-git-state-capture/v1",
  requestId: "capture:revision:1", maxAttempts: 3, ownerSnapshot: state.pin,
}, { owner })
```

pin은 owner namespace·resource ID·revision·단조 generation·source scope digest를
결속한다. lease는 같은 프로세스의 opaque handle이며 JSON 복사로 재구성할 수 없다.
수집 전후와 게시 직전에 실제 lock·owner state·revision·lease 만료를 확인한다.
진행 중인 lease를 release하거나 종료한 scope에서 새 자식을 시작하려 하면 거부한다.
wall clock이 뒤로 가면 HOLD하고, 실행 중 시간 예산은 monotonic clock도 함께 확인한다.

모든 협력 writer는 `owner.mutate(expectedPin, nextRevision, action)`을 사용해야 한다.
실제 변경 전에 `WRITE_IN_PROGRESS`를 동기화하고, action 성공 뒤 새 revision/generation을
기록한다. 변경 중 실패/중단은 WRITE_IN_PROGRESS를 남기며, commit 후 응답만 사라지면
이미 READY일 수 있다. 실제 상태를 조회하고 원래 action을 재시도하지 않는다.
owner가 실제 상태를 조회·복구한 뒤 `owner.reconcile(expectedPin, nextRevision, verifyOrRepair)`를
명시적으로 호출한다. action은 자신의 IO와 자식을 기다리고, 필요한 데이터 durability를
완료한 뒤 반환해야 한다. 이 API를 따르지 않는 writer와 live DB를 freeze했다고 주장하지 않는다.

잠금은 [Linux flock의 open file description](https://man7.org/linux/man-pages/man2/flock.2.html)에
연결된다. USL의 Git transfer와 CLI process adapter는 잠금을 자식에게 상속한다.
부모만 죽고 자식이 살아 있으면 복구는 BUSY이며, 마지막 descriptor가 닫혀야 진행한다.
PID/mtime을 보고 잠금을 탈취하거나 lock 파일을 지우지 않는다. 임의 host callback의
다른 subprocess adapter는 이 lifetime 계약을 별도로 지켜야 한다.

## 같은 요청의 capture와 복구

`usl/git-state-recovery`는 `captureGitStatePackage`, `inspectGitStateCapture`,
`discardGitStateCapture`, `confirmGitStateCapture`를 제공한다. 요청은 기존 Git package
export 입력에 `schema: "usl-git-state-capture/v1"`, 안정된 `requestId`, 선택적
`maxAttempts`(기본 3, 1..16), 선택적 `ownerSnapshot` pin을 더한 형태다.

같은 owner/request ID는 정규화한 입력 digest 하나에만 결속된다. source·ref·시간·예산 등
입력이 바뀌면 충돌이며 이전 완료 marker를 새 작업으로 재사용하지 않는다. 각 시도는 시작
전에 전체 `maxDurationMs`를 예약한다. 실패·중단·discard 뒤에도 시도 수와 예약 누계는
감소하지 않으며 `maxAttempts × maxDurationMs`는 최대 1,200,000ms다. 예약치는 실측
elapsed time이 아니고 재시도를 제한하는 보수적 예산이다.

| 관측 상태 | 허용되는 다음 행동 |
|---|---|
| `NOT_FOUND` | 최초 capture 요청 |
| `BUSY` | 실행 중인 writer/자식이므로 정리·탈취하지 않음 |
| `PARTIAL` | 같은 입력으로 새 수집을 시작하거나 자신의 미게시 staging을 명시적으로 discard |
| `PUBLISHED_UNCONFIRMED` | 자동 재실행·덮어쓰기 금지; 독립 package digest와 명시적 confirm 필요 |
| `COMPLETE` | 게시 bytes를 다시 검증한 뒤 같은 결과 반환; 새 source capture가 아님 |

내부 journal은 `INTENT → STAGING → READY → PUBLISHED → COMPLETE`를 기록한다.
payload file과 디렉터리를 sync한 뒤 게시하고, parent directory와 journal을 sync한다.
임시 intent 쓰기만 남았으면 자기 control 파일만 정리할 수 있다. payload work가 있는데
intent가 없거나 control 파일·reservation의 정체성이 달라졌다면 owner inspection으로
HOLD한다. 다른 파일·symlink·filesystem boundary를 따라가며 정리하지 않는다.

게시 후 응답이 사라진 경우 `confirmGitStateCapture(request, expectedPackageDigest, { owner })`로
이미 존재하는 결과만 대조한다. owner-backed 요청은 **같은 pin의 새 유효 lease**가 필요하다.
revision이 달라졌거나 lease 증거가 없으면 완료로 승격하지 않는다. 완료된 결과는
`CAPTURE_TIME_ONLY`이며 그 lease가 지금도 유효하다거나 현재 owner 상태와 같다는 뜻이 아니다.

복구 control directory는 로컬 운영 상태다. 다른 장치로 전송하는 것은 최종 Git package다.
control directory를 복제해 서로 독립적인 writer를 만드는 전역 exactly-once를 보장하지 않는다.
`FSYNC_PROTOCOL_NOT_POWER_LOSS_CERTIFICATION`은 실제 전원 차단 시험이나 저장장치의
durability 인증이 아니라 구현한 sync 순서를 뜻한다.

## 설치 CLI

owner provider를 쓰지 않는 명시적 non-atomic capture는 설치된 bin에서 실행할 수 있다.
spec에는 destination을 넣지 않고 caller flag로 선택한다. owner-backed capture는 host SDK에서
provider를 등록해야 하며 JSON만으로 `OWNER_FROZEN`을 주장할 수 없다.

```sh
usl-git-state capture --spec capture.json --destination-parent /owner/backup
usl-git-state inspect --spec capture.json --destination-parent /owner/backup
usl-git-state discard --spec capture.json --destination-parent /owner/backup
usl-git-state confirm --spec capture.json --destination-parent /owner/backup --expected-package-digest sha256:...
```

성공/확인된 정리는 exit 0, 미완료 상태 조회는 2, 입력·IO 실패는 1, CLI 사용 오류는 64다.
`discard`는 완료/게시 산출물을 지우지 않는다. 동일 capture를 재호출해도 완료 산출물을
검증해 돌려줄 뿐 원본을 다시 읽지 않으므로, 최초 완료 후 원본이 없어져도 조회할 수 있다.

## 검증 범위

[owner 검사](../test/portable-snapshot-owner.test.ts)는 실제 파일 잠금, writer 배제,
revision/generation, 만료·clock regression·실패 뒤 reconciliation을 검사한다.
[capture 검사](../test/portable-transfer-git-recovery.test.ts)는 실제 `SIGKILL`을
STAGING/실제 capture IO/READY/PUBLISHED/COMPLETE에 주입한다. surviving child의 잠금, 초기 intent 쓰기 중단,
누락한 intent, stale marker·pin·payload, retry 예산, symlink staging, owner lease 만료 및
명시적 게시 확인을 검사한다. [설치 검사](../test/cli-package-bin.integration.ts)는 tarball bin에서
capture 후 원본을 삭제하고 inspect·동일 요청 재호출을 수행한다.
실제 결과와 미실행 항목은 [진행 기록](../audit/README.md)을 따른다.
