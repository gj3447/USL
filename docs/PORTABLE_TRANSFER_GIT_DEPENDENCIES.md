# Git 객체 의존성 복원

`src/addons/portable-transfer-git-dependencies.ts`는 CP04의 **고정 Git 객체 이력**
하위 계약이다. `exportGitObjectClosure`와 `importGitObjectClosure`는 호출자가 지정한
로컬 object store들로부터 고정 HEAD·branch refs의 부모 commit·tree·blob을 수집하고
독립 bare 저장소로 복원한다. 전체 작업환경이나 CP04 전체 완료를 뜻하지 않는다.

## 입력과 결과

```ts
const captured = await exportGitObjectClosure({
  schema: "usl-git-object-closure-export/v1",
  ownerNamespace: "urn:example:owner", repositoryId: "repository.example",
  expectedHead: pinnedHead, expectedRefs: { "refs/heads/main": pinnedHead },
  objectFormat: "sha1", // 또는 sha256; OID 길이도 검사한다.
  objectStores: [selectedObjectStore, explicitlySelectedPrerequisiteStore],
  destinationParent: exportParent,
})

const restored = await importGitObjectClosure({
  schema: "usl-git-object-closure-import/v1",
  artifactPath: captured.artifactPath, expectedManifestDigest: captured.manifestDigest,
  allowedOwnerNamespace: "urn:example:owner", expectedRepositoryId: "repository.example",
  destinationParent: restoreParent, destinationName: "restored.git",
})
```

모든 경로는 호출자 로컬 입력이다. 공유 manifest에는 실제 source 경로를 넣지 않는다.
별도 보관한 manifest digest와 owner/repository ID를 복원 시 대조한다. 반환된
`repositoryPath`는 bare Git 저장소이며 checkout·binding 등록·도구 실행을 요청하지 않는다.

원본 store의 loose object와 pack/index만 사유 staging으로 복사한다. Git에는 이
격리된 reader만 제공한다. 원본의 `config`, hooks, credential helper, shallow 파일,
promisor marker, `info/alternates`, `info/http-alternates`는 실행·추종·등록하지 않는다.
추가 store는 `objectStores`에 명시해야 한다. 원본 경로 파일의 재귀 탐색이나 자동 fetch는 없다.

얕은 저장소나 partial clone은 누락된 부모·tree·blob까지 명시한 store들에서 확보한
경우에만 성공한다. 원본의 shallow 경계를 이력 끝으로 취급하지 않는다.
산출물은 빈 객체 데이터베이스에서 bundle 검증·복원, OID별 원시 bytes 해시,
전체 객체 inventory와 선택 이력의 일치, Git fsck를 통과해야 게시한다.
복원 시에도 같은 독립 검증을 수행한다. source cache나 alternates가 없는 상태를 요구한다.

## 포함 범위와 미완료

| 데이터 | 이 하위 계약의 처리 |
|---|---|
| 고정 refs/HEAD에서 도달 가능한 Git 객체 | 부모 이력까지 포함·SHA-1/SHA-256 원시 객체 digest 검사 |
| 명시한 다른 store에 있는 prerequisites | 동일한 사유 reader로 수집; 누락되면 실패 |
| 선택하지 않은 branch/unreachable 객체 | source pack에 함께 있어도 산출물에서 제외 |
| submodule gitlink | tree/name/commit ID를 외부 의존성으로 기록; 별도 저장소 정체성·권한을 부여하지 않음 |
| 기본 Git LFS pointer | blob/object SHA-256/크기를 외부 의존성으로 기록; 실제 LFS payload는 미포함 |
| LFS 확장 pointer/알 수 없는 pointer 형식 | 거부; 일반 blob으로 숨기지 않음 |
| index·dirty·untracked·sparse·진행 중 작업·reflog·stash·ignored | 이 객체 하위 계약에서 미포함 |

manifest는 `PINNED_GIT_OBJECTS_ONLY_V1`, `gitObjectClosure: COMPLETE`,
`externalDependencyPayloads: NOT_CAPTURED`, `worktreeState: NOT_CAPTURED`를 함께 담는다.
Git 객체 이력이 완전하더라도 submodule 저장소나 LFS 실제 bytes, 작업환경 전체가
독립 복원됐다는 뜻은 아니다. 재귀 submodule·LFS payload의 실제 복원과 선택 dirty/sparse
상태의 통합은 다음 CP04 단계에 남아 있다. 기존 CP03 raw regular profile의 HOLD를 완화하지 않는다.

## 한도와 실패

기본 한도는 store 16개, store entry 20,000개, 읽는 저장 bytes 64 MiB,
선택 객체 10,000개, 비압축 객체 32 MiB, bundle 32 MiB, 한 호출 60초다.
request로 명시적으로 줄이거나 계약 상한까지 늘릴 수 있다. export는 복사·검사·bundle·
독립 복원에 하나의 마감시간을 쓰며, import도 별도의 단일 호출 한도를 쓴다.
실패는 예외로 반환하며 자동 재시도·원격 보충·clean fallback은 하지 않는다.

원본·복원 대상의 symlink/special entry, 중복 store, 목적지 중첩, 기존 목적지,
owner/OID/format/digest 불일치, 누락 prerequisite와 예산 초과를 거부한다.
실패 정리는 자기 staging만 대상으로 하며 owner의 기존 목적지는 보존한다.
이 계약은 고정 객체 ID에 대한 내용 검증이며 live workspace의 원자 snapshot 계약이 아니다.

검증 정의는 `test/portable-transfer-git-dependencies.test.ts`에 있다. 실제 실행 결과는
[검증 기록](../audit/README.md)의 CP04 항목에서 판본과 실행 ID를 확인한다.

설계 근거: [Git bundle prerequisites](https://git-scm.com/docs/git-bundle#_object_prerequisites),
[Git object store layout](https://git-scm.com/docs/gitrepository-layout),
[Git cat-file 원시 객체](https://git-scm.com/docs/git-cat-file),
[Git LFS pointer specification](https://github.com/git-lfs/git-lfs/blob/main/docs/spec.md).
