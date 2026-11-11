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
