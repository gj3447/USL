#!/usr/bin/env python3
"""Initialize immutable CP09 baseline profiles, or check that later registries preserve them.

This is source/definition bookkeeping, not a runtime or standards conformance test.
"""
import argparse
import functools
import hashlib
import json
import pathlib
import re
import subprocess
import urllib.parse

ROOT = pathlib.Path(__file__).resolve().parents[1]
LOCK = "research/standard-profiles/source-lock.json"
TARGET = "research/standard-profiles/registry.json"


def canonical(value):
    # These source records contain JSON integers, strings, arrays and objects.
    # ASCII field names use the same ordering as the USL JSON contract digest.
    if isinstance(value, float):
        raise ValueError("baseline contract generation requires exact JSON integers")
    if isinstance(value, dict):
        return "{" + ",".join(json.dumps(k, ensure_ascii=False) + ":" + canonical(value[k]) for k in sorted(value)) + "}"
    if isinstance(value, list):
        return "[" + ",".join(map(canonical, value)) + "]"
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"))


def sha(raw):
    return "sha256:" + hashlib.sha256(raw).hexdigest()


def digest(value):
    return sha(canonical(value).encode("utf8"))


def load(path):
    return json.loads((ROOT / path).read_text())


def publication(status):
    if status.startswith("W3C_CANDIDATE_RECOMMENDATION"):
        return "CANDIDATE"
    if status.startswith("W3C_RECOMMENDATION"):
        return "RECOMMENDATION"
    if "WORKING_DRAFT" in status:
        return "DRAFT"
    if "_NOTE_" in status:
        return "NOTE"
    if status.startswith("ISO_"):
        return "ISO_PUBLICATION"
    return "LOCAL_CONTRACT" if status == "LOCAL_CONTRACT" else "UNKNOWN"


def edition(source):
    access = {"PUBLIC_SPEC_SECTIONS": "PUBLIC_SECTIONS", "PUBLIC_CATALOG_ABSTRACT_ONLY": "ABSTRACT_ONLY", "PUBLIC_STATUS_HISTORY": "STATUS_ONLY",
              "LOCAL_SOURCE": "LOCAL_SOURCE", "FULL_NORMATIVE_TEXT": "FULL_NORMATIVE_BODY"}.get(source.get("access"), "NOT_REVIEWED")
    return {"sourceId": source["id"], "sourceRecord": source, "sourceDigest": digest(source),
            "publicationClass": publication(source.get("publicationStatus", "UNKNOWN")), "normativeAccess": access,
            "normativeBodyDigest": None, "freshness": "RECORDED_SOURCE_STATUS_NOT_CURRENT_CERTIFICATION"}


def route(operation, incoming, outgoing):
    return {"operation": operation, "inputSyntax": incoming, "outputSyntax": outgoing}


EXPORT = [route("resourceGraphJsonLd", "usl-resource-graph/v1", "usl-declaration-jsonld/v1")]
PREFLIGHT = [route("preflightCapability", "usl-capability-preflight-input/v1", "usl-capability-preflight-report/v1")]
DOMAIN = [route("checkResourceGraphProfile", "usl-domain-profile-check-input/v1", "usl-domain-profile-report/v1")]
MCP = [route("importMcpTools", "mcp-list-tools-result-subset/v1", "usl-capability-inventory/v1")]
OPENAPI = [route("importOpenApi", "openapi-3.1-json-subset/v1", "usl-capability-inventory/v1")]
SHACL = [route("validateRepositoryRdfFixture", "repository-rdf-fixture/v1", "repository-shacl-report/v1")]
QUERY = [route("queryRepositoryTraceFixture", "repository-trace-query-fixture/v1", "repository-query-report/v1")]
REVIEW = [route("reviewControlStatus", "usl-engineering-review-input/v1", "usl-engineering-review-report/v1")]
USL_TERMS = ["urn:usl:vocab:" + name for name in ["Resource", "Meaning", "Link", "Participant", "DomainProfile", "nativeId", "locator", "metadata", "description", "status", "meaning", "participant", "role", "resource", "sourceDigest", "profileDigest", "profile", "checkedAgainst", "validationScope"]]
PROV_TERMS = ["http://www.w3.org/ns/prov#" + name for name in ["Entity", "wasDerivedFrom", "wasGeneratedBy", "wasAttributedTo"]]


def build():
    lock = load(LOCK)
    assert lock["schema"] == "usl-standard-profile-source-lock/v1"
    commit = lock["implementationCommit"]
    assert re.fullmatch("[a-f0-9]{40}", commit)
    assert subprocess.check_output(["git", "rev-parse", commit + "^{commit}"], cwd=ROOT, text=True).strip() == commit
    for source in [lock["coverage"], lock["catalog"]]:
        assert sha((ROOT / source["path"]).read_bytes()) == source["digest"], "source input differs from source lock"
    coverage, catalog = load(lock["coverage"]["path"]), load(lock["catalog"]["path"])
    assert coverage["overallVerdict"] == "NOT_A_STANDARDS_SUPERSET"
    expected_technologies = [{**t, "id": "technology:" + t["id"], "nativeId": t["id"], "controlIds": ["control:" + c for c in t["controls"]],
                              "sourceCatalog": lock["catalog"]["path"], "upstreamExecution": catalog["upstreamExecution"],
                              "freshness": "INHERITED_NOT_RECHECKED", "reviewedAt": catalog["reviewedAt"]} for t in catalog["technologies"]]
    assert expected_technologies == coverage["inheritedTechnologies"], "technology source roles or inherited scope changed"
    assert [{**c, "id": "control:" + c["id"], "nativeId": c["id"]} for c in catalog["controls"]] == coverage["inheritedControls"]
    assert [len(coverage[k]) for k in ["assessments", "inheritedTechnologies", "inheritedControls"]] == [22, 40, 12]
    sources = {s["id"]: s for s in coverage["sources"]}
    by_url = {s["url"]: s for s in coverage["sources"]}
    locals_ = {s["id"]: s["path"] for s in coverage["localSources"]}

    @functools.lru_cache(maxsize=None)
    def source_pin(path):
        assert not pathlib.PurePosixPath(path).is_absolute() and all(p not in ["", ".", ".."] for p in path.split("/"))
        row = subprocess.check_output(["git", "ls-tree", "-z", commit, "--", path], cwd=ROOT)
        assert row.startswith((b"100644 blob ", b"100755 blob ")) and row.endswith(b"\t" + path.encode() + b"\0"), "source must be a regular pinned Git blob"
        return {"path": path, "digest": sha(subprocess.check_output(["git", "show", commit + ":" + path], cwd=ROOT))}

    profiles = []

    def add(row, kind, disposition, routes, paths, editions, scope, limitation, loss_mode="NO_TRANSFORM", terms=(), related=(), followup="package:CP20", definitions=()):
        implemented = disposition == "IMPLEMENTED_BOUNDED"
        delegated = disposition == "DELEGATED_TEST_TOOLING"
        if implemented:
            paths = sorted(set(paths) | {"package.json", "package-lock.json", "tsconfig.json"})
        elif delegated:
            paths = sorted(set(paths) | {"scripts/requirements-standards.txt"})
        else:
            paths, routes, terms = [], [], []
        is_export = any(r["operation"] == "resourceGraphJsonLd" for r in routes)
        body = {
            "id": "urn:usl:standard-profile:" + urllib.parse.quote(row["id"], safe=""), "version": 1, "coverageId": row["id"], "kind": kind, "title": row["title"],
            "origin": {"sourcePath": lock["coverage"]["path"], "sourceDigest": lock["coverage"]["digest"], "record": row,
                       "recordDigest": digest(row), "status": "HISTORICAL_RECORD_PRESERVED"},
            "disposition": disposition, "scope": scope, "limitation": limitation, "editions": editions, "relatedControls": list(related),
            "support": {"terms": list(terms), "termSemantics": "VOCABULARY_OR_PRESERVATION_ONLY" if terms else "NONE",
                        "syntaxes": sorted({s for r in routes for s in [r["inputSyntax"], r["outputSyntax"]]}), "operations": sorted({r["operation"] for r in routes}),
                        "entailments": ["NONE"] if routes else [], "routes": routes,
                        "context": {"mode": "FIXED_DECLARATION_CONTEXT" if is_export else "LOCAL_FIXTURE_ONLY" if delegated else "NO_CONTEXT_PROCESSOR",
                                    "remoteLoading": "FORBIDDEN", "imports": "NO_AUTO_IMPORTS"}},
            "engine": {"kind": "USL_NATIVE" if implemented else "EXTERNAL_TEST_TOOLING" if delegated else "NONE",
                       "id": "urn:usl:standard-engine:" + row["id"] if paths else None,
                       "versionPin": "git:" + commit if implemented else "rdflib==7.6.0;pyshacl==0.40.1" if delegated else None,
                       "sourceCommit": commit if paths else None, "codePins": [source_pin(p) for p in paths]},
            "suite": {"scope": "LOCAL_CONTROL_DEFINITIONS" if implemented else "REPOSITORY_FIXTURE_ONLY" if delegated else "NO_IMPLEMENTED_SUITE",
                      "definitions": list(definitions), "executionForRegistryVersion": "NOT_RUN", "conformance": "NOT_ESTABLISHED_BY_REGISTRY"},
            "lossReport": {"mode": loss_mode, "preserved": [scope] if paths else [],
                           "lost": ["Arbitrary native node/edge properties are not retained in the adapted plan."] if loss_mode == "LOSSY" else [],
                           "unproven": [limitation], "evidencePins": []},
            "budgets": {"maxInputBytes": 1048576, "maxOutputBytes": 1048576, "maxItems": 100000, "maxDurationMs": 15000,
                        "basis": "REQUEST_ALLOWANCE_NOT_RUNTIME_MEASUREMENT"},
            "migration": {"mode": "EXPLICIT_VERSIONED_PLAN_REQUIRED", "sourcePreservation": "REQUIRED", "unknownVersion": "HOLD"},
            "followup": {"owner": "USL_PROFILE_OWNER", "packageIds": [followup], "required": limitation}, "fullRequirementCompletion": "NOT_ESTABLISHED",
        }
        profiles.append({**body, "digest": digest(body)})

    for row in coverage["assessments"]:
        mode, routes, terms, loss = "UNSUPPORTED", [], [], "UNKNOWN"
        if row["coverage"] in ["DECLARATION_PROJECTION", "BOUNDED_EXPORT", "VOCABULARY_USE", "BOUNDED_NATIVE_FEATURE"]:
            mode, routes, terms, loss = "IMPLEMENTED_BOUNDED", EXPORT, USL_TERMS + PROV_TERMS, "DECLARATION_ONLY"
        elif row["coverage"] == "BOUNDED_WORKFLOW":
            mode, routes, loss = "IMPLEMENTED_BOUNDED", REVIEW, "NO_TRANSFORM"
        elif row["coverage"] == "LOSSY_PROJECTION":
            mode, routes, loss = "IMPLEMENTED_BOUNDED", [route("adaptPropertyGraph", "property-graph/v2", "usl-semantic-plan/v1")], "LOSSY"
        elif row["coverage"] == "EXTERNAL_TEST_TOOLING":
            mode, routes, loss = "DELEGATED_TEST_TOOLING", SHACL if row["id"] == "assessment:shacl" else QUERY, "NO_TRANSFORM"
        elif row["coverage"] == "DRAFT_NOT_IMPLEMENTED":
            mode = "RESEARCH_REQUIRED"
        package = "package:CP11" if row["id"] == "assessment:rdfc" else "package:CP08" if row["id"] == "assessment:annotation" else "package:CP10" if row["stepId"] == "step:S1" else "package:CP18" if row["stepId"] == "step:S2" else "package:CP19"
        paths = [locals_[s] for s in row["localSourceIds"]]
        if row["coverage"] == "BOUNDED_WORKFLOW":
            paths.append("src/engineering-review.ts")
        add(row, "ASSESSMENT", mode, routes, paths, [edition(sources[s]) for s in row["sourceIds"]], row["scope"], row["limitation"], loss,
            terms, followup=package, definitions=row["checkIds"])

    for row in coverage["inheritedTechnologies"]:
        editions = [edition(by_url.get(url) or {"id": f"source:{row['id']}:{i}", "title": row["title"], "url": url,
                     "publicationStatus": "NOT_PINNED", "access": "URL_ONLY", "checkedOn": row["reviewedAt"],
                     "fact": "Historical catalog reference only; no current upstream edition or implementation verification.", "limit": row["residual"]}) for i, url in enumerate(row["sources"])]
        mode, routes, paths, terms, loss = "RESEARCH_REQUIRED" if any(e["publicationClass"] == "UNKNOWN" for e in editions) else "UNSUPPORTED", [], [], [], "UNKNOWN"
        if row["nativeId"] in ["S03", "S17"]:
            mode, routes, paths, loss = "IMPLEMENTED_BOUNDED", MCP if row["nativeId"] == "S03" else OPENAPI, ["src/integrations/capability-inventory.ts", "src/capabilities.ts"], "DECLARATION_ONLY"
        elif row["nativeId"] in ["S09", "S11"]:
            mode, routes, paths, terms, loss = "IMPLEMENTED_BOUNDED", EXPORT, ["src/integrations/resource-graph.ts"], USL_TERMS + PROV_TERMS, "DECLARATION_ONLY"
        elif row["nativeId"] == "S10":
            mode, routes, paths, loss = "DELEGATED_TEST_TOOLING", SHACL, ["scripts/validate-rdf.py", "schemas/resource-graph.shacl.ttl"], "NO_TRANSFORM"
        add(row, "TECHNOLOGY", mode, routes, paths, editions,
            "Local declared subset only; linked controls do not implement the upstream product. " + row["requirement"], row["residual"], loss, terms,
            row["controlIds"], "package:CP19", row["controls"])

    control_routes = {"C01": DOMAIN, "C02": DOMAIN + PREFLIGHT, "C03": PREFLIGHT,
                      "C04": [route("compileCapabilitySchema", "json-schema-2020-12-subset/v1", "process-local-ajv-validator/v1")],
                      "C05": PREFLIGHT, "C06": PREFLIGHT,
                      "C07": [route("discoverCapabilities", "usl-capability-discovery-input/v1", "usl-capability-discovery-report/v1")],
                      "C08": [route("connectCapability", "owner-process-capability-config/v1", "process-local-capability-connection/v1")],
                      "C09": MCP + OPENAPI, "C10": REVIEW, "C11": PREFLIGHT, "C12": EXPORT}
    for row in coverage["inheritedControls"]:
        source = {"id": "source:" + row["id"] + ":" + commit, "title": row["title"], "url": "file://usl-root/" + row["implementation"][0],
                  "publicationStatus": "LOCAL_CONTRACT", "access": "LOCAL_SOURCE", "sourceCommit": commit,
                  "fact": row["scope"], "limit": row["residual"]}
        add(row, "CONTROL", "IMPLEMENTED_BOUNDED", control_routes[row["nativeId"]], row["implementation"], [edition(source)], row["scope"], row["residual"],
            "DECLARATION_ONLY" if row["nativeId"] in ["C09", "C12"] else "NO_TRANSFORM", USL_TERMS + PROV_TERMS if row["nativeId"] == "C12" else [], definitions=row["checks"])

    assert len(profiles) == 74 and len({p["coverageId"] for p in profiles}) == 74
    return {"schema": "usl-standard-profile-registry/v1", "id": lock["registryId"], "revision": 1, "authority": "SECONDARY_AI",
            "overallVerdict": "NOT_A_STANDARDS_SUPERSET", "inputs": [lock["coverage"], lock["catalog"], {"path": LOCK, "digest": sha((ROOT / LOCK).read_bytes())}],
            "implementationBaseline": commit, "profiles": profiles,
            "active": [{"coverageId": p["coverageId"], "profileId": p["id"], "version": p["version"], "profileDigest": p["digest"]} for p in profiles],
            "authorityEffect": "NOT_GRANTED", "executionEffect": "NOT_PERFORMED"}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true")
    args = parser.parse_args()
    expected = build()
    target = ROOT / TARGET
    if target.exists():
        actual = load(TARGET)
        assert actual["id"] == expected["id"], "registry identity changed"
        for p in expected["profiles"]:
            assert p in actual["profiles"], "baseline profile was rewritten or omitted; use an explicit versioned migration"
        assert all(p in actual["inputs"] for p in expected["inputs"]), "baseline input pin was removed"
        if actual["revision"] == 1:
            assert actual == expected, "initial registry changed without a revision/migration"
    elif args.check:
        raise SystemExit("registry is missing; initialize the baseline first")
    else:
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(json.dumps(expected, ensure_ascii=False, indent=2) + "\n")
    print(json.dumps({"mode": "BASELINE_PRESERVED" if args.check else "INITIALIZED_OR_PRESERVED", "profiles": 74,
                      "counts": {"assessments": 22, "technologies": 40, "controls": 12}, "implementationBaseline": expected["implementationBaseline"],
                      "runtimeOrConformanceTestsExecuted": False, "overallVerdict": expected["overallVerdict"]}))
