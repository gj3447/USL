# USL 문맥 전달 한계: 연구 근거와 구현

2026-11-19 사용자 요청에 따라 `21d3f3a`의 네 가지 한계를 조사했다. 이 문서와
[근거 그래프](graph.json)의 독자는 USL 사용자·다음 구현 담당자이며,
[검사](../../scripts/context-remediation.ts)가 출처와 역할 관계를 직접 소비한다.
사용자 요청 원문, 외부 원천, AI의 설계 해석, 구현, 검사를 별도 자원으로 둔다.

## 적용한 해결과 남는 경계

| 한계 | 구현한 선택형 경로 | 보장하지 않는 것 |
|---|---|---|
| 역할 이름만으로 타입 오류를 막지 못함 | `prepareResourceContextGraph`: 원문 digest와 닫힌 필수 역할 프로필을 검사하고 descriptor 표현으로 변환 | 코드가 실제 요구를 구현한다는 의미적 진실성 |
| 기본 property 변환의 값 누락·inline metadata 중복 | `preparePropertyContextGraph`: `preserveProperties: true` 강제. resource 경로는 `metadataMode: descriptors` 강제 | 임의 PG/RDF 변환의 가역성·입력에 없는 속성 |
| 잡음이 직접 target보다 예산을 먼저 소모함 | `agentContext` / `compactAgentContext`에 `targetPriority: "DIRECT_TARGET_FIRST"` 선택 | 다중 홉 최적 경로 선정·의미 랭킹·QA 정확도 개선 |
| digest만 남은 수신자가 본문을 복구하지 못함 | `createCompactContextCache`: 수신자·세션·epoch, 기대 plan/context digest, FULL 본문과 byte 한도를 검사. UNCHANGED miss는 `NEED_FULL` | 원격 전송·인증·외부 원문의 최신성·모델의 기억 |

모두 기존 API의 기본 동작을 유지하는 SDK 선택 기능이다. 일반 CLI/MCP 호출에 이 정책을
자동으로 강제하지 않는다. 아래 실행 예제가 공개 root SDK를 통해 네 경로를 연결한다.
property preparation은 **속성 보존** 경로이며 resource preparation의 역할 타입 검사를
동일하게 제공한다고 해석하지 않는다.

source digest는 **입력 그래프 JSON 바이트**의 pin이다. 참조 URL/파일/Git의 실제 내용은
별도 observation·revision pin으로 확인해야 한다. 실제 호스트는 승인한 원천에서 얻은
기대 digest를 공급해야 한다. 데모가 현 입력에서 계산한 hash는 합성 예제의 재현용이다.

목표 우선 탐색도 전체 다자 링크를 원자적으로 수용한다. 역할 방향이 불허되거나 링크 전체가
예산에 안 들어가면 target을 위해 참여자를 버리지 않는다. `maxVisits`는 기존과 같이
**탐색 incidence 방문 수**이고 총 CPU 작업량 제한이 아니다. 원래 전체 plan 색인 비용에
더해 target incidence의 역할 확인과 안정적 우선순위 분할 비용이 든다. 0-hop에서는
추가 target 색인을 하지 않는다. `FOUND`와 `coverage.complete`는 서로 다른 판정이다.

캐시는 현재 프로세스의 한정된 메모리만 쓴다. 세션 이동·압축 시 호스트가 epoch를 바꾸거나
`invalidate`해야 한다. `receive`에는 호스트가 선택한 plan/query의 기대 두 digest를 준다.
캐시의 hash 검사는 외부 발신자의 신원이나 권한을 증명하지 않는다. 복원되는 `text`는 원래
FULL의 정확한 문자열이며, miss이면 호스트가 known digest 없이 FULL을 한 번 재요청한다.
용량 부족·형식 오류는 무한 재시도 사유가 아니다.

## 검토한 원천과 적용 이유

아래 내용은 직접 읽은 부분의 요약이며 원천의 성능 수치를 USL로 이전하지 않았다.
확인일은 2026-11-19다. 논문·표준의 판본, 읽은 절, 저장소 commit과 구현 파일은
[graph.json](graph.json)의 Source 자원에 담았다.

| 원천 | 읽은 범위 → USL 적용 |
|---|---|
| [SHACL 2017 Recommendation](https://www.w3.org/TR/2017/REC-shacl-20170720/) | 타입·cardinality·qualified shape → 역할 계약과 위반 입력 검사 |
| [PROV-O 2013 Recommendation](https://www.w3.org/TR/2013/REC-prov-o-20130430/) | Entity/Activity/Agent·derivation → 조사 활동·작성자·그래프 원문을 구분 |
| [Bruyat 외, PRSC, 2024](https://journals.sagepub.com/doi/full/10.3233/SW-243675) | §5.1–5.3의 손실 사례·조건부 가역성 → 보존하는 속성 범위를 명시하고 값 변화 검사 |
| [PREC 구현](https://github.com/BruJu/PREC/blob/8798fb8c025c03a6849f618f3b7896c88d5cf4d3/src/prsc/well-behaved-check.ts) | `noValueLoss`, 요소·signature 식별 → 변환 성공과 값 보존을 구분. 설치·재현하지 않음 |
| [He 외, G-Retriever, arXiv v3](https://arxiv.org/html/2402.07630v3) | §5.1–5.3의 검색·부분그래프 선택 → 예산 아래 선택 정책의 필요성. PCST 재현은 아님 |
| [G-Retriever 구현](https://github.com/XiaoxinHe/G-Retriever/blob/315b0ff8a206536067602fb97e77c10f4d646d5d/src/dataset/utils/retrieval.py) | embedding prize·`pcst_fast` 호출 확인. USL에 모델·solver 의존성을 추가하지 않음 |
| [GraphRAG local search](https://github.com/microsoft/graphrag/blob/34b2b67ae4601ad0b47bcd179fbe3f2a23aa0857/docs/query/local_search.md) | 고정 문맥 예산의 후보 우선순위·필터링 → 명시 target용 결정적 선택 기능 |
| [RFC 9111](https://www.rfc-editor.org/rfc/rfc9111.html) | §4, §4.3.3–4.3.4, §4.4 → 저장본 확인 후 재사용, miss 시 FULL. HTTP 준수 구현은 아님 |
| [OCI descriptor v1.1.1](https://github.com/opencontainers/image-spec/blob/v1.1.1/descriptor.md) | size/digest 검증 → 본문 보유·무결성 확인. 기존 USL JSON.stringify digest 형식을 유지 |
| [pySHACL](https://github.com/RDFLib/pySHACL) | Python validator·failure 처리 → 고정 Python 의존성으로 독립 RDF/SHACL 실행 |

## 그래프 계약

33개 자원과 31개 역할 연결로 다음 질문에 답한다.

1. 각 한계를 다루는 해결안과 반례 검사는 무엇인가?
2. 해결안을 뒷받침하는 해석은 어느 원천의 어느 판본에 근거하는가?
3. 실제 구현 저장소와 논문은 어떤 관계이고, USL이 가져오지 않은 가정은 무엇인가?

```mermaid
flowchart LR
  S[논문 · 표준 · 공개 구현] --> C[출처가 명시된 설계 해석]
  C --> P[해결안]
  P --> F[관측한 한계]
  P --> I[USL 구현 파일]
  P --> T[정상 · 반례 검사]
```

저장 표현은 기존 `usl-resource-graph/v1`이고 [닫힌 역할 프로필](profile.json)을 쓴다.
`informs(source,claim)`, `supportsDesign(claim,solution)`, `addresses(solution,finding)`,
`implementedBy(solution,artifact)`, `checkedBy(solution,test)`,
`implementsPaper(repository,paper)`, `requestedBy(work,request)`,
`governsEvidence(claim,work)`의 각 연결은 이름 있는 두 역할을 각각 정확히 하나 갖는다.
각 역할의 domain/range는 profile과 [SHACL](../../schemas/context-remediation.shacl.ttl)에 있다.
그래프 전체에 DAG 제약을 강제하지 않는다.

기존 exporter로 JSON-LD를 stdout에 만들고 RDFLib로 파싱한다. USL의 n항 연결 어휘는
프로젝트 규약이며, 이를 RDF로 표현했다는 이유로 범용 표준 인증을 주장하지 않는다.
PROV-O는 **생성된 연결**에 source snapshot·조사 활동·AI 작성자를 연결한다.
논문 자체를 이번 작업이 생성했다고 표현하지 않는다. 검증기는 정확한 역할 tuple과
출처 질의를 대조하고, 잘못된 타입·누락 역할·`PROVEN` 승격을 SHACL이 거부하는지 확인한다.

외부 저장소는 commit으로 고정했다. 로컬 구현·검사 파일의 판본은 이 문서를 포함한
Git commit에서 함께 읽는다. 그래프는 구현·검사 **계약**이며 실행 영수증이나 현재 live
service의 증거가 아니다. 재생성 가능한 JSON-LD·전체 실행 로그를 Git에 복사하지 않는다.

## 실행과 검증

저장소 root, 설치된 Node 22 이상과 `npm ci` 의존성 기준이다.

```sh
node --import tsx scripts/context-remediation.ts check
node --import tsx scripts/context-remediation.ts demo
node --import tsx scripts/context-remediation.ts jsonld
```

기존 CLI로 source에서 solution까지 역할 경로를 읽을 수도 있다. `--compact`를 생략하면
전체 선택 문맥과 불완전 여부가 나온다.

```sh
npm run usl -- adapt --format resource-graph \
  --graph research/context-remediation/graph.json \
  --profile research/context-remediation/profile.json \
  --namespace usl.context.remediation --operation context \
  --focus urn:usl:context-remediation:source:shacl \
  --target urn:usl:context-remediation:solution:roles
```

집중 검사는 관리형 runner 안에서 수행한다. Git fixture가 필요한 기존 language 검사를
포함할 때 `--memory-bytes 67108864`가 UID가 맞는 임시 공간을 제공한다.

```sh
proxmox-scratch run usl-context-remediation --timeout 900 \
  --max-bytes 536870912 --ram-bytes 2147483648 --memory-bytes 67108864 -- \
  bash -c 'export TSX_DISABLE_CACHE=1
    npm run typecheck &&
    node --import tsx --test --test-concurrency=2 \
      test/navigation.test.ts test/navigation-target-priority.test.ts \
      test/compact.test.ts test/compact-counter.test.ts \
      test/context-preparation.test.ts test/compact-context-cache.test.ts \
      test/context-remediation.test.ts test/resource-graph.test.ts \
      test/property-graph.test.ts test/language.test.ts \
      test/application.test.ts test/adapters.test.ts &&
    uv run --offline --no-project --with-requirements scripts/requirements-standards.txt \
      python3 -B scripts/validate-context-remediation.py &&
    npm run build'
```

검증은 로컬 구조·데이터 보존·결정적 탐색·캐시 계약 범위다. 실제 다중 에이전트 전송,
운영 자료의 원문 최신성, 다중 홉 retrieval 품질, 모델 정답률과 HSWM W 적용·학습은
별도 호스트 연결 및 같은 예산의 비교 실험이 필요하다.

2026-11-19 Node 24.20.0에서 타입 검사, 위 집중 검사 **82 PASS / 실패·skip 0**, 실행 예제,
빌드가 통과했다. 독립 RDF/SHACL은 **795 triples, 정확한 질의 3개, 위반 대조 3개**를
확인했다. 예제는 동일 예산에서 `NOT_FOUND_WITHIN_LIMITS → FOUND`, epoch 변경 뒤
`NEED_FULL → READY`를 관측했다. 전체 그래프를 다 담은 것은 아니어서
`coverage.complete=false`는 유지된다. 초기 타입 오류와 fixture 오류를 수정한 뒤의 결과이며,
전체 제품 회귀·교차 OS·원격 서비스 검증 결과로 확대하지 않는다.
