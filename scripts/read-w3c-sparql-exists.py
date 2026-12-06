"""Read the pinned SPARQL 1.1 EXISTS group and its published SELECT answers."""
import hashlib
import io
import json
import sys
from pathlib import Path
from urllib.request import urlopen

from rdflib import Graph, Namespace, RDF, URIRef
from rdflib.query import Result


REVISION = "202a74eb81f47bcad13bbafdd37eba69c361c1c2"
GROUP = "sparql/sparql11/exists/"
SOURCE = f"https://raw.githubusercontent.com/w3c/rdf-tests/{REVISION}/{GROUP}"
BASE = f"https://w3c.github.io/rdf-tests/{GROUP}"
CASES = ("exists01", "exists02", "exists03", "exists04", "exists05", "exists-graph-variable")
CORPUS_BYTES = 6436
CORPUS_SHA256 = "c2e555ac5fc695656b2aedec05888f603b2a7954c1b6cbb68bde07884eee7047"
MF = Namespace("http://www.w3.org/2001/sw/DataAccess/tests/test-manifest#")
QT = Namespace("http://www.w3.org/2001/sw/DataAccess/tests/test-query#")


def read_corpus(location):
    paths = ["manifest.ttl", "exists01.ttl", "exists02.ttl", "exists-graph-variable.ttl"]
    paths.extend(f"{case}.{suffix}" for case in CASES for suffix in ("rq", "srx"))
    files = {}
    digest = hashlib.sha256()
    for path in sorted(paths):
        source = urlopen(SOURCE + path, timeout=10) if location == "--fetch" else (Path(location) / path).open("rb")
        with source:
            content = source.read(CORPUS_BYTES + 1)
        digest.update(path.encode() + b"\0" + hashlib.sha256(content).digest())
        files[BASE + path] = content
    if sum(map(len, files.values())) != CORPUS_BYTES or digest.hexdigest() != CORPUS_SHA256:
        raise ValueError("W3C EXISTS corpus size or SHA-256 mismatch")
    return files


def iri(term):
    if not isinstance(term, URIRef):
        raise ValueError(f"unexpected non-IRI in pinned EXISTS data or answers: {term!r}")
    return str(term)


def cases(files):
    manifest = Graph().parse(data=files[BASE + "manifest.ttl"], format="turtle", publicID=BASE + "manifest.ttl")
    entries = list(manifest.items(manifest.value(URIRef(BASE + "manifest.ttl"), MF.entries, any=False)))
    if [entry.split("#")[-1] for entry in entries] != list(CASES):
        raise ValueError("unexpected EXISTS manifest entries")
    for entry in entries:
        if (entry, RDF.type, MF.QueryEvaluationTest) not in manifest:
            raise ValueError(f"expected query evaluation test: {entry}")
        action = manifest.value(entry, MF.action, any=False)
        query = iri(manifest.value(action, QT.query, any=False))
        quads = []
        for predicate in (QT.data, QT.graphData):
            for graph in manifest.objects(action, predicate):
                name = iri(graph)
                triples = Graph().parse(data=files[name], format="turtle", publicID=name)
                quads.extend([iri(s), iri(p), iri(o), name if predicate == QT.graphData else None]
                             for s, p, o in triples)
        answer = iri(manifest.value(entry, MF.result, any=False))
        expected = Result.parse(io.BytesIO(files[answer]), format="xml")
        if expected.type != "SELECT":
            raise ValueError(f"expected SELECT result: {answer}")
        yield {
            "id": str(entry),
            "query": f"BASE <{query}>\n" + files[query].decode("utf-8"),
            "quads": quads,
            "variables": [str(key) for key in expected.vars],
            "rows": [{str(key): iri(term) for key, term in row.items()} for row in expected.bindings],
        }


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("usage: read-w3c-sparql-exists.py --fetch | CORPUS_DIRECTORY")
    try:
        print(json.dumps(list(cases(read_corpus(sys.argv[1])))))
    except (OSError, ValueError) as error:
        sys.exit(str(error))
