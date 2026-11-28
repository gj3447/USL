"""Independently parse the CLI's JSON-LD and validate the USL declaration shapes."""
import json
import pathlib
import subprocess
from rdflib import Graph, Namespace, RDF, BNode, Literal, URIRef
import tempfile
from pyshacl import validate

root = pathlib.Path(__file__).resolve().parents[1]
output = subprocess.check_output([
    "node", str(root / "dist/src/cli.js"), "adapt", "--format", "resource-graph",
    "--graph", str(root / "examples/fixtures/resource-graph.json"),
    "--namespace", "standard.example", "--operation", "jsonld",
], cwd=root, text=True, timeout=30)
data = Graph().parse(data=output, format="json-ld")
shapes = Graph().parse(root / "schemas/resource-graph.shacl.ttl", format="turtle")
conforms, _, report = validate(data, shacl_graph=shapes)
assert conforms, report
usl = Namespace("urn:usl:vocab:")
links = list(data.subjects(RDF.type, usl.Link))
assert links
broken = Graph()
for triple in data:
    broken.add(triple)
broken.remove((links[0], usl.meaning, None))
assert not validate(broken, shacl_graph=shapes)[0], "Missing meaning was accepted"
duplicate = Graph()
for triple in data:
    duplicate.add(triple)
participant = next(data.objects(links[0], usl.participant))
copy = BNode()
duplicate.add((links[0], usl.participant, copy))
for predicate, value in data.predicate_objects(participant):
    duplicate.add((copy, predicate, value))
assert not validate(duplicate, shacl_graph=shapes)[0], "Duplicate role was accepted"
for kind in (usl.Resource, usl.Meaning, usl.Link):
    original = next(data.subjects(RDF.type, kind))
    alias = URIRef(str(original) + ":duplicate")
    duplicate_id = Graph() + data
    for predicate, value in data.predicate_objects(original):
        duplicate_id.add((alias, predicate, value))
    assert not validate(duplicate_id, shacl_graph=shapes)[0], f"Duplicate native ID was accepted for {kind}"
cross_kind = Graph() + data
resource = next(data.subjects(RDF.type, usl.Resource))
meaning = next(data.subjects(RDF.type, usl.Meaning))
cross_kind.set((meaning, usl.nativeId, data.value(resource, usl.nativeId)))
assert validate(cross_kind, shacl_graph=shapes)[0], "Native IDs in different declaration kinds may coincide"
# A JSON string surviving export is insufficient: compare expanded RDF types.
fixture = json.loads((root / "examples/fixtures/resource-graph.json").read_text())
native_types = ["usl:Document", "usl1:Other", "prov:Custom", "urn:safe:Type"]
fixture["resources"][0]["types"] = native_types
with tempfile.TemporaryDirectory(prefix="usl-rdf-prefix-") as directory:
    source = pathlib.Path(directory) / "graph.json"
    source.write_text(json.dumps(fixture))
    collision = subprocess.check_output([
        "node", str(root / "dist/src/cli.js"), "adapt", "--format", "resource-graph",
        "--graph", str(source), "--namespace", "prefix.fixture", "--operation", "jsonld",
    ], cwd=root, text=True, timeout=30)
    expanded = Graph().parse(data=collision, format="json-ld")
    resource = next(expanded.subjects(usl.nativeId, Literal(fixture["resources"][0]["id"])))
    assert set(expanded.objects(resource, RDF.type)) == {usl.Resource, *(URIRef(t) for t in native_types)}
    assert validate(expanded, shacl_graph=shapes)[0], "Collision-safe vocabulary failed declaration SHACL"
print(json.dumps({"jsonld": "PARSED", "shacl": "CONFORMS", "triples": len(data),
                  "links": len(links), "negative_cases": 5, "native_type_collision": "PRESERVED"}))
