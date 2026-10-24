# USL 현재 구현 적대적 검증 — 2026-10-24

후속: 아래는 수정 전 감사 기록이다. 같은 날짜의 [결함 수정·에이전트 문맥 연구 및 계약](AGENT_CONTEXT_RESEARCH_2026-10-24.md)에서 F1/F2/F3 수정과 L1/L2 선택적 보존 경로, 후속 검증을 추적한다.

**판정: 현재 USL에는 재현되는 결함과 명시적인 지원 한계가 있다. 전체 파일의 색인 완료는 의미 전달·상호운용·실행의 완성을 뜻하지 않는다.** 이 문서는 현재 구현을 평가하는 SECONDARY_AI 기록이다. 사용자 정본이나 표준 인증이 아니다.

검사한 제품 코드: `9a24cde` (`USL 0.3.0`, Node `24.20.0`, Effect `3.22.1`). 이번 변경은 재현 스크립트와 조사 기록이다. 제품 코드 수정과 결함 해결은 포함하지 않았다. 이전 9월 감사의 수정 전 결함을 현재 결함으로 재집계하지 않는다.

독자와 목적: 다음 USL 구현 담당자가 결함을 재현하고, 어떤 불변조건을 고쳐야 하는지 판단한다. 원시 실행 로그는 관리형 artifact store에 두며 Git에는 [재현 코드](../scripts/probe-adversarial-current.ts)와 이 기록만 추가한다.

## 새로 재현한 결함

### F1 — 단항 링크와 고립 자원의 근거가 AI 문맥에서 사라진다

우선순위 **중간**, 상태 **OPEN**. [탐색](../src/language/navigation.ts)과 [resource adapter](../src/integrations/resource-graph.ts)의 접합 문제다.

고립 자원에 타입과 `metadata.requiredEvidence = "ISOLATED_EVIDENCE_SENTINEL"`을 넣으면 adapter의 plan에는 그 내용이 있다. 그러나 `agentContext`, `compactAgentContext`, 실제 `connectUsl(...).context(..., { compact: true })` 결과에는 없다. 명시적인 단항 링크에 넣은 `UNARY_EVIDENCE_SENTINEL`도 사라진다. 두 경우 모두 반환된 링크 수는 0이고 `coverage.complete`는 true다.

원인: adapter는 자원 설명을 단항 descriptor 링크에 저장한다. 탐색기는 다른 역할로의 전이가 없으면 `next.length === 0`에서 링크 보존까지 건너뛴다. 기존 고립 자원 테스트는 잘못된 연결을 만들지 않는지만 확인한다. 타입·metadata가 전달됐는지는 확인하지 않는다. [문서의 문맥 보존 설명](RESOURCE_GRAPH.md)보다 실제 전달 범위가 좁다.

`complete` 자체는 명시된 역할 탐색 범위의 완전성을 뜻한다. 이를 원문·필수 근거가 모두 전달됐다는 표시로 해석하면 안 된다. 연결된 다항 링크의 설명에는 참여 자원의 metadata가 들어가므로 모든 자원이 항상 누락되는 것은 아니다.

수정 기준: 탐색 도달성과 설명 보존을 분리해 단항 선언과 필수 descriptor도 예산 안에서 전달한다. 관련 없는 연결을 새로 만들지 않으며, 예산 때문에 필수 근거를 못 담으면 그 상태를 명시한다. 고립·단항·역할 제한·0-hop·compact·MCP 경로에서 실제 필드까지 검사해야 한다.

### F2 — 타임아웃 뒤 살아 있는 owner 호출이 누적된다

우선순위 **중간**, 상태 **OPEN**, 조건은 owner callback이 `AbortSignal`을 따르지 않는 경우다. [OMC workspace consumer](../src/integrations/omc-workspace.ts).

완료되지 않는 `fetchCurrent`를 넣고 2ms timeout으로 `read()`를 12회 순차 호출했다. 12회 모두 `HOLD / OWNER_CURRENT_TIMEOUT`을 반환했지만 최대 **12개 owner promise가 동시에 미완료**로 남았다. 취소 신호는 12번 전달됐다. probe가 마지막에 모든 promise를 명시적으로 종료했고 잔여 호출은 0이다.

원인: timeout은 기다림만 끝낸다. 소비자는 그 시점에 pending 슬롯을 반납하고 다음 fetch를 시작한다. 최근 추가한 `MAX_PENDING_READS = 8`은 소비자의 대기열 제한이며, 타임아웃된 실제 producer의 생명주기를 제한하지 않는다. 미완료 Promise만으로 CPU 부하를 측정한 것은 아니다. 실제 transport가 socket·subprocess·buffer를 유지한다면 자원 누적으로 이어질 수 있다는 것이 영향 추론이다.

수정 기준: 이전 producer가 실제 종료되기 전 신규 fetch를 차단하거나, owner transport를 종료 가능한 격리 경계로 옮긴다. 임의 JavaScript callback을 강제 종료할 수 있다는 보장은 하지 않는다. 협조적 취소와 비협조적 취소를 따로 시험하고, timeout 이후 실제 미완료 호출 수도 계수한다.

### F3 — JSON-LD의 접두사와 입력 타입 IRI가 충돌한다

우선순위 제안 **중간**, 상태 **STATIC_FINDING / RDF_ORACLE_NOT_RUN**. F1/F2와 달리 독립 실행으로 확정한 결함 수에는 넣지 않는다. [JSON-LD exporter](../src/integrations/resource-graph.ts).

입력 schema는 `usl:Document`, `prov:Custom`을 절대 IRI로 허용한다. exporter는 이를 `@type`에 그대로 넣으면서 `usl`과 `prov` 접두사를 다른 IRI로 매핑한다. [JSON-LD 1.1 §4.1.5](https://www.w3.org/TR/json-ld11/#compact-iris)의 확장 규칙 때문에 원래 타입의 정체성이 변할 수 있다. `--rdf` probe가 독립 RDFLib processor의 실제 `rdf:type` 집합을 원문과 대조한다.

수정 기준: 입력 IRI와 내부 어휘 접두사가 충돌하지 않는 직렬화를 사용한다. 타입 문자열이 JSON 출력에 남아 있는지만 검사하지 말고, RDF로 해석한 뒤 원래 IRI와 정확히 같은지 검사한다.

## 현재 사용에서 부딪히는 한계

| ID | 실제 관측·지원 범위 | 영향과 처리 방향 |
|---|---|---|
| L1 | 65개 자원·64개 링크, 원문 **28,601 bytes** → adapted snapshot **1,177,697 bytes** | 한 hub의 16KiB metadata가 연결마다 복제돼 기본 1MiB 연결 한도에서 거부된다. 입력 크기만으로 사용 가능성을 예측할 수 없다. owner가 작은 view를 제공하거나 설명의 중복을 줄여야 한다. 제한 거부 자체는 정상 보호 동작이다. |
| L2 | property-graph node `weight: 1→9`, edge `score: 0.1→0.9`: source digest 변경, **plan digest 동일** | 임의 property가 plan에 투영되지 않는다. 원문 digest만으로 변경은 알 수 있지만 AI 문맥은 변경된 값을 받지 못한다. 기존에 알려진 손실이며, 무손실 지원으로 표시하면 안 된다. |
| L3 | focus에서 target으로 직접 연결이 있어도 앞선 무관 링크 70개가 기본 자원 예산을 소모 | `NOT_FOUND_WITHIN_LIMITS`, `complete: false`로 올바르게 보고한다. 일반적인 관련도 순위·최적 근거 선택·페이지 간 자동 질의를 구현한 것은 아니다. |
| L4 | 일반 RDF/JSON-LD 입력, RDFS/OWL 추론, SPARQL/GQL 실행, RDFC-1.0은 지원하지 않음 | JSON-LD 선언 출력과 선택 SHACL fixture 검증을 범용 표준 엔진으로 확대하면 안 된다. [표준 범위](STANDARDS_COVERAGE.md). |
| L5 | 로컬 receipt·operation key·UNKNOWN 복구, OMC `READ_ONLY_NON_ATOMIC` | 임의 외부 효과의 exactly-once, 모든 파일을 동시에 읽은 snapshot, 임의 live service의 이동을 보장하지 않는다. |

Native 작업 그래프의 P04/P07/P11/P12는 여전히 `PLANNED`다. 각각 dirty Git의 profile 전환 orchestration, GitHub 서비스 adapter, W review 연결, native profile의 OMC pilot 범위다. 후속 생태계 T01–T09의 한정된 `VERIFIED`와 같은 범위로 합치면 안 된다. standalone dirty Git 복원과 별도 OMC workspace 경로가 이미 존재한다는 점도 보존한다. [Native 구현 범위](NATIVE_IMPLEMENTATION.md), [생태계 종단 근거](ECOSYSTEM_INTEGRATION.md).

[CLI 계획](../research/architecture/core-cli.plan.json)의 C02/C03/C04도 미완료다. adapted context의 상세 탐색·전송 옵션, bounded stdin 입력, 빌드한 package-bin 호환성 gate가 각각 남아 있다. `adapt`에서는 일반 `context`가 지원하는 모든 옵션을 쓸 수 없다.

## 검사 결과와 재현

| 검사 | 이번 결과 | 범위 |
|---|---|---|
| strict TypeScript | PASS | `npm run typecheck`; audit 스크립트는 별도 strict 검사 |
| 기존 테스트 | **616 PASS, 실패·skip 0**, 약 306초 | `node --import tsx --test --test-concurrency=2 test/*.test.ts` |
| 독립 생성 그래프 oracle | **256 graphs / 2,048 queries / 15,173 witness steps PASS** | seed `0x55aa2026`, 원본 hypergraph에서 별도 BFS, 방향 제한·순환·반복 참여 자원·단항 포함 |
| metamorphic 검사 | **256 PASS** | 자원·링크·역할 배열 순서를 뒤집어 plan digest 불변 확인 |
| 입력 변이 | **12개 거부 PASS** | 중복 ID·역할, dangling endpoint, unknown meaning, invalid type/locator, 누락 provenance, descriptor 충돌 |
| 추가 방어 대조 | PASS | owner별 같은 ID를 합치지 않음, compact cache 무효화·작은 budget 거부, deny-all resolver 호출 0 |
| 새 결함 probe | **실패를 발견하는 검사** | F1 두 경로와 F2. 성공 코드로 숨기지 않고 exit 1 반환 |
| 추가 RDF·SHACL·Python lineage tests·build | **NOT_RUN** | 아래 공유 CPU admission 제한으로 예약 작업이 시작되지 않음. 과거 PASS를 이번 결과로 대체하지 않음 |

전체 테스트가 통과해도 테스트하지 않은 의미 전달과 producer 종료 조건은 실패할 수 있다. 생성 그래프 oracle은 연결 도달성·경로의 역할을 검사하며, LLM 정답률·원문 의미의 진실성·학습 효과를 검증한 것이 아니다. 실제 GPU/model 호출, 원격 HSWM 실행, shared KG 쓰기, OS crash/power-loss 실험은 이번 범위에 없다. Lean 빌드와 별도 `.integration.ts`도 재실행하지 않았다.

실행 제한: 관리형 `usl-adversarial-current`에서 typecheck와 616개 테스트를 완료했다. 이어 `usl-adversarial-oracles`로 독립 RDF 및 추가 검사를 예약했으나, 공유 머신의 `cpu-load` admission 차단이 연속 세 차례 확인되어 진행 없는 대기를 중단했다. 등록된 runtime guard의 중단 조건에 따른 것이며, 자원 제한을 바꾸거나 같은 작업을 직접 실행해 우회하지 않았다. F3의 `--rdf` 경로는 재현 코드를 준비했지만 이번 실행 결과가 없다. 문서·diff와 현재 lineage 기록의 갱신 검사는 별도로 수행한다.

재현은 저장소 root에서 실행한다. RDF 환경은 [고정 의존성](../scripts/requirements-standards.txt)을 사용한다. 이 스크립트는 결함이 남아 있으면 **exit 1**을 반환하며 CI의 통과 기준에 연결하지 않았다.

```sh
proxmox-scratch run usl-adversarial-reproduce --timeout 900 --max-bytes 268435456 -- bash -c '
  export TSX_DISABLE_CACHE=1
  export UV_CACHE_DIR="$TMPDIR/uv-cache"
  uv run --no-project --with-requirements scripts/requirements-standards.txt \
    node --import tsx scripts/probe-adversarial-current.ts --rdf
'
```

## 관련 연구와 적용 판단

검색·원문 확인일 **2026-10-24**. 아래는 USL 성능을 재현한 논문이 아니다. 원문 결과와 이번 적용 제안을 구분한다. 수치 성능을 USL에 그대로 옮기지 않는다.

| 원문·판본·확인 위치 | 연구 내용 | USL에 대한 적용 제안 |
|---|---|---|
| Bruyat, Champin, Médini, Laforest, **PRSC: From PG to RDF and back, using schemas**, 2024, DOI `10.3233/SW-243675`, §§5.2–5.5. [논문](https://journals.sagepub.com/doi/10.3233/SW-243675) | schema 기반 mapping의 특정 조건에서 변환의 가역성을 증명한다. provenance·값 보존·원상 복원 조건이 명시돼 있다. 임의 RDF와 임의 mapping 전체의 가역성 주장은 아니다. | L2를 해결할 때 속성 값·타입·edge identity를 포함한 mapping profile과 역변환 검사를 정의한다. “JSON으로 나왔다”를 무손실성 근거로 쓰지 않는다. |
| Xiang et al., **When to use Graphs in RAG**, arXiv `2506.05690v3`, 2026-02-22 개정, §4 및 Obs.8–9. [논문](https://arxiv.org/html/2506.05690v3) | 질의 종류별 GraphRAG 효용과 graph 구성·검색·생성 단계, 문맥 비용을 나눠 평가한다. 그래프가 모든 질의에서 우월하지 않다. | L1/L3에 대해 동일 질문·근거·예산의 직접 검색/그래프 탐색 기준선을 만들고 recall·오답·bytes·latency를 따로 잰다. |
| Wang et al., **WildGraphBench**, arXiv `2602.02053v2`, 2026-02-03, §§3–4 및 Limitations. [논문](https://arxiv.org/html/2602.02053v2) | 길고 이질적인 출처에서 단일 사실·다중 사실·요약을 평가한다. Wikipedia gold와 LLM 평가자의 편향을 한계로 명시한다. | “파일이 색인됐다”보다 질문별 필수 근거가 문맥까지 실제 전달되는지를 평가한다. F1 같은 조용한 누락을 포함해야 한다. |
| Yan, Xu, Li, **BadGraph: Structural Knowledge Isolation Attacks against Graph Retrieval-Augmented Generation**, USENIX Security 2026, pp.4741–4760, §8. [논문](https://www.usenix.org/system/files/usenixsecurity26-yan-leiming.pdf) | 의미상 중립적인 추가 문서도 그래프 구조·순위를 바꿔 중요한 근거의 검색을 방해할 수 있음을 연구한다. 알려진 목표 질의와 특정 검색 구조를 가정한다. | L3의 무관 링크 추가·hub 증가·예산 소진을 검증군에 넣고 source recall과 최종 답의 정확도를 분리한다. 이번 probe는 해당 공격 논문 전체의 재현이 아니다. |
| Lee, Park, Kejriwal, Matsushita, Ousterhout, **Implementing Linearizability at Large Scale and Low Latency (RIFL)**, SOSP 2015, DOI `10.1145/2815400.2815416`, §3. [논문](https://web.stanford.edu/~ouster/cgi-bin/papers/rifl.pdf) | 중복 요청 식별뿐 아니라 실제 변경과 completion record의 원자적 내구성, 이동 후 재시도의 기록 발견, 기록 수명 관리가 필요하다. | L5의 “작업 키가 있으니 외부 효과도 정확히 한 번”이라는 확대 해석을 막는다. owner 시스템의 원자적 실행·기록 계약을 별도로 연결해야 한다. |

표준 비교 기준으로 [JSON-LD 1.1 §4.1.5](https://www.w3.org/TR/json-ld11/#compact-iris)와 [RDFC-1.0, 2024-05-21 Recommendation](https://www.w3.org/TR/2024/REC-rdf-canon-20240521/)도 확인했다. 전자는 F3의 IRI 해석에 대한 정적 판단 근거이며, 후자는 L4의 RDF dataset 정규화와 USL JSON/원문 byte digest를 구분하는 기준이다. RDFC도 근거의 진실성이나 접근권한을 증명하지 않는다.

## 다음 구현의 완료 조건

1. **F1 우선:** 고립·단항·역할 제한 문맥에서 필수 타입·metadata가 실제 전달되고, 예산 실패가 드러나야 한다.
2. **F2:** timeout 후 실제 producer가 1개를 넘어 겹치지 않거나, 명시된 독립 실행 한도를 지켜야 한다. 종료를 강제할 수 없는 callback은 신규 실행을 차단한다.
3. **F3:** 정상 `urn:`/HTTP IRI와 내부 prefix와 같은 scheme을 가진 IRI 모두 독립 RDF 해석 후 정확히 보존한다.
4. **L1/L2:** 지원 profile의 값 보존·변환 손실과 raw/plan/context 각각의 예산을 명시한다. L3의 근거 회수율은 동일 예산으로 별도 평가한다.

HSWM 평가 관점에서 이번 피드백은 “구조 검사 PASS”에서 멈추지 않고 실제 근거 전달·불완전 관측·종료되지 않은 작업까지 검사하도록 검증 대상을 바꾼 것이다. 결함 발견과 수정 제안은 관측했지만, 수정 후 다음 실행의 개선과 W 학습·일반 효능은 아직 측정하지 않았다.
