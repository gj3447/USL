# RDF canonical dataset digest

CP11 exposes `createRdfCanonicalizer` from `usl/rdf-canonical-digest`. It uses
`rdf-canonize@5.0.0` with the RDFC-1.0 algorithm and the existing CP10 input model.
The three returned digest fields describe different things:

| Field | Input and algorithm |
|---|---|
| `rawByteDigest` | SHA-256 of the exact UTF-8 encoding of the supplied `text` |
| `contractDigest` | The existing USL `contractDigest` function applied to the included input-interpretation contract |
| `datasetDigest` | SHA-256 of the actual RDFC-1.0 canonical N-Quads bytes |

The existing `contractDigest` implementation is unchanged. The returned contract
records source format, byte digest/length, algorithm, context policy, base and
blank scope; it is not a digest of inferred meaning. Blank-label changes or
statement reordering can change the first two digests while leaving the canonical
dataset digest equal. If source bytes already equal canonical bytes, the two
SHA-256 values can coincide; their algorithm-bearing fields still have different
roles. Do not substitute a dataset digest for a raw file-byte pin.

The pinned library's default UTF-16 sorting differs from the Recommendation's
Unicode code-point order for some BMP/non-BMP pairs. A small version-pinned adapter
corrects first-degree quad sorting and final canonical output sorting. Other hash
and path sorts contain ASCII identifiers/hashes and retain the upstream algorithm.
The installed dependency and global prototypes are unchanged. The receipt names
`rdf-canonize@5.0.0+usl-codepoint-order-v1`; separate counterexamples cover both
affected stages. Adapted code retains the upstream BSD-3-Clause notice.

```ts
import { createRdfCanonicalizer } from "usl/rdf-canonical-digest"

const canonicalizer = createRdfCanonicalizer({
  timeoutMs: 5000, maxQuads: 10000, maxBlankNodes: 1000,
  maxDeepIterations: 10000,
})
const result = await canonicalizer.canonicalize({
  format: "application/n-quads",
  text: '_:author <urn:wrote> _:document .\n',
  algorithm: "RDFC-1.0",
  messageDigestAlgorithm: "SHA256",
})
if (result.status === "OK") {
  console.log(result.datasetDigest, result.value.canonicalNQuads)
}
```

`messageDigestAlgorithm` selects the algorithm's internal blank-node hashes,
either `SHA256` (default) or `SHA384`. The external hash of canonical N-Quads is
always SHA-256. Keep the internal algorithm field with the digest when comparing
results. The deprecated URDNA2015 alias is rejected rather than silently treated
as RDFC-1.0. Successful values include the canonical text, blank-node mapping,
parsed/unique quad counts, blank-node count, and actual Node/heap information.

Canonicalization concerns the supplied RDF dataset representation. It does not
prove OWL/RDFS equivalence, trust, signatures, access permission or the identity
of real-world resources. Typed literals retain lexical differences such as
`"01"` versus `"1"`. Role/predicate, IRI, literal and named-graph differences
remain part of the dataset. There is no inference or identity reconciliation.

## Inputs and source preservation

The supported `format` values are:

- `application/n-quads`: explicit RDF 1.1 N-Quads text. N3.js 2.13.12 parses it;
  a factory override preserves language-tag spelling and original blank labels.
  Duplicate quads have RDF set semantics, but every parsed statement consumes
  the quad quota. RDF-star/1.2 terms and graph-block syntax are rejected.
- `usl-rdf-dataset/v1`: JSON text of a CP10 dataset. All term/graph/scope contracts
  are checked. Blank nodes with the same local name in different scopes remain
  separate. Empty named graph declarations are rejected because canonical
  N-Quads cannot represent their presence. The default empty graph is allowed.
- `application/ld+json`: JSON text plus `blankNodeScope`, `policy`, and an
  independently pinned `expectedPolicyDigest`; `baseIRI` is optional. CP10's
  processor produces the dataset before canonicalization. Both stages share
  one deadline. Context loading has no network fallback, and context bytes,
  policy substitution, unsupported keywords and lossy conversion are checked by
  the [CP10 contract](STANDARD_INTERCHANGE.md).

Turtle/TriG sources can first be imported through CP10, then supplied as its
dataset model. This does not rewrite their earlier source-byte digest: the
canonicalizer's raw digest describes the particular `text` it actually receives.
Callers reading files must decode UTF-8 without replacement if they want that
digest to serve as the original file's byte pin. Unpaired JavaScript surrogates
are rejected. No input URL is fetched as a source document.

An optional `expectedSourceByteDigest` checks an independently supplied byte pin.
An absent source is an error; an explicitly supplied empty N-Quads document is
a valid empty dataset. Failed conversions never return an empty successful hash.

The direct N-Quads profile preserves language-tag spelling. CP10 datasets and
JSON-LD use their processor's language representation. RDFC's Recommendation
notes that language-tag case representations can affect canonical output; agree
on input processing conventions before comparing such datasets across systems.
`contract.interpretation` distinguishes these input paths. The blank-node map is
valid only for this result and its source contract. Null `scope` means a local
label in this exact N-Quads document, not a global identifier.

```ts
import { pinInterchangeContexts, interchangeByteDigest } from "usl/standard-interchange"

const document = '{"@context":{"name":"https://schema.org/name"}}'
const policy = pinInterchangeContexts([{
  url: "https://example.test/context", document,
  byteDigest: interchangeByteDigest(document),
}])
const result = await canonicalizer.canonicalize({
  format: "application/ld+json",
  text: '{"@context":"https://example.test/context","@id":"urn:person:1","name":"Lee"}',
  blankNodeScope: "urn:source:person:1",
  policy, expectedPolicyDigest: policy.digest,
})
```

Recomputing an expected policy digest from untrusted replacement data does not
establish an independent pin. The returned interpretation contract includes the
actual context policy digest. No shared context or canonical-result cache carries
data from one canonicalization to another.

## Resource contract

| Limit | Default | Hard configurable maximum |
|---|---:|---:|
| UTF-8 source text bytes | 1 MiB | 2 MiB |
| CP10 intermediate output bytes | 4 MiB | 8 MiB |
| Complete result bytes / child output bytes | 4 MiB | 8 MiB |
| Parsed quads | 10,000 | 20,000 |
| Unique blank nodes | 1,000 | 10,000 |
| Deep hash iterations | 10,000 | 100,000 |
| End-to-end time | 5 seconds | 30 seconds |
| V8 old generation per child isolate | 128 MiB | 256 MiB |

The request envelope is capped at 4 MiB and the private process message at 16 MiB.
Other input-model limits still apply. A complete successful result, including
digests and receipt, must fit `maxOutputBytes`; the child stdout/stderr capture
uses the same ceiling. `receipt.outputBytes` and `usage().actualOutputBytes` count
observed child transport bytes, not a separately serialized API response.

One engine admits one call at a time, and a module instance admits at most two.
The default lifetime allowances are 32 requests, 32 MiB input, 64 MiB output,
64 MiB intermediate output, 200,000 reserved deep iterations and 120 seconds.
The declared worst-case allowances are reserved before processing and are not
refunded after rejection, timeout or cancellation. `usage()` exposes reservations
and observed transport counts. These are engine-lifetime counters, not a durable
host-wide quota. A new engine is not an automatic retry policy.

Canonicalization runs in a Worker inside a separate Node process. The process
receives explicit heap flags and a minimal environment, so the caller's larger
heap setting does not override the processor limit. Worker OOM is reported as
`MEMORY_LIMIT`. V8 limits are per isolate, including a separate young generation;
they are not a total RSS quota for the supervisor, caller, buffers or operating
system. Host-wide resource enforcement remains the runtime owner's task.

The parent enforces the full deadline, including JSON-LD conversion, process
startup, parsing and final result construction. Abort and timeout terminate the
owned POSIX process group; Windows retains the existing direct-child behavior.
Scheduling and termination grace can delay rejection, but a late result is never
accepted as success. Deep-work exhaustion is `CANONICALIZATION_BUDGET`; blank,
quad, byte, output and request limits have separate rejection codes. No rejected
result contains canonical bytes or a dataset digest.

## Evidence

[The corpus manifest](../research/rdf-canonicalization/corpus.json) pins all 86
official entries at W3C commit `15619df2fda7a4ca88308733789b6774517f9638`:
64 evaluation cases, 21 issued-identifier map cases and one negative clique case.
It includes the three high-complexity positive cases and the SHA-384 variation.
Source/expected files and the upstream license are preserved byte-for-byte.
The corpus manifest is not execution evidence; actual outcomes and failures are
recorded in [the audit](../audit/README.md).

Primary references: [RDFC Recommendation, 21 May 2024](https://www.w3.org/TR/2024/REC-rdf-canon-20240521/),
[official test instructions](https://w3c.github.io/rdf-canon/tests/), and
[rdf-canonize](https://github.com/digitalbazaar/rdf-canonize).
