"""Compare every tracked USL resource graph at HEAD with its RDF projection and SHACL shapes."""
import json
import subprocess
from collections import Counter

from pyshacl import validate
from rdflib import Graph, Literal, Namespace, RDF, URIRef

from lineage_coverage import ROOT, blob, digest, git, inventory


USL = Namespace("urn:usl:vocab:")
PROV = Namespace("http://www.w3.org/ns/prov#")
EXPORT = """
import { readFileSync } from 'node:fs'
import { Either } from 'effect'
import { resourceGraphJsonLd } from './src/integrations/resource-graph.ts'
const result = resourceGraphJsonLd(readFileSync(0, 'utf8'), { namespace: process.argv[1], metadataMode: 'descriptors' })
console.log(JSON.stringify(Either.getOrThrowWith(result, error => Error(error.detail))))
"""
COMPILE = """
import { readFileSync } from 'node:fs'
import { Either } from 'effect'
import { compileSource } from './src/language/compiler.ts'
Either.getOrThrowWith(compileSource(readFileSync(0, 'utf8')), error => Error(error.detail))
"""


def require(condition, message):
    if not condition:
        raise ValueError(message)


def one(graph, subject, predicate):
    value = graph.value(subject, predicate, any=False)
    require(value is not None, f"missing {predicate} on {subject}")
    return value


def by_id(graph, kind, declarations):
    subjects = list(graph.subjects(RDF.type, kind))
    indexed = {str(one(graph, subject, USL.nativeId)): subject for subject in subjects}
    require(len(indexed) == len(subjects) and set(indexed) == {d["id"] for d in declarations},
            f"{kind} IDs differ from native document")
    return indexed


def metadata(graph, node, source):
    literal = one(graph, node, USL.metadata)
    require(isinstance(literal, Literal) and literal.datatype == RDF.JSON and
            json.dumps(json.loads(str(literal)), sort_keys=True) == json.dumps(source.get("metadata", {}), sort_keys=True),
            f"metadata mismatch on {node}")


def check_projection(graph, data, raw):
    resources = by_id(graph, USL.Resource, data["resources"])
    meanings = by_id(graph, USL.Meaning, data["meanings"])
    links = by_id(graph, USL.Link, data["links"])
    for resource in data["resources"]:
        node = resources[resource["id"]]
        require(set(graph.objects(node, RDF.type)) == {USL.Resource, *map(URIRef, resource["types"])}
                and one(graph, node, USL.locator) == Literal(resource["locator"]), f"resource mismatch on {node}")
        metadata(graph, node, resource)
    for meaning in data["meanings"]:
        require(one(graph, meanings[meaning["id"]], USL.description) == Literal(meaning["description"]), "meaning mismatch")
    source_hash = digest(raw)
    snapshot = URIRef("urn:usl:source:" + source_hash.removeprefix("sha256:"))
    require((snapshot, RDF.type, PROV.Entity) in graph and one(graph, snapshot, USL.sourceDigest) == Literal(source_hash),
            "snapshot byte digest mismatch")
    provenance = data.get("provenance", {})
    for link in data["links"]:
        node = links[link["id"]]
        require(one(graph, node, USL.meaning) == meanings[link["meaning"]] and
                one(graph, node, USL.status) == Literal("DECLARED"), f"declaration mismatch on {node}")
        got = Counter((str(one(graph, part, USL.role)), one(graph, part, USL.resource))
                      for part in graph.objects(node, USL.participant))
        expected = Counter((part["role"], resources[part["resource"]]) for part in link["participants"])
        require(got == expected, f"participant role or endpoint mismatch on {node}")
        require(set(graph.objects(node, PROV.wasDerivedFrom)) ==
                {snapshot, *(resources[ref] for ref in provenance.get("sources", []))}, f"source mismatch on {node}")
        for key, predicate in [("activity", PROV.wasGeneratedBy), ("agent", PROV.wasAttributedTo)]:
            expected_refs = {resources[provenance[key]]} if key in provenance else set()
            require(set(graph.objects(node, predicate)) == expected_refs, f"{key} mismatch on {node}")
        metadata(graph, node, link)


def main():
    revision = git("rev-parse", "HEAD").decode().strip()
    indexed = inventory(revision)
    programs = [entry["path"] for entry in indexed["artifacts"] if entry["path"].endswith(".usl") and entry["mode"] in ("100644", "100755")]
    for program in programs:
        try:
            subprocess.run(["node", "--import", "tsx", "--input-type=module", "-e", COMPILE],
                           cwd=ROOT, input=blob(revision, program), timeout=30, check=True)
        except subprocess.SubprocessError as exc:
            raise RuntimeError(f"USL compilation failed for {program}") from exc
    shapes = Graph().parse(data=blob(revision, "schemas/resource-graph.shacl.ttl"), format="turtle")
    require(indexed["graphs"], "no native resource graphs found")
    totals = Counter()
    without_sources = []
    negative_checked = False
    for item in indexed["graphs"]:
        path = item["path"]
        raw = blob(revision, path)
        data = json.loads(raw)
        try:
            namespace = "audit.graph_" + digest(path.encode()).removeprefix("sha256:")
            projected = subprocess.check_output(["node", "--import", "tsx", "--input-type=module", "-e", EXPORT, namespace],
                                                cwd=ROOT, input=raw, timeout=30)
            graph = Graph().parse(data=projected, format="json-ld")
            check_projection(graph, data, raw)
            conforms, _, report = validate(graph, shacl_graph=shapes, abort_on_first=True)
            require(conforms, report)
            if not negative_checked and data["links"]:
                link = next(graph.subjects(RDF.type, USL.Link))
                original = one(graph, link, USL.meaning)
                graph.remove((link, USL.meaning, None))
                require(not validate(graph, shacl_graph=shapes, abort_on_first=True)[0], "missing meaning accepted")
                graph.add((link, USL.meaning, original))
                participant = next(graph.objects(link, USL.participant))
                role = one(graph, participant, USL.role)
                graph.set((participant, USL.role, Literal(str(role) + "_changed")))
                try:
                    check_projection(graph, data, raw)
                except ValueError as exc:
                    if "participant role or endpoint mismatch" not in str(exc):
                        raise
                else:
                    raise ValueError("different participant role accepted")
                negative_checked = True
        except Exception as exc:
            raise RuntimeError(f"resource graph check failed for {path}: {exc}") from exc
        if not data.get("provenance", {}).get("sources"):
            without_sources.append(path)
        totals.update({key: len(data[key]) for key in ("resources", "meanings", "links")})
    require(negative_checked, "no SHACL negative control ran")
    print(json.dumps({"revision": revision, "trackedArtifacts": len(indexed["artifacts"]),
                      "compiledUslFiles": len(programs), "nativeGraphs": len(indexed["graphs"]), **totals, "withoutExplicitSources": without_sources,
                      "negativeControls": ["SHACL_MISSING_MEANING_REJECTED", "RDF_WRONG_ROLE_REJECTED"]}))


if __name__ == "__main__":
    main()
