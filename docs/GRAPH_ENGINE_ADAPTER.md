# Owner graph-engine adapter

CP18 now has an owner-mediated SDK and a Linux RDFLib process backend. The
implemented profile covers ASK, SELECT, CONSTRUCT, DESCRIBE, SHACL validation,
selected RDFS/OWL-RL inference and conditional SPARQL updates on supplied snapshots.
It does not establish full SPARQL/OWL/GQL conformance, production owner acceptance
or permission to contact a live endpoint. Execution evidence and preserved failures
are in the [audit](../audit/README.md).

## Registration and execution

The two optional exports are `usl/graph-engine-adapter` and
`usl/graph-engine-rdflib`. The latter requires an explicitly selected absolute
Python executable with RDFLib 7.6.0, pySHACL 0.40.1 and owlrl 7.6.2. The SDK never
installs packages or discovers credentials, endpoints or datasets. The repository
[pinned requirements](../scripts/requirements-standards.txt) support local tests;
the owner provisions and retains the runtime for real use.

```ts
import { createGraphEngineAdapter } from "usl/graph-engine-adapter"
import { createRdfLibGraphEngine } from "usl/graph-engine-rdflib"

// These values come from the host's existing scoped registration.
const engine = await createRdfLibGraphEngine({ pythonExecutable })
const adapter = createGraphEngineAdapter(engine, registeredOwner, {
  timeoutMs: 10000, maxCpuMs: 5000, memoryMiB: 512,
})
const result = await adapter.execute({
  schema: "usl-graph-engine-request/v1", id: "urn:request:select-1",
  engineDigest: adapter.engineDigest, ownerDigest: adapter.ownerDigest,
  dataset: authorizedDatasetPin, operation: "SELECT",
  query: "SELECT ?s ?v WHERE { ?s <urn:property> ?v }", cache: "BYPASS",
}, signal)
```

Engine registration pins identity, version, profile, implementation bytes, model,
operations, settings and I/O policy. Owner registration separately pins namespace,
scope, operations, durability and update contract. Descriptors and callback
references are captured at creation. A request must match both descriptors and
its exact dataset identity, revision and structural state digest.
`graphSnapshotDigest` uses the existing sorted-key contract digest, not RDFC-1.0.
Different array ordering is a different owner snapshot. Neither digest proves
semantic truth or grants access.

A registered `GraphEngineOwner` supplies trusted callbacks:

| Callback | Required behavior |
|---|---|
| `authorize(call, phase, signal)` | Recheck current owner scope, expiry and revocation; bind the decision to `ownerDigest` and `bindingDigest`. Phases are INSPECT, READ, COMMIT, DELIVER and RECONCILE. READ, WRITE and RECONCILE capabilities remain distinct. |
| `read(call, signal)` | Return `{ ownerDigest, pin, data }` from the selected scope. The adapter checks revision, digest, typed data and item limits before evaluation. |
| `commit(call, proposed, signal)` | Atomically enforce current authorization, deadline, operation ID and revision/state CAS; publish only the validated proposal. Report the exact pre/post pins and a settled effect. |
| `reconcile(call, signal)` | Read an authoritative operation record under a fresh deadline. `NOT_APPLIED` is valid only if the owner guarantees that the operation is settled and cannot apply later. |

The test owner is a real single-process in-memory CAS fixture, not durable storage.
An `OWNER_DURABLE` declaration requires the registered owner's durable journal and
atomic operation handling; USL cannot create those guarantees from a callback name.
Callbacks must avoid blocking the JS event loop and obey their resource contract.
An abort signal cannot forcibly stop arbitrary synchronous owner code.

## Results, cache and writes

Results distinguish `OK`, `HOLD`, `ERROR`, `UNKNOWN` and `CONFLICT`. Successful values
are typed booleans, variable bindings, graph datasets, full validation reports or
update proposals. Unbound SELECT variables remain absent. Literal lexical form,
datatype/language, default/named graphs and input blank-node identities are retained.
New blank nodes carry the execution request's result scope. A foreign scope or a
changed source binding is rejected. LPG table/graph/update contracts have a
separate registered-engine fixture; this is not an implemented GQL language engine. Result validation does not turn backend errors
into successful empty rows or graphs.

The receipt identifies both the current request and the original execution when
using cache. Cache identity includes engine/profile/settings, owner, dataset pin,
operation and arguments. Every hit still parses/checks the engine, reauthorizes,
reads and verifies the snapshot, then reauthorizes delivery. The builtin backend
only caches deterministic ASK/SELECT; volatile functions and all writes bypass it.
The consistency claim is a pinned snapshot, not the latest state at delivery.

UPDATE only computes a proposal inside the worker. Publishing it requires separate
WRITE authorization and an owner `ATOMIC_REVISION_CAS_AND_OPERATION_ID` contract.
`COMMITTED` means the owner accepted the proposal, including an unchanged proposal;
it does not assert that dataset content changed. No-op revision/audit policy remains
with that owner rather than being silently bypassed by the adapter.
The adapter never repeats a mutation ID, even after failure. Once commit starts,
a timeout, lost reply or unverifiable effect becomes `UNKNOWN`; later writes to
that dataset are held until explicit reconciliation. There is no automatic retry.
Revoked delivery with a confirmed commit reports `effect: COMMITTED` without data.
An adapter's journal/cache is process-local; cross-process deduplication belongs to
the owner. Discarding this adapter does not settle an unknown operation.

## RDFLib profile and limits

The private worker builds terms directly from the CP10 dataset model. Literal
normalization and SPARQL default graph union are disabled. Its private default
graph and actual-store enumeration prevent RDFLib's sentinel IRI from becoming a
phantom named graph; a real named graph with that same IRI remains valid. Empty
named graphs survive snapshot updates. SHACL requires default-graph-only shapes;
validation/inference select the default graph or one explicitly available graph.
Warnings and Info policy are pinned, and validation returns severity and report
terms alongside `conforms`. RDFS and OWL-RL use `DeductiveClosure` with axiomatic
triples and datatype axioms disabled. This is the declared engine regime, not an
assertion of complete OWL reasoning.

RDFLib 7.6 distinguishes simple literals from explicitly typed `xsd:string` terms.
The worker now gives both the same internal representation in input data, translated
query/update constants (including EXISTS/NOT EXISTS patterns) and expression results. Its process-local SPARQL processors
also apply this rule to pySHACL queries. The external CP10 representation still
reports `xsd:string`; numeric lexical forms such as `01` are unchanged. This follows
[RDF 1.1 literal identity](https://www.w3.org/TR/rdf11-concepts/#section-Graph-Literal).
INSERT DATA blank labels are allocated fresh per operation and remain disjoint
from source nodes; DELETE blank templates are rejected before owner access, as
specified by [SPARQL Update](https://www.w3.org/TR/sparql11-update/#insertData).

SERVICE (including SILENT) and LOAD are rejected from the parsed syntax before
execution. FROM/USING clauses may only name graphs already in the snapshot.
SHACL imports, JS and external SPARQL constraints are rejected. A runtime audit
hook additionally denies network/process creation, writes and reads outside the
runtime's library/package roots; denied I/O stays an error even if a library catches
an exception. Python audit hooks are not an OS sandbox. This backend runs trusted,
pinned library code and no owner-selected extension code. Untrusted runtimes need
an independently enforced OS boundary. The generic port can declare an explicitly
registered transport scope; the builtin profile is always `INLINE_ONLY`.

| Limit | Default / boundary |
|---|---|
| Request and owner snapshot | Each 2 MiB UTF-8 JSON; each at most 4 MiB |
| Output | 4 MiB, at most 8 MiB; combined process stdout/stderr and validated delivery |
| Dataset/result items | 10,000, at most 20,000 |
| Deadline | 10 seconds per operation, at most 30 seconds; parent timer and abort |
| Engine CPU | 5 seconds shared by inspect/evaluate, at most 30 seconds; Linux RLIMIT_CPU rounded to seconds plus exact CPU postcheck |
| Worker address space | 512 MiB, configurable 256–2048 MiB through RLIMIT_AS |
| Lifetime | 32 requests, 120 seconds reserved wall time/CPU, 64 MiB input and 128 MiB output allowance; configurable finite maxima |
| Reconciliation | Separate finite pool: `maxReconciliations=4` by default, configurable 0–32; each query uses the same per-call deadline and at most a 16 KiB effect record |
| Cache | Eight entries for at most ten seconds by default |

Worst-case reservations are not refunded on failure: each call reserves its full
deadline/CPU/output allowance and twice the input allowance (request plus snapshot).
These are call admission/delivery budgets, not a byte counter for every internal
copy or callback. CPU startup and second-granularity kill enforcement can overshoot
the exact allowance; over-budget results are rejected. JS validation overhead is
bounded by data limits, not charged as worker CPU. Parent cancellation terminates
the process group with a short kill grace. Pending callbacks block new work; only
explicit reconciliation may overlap a still-pending commit.

Reconciliation does not replenish the execution pool or invoke the engine/commit
callbacks. Denied or unsuccessful recovery queries still consume their allowance.
`usage()` exposes normal/reconciliation counts and reserved times, plus combined
`totalRequests` and `totalReservedTimeMs`. The recovery pool adds at most
`maxReconciliations * timeoutMs` to the configured execution allowance. Exhaustion
returns `RECONCILIATION_BUDGET` and preserves UNKNOWN until the owner settles it
through an authorized path. The optional pool is zero only when explicitly configured.
CPU allowances still include library imports in both worker phases; a very small
budget can validly return CPU_LIMIT even for a simple query. No startup cost is hidden
and no minimum budget guarantees completion on every machine.

The worker source is read with a 64 KiB bound, captured and hashed at registration,
rechecked with the same bound before calls, and executed from the captured bytes. Package build copies it to `dist`; installed
package verification runs it outside the source checkout. Runtime versions are
checked in each process. GQL operation/result contracts are reserved for separately
registered LPG engines; the RDFLib descriptor rejects GQL and includes no GQL
implementation or conformance claim.

## Verification and preparation history

[Contract tests](../test/graph-engine-adapter.test.ts) cover authorization, stale
pins, cache isolation, malformed results, mutation conflicts, lost replies,
unsettled reconciliation, source mutation, cancellation and budgets.
[Actual backend tests](../test/graph-engine-rdflib.test.ts) compare direct execution
with USL for queries, SHACL severity, inference and updates; they also exercise
endpoint denial, literal/blank-node preservation, empty graphs and resource caps.
Direct comparisons establish adapter fidelity to this pinned backend. They are
not an independent standards conformance suite; CP20 retains that responsibility.

The earlier [probe](../research/graph-engine-adapter/probe.py) and
[observations](../research/graph-engine-adapter/observations.json) remain historical
preparation evidence, with their original source pins and `NOT_IMPLEMENTED` claim
at that time. They are not rewritten to impersonate current implementation evidence.
No live owner dataset or endpoint was used in these tests.
