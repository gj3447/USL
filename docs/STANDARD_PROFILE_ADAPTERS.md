# Selected vocabulary adapters

CP19 starts with `validateSkosTaggedLabels`, exported from
`usl/standard-profile-adapters`. It checks explicit, language-tagged SKOS label
triples in one selected graph of the existing CP10 RDF dataset model.

The implemented conditions are S13 (one subject/literal pair cannot use conflicting
preferred, alternative or hidden label properties) and S14 (different preferred
labels with the same language tag conflict). Language variants remain distinct.
The source is the [SKOS Reference, sections 5.4–5.6](https://www.w3.org/TR/2009/REC-skos-reference-20090818/#labels).
The conditions apply to resources without requiring a `skos:Concept` assertion.

```ts
import { validateSkosTaggedLabels } from "usl/standard-profile-adapters"
const result = validateSkosTaggedLabels(dataset, {
  graph: { termType: "DefaultGraph", value: "" },
})
```

`CHECKED` reports `conforms`, checked label count, selected graph, structural dataset
digest and violations referring to input quad indices. The condition list is
exactly S13/S14; `conforms` is scoped to those checks, not all SKOS or OWL semantics.
A missing preferred label, hierarchy cycle or exact/close-match link is not silently
rewritten into an error or identity merge. No inference or owner access occurs.
Input data and blank-node scopes are preserved. The digest uses the existing USL
contract digest, not RDF canonicalization.

This first profile requires language-tagged literals on the three label properties.
Untagged labels and other label representations return `LABEL_OUTSIDE_TAGGED_PROFILE`;
that means unsupported input for this profile, not a claim of SKOS inconsistency.
Malformed datasets, unavailable graph selection and exceeded limits are rejected.
The default bounds are 1 MiB input, 10,000 quads and 100 violation witnesses. There
is no in-process wall-time/CPU isolation claim. The evaluator additionally bounds
its child process to ten seconds. Named graphs are checked only when selected;
they are not implicitly merged. Witnesses establish conflicts without enumerating
every possible pair.

## SKOS relation and class disjointness

`validateSkosRelations(dataset, { graph })` checks the remaining SKOS integrity
conditions on one selected graph: S9 (ConceptScheme vs Concept), S27 (`skos:related`
vs `skos:broaderTransitive`), S37 (Collection vs Concept/ConceptScheme) and S46
(`skos:exactMatch` vs `broadMatch`/`relatedMatch`). Statement text was read from the
[SKOS Reference](https://www.w3.org/TR/2009/REC-skos-reference-20090818/) on 2026-11-11.

Unlike the label profile it applies entailment, limited to the SKOS data-model
statements named in the result: domain/range and scheme links (S4–S8, S19–S22, S31,
S33, S39–S42), `OrderedCollection` as a Collection (S29), `narrower`/`narrowMatch`
inverses (S25, S26, S43), symmetric `related`/`relatedMatch` (S23, S44), transitive
hierarchy (S24) and symmetric transitive `exactMatch` (S44, S45). It does not apply
`owl:sameAs`, user-defined sub-properties, other graphs, or the errata document, which
was not reviewed. Hierarchy cycles are not an error in SKOS and are not reported.

Witnesses are two quad indices per violation, not every derivation. A literal object
on a relation returns `RELATION_OBJECT_NOT_RESOURCE`. Path search is bounded by
`maxWork` (default 2,000,000 steps) and returns `WORK_LIMIT` instead of a partial
verdict. `conforms` covers only these four conditions.

## Quality measurement export contract

`validateQualityMeasurements(dataset, { graph })` guards the catalog counterexample:
a weight or penalty must not be exported as a quality score without a metric, unit and
measurement evidence. The [Data Quality Vocabulary](https://www.w3.org/TR/vocab-dqv/)
is a W3C Working Group Note (2016-12-15) and defines **no cardinality constraints**, so
this is a USL-local contract, reported as `USL_LOCAL_EXPORT_CONTRACT_NOT_DQV_CONFORMANCE`.

A resource is a measurement when it is typed `dqv:QualityMeasurement`, is the subject
of `dqv:value`/`dqv:computedOn`, or is the object of `dqv:hasQualityMeasurement`
(the stated domains and inverse). `dqv:isMeasurementOf` alone does not qualify, since
its domain is `qb:Observation`. Each measurement needs exactly one metric, exactly one
target, exactly one literal `dqv:value`, a resource-valued `sdmx-attribute:unitMeasure`
(the unit property DQV recommends) and a `prov:wasGeneratedBy` or `prov:wasDerivedFrom`
link. If the metric declares `dqv:expectedDataType` in the same graph, the value
datatype must be one of the declared types. The unit, metric and provenance resources
are not dereferenced or judged; presence is not evidence that a measurement is true.
DCAT and VoID descriptions are not covered, and the registry entry for the catalog
item remains unsupported.

## Dataset description export contract

`validateDatasetDescriptions(dataset, { graph })` covers the DCAT/VoID part of the
catalog item. [DCAT 3](https://www.w3.org/TR/vocab-dcat-3/) (W3C Recommendation
2024-08-22) says "Except where specifically indicated, DCAT does not provide
cardinality constraints", and [VoID](https://www.w3.org/TR/void/) is an Interest Group
Note (2011-03-03). The presence rules are therefore USL-local and the result says
`USL_LOCAL_EXPORT_CONTRACT_NOT_DCAT_OR_VOID_CONFORMANCE`.

A distribution is a resource typed `dcat:Distribution`, the object of
`dcat:distribution`, or the subject of `dcat:accessURL`/`downloadURL`/`byteSize`
(declared domains and range). Each needs at least one IRI-valued access or download
location and at least one `dcat:distribution` link from a describing resource.
`void:dataDump` must be an IRI. The seven VoID count properties must be non-negative
`xsd:integer` literals (their declared range; non-negativity is local), and
`dcat:byteSize` a non-negative `xsd:decimal`/`integer`/`nonNegativeInteger` literal.
Locations are never fetched; a present IRI is not evidence that data exists there.
Domain/range values for four DCAT properties came from a summarized read of the
ontology file, not verbatim text. Catalog membership, DCAT versioning, data services
and VoID linksets are not checked.

## Delegated and unsupported CP19 items

USL does not implement CSVW, R2RML or RML processors, and it is not an LDP server.
Tabular mapping belongs to an owner-selected processor whose output enters USL as a
CP10 RDF dataset; until such an engine is actually registered and pinned, the registry
keeps these items unsupported with the reason recorded, instead of declaring a
delegation that no engine backs. LDP HTTP semantics stay with the owning service.

## Local loop execution

The existing loop-engineering CLI is an optional development tool, not a runtime
dependency or a new MCP server. The evaluator uses a local custom provider to call
the actual SDK; it makes no model/API call and does not edit source files.
The [seven cases](../test/fixtures/standard-profile-adapters/eval.json) include
positive language variants, S13/S14 violations, graph separation, blank-node identity,
an unsupported label and an input limit. A separate
[false oracle](../test/fixtures/standard-profile-adapters/negative-control.json)
intentionally expects the wrong answer and must fail.
The ordinary Node test entry reuses these same seven cases for CI; it does not
require installing the loop CLI or introduce a second set of expected results.

```sh
loop-tools doctor
loop-eval eval -c test/fixtures/standard-profile-adapters/eval.json \
  --no-cache --no-write --no-share --no-progress-bar --no-table --max-concurrency 1
# Expected exit 100: the S14 violation must not be accepted as conforming.
loop-eval eval -c test/fixtures/standard-profile-adapters/negative-control.json \
  --no-cache --no-write --no-share --no-progress-bar --no-table --max-concurrency 1
```

Use the existing managed runner for resource admission. This unit selects only
these checks and a strict type check of the changed source. A failed infrastructure
admission is NOT_RUN, not an SDK failure or a successful evaluator run. Current
execution results belong in the [audit](../audit/README.md). Full profile registry,
packaged installation, other CP19 vocabularies/tabular/HTTP requirements and CP20
independent conformance remain separate work; they are not refreshed for this unit.

2026-11-11: 실제 `loop-eval`에서 위 7사례와 변경 파일 strict 타입 검사가 PASS했다.
고의 오답은 예상 exit 100으로 거부됐다. 모델 추론이나 전체 SKOS 적합성 검사가 아니다.
