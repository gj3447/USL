# USL 에이전트 문맥·HSWM 담당 범위 연결 — 2026-10-24

이번 결과는 **감사 결함 수정 + 연구 근거 그래프 + 로컬 문맥 계약·차분 계획기**다. 실제 에이전트를 원격으로 연결한 배포나 HSWM 실행 실험은 아니다. 기존 native agent/delivery/dispatch에 붙일 수 있는 선택적 데이터 계층으로 만들었다. `LOCAL_PROPOSED`는 설계 지위이며, 로컬 검사가 통과해도 사용자 정본·접근권한·모델 이해도·학습 효과로 승격하지 않는다.

사용자 요청: USL의 확인된 문제를 해결하고, 에이전트가 HSWM의 어느 부분을 담당하는지, 문맥과 색인을 어떻게 USL로 연결해 메시지를 전달할지 관련 연구를 가져와 먼저 구조화한다. 아래 설계는 이 요청에 대한 AI 해석이다.

## 실제 수정과 남은 경계

| 감사 항목 | 수정된 동작 | 유지되는 경계 |
|---|---|---|
| F1 단항·고립 근거 누락 | 탐색 종료 후 보존 자원의 단항 설명도 예산 안에서 담는다. 0-hop, 빈 route, context-only 참여 자원도 포함한다. 예산 소진은 incomplete다. | descriptor가 도달 경로를 새로 만들지 않는다. 모든 원문을 읽었다는 뜻은 아니다. |
| F2 타임아웃 후 owner 호출 누적 | 실제 owner promise가 끝날 때까지 실행 슬롯을 유지한다. 후속 요청은 `CONSUMER_BUSY`로 보류한다. | 비협조적 callback을 강제 종료하지 못한다. 영원히 끝나지 않으면 해당 consumer도 계속 보류한다. |
| F3 JSON-LD 타입 변조 | 입력 타입 IRI의 scheme과 겹치지 않는 내부 어휘 접두사를 선택한다. | 일반 JSON-LD/RDF 입력이나 추론 엔진을 추가한 것은 아니다. |
| L1 metadata 증폭 | SDK `adaptResourceGraph(raw, { namespace, metadataMode: "descriptors" })`가 `resource-graph/v2`를 반환한다. 링크에는 descriptor 참조를 넣고 metadata는 단항 설명에 보존한다. | 기본 v1 inline 표현과 plan identity는 유지한다. 예산·거대한 단일 metadata 한계는 남는다. CLI/MCP 설정에 새 옵션을 자동 추가하지 않았다. |
| L2 property 누락 | SDK `adaptPropertyGraph(raw, { namespace, kgSource, preserveProperties: true })`가 `property-graph/v3`를 반환한다. node/relation의 supplied JSON properties를 보존하고 plan digest에 반영한다. | 기본 v2는 기존 투영이다. Neo4j의 모든 native 값·labels·미지원 최상위 필드의 무손실 왕복 변환 주장은 아니다. |

수정 전 독립 RDFLib 7.6.0 검사에서 `usl:Document`와 `prov:Custom`이 각각 `urn:usl:vocab:Document`, `http://www.w3.org/ns/prov#Custom`으로 바뀌는 것을 재현했다. 따라서 이전 [감사](ADVERSARIAL_REVIEW_2026-10-24.md)의 F3 정적 의심을 이번에는 실행으로 확인했다. 과거 감사의 실행 지위는 그대로 보존한다.

## HSWM에서 에이전트가 포함하는 것은 무엇인가

KG `sym:Concept:hswm`의 2026-08-26 `user_utterance`는 고정 HWAF 분해를 폐기하고 schema-relative 정본 원자의 책임 owner를 명시한다. 그 원문은 [연구 그래프](../research/agent-context/research.graph.json)에 `USER_PRIMARY_QUOTE_FROM_KG`로 보존했다. KG의 요약 필드를 사용자 원문으로 취급하지 않았고, 원격 HSWM owner 파일의 현재 bytes를 검증했다고 주장하지 않는다.

이에 따라 에이전트는 고정된 H/W/A/F 부품으로 분류하지 않는다. 아래 관계를 구별한다.

| 질문 | 데이터 구조 | 혼동하면 안 되는 것 |
|---|---|---|
| 누구이며 이번 실행은 무엇인가? | `Agent(id, owner)` → `Run(id, agent, epoch)` | 같은 이름·모델을 쓰는 다른 run은 같은 문맥이 아니다. |
| HSWM의 어떤 부분을 맡는가? | `Coverage(run, atom, role)` → `CanonicalReference(schema, nativeId, owner, kind)` → `SchemaSnapshot(revision, digest)` | `responsible`, `reads`, `proposes`가 구별된다. 저장된 요약이 정본 원자가 되는 것은 아니다. |
| 어떤 전이를 제안할 수 있는가? | `kind: transition`에 대한 `proposes` 관계 | 실제 실행권한과 승인된 capability는 기존 owner dispatch가 판단한다. |
| 필요한 문맥은 무엇인가? | `ContextArtifact(kind, derivedFrom, pin)` | original·summary·observation을 구별한다. summary는 출처가 필요하며 파생 순환은 거부한다. |
| 어느 문맥을 찾아야 하는가? | `IndexEntry(run, atom, context)` | 색인은 탐색 경로다. 기억 보유·정본 소유·동일성의 증거가 아니다. |
| 무엇을 전달하는가? | `Message(sender, receiver, taskId, contextId, action, state, result, contexts)` | 작업 지시·공개 상태·결과와 근거 참조를 전달한다. 전체 대화를 매번 복제하지 않는다. |
| 수신자가 이미 보유했는가? | host receipt의 `receiver + epoch + taskId + contextId + pin keys + expiry/revoked` | 로컬 계획기는 이 입력을 신뢰 가능한 영수증으로 인증하지 않는다. 재사용은 후보이며 live host 재검사가 필요하다. |

원자 identity는 schema snapshot과 nativeId의 조합이다. 한 snapshot 안의 중복 nativeId, 잘못된 책임 owner, 존재하지 않는 참조, 중복 message context를 거부한다. 같은 owner의 여러 agent가 작업을 분담할 수 있으며 “책임 owner 하나”를 “agent 하나만 존재”로 바꾸지 않는다.

```mermaid
flowchart LR
  A[Agent] --> R[Run · epoch]
  R --> C[Coverage · role]
  C --> N[정본 원자·관계·전이 참조]
  N --> S[Schema snapshot]
  R --> I[Index entry]
  I --> N
  I --> X[Context artifact · pin]
  X --> O[원본·파생 출처]
  R --> M[Message · action/state/result]
  M --> X
  M --> R2[Receiver run]
  H[Host cache receipt] --> D[차분 전송 계획]
  X --> D
```

## 메시지와 문맥 재사용 규칙

pin은 `(owner, resource, revision, sourceDigest, selector, digest, bytes)`다. `digest`는 선택한 UTF-8 bytes, `sourceDigest`는 선택 전 원문 bytes를 가리킨다. whole 선택은 두 digest가 같아야 한다. JSON Pointer 문법은 검사하지만 포인터를 해석하거나 원문을 읽는 기능은 이 모듈에 없다. 실제 loader는 원문 digest를 검증한 뒤 포인터를 적용하고, 선택 결과의 직렬화·bytes·digest를 다시 검증해야 한다.

`planAgentContextDelta`는 메시지에 요구된 문맥 각각을 `send` 또는 `reuse` 후보로 나눈다. 수신 run·epoch·task·conversation·전체 pin이 정확히 같고, 만료·철회되지 않은 receipt만 후보를 만든다. 다른 판본, owner, 선택 구간, 압축 후 epoch, 다른 agent run은 다시 전달 대상으로 잡힌다. `contextId`만 같다고 재사용하지 않는다.

이 모델의 ID는 내부 절대 IRI다. A2A의 opaque task/context ID를 연동할 때는 원래 ID를 보존하고 endpoint owner 범위를 포함한 IRI로 매핑해야 한다. 이 모델 JSON을 그대로 A2A wire message라고 부르지 않는다.

네트워크 전송 직전과 수신 직후의 실제 host가 권한·현재 epoch·cache bytes·철회 상태를 확인해야 한다. cache에 없다면 다시 요구하거나 HOLD해야 한다. 모델이 읽었거나 이해했다는 증거로 receipt를 쓰지 않는다. 모델 prompt의 비밀 유지 지시도 접근 제어를 대체하지 않는다. 허용된 view를 만든 다음 검색·순위 계산을 수행해야 한다.

기존 [native agent](../src/addons/native-agent.ts)의 context epoch/invalidation과 [native delivery](../src/addons/native-delivery.ts)의 실제 전달 영수증을 이후 adapter의 접점으로 삼는다. 이 변경은 그 live 경로를 연결하거나 A2A server를 시작하지 않는다. 계획기의 `LOCAL_PLAN_ONLY / NOT_GRANTED` 결과를 dispatch admission으로 사용할 수 없다.

결과 피드백은 기존 실행의 outcome/receipt → 평가 → 변경 제안 → owner 검토 → 다음 실행으로 연결한다. 현재 model은 담당 범위·문맥·메시지를 표현하며 새로운 W learner나 자동 승인기를 추가하지 않는다. 재사용 후보 생성, 문맥 수신, 모델 이해, 실제 작업 성공을 별개의 관측으로 남겨야 한다.

## 확인한 연구와 표준

검색·확인일 2026-10-24. 에이전트 간 의미 기반 전달, 문맥 기억·색인, 역할·출처, 선택 구간에 필요한 9개 외부 자료를 확인했다. 전 분야 문헌의 완전한 체계적 고찰은 아니다. 검색 결과만 본 글은 근거 그래프에 넣지 않았다. 버전 있는 논문은 해당 판본을, mutable 문서는 조회 날짜와 확인 구간을 기록했다. 외부 원문 bytes의 digest는 수집하지 않았으므로 그래프에 `NOT_CAPTURED`로 표시했다.

| 원문 | 확인 내용과 이 설계에 대한 적용 | 근거의 한계 |
|---|---|---|
| [A2A specification](https://a2a-protocol.org/latest/specification/), [v1.0.1 release](https://github.com/a2aproject/A2A/releases/tag/v1.0.1) | AgentCard/skill과 task/message/context 식별을 참고한다. capability 소개, 작업 식별, 실제 문맥 pin을 분리한다. | 프로토콜 문서는 HSWM의 담당 범위나 cache 정확성을 보장하지 않는다. |
| [W3C PROV-O](https://www.w3.org/TR/prov-o/) | Agent/Activity/Entity와 qualified role을 참조해 agent, run, artifact, assignment를 구분한다. | 현재 JSON-LD는 USL 선언 wrapper다. 모든 도메인 링크를 PROV-O entailment로 자동 바꾸지 않는다. |
| [RFC 6901](https://www.rfc-editor.org/rfc/rfc6901.txt) | JSON Pointer를 선택 구간 표현으로 사용한다. 판본과 digest는 별도로 묶는다. | 포인터 문법만으로 내용 고정·직렬화·권한이 정해지지 않는다. |
| [G-Memory v2](https://arxiv.org/abs/2506.07398v2), 2025-06-16 | insight/query/interaction 계층을 참고해 원관측·재사용 해석·작업별 색인을 구별한다. | 원문의 실험 성과를 USL 성과로 이전하지 않는다. |
| [PACT v1](https://arxiv.org/html/2606.05304v1), 2026-06-03 | 행동·상태·결과의 명시적 handoff를 참고한다. | pipeline/interaction 실험 범위 밖의 일반 효율은 미확인이다. |
| [Gated-Memory Routing v2](https://arxiv.org/html/2609.00237v2), 2026-09-09 | write/retrieval 선택을 명시하고, 결과 근거가 쌓인 뒤 선택 정책 학습을 검토한다. | 닫힌 정답형 과제·사용 backbone·비용 proxy의 한계가 있다. 이번에는 learned router를 구현하지 않았다. |
| [Proxifield v1](https://arxiv.org/abs/2609.20889v1), 2026-09-16 | 필요한 정보와 계획의 관련성으로 수신 후보를 고르는 연구다. | 두 도메인의 preprint 결과다. 의미 유사도를 identity·권한으로 사용하지 않는다. |
| [Memory as a Shared Space](https://www.ai-dc.ai/research/shared-memory-space/paper), 2026-10-09 | owner/view를 가진 색인과 검색 전 노출 범위 제한을 참고한다. | 저자 게시 연구이며 독립 심사 여부를 확인하지 못했다. 전체 개인정보 보호의 증명은 아니다. |

기계 데이터에서는 원문 Source, AI_SOURCE_SUMMARY Finding, LOCAL_PROPOSED Proposal을 별도 노드로 두고 named-role 링크로 묶었다. KG 사용자 원문과 AI 해석도 별도 노드다. 새 연구를 추가할 때 원문·판본·확인 구간·한계와 이 설계에 대한 적용 판단을 같이 추가한다.

## 파일과 재현

- [연구 근거 resource graph](../research/agent-context/research.graph.json): 9개 외부 자료와 HSWM 사용자 정본 조회 근거.
- [합성 fixture](../research/agent-context/fixture.json): agent 2개, run 2개, schema snapshot, 원자·전이, 담당 범위, 문맥, 색인, 메시지와 검증용 payload.
- [선택적 SDK `usl/agent-context`](../src/addons/agent-context.ts): strict model/receipt schema, 참조·소유·파생 검사, USL graph projection, 역할 profile, 차분 계획.
- [검사·출력 CLI](../scripts/agent-context.ts): `check`, `graph`, `jsonld`, `plan`, `schema`를 stdout에 출력한다. 외부 전송은 없다.
- [적대적 테스트](../test/agent-context.test.ts): 정확한 관계 tuple, cache 변화·만료·철회·epoch 변화, owner 오인, source 손실을 검사한다.

```sh
node --import tsx scripts/agent-context.ts check
node --import tsx scripts/agent-context.ts graph
node --import tsx scripts/agent-context.ts jsonld
node --import tsx scripts/agent-context.ts plan
node --import tsx scripts/agent-context.ts schema
uv run --no-project --with-requirements scripts/requirements-standards.txt python3 scripts/validate-agent-context.py
```

통합 projection은 **43 resources / 30 links**, model의 닫힌 역할 profile은 **11개 링크 CONFORMS**다. research graph도 참조 무결성과 실제 compiler 통과를 검사한다. JSON Schema를 별도 출력할 수 있지만 owner·참조·파생 순환 등 교차 필드 검사는 SDK parser가 담당한다.

합성 payload는 digest와 실제 bytes를 검사했다. 정확히 한 문맥을 이미 받은 조건에서 선언된 payload 전송량이 **299 → 146 bytes**가 된다. 이는 작은 fixture의 payload 계산이며 메시지 envelope·pin·receipt overhead, 네트워크 호출 수, 모델 token·latency·정답률 개선을 측정한 결과가 아니다. 실제 효율은 full-history, 단순 요약, 이 계약을 같은 과제·예산으로 비교해야 한다.

## 검증 결과

Node 24.20.0, Effect 3.22.1, RDFLib 7.6.0, 고정 Lean 4.33.1 환경에서 실행했다.

| 검사 | 결과·범위 |
|---|---|
| TypeScript 전체 회귀 | **628 PASS**, 실패·skip 0, 약 267초. 이후 pin의 kind/provenance 전달과 비유한 property 거부 보강은 해당 **16개 집중 검사 PASS** 및 strict typecheck로 다시 확인했다. |
| 타입·빌드 | `npm run typecheck`, `npm run build`, 새 CLI와 audit probe의 별도 strict TypeScript 검사 PASS. |
| F1/F2/F3 독립 probe | 전부 PASS. F1 full/compact/connection에서 근거 보존, F2 미완료 owner 최대 1개, F3 RDF로 확장한 타입 identity 보존. |
| L1/L2 선택형 profile | 같은 L1 입력의 snapshot **1,177,697 → 127,127 bytes**, 기본 1MiB capture 통과. v3 node/edge property 변경이 plan digest에 반영됨. 기본 v1/v2의 기존 한계는 그대로 명시. |
| 생성 hypergraph oracle | **256 graphs / 2,048 queries / 15,173 witness steps**, 순서 변형 256개, 잘못된 입력 12개와 추가 방어 대조 PASS. |
| 선언 RDF/SHACL | 기존 CLI 출력 180 triples, 부정 사례 2개, native 타입 접두사 충돌 검사 PASS. |
| 새 에이전트 그래프 RDF | **731 triples**, SHACL CONFORMS, coverage/index/message/required-context의 정확한 tuple 질의 **4개 PASS**. |
| 기존 공학·transfer 기록 | 공학 40기술/12제어의 실제 로컬 반례 **25개 PASS**로 source pins 재기록; RDF 6,615 triples/부정 사례 3개 PASS. package export 변경에 따른 PT01 receipt 재실행·pin 검사 PASS. 과거 binding-progress의 오래된 test-definition digest도 재생성. |
| Lean | 첫 실행은 4개 중 2개가 30초 timeout, 2개 PASS. 같은 명령·제한·소스로 재실행해 **4개 모두 PASS**; 54개 정리의 공리 검사와 TS 대조 444건 포함. 초기 timeout의 근본 원인을 확정하지 않았으며 검사 제한을 완화하지 않았다. |
| 문서 | active 81개, archive hash 23개, 깨진 링크·절대 파일 링크 0. |

실행 로그는 관리형 artifact store의 `usl-agent-context-verification` (`56206d06238b4199a6777218eff90082`), `usl-agent-context-final` (`ae78b7c170db4674a465ad58680035e0`), `usl-agent-context-oracles` (`6813b8b271a14255a78ea6ddfdbc992a`)에 있다. 두 번째 실행은 stale binding-progress 검출에서 멈췄고, 재생성 후 세 번째 실행이 나머지 검사를 완료했다. 첫 실행의 실패도 지우지 않았다. 소스·fixture·명령은 이 저장소에서 재현할 수 있다.

L3의 관련도 선택·예산 간 근거 회수 최적화, 범용 RDF 추론, 외부 효과 exactly-once, 실제 agent transport adapter와 동일 과제에서의 효능 평가는 여전히 별도 작업이다. 이번 결과는 로컬 구조·보존·불완전 상태 표시와 선택적 재사용 계획의 검증이다.
