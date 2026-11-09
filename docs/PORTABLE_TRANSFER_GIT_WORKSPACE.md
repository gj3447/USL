# 선택된 recursive Git workspace 복원

`usl/git-workspace`의 `exportGitWorkspacePackage`, `verifyGitWorkspacePackage`,
`importGitWorkspacePackage`, `recheckGitWorkspaceRestore`는 CP04의
`SELECTED_RECURSIVE_RAW_WORKSPACES_V1` profile이다. 명시한 repository history와
worktree의 index/working state, submodule 배치, sparse 패턴과 실제 LFS bytes를 묶는다.
기존 [raw-state profile](PORTABLE_TRANSFER_GIT.md)과
[고정 객체/LFS profile](PORTABLE_TRANSFER_GIT_DEPENDENCIES.md)은 기존 범위를 유지한다.

이 profile은 선택한 데이터를 독립 복원하며 전체 머신 이미지나 실행 환경을 복원하지 않는다.
config·credential·filter·hook을 설치하지 않고, owner 등록이나 복원된 코드 실행을 하지 않는다.
Linux Git 2.47.3, Node 22.23.4/24.20.0에서 검증했다. 다른 OS/실기기와 원자 owner snapshot은
별도 인수 범위이며 실제 실행 근거는 [검증 기록](../audit/README.md)에 남긴다.

## Owner 입력과 identity

```ts
import { exportGitWorkspacePackage, importGitWorkspacePackage } from "usl/git-workspace"

const captured = await exportGitWorkspacePackage({
  schema: "usl-git-workspace-export/v1",
  ownerNamespace: "urn:example:owner", rootRepositoryId: "main",
  destinationParent: selectedBackupDirectory,
  repositories: [
    { repositoryId: "main", expectedHead: mainHead,
      expectedRefs: { "refs/heads/main": mainHead }, objectFormat: "sha1",
      objectStores: [mainObjectStore, explicitlySelectedPrerequisiteStore] },
    { repositoryId: "child", expectedHead: childHead,
      expectedRefs: { "refs/heads/main": childHead }, objectFormat: "sha1",
      objectStores: [childObjectStore] },
  ],
  worktrees: [
    { worktreeId: "main-worktree", repositoryId: "main", sourceRoot: mainRoot,
      path: "main", expectedHead: mainHead, expectedBranch: "refs/heads/main",
      selectedUntracked: ["selected-note.txt"] },
    { worktreeId: "child-worktree", repositoryId: "child", sourceRoot: childRoot,
      path: "main/module", expectedHead: childHead, expectedBranch: "refs/heads/main",
      selectedUntracked: [] },
  ],
  historicalLinks: [{ parentRepositoryId: "main", tree: pinnedTree,
    name: "module", commit: pinnedGitlink, repositoryId: "child" }],
  mounts: [{ parentWorktreeId: "main-worktree", path: "module",
    repositoryId: "child", childWorktreeId: "child-worktree" }],
  lfsSources: [{ object: pinnedLfsSha256, path: selectedLfsPayloadFile }],
})

const restored = await importGitWorkspacePackage({
  schema: "usl-git-workspace-import/v1",
  artifactPath: captured.artifactPath,
  expectedPackageDigest: independentlyRetainedPackageDigest,
  allowedOwnerNamespace: "urn:example:owner", expectedRootRepositoryId: "main",
  destinationParent: selectedRestoreParent, destinationName: "restored",
})
```

HEAD·branch refs와 object format은 owner의 독립 pin이다. 관측한 값을 기대 pin으로 자동
채우지 않는다. branch attachment는 `expectedBranch`로 별도 고정하며 detached HEAD는
`null`이다. 하나의 repository에 여러 worktree를 지정할 수 있고 같은 repository ID의
worktree는 같은 source common Git directory여야 한다. 서로 다른 repository ID가 같은
common directory를 주장하면 거부한다. object prerequisite store의 공유 자체는 가능하다.

`historicalLinks`는 선택 이력의 **실제 tree OID·entry name·gitlink commit**을 repository
ID에 연결한다. nested tree라면 그 tree의 OID와 직접 entry name을 쓴다. 과거 버전을 포함한
모든 gitlink binding이 필요하다. `mounts`는 현재 index/resolve-undo의 gitlink와 선택한
물리 worktree 배치다. 둘은 서로 대체하지 않는다. child의 HEAD가 parent index의 gitlink보다
앞서 있을 수 있지만 필요한 두 commit 모두 해당 child의 선택 이력에 포함돼야 한다.

child worktree를 선택했다면 child의 `sourceRoot`와 출력 `path`가 각각 parent root/path에
mount path를 붙인 값과 일치해야 한다. 초기화하지 않은 submodule은 `childWorktreeId: null`
이고 실제 경로가 없거나 빈 디렉터리여야 한다. 다른 내용이 있는 디렉터리를 암묵적으로
수집하지 않는다. HEAD에만 남은 과거 gitlink를 index에서 제거하고 일반 parent-owned 파일로
바꾸는 상태도 지원한다. 이 경우 current mount 없이 과거 child history는 계속 보관한다.

원격 URL과 `.gitmodules`의 존재는 repository identity·object 보유·접근 권한이 아니다.
선택 graph 밖의 추가 repository, 중복 ID/path, 저장소 cycle/depth 초과, 미등록 current link를
거부한다. URL을 따라 clone/fetch하지 않는다.

## 이력·index·working state

object store는 실제 source common Git directory의 `objects`와 owner가 추가로 지정한
prerequisite store를 포함해야 한다. 원본의 alternates, shallow 경계, promisor metadata나
config를 private reader에 연결하지 않는다. inert loose objects·pack/index를 복사한 private
bare reader에서 고정 이력의 완전한 closure를 생성·검증한다. 필요한 bytes가 없으면 실패한다.

source Git 명령으로 파일 내용을 변환하지 않는다. HEAD·선택 refs·gitfile/common-directory
관계와 index를 제한된 파일 읽기로 관측한다. config는 private Git reader의 stdin으로 제한된
metadata만 해석하며 include나 credential helper를 추종하지 않는다. source roots·원래 gitfile
절대경로·config 원문은 패키지에 넣지 않는다. 필수 state 파일이 없거나 config include,
지원하지 않는 저장소/인덱스 extension, 진행 중 operation marker가 있으면 HOLD한다.

| 상태 | 보존·검증 |
|---|---|
| HEAD·선택 refs | SHA-1/SHA-256 원시 object closure와 실제 Git fsck |
| staged/working 차이 | index blob OID·stage·mode와 working bytes를 별도로 보관 |
| rename/delete·D/F 변경 | 각 index/working 테이블의 경로와 실제 file/directory/absence를 비교 |
| conflict stages·resolve-undo | stage 1/2/3와 필요한 독립 blob bytes를 유지 |
| skip-worktree·assume-valid·intent-to-add | 서로 다른 index flag로 유지 |
| index v2/v3/v4·split/sparse index | source checksum/형식 근거를 남기고, 실제 logical entries를 복원 |
| cone/non-cone sparse | raw pattern bytes, cone/enabled 설정, logical omission flag를 worktree별로 유지 |
| working symlink | UTF-8 상대 target bytes를 보존하며, root 밖/관리 디렉터리로 가는 해석과 40-hop 초과를 거부 |
| untracked/ignored | 정확히 선택한 file/symlink만 보관; glob·암묵 재귀 수집 없음 |

index는 host stat cache가 없는 expanded v3로 재구축한다. source index의 원시 bytes나
sparse/split 저장 최적화의 형태를 그대로 복제했다는 뜻은 아니다. fsmonitor/untracked/tree
cache는 복사하지 않고, resolve-undo는 단순 cache로 버리지 않는다. unknown extension은 HOLD다.
원본 index 파일 자체가 없는 미초기화 worktree를 HEAD에서 추측해 채우지 않는다.

각 working 항목은 모든 nested worktree 생성이 끝난 뒤 실제 파일과 다시 대조한다.
parent가 child-owned 경로를 별도로 캡처하거나 symlink 아래의 항목을 별도 소유할 수 없다.
“없음”으로 선언한 파일을 다른 worktree가 생성한 상태를 성공으로 처리하지 않는다.

permission은 executable bit만 유지한다. uid/gid·ACL/xattr·hardlink topology는 이 Git profile의
범위가 아니다. `.env`, 개인 credential/config 등 보호된 경로는 선택해도 거부한다.
stash·reflog·실행 중 프로세스는 보관하지 않는다. merge/rebase/cherry-pick 등 진행 상태는
별도 owner 재개 profile 없이 수집하지 않는다. 정상 index의 conflict stages와 진행 중
명령을 재개하는 metadata는 다른 항목이다.

## LFS와 변환 정책

선택 history와 index/undo/working에 있는 지원 LFS pointer의 실제 SHA-256·size를 검사한다.
payload는 `lfsSources`의 정확한 로컬 파일 또는 이미 선택해 캡처한 hydrated working bytes로
충족할 수 있다. pointer만 있거나 source cache의 임의 commit에만 의존하면 성공하지 않는다.
익숙한 pointer header이지만 지원하지 않는 확장 형식은 일반 텍스트로 숨기지 않고 거부한다.

복원은 실제 LFS bytes를 해당 repository의 LFS object store에 배치하고, index의 pointer와
working의 hydrated/dirty bytes를 각각 그대로 유지한다. filter·smudge·clean·credential helper는
실행하거나 등록하지 않는다. `.gitattributes`는 데이터로 보관한다. 따라서 기존 filter가 제공하던
`git status`의 clean 판정까지 재현했다는 뜻은 아니다. owner가 나중에 도구를 별도로 등록하기
전에는 hydrated working 파일이 Git에서 수정된 것으로 보일 수 있다.

## 검증·게시·재확인

`verifyGitWorkspacePackage`는 독립 digest·owner/root·실제 payload hash·선택 범위·의존성
선언을 대조한다. 결과는 `BYTES_IDENTITY_AND_DEPENDENCIES_ONLY`다. `import`는 빈 저장소에서
bundle/Git fsck, HEAD tree, 모든 index/undo object, gitlink 대상 commit, LFS payload와
worktree bytes/flags/topology를 검사한다. 원본 cache와 원래 Git admin 경로가 없어도 동작한다.

`export`도 게시 전에 자기 패키지를 별도 빈 staging에 실제 import한다. 모든 worktree의
metadata/index/working state를 마지막에 다시 읽고 첫 capture와 비교한 다음 게시한다.
원자 snapshot은 아니며 recheck 뒤의 외부 writer 변경까지 막는 lock이라고 주장하지 않는다.
실제 owner snapshot/전원 차단 durability는 CP05의 별도 범위다.

import는 목적지 이름을 예약하고 기존 목적지를 덮어쓰지 않는다. 실패하면 자기 staging만
정리한다. 이미 게시했지만 마지막 검증이 실패한 tree는 owner 확인을 위해 보존할 수 있으며,
자동 재실행·덮어쓰기·성공 판정을 하지 않는다. 성공 handle의 `recheckGitWorkspaceRestore`
는 root identity와 전체 restored bytes/modes/Git metadata를 먼저 대조하며 Git 명령을 실행하지
않는다. 복사한 JSON이나 다른 process의 handle은 재확인 권한으로 쓰지 못한다.

새 workspace handle은 기존 raw-state restore handle과 서로 바꿔 쓰지 않는다. native profile의
등록·선택 변경·owner CAS/실행 승인은 별도 owner 흐름이다. 결과의 worktree ID·repository ID와
상대 `worktrees[].path`를 명시적으로 사용하며 경로/OID만으로 자원 동일성을 추정하지 않는다.

## 한도와 CLI

기본 한도는 repositories 16, worktrees 16, 깊이 8, link 10,000, LFS object 1,024,
state table records 합계 20,000, Git object의 보수적 합계 20,000이다. Git history와 repo별
index/undo blob 참조가 겹쳐도 object/uncompressed 상한 계산에서 보수적으로 다시 셀 수 있다.
metadata는 합계 4 MiB, stored object ingest 128 MiB/40,000 entries, uncompressed Git bytes
64 MiB, bundle+payload 64 MiB, working/LFS materialized data 128 MiB, 명시적 application read
512 MiB, 호출 전체 60초다. schema의 고정 상한 이내에서 request로 조정할 수 있다.

private reader 복사와 하위 closure 생성의 ingest 비용은 누계에 포함한다. export의 독립
import와 마지막 source 재관측은 같은 read/time budget을 사용한다. Git subprocess 내부의
모든 OS I/O나 RSS를 `maxReadBytes`로 측정한다는 뜻은 아니며, Git object/uncompressed/output
한도와 마감시간도 별도로 적용한다. 같은 LFS가 여러 repository에 복원되면 복원 bytes를
각각 센다. 한도 초과에서 다른 원격 source나 작은 profile로 자동 fallback하지 않는다.

```sh
usl-git-state export --spec workspace-export.json --destination-parent /owner/backup
usl-git-state verify --spec workspace-verify.json
usl-git-state import --spec workspace-import.json --destination-parent /owner/restore --destination-name restored
```

CLI spec의 schema는 각각 `usl-git-workspace-export/v1`, `usl-git-workspace-verify/v1`,
`usl-git-workspace-import/v1`이다. 목적지는 spec에 넣지 않고 명시적 flags로 지정한다.
`capture/inspect/confirm/discard` recovery 명령은 기존 raw-state profile용이다.
Git source와 복원된 코드 실행, 원격 공개, 새 host 등록은 이 CLI 명령에 포함되지 않는다.

검사 정의는 [index codec](../test/git-workspace-index.test.ts)과
[workspace integration](../test/portable-transfer-git-workspace.test.ts), 실제 tarball을 설치하는
[package gate](../test/cli-package-bin.integration.ts)에 있다. 임시 repository 검사는 관리형
scratch의 TMPDIR를 사용한다. 원본 삭제, 무효 prerequisite, 변조된 선언, 경로/owner 충돌과
source 변경 반례까지 포함하며, 실패했던 검증도 감사 기록에 유지한다.

형식 근거: [Git index format](https://git-scm.com/docs/index-format),
[sparse-checkout](https://git-scm.com/docs/git-sparse-checkout),
[update-index](https://git-scm.com/docs/git-update-index).
