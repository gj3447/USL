# 표준 profile registry

CP09 registry는 기존 **22 assessments·40 technologies·12 controls, 총 74개 ID**를
버전이 있는 지원 선언에 연결한다. 산출물은
[`registry.json`](../research/standard-profiles/registry.json),
[`source-lock.json`](../research/standard-profiles/source-lock.json),
[`standard-profiles.ts`](../src/addons/standard-profiles.ts)다.
설치한 SDK는 `usl/standard-profiles`로 import한다. registry JSON은 owner가 선택해 pin한
입력이며 SDK import가 원격 registry를 다운로드하거나 갱신하지 않는다.
**NOT_A_STANDARDS_SUPERSET** 판정과 원래 한계·반례·미지원 요구를 유지한다.

registry는 표준 processor, 실행 권한 또는 적합성 인증서가 아니다. 선언이 맞는 요청을
찾고, 불명확한 버전·방향·손실·예산·출처 조건을 거부하는 계약이다. 실제 domain data의
교환·질의·추론·owner 실행·공식 suite 인수는 CP10/11/18/19/20 등의 별도 작업이다.

## 기록의 의미

| disposition | 의미 |
|---|---|
| `IMPLEMENTED_BOUNDED` | pin한 USL 소스의 명시된 기능 범위. upstream 제품 전체나 표준 전체의 구현이 아님 |
| `DELEGATED_TEST_TOOLING` | 고정 repository fixture에 쓰는 RDFLib/pySHACL 등. 일반 runtime engine으로 사용할 수 없음 |
| `DELEGATED_OWNER_RUNTIME` | pin한 adapter를 통해 별도로 등록한 owner engine에 위임할 범위. 선언 일치가 owner 등록·접근·실행을 대신하지 않음 |
| `UNSUPPORTED` | 요청을 거부하고 후속 package·담당을 남김 |
| `RESEARCH_REQUIRED` | edition·규범 접근·adapter 범위의 추가 확인이 필요하며 요청을 거부함 |

기존 v1의 40개 기술 중 4개 profile은 MCP/OpenAPI inventory, RDF/JSON-LD 선언, PROV 어휘의
제한된 기능을 연결한다. 현재 선택에는 CP08의 bounded source-text anchoring(S37)을 추가했다.
annotation/S37의 v1과 초기 v2는 보존하며 deadline 보완 구현은 v3로 선택한다. 이는 해당
제품이나 표준 전체의 구현 수가 아니다. 원래 40개
기술 기록의 `upstreamExecution: NOT_TESTED`도 그대로 남긴다. `relatedControls`는
관련된 로컬 검사이며 upstream 구현을 상속하는 관계가 아니다.

CP08 source/version pin과 선택 변경은 [초기 migration](../research/standard-profiles/fragment-migration.json)과
[deadline 보완 migration](../research/standard-profiles/fragment-deadline-migration.json)에 있다.
`node --import tsx scripts/record-fragment-profile.ts --check`와 같은 명령의
`--migration research/standard-profiles/fragment-deadline-migration.json` 옵션으로 각각 대조한다.
기존 definition이나 migration 파일을 덮어쓰지 않고 새 source commit/version/기록을 추가한다.

CP10은 `assessment:rdf-model`, `assessment:rdf-syntax`, `assessment:jsonld-processing`,
`assessment:lpg`, `assessment:nary`, `technology:S09`의 v2를 추가한다.
초기 연결의 registry revision 4는 기존 78개 definition을 보존한 84개 definition과 74개 active ID를
갖는다. 실제 domain processor는 `83b89170a9988a7ab9b7a25ff5f8ca86f292dc4f`에 pin하며,
private process/Worker·공통 process helper·manifest/lock·선택 공식 corpus까지 고정한다.
기존 `assessment:jsonld-export`의 선언 wrapper는 v1로 따로 유지한다.
[CP10 migration](../research/standard-profiles/interchange-migration.json)은
`node --import tsx scripts/record-interchange-profile.ts --check`로 다시 대조한다.
새 registry reader의 pinned-context 선언 지원이 필요하며, 모르는 mode/version을
기존 선언 export로 치환하지 않는다. 실제 변환 범위와 거부 조건은
[domain 교환 계약](STANDARD_INTERCHANGE.md)에 있다.

NBSP IRI와 context의 UTF-8 byte 한도 보완은 위 6개 profile의 v3로 추가했다.
source commit은 `b87146693867c2f81f172db2969b7af421afc3b5`이고, revision 5는 이전
84개 정의를 보존한 90개 정의를 갖는다.
[보완 migration](../research/standard-profiles/interchange-unicode-migration.json)은
`node --import tsx scripts/record-interchange-profile.ts --check --migration research/standard-profiles/interchange-unicode-migration.json`
으로 대조한다. 최초 v2와 그 migration은 그대로 남으며 최신 구현으로 바꿔 쓰지 않는다.

CP11은 `assessment:rdfc`와 `technology:S39`의 v2로 연결했다. 당시 revision 6은 정의
92개·active ID 74개이며 기존 정의를 모두 보존한다. source commit
`813dc3f2b361930921e1613d1aaea2bb381fd384`는 canonicalizer·Unicode ordering adapter·
process/Worker·CP10 입력 경로와 package/lock을 함께 고정한다.
[CP11 migration](../research/standard-profiles/rdf-canonical-migration.json)은
`node --import tsx scripts/record-rdf-canonical-profile.ts --check`로 재검사한다.
corpus manifest digest가 공식 원문/예상 결과/license 152개를 간접 고정하며 recorder는
공식 86개 항목의 모든 파일 포함 여부와 각 Git blob의 mode·bytes를 실제 대조한다.

`canonicalize.nquads`, `canonicalize.dataset`, `canonicalize.jsonld`는 SDK의
`createRdfCanonicalizer().canonicalize`에 넘기는 `format`별 선언 별칭이다. 별도의
자동 호출 wrapper가 아니다. JSON-LD 경로에만 `contextLoading: PINNED`가 맞으며,
임의 네트워크 로딩이나 OWL/RDFS 의미 추론 요청은 계속 HOLD다. 원래 contractDigest와
RDFC dataset digest를 바꿔 쓰지 않는다. 상세 입력·자원·언어 태그·권한 한계는
[canonical digest 계약](RDF_CANONICAL_DIGEST.md)을 따른다. registry 자체는 검사 실행이나
전체 표준 준수 인증이 아니므로 execution/conformance의 미확립 상태를 유지한다.

CP18은 `assessment:rdfs`, `assessment:owl`, `assessment:shacl`,
`assessment:sparql-query`, `assessment:sparql-update`, `assessment:sparql-results`,
`technology:S10`의 v2를 추가했다. revision 7은 기존 92개를 보존한 **99개 정의·74개 active
ID**를 갖는다. [CP18 migration](../research/standard-profiles/graph-engine-migration.json)은
`node --import tsx scripts/record-graph-engine-profile.ts --check`로 재생한다.
source `82a17e2e5febe0c9010d20b5479f872ed7d0583e`에 TypeScript adapter, Python worker,
process/파일 읽기 helper, 패키지 설정과 Python requirements를 함께 pin했다.

새 disposition `DELEGATED_OWNER_RUNTIME`은 `REGISTERED_OWNER_ENGINE` 종류를 요구한다.
이는 repository 테스트 도구 위임과 구별되며, 일반 runtime 요청에도 일치 결과는
`DELEGATION_REQUIRED`다. 새 종류를 모르는 기존 reader는 HOLD/거부해야 한다.
USL 자체의 표준 엔진 구현으로 재표시하거나 engine/source pin을 없애면 거부한다.
실제 [owner graph-engine SDK](GRAPH_ENGINE_ADAPTER.md)가 별도 등록·현재 권한·dataset
revision·engine 설정·예산·commit CAS를 검사하며, registry는 그 실행을 하지 않는다.

`ASK`/`SELECT`/`CONSTRUCT`/`DESCRIBE`/`VALIDATE`/`RDFS`/`OWL_RL`/`UPDATE`는
각 선택 profile의 SDK operation discriminator다. `usl-graph-engine-result/v1`은
`GraphEngineResult` TypeScript 결과 형식의 선언 별칭이며 새 wire protocol이 아니다.
추론은 `RDFLIB_RDFS_CLOSURE_NO_AXIOMS`와 `OWLRL_CLOSURE_NO_AXIOMS`로 한정한다.
`assessment:sparql-results`는 typed USL 결과만 가리키며 SPARQL Results
JSON/XML/CSV/TSV 직렬화 지원이 아니다. 실제 GQL 엔진은 여전히 UNSUPPORTED다.
선택 구현의 집중 검사는 audit에 있고, 설치 gate timeout·독립 전체 표준 적합성·운영 owner
인수는 미완료로 유지한다. 새 선언의 `executionForRegistryVersion: NOT_RUN`과
`conformance: NOT_ESTABLISHED_BY_REGISTRY`는 실행 결과로 덮어쓰지 않는다.

각 profile은 원래 source record와 그 digest, edition 출처, term·입출력 syntax·operation
방향, entailment·context 정책, loss report, 자원 allowance, engine/검사 정의 pin,
version migration 및 후속 책임을 담는다. `origin.record`는 원문 기록이며 나머지 지원
선언은 SECONDARY_AI의 명시적 해석이다.

edition은 원래 조사 당시의 Recommendation/Note/Draft/Candidate/ISO/Local/Unknown을
구분한다. 같은 이름의 최신 명세를 다시 읽었다는 뜻은 아니다. `freshness`는
`RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION`이며, body를 보관하지 않은 명세는
normative body digest가 없다. ISO 공개 catalog/abstract를 규범 전문 접근으로 승격하지 않는다.
현재 registry만으로 규범 전문이나 전체 조항의 적합성을 확인할 수 없다.

## 정확한 profile 선택

```ts
const registry = parseStandardProfileRegistry(registryJson)
const selected = registry.active.find(s => s.coverageId === "control:C01")!
const profile = registry.profiles.find(p => p.id === selected.profileId && p.version === selected.version)!
const route = profile.support.routes[0]!

const result = evaluateStandardProfile(registry, {
  schema: "usl-standard-profile-request/v1",
  registryDigest: independentlyPinnedRegistryDigest,
  ...selected, ...route,
  declaredResources: { inputBytes: 100, outputBytes: 100, items: 1, durationMs: 100 },
})
```

버전과 registry/profile digest를 정확히 대조한다. 알 수 없거나 inactive인 버전에서
최신 profile로 fallback하지 않는다. operation뿐 아니라 입력·출력 syntax의 조합과
방향도 일치해야 한다. 예를 들어 USL→JSON-LD 선언 export가 JSON-LD→USL 일반 import를
허용하지 않는다. syntax ID는 해당 adapter의 제한된 입출력 형태이며 전체 표준 지원명이 아니다.
로컬 control의 입력/결과 이름은 pin한 함수의 argument/result 형태를 가리키는 profile
별칭이다. 새 직렬화 protocol이나 자동 호출 wrapper를 구현했다는 뜻은 아니다. 예를 들어
process-local validator/connection은 wire data가 아니다. 실제 호출에는 해당 SDK의 인자와
Either/결과 처리 계약을 지켜야 한다.

term의 보존·어휘 사용과 semantic processor를 구별한다. 일반 RDFS/OWL entailment,
remote context loading, 규범 전문이 필요한 요청은 현재 해당 근거가 없으면 HOLD다.
fixture 위임은 `executionContext: REPOSITORY_FIXTURE`로만 선언할 수 있으며 결과도
`DELEGATION_REQUIRED`다. 자동으로 외부 engine을 실행하지 않는다.

`contextLoading: PINNED`는 `PINNED_CONTEXT_PROCESSOR`와 `PINNED_CONTEXT_ONLY`를
선언하고 그 연산을 `support.context.operations`에 적은 profile에서만 일치한다.
CP10의 expand/compact/flatten/to-rdf가 해당하며, from-rdf나 일반 RDF 읽기에
등록 문서 로딩을 덧붙이면 HOLD다. `REMOTE`는 계속 거부한다. 이는 등록된 문서 bytes를
쓸 수 있다는 선언 구분으로, 네트워크 fetch 허가가 아니다. 실제 호출에서는 processor가
독립 expected policy digest·문서 digest·등록 URL 및 요청 한도를 다시 검사한다.

JSON-LD 선언이나 lossy projection에는 `requireLossless: false`와 정확한
`acknowledgedLossDigest`가 필요하다. 이는 호출자의 선언 확인이며 owner의 실행 동의나
손실 수용 권한을 증명하지 않는다. source/owner 정책의 독립 확인은 실행 consumer의 책임이다.

`DECLARATION_MATCH`도 실행 성공이 아니다. 결과는 `actualExecution: NOT_PERFORMED`,
`actualResources: NOT_MEASURED`, `authority: NOT_GRANTED`, `semanticTruth: NOT_EVALUATED`다.
숫자 allowance는 요청에 선언한 크기·시간을 비교할 뿐이다. 실제 입력/출력 크기, timeout,
엔진 정체성·권한·현재 코드 pin은 실행 adapter가 별도로 확인해야 한다.

## 버전 변경

`createStandardProfile`은 새로운 profile body를 검사하고 USL JSON contract digest를
붙인다. 이 digest는 RDFC canonical dataset digest나 의미적 동치의 증명이 아니다.

`validateStandardRegistryTransition(before, after, plans)`는 다음을 검사한다.

- registry ID 유지와 revision 1 증가
- 기존 input snapshot과 profile 버전의 보존
- 같은 profile ID의 coverage 정체성 및 빠짐없는 버전 이력
- active 선택을 바꾸는 정확한 from/to pin과 대상 loss report digest

각 plan은 `usl-standard-profile-migration/v1`이고 `sourcePreservation: REQUIRED`다.
검사가 성공해도 실제 data migration·registry 저장·owner activation을 실행하지 않는다.
이전 버전으로의 명시적 선택 변경도 기존 이력을 보존하고 정확한 plan을 요구한다.

## baseline과 검증

초기 74개 profile의 원본은 기존 standards coverage와 engineering catalog다.
source lock은 두 파일의 bytes를 고정하며, engine 정의는
`62fb18613ef32136117314aabb36604705413859`의 Git blob에 pin한다. `codePins`는 선택한
정의·검사 소스의 pin이다. 현재 설치된 바이너리나 전체 실행 환경을 자동 검증하지 않는다.

```sh
python3 -B scripts/build-standard-profiles.py
python3 -B scripts/build-standard-profiles.py --check
node --import tsx --test test/standard-profiles.test.ts
```

builder는 초기 기록을 만들고, 이후에는 그 기록이 그대로 보존됐는지 확인한다. 기존 v1을
다른 내용으로 덮어쓰지 않는다. 후속 registry는 이전 profile을 유지하고 새 버전·명시적
migration plan을 추가해야 한다. builder의 baseline 보존 검사는 runtime/conformance 검사가 아니다.

초기 Node 22.23.4/24.20.0 계약 검사 **12개씩 통과** 기록을 보존한다. 원래 74개 ID/record,
손실·방향·scope·예산·규범 접근, source/버전/역할 변조 및 migration 반례를 확인했다.
새 모듈의 엄격한 타입 검사도 통과했다. 기록과 실행 범위는 [audit](../audit/README.md)에
보존하며, 이 결과를 74개 표준/제품의 runtime 구현 완료로 합치지 않는다.

CP18 연결 후 기존 migration을 포함한 통합 registry 검사 **31개가 Node 22/24 각각 PASS**했다.
변경 파일 strict 타입 검사와 역사적 Git blob 대조도 PASS했다. 이 검사는 선언·이력·거부
조건의 증거이며 실제 설치 gate나 전체 표준 적합성 결과가 아니다.

CP19의 첫 선언으로 `assessment:skos` v2를 추가했다(revision 8, 기존 99개를 보존한 100개 정의·
74개 active). [SKOS 무결성 검사](STANDARD_PROFILE_ADAPTERS.md) 두 함수와 그 source·fixture를
pin한 `IMPLEMENTED_BOUNDED`/`USL_NATIVE` 선언이다. 기록기는 `scripts/record-skos-profile.ts`,
이전 기록은 `research/standard-profiles/skos-migration.json`이다. `technology:S12`(SKOS·SSSOM
매핑 교환)는 다른 요구이므로 RESEARCH_REQUIRED v1로 유지한다. Node 24에서 registry 관련
34개 PASS. 선언은 fixture 실행이나 SKOS 적합성 인증이 아니다.

Revision 9는 CP19의 나머지 항목을 기록했다(기존 100개를 보존한 104개 정의·74개 active).
`assessment:catalog` v2는 DQV 측정값과 DCAT/VoID 기술의 **USL 로컬 내보내기 계약**을 pin한
`IMPLEMENTED_BOUNDED` 선언이다. `assessment:tabular`, `technology:S13`(RML), `assessment:ldp`의
v2는 처리기·서버를 구현하지 않는다는 2026-11-11 결정과 이유를 적고 UNSUPPORTED/RESEARCH_REQUIRED를
유지한다. 실제 등록·고정된 엔진이 없으므로 위임으로 선언하지 않았다. 기록기는
`scripts/record-cp19-vocabulary-profile.ts`, 이전 기록은 `cp19-vocabulary-migration.json`이다.

## 74개 항목의 실행 기반 판정 (CP20)

`node --import tsx scripts/validate-standard-profiles.ts`는 registry의 active 74개 항목이 가리키는
suite 파일을 실제로 실행하고, 현재 engineering receipt의 control 반례 결과를 읽어 항목별 판정을
[기록](../research/completion-execution/standard-profiles.json)한다. `--check`는 시험을 다시
돌리지 않고 기록된 근거에서 판정을 재계산해 대조하며, registry나 fixture가 바뀌면 실패한다.
[2026-10-03 조사 문서](STANDARDS_COVERAGE.md)는 생성된 과거 감사이므로 수정하지 않았다.

2026-11-28 재실행 기준 `d3bf701`, registry revision 11, Node v24.20.0 / Linux.

| 판정 | 수 | 뜻 |
|---|---:|---|
| BOUNDED_LOCAL_EVIDENCE_PASS | 30 | 범위 한정 구현이며 연결된 저장소 시험·control 반례가 모두 통과 |
| DELEGATED_FIXTURE_EVIDENCE_PASS | 7 | 등록 엔진 위임이며 저장소 fixture 대조가 통과 |
| HOLD | 0 | 구현으로 선언됐지만 실행 가능한 근거가 없음. 첫 단위의 3건(JSON-LD export·PROV·실무)은 [선언 검사](../test/standard-declaration-checks.test.ts)를 연결해 해소 |
| NOT_SUPPORTED | 3 | 미지원(GQL, tabular, LDP) |
| NOT_ESTABLISHED | 34 | 조사 필요 상태. 기술 33개는 연결된 USL control 반례가 모두 PASS지만 그 기술 형식을 처리하는 USL 함수가 없어 구현으로 세지 않음. 나머지 1개는 RDF/SHACL/SPARQL 1.2 초안 |

실행한 suite 파일 9개는 모두 PASS(합계 229개 시험), control 반례 25개 PASS다.
별도 W3C SHACL 공식 사례에서 대상 선택, 역경로·복합 경로, qualified cardinality의
6개 결과 보고서를 USL RDFLib 어댑터의 실제 출력과 대조했다. [검증 범위와 원천](../audit/README.md).
모든 항목의 `independentConformance`는 NOT_ESTABLISHED다. PASS는 저장소 자체 시험의 통과이며
공식 적합성·표준 상위호환이 아니다. 판정 규칙은 실패·skip·취소·빈 실행·누락 근거를 PASS로
올리지 않으며 [반례 시험](../test/validate-standard-profiles.test.ts)으로 확인한다.

### SPARQL 1.1 EXISTS 질의 대조 (2026-12-06)

`assessment:sparql-query`의 RDFLib 어댑터로 [W3C EXISTS 매니페스트](https://github.com/w3c/rdf-tests/blob/202a74eb81f47bcad13bbafdd37eba69c361c1c2/sparql/sparql11/exists/manifest.ttl)의 6건을 실행했다.
Linux / Node 24.20.0 / RDFLib 7.6.0에서 6건 모두 W3C가 배포한 XML 기대 결과와 일치했다.
상수 조건, 이름 있는 그래프 안의 조건, 중첩 `EXISTS`와 `NOT EXISTS`, 바깥 변수에 바인딩된 그래프를 검사했다.
매니페스트 순서대로 결과 행은 3·2·1·1·0·1개였다. 빈 결과도 변수 목록을 대조했고,
행 순서를 지정하지 않은 여섯 질의에서 동일한 행의 출현 횟수까지 비교했다.

저장소 루트에서 아래 명령으로 재현한다. `--fetch`는 고정한 W3C 판본의 16개 파일(6,436바이트)을
메모리로 읽는다. 오프라인에서는 같은 판본의 `sparql/sparql11/exists` 디렉터리 경로를 인자로 준다.
두 경로 모두 파싱 전에 파일명과 내용의 SHA-256을 대조한다. Python 환경은 기존 graph-engine 시험과 같다.

```sh
node --import tsx scripts/check-w3c-sparql-exists.ts --fetch
```

이 결과는 CP20의 위임 질의 엔진에 대해 공식 기대값과 대조한 추가 근거다.
74개 판정표의 34개 미확립 항목과 SPARQL 1.1 전체 적합성은 열려 있다.

실행기 반례 검사에서 리더가 빈 목록을 반환하면 `e543e07`이 0건 실행 후 종료 코드 0을 내는 현상을 재현했다.
수정 후 같은 입력은 종료 코드 1이다. 실행기는 여섯 매니페스트 ID가 각각 한 번씩 있는지 확인한다.
행 중복 수, 변수 바인딩, RDF 항 종류를 바꾼 오답과 빈 결과의 누락된 변수 목록도 거부한다.
이 [회귀 시험](../test/w3c-sparql-exists.test.ts)은 `npm test`에서 실행하며,
Linux Node 24의 `Verify`는 고정한 W3C 원본으로 실제 어댑터도 검사한다.
