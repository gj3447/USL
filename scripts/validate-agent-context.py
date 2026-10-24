"""Independent RDF processor and exact competency-query oracle for the local fixture."""
import json
import pathlib
import subprocess
from rdflib import Graph, Namespace, RDF
from pyshacl import validate

root = pathlib.Path(__file__).resolve().parents[1]
raw = subprocess.check_output(["node", "--import", "tsx", "scripts/agent-context.ts", "jsonld"], cwd=root, text=True, timeout=30)
data = Graph().parse(data=raw, format="json-ld")
shapes = Graph().parse(root / "schemas/resource-graph.shacl.ttl", format="turtle")
conforms, _, report = validate(data, shacl_graph=shapes)
assert conforms, report
usl = Namespace("urn:usl:vocab:")
def rows(meaning, roles):
    result = set()
    for link in data.subjects(RDF.type, usl.Link):
        definition = data.value(link, usl.meaning)
        if str(data.value(definition, usl.nativeId)) != meaning:
            continue
        participants = {}
        for node in data.objects(link, usl.participant):
            role = str(data.value(node, usl.role))
            assert role not in participants
            participants[role] = str(data.value(data.value(node, usl.resource), usl.nativeId))
        assert set(participants) == set(roles)
        result.add(tuple(participants[role] for role in roles))
    return result

u = lambda name: "urn:usl:agent-demo:" + name
v = "urn:usl:agent-context:"
assert rows(v + "coverage", ["assignment", "run", "atom"]) == {
    (u("assignment-planner"), u("planner-run"), u("atom")),
    (u("assignment-reviewer"), u("reviewer-run"), u("transition")),
}
assert rows(v + "index", ["entry", "run", "atom", "context"]) == {
    (u("index-0"), u("reviewer-run"), u("atom"), u("context-rule")),
    (u("index-1"), u("reviewer-run"), u("atom"), u("context-observation")),
}
assert rows(v + "message", ["message", "sender", "receiver"]) == {
    (u("message"), u("planner-run"), u("reviewer-run")),
}
assert rows(v + "requires", ["message", "context"]) == {
    (u("message"), u("context-rule")), (u("message"), u("context-observation")),
}
print(json.dumps({"status": "PASS", "rdf": "PARSED", "shacl": "CONFORMS", "exact_queries": 4, "triples": len(data), "scope": "SYNTHETIC_LOCAL_GRAPH_NOT_LIVE_AGENTS"}))
