# Domain RDF, JSON-LD and property graph interchange

CP10 implements `usl/standard-interchange`. It converts actual domain data,
separately from the USL resource/declaration exports. The selected profile is
`urn:usl:standard-interchange:rdf11-jsonld11-lpg:v1`; it pins N3.js **2.13.12**
and jsonld.js **9.0.0**. An interchange result grants no access or identity claim.

```ts
import { createStandardInterchange } from "usl/standard-interchange"

const engine = createStandardInterchange({ timeoutMs: 5000, maxRequests: 8 })
const result = await engine.run({
  operation: "read-rdf",
  syntax: "N-Quads",
  text: '<urn:subject> <urn:price> "01"^^<http://www.w3.org/2001/XMLSchema#integer> <urn:graph> .',
  blankNodeScope: "urn:my-import:revision-1",
})
if (result.status === "OK" && result.value.kind === "dataset") {
  const output = await engine.run({
    operation: "write-rdf", syntax: "TriG",
    text: JSON.stringify(result.value.dataset),
  })
}
```

`run(request, abortSignal?)` returns `OK` with a value and execution receipt, or
`REJECTED` with the first actionable `code`, `at`, and `detail`. Rejection has no
partial data result. There is no automatic retry. Unknown request/model fields
are errors. The SDK is asynchronous because processors run outside the caller.

## Data and syntax boundaries

`read-rdf` accepts explicit `N-Triples`, `N-Quads`, `Turtle`, or `TriG`, source text,
a blank-node scope IRI, and an optional absolute `baseIRI`. Relative IRIs require
an applicable base; no source locator is fetched. Absolute IRI strings are not
URL-normalized. Typed literals retain lexical values, including `"01"`; language
tags use the parser's lowercase RDF representation. Duplicate source statements
have RDF set semantics, but every emitted statement consumes the quad quota.

`usl-rdf-dataset/v1` contains:

- `quads`: subject/predicate/object/graph terms; predicates are NamedNodes.
- `graphs`: an explicit graph set including the DefaultGraph.
- `blankNodeScopes`: scope and source-interpretation digest bindings.

NamedNodes contain `value`; BlankNodes contain `value` and `scope`; Literals
contain `value`, datatype IRI and `language`; DefaultGraph has an empty value.
The source-interpretation digest includes the request's source text and parsing
configuration, including any context policy. It is distinct from raw input bytes
and is **not an RDF canonical digest**. A scope denotes one import interpretation,
not a globally meaningful blank-node label. Use a different scope for a different
source interpretation. The engine rejects conflicting reuse in its lifetime;
datasets reject duplicate scope declarations and undeclared blank-node scopes.
When combining independently imported datasets, retain their scope declarations.
These declarations are provenance assertions, not authentication of the source.

`write-rdf` accepts a serialized dataset and a syntax. It returns RDF text and a
bijective `blankNodeMap` from original `(scope,value)` pairs to emitted labels.
Re-import requires a fresh scope. Blank labels, prefix spelling, comments, source
ordering and source formatting are not source-text identity. Named graphs cannot
be written as N-Triples/Turtle. Empty named graphs in the model are explicitly
rejected on syntax conversion; empty TriG graph blocks, including `{}`, are also
rejected. They never become an empty successful dataset silently. RDF-star,
RDF 1.2 direction terms/version directives, N3 rules, generalized predicates and
prefix redefinition are outside this profile. Identical repeated prefix bindings
are allowed. These restrictions are narrower than full syntax conformance.

## JSON-LD 1.1 and fixed contexts

The `jsonld` operation takes `action` (`expand`, `compact`, `flatten`, `to-rdf`,
`from-rdf`), JSON source `text`, `blankNodeScope`, `policy`, and an independently
pinned `expectedPolicyDigest`. `from-rdf` consumes the serialized RDF dataset.
Compaction requires `context`, a JSON text context value or context document;
flattening optionally accepts it. Other actions reject an unused context argument.

```ts
import { pinInterchangeContexts, interchangeByteDigest } from "usl/standard-interchange"

const document = '{"@context":{"name":"https://schema.org/name"}}'
const policy = pinInterchangeContexts([{
  url: "https://example.test/context", document,
  byteDigest: interchangeByteDigest(document),
}])
const result = await engine.run({
  operation: "jsonld", action: "to-rdf",
  text: '{"@context":"https://example.test/context","@id":"urn:person:1","name":"Lee"}',
  blankNodeScope: "urn:import:person:1", policy, expectedPolicyDigest: policy.digest,
})
```

Pin policy digests in the caller's approved configuration; recomputing an expected
digest from untrusted replacement data does not establish a pin. Policies bind
exact document bytes and canonical HTTP(S) context URLs. Duplicate URLs, changed
bytes and a changed policy digest fail. Each call gets a fresh processor/cache.
The document loader only returns registered documents; nested `@import` and
remote/scoped contexts must also be pinned. The loader has no network fallback,
no redirect handling and a 64-load ceiling. A top-level URL string is not accepted
as a document. Inline context data remains subject to processor validation.

Safe mode and warning rejection prevent silent dropped properties, relative
terms and generalized predicates. Unknown `@` keywords are rejected. Explicit
`@json` literal contents are JSON data rather than keywords. Unknown keywords
inside aliased JSON-literal input can require the explicit `@value`/`@type: @json`
form in this selected profile. Duplicate JSON keys, unsafe integer numbers,
negative zero, non-finite values, unpaired surrogates and excessive depth fail.
JSON-LD rejects `__proto__` anywhere, including JSON literals: jsonld.js 9.0.0's
clone would otherwise omit that key. The independent LPG/RDF mapping preserves it.
JSON numbers otherwise have JavaScript finite-number semantics; use typed lexical
RDF literals for exact decimal/integer source text.

Expansion, compaction and flattening are processor transformations, not raw JSON
layout preservation. `to-rdf` rejects `@index` metadata and empty graphs that RDF
quad output cannot preserve. Direction uses `i18n-datatype`; JSON literals use
`rdf:JSON`. `from-rdf` uses `useNativeTypes:false` and checks its actual RDF
roundtrip, rejecting lexical/structural loss (including noncanonical RDF JSON
literals). An adapter correction restores the missing `_:` prefix on known blank
graph IDs emitted by jsonld.js 9.0.0, then the roundtrip check verifies graph and
cross-graph identity. The internal RDFC-1.0 comparison uses the pinned transitive
rdf-canonize **5.0.0** with work factor 1. It exposes no canonical digest and does
not establish CP11's independent official conformance/budget requirements.

## LPG mapping

`lpg-to-rdf` and `rdf-to-lpg` accept serialized domain data. The input is:

```json
{
  "schema": "usl-domain-lpg/v1",
  "namespace": "urn:my:domain-graph",
  "provenance": { "revision": "r1" },
  "nodes": [
    { "id": "alice", "labels": ["Person"], "properties": { "age": 30 }, "provenance": null },
    { "id": "report", "labels": ["Document"], "properties": {}, "provenance": null }
  ],
  "relations": [{
    "id": "authorship", "labels": ["Authored"], "properties": {}, "provenance": null,
    "roles": [
      { "name": "author", "node": "alice", "ordinal": 0 },
      { "name": "work", "node": "report", "ordinal": 1 }
    ]
  }]
}
```

The mapping vocabulary is `urn:usl:domain-lpg:v1:`. A required namespace IRI scopes
local node/relation IDs. Node and relation IDs have separate kinds and reversible
UTF-8/base64url encoding of both namespace and ID. ID literals retain
the original ID. Each property has a reversible predicate key and RDF JSON value;
`__proto__` is preserved as an ordinary data key. Labels and provenance are RDF
JSON literals. Explicit role resources carry role name, endpoint node, ordinal and
array position. Node/relation ordering and role ordering are retained separately
from role ordinals. Duplicate IDs within a kind, duplicate role ordinals, dangling
endpoints and unknown schema fields fail. Binary edges use two named roles; n-ary
relations use more. No database-specific property type or GQL execution is implied.

Decoding requires exactly one namespace using this mapping. Mixed namespaces
are rejected; selecting or merging graphs requires a separate caller decision.
It re-encodes the result and accounts for
every RDF quad. Extra domain triples, changed encoded identities, missing mapping
facts or incompatible graph terms are rejected instead of discarded. Arbitrary
RDF is not falsely presented as a lossless LPG wrapper conversion.

## Resource and evidence boundaries

Defaults per operation: 1 MiB source text, 10,000 emitted quads, 4 MiB output,
5 seconds, 128 MiB V8 old generation. Hard maxima: 2 MiB source, 4 MiB complete
request envelope, 20,000 quads, 8 MiB output, 30 seconds, 256 MiB old generation.
JSON input also has depth 64 and 100,000-node ceilings. Contexts are limited to
16 documents of 128 KiB each. The engine reserves input/output/time budgets over
its lifetime (32 requests, 32 MiB input, 64 MiB output, 120 seconds by default).
Failures consume reservations; `usage()` reports them. One call per engine and at
most two active child processes per module instance are admitted, with no queue.

A separate Node process receives only the bounded request and a minimal
environment. It has an explicit heap flag, so caller `NODE_OPTIONS`/`execArgv`
cannot enlarge the processor budget. Inside it, a Worker contains parser OOM as
`MEMORY_LIMIT` without aborting the supervisor. The V8 old-generation/young-space
limits apply per isolate; they are **not a total RSS or operating-system memory
quota**. The parent enforces wall time, combined stdout/stderr bytes and abort,
terminating the process group on POSIX. Hard host-wide memory/CPU quotas belong
to the host runtime. Cross-OS process containment remains separate acceptance.

Receipts contain actual Node/heap information, elapsed time, exact request/input
byte digests, context policy digest, output byte count and profile. They do not
claim semantic equivalence, owner authority or resource identity. OS scheduling
and termination grace can exceed the requested wall deadline; late results are
never accepted as success.

[The selected corpus](../research/standard-interchange/corpus.json) pins 14 W3C
cases with upstream commits, byte hashes and independent expected results. It
covers four RDF syntaxes and five JSON-LD operations, plus a JSON-LD negative
case. This is a bounded sample, not the full W3C suites or all 74 registry scopes.
The upstream license notices are retained beside the fixtures. Sources:
[RDF 1.1 Concepts](https://www.w3.org/TR/rdf11-concepts/),
[JSON-LD 1.1 API](https://www.w3.org/TR/2020/REC-json-ld11-api-20200716/),
[JSON-LD test instructions](https://w3c.github.io/json-ld-api/tests/),
[N3.js](https://github.com/rdfjs/N3.js), and
[jsonld.js](https://github.com/digitalbazaar/jsonld.js).

Actual runs and preserved failures are recorded in [the audit](../audit/README.md).
