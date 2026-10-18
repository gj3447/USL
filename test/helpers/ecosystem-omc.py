#!/usr/bin/env python3
"""Run OMC's real read-only planner against a tiny federation fixture.

This test bridge deliberately imports only OMC's placement module and calls
``make_plan``, ``validate_plan``, ``invariant`` and ``current_placement``. It never calls the OMC
CLI, ``observe``, ``initialize``, ``apply`` or ``recover``; therefore it has
no owner-registry, transfer, SSH, state-write or HSWM execution effect.
"""
from __future__ import annotations

import hashlib
import importlib.util
import json
from pathlib import Path
import sys


INPUT_LIMIT = 64 * 1024
OUTPUT_LIMIT = 16 * 1024
SCHEMA = "usl-ecosystem-omc-readonly-input/1"
OUTPUT_SCHEMA = "usl-ecosystem-omc-readonly-result/1"
MODES = {"ready", "stale", "config-tamper", "unregistered", "semantic-mutation", "current-export"}
PAYLOAD = b"portable OMC exporter fixture payload\n"


class Refused(ValueError):
    pass


def require(condition: bool, message: str) -> None:
    if not condition:
        raise Refused(message)


def read_input() -> dict:
    raw = sys.stdin.buffer.read(INPUT_LIMIT + 1)
    require(len(raw) <= INPUT_LIMIT, "input exceeds bound")
    value = json.loads(raw)
    require(isinstance(value, dict), "input must be an object")
    return value


def source_digest(raw: str) -> str:
    return "sha256:" + hashlib.sha256(raw.encode("utf-8")).hexdigest()


def direct_root(value: object) -> Path:
    require(isinstance(value, str), "omcRoot must be a string")
    root = Path(value)
    require(root.is_absolute() and root.is_dir() and not root.is_symlink() and root.resolve() == root,
            "omcRoot must be a direct absolute directory")
    return root


def load_placement(root: Path):
    path = root / "scripts" / "placement.py"
    require(path.is_file() and not path.is_symlink() and path.resolve().is_relative_to(root),
            "OMC placement implementation is unavailable")
    spec = importlib.util.spec_from_file_location("usl_ecosystem_omc_placement", path)
    require(spec is not None and spec.loader is not None, "cannot load OMC placement implementation")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def selected_artifact(raw: str) -> tuple[dict, str, str]:
    graph = json.loads(raw)
    require(isinstance(graph, dict) and graph.get("schema") == "usl-resource-graph/v1", "invalid USL bridge graph")
    resources = graph.get("resources")
    meanings = graph.get("meanings")
    links = graph.get("links")
    require(isinstance(resources, list) and isinstance(meanings, list) and isinstance(links, list), "invalid bridge graph fields")
    by_id = {row.get("id"): row for row in resources if isinstance(row, dict) and isinstance(row.get("id"), str)}
    require(len(by_id) == len(resources), "bridge resources must have unique IDs")
    meaning_ids = {row.get("id") for row in meanings if isinstance(row, dict)}
    require("federatesSelection" in meaning_ids, "missing federation meaning")
    matches = []
    for link in links:
        if not isinstance(link, dict) or link.get("meaning") != "federatesSelection":
            continue
        participants = link.get("participants")
        if not isinstance(participants, list):
            continue
        roles = {row.get("role"): row.get("resource") for row in participants if isinstance(row, dict)}
        if set(roles) == {"selected_source", "owner_artifact"}:
            matches.append(roles)
    require(len(matches) == 1, "bridge must contain exactly one selected-source to owner-artifact link")
    link = matches[0]
    selected = by_id.get(link["selected_source"])
    artifact = by_id.get(link["owner_artifact"])
    require(isinstance(selected, dict) and isinstance(artifact, dict), "bridge link has unknown resource")
    selected_types, artifact_types = selected.get("types"), artifact.get("types")
    require(isinstance(selected_types, list) and "urn:usl:federation:SelectedSource" in selected_types,
            "selected source type is required")
    require(isinstance(artifact_types, list) and "urn:omc:placement:Artifact" in artifact_types,
            "owner artifact type is required")
    metadata = selected.get("metadata")
    require(isinstance(metadata, dict) and metadata.get("ownerArtifact") == artifact.get("id"),
            "selected source must name its linked owner artifact")
    return graph, str(selected["id"]), str(artifact["id"])


def fixture(placement, graph: dict, artifact: str, mode: str):
    host = {
        "host_uid": "host:dev-01", "ttl_seconds": 60, "memory_reserve_bytes": 128, "root_reserve_bytes": 800,
        "volumes": {"bulk20": {"reserve_bytes": 100, "source": "fixture-volume-a"},
                    "backup4": {"reserve_bytes": 100, "source": "fixture-volume-b"}},
        "assets": [{"resource": "omc:artifact:fixture", "representation": "fixture_rep", "data_class": "closed_artifact",
                    "closed": True, "bytes": len(PAYLOAD), "sha256": hashlib.sha256(PAYLOAD).hexdigest()}],
        "workspaces": {"portable": "/synthetic/public-fixture"},
    }
    state = {"graph": graph, "generation": 0}
    observation = {"schema": "omc-hardware-observation/1", "observed_at_epoch": 1000, "host_uid": host["host_uid"],
                   "config_digest": placement.digest(host), "boot_id": "fixture-boot", "memory": {"available_bound_bytes": 1024},
                   "root_available_bytes": 1000, "guard": {"pool": {"data_percent": 90, "metadata_percent": 4}},
                   "volumes": {name: {"available_bytes": 200, "available_inodes": 2000, "source": value["source"], "verified": True}
                               for name, value in host["volumes"].items()}}
    if mode == "config-tamper":
        observation["config_digest"] = "sha256:" + "0" * 64
    request_artifact = "omc:artifact:unregistered" if mode == "unregistered" else artifact
    request = {"schema": "omc-placement-request/1", "resources": [request_artifact], "backup": False,
               "reason": "USL federation fixture only"}
    after = json.loads(json.dumps(graph))
    if mode == "semantic-mutation":
        after["links"][0]["metadata"]["executionAuthority"] = "MUTATED"
    else:
        selected = next(row for row in after["resources"] if row["id"] == artifact)
        selected["locator"] = "file://fixture/rebound"
    return host, state, observation, request, after


def current_export(placement, graph: dict, artifact: str) -> dict:
    """Exercise the OMC-owned exporter with only synthetic, in-memory state."""
    host, state, _, _, _ = fixture(placement, graph, artifact, "current-export")
    asset = host["assets"][0]
    state.update({
        "schema": "omc-placement-state/1",
        "bindings": {"schema": "usl-resource-bindings/v1", "resources": [{
            "id": asset["resource"], "representations": [{
                "id": asset["representation"], "relation": "working-copy", "kind": "workspace",
                "workspace": "portable", "path": "memory.txt", "digest": "sha256:" + asset["sha256"],
            }],
        }]},
        "semantic_digest": placement.semantic(graph),
        "last_operation": None,
    })
    current = placement.current_placement(host, state)
    expected = {
        "stateGeneration": current["stateGeneration"], "stateDigest": current["stateDigest"],
        "exportDigest": placement.digest(current), "semanticDigest": current["semanticDigest"],
        "registrationDigest": current["registrationDigest"],
        "ownerImplementationDigest": current["provenance"]["ownerImplementationDigest"],
        "operationDigest": current["operationDigest"],
    }
    return {"current": current, "expected": expected, "payload": PAYLOAD.decode("ascii")}


def main() -> int:
    try:
        value = read_input()
        require(value.get("schema") == SCHEMA and set(value) == {"schema", "omcRoot", "bridgeRaw", "now", "expected", "mode"},
                "unexpected input schema")
        raw, expected, mode = value.get("bridgeRaw"), value.get("expected"), value.get("mode")
        require(isinstance(raw, str) and isinstance(expected, dict), "bridgeRaw and expected are required")
        require(isinstance(value.get("now"), (int, float)) and not isinstance(value["now"], bool), "now must be numeric")
        require(isinstance(mode, str) and mode in MODES, "unknown fixture mode")
        computed_source_digest = source_digest(raw)
        require(expected == {"sourceDigest": computed_source_digest}, "bridge source digest mismatch")
        graph, selected, artifact = selected_artifact(raw)
        root = direct_root(value.get("omcRoot"))
        placement = load_placement(root)
        if mode == "current-export":
            exported = current_export(placement, graph, artifact)
            result = {"schema": OUTPUT_SCHEMA, "status": "CURRENT_EXPORT_TEST_FIXTURE_ONLY",
                      "executionAuthority": "NOT_CONNECTED", "sourceDigest": computed_source_digest,
                      "selectedSource": selected, "ownerArtifact": artifact, "graph": graph, **exported}
            text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
            require(len(text.encode("utf-8")) <= OUTPUT_LIMIT, "output exceeds bound")
            print(text)
            return 0
        host, state, observation, request, after = fixture(placement, graph, artifact, mode)
        if mode == "semantic-mutation":
            placement.invariant(state["graph"], after, {artifact})
            raise Refused("semantic mutation was unexpectedly accepted")
        placement.invariant(state["graph"], after, {artifact})
        now = 1061 if mode == "stale" else value["now"]
        plan = placement.make_plan(host, state, observation, request, now)
        placement.validate_plan(plan)
        result = {"schema": OUTPUT_SCHEMA, "status": "READY_TEST_FIXTURE_ONLY", "executionAuthority": "NOT_CONNECTED",
                  "sourceDigest": computed_source_digest, "semanticDigest": plan["semantic_digest"], "planDigest": plan["plan_digest"],
                  "selectedSource": selected, "ownerArtifact": artifact,
                  "planSummary": {"status": plan["status"], "placementCount": len(plan["placements"]),
                                  "transferBytesUpperBound": plan["transfer_bytes_upper_bound"], "sourceRetained": plan["source_retained"],
                                  "spaceReclaimBytes": plan["space_reclaim_bytes"], "aiAuthority": plan["ai_authority"]}}
        text = json.dumps(result, ensure_ascii=False, separators=(",", ":"))
        require(len(text.encode("utf-8")) <= OUTPUT_LIMIT, "output exceeds bound")
        print(text)
        return 0
    except Exception as error:
        print(json.dumps({"schema": OUTPUT_SCHEMA, "status": "REFUSED", "executionAuthority": "NOT_CONNECTED", "reason": str(error)},
                         ensure_ascii=False, separators=(",", ":")), file=sys.stderr)
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
