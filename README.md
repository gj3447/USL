# USL — Universal Semantic Link

**USL은 서로 다른 시스템의 자원을 의미와 역할로 연결하는 문법·바인딩 도구다.** 문법을 해석하는 TypeScript + Effect 라이브러리와 CLI로 KG·Git·URL·파일·Lean 4를 연결하며, 원본 데이터·고유 ID·권한은 각 시스템에 둔다. 별도 USL DB나 새 KG를 만들지 않는다.

기본 책임은 **연결의 표현·보존·구조 검증**이다. 가중치 해석·조정, 계층 알고리즘, M 맵 색인, HSWM 전용 규칙은 선택형 애드온이나 이를 사용하는 프로그램이 담당한다. USL은 그 규칙과 대상을 연결할 수 있는 기초를 제공한다.

**USL 위에는 CLI 기반의 USL 프로그램이 올라간다.** USL 문법은 프로그램·자원·입출력·규칙의 참조를 의미와 역할로 연결할 수 있게 하고, 실제 계산과 기능은 그 CLI 프로그램이 구현한다. 선택 규칙도 이 프로그램이 사용하도록 USL로 연결한다.

문법과 전달 표현은 **같은 연결 의미를 더 적은 데이터로 표현**하도록 설계한다. 원래 ID·역할·참조를 복원할 수 있게 유지하며 바이트, tokenizer별 토큰, 메모리와 실제 호출 비용을 구분해 비교한다. [압축 조사와 측정](docs/COMPACT_SYNTAX_RESEARCH.md).

Copyright © 2026 **Ra Gyeongjun (라경준)**. **MetaHumotonic License 1.2**로 제공한다. 기존 허락은 [적용 경계](LICENSE-NOTICE.md)에 따라 유지한다. [라이선스 안내](LICENSING.md) · [라이선스 전문](LICENSE) · [기여 안내와 CLA](CONTRIBUTING.md).

2026-09-14 사용자 결정: **DB가 아닌 문법/연결 계층**, **Lean 선언·증명 연동과 USL 성질의 형식 검증 둘 다**, **가능한 다양한 자원으로 확장**. 사용자 원문과 구현 선택은 [결정 기록](docs/DECISIONS.md)에서 구분한다. 초기 KG 정의는 `sym:Concept:usl`이며 이 저장소의 최신 사용자 지시를 반영한 현재 기준은 이 README와 아래 문서다. 이 변경이 원격 KG의 옛 설명을 자동 갱신하지는 않는다.

- [현재 구조와 표준의 적용 범위](docs/ARCHITECTURE.md)
- [단순 바인딩 문법과 선택형 애드온의 경계](docs/SYNTAX_CLI_GRAPH_ARCHITECTURE.md) · [최소 작업 계획](docs/HSWM_LIKE_EXECUTION_PLAN.md) · [요구사항·구현 근거·작업 그래프](research/architecture/syntax-cli.graph.json)
- [바인딩 조회·경로 이동·중복 실행 차단·복구 조회](docs/BINDING_OPERATIONS.md)
- [선택 Git 작업 상태의 SDK·설치 CLI](docs/PORTABLE_TRANSFER_GIT_STATE.md) · [owner snapshot·중단 복구](docs/PORTABLE_SNAPSHOT_OWNER.md)
- [메모리 이동 이벤트·내용 검증·조건부 바인딩 갱신](docs/MEMORY_RELOCATION.md)
- [선택형 규칙 강제 수준·가중치·평가 계약과 표준 그래프](docs/RULE_POLICY.md)
- [규칙 웨이트·맥락·작업 결과·HSWM W 연결 근거와 변경 제안](docs/RULE_WEIGHT_EVIDENCE.md) · [기존 학습기 결과의 오프라인 검토 CLI](docs/RULE_WEIGHT_REVIEW.md)
- [실제 연결: gj3447/HSWM 연구 자료·로컬 경로·GitHub](docs/HSWM_CONNECTION.md)
- [HSWM_LIKENESS 2026-10-06 세션 그래프의 고정 USL 연결](connections/hswm-likeness/README.md)
- [HSWM·OMC·metahumocoin 참여 동기와 정산 설계의 고정 연결](connections/metahumocoin/README.md)
- [입체운행구름 · USL · 현재 인터넷 접합: 연결 그래프와 구현 순서](docs/OMC_INTERNET.md)
- [CHU · HSWM · USL 생태계 연결: 하이퍼그래프 OS·LLM AI·n항 연결 문법](docs/CHU_CONNECTION.md)
- [HSWM 필수 작업환경 연결·접근 확인·전체 저장소 agent 규칙](docs/WORKSPACE_LINKING.md)
- [01239ca 시점의 검토·후속 작업 제안](docs/CURRENT_STATE_AND_NEXT_STEPS.md) · [후속 구현 그래프](research/engineering/binding-progress.graph.json)
- [범용 자원 연결 문법·SDK·CLI·MCP](docs/RESOURCE_GRAPH.md)
- [Lean 4 연결과 형식 검증](docs/LEAN4_INTEGRATION.md)
- [AI native 어댑터·유사 기술 40항목 조사](docs/RESEARCH_AI_NATIVE_ADAPTERS_2026-09-22.md) · [개발 로드맵 제안](docs/AI_NATIVE_ADAPTER_ROADMAP.md)
- [40항목 공학 보완 그래프·적대적 검증](docs/ENGINEERING_ADVERSARIAL_MATRIX.md) · [구현된 계약과 사용법](docs/ENGINEERING_CONTRACTS.md)
- [2026-10-24 현재 구현 적대적 검증·재현 반례·관련 연구](docs/ADVERSARIAL_REVIEW_2026-10-24.md)
- [감사 결함 수정·HSWM 에이전트 담당 범위·문맥 색인·메시지 연구와 로컬 계약](docs/AGENT_CONTEXT_RESEARCH_2026-10-24.md) — `usl/agent-context`, 연구 근거 그래프와 재현 CLI
- [AI용 기능 발견·사전검사: SDK·CLI·MCP](docs/CAPABILITY_CATALOG.md)
- [루프 CLI 상황별 선택·사용법·근거 그래프](docs/LOOP_TOOL_GUIDE.md) — `loop-guide list/show/select/graph`
- [Native profile·P09 dispatcher·P10 harness](docs/NATIVE_PROFILE.md) · [P10 HTTP model boundary](docs/NATIVE_AGENT.md)
- [경로 이동·여러 표현·그래프에서 CLI 실행](docs/CLI_GRAPH_ARCHITECTURE.md) · [portable resource bindings](docs/RESOURCE_BINDINGS.md)
- [사용자 매뉴얼](docs/USER_MANUAL.md) · [빠른 시작](docs/GETTING_STARTED.md) · [CLI](docs/CLI.md) · [MCP](docs/MCP.md)
- [기존 `.usl` 문법](docs/LANGUAGE.md) · [TypeScript 코드 내장](docs/CODE_INTEGRATION.md)
- [과거 설계·검증 기록](archive/README.md)
- [최신 추적 파일·개별 그래프·개발 변천사·남은 작업](docs/DEVELOPMENT_LINEAGE.md) — `python3 -B scripts/build-development-lineage.py`로 통합 그래프·바인딩·전체 색인을 재생성하고, `--check-current`로 누락·변경 검사

## 연결을 표현하는 방법

한 연결은 **의미 + 이름 있는 참여 역할 + 실제 자원 참조**다. 예를 들어 같은 기능의 요구사항, 코드, Lean 정리, 테스트 실행을 하나의 다자 연결에 넣을 수 있다. 관계를 반대로 탐색해도 원래 역할과 의미는 유지한다.

입력은 선택한다. 기존 KG 응답에는 `adaptPropertyGraph`, 다양한 시스템의 응답에는 `adaptResourceGraph`, Lean 선언에는 `adaptLean4Export`를 쓴다. 직접 작성할 때는 `.usl`의 `resource / meaning / link`나 TypeScript 값을 사용한다. 입력은 메모리의 `SemanticPlan`으로 해석되고, 호출 후 따로 저장할 필요가 없다.

```mermaid
flowchart LR
  Owners[기존 KG · Git · URL · 파일 · Lean · 서비스 응답] --> Adapters[소유자가 제공하는 읽기와 어댑터]
  Text[.usl 문법 · TypeScript 값] --> Plan[메모리 의미 연결 구조]
  Adapters --> Plan
  Plan --> Context[역할 기반 탐색 · AI 문맥]
  Plan --> Observe[허용 범위의 자원 관측 · 변경 비교]
  Plan --> Exchange[JSON-LD 교환 · GEIP/HSWM 전달]
  Lean[Lean 형식 모델] --> Tests[정리 증명 · TS와 동작 대조]
```

`resource-graph/v1`의 `types`는 열린 IRI 목록이다. 코드 심볼, 증명, 데이터셋, 모델, 도구, 실행·프로세스, 문서의 일부, 사람·에이전트, 측정값 등을 표현할 수 있다. 읽기 수단은 현재 `kg / git_repo / url / filesystem`이며 새로운 서비스의 조회는 호스트의 `read` 콜백으로 연결한다. 도메인 타입을 추가했다고 해당 서비스의 실행 API가 자동 구현되는 것은 아니다.

## 실행

Node.js 22 이상과 `npm ci`가 필요하다. 기본 USL 사용에는 Lean이나 Python이 필요하지 않다.

```sh
npm ci
npm run example:adapter
npm run usl -- adapt --format resource-graph --graph examples/fixtures/resource-graph.json --namespace demo --operation context --focus example:spec --target example:sensor --compact
npm run mcp -- --config examples/usl.config.json
```

설정 예제의 `game`은 기존 property graph, `resources`는 14종 자원 연결 문법이다. 이 예제의 외부 주소는 가상 fixture이고 기본 읽기 허용 목록은 비어 있다.

Lean 4 연동은 저장소의 `lean/lean-toolchain`을 사용한다.

```sh
(cd lean && lake build)
npm run example:lean
npm run test:lean
```

Lean의 `#usl_export [...]`는 선언 이름·종류·명제·의존 공리를 내보낸다. SDK가 성공한 Lean 실행의 출력만 읽고 원본 `.lean` 파일 digest를 연결한다. KG나 코드가 그 정리의 의도와 정확히 대응하는지는 별도의 주장이다.

## 표준과 검증

선택적 도메인 profile로 역할 타입·필수 정보·단위·revision을 검사한다. SDK의 capability 계약은 기능 발견, JSON Schema 입력/출력 검사, owner scope/effect, source/descriptor pin과 변환 손실을 다룬다. MCP tool 목록과 OpenAPI 3.1 문서의 제한된 순수 importer를 제공하며, 실제 실행은 호스트가 등록한 Effect callback 또는 아래 CLI host 경로를 사용한다. [지원 범위와 남은 한계](docs/ENGINEERING_CONTRACTS.md).

```sh
npm run example:capability
npm run engineering:check
```

호스트가 등록한 CLI 프로그램은 `cli-list → cli-plan → cli-run`으로 호출한다. 자원 ID와 로컬/Git/URL 표현을 분리하므로 작업 폴더 이동은 workspace binding 변경으로 처리한다. `bind-graph`는 기존 resource graph의 ID·의미를 유지하면서 선택한 locator를 갱신한다. CLI 실행은 GraphSpec의 의존성 없는 진입 노드 하나에 한정하며, 소스·실행 파일·계획 pin과 입출력 계약을 검사한다. [설정·보장 범위](docs/CLI_GRAPH_ARCHITECTURE.md).

```sh
npm run example:cli
npm run usl -- cli-run --help
```

`inspect-binding`은 파일 pin과 로컬 Git/worktree/dirty 상태를 확인한다. 선택적 operation 저장소는 경로 이동 뒤에도 같은 작업 키의 재실행을 차단한다. `cli-inspect`는 과거 영수증을 조회하며, 불명확한 외부 효과는 등록된 소유자 조회 함수로 대조한다. [설정과 사용법](docs/BINDING_OPERATIONS.md).

JSON-LD 1.1/RDF 교환, PROV-O 출처 관계와 SHACL 구조 검사를 지원한다. `urn:usl:vocab:` 어휘와 GEIP는 프로젝트 고유 규약이다. [표준별 적용표](docs/ARCHITECTURE.md#표준-적용)를 참고한다.

Git·URL·환경 이동·필수 읽기·HSWM W·입운구 연결의 후속 개발은 [native 개발 그래프](docs/NATIVE_DEVELOPMENT_PLAN.md)에 모았다. 사용자 원문과 요구사항 10개, 개발 작업 12개, 수용 명세 24개를 근거·의존성·소유자 경계로 연결하며, 현재 구현과 앞으로 검증할 작업을 구분한다.

후속 구현의 [native profile SDK](docs/NATIVE_PROFILE.md)는 프로필 계약·owner 저장소·Git/파일/HTTP 관측·환경 전환·필수 원문 전달·owner CLI 단일 실행 dispatcher와 [에이전트/HTTP 모델 연결](docs/NATIVE_AGENT.md)을 제공한다. P04의 raw regular Git 복원→owner profile CAS도 로컬 범위에서 제공한다. [구현 진행 그래프](docs/NATIVE_IMPLEMENTATION.md)는 코드와 테스트의 실제 byte pin을 기존 작업 ID에 연결한다. DGX 합성 도구 호출과 선택된 생태계·입운구·저장공간 이동 경로의 후속 검증은 [종단 근거](docs/ECOSYSTEM_INTEGRATION.md)에 있다. Native P07/P11/P12 등 남은 계획과 각 실행의 제한 범위는 [통합 이력](docs/DEVELOPMENT_LINEAGE.md)에서 구분한다.

전체 테스트는 Linux의 [owner graph-engine backend](docs/GRAPH_ENGINE_ADAPTER.md) 검사도
포함한다. 선택한 Python 가상환경에 아래 의존성을 설치하고 그 실행 파일을 명시한다.
CI도 같은 환경을 사용한다. 명시하지 않은 로컬 검사는 `uv`의 offline 환경을 요구한다.

```sh
python3 -m pip install -r scripts/requirements-standards.txt
export USL_GRAPH_ENGINE_PYTHON="$(python3 -c 'import sys; print(sys.executable)')"
npm run typecheck
npm test
npm run build
npm run test:lean
```

독립 RDF/SHACL 검사에는 Python 환경에서 `pip install -r scripts/requirements-standards.txt` 후 `npm run test:standards`를 실행한다.

[CI](.github/workflows/verify.yml)는 push·pull request마다 타입·테스트·빌드·문서·고정 Lean toolchain·RDF/SHACL·공학 산출물 일치 검사를 실행한다. 파일·Git blob·HTTP 응답·직접 디렉터리 목록 관측은 `maxResponseBytes`의 기본 8 MiB 한도를 적용한다.

Lean의 형식 모델은 **54개 정리**로 유한 홉 탐색·경로 합성·연결과 역할 보존·구조 검사·읽기 예산에 더해 시도 상태 전이와 바인딩 선택·ID 보존을 증명한다. 모든 정리의 전이적 공리 의존성을 검사하고 TypeScript와 **444건** 대조한다. 전체 TypeScript 프로그램이나 OS·외부 효과를 증명한 것은 아니다. [검증 범위](docs/LEAN4_INTEGRATION.md#형식-검증-범위).

## 호환성과 과거 기록

기존 `.usl`, TypeScript API, property-graph/v2, CLI·MCP는 유지한다. 2026-09-14부터 자원 설명을 위한 단항 역할도 지원한다. 기존 plan의 형태와 기존 다자 선언의 digest는 바꾸지 않는다.

`pierce / audit / rebind`와 JSON 링크 레코드는 [레거시 파일 워크플로](docs/LEGACY.md)다. `program-store`는 프로세스의 파일 캐시다. 둘 다 DB가 아니다. 이전 설계 문서 23개는 [원문 아카이브](archive/2026-09-14-before-consolidation/manifest.json)에 해시와 함께 보존했다. `audit/`와 `observations/`의 날짜별 영수증은 당시 실행의 기록이며 현재 소스의 재검증 결과로 읽지 않는다.

## License

**MetaHumotonic License 1.2** — [LICENSE](LICENSE); [scope, prior grants and third-party notices](LICENSE-NOTICE.md).

지정한 하드웨어의 접근권한과 전체 관리 권한을 합의한 명세서에 따라 공유하고, **CHU의 일부가 된다**는 참여 원칙을 적용합니다. 실제 접근에는 별도 승인이 필요합니다.

Source-available; not OSI-approved. Existing grants and separately licensed material remain valid.
