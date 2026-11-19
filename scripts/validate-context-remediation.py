"""Independent RDF parsing, SHACL and exact source/role queries; no network or writes."""
import json
import pathlib
import subprocess
from rdflib import Graph, Namespace, RDF, Literal
from pyshacl import validate

ROOT = pathlib.Path(__file__).resolve().parents[1]
USL = Namespace("urn:usl:vocab:")
CR = Namespace("urn:usl:context-remediation:")
PROV = Namespace("http://www.w3.org/ns/prov#")
raw = subprocess.check_output(["node", "--import", "tsx", "scripts/context-remediation.ts", "jsonld"], cwd=ROOT, text=True, timeout=30)
data = Graph().parse(data=raw, format="json-ld")
shapes = Graph().parse(ROOT / "schemas/resource-graph.shacl.ttl", format="turtle")
shapes.parse(ROOT / "schemas/context-remediation.shacl.ttl", format="turtle")
conforms, _, report = validate(data, shacl_graph=shapes, inference="none", meta_shacl=True)
assert conforms, report
assert len(set(data.subjects(RDF.type, USL.Link))) == 31, "SHACL targets must be nonempty and complete"

def rows(meaning, role_a, role_b):
    query = """PREFIX u: <urn:usl:vocab:>
      SELECT ?a ?b WHERE {
        ?link a u:Link ; u:meaning/u:nativeId ?meaning ; u:participant ?pa, ?pb .
        ?pa u:role ?roleA ; u:resource/u:nativeId ?a .
        ?pb u:role ?roleB ; u:resource/u:nativeId ?b .
      }"""
    return {(str(row.a), str(row.b)) for row in data.query(query, initBindings={
        "meaning": Literal(str(CR) + meaning), "roleA": Literal(role_a), "roleB": Literal(role_b)})}

names = ("roles", "properties", "target", "cache")
assert rows("addresses", "solution", "finding") == {(str(CR) + "solution:" + n, str(CR) + "finding:" + n) for n in names}
assert rows("checkedBy", "solution", "test") == {(str(CR) + "solution:" + n, str(CR) + "test:" + n) for n in names}
expected_sources = {"roles": {"shacl"}, "properties": {"prsc", "prec"}, "target": {"gretriever", "gretriever-code", "graphrag"},
                    "cache": {"http-cache", "oci"}, "evidence": {"prov", "shacl", "pyshacl"}}
assert rows("informs", "source", "claim") == {(str(CR) + "source:" + source, str(CR) + "claim:" + claim) for claim, sources in expected_sources.items() for source in sources}
ids = {str(data.value(node, USL.nativeId)): node for node in data.subjects(RDF.type, USL.Resource)}
assert (ids[str(CR) + "activity"], RDF.type, PROV.Activity) in data
assert (ids[str(CR) + "agent"], RDF.type, PROV.Agent) in data
for link in data.subjects(RDF.type, USL.Link):
    assert set(data.objects(link, PROV.wasGeneratedBy)) == {ids[str(CR) + "activity"]}
    assert set(data.objects(link, PROV.wasAttributedTo)) == {ids[str(CR) + "agent"]}
    assert len(set(data.objects(link, PROV.wasDerivedFrom))) == 1

# Negative controls must hit actual targeted nodes, not just an unrelated graph.
mutations = []
wrong_type = Graph()
for triple in data: wrong_type.add(triple)
wrong_type.remove((ids[str(CR) + "finding:roles"], RDF.type, CR.Finding))
mutations.append(wrong_type)
missing_role = Graph()
for triple in data: missing_role.add(triple)
link = next(data.subjects(USL.nativeId, Literal(str(CR) + "link:0")))
participant = next(missing_role.objects(link, USL.participant))
missing_role.remove((link, USL.participant, participant))
mutations.append(missing_role)
promoted = Graph()
for triple in data: promoted.add(triple)
promoted.set((link, USL.status, Literal("PROVEN")))
mutations.append(promoted)
for broken in mutations:
    ok, _, _ = validate(broken, shacl_graph=shapes, inference="none")
    assert not ok, "a known violating targeted graph passed"
print(json.dumps({"status": "PASS", "scope": "LOCAL_RESEARCH_GRAPH_ONLY", "resources": len(ids), "links": 31,
                  "exact_queries": 3, "negative_shacl_controls": len(mutations), "triples": len(data),
                  "semantic_truth": "NOT_EVALUATED", "model_efficacy": "NOT_MEASURED"}))
