"""Build a pinned, local development history and remaining-work view; never execute it.

Usage: python3 scripts/build-development-lineage.py [--check | --check-current]
The catalog's sourceCommit bounds history. Updating it is an explicit editorial
change; a later HEAD does not silently rewrite historical evidence.
"""
import argparse
import hashlib
import json
import re
from pathlib import Path
from collections import Counter
from lineage_coverage import inventory as repository_inventory, projection_inputs, current_drift, work_uid, GENERATED, generated_path, git as repository_git, commit_records

ROOT = Path(__file__).resolve().parents[1]
FOLDER = "research/development-lineage"
NS = "urn:usl:development-lineage:"
PROV = "http://www.w3.org/ns/prov#"
REPO = "https://github.com/gj3447/USL"


def encoded(value):
    return json.dumps(value, ensure_ascii=False, indent=2) + "\n"


def sha(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


# Regenerable JSON-LD is not committed; its digest lock lives in the generated document.
LOCKED = sorted(GENERATED - {"docs/DEVELOPMENT_LINEAGE.md"})
DOC = "docs/DEVELOPMENT_LINEAGE.md"


def lock_row(path, text):
    data = text.encode()
    return f"| `{path}` | `{sha(data)}` | {len(data)} |"


def git(*args):
    return repository_git(*args)


def build():
    raw = (ROOT / FOLDER / "catalog.json").read_bytes()
    catalog = json.loads(raw)
    base = catalog["sourceCommit"]
    assert len(base) == 40 and git("rev-parse", base).decode().strip() == base
    assert catalog["authority"] == "SECONDARY_AI"
    graph = {"schema": "usl-resource-graph/v1", "resources": [], "meanings": [], "links": [],
             "provenance": {"sources": ["input:usl-lineage:catalog"],
                            "activity": "activity:usl-lineage", "agent": "agent:usl-lineage"}}
    resources, bindings, selections, sources, edges, definitions = {}, [], [], {}, [], {}
    workspace_rep = {"kind": "workspace", "workspace": "usl", "path": FOLDER + "/catalog.json",
                     "relation": "documentation", "digest": sha(raw)}

    def node(uid, kind, metadata, representation=None, prov_type="Entity"):
        assert uid not in resources, f"duplicate node {uid}"
        rep = dict(workspace_rep if representation is None else representation)
        rep["id"] = "rep_" + hashlib.sha256(uid.encode()).hexdigest()[:24]
        locator = rep.get("locator", REPO + "/blob/master/" + rep.get("path", FOLDER + "/catalog.json"))
        value = {"id": uid, "types": [NS + kind, PROV + prov_type], "locator": locator, "metadata": metadata}
        resources[uid] = value
        graph["resources"].append(value)
        bindings.append({"id": uid, "representations": [rep]})
        selections.append({"resource": uid, "representation": rep["id"]})
        return uid

    def relation(name, from_role, from_type, to_role, to_type, meaning):
        definitions[name] = {"id": NS + name, "description": meaning,
                             "roles": [(from_role, from_type), (to_role, to_type)]}

    def edge(name, source, target, status="RECORDED_RELATION"):
        definition = definitions[name]
        for uid, (_, kind) in zip((source, target), definition["roles"]):
            assert NS + kind in resources[uid]["types"], f"wrong endpoint {name} {uid}"
        identity = sha(json.dumps([name, source, target], separators=(",", ":")).encode())[7:]
        uid = "lineage-link:" + identity
        assert not any(x["id"] == uid for x in graph["links"]), "duplicate edge"
        graph["links"].append({"id": uid, "meaning": NS + name,
            "participants": [{"role": role, "resource": target_id}
                             for (role, _), target_id in zip(definition["roles"], (source, target))],
            "metadata": {"authority": "SECONDARY_AI", "status": status,
                         "recordedOn": catalog["recordedOn"], "evidenceScope": "PINNED_LOCAL_HISTORY_VIEW"}})
        edges.append({"id": uid, "from": source, "predicate": name, "to": target, "status": status})

    def source(path, revision=base):
        key = (revision, path)
        if key not in sources:
            assert not Path(path).is_absolute() and ".." not in Path(path).parts
            data = git("show", revision + ":" + path)
            uid = "source:usl-lineage:" + revision + ":" + hashlib.sha256(path.encode()).hexdigest()[:12]
            sources[key] = node(uid, "Source", {"path": path, "sourceCommit": revision, "sha256": sha(data),
                "scope": "PINNED_GIT_BLOB_NOT_LIVE_SERVICE"},
                {"kind": "locator", "relation": "snapshot", "locator": f"git://github.com/gj3447/USL@{revision}:{path}", "digest": sha(data)})
        return sources[key]

    def read_json(path):
        source(path)
        return json.loads(git("show", base + ":" + path))

    def documentation(path):
        uid = source(path)
        return {"kind": "locator", "relation": "documentation", "locator": resources[uid]["locator"],
                "digest": resources[uid]["metadata"]["sha256"]}

    for row in [
        ("snapshot_section", "snapshot", "Snapshot", "section", "RepositorySection", "Navigation to a complete versioned repository section, not execution authority"),
        ("section_artifact", "section", "RepositorySection", "source", "Source", "Every tracked artifact occurs in exactly one repository section at the stated revision"),
        ("snapshot_graph", "snapshot", "Snapshot", "document", "GraphDocument", "Pinned native graph document; its IDs remain scoped to that document"),
        ("document_work", "document", "GraphDocument", "reference", "WorkReference", "Exact JSON Pointer to declared work; recorded status is not re-executed or promoted"),
        ("snapshot_input", "snapshot", "Snapshot", "input", "ProjectionInput", "Current local projection input; independent of the historical Git snapshot"),
        ("snapshot_subject", "snapshot", "Snapshot", "subject", "ConceptReference", "Local view is about an existing stable KG concept; does not write or redefine it"),
        ("snapshot_request", "snapshot", "Snapshot", "statement", "UserStatement", "This AI view responds to the verbatim user request"),
        ("snapshot_milestone", "snapshot", "Snapshot", "milestone", "Milestone", "Navigation entry to an AI-selected historical milestone"),
        ("snapshot_facet", "snapshot", "Snapshot", "assessment", "HswmAssessment", "Navigation entry to a scoped HSWM linkage assessment"),
        ("snapshot_next", "snapshot", "Snapshot", "task", "RemainingTask", "Next proposed implementation task, without execution authority"),
        ("parent", "child", "Commit", "parent", "Commit", "Git child commit has this exact parent; does not imply semantic supersession"),
        ("milestone_commit", "milestone", "Milestone", "commit", "Commit", "AI-selected milestone refers to this recorded commit"),
        ("milestone_source", "milestone", "Milestone", "source", "Source", "Versioned artifact supports the milestone description, not runtime success"),
        ("milestone_package", "milestone", "Milestone", "package", "Package", "Milestone contributes to this package's scope; not a completion assertion"),
        ("source_revision", "source", "Source", "commit", "Commit", "Source bytes are taken from this immutable Git revision"),
        ("task_requirement", "task", "Task", "requirement", "Requirement", "Original task addresses original requirement"),
        ("criterion_task", "criterion", "Criterion", "task", "Task", "Original criterion belongs to original task"),
        ("package_task", "package", "Package", "task", "Task", "Existing completion package refines original task"),
        ("package_criterion", "package", "Package", "criterion", "Criterion", "Completion package addresses this original criterion"),
        ("depends_on", "package", "Package", "prerequisite", "Package", "Unconditional planned package dependency; not a runtime execution edge"),
        ("conditionally_depends_on", "package", "Package", "prerequisite", "Package", "Original conditional package dependency retained verbatim in package metadata"),
        ("has_acceptance", "package", "Package", "acceptance", "Acceptance", "Original future acceptance, distinct from later observations"),
        ("assessment_package", "assessment", "PackageAssessment", "package", "Package", "Bounded current evidence assessment does not rewrite original plan status"),
        ("assessment_source", "assessment", "PackageAssessment", "source", "Source", "Pinned historical receipt or plan grounds this assessment"),
        ("assessment_run", "assessment", "PackageAssessment", "run", "RecordedRun", "Assessment cites this historical test run, not a fresh execution"),
        ("run_commit", "run", "RecordedRun", "commit", "Commit", "Historical run reports this tested implementation revision"),
        ("run_receipt", "run", "RecordedRun", "source", "Source", "Git-pinned receipt is evidence of a past reported run"),
        ("run_source", "run", "RecordedRun", "source", "Source", "Receipt pins these exact source bytes at tested revision"),
        ("run_test", "run", "RecordedRun", "test", "TestObservation", "Named historical result included in this recorded run"),
        ("test_acceptance", "test", "TestObservation", "acceptance", "Acceptance", "Historical bounded test addresses a planned acceptance without declaring full completion"),
        ("refines_package", "task", "RemainingTask", "package", "Package", "Originally planned subtask contract of an existing package; execution evidence is separate"),
        ("remaining_depends_on", "task", "RemainingTask", "prerequisite", "RemainingTask", "Required order in the original subtask plan"),
        ("remaining_source", "task", "RemainingTask", "source", "Source", "Pinned contract or scoped implementation evidence for the planned subtask"),
        ("snapshot_verification", "snapshot", "Snapshot", "task", "VerificationTask", "Open verification question covered by this plan"),
        ("verification_requires", "task", "VerificationTask", "input", "VerificationInput", "Input required to decide the scoped claim"),
        ("verification_baseline", "task", "VerificationTask", "source", "Source", "Pinned source of the prior observation that motivates this task"),
        ("facet_source", "assessment", "HswmAssessment", "source", "Source", "Evidence for scoped HSWM linkage; never grants access or learning authority"),
        ("statement_source", "statement", "UserStatement", "source", "Source", "Verbatim statement preserved in a versioned source; interpretation remains separate"),
        ("requirement_source", "requirement", "Requirement", "source", "Source", "AI requirement is stored in the original development plan"),
        ("snapshot_philosophy", "snapshot", "Snapshot", "frame", "EvaluationFrame", "This view separates philosophical optimization from software readiness"),
        ("frame_statement", "frame", "EvaluationFrame", "statement", "UserStatement", "Verbatim user direction informs an AI evaluation design, not a measured score"),
        ("frame_context", "frame", "EvaluationFrame", "context", "EvaluationContext", "Goals, scope and constraints condition optimization; draft measurement choices stay explicit"),
        ("frame_candidate", "frame", "EvaluationFrame", "candidate", "EvaluationCandidate", "A candidate family requires a concrete pinned implementation before comparison"),
        ("frame_dimension", "frame", "EvaluationFrame", "dimension", "EvaluationDimension", "AI-proposed measurement dimension, not an observed outcome or canonical W"),
        ("frame_comparison", "frame", "EvaluationFrame", "comparison", "ComparisonProposal", "Untested comparison hypothesis without an asserted winner"),
        ("frame_operational_context", "frame", "EvaluationFrame", "assessment", "HswmAssessment", "Operational readiness is a separate observation, never a philosophical score or zero"),
        ("comparison_candidate", "comparison", "ComparisonProposal", "candidate", "EvaluationCandidate", "Candidate in an unmeasured comparison, not a rank or equivalence assertion"),
        ("comparison_context", "comparison", "ComparisonProposal", "context", "EvaluationContext", "Both candidates must be measured under this same evaluation contract"),
        ("comparison_statement", "comparison", "ComparisonProposal", "statement", "UserStatement", "Attribution for the user's comparative possibility, not performance evidence"),
        ("dimension_package", "dimension", "EvaluationDimension", "package", "Package", "An existing CP package can supply evidence for this proposed dimension; no execution claim"),
    ]:
        relation(*row)

    node("input:usl-lineage:catalog", "Input", {"path": FOLDER + "/catalog.json", "sha256": sha(raw)})
    node("agent:usl-lineage", "Agent", {"authority": "SECONDARY_AI"}, prov_type="Agent")
    node("activity:usl-lineage", "Activity", {"recordedOn": catalog["recordedOn"], "execution": "LOCAL_GRAPH_BUILD_ONLY"}, prov_type="Activity")
    node(catalog["id"], "Snapshot", {"sourceCommit": base, "authority": "SECONDARY_AI",
        "coverageScope": catalog["coverageScope"], "nextTask": catalog["nextTask"], **catalog["boundaries"]})
    node(catalog["userRequest"]["id"], "UserStatement", catalog["userRequest"])
    node("sym:Concept:usl", "ConceptReference", {"nativeUid": "sym:Concept:usl", "authority": "REFERENCE_ONLY",
        "scope": "EXISTING_KG_ID_NO_CANON_REDEFINITION"}, documentation("README.md"))
    edge("snapshot_subject", catalog["id"], "sym:Concept:usl")
    edge("snapshot_request", catalog["id"], catalog["userRequest"]["id"])
    node(catalog["refreshRequest"]["id"], "UserStatement", catalog["refreshRequest"])
    edge("snapshot_request", catalog["id"], catalog["refreshRequest"]["id"])
    commits = [{**record, "authority": "REPOSITORY_RECORD", "claim": "COMMIT_EXISTS_NOT_RUNTIME_PASS"}
               for record in commit_records(base)]
    for record in commits:
        commit = record["commit"]
        node("commit:usl:" + commit, "Commit", record,
             {"kind": "locator", "relation": "snapshot", "locator": "git://github.com/gj3447/USL@" + commit})
    for record in commits:
        for parent in record["parents"]:
            edge("parent", "commit:usl:" + record["commit"], "commit:usl:" + parent)
    for item in catalog["milestones"]:
        node(item["id"], "Milestone", item)
        edge("snapshot_milestone", catalog["id"], item["id"])
        edge("milestone_commit", item["id"], "commit:usl:" + item["commit"])
        edge("milestone_source", item["id"], source(item["sourcePath"], item["commit"]))

    old_path, completion_path = "research/development-plan/plan.json", "research/completion-plan/plan.json"
    old, completion = read_json(old_path), read_json(completion_path)
    for field, kind in [("requirements", "Requirement"), ("tasks", "Task"), ("criteria", "Criterion")]:
        for item in old[field]:
            node(item["id"], kind, {**item, "sourceCommit": base, "sourcePath": old_path,
                "viewScope": "HISTORICAL_PLAN_NOT_CURRENT_EXECUTION"},
                {"kind": "locator", "relation": "documentation", "locator": f"git://github.com/gj3447/USL@{base}:{old_path}"})
    for item in old["requirements"]:
        edge("requirement_source", item["id"], source(old_path))
    for item in old["tasks"]:
        for requirement in item["requirementIds"]:
            edge("task_requirement", item["id"], requirement)
    for item in old["criteria"]:
        edge("criterion_task", item["id"], item["taskId"])

    receipt_path = "research/clean-git-progress/receipt.json"
    receipt = read_json(receipt_path)
    assert receipt["schema"] == "usl-clean-git-progress/v4"
    for package in completion["packages"]:
        node(package["id"], "Package", package,
             {"kind": "locator", "relation": "documentation", "locator": f"git://github.com/gj3447/USL@{base}:{completion_path}"})
    for item in catalog["milestones"]:
        for package in item["packageIds"]:
            edge("milestone_package", item["id"], package)
    for package in completion["packages"]:
        for task in package["canonicalTaskIds"]:
            edge("package_task", package["id"], task)
        for criterion in package["criterionIds"]:
            edge("package_criterion", package["id"], criterion)
        for field in ["dependsOn", "conditionalDependsOn"]:
            for prior in package[field]:
                edge("depends_on" if field == "dependsOn" else "conditionally_depends_on", package["id"], prior, "PLANNING_RELATION")
        for acceptance in package["acceptance"]:
            node(acceptance["id"], "Acceptance", acceptance, documentation(completion_path))
            edge("has_acceptance", package["id"], acceptance["id"], "PLANNING_RELATION")
        short = package["id"].split(":")[1]
        status = receipt["implementations"].get(short, "NO_NEW_ACCEPTANCE_IMPORTED")
        assessment = "assessment:usl-package:" + short
        node(assessment, "PackageAssessment", {"status": status, "authority": "SECONDARY_AI",
            "scope": receipt["boundaries"].get(short, {"basis": "ORIGINAL_PLAN_ONLY_REASSESS_BEFORE_EXECUTION"}),
            "historicalTestSourceCommit": receipt["sourceCommit"] if short in receipt["implementations"] else "NOT_APPLICABLE",
            "runtimeRerun": "NOT_RUN", "complete": False},
            documentation(receipt_path if short in receipt["implementations"] else completion_path))
        edge("assessment_package", assessment, package["id"])
        edge("assessment_source", assessment, source(receipt_path if short in receipt["implementations"] else completion_path))

    assert receipt["totals"]["pass"] == len(receipt["tests"]) == receipt["totals"]["tests"]
    assert all(receipt["totals"][k] == 0 for k in ("fail", "skipped", "cancelled", "todo"))
    run = node("run:usl-clean-git:" + sha(git("show", base + ":" + receipt_path))[7:], "RecordedRun",
        {"recordedAt": receipt["recordedAt"], "sourceCommit": receipt["sourceCommit"],
         "status": "HISTORICAL_LOCAL_CASES_PASS", "runtimeRerun": "NOT_RUN", "environment": receipt["environment"],
         "totals": receipt["totals"], "scope": "LINUX_LOCAL_SELECTED_GIT_PROFILES_ONLY"}, documentation(receipt_path))
    edge("run_commit", run, "commit:usl:" + receipt["sourceCommit"])
    edge("run_receipt", run, source(receipt_path))
    for pin in receipt["sources"]:
        uid = source(pin["path"], receipt["sourceCommit"])
        assert resources[uid]["metadata"]["sha256"] == pin["sha256"], "historical receipt source drift"
        edge("run_source", run, uid)
    for name in receipt["tests"]:
        uid = node("test:usl-clean-git:" + hashlib.sha256(name.encode()).hexdigest(), "TestObservation",
                   {"name": name, "status": "HISTORICAL_PASS", "runtimeRerun": "NOT_RUN", "recordedAt": receipt["recordedAt"]}, documentation(receipt_path))
        edge("run_test", run, uid)
        edge("test_acceptance", uid, "acceptance:" + name.split(":", 1)[0])
    for short in receipt["implementations"]:
        edge("assessment_run", "assessment:usl-package:" + short, run)

    verification = [task for task in catalog["remaining"] if "verificationArea" in task]
    inputs_by_id = {row["id"]: row for row in catalog["verificationInputs"]}
    for row in catalog["verificationInputs"]:
        node(row["id"], "VerificationInput", row)
    for item in catalog["remaining"]:
        node(item["id"], "RemainingTask", item)
    evidence_revision = catalog["verificationEvidenceCommit"]
    verification_nodes = set(inputs_by_id)
    for task in verification:
        uid = task["id"]
        resources[uid]["types"].append(NS + "VerificationTask")
        edge("snapshot_verification", catalog["id"], uid, "PLANNING_RELATION")
        for required in task["requiredInputs"]:
            edge("verification_requires", uid, required, "PLANNING_RELATION")
        for path in task["evidencePaths"]:
            basis = source(path, evidence_revision)
            edge("verification_baseline", uid, basis)
            verification_nodes.add(basis)
    edge("snapshot_next", catalog["id"], catalog["nextTask"], "PLANNING_RELATION")
    for item in catalog["remaining"]:
        edge("refines_package", item["id"], item["packageId"], "PLANNING_RELATION")
        for prior in item["dependsOn"]:
            edge("remaining_depends_on", item["id"], prior, "PLANNING_RELATION")
        edge("remaining_source", item["id"], source(completion_path))
        detail = item.get("sourcePath") or ("docs/PORTABLE_TRANSFER_GIT_STATE.md" if item["packageId"] in ("package:CP02", "package:CP03") else "docs/RULE_WEIGHT_REVIEW.md" if item["packageId"] in ("package:CP21", "package:CP22") else receipt_path)
        edge("remaining_source", item["id"], source(detail))
    for item in catalog["hswmFacets"]:
        node(item["id"], "HswmAssessment", item)
        edge("snapshot_facet", catalog["id"], item["id"])
        edge("facet_source", item["id"], source(item["sourcePath"]))
    # Keep the actual user text and AI classification separate; do not update KG canon.
    scope_path = "research/architecture/hswm-like.plan.json"
    for item in read_json(scope_path)["scopeCorrections"]:
        node(item["id"], "UserStatement", item, documentation(scope_path))
        edge("statement_source", item["id"], source(scope_path))
    philosophy = catalog["philosophy"]
    nested = {"userStatements", "context", "candidates", "dimensions", "comparison"}
    node(philosophy["id"], "EvaluationFrame", {k: v for k, v in philosophy.items() if k not in nested})
    edge("snapshot_philosophy", catalog["id"], philosophy["id"])
    for statement in philosophy["userStatements"]:
        node(statement["id"], "UserStatement", statement)
        edge("frame_statement", philosophy["id"], statement["id"])
    context = philosophy["context"]
    node(context["id"], "EvaluationContext", context)
    edge("frame_context", philosophy["id"], context["id"], "PLANNING_RELATION")
    for candidate in philosophy["candidates"]:
        node(candidate["id"], "EvaluationCandidate", candidate)
        edge("frame_candidate", philosophy["id"], candidate["id"], "PLANNING_RELATION")
    for dimension in philosophy["dimensions"]:
        node(dimension["id"], "EvaluationDimension", dimension)
        edge("frame_dimension", philosophy["id"], dimension["id"], "PLANNING_RELATION")
        for package in dimension["packageIds"]:
            edge("dimension_package", dimension["id"], package, "PLANNING_RELATION")
    comparison = philosophy["comparison"]
    node(comparison["id"], "ComparisonProposal", comparison)
    edge("frame_comparison", philosophy["id"], comparison["id"], "PLANNING_RELATION")
    edge("comparison_context", comparison["id"], context["id"], "PLANNING_RELATION")
    edge("comparison_statement", comparison["id"], comparison["sourceStatementId"])
    for candidate in comparison["candidateIds"]:
        edge("comparison_candidate", comparison["id"], candidate, "PLANNING_RELATION")
    for facet in catalog["hswmFacets"]:
        edge("frame_operational_context", philosophy["id"], facet["id"])
    for item in catalog["competencyQuestions"]:
        node(item["id"], "CompetencyQuestion", item)

    coverage = repository_inventory(base)
    inputs = projection_inputs()
    section_counts = Counter(item["section"] for item in coverage["artifacts"])
    for section, count in sorted(section_counts.items()):
        section_id = node("section:usl-lineage:" + section, "RepositorySection",
                          {"section": section, "artifactCount": count, "sourceCommit": base})
        edge("snapshot_section", catalog["id"], section_id)
    for artifact in coverage["artifacts"]:
        assert artifact["gitType"] == "blob", "Gitlink requires an explicit owner reference binding"
        uid = source(artifact["path"])
        resources[uid]["metadata"].update({k: artifact[k] for k in ("mode", "gitType", "gitObject", "bytes", "section")})
        edge("section_artifact", "section:usl-lineage:" + artifact["section"], uid)
    for document in coverage["graphs"]:
        uid = source(document["path"])
        resources[uid]["types"].append(NS + "GraphDocument")
        resources[uid]["metadata"].update({"nativeSchema": document["schema"], "nativeScope": document["scope"],
            "nativeResources": len(document["resources"]), "nativeLinks": len(document["links"]),
            "nativeMeanings": len(document["meanings"])})
        edge("snapshot_graph", catalog["id"], uid)
        for work in document["work"]:
            metadata = work["metadata"]
            reference = node(work_uid(document["path"], work["nativeId"]), "WorkReference",
                {"graphPath": document["path"], "nativeId": work["nativeId"], "selector": work["selector"],
                 "nativeTypes": work["nativeTypes"], "nativeStatus": metadata.get("status", "NOT_DECLARED"),
                 "title": metadata.get("title", metadata.get("workItem", work["nativeId"])),
                 "nativeMetadataDigest": sha(encoded(metadata).encode()), "sourceCommit": base,
                 "scope": "SOURCE_DECLARATION_NOT_NEW_EXECUTION", "authority": "SECONDARY_AI"}, documentation(document["path"]))
            edge("document_work", uid, reference)
    for item in inputs:
        uid = node("input:usl-lineage:" + hashlib.sha256(item["path"].encode()).hexdigest()[:24], "ProjectionInput", item,
                   {"kind": "workspace", "workspace": "usl", "path": item["path"], "relation": "documentation", "digest": item["sha256"]})
        edge("snapshot_input", catalog["id"], uid)
    for (revision, _), uid in sources.items():
        edge("source_revision", uid, "commit:usl:" + revision)

    profile = {"schema": "usl-domain-profile/v1", "id": NS + "profile", "version": "1", "closedMeanings": True,
        "meanings": [{"id": d["id"], "allowExtraRoles": False,
            "roles": [{"role": role, "required": True, "types": [NS + kind], "metadata": []}
                      for role, kind in d["roles"]]} for d in definitions.values()]}
    graph["meanings"] = [{"id": d["id"], "description": d["description"]} for d in definitions.values()]
    # Direct domain RDF is separate from the native USL link projection. Edge
    # records retain status and attribution instead of implying unqualified truth.
    ref = lambda x: {"@id": x}
    trace_nodes = []
    for item in graph["resources"]:
        scalar = {"l:" + k: v for k, v in item["metadata"].items() if isinstance(v, (str, bool, int, float))}
        value = {"@id": item["id"], "@type": item["types"], **scalar}
        if PROV + "Activity" in item["types"]:
            value.update({"prov:wasAssociatedWith": ref("agent:usl-lineage"), "prov:used": ref("input:usl-lineage:catalog")})
        # Generating this view did not generate Git commits, user utterances,
        # old plans, source blobs, or historical test results. Attribute only
        # the new snapshot/AI assessments to the current projection activity.
        elif any(NS + kind in item["types"] for kind in ("Snapshot", "Milestone", "PackageAssessment", "HswmAssessment", "RemainingTask", "EvaluationFrame", "EvaluationContext", "EvaluationDimension", "ComparisonProposal")):
            value["prov:wasGeneratedBy"] = ref("activity:usl-lineage")
        trace_nodes.append(value)
    for item in edges:
        trace_nodes.extend([
            {"@id": item["from"], "l:" + item["predicate"]: ref(item["to"])},
            {"@id": item["id"], "@type": "l:Relationship", "l:from": ref(item["from"]), "l:to": ref(item["to"]),
             "l:predicate": item["predicate"], "l:status": item["status"], "l:authority": "SECONDARY_AI",
             "prov:wasDerivedFrom": ref("input:usl-lineage:catalog")}])
    trace = {"@context": {"l": NS, "prov": PROV}, "@graph": trace_nodes}
    inventory = {"schema": "usl-development-lineage-inventory/v1", "sourceCommit": base,
                 "coverageScope": catalog["coverageScope"], "commits": commits,
                 "repository": coverage, "projectionInputs": inputs,
                 "sources": [resources[uid]["metadata"] for uid in sources.values()],
                 "counts": {"commits": len(commits), "milestones": len(catalog["milestones"]), "packages": len(completion["packages"]),
                            "remainingTasks": len(catalog["remaining"]), "hswmFacets": len(catalog["hswmFacets"]),
                            "artifacts": len(coverage["artifacts"]), "nativeGraphs": len(coverage["graphs"]),
                            "workReferences": sum(len(d["work"]) for d in coverage["graphs"]),
                            "resources": len(resources), "links": len(edges)}}
    # A bounded induced view works with the ordinary CLI budget. Full history
    # remains available through an explicitly budgeted, deny-all MCP connection.
    next_ids = {catalog["id"], catalog["userRequest"]["id"], "sym:Concept:usl",
                "input:usl-lineage:catalog", "activity:usl-lineage", "agent:usl-lineage"}
    next_ids.update(x["id"] for x in catalog["remaining"])
    next_ids.update(x["packageId"] for x in catalog["remaining"])
    next_ids.update(verification_nodes)
    next_graph = {**graph, "resources": [r for r in graph["resources"] if r["id"] in next_ids],
                  "links": [link for link in graph["links"] if all(p["resource"] in next_ids for p in link["participants"])]}
    philosophy_ids = {catalog["id"], philosophy["id"], context["id"], comparison["id"],
                      "input:usl-lineage:catalog", "activity:usl-lineage", "agent:usl-lineage"}
    for field in ("userStatements", "candidates", "dimensions"):
        philosophy_ids.update(item["id"] for item in philosophy[field])
    philosophy_ids.update(item["id"] for item in catalog["hswmFacets"])
    philosophy_graph = {**graph, "resources": [r for r in graph["resources"] if r["id"] in philosophy_ids],
                        "links": [link for link in graph["links"] if all(p["resource"] in philosophy_ids for p in link["participants"])]}
    def view(ids, links=None):
        selected = set(ids) | {"input:usl-lineage:catalog", "activity:usl-lineage", "agent:usl-lineage"}
        return {**graph, "resources": [r for r in graph["resources"] if r["id"] in selected],
                "links": [link for link in graph["links"] if all(p["resource"] in selected for p in link["participants"])] if links is None else links}
    overview_ids = next_ids | philosophy_ids | {r['id'] for r in graph['resources'] if any(NS + kind in r['types'] for kind in ('RepositorySection', 'GraphDocument', 'WorkReference'))}
    views = {"views/overview.graph.json": view(overview_ids)}
    for section in section_counts:
        ids = {catalog['id'], 'section:usl-lineage:' + section, 'commit:usl:' + base}
        ids.update(source(a['path']) for a in coverage['artifacts'] if a['section'] == section)
        views['views/section-' + section + '.graph.json'] = view(ids)
    visited = set()
    for start in range(0, len(graph['links']), 96):
        links = graph['links'][start:start + 96]
        ids = {p['resource'] for link in links for p in link['participants']}
        visited.update(ids)
        views[f"views/page-{start // 96 + 1:03d}.graph.json"] = view(ids, links)
    isolated = set(resources) - visited
    if isolated:
        views[f"views/page-{len(graph['links']) // 96 + 2:03d}.graph.json"] = view(isolated, [])
    connections = {"usl-development-lineage": {"graph": "views/overview.graph.json", "profile": "profile.json", "namespace": "usl.development.lineage", "format": "resource-graph"}}
    for name in views:
        connections['usl-lineage-' + name.removeprefix('views/').removesuffix('.graph.json')] = {"graph": name, "profile": "profile.json", "namespace": "usl.development.lineage", "format": "resource-graph"}
    inventory['views'] = list(views)
    outputs = {"graph.json": graph, "profile.json": profile, "trace.jsonld": trace,
               "next.graph.json": next_graph, "philosophy.graph.json": philosophy_graph,
               "mcp.json": {"allowedLocators": [], "maxResources": 64, "maxInputBytes": 16777216, "maxOutputBytes": 16777216,
                   "programs": {}, "connections": connections},
               "bindings.json": {"schema": "usl-resource-bindings/v1", "resources": bindings[:1024]},
               "bindings-extra.json": {"schema": "usl-resource-bindings/v1", "resources": bindings[1024:]},
               "selections.json": selections, "inventory.json": inventory,
               "host.json": {"schema": "usl-cli-host/v1", "bindings": "bindings.json", "workspaces": {"usl": "../.."}, "maxSourceBytes": 1048576, "actions": []}, **views}
    rendered = {FOLDER + "/" + name: encoded(value) for name, value in outputs.items()}
    locked = sorted([*LOCKED, *[FOLDER + '/' + name for name in views]])
    rows = [
        "# USL 개발 변천사와 남은 작업", "",
        "기존 그래프는 CP03 작업 상태 복원·재연결 제안의 인수 근거까지 갖고 있다. 이번 뷰는 흩어진 계획·실행 기록을 Git 이력과 연결한다. **철학적 HSWM 최적화 정도와 특정 HSWM 소프트웨어의 실행 준비는 별도 평가다.** live HSWM 실행·학습 미입증을 철학적 HSWM 점수 0으로 해석하지 않는다.", "",
        f"기준 Git `{base}`, 기록일 {catalog['recordedOn']}. 이 기준에서 도달 가능한 **{len(commits)}개 커밋과 부모 관계 전체**, AI가 선정한 **{len(catalog['milestones'])}개 주요 단계**, 기존 **{len(completion['packages'])}개 CP 작업**, **{len(catalog['remaining'])}개 세부 작업 명세**, **{len(catalog['hswmFacets'])}개 HSWM 연결 평가**를 담았다.", "",
        "Git 메시지는 저장소 기록이고 단계 분류는 SECONDARY_AI다. 사용자 원문은 별도 UserStatement이며, 연결이나 분류가 canon·권한·실행 성공을 만들지 않는다. 아래 전체 파일 색인은 기준 revision의 저장소 범위이며 비공개·ignored 파일, 외부 저장소 원문, 기록되지 않은 대화·실행은 포함하지 않는다.", "",
        "커밋 노드는 전체 Git object ID·tree·부모·제목과 `authoredAt`(작성자 시각), `committedAt`(커미터 시각)을 시간대와 함께 보존한다. `git://github.com/gj3447/USL@<전체 커밋 ID>`는 커밋을, 뒤에 `:파일경로`를 붙이면 해당 판본의 파일을 가리킨다. Source → Commit의 `source_revision` 관계로 파일과 커밋을 탐색한다. Git의 replace overlay를 배제한 원래 객체를 기준으로 수집한다.", "",
        "두 시각은 Git 객체에 기록된 값이며 작성자가 지정할 수 있다. 실제 작업 시각·서버 수신 시각·서명된 타임스탬프를 증명하지 않는다. 일반 resolver 응답의 `resolvedAt`은 조회 시각이다. 커밋 시각은 이 이력 그래프/`inventory.json`의 metadata로 별도 조회한다. 범용 Git metadata 조회 명령이 자동 추가된 것은 아니다.", "",
        "## 최신 저장소 내용과 개별 그래프", "",
        f"기준 revision의 추적 파일 **{len(coverage['artifacts'])}개 전부**를 경로·Git object·mode·bytes·SHA-256으로 연결했다. **{len(coverage['graphs'])}개 USL resource graph**의 native resource/meaning/link ID 전체와 **{sum(len(d['work']) for d in coverage['graphs'])}개 작업 참조**를 [inventory](../research/development-lineage/inventory.json)에 보존한다. 모든 파일은 섹션 → Source → Commit으로 탐색하고, 개별 그래프는 Snapshot → GraphDocument → WorkReference로 탐색한다.", "",
        "파일 색인은 모든 문장을 의미 관계로 자동 분해했다는 뜻이 아니다. 실제 의미·역할·출처는 연결된 원본 그래프에 유지한다. 동일한 native ID가 여러 문서에 있어도 합치지 않으며 `graphPath + nativeId + selector`로 정확한 원문을 가리킨다. 과거 계획의 PLANNED와 후속 구현의 IMPLEMENTED_BOUNDED/VERIFIED를 모두 보존한다. 아래 상태는 해당 원문 선언이며 이번 실행의 검증 결과가 아니다.", "",
        "| 저장소 영역 | 추적 파일 |", "|---|---:|",
        *[f"| `{section}` | {count} |" for section, count in sorted(section_counts.items())], "",
        "| 원본 그래프 | 자원 / 연결 | 작업 참조 |", "|---|---:|---:|",
        *[f"| [{d['path']}](../{d['path']}) | {len(d['resources'])} / {len(d['links'])} | {len(d['work'])}" + (" (과거 자기 투영; 재귀 확장 제외)" if d['scope'] == 'PRIOR_SELF_PROJECTION' else "") + " |" for d in coverage['graphs']], "",
        "### 최근 작업 상태", "",
        "| 원본 그래프 | native 작업 ID | 선언된 상태 |", "|---|---|---|",
        *[f"| `{d['path']}` | `{w['nativeId']}` | `{w['metadata'].get('status', 'NOT_DECLARED')}` |" for d in coverage['graphs'] if d['path'] in {"research/native-development/implementation/graph.json", "research/ecosystem-completion/plan.graph.json", "research/architecture/syntax-cli.graph.json"} for w in d['work']], "",
        "Native의 P04/P07/P11/P12는 원문에서 PLANNED다. CLI C02/C03/C04의 현재 완료 상태와 검증 판본은 위 작업 표와 [Core CLI 기록](CORE_CLI_PLAN.md)을 따른다. 생태계 T01–T09의 VERIFIED는 각 원문이 제한한 실행 범위다. CP 잔여 작업과 이들 작업은 서로 다른 범위이며 한쪽의 완료를 다른 쪽에 자동 적용하지 않는다. 과거 native 계획의 DGX 미실행 선언은 이후 DGX 검증 근거를 대체하지 않는다. 최신 근거는 [native 구현](NATIVE_IMPLEMENTATION.md)과 [생태계 통합](ECOSYSTEM_INTEGRATION.md)을 함께 따라간다.", "",
        "### 갱신과 최신성 검사", "",
        "`--check`는 고정 revision의 재현성만 검사한다. `--check-current`는 HEAD·index·작업 트리·미추적 파일까지 대조해 새 내용이나 변경·삭제가 있으면 STALE로 실패한다. 이 뷰를 만드는 정확한 입력/생성물 경로만 자기 참조 예외다. 입력은 별도 `projectionInputs`에 현재 bytes digest를 보존하고 생성물은 재생성 일치를 검사한다. 커밋 이후 이력 변경만 있어도 파일 내용이 같으면 같은 내용 범위이며, 추가 커밋 수를 출력한다.", "",
        "```sh", "python3 -B scripts/build-development-lineage.py --check-current", "python3 -B scripts/test_lineage_coverage.py", "```", "",
        "## 철학적 HSWM과 소프트웨어 구현", "",
        philosophy["interpretation"], "",
        "사용자는 주어진 범위에서 CHU가 최대로 최적화된 정도를 HSWM 수치로 볼 수 있다고 설명했다. 이어 현재 HSWM 소프트웨어는 미약하며 표준 그래프 엔지니어링의 HSWM 정도가 더 높을 수도 있다고 평가했다. 두 발화는 [결정 기록](DECISIONS.md)과 catalog의 `philosophy.userStatements`에 원문으로 보존했다. **사용자가 제시한 철학적 방향·평가와, 실제 비교 측정 결과는 구분한다.**", "",
        "현재 HSWM 소프트웨어를 만점의 정의나 유일한 구현으로 두지 않는다. 표준 그래프 기술을 조합한 구성도 같은 목적·제약에서 더 좋은 결과를 낼 수 있다. 이는 비교 가능한 가설이며 이번 작업이 특정 구현의 우위를 입증한 것은 아니다. 규격 문서나 기술 계열 자체를 실행 가능한 후보와 동일시하지 않고 각각 구체적 구성·revision을 선택해야 한다.", "",
        f"평가 초안의 목적: {context['objective']} 범위: {context['scope']}", "",
        "| 제안한 평가 축 | 측정할 내용 | 근거를 제공할 기존 작업 |", "|---|---|---|",
        *[f"| {d['label']} | {d['proposal']} | {', '.join(d['packageIds'])} |" for d in philosophy["dimensions"]], "",
        "위 여섯 축과 측정 방법은 SECONDARY_AI 설계 제안이다. 철학 전체의 완성된 수학적 정의나 사용자가 지정한 가중치가 아니다. 먼저 축별 결과를 보존하고, 숫자 하나로 집계하려면 정규화·가중치·집계 규칙과 선택 주체를 명시한다. 이 평가 가중치를 HSWM의 canonical W와 자동으로 동일시하지 않는다.", "",
        "수치 비교 전에 고정할 항목:", "",
        *["- " + item for item in context["requiredBeforeNumericScore"]], "",
        "필수 의미·출처·owner 범위 제약 위반은 다른 축의 높은 값으로 상쇄하지 않는다. 같은 조건의 유한 시험으로 해당 작업 범위에서의 우위는 평가할 수 있지만, 관측된 최고값을 CHU 전체의 전역 최적점이라고 부르지 않는다.", "",
        "현재 두 후보의 점수는 **null / NOT_MEASURED**, 우위는 **UNDETERMINED**, 최적성은 **NOT_PROVEN**이다. workload·구성 revision·측정법·정규화·가중치가 아직 정해지지 않았기 때문이다. HSWM 프로그램에 연결되지 않았거나 `NOT_READY`라는 이유만으로 0점을 부여하지 않는다. 노드 수·표준 이름·HSWM이라는 명칭에도 자동 가산점을 주지 않는다.", "",
        "[철학적 평가 뷰](../research/development-lineage/philosophy.graph.json)에서 두 후보와 비교 가설을 기존 USL로 조회한다:", "",
        "```sh",
        "npm run usl -- adapt --format resource-graph --graph research/development-lineage/philosophy.graph.json --profile research/development-lineage/profile.json --namespace usl.development.lineage --operation context --focus evaluation:hswm-philosophy:usl-v1 --target comparison:hswm-philosophy:standards-vs-software --compact",
        "```", "",
        "새 평가 엔진이나 학습기를 만든 것은 아니다. USL은 기준·대상·맥락·원문·측정 근거의 연결을 보존하고, 실제 측정과 최적화는 선택한 소비자 프로그램이 수행하는 기존 경계를 유지한다. 기존 CP 개발 순서도 이 관점으로 평가하되 새 점수 체계가 완성될 때까지 개발을 중단하지 않는다.", "",
        "## 연결 구조", "", "```mermaid", "flowchart LR",
        "  Requirement[기존 요구사항] --> Task[원래 과제] --> Package[기존 CP 작업]",
        "  Package --> Remaining[세부 잔여 작업과 NOT_RUN 인수 조건]",
        "  Milestone[주요 개발 단계] --> Package",
        "  Milestone --> Commit[Git 커밋과 부모]",
        "  Milestone --> Source[revision과 digest가 고정된 원문]",
        "  Assessment[현재 범위 평가] --> Package",
        "  Assessment --> Run[과거 검증 실행] --> Test[개별 테스트] --> Acceptance[기존 인수 조건]",
        "  Run --> Commit", "  Run --> Source", "  HSWM[HSWM 연결 수준 평가] --> Source", "```", "",
        "그림은 읽기 순서다. 실제 관계 방향·역할·타입·필수 cardinality는 [profile](../research/development-lineage/profile.json)에 명시했다. 각 관계는 두 역할을 정확히 하나씩 갖는다. `parent`는 자식→부모, 의존 관계는 후속→선행이다. Git 부모 관계와 개별 의존 관계에만 비순환 검사를 적용하며, 그래프 전체에 DAG를 강제하지 않는다.", "",
        "## 기존 CP 계획의 잔여 작업", "",
        "기존 [CP01–CP23 계획](COMPLETION_PLAN.md)을 대체하거나 범위를 줄이지 않는다. 아래는 CP 범위의 우선순위이며 위 native·CLI·생태계 작업과 함께 확인한다. CP08–20 등의 메모리 anchor·표준 교환·다기기 revision·CLI 호환성도 원래 ID와 의존성·인수 조건 그대로 연결되어 있다.", "",
        "| 세부 작업 | 원래 작업 | 선행 | 완료 조건 / 반드시 거부할 경우 |", "|---|---|---|---|",
    ]
    closeouts = [m for m in catalog["milestones"] if "closeout" in m]
    if closeouts:
        summary = closeouts[-1]["closeout"]
        closing_rows = ["## 이전 작업의 기록 마감", "",
            f"당시 내용 판정 기준은 `{summary['sourceCutoff']}`다. 후속 실행 결과는 [검증 기록](../audit/README.md)에서 확인한다.", ""]
        for field, title in [("delivered", "범위 내 산출물"), ("verificationBoundaries", "검증 근거와 한계"),
                             ("remaining", "남은 구현·검증"), ("externalConditions", "외부 조건")]:
            closing_rows += ["### " + title, "", *["- " + value for value in summary[field]], ""]
        closing_rows += [summary["stopCondition"], "", "재개할 경우: " + summary["nextIfResumed"], ""]
        rows[8:8] = closing_rows
    readiness = {"READY_LOCAL": "지금 착수 가능", "AWAITING_INPUT": "외부 입력 대기"}
    gap_rows = ["## 네 영역의 검증 작업계획", "",
                "RDF 1.2 구문과 미확립 프로필 목록은 지금 조사할 수 있다. 나머지 세 작업은 담당자가 장치 또는 운영 집계를 제공하면 각각 착수한다. 아래 판정 기준은 제안이며 실행 결과는 기준 관측에만 기록했다.", ""]
    for task in verification:
        needed = " / ".join(inputs_by_id[key]["description"] for key in task["requiredInputs"])
        refs = " · ".join(f"[{p}]({REPO}/blob/{evidence_revision}/{p})" for p in task["evidencePaths"])
        gap_rows += [f"### {task['title']}", "",
                     f"`{task['id']}` · {task['packageId']} · {task['owner']} · {readiness[task['startCondition']]}", "",
                     f"{task['baseline']} {refs}", "",
                     f"- 필요 입력 — {needed}",
                     f"- 첫 작업 — {task['nextAction']}",
                     f"- 판정 기준 — {task['acceptance']}",
                     f"- 반례 — {task['negativeCase']}",
                     f"- 산출물 — {task['deliverable']}", ""]
    rows[8:8] = gap_rows
    for item in catalog["remaining"]:
        if "verificationArea" in item:
            continue  # The scoped verification contracts are rendered in full above.
        prior = ", ".join(x.rsplit(":", 1)[1] for x in item["dependsOn"]) or "없음"
        rows.append(f"| `{item['id'].rsplit(':', 1)[1]}` · {item['title']} | {item['packageId']} | {prior} | {item['acceptance']} / {item['negativeCase']} |")
    rows += ["", f"현재 다음 작업은 **{catalog['nextTask'].rsplit(':', 1)[1]}**다. 각 CP 의존 조건을 유지하며, 실제 HSWM 접근·실행·적용은 owner workflow의 별도 범위다.", "",
        "위 세부 명세의 PLANNED / NOT_RUN은 원래 계획 상태로 보존한다. 현재 구현·실행 결과는 [감사 기록](../audit/README.md)과 [native 구현](NATIVE_IMPLEMENTATION.md)을 함께 확인한다. 이 계획 노드 수를 현재 미완료 개수로 집계하지 않는다. CP의 `NO_NEW_ACCEPTANCE_IMPORTED`는 기존 CP 인수 그래프에 추가 실행 근거를 가져오지 않았다는 뜻이며, 실패·미구현을 새로 전수 확인했다는 뜻이 아니다.", "",
        "## 개발 변천사", "",
        "아래는 주요 변화만 추린 해설이다. 중간 수정·근거 갱신을 포함한 전체 커밋과 정확한 부모는 [inventory](../research/development-lineage/inventory.json)에 있다. GitHub 게시 여부는 확인하지 않았으며 모든 source hash는 로컬 Git 객체의 파일 바이트로 검사한다.", "",
        "| 주요 단계 | Git revision | 원문 경로 (해당 revision) |", "|---|---|---|",
    ]
    rows += [f"| {x['title']} | `{x['commit'][:12]}` | `{x['sourcePath']}` |" for x in catalog["milestones"]]
    rows += ["", "## 검증 근거를 읽는 방법", "",
        f"최신 clean Git receipt는 `{receipt['sourceCommit']}`에서 실행한 **{len(receipt['tests'])}개 PASS**를 기록한다. 이를 RecordedRun·TestObservation으로 가져와 각각 CP 인수 조건 및 당시 소스 pin과 연결했다. **이번에 51개 런타임 테스트를 다시 실행했다는 뜻은 아니다.** 과거 receipt·원래 PLANNED/NOT_RUN 계획은 수정하지 않는다.", "",
        "파일 전용 PT03의 `GIT_PENDING`과 CP03 Git 복원 성공은 서로 다른 profile의 관측이다. CP03의 LOCAL_STATE_PROFILE_CASES_PASS도 통합 dirty exporter·CLI·고급 Git 상태·다른 OS·실기기·crash recovery 완료를 뜻하지 않는다.", "",
        "## HSWM화 감사", "",
        "| 확인한 연결 | 증거 수준 | 한계 |", "|---|---|---|",
    ]
    rows += [f"| `{x['id'].rsplit(':', 1)[1]}` | `{x['status']}` | {x['finding']} |" for x in catalog["hswmFacets"]]
    rows += ["", "원문 근거: [HSWM 연결](HSWM_CONNECTION.md), [adapter 경계](HSWM_INTEGRATION.md), [W 검토](RULE_WEIGHT_REVIEW.md), [세션 연결](../connections/hswm-likeness/README.md). H/S/W/M 약자의 의미를 이 작업에서 새로 정의하지 않았다. soft coefficient·후보 제안·합성 outcome을 canonical W·실제 개선·적용 결과와 동일시하지 않는다.", "",
        "현재 이 개발 이력의 `hswmExecution=NOT_READY`, `hswmAuthority=NOT_GRANTED`, `operationalLearning=NOT_ESTABLISHED`는 **특정 소프트웨어 통합·실행 경로**의 상태다. 철학적 최적화 정도는 별도 `NOT_MEASURED`이며 이 값들을 0점으로 환산하지 않는다. 원격 KG에는 새 그래프를 쓰지 않았고 HSWM 외부 경로를 읽거나 실행하지 않았다. 기존 KG bridge의 PUBLISHED_DRAFT / PROPOSED는 그 당시의 예비 안내 기록으로 보존한다.", "",
        "## USL 바인딩과 재현", "",
        "모든 graph resource는 [bindings](../research/development-lineage/bindings.json) 또는 재생성 `research/development-lineage/bindings-extra.json`에 바인딩되고 명시적 [selections](../research/development-lineage/selections.json)를 가진다. 각 바인딩 문서는 SDK의 1,024자원 한도를 지킨다. 두 문서를 하나의 SDK 문서로 합쳐 실행하지 않고, 필요한 자원·관계·출처로 범위를 좁혀 실행한다. 검증기는 모든 자원과 모든 관계를 나눠 두 root 사이 이동을 검사한다. Git commit·원문 snapshot은 immutable Git locator를 사용하고, 현재 생성 입력은 별도의 workspace 표현과 digest를 가진다. 설명 표현을 고른 것은 원문 증거를 읽은 것이 아니다.", "",
        "[host](../research/development-lineage/host.json)의 root는 저장소 상대 경로 `../..`이고 actions는 비어 있다. 개인 절대 경로·credential을 저장하지 않는다. 별도 폴더 배치에서는 owner가 root mapping을 바꾸되 기존 resource ID·역할은 유지한다. 실제 source 파일 내용 검사는 Git pin 검사로 수행하며, binding 자체는 파일 읽기 권한이나 내용 검증을 대신하지 않는다.", "",
        "```sh", "python3 -B scripts/build-development-lineage.py", "python3 -B scripts/build-development-lineage.py --check",
        "node --import tsx scripts/validate-development-lineage.ts",
        "python3 -B scripts/validate-development-lineage.py", "```", "",
        "다음 작업 조회는 기본 CLI 한도 안의 유도 부분 그래프를 사용한다. 원래 노드 ID·metadata·역할을 바꾸지 않고 선택된 노드 사이 관계만 담는다.", "",
        "```sh",
        f"npm run usl -- adapt --format resource-graph --graph research/development-lineage/next.graph.json --profile research/development-lineage/profile.json --namespace usl.development.lineage --operation context --focus {catalog['id']} --target {catalog['nextTask']} --compact",
        "```", "",
        "전체 `graph.json`은 검증·교환용 색인이다. 전체를 한 번에 컴파일하면 코어 contract 한도를 넘으므로 실행용 MCP는 `views/overview.graph.json`을 기본으로 사용한다. `usl-lineage-section-src` 같은 영역별 연결과 `usl-lineage-page-001` 같은 완전 커버리지 페이지를 같은 설정에 등록한다. 각 뷰는 원본 ID·역할·metadata·출처를 보존하고, 페이지 합집합의 자원·관계가 전체 색인과 정확히 일치하는지 검증한다. 허용 locator는 비어 있고 외부 HSWM 연결이나 쓰기 동작을 등록하지 않는다.", "",
        "```sh", "npm run usl -- mcp --config research/development-lineage/mcp.json", "```", "",
        'MCP `context` 입력 예: `' + json.dumps({"connection":"usl-development-lineage","query":{"focus":catalog["id"],"target":catalog["nextTask"],"maxHops":1,"maxResources":64},"compact":True}, separators=(",", ":")) + '`. 설정은 [mcp.json](../research/development-lineage/mcp.json)에 있다.', "",
        "Python RDF 검증은 기존 `scripts/requirements-standards.txt` 환경을 사용한다. TypeScript 검사는 기존 USL adapter/profile과 JSON-LD 변환, 두 임시 root 사이 바인딩 이동 시 ID·역할·원문 locator 보존을 검사한다. Python 검사는 실제 RDF/SHACL, 질의의 정확한 결과 집합, Git 부모·소스 hash·작업 의존성, 과장된 완료/권한 주장을 포함한 음성 사례를 검사한다. 런타임 기능 구현 인수와는 별도다.", "",
        "[catalog](../research/development-lineage/catalog.json) → [생성기](../scripts/build-development-lineage.py) → [USL graph](../research/development-lineage/graph.json) · JSON-LD/RDF `research/development-lineage/trace.jsonld` · [SHACL](../schemas/development-lineage/lineage.shacl.ttl). JSON-LD/RDF와 PROV-O 매핑·SHACL 구조 검증을 실제 사용하지만 프로젝트 어휘 자체가 보편 표준이거나 USL이 모든 그래프 표준의 상위호환이라는 주장은 하지 않는다.", "",
        "갱신할 때는 catalog의 기준 commit과 새 단계·남은 작업을 실제 근거로 수정한 뒤 생성·검증한다. 미래 PASS를 쓰거나 옛 receipt를 덮어쓰지 않는다. 모든 커밋을 매번 포함하려고 생성 결과 자신의 commit을 재귀적으로 pin할 필요는 없다.", "",
        "그래프·색인·바인딩·MCP 설정·실행용 뷰는 모두 재생성 산출물이라 Git에 중복 저장하지 않는다. 원본 catalog·코드·Git revision과 아래 digest lock을 보존한다. `python3 -B scripts/build-development-lineage.py`로 생성하며, `--check`는 메모리에서 다시 만든 bytes의 SHA-256을 lock과 비교한다(파일이 있으면 bytes도 비교). 기존 커밋의 역사적 산출물은 Git 이력에 남는다.", "",
        "| 재생성 산출물 (Git 제외) | SHA-256 | bytes |", "|---|---|---|",
        *[lock_row(path, rendered[path]) for path in locked], "",
    ]
    # Ignored generated files are available after hydration, but are not GitHub
    # links in a fresh checkout. Keep the committed catalog/schema links intact.
    rendered["docs/DEVELOPMENT_LINEAGE.md"] = re.sub(
        r"\[([^\]]+)\]\(\.\./(research/development-lineage/[^)]+)\)",
        lambda match: f"`{match[2]}` ({match[1]}; 재생성)" if generated_path(match[2]) else match[0],
        "\n".join(rows))
    return rendered, inventory


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare generated artifacts with the pinned catalog without writing")
    parser.add_argument("--check-current", action="store_true", help="Also reject unindexed current repository content; implies --check")
    args = parser.parse_args()
    args.check = args.check or args.check_current
    outputs, inventory = build()
    committed_doc = (ROOT / DOC).read_text() if args.check else ""
    hydration = {}
    for path, value in outputs.items():
        target = ROOT / path
        if args.check and path != DOC:
            assert lock_row(path, value) in committed_doc.split("\n"), f"generated artifact drift (digest lock): {path}"
            if target.is_file():
                assert target.read_text() == value, f"generated artifact drift: {path}"
                hydration[path] = "BYTES_MATCH"
            else:
                hydration[path] = "NOT_HYDRATED"
        elif args.check:
            assert target.read_text() == value, f"generated artifact drift: {path}"
        else:
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(value)
    freshness = {}
    if args.check_current:
        drift = current_drift(inventory["sourceCommit"])
        assert not drift, "STALE: update catalog sourceCommit and regenerate; changed paths: " + ", ".join(drift)
        freshness = {"currentContent": "MATCH", "commitsAfterSnapshot": int(git("rev-list", "--count", inventory["sourceCommit"] + "..HEAD"))}
    print(json.dumps({"mode": "CHECK" if args.check else "BUILD", **inventory["counts"], "sourceCommit": inventory["sourceCommit"], **freshness, **({"hydration": hydration} if args.check else {})}))
