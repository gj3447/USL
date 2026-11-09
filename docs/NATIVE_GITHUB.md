# GitHub 서비스 관측

`src/addons/native-github.ts`는 Native P07의 owner host용 읽기 전용 adapter다.
`parseNativeGithubHostPolicy`는 순수 계약 검사이고, `createNativeGithubAdapter`는
검증한 host 정책과 private transport/credential callback으로 관측기를 만든다.
소스 모듈은 Linux Node 22.23.4/24.20.0 각각 mock 경계 18개와 실제 공개 API 검사 2개를
통과했다. 새 모듈 범위의 엄격한 타입 검사와 declaration 생성도 통과했다.
실행 pin과 로그는 [검증 기록](../audit/README.md)에 남긴다. 설치한 SDK에서는
`usl/native-github`, profile 연결은 `usl/native-github-profile`을 사용한다.
private repository의 실제 credential 및 GitHub Enterprise 인수는 별도다.

## Host와 요청의 경계

host가 관리하는 정책은 API base, API version, owner namespace, scope digest,
저장소 numeric ID·node ID·owner/name, 로컬 native repository ID와 object format,
읽을 수 있는 고정 commit/PR pin을 포함한다. 같은 service ID를 서로 다른 node/native
identity로 연결하거나 하나의 endpoint를 다른 repository ID로 중복 등록할 수 없다.
PR head가 다른 fork라면 그 identity를 별도로 명시한다. 이 선언만으로 fork의 API 접근을
허용하지 않는다. 직접 API 관측을 허용할 저장소는 별도 repository 항목이 필요하다.

이 정책을 만드는 쪽은 신뢰한 owner host다. 임의 agent의 요청 JSON을 host 정책으로
승격해서는 안 된다. URL·ID·digest·scope 문자열 자체가 접근 권한은 아니다.
constructor는 HTTP를 실행하지 않으며 untrusted 요청은 `observe`에 전달한다.

```ts
const adapter = createNativeGithubAdapter(ownerRegisteredPolicy, {
  getToken: async (context, signal) => {
    // hostId/policyDigest/scope/API origin/repository ID를 자신의 등록과 대조한다.
    return ownerCredentialProvider(context, signal)
  },
})

const observed = await adapter.observe({
  schema: "usl-native-github-request/v1",
  hostId: adapter.descriptor.hostId,
  hostPolicyDigest: adapter.descriptor.hostPolicyDigest,
  scopeDigest: independentlyApprovedScopeDigest,
  repositoryId: approvedNumericRepositoryId,
  operation: "commit", commit: approvedCommitOid,
})
```

`operation: "pull-request"`는 `commit` 대신 승인한 PR `number`를 받는다. PR ID·node ID,
base revision, head repository ID·node ID·native ID·revision은 host policy의 독립 pin과
대조한다. 요청에는 URL, header, credential, 임의 endpoint 또는 native identity를 받지 않는다.

`authentication: PUBLIC`은 credential callback을 실행하지 않는다. `HOST_TOKEN`은
callback이 필요하며 토큰이 없거나 잘못됐을 때 public 요청으로 fallback하지 않는다.
callback context에는 실제 API base와 policy digest도 들어 있다. 토큰은 승인한 HTTPS
endpoint의 Authorization header에서만 사용하며 보고서/prepare handle에는 보관하지 않는다.
기존 환경변수의 토큰을 자동 검색하지 않는다. 요청은 `credentials: omit`이다.

## 실제 관측과 보장 범위

commit 관측은 repository metadata → 고정 Git commit → repository metadata의 세 GET이다.
PR 관측은 repository metadata → 승인 PR → repository metadata의 세 GET이다.
PR head fork에 대한 GET이나 clone/fetch/push는 자동 수행하지 않는다. 시작·끝의 service
identity를 대조하지만 REST 호출 사이의 원자 snapshot이나 중간 ABA 부재를 증명하지는 않는다.

API base는 credential 없는 정규 HTTPS URL이어야 한다. endpoint는 host의 owner/name과
검증한 정수/전체 OID로만 구성한다. API version은 `2022-11-28` 또는 `2026-03-10`을 명시한다.
redirect·다른 final URL·304·API 실패는 HOLD이며 자동 재시도·credential refresh는 없다.

기본 한도는 관측 전체 15초, 읽는 body 합계 1 MiB, adapter 하나당 동시에 2개 관측이다. host가 각각
60초·16 MiB·4개 범위 안에서 정한다. credential 획득과 모든 GET/body 읽기는 같은
마감시간에 포함한다. body cap·UTF-8·JSON·필수 API 필드를 검사하고, 실패/timeout에는
진행 중 body를 취소한다. host가 transport callback을 교체한다면 AbortSignal과 manual
redirect 계약을 지켜야 한다. 임의 host callback 내부의 다른 동작까지 통제하는 sandbox는 아니다.

공개 결과에는 선택한 repository/PR의 ID, 고정 Git revision, scope/policy digest,
관측 시간, 요청 수와 읽은 bytes만 남긴다. 응답의 임시 `temp_clone_token`, 권한 목록,
본문·description·commit message 등 선택하지 않은 필드는 반환하지 않는다.
`digest`는 선택된 사실을 해시하며 관측 시간·전송 bytes·알 수 없는 API 필드는 제외한다.
원래 응답 전체의 digest나 서명 검증 결과는 아니다.

GitHub numeric/node ID와 로컬 native repository ID는 별도 필드다. OID 일치는
`GITHUB_API_ASSERTION_NOT_LOCAL_OBJECT_VERIFICATION`이다. 실제 로컬 Git 객체 존재·원시
hash 검증·clone authority나 새 owner 권한을 뜻하지 않는다. 그런 검증은 P02의 로컬
resolver/owner 경로를 별도로 사용해야 한다. 보고서는 `READ_ONLY_NON_ATOMIC`이다.

## 인계와 철회

`prepare`는 명시적 관측을 실행하고 process 안에서만 유효한 handle을 만든다.
`recheck`는 같은 adapter가 만든 성공 handle만 비교하며 새 GET을 실행한다. clone한
JSON이나 다른 adapter의 handle은 인정하지 않는다. 선택된 사실이 달라지면
`OBSERVATION_CHANGED`로 HOLD한다. 시간 경과만으로 최신성을 주장하지 않는다.

owner는 `adapter.revoke()`로 진행 중 관측을 중단하고 이후 호출을 차단할 수 있다.
늦게 도착한 credential/response는 후속 GET을 시작하지 못한다. owner registry가 정책을
교체할 때 기존 adapter를 철회하는 책임은 host에 있다. 이 모듈은 native profile의 CAS나
다른 실행 도구의 권한을 자동 변경하지 않는다.

## Native profile·dispatcher·agent 연결

`createNativeGithubProfileHost(ownerPolicy, ownerPorts)`로 만든 live host를 metadata와 따로
등록한다. `NativeProfileEnvironment.githubPolicies`는 resource/representation/locator와
정확한 GitHub request를 연결하며 선택적으로 `expectedObservationDigest`를 고정한다.
이 배열이 없는 기존 environment의 digest는 유지한다. HTTP/checkout/GitHub 정책이 같은
resource를 동시에 소유하는 경우는 거부한다.

```ts
import { createNativeGithubProfileHost } from "usl/native-github-profile"
import { switchNativeProfile } from "usl/native-profile-runtime"

const github = createNativeGithubProfileHost(registeredPolicy, privateOwnerPorts)
const environment = { ...localEnvironment, githubPolicies: [{
  resource: selectedResourceId, representation: selectedRepresentationId,
  url: registeredDisplayLocator, request: exactRegisteredGithubRequest,
}] }
await switchNativeProfile(ownerStore, {
  expectedStateDigest, graph, manifest, environment,
}, [github])
```

JSON profile에는 credentials와 실행 callback을 넣지 않는다. host descriptor를 복사하거나
request URL만 전달해서는 reader를 얻을 수 없다. native profile의 owner namespace,
host policy/scope digest, 정확한 representation과 locator를 비교한 뒤 등록 adapter만 호출한다.
locator는 표시·binding용이며 이 문자열을 fetch endpoint로 사용하지 않는다.

profile prepare와 recheck는 GitHub의 선택된 service/commit/PR facts digest를 비교한다.
이 digest는 raw source bytes가 아니므로 같은 자원에 representation의 content digest나
`requiredSources`를 지정하면 `GITHUB_SOURCE_BYTES_NOT_AVAILABLE`로 HOLD한다. 필수 원문
전달에는 실제 bytes를 읽는 별도의 representation을 사용해야 한다. 원격 상태 재확인 뒤
기존 owner store CAS를 호출하며, 이 두 동작의 원자성을 주장하지 않는다.

`NativeDispatchHost.githubHosts`에 같은 live host를 전달하면 기존 dispatcher의 준비 및
실행 전 재확인에 참여한다. agent session은 이 registry를 생성 시 캡처한다. 사용자나 모델의
JSON 제안으로 registry를 바꿀 수 없다. PR 상태 변경·host 철회·owner 불일치는 CLI 효과 전에
HOLD하며, 기존 receipt/operation dedup와 한 번의 dispatch 규칙을 유지한다. API metadata를
모델에게 필수 원문을 전달했다는 증거로 쓰지 않는다. `github.revoke()`는 이후 관측과 진행 중
API 요청을 취소하지만 이미 owner가 완료한 별도 효과를 rollback하지 않는다.

`test/native-github-profile.test.ts`는 opaque registry·원문 pin 구분·현재 facts 재확인·실제
로컬 store CAS를 검사한다. `test/native-github-dispatch.test.ts`는 mock GitHub/model과 실제
로컬 fixture CLI를 연결해 효과와 차단을 확인한다. 공개 API와 profile 연결은 별도의
`test/native-github-profile.integration.ts`에 있으며 명시적으로 실행한다.

## 검증 정의

- `test/native-github.test.ts`: host-owned mock transport를 사용하는 18개 경계 검사. 두 Node 버전에서 PASS.
- `test/native-github.integration.ts`: 명시적으로 실행할 때만 공개 GitHub에 GET하는 검사 2개. 두 Node 버전에서 PASS.
- `test/fixtures/native-github-public.json`: GitHub connector의 별도 GET으로 확보한 공개
  repository/commit/PR pin. 이 조회 결과 자체는 새 adapter의 실행 PASS가 아니다.

```sh
node --import tsx --test test/native-github.test.ts
node --import tsx --test test/native-github.integration.ts
```

일반 `test/*.test.ts`에는 공개 API integration이 포함되지 않는다. 실제 서비스의 변경·rate
limit·통신 실패는 그대로 실패로 기록하며 fixture PASS로 바꾸지 않는다. private repository,
실제 private credential, GitHub Enterprise, 운영 owner의 profile/업무 효과는 별도 인수 범위다.

API 근거: [repository](https://docs.github.com/en/rest/repos/repos#get-a-repository),
[Git commit](https://docs.github.com/en/rest/git/commits#get-a-commit),
[pull request](https://docs.github.com/en/rest/pulls/pulls#get-a-pull-request),
[API versions](https://docs.github.com/en/rest/about-the-rest-api/api-versions).
