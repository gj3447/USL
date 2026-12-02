# AI에 전달하는 USL 맥락 줄이기

2026-09-08 · 구현된 `compactAgentContext` / `usl context --compact` 사용법.

USL의 선택 탐색으로 관련 자원을 고른 뒤, AI에 전달할 경로 정보의 중복을 줄인다. 같은 맥락을 이미 보유한 소비자는 digest를 보내 재전송을 생략할 수 있다. 의미 설명·적용 조건·검사 근거와 링크의 모든 참여 역할은 보존한다.

## CLI

```sh
npm run usl -- context --source examples/agent-navigation.usl \
  --focus concept --target checkout --compact --max-bytes 4096

# 첫 FULL 응답의 contextDigest를 사용한다.
npm run usl -- context --source examples/agent-navigation.usl \
  --focus concept --target checkout --compact --known-context 'sha256:<64자리 hex>'

# 측정 통계는 stderr, AI에 전달할 JSON은 stdout으로 분리한다.
npm run usl -- context --source examples/agent-navigation.usl \
  --focus concept --target checkout --compact --stats
```

`--out`을 사용하면 같은 압축 JSON을 파일에 저장한다. 기존 `context` 출력 형식은 유지한다. `--max-hops`, `--max-resources`, `--max-links`, `--max-visits`, `--via`로 탐색 범위를 함께 좁힐 수 있다. context 생성은 엔드포인트 내용을 읽지 않는다.

## 무엇을 줄이는가

`usl-agent-context-compact/v1`의 첫 응답은 `mode: FULL`이다. 자원·의미·링크 선언과 탐색 범위/한계를 모두 담되, 경로 단계는 `[link, enteredRole, exitedRole]` 튜플로 전달한다. `pathStepFields`에 열 이름을 한 번 기록한다.

원래 경로의 `meaning`은 링크 정의에서, 도착 자원은 `exitedRole` 참여자에서, 출발 자원은 이전 단계 또는 `focus`에서 복원한다. 목표 경로는 `paths`의 해당 자원 항목에 있으므로 `target`에 중복해서 싣지 않는다. 경로 탐색에서 제외된 맥락 참여자(`distance: null`)와 다자 관계의 전체 역할도 남는다. `semanticTruth: NOT_EVALUATED`와 `reachability: NOT_OBSERVED`도 유지한다.

`contextDigest`는 이 필드 자체를 제외한 FULL 패킷 전체의 digest다. 원본 `planDigest`, 탐색 결과·범위·한계, 의미 정의가 포함된다. `--known-context`가 정확히 일치하면 응답은 `mode: UNCHANGED`와 두 digest만 담는다. 의미 설명이나 주소, 질의 결과/범위가 바뀌면 FULL 응답으로 돌아간다.

**소비자가 이전 FULL 맥락을 여전히 사용할 수 있을 때만 known digest를 보내야 한다.** AI 세션이 바뀌거나 맥락이 지워졌다면 생략하고 FULL을 다시 받는다. 이 기능이 AI의 기억이나 호스트 캐시를 자동 관리하지는 않는다. 외부 파일 내용의 최신 여부는 별도 관측으로 확인한다.

## 바이트 예산과 토큰 예산

`maxBytes` 기본값은 8192다. 마지막 개행까지 포함한 실제 UTF-8 JSON 전달량에 적용한다. 결과가 초과하면 `BUDGET_EXCEEDED`로 실패하므로, 호출자는 탐색 범위를 좁히거나 예산을 늘린다. 의미나 다자 관계의 일부를 잘라서 완전한 결과처럼 반환하지 않는다.

TypeScript API는 사용 모델의 tokenizer를 주입할 수 있다.

```ts
const result = compactAgentContext(plan, query, {
  maxBytes: 8192,
  maxTokens: 2000,
  tokenCounter: {
    id: "your-tokenizer-and-version",
    count: (text) => tokenizer.encode(text).length,
  },
})
```

여기서 `tokenizer`는 호출자가 준비한 실제 tokenizer다. 특정 모델의 tokenizer를 기본 포함하지 않으며, counter 없는 `maxTokens`는 거부한다. counter는 전체 전달 문자열을 세고 음이 아닌 안전한 정수를 반환해야 한다. 옵션·counter 식별자·함수는 호출 시작 시 고정하므로 callback이 옵션을 수정해도 예산이 바뀌지 않는다.

`stats.baselineBytes`는 기존 v1 context의 **공백 없는 JSON + 개행** 크기다. `deliveredBytes`와 `bytesSaved`는 실제 전달 문자열을 기준으로 계산한다. `stats.tokens`는 counter를 제공한 경우에만 `{counterId, baseline, delivered, saved}`로 반환하고, 아니면 `null`이다. tokenizer 측정에는 API 메시지 포장·시스템 프롬프트·추론 토큰이 포함되지 않으므로 모델의 청구 사용량과 동일하다고 주장하지 않는다. 작은 맥락은 digest 등 부가정보 때문에 절감량이 음수일 수도 있다.

## 재현 결과

```sh
node --import tsx examples/context-budget.ts
```

[기록된 예제 결과](../examples/context-budget-result.json)는 기존 v1 전달 2,831바이트, 첫 FULL 2,316바이트, 동일 맥락 UNCHANGED 238바이트다. 의미 설명을 반전하면 FULL 2,326바이트로 다시 전달된다. 모델별 토큰 수는 측정하지 않았으며 결과에도 `tokens: null`로 기록한다.

이 구현이 줄이는 대상은 **관련 연결을 찾고 전달하는 맥락 비용**이다. 실제 소스 본문·검사 결과를 모델에 넣는 비용과 게임 작업 전체의 토큰 사용량은 해당 에이전트 연동에서 별도로 측정해야 한다.

2026-11-19의 선택형 SDK [문맥 준비·목표 우선 탐색·수신자 캐시](../research/context-remediation/README.md)는
닫힌 역할 프로필, 속성 보존, receiver/session/epoch와 기대 digest 검사, cache miss의 FULL 재요청을
하나의 로컬 예제로 연결한다. 근거 그래프와 RDF/SHACL·반례 검사를 포함하며 원격 전송이나
모델 이해도 개선을 보장하지 않는다.

## SDK 인덱스 전송

`compactIndexedAgentContext(plan, query, { maxBytes, knownContextDigest })`는 SDK 송신자가
선택하는 전송 형식이다. `FULL` 패킷은 `usl-agent-context-compact/v2`로 보내고,
`expandIndexedCompactContext(text)`는 동일한 v1 `FULL` 텍스트를 바이트 단위로 복원한다.
`contextDigest`는 복원된 v1 문맥을 가리킨다. 같은 문맥의 `UNCHANGED`는 v1 형식을 사용한다.
송신 한도 기본값은 8,192바이트다. 인덱스 코덱의 전송 및 복원 한도는 각각 최대 4 MiB다.

v2 `FULL`은 반복되는 JSON 키와 문자열을 `strings`에 한 번 싣고 `~0`, `~1` 등의 인덱스로
참조한다. `~`로 시작하는 원래 문자열에는 `~`를 하나 더 붙인다. 같은 문자열로 복원 가능한
JSON 객체 의미 설명은 중첩 객체로 전달한다. 복원 과정에서 v1의 고정 경로·해석 필드가
돌아온다. 원래 역할, 의미, 메타데이터와 파일 판본을 담은 필드는 digest 검증을 거친다.

`createCompactContextCache().receive(scope, text, expected)`는 v1과 인덱스 `FULL`을 받아
검증한 v1 본문을 저장한다. `expected`는 신뢰하는 호출자가 가진 plan/context digest다. 캐시
용량에는 복원된 본문의 크기가 들어간다. 따라서 전송 한도와 캐시 용량은 각각 설정한다.

```ts
const packet = Either.getOrThrow(compactIndexedAgentContext(plan, query))
const ready = cache.receive(scope, packet.text, {
  planDigest: planDigest(plan), contextDigest: packet.contextDigest,
})
```

패킷 크기는 전송 구간의 직렬화 바이트다. 복원한 문맥을 모델에 전달하는 환경에서는 복원 후
모델 입력 크기를 따로 잰다. [요구사항 추적 비교](../scripts/benchmark-requirement-trace.ts).

### 인덱스 전송 적용 선언

이번 적용 대상은 `b4cc150`의 고정 그래프를 사용하는 요구사항 추적 네 사례다. 예제는
`scenario`, `sender`, `receiver`, `benchmark` 역할을 한 연결에 두고, `applies`에 범위를,
`check`에 패킷의 8 KiB 한도·정확한 v1 복원·역할과 Git 판본 대조의 근거 역할을 선언한다.
각 자원은 해당 파일의 고정 Git 판본으로 참조한다. [적용 선언](../examples/indexed-context-application.usl).

```sh
node --import tsx src/cli.ts check --source examples/indexed-context-application.usl
node --import tsx src/cli.ts context --source examples/indexed-context-application.usl \
  --focus scenario --target receiver --max-hops 1 --via indexed_delivery:scenario:receiver
node --import tsx scripts/benchmark-requirement-trace.ts
```

`check` CLI는 선언 전체를 컴파일하고 근거 역할을 검사한다. `context`는 적용 연결을 따라가며
네 참여 역할과 범위·근거 계약을 표시한다. 마지막 명령은 선택한 로컬 소비자로 패킷 크기와
판본을 실제 대조한다. [인수 기록](../audit/README.md#2026-11-29-인덱스-문맥의-8-kib-인수-검증).
