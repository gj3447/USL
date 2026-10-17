#!/usr/bin/env python3
"""Emit a bounded, selected USL projection from THE GREAT FLOW's owner code."""
import json
import sys
from pathlib import Path

MAX_GRAPH_BYTES = 1024 * 1024
FOCUS = {
    "workspace:persona:monsoon",
    "workspace:role:assistant",
    "sym:Character:비행기맨",
    "workspace:role:feedback",
    "ailab:graph:graph/airam.graph.json#method:hoh",
}


def fail(message):
    raise ValueError("ecosystem great-flow source: " + message)


def main(argv):
    if len(argv) != 1:
        fail("expected exactly one caller-supplied THE GREAT FLOW root")
    candidate = Path(argv[0])
    if not candidate.is_absolute():
        fail("THE GREAT FLOW root must be an absolute caller path")
    root = candidate.resolve()
    if not root.is_dir():
        fail("THE GREAT FLOW root is not a directory")
    scripts = root / "scripts"
    if not scripts.is_dir():
        fail("missing scripts directory")
    sys.path.insert(0, str(scripts))
    import workspace  # Owner module: local files and pinned hashes only.

    graph = workspace.make_graph(root)
    projection = workspace.usl_projection(graph)
    nodes = {node["uid"]: node for node in projection["nodes"]}
    missing = FOCUS - set(nodes)
    if missing:
        fail("missing selected owner UIDs: " + ", ".join(sorted(missing)))
    relations = [edge for edge in projection["relations"]
                 if edge["from_uid"] in FOCUS or edge["to_uid"] in FOCUS]
    selected = set(FOCUS)
    for edge in relations:
        selected.add(edge["from_uid"])
        selected.add(edge["to_uid"])
    value = {
        "nodes": [nodes[uid] for uid in sorted(selected)],
        "relations": sorted(relations, key=lambda edge: edge["uid"]),
    }
    raw = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    if len(raw.encode("utf-8")) > MAX_GRAPH_BYTES:
        fail("selected projection exceeds byte budget")
    sys.stdout.write(raw)


if __name__ == "__main__":
    main(sys.argv[1:])
