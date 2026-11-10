# Owner graph-engine adapter — backend preparation

**CP18 is not implemented yet.** The current artifact is a reproducible direct
backend probe, not a USL execution adapter, permission grant or live endpoint test.
The planned acceptance remains direct engine versus USL comparison for query,
validation, inference and separately authorized updates, including resource limits.

[The probe](../research/graph-engine-adapter/probe.py) uses only small, in-memory
fixtures. [Its observations](../research/graph-engine-adapter/observations.json)
pin the probe and requirements bytes and record RDFLib 7.6.0, pySHACL 0.40.1 and
owlrl 7.6.2. The selected engines are already available in the pinned environment:

```sh
uv run --offline --no-project --with-requirements scripts/requirements-standards.txt \
  python3 -B research/graph-engine-adapter/probe.py
```

The observed behavior sets concrete requirements for the adapter:

| Observed behavior | Required adapter behavior |
|---|---|
| Default literal construction changes typed `"01"` to `"1"` | Pin lexical handling and set `NORMALIZE_LITERALS=False` inside the isolated owner worker before parsing data or query literals; preserve string/datatype/language in results. |
| A private default graph identifier separates it from a named graph whose IRI is `urn:x-rdflib:default` | Keep default/named graph roles distinct and map the private identifier explicitly. Do not reject or merge that valid named graph merely because the backend has a sentinel. |
| SELECT, ASK and CONSTRUCT retain the selected data under that configuration | Compare typed bindings, boolean results, graph terms and blank-node scopes through the future USL path. Empty success must stay distinct from errors. |
| The parser distinguishes a literal containing `SERVICE`, an actual SERVICE operation and LOAD | Determine operations and possible I/O from the parsed query/update. Do not authorize by string matching or execute remote operations while discovering their scope. |
| `allow_warnings` changes SHACL `conforms`, while Warning severity remains in the report | Pin validation options in the engine profile/cache identity and preserve severity/report data instead of reducing the result to one boolean. |
| Selected RDFS subclass and OWL-RL transitivity rules produce expected triples | Declare the exact regime; this does not establish full OWL support or semantic truth. |
| INSERT DATA changes an isolated fixture graph | Add separate owner authorization, revision/state preconditions, atomic effect reporting and unknown-outcome handling before any real dataset update. The probe supplies none of these grants. |

The probe never executes SERVICE or LOAD; it only parses those examples. Its
SHACL shapes use a core minCount constraint. `js=False` and `do_owl_imports=False`
are recorded settings, not proof that arbitrary SPARQL constraints are safe.
The future worker must account for query/update and shape-driven I/O before
using any registered transport.

Still required are the owner descriptor/registration contract, version/profile
pins, independent authorization, bounded execution and cancellation, typed result
validation, conditional update effects/reconciliation, cache isolation and actual
direct-versus-USL acceptance. No endpoint credentials, production data, remote
connection, GQL engine or owner mutation were used in this preparation.
