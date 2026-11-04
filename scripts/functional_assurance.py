"""Compile the scoped USL completion contract. This tool never qualifies a release.

build writes only regenerable projections; check verifies them; status reports
planned qualification gaps; validate executes USL and independent RDF checks.
"""
import argparse
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
from functools import lru_cache

ROOT = Path(__file__).resolve().parents[1]
BASE = ROOT / "research/completion-plan"
INPUT = BASE / "functional-assurance.json"
NS = "urn:usl:functional-assurance:"
PROV = "http://www.w3.org/ns/prov#"
XSD = "http://www.w3.org/2001/XMLSchema#"
CORE = {"semantics", "read-boundaries", "provenance", "adapt-parity", "stdin", "package-bin", "release-evidence"}
EXTENSIONS = {"symbols": "symbols", "portable": "portable", "interchange": "interchange", "native": "native", "product": "end-to-end"}
BOUNDARIES = {"universalPerfection": "NOT_PROVEN", "semanticTruth": "NOT_EVALUATED", "authority": "NOT_GRANTED", "hswmLearning": "NOT_ESTABLISHED", "remotePublication": "NOT_PERFORMED"}
# Predicate -> ordered (role, domain/range) pairs. Exactly one of each role.
ROLES = {
    "has_profile": (("plan", "Plan"), ("profile", "Profile")),
    "requires": (("profile", "Profile"), ("requirement", "Requirement")),
    "extends": (("profile", "Profile"), ("prerequisite", "Profile")),
    "maps_to": (("requirement", "Requirement"), ("work", "WorkReference")),
    "has_case": (("requirement", "Requirement"), ("case", "AcceptanceCase")),
    "based_on": (("requirement", "Requirement"), ("source", "Source")),
    "documents": (("finding", "Finding"), ("requirement", "Requirement")),
    "fixed_by": (("finding", "Finding"), ("commit", "Commit")),
    "supported_by": (("finding", "Finding"), ("source", "Source")),
    "references": (("work", "WorkReference"), ("source", "Source")),
    "source_revision": (("source", "Source"), ("commit", "Commit")),
    "has_stage": (("plan", "Plan"), ("stage", "Stage")),
    "depends_on": (("stage", "Stage"), ("prerequisite", "Stage")),
    "schedules": (("stage", "Stage"), ("work", "WorkReference")),
    "responds_to": (("plan", "Plan"), ("statement", "UserStatement")),
    "about": (("plan", "Plan"), ("subject", "ConceptReference")),
    "uses_standard": (("plan", "Plan"), ("standard", "StandardReference")),
    "asks": (("plan", "Plan"), ("question", "CompetencyQuestion")),
    "has_execution": (("plan", "Plan"), ("execution", "ExecutionPlan")),
    "execution_request": (("execution", "ExecutionPlan"), ("statement", "UserStatement")),
    "execution_profile": (("execution", "ExecutionPlan"), ("profile", "Profile")),
    "has_unit": (("execution", "ExecutionPlan"), ("unit", "ExecutionUnit")),
    "unit_depends_on": (("unit", "ExecutionUnit"), ("prerequisite", "ExecutionUnit")),
    "unit_input": (("unit", "ExecutionUnit"), ("artifact", "PlannedArtifact")),
    "unit_output": (("unit", "ExecutionUnit"), ("artifact", "PlannedArtifact")),
    "unit_source": (("unit", "ExecutionUnit"), ("source", "Source")),
    "unit_work": (("unit", "ExecutionUnit"), ("work", "WorkReference")),
    "unit_requirement": (("unit", "ExecutionUnit"), ("requirement", "Requirement")),
    "unit_case": (("unit", "ExecutionUnit"), ("case", "AcceptanceCase")),
}
MEANINGS = {
    "has_profile": "Plan proposes this explicitly bounded qualification profile.",
    "requires": "Profile must satisfy this requirement before claiming qualification in its scope.",
    "extends": "Profile inherits all requirements of the prerequisite profile; no authority is inherited.",
    "maps_to": "Existing work contributes to this scoped requirement; not equivalence, full package completion, or replacement of original dependencies.",
    "has_case": "Requirement has a future positive or adversarial acceptance specification; not an executed test result.",
    "based_on": "AI requirement interpretation cites a pinned original source; not source ratification of the interpretation.",
    "documents": "Recorded finding identifies a risk relevant to the requirement.",
    "fixed_by": "Finding records a focused fix at this original commit, not universal correctness.",
    "supported_by": "Pinned code, regression definition or audit supports the recorded finding; not fresh execution evidence.",
    "references": "Work reference preserves the original native identity, selector and declared state in its owner document.",
    "source_revision": "Source bytes are pinned to this exact original Git revision.",
    "has_stage": "Plan proposes this bounded execution stage.",
    "depends_on": "Stage requires the preceding stage's stated exit condition; does not rewrite package dependencies.",
    "schedules": "Stage selects the contribution described in its exit condition, not necessarily the entire referenced package.",
    "responds_to": "AI proposal responds to the user's original request; does not imply user ratification.",
    "about": "Proposal concerns an existing concept reference; not an identity merge or KG write.",
    "uses_standard": "Proposal uses the stated standard within its declared scope, not a certification claim.",
    "asks": "Plan is intended to answer this competency question with inspectable evidence.",
    "has_execution": "Assurance proposal is refined by this bounded implementation work plan.",
    "execution_request": "Work plan responds to this original follow-up request, without rewriting the earlier request.",
    "execution_profile": "Work plan targets only this declared qualification profile.",
    "has_unit": "Work plan contains this planned local execution unit, not a completed activity.",
    "unit_depends_on": "Unit requires the prerequisite's accepted output; proposed implementation order, not a rewrite of native dependencies.",
    "unit_input": "Unit consumes this planned artifact contract after its producer completes; bytes are not asserted to exist.",
    "unit_output": "Unit is planned to produce this artifact contract; this relation is not an execution receipt.",
    "unit_source": "Unit uses this exact pinned implementation context as an input reference.",
    "unit_work": "Unit contributes its stated slice to this existing work reference, without asserting whole-package completion.",
    "unit_requirement": "Unit addresses this requirement within the core profile.",
    "unit_case": "Unit must provide evidence relevant to this acceptance specification; the specification remains NOT_RUN.",
}


def require(value, message):
    if not value:
        raise ValueError(message)


def encoded(value):
    return json.dumps(value, ensure_ascii=False, indent=2, sort_keys=True, allow_nan=False) + "\n"


def digest(value):
    return "sha256:" + hashlib.sha256(value).hexdigest()


def git(*args):
    env = {"PATH": os.environ.get("PATH", ""), "GIT_CONFIG_NOSYSTEM": "1", "GIT_CONFIG_GLOBAL": os.devnull, "LC_ALL": "C"}
    return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=ROOT, env=env, timeout=15)


@lru_cache(maxsize=None)
def blob(commit, path):
    return git("show", f"{commit}:{path}")


def pointer(value, selector):
    require(selector.startswith("/"), "JSON Pointer must be absolute")
    for part in selector.split("/")[1:]:
        part = part.replace("~1", "/").replace("~0", "~")
        value = value[int(part)] if isinstance(value, list) else value[part]
    return value


def indexed(rows, label):
    require(isinstance(rows, list) and rows, f"empty {label}")
    result = {r["id"]: r for r in rows}
    require(len(result) == len(rows), f"duplicate {label}")
    return result


def dag(rows, field):
    done, active = set(), set()

    def visit(key):
        require(key in rows, f"unknown dependency {key}")
        require(key not in active, f"{field} cycle")
        if key in done:
            return
        active.add(key)
        require(len(rows[key][field]) == len(set(rows[key][field])), "duplicate dependency")
        for target in rows[key][field]:
            visit(target)
        active.remove(key)
        done.add(key)

    for key in rows:
        visit(key)


def validate_plan(plan):
    require(plan["schema"] == "usl-functional-assurance/v1" and plan["id"] == NS + "plan:v1", "contract version")
    require(plan["authority"] == "SECONDARY_AI" and plan["status"] == "PROPOSED", "plan authority/status")
    require(plan["boundaries"] == BOUNDARIES and plan["subject"] == "sym:Concept:usl", "authority boundary")
    require(plan["mappingSemantics"] == "SCOPED_CONTRIBUTION_NOT_EQUIVALENCE", "work mapping cannot imply whole-package equivalence")
    require(plan["userRequest"]["authority"] == "USER_PRIMARY" and plan["userRequest"]["source"] == "CURRENT_CONVERSATION" and plan["userRequest"]["text"].strip(), "user provenance")
    require(re.fullmatch(r"[a-f0-9]{40}", plan["sourceCommit"]), "candidate baseline")
    groups = {name: indexed(plan[name], name) for name in ("sources", "workReferences", "requirements", "cases", "profiles", "findings", "stages", "standards", "competencyQuestions")}
    all_ids = [key for rows in groups.values() for key in rows]
    require(len(all_ids) == len(set(all_ids)), "cross-kind ID collision")
    sources, work, requirements, cases, profiles = (groups[k] for k in ("sources", "workReferences", "requirements", "cases", "profiles"))
    require(set(requirements) == {NS + "requirement:" + k for k in CORE | set(EXTENSIONS.values())}, "v1 requirement coverage")
    require(set(profiles) == {NS + "profile:" + k for k in {"core", *EXTENSIONS}}, "v1 profile coverage")
    for item in sources.values():
        path = PurePosixPath(item["path"])
        require(not path.is_absolute() and ".." not in path.parts and "\\" not in str(path), "unsafe source path")
        require(re.fullmatch(r"[a-f0-9]{40}", item["commit"]), "source commit must be full")
        require(item["sha256"] == digest(blob(item["commit"], item["path"])), "source pin mismatch")
    require(len({(s["commit"], s["path"]) for s in sources.values()}) == len(sources), "duplicate source revision")
    for item in work.values():
        require(item["source"] in sources, "work source missing")
        source = sources[item["source"]]
        original = pointer(json.loads(blob(source["commit"], source["path"])), item["pointer"])
        require((original["id"], original["title"], original["status"]) == (item["nativeId"], item["title"], item["declaredStatus"]), "original work changed")
        expected_id = "urn:usl:dev:work:" + item["nativeId"] if source["path"] == "research/native-development/plan.json" else item["nativeId"]
        require(item["id"] == expected_id, "native work identity changed")
    assigned = []
    for item in requirements.values():
        require(item["work"] and set(item["work"]) <= work.keys(), "unmapped requirement")
        require(item["sources"] and set(item["sources"]) <= sources.keys(), "requirement source missing")
        require(len(item["cases"]) == 2 and len(set(item["cases"])) == 2 and set(item["cases"]) <= cases.keys(), "acceptance pair missing")
        selected = [cases[key] for key in item["cases"]]
        require({c["kind"] for c in selected} == {"positive", "adversarial"} and all(c["requirement"] == item["id"] for c in selected), "acceptance mapping differs")
        assigned.extend(item["cases"])
    require(set(assigned) == cases.keys() and len(assigned) == len(cases), "orphan/repeated acceptance")
    require({key for item in requirements.values() for key in item["work"]} == work.keys(), "unmapped existing work")
    for case in cases.values():
        require(case["execution"] == "NOT_RUN", "future acceptance cannot be promoted from historical focused tests")
        require(case["expectation"].strip() and case["evidenceRequirement"].strip() and case["matrix"] and all(isinstance(x, str) and x.strip() for x in case["matrix"]), "uninspectable acceptance")
    dag(profiles, "extends")
    for key, item in profiles.items():
        short = key.removeprefix(NS + "profile:")
        expected = CORE if short == "core" else {EXTENSIONS[short]}
        parents = [] if short == "core" else [NS + "profile:" + x for x in (["symbols", "portable", "interchange", "native"] if short == "product" else ["core"])]
        require(set(item["requires"]) == {NS + "requirement:" + x for x in expected} and len(item["requires"]) == len(expected), "profile scope silently narrowed")
        require(set(item["extends"]) == set(parents) and item["status"] == "PROPOSED" and item["releaseStatus"] == "NOT_READY", "profile promotion/dependency")
    require(set(groups["findings"]) == {NS + "finding:" + key for key in ("invalid-plan", "http-lifetime", "fifo", "git-replace", "git-environment", "git-hex-ref")}, "recent finding coverage")
    for finding in groups["findings"].values():
        require(finding["status"] == "FIXED_FOCUSED_ONLY" and finding["requirement"] in requirements, "finding scope promoted")
        require(finding["evidence"] and set(finding["evidence"]) <= sources.keys() and finding["testSource"] in finding["evidence"], "finding provenance missing")
        test_source = sources[finding["testSource"]]
        require(test_source["commit"] == finding["fixedBy"] and test_source["path"].startswith("test/"), "fix revision differs from regression source")
        require(finding["testSelector"] in blob(test_source["commit"], test_source["path"]).decode(), "regression selector missing")
    dag(groups["stages"], "dependsOn")
    for stage in groups["stages"].values():
        require(stage["work"] and set(stage["work"]) <= work.keys() and stage["exit"].strip(), "stage work/exit missing")
    validate_execution(plan, groups)
    return groups


def validate_execution(plan, groups):
    execution = plan["coreExecution"]
    require(execution["schema"] == "usl-core-work-plan/v1" and execution["id"] == NS + "core-execution:v1", "execution contract")
    require(execution["status"] == "PROPOSED" and execution["execution"] == "NOT_RUN" and execution["profile"] == NS + "profile:core", "execution promotion/scope")
    require(execution["orderingAuthority"] == "SECONDARY_AI_EXECUTION_ORDER_NOT_NATIVE_DEPENDENCY_REWRITE", "execution ordering authority")
    require(execution["runnerAdmission"] == "CHECK_AT_EXECUTION" and execution["evidencePolicy"].strip() and execution["writerPolicy"].strip(), "execution admission/evidence contract")
    require(execution["request"]["authority"] == "USER_PRIMARY" and execution["request"]["source"] == "CURRENT_CONVERSATION" and execution["request"]["text"].strip(), "execution request provenance")
    require(re.fullmatch(r"[a-f0-9]{40}", execution["baselineCommit"]), "execution baseline pin")
    units = indexed(execution["units"], "execution units")
    artifacts = indexed(execution["artifacts"], "planned artifacts")
    names = {"baseline", "package-bin", "adapt", "stdin", "qualification"}
    require(set(units) == {NS + "unit:core:" + x for x in names}, "core execution coverage")
    known = {key for rows in groups.values() for key in rows} | {plan["id"], NS + "request", NS + "activity", NS + "agent"}
    new_ids = [execution["id"], NS + "core-request", *units, *artifacts]
    require(len(new_ids) == len(set(new_ids)) and not set(new_ids) & known, "execution ID collision")
    dag(units, "dependsOn")
    producers = {}
    core = {NS + "requirement:" + x for x in CORE}
    for unit in units.values():
        require(unit["status"] == "PLANNED" and unit["scope"] == "CORE_ONLY;SCOPED_WORK_CONTRIBUTION", "unit promoted or scope widened")
        require(unit["ownerRole"].strip() and unit["title"].strip(), "unit owner/title missing")
        require(unit["work"] and set(unit["work"]) <= groups["workReferences"].keys(), "unit work missing")
        require(unit["requirements"] and set(unit["requirements"]) <= core, "unit outside core requirements")
        require(unit["sources"] and set(unit["sources"]) <= groups["sources"].keys(), "unit source missing")
        require(all(groups["sources"][key]["commit"] == execution["baselineCommit"] for key in unit["sources"]), "mixed execution source revisions")
        for field in ("steps", "doneWhen", "negativeCases", "stopWhen"):
            require(unit[field] and all(isinstance(x, str) and x.strip() for x in unit[field]), "unit acceptance/steps incomplete")
        require(unit["targets"] and unit["verification"], "unit implementation/verification missing")
        for target in unit["targets"]:
            path = PurePosixPath(target["path"])
            require(target["action"] in {"INSPECT", "MODIFY", "CREATE"} and target["reason"].strip(), "unit target action")
            require(str(path) not in ("", ".") and not path.is_absolute() and ".." not in path.parts and "\\" not in str(path), "unsafe unit target")
        for command in unit["verification"]:
            require(command["availability"] in {"EXISTING", "PLANNED"} and command["command"].strip() and command["purpose"].strip(), "verification recipe status")
        budget = unit["budget"]
        require(budget["kind"] == "PROPOSED_STOP_LIMITS_NOT_ETA" and budget["onLimit"] == "HOLD_NO_BYPASS", "unit budget authority")
        require(all(type(budget[k]) is int and budget[k] > 0 for k in ("timeoutSeconds", "maxScratchBytes", "maxConcurrentJobs")), "unit budget bounds")
        require(budget["maxConcurrentJobs"] == 1, "unit writer concurrency")
        for field in ("inputs", "outputs"):
            require(len(unit[field]) == len(set(unit[field])) and set(unit[field]) <= artifacts.keys(), "unit artifact reference")
        require(unit["outputs"], "unit output missing")
        for output in unit["outputs"]:
            require(output not in producers, "artifact has multiple producers")
            producers[output] = unit["id"]
    require(set(producers) == artifacts.keys(), "artifact has no producer")
    for artifact in artifacts.values():
        require(artifact["status"] == "NOT_PRODUCED" and artifact["title"].strip() and artifact["retention"].strip(), "planned artifact existence claim")
        require(artifact["expectedContents"] and all(x.strip() for x in artifact["expectedContents"]), "artifact output contract missing")

    def ancestors(key):
        return {p for prior in units[key]["dependsOn"] for p in {prior, *ancestors(prior)}}

    for unit in units.values():
        require(all(producers[key] in ancestors(unit["id"]) for key in unit["inputs"]), "input producer is not a prerequisite")
    baseline = NS + "unit:core:baseline"
    package = NS + "unit:core:package-bin"
    adapt, stdin, final = (NS + "unit:core:" + k for k in ("adapt", "stdin", "qualification"))
    expected = {baseline: set(), package: {baseline}, adapt: {package}, stdin: {package}, final: {adapt, stdin}}
    require(all(set(units[k]["dependsOn"]) == v for k, v in expected.items()), "proposed core dependency order differs")
    require(set(units[final]["requirements"]) == core, "final core requirement coverage")
    require({producers[x] for x in units[final]["inputs"]} == set(units) - {final}, "final unit omits an upstream output")
    return units, artifacts


def work_plan(plan):
    groups = validate_plan(plan)
    units, _ = validate_execution(plan, groups)
    remaining, done, layers = set(units), set(), []
    while remaining:
        layer = sorted(key for key in remaining if set(units[key]["dependsOn"]) <= done)
        require(layer, "execution cycle")
        layers.append(layer)
        done.update(layer)
        remaining.difference_update(layer)
    return {"plan": plan["coreExecution"]["id"], "execution": "NOT_RUN", "profile": NS + "profile:core",
            "dependencyLayers": layers, "runnerAdmission": "CHECK_AT_EXECUTION",
            "interpretation": "PROPOSED_ORDER_ONLY;NO_COMMANDS_EXECUTED;REVERIFY_FINAL_MERGED_CANDIDATE"}


def requirements_for(plan, profile):
    profiles = {x["id"]: x for x in plan["profiles"]}
    require(profile in profiles, "unknown profile")
    selected, visited = set(), set()

    def visit(key):
        if key in visited:
            return
        visited.add(key)
        selected.update(profiles[key]["requires"])
        for parent in profiles[key]["extends"]:
            visit(parent)

    visit(profile)
    return selected


def readiness(plan, profile):
    validate_plan(plan)
    selected = requirements_for(plan, profile)
    return {"profile": profile, "status": "NOT_READY", "scope": "PLANNING_GAPS_NOT_RELEASE_AUTHORIZATION",
            "requiredRequirements": sorted(selected),
            "pendingCases": sorted(c["id"] for c in plan["cases"] if c["requirement"] in selected),
            "reason": "NO_CANDIDATE_RELEASE_EVIDENCE;HISTORICAL_FIXES_ARE_NOT_QUALIFICATION"}


def projections(plan):
    groups = validate_plan(plan)
    nodes, links = {}, []
    default_locator = "file://usl-root/research/completion-plan/functional-assurance.json"

    def node(key, kind, metadata, locator=default_locator):
        require(key not in nodes, "projection ID collision")
        prov_type = "Plan" if kind in ("ExecutionPlan", "ExecutionUnit") else kind if kind in ("Activity", "Agent", "Plan") else "Entity"
        nodes[key] = {"id": key, "types": [NS + kind, PROV + prov_type], "locator": locator, "metadata": metadata}

    def edge(name, left, right):
        for key, (_, kind) in zip((left, right), ROLES[name]):
            require(key in nodes and NS + kind in nodes[key]["types"], "projection endpoint type")
        ident = NS + "link:" + digest(json.dumps([name, left, right]).encode())[7:]
        links.append({"id": ident, "meaning": NS + name, "participants": [{"role": role, "resource": key} for key, (role, _) in zip((left, right), ROLES[name])]})

    node(plan["id"], "Plan", {k: plan[k] for k in ("schema", "authority", "status", "sourceCommit", "recordedOn", "interpretation", "boundaries", "mappingSemantics")})
    node(NS + "request", "UserStatement", plan["userRequest"])
    node(plan["subject"], "ConceptReference", {"nativeId": plan["subject"], "authority": "REFERENCE_ONLY"}, "kg://canonical-neo4j/" + plan["subject"])
    node(NS + "activity", "Activity", {"execution": "LOCAL_GRAPH_PROJECTION_ONLY"})
    node(NS + "agent", "Agent", {"authority": "SECONDARY_AI"})
    for commit in sorted({s["commit"] for s in plan["sources"]}):
        oid, authored, committed, parents = git("show", "-s", "--format=%H%n%aI%n%cI%n%P", commit).decode().splitlines()
        require(oid == commit, "commit identity mismatch")
        node(NS + "commit:" + commit, "Commit", {"commit": commit, "authoredAt": authored, "committedAt": committed, "parents": parents.split(), "claim": "GIT_RECORDED_TIME_NOT_TRUSTED_TIMESTAMP"}, "git://github.com/gj3447/USL@" + commit)
    for item in plan["sources"]:
        node(item["id"], "Source", item, f"git://github.com/gj3447/USL@{item['commit']}:{item['path']}")
        edge("source_revision", item["id"], NS + "commit:" + item["commit"])
    for group, kind, omitted in [("workReferences", "WorkReference", {"source"}), ("profiles", "Profile", {"requires", "extends"}),
                                  ("requirements", "Requirement", {"sources", "cases", "work"}), ("cases", "AcceptanceCase", {"requirement"}),
                                  ("findings", "Finding", {"evidence", "requirement", "fixedBy"}), ("stages", "Stage", {"work", "dependsOn"}),
                                  ("standards", "StandardReference", set()), ("competencyQuestions", "CompetencyQuestion", set())]:
        for item in plan[group]:
            locator = item["id"] if group == "standards" else default_locator
            metadata = {k: v for k, v in item.items() if k not in omitted}
            if group == "workReferences":
                source = groups["sources"][item["source"]]
                locator = nodes[source["id"]]["locator"]
                original = pointer(json.loads(blob(source["commit"], source["path"])), item["pointer"])
                # Keep native dependency IDs scoped to their pinned document;
                # this bounded view does not pretend to include their closure.
                metadata["originalDependsOn"] = original.get("dependsOn", [])
                metadata["originalConditionalDependencies"] = original.get("conditionalDependsOn", original.get("conditionalDependencies", []))
            node(item["id"], kind, metadata, locator)
    edge("responds_to", plan["id"], NS + "request")
    edge("about", plan["id"], plan["subject"])
    for item in plan["standards"]:
        edge("uses_standard", plan["id"], item["id"])
    for item in plan["competencyQuestions"]:
        edge("asks", plan["id"], item["id"])
    for item in plan["profiles"]:
        edge("has_profile", plan["id"], item["id"])
        for target in item["requires"]:
            edge("requires", item["id"], target)
        for target in item["extends"]:
            edge("extends", item["id"], target)
    for item in plan["requirements"]:
        for field, predicate in (("work", "maps_to"), ("cases", "has_case"), ("sources", "based_on")):
            for target in item[field]:
                edge(predicate, item["id"], target)
    for item in plan["workReferences"]:
        edge("references", item["id"], item["source"])
    for item in plan["findings"]:
        edge("documents", item["id"], item["requirement"])
        edge("fixed_by", item["id"], NS + "commit:" + item["fixedBy"])
        for target in item["evidence"]:
            edge("supported_by", item["id"], target)
    for item in plan["stages"]:
        edge("has_stage", plan["id"], item["id"])
        for target in item["dependsOn"]:
            edge("depends_on", item["id"], target)
        for target in item["work"]:
            edge("schedules", item["id"], target)
    execution = plan["coreExecution"]
    node(execution["id"], "ExecutionPlan", {k: v for k, v in execution.items() if k not in ("request", "units", "artifacts", "profile")})
    node(NS + "core-request", "UserStatement", execution["request"])
    for artifact in execution["artifacts"]:
        node(artifact["id"], "PlannedArtifact", artifact)
    omitted = {"work", "requirements", "dependsOn", "inputs", "outputs", "sources", "budget"}
    for unit in execution["units"]:
        metadata = {k: v for k, v in unit.items() if k not in omitted}
        metadata.update({"budgetKind" if k == "kind" else k: v for k, v in unit["budget"].items()})
        node(unit["id"], "ExecutionUnit", metadata)
    edge("has_execution", plan["id"], execution["id"])
    edge("execution_request", execution["id"], NS + "core-request")
    edge("execution_profile", execution["id"], execution["profile"])
    requirements = groups["requirements"]
    for unit in execution["units"]:
        edge("has_unit", execution["id"], unit["id"])
        for field, predicate in (("work", "unit_work"), ("requirements", "unit_requirement"), ("dependsOn", "unit_depends_on"), ("inputs", "unit_input"), ("outputs", "unit_output"), ("sources", "unit_source")):
            for target in unit[field]:
                edge(predicate, unit["id"], target)
        for case in sorted({case for requirement in unit["requirements"] for case in requirements[requirement]["cases"]}):
            edge("unit_case", unit["id"], case)
    require(len({x["id"] for x in links}) == len(links), "duplicate projected link")
    graph = {"schema": "usl-resource-graph/v1", "resources": sorted(nodes.values(), key=lambda x: x["id"]),
             "meanings": [{"id": NS + name, "description": MEANINGS[name]} for name in sorted(ROLES)],
             "links": sorted(links, key=lambda x: x["id"]), "provenance": {"sources": [plan["id"]], "activity": NS + "activity", "agent": NS + "agent"}}
    profile = {"schema": "usl-domain-profile/v1", "id": NS + "roles:v1", "version": "1", "closedMeanings": True,
               "meanings": [{"id": NS + name, "allowExtraRoles": False, "roles": [{"role": role, "required": True, "types": [NS + kind], "metadata": []} for role, kind in roles]} for name, roles in sorted(ROLES.items())]}
    trace_nodes = {}
    for key, item in nodes.items():
        value = {"@id": key, "@type": item["types"], "fa:locator": item["locator"]}
        for field, data in item["metadata"].items():
            if field in ("authoredAt", "committedAt"):
                value["fa:" + field] = {"@value": data, "@type": XSD + "dateTime"}
            else:
                value["fa:" + field] = {"@value": data, "@type": "@json"} if isinstance(data, (dict, list)) else data
        trace_nodes[key] = value
    for link in graph["links"]:
        left, right = [p["resource"] for p in link["participants"]]
        predicate = link["meaning"].removeprefix(NS)
        trace_nodes[left].setdefault("fa:" + predicate, []).append({"@id": right})
        if predicate in ("references", "supported_by", "based_on", "responds_to", "unit_source", "execution_request"):
            trace_nodes[left].setdefault("prov:wasDerivedFrom", []).append({"@id": right})
    trace_nodes[plan["id"]]["prov:wasGeneratedBy"] = {"@id": NS + "activity"}
    trace_nodes[execution["id"]]["prov:wasGeneratedBy"] = {"@id": NS + "activity"}
    trace_nodes[NS + "activity"].update({"prov:wasAssociatedWith": {"@id": NS + "agent"}, "prov:used": [{"@id": key} for key in sorted(groups["sources"])]})
    trace = {"@context": {"fa": NS, "prov": PROV}, "@graph": sorted(trace_nodes.values(), key=lambda x: x["@id"])}
    return graph, profile, trace


def core_view(plan, graph):
    """Induced core work view; preserves selected nodes and all internal links."""
    execution = plan["coreExecution"]
    selected = {plan["id"], execution["id"], execution["profile"], NS + "request", NS + "core-request", NS + "activity", NS + "agent"}
    selected.update(x["id"] for x in execution["artifacts"])
    for unit in execution["units"]:
        selected.add(unit["id"])
        for field in ("work", "requirements", "sources"):
            selected.update(unit[field])
    for requirement in plan["requirements"]:
        if requirement["id"] in selected:
            selected.update(requirement["cases"])
            selected.update(requirement["sources"])
    for work in plan["workReferences"]:
        if work["id"] in selected:
            selected.add(work["source"])
    for source in plan["sources"]:
        if source["id"] in selected:
            selected.add(NS + "commit:" + source["commit"])
    links = [link for link in graph["links"] if all(p["resource"] in selected for p in link["participants"])]
    meanings = {link["meaning"] for link in links}
    return {**graph, "resources": [r for r in graph["resources"] if r["id"] in selected],
            "links": links, "meanings": [m for m in graph["meanings"] if m["id"] in meanings]}


def outputs(plan):
    graph, profile, trace = projections(plan)
    return {BASE / "functional.graph.json": encoded(graph), BASE / "functional.core.graph.json": encoded(core_view(plan, graph)),
            BASE / "functional.profile.json": encoded(profile), BASE / "functional.jsonld": encoded(trace)}


def validate_exchange(plan):
    from rdflib import Graph, URIRef, Literal, RDF, Namespace
    from pyshacl import validate
    graph, profile, trace = projections(plan)
    rdf = Graph().parse(data=encoded(trace), format="json-ld")
    shapes = Graph().parse(ROOT / "schemas/completion-plan/functional-assurance.shacl.ttl", format="turtle")
    ok, _, report = validate(rdf, shacl_graph=shapes)
    require(ok, str(report))
    predicates = {URIRef(NS + p) for p in ROLES}
    expected = {(URIRef(link["participants"][0]["resource"]), URIRef(link["meaning"]), URIRef(link["participants"][1]["resource"])) for link in graph["links"]}
    require({t for t in rdf if t[1] in predicates} == expected, "RDF relation tuple loss")
    fa = Namespace(NS)
    core_work = {str(row.work) for row in rdf.query("SELECT DISTINCT ?work WHERE { <" + NS + "profile:core> <" + NS + "requires> / <" + NS + "maps_to> ?work }")}
    require(core_work == {"task:C02", "task:C03", "task:C04", "package:CP09", "package:CP15", "package:CP16", "package:CP17", "package:CP20"}, "core competency query mismatch")
    git_fixes = {(str(row.finding), str(row.commit), str(row.source)) for row in rdf.query("SELECT ?finding ?commit ?source WHERE { ?finding <" + NS + "fixed_by> ?commit ; <" + NS + "supported_by> ?source FILTER(CONTAINS(STR(?finding), 'finding:git-')) }")}
    require(git_fixes == {(f["id"], NS + "commit:" + f["fixedBy"], source) for f in plan["findings"] if ":git-" in f["id"] for source in f["evidence"]}, "fix competency query mismatch")
    core_cases = {str(row.case) for row in rdf.query("SELECT DISTINCT ?case WHERE { <" + NS + "profile:core> <" + NS + "requires> / <" + NS + "has_case> ?case . ?case <" + NS + "execution> 'NOT_RUN' }")}
    require(core_cases == set(readiness(plan, NS + "profile:core")["pendingCases"]), "pending-case competency query mismatch")
    product_requirements = {str(row.requirement) for row in rdf.query("SELECT DISTINCT ?requirement WHERE { <" + NS + "profile:product> <" + NS + "extends>* / <" + NS + "requires> ?requirement }")}
    require(product_requirements == {r["id"] for r in plan["requirements"]}, "profile composition competency query mismatch")
    work_pointers = {(str(row.work), str(row.pointer), str(row.source)) for row in rdf.query("SELECT ?work ?pointer ?source WHERE { VALUES ?work { <task:C02> <task:C03> <task:C04> } ?work <" + NS + "pointer> ?pointer ; <" + NS + "references> ?source }")}
    require(work_pointers == {(r["id"], r["pointer"], r["source"]) for r in plan["workReferences"] if r["id"] in {"task:C02", "task:C03", "task:C04"}}, "original-work competency query mismatch")
    provenance = {(str(row.user), str(row.authority), str(row.activity), str(row.agent)) for row in rdf.query("SELECT ?user ?authority ?activity ?agent WHERE { <" + plan["id"] + "> <" + NS + "responds_to> ?user ; <" + PROV + "wasGeneratedBy> ?activity . ?user <" + NS + "authority> ?authority . ?activity <" + PROV + "wasAssociatedWith> ?agent }")}
    require(provenance == {(NS + "request", "USER_PRIMARY", NS + "activity", NS + "agent")}, "provenance competency query mismatch")
    units = plan["coreExecution"]["units"]
    dependencies = {(str(row.unit), str(row.prior)) for row in rdf.query("SELECT ?unit ?prior WHERE { ?unit <" + NS + "unit_depends_on> ?prior }")}
    require(dependencies == {(u["id"], prior) for u in units for prior in u["dependsOn"]}, "execution dependency query mismatch")
    producers = {artifact: unit["id"] for unit in units for artifact in unit["outputs"]}
    flows = {(str(row.consumer), str(row.artifact), str(row.producer)) for row in rdf.query("SELECT ?consumer ?artifact ?producer WHERE { ?consumer <" + NS + "unit_input> ?artifact . ?producer <" + NS + "unit_output> ?artifact }")}
    require(flows == {(u["id"], artifact, producers[artifact]) for u in units for artifact in u["inputs"]}, "execution artifact flow query mismatch")
    final_cases = {str(row.case) for row in rdf.query("SELECT ?case WHERE { <" + NS + "unit:core:qualification> <" + NS + "unit_case> ?case }")}
    require(final_cases == core_cases, "execution qualification coverage mismatch")
    negatives = [
        (URIRef(plan["id"]), fa.status, Literal("COMPLETE")),
        (URIRef(plan["cases"][0]["id"]), fa.execution, Literal("PASS")),
        (URIRef(plan["sources"][0]["id"]), fa.sha256, Literal("forged")),
        (URIRef(NS + "request"), fa.authority, Literal("SECONDARY_AI")),
        (URIRef(plan["findings"][0]["id"]), fa.status, Literal("PRODUCT_COMPLETE")),
        (URIRef(NS + "profile:core"), fa.requires, URIRef(NS + "agent")),
        (URIRef(NS + "commit:" + plan["findings"][0]["fixedBy"]), fa.committedAt, Literal("not-a-timestamp")),
        (URIRef(NS + "unit:core:baseline"), fa.status, Literal("DONE")),
        (URIRef(NS + "artifact:core:baseline"), fa.status, Literal("PRODUCED")),
        (URIRef(NS + "unit:core:package-bin"), fa.unit_input, URIRef(NS + "agent")),
        (URIRef(NS + "unit:core:baseline"), fa.timeoutSeconds, Literal(0)),
    ]
    for subject, predicate, value in negatives:
        changed = Graph()
        for triple in rdf:
            changed.add(triple)
        changed.remove((subject, predicate, None))
        changed.add((subject, predicate, value))
        require(not validate(changed, shacl_graph=shapes)[0], "RDF mutation was accepted")
    # The real production adapter, closed role profile and navigation path.
    code = """import assert from 'node:assert/strict'; import {readFileSync} from 'node:fs';
import {Effect,Either} from 'effect'; import {adaptResourceGraph} from './src/integrations/resource-graph.ts';
import {agentContext} from './src/language/navigation.ts';
import {connectUsl} from './src/adapters.ts';
const {graph,profile,view}=JSON.parse(readFileSync(0,'utf8'));
const adapted=Either.getOrThrow(adaptResourceGraph(JSON.stringify(graph),{namespace:'usl.functional.assurance',profile,metadataMode:'descriptors'}));
const context=Either.getOrThrow(agentContext(adapted.plan,{focus:adapted.identities.resources['urn:usl:functional-assurance:profile:core'],target:adapted.identities.resources['task:C02'],maxHops:2,maxResources:256,maxLinks:512}));
assert.equal(context.target?.status,'FOUND');
assert.equal(context.target.path.steps.length,2);
const work=Either.getOrThrow(agentContext(adapted.plan,{focus:adapted.identities.resources['urn:usl:functional-assurance:core-execution:v1'],target:adapted.identities.resources['task:C04'],maxHops:2,maxResources:256,maxLinks:512}));
assert.equal(work.target?.status,'FOUND'); assert.equal(work.target.path.steps.length,2);
const connection=connectUsl({read:()=>Effect.succeed(JSON.stringify(view)),adapt:raw=>adaptResourceGraph(raw,{namespace:'usl.functional.assurance',profile})});
const delivered=await Effect.runPromise(connection.context(undefined,{focus:'urn:usl:functional-assurance:core-execution:v1',target:'task:C04'}));
assert.equal(delivered.result.target.status,'FOUND');
const changed=structuredClone(graph); const edge=changed.links.find(x=>x.meaning.endsWith(':maps_to'));
[edge.participants[0].resource,edge.participants[1].resource]=[edge.participants[1].resource,edge.participants[0].resource];
assert(Either.isLeft(adaptResourceGraph(JSON.stringify(changed),{namespace:'usl.functional.assurance',profile})));
console.log(JSON.stringify({resources:adapted.plan.resources.length,links:adapted.plan.links.length,target:context.target.status,workTarget:work.target.status,boundedView:delivered.result.target.status,roleReversalRejected:true}));"""
    result = subprocess.run(["node", "--import", "tsx", "--input-type=module", "-e", code], input=json.dumps({"graph": graph, "profile": profile, "view": core_view(plan, graph)}), text=True, cwd=ROOT, capture_output=True, timeout=45)
    require(result.returncode == 0, result.stderr)
    return {"planValidation": "PASS", "releaseStatus": "NOT_READY", "rdfTriples": len(rdf), "exactRelations": len(expected), "competencyQueries": 9, "rdfNegativeCases": len(negatives), "usl": json.loads(result.stdout)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["build", "check", "status", "validate", "work-plan"])
    parser.add_argument("--profile", choices=["core", *EXTENSIONS], default="core")
    args = parser.parse_args()
    plan = json.loads(INPUT.read_text())
    if args.command == "work-plan":
        require(args.profile == "core", "work-plan currently targets core")
        print(encoded(work_plan(plan)))
    elif args.command == "status":
        print(encoded(readiness(plan, NS + "profile:" + args.profile)))
    elif args.command == "validate":
        print(encoded(validate_exchange(plan)))
    else:
        for path, text in outputs(plan).items():
            if args.command == "build":
                path.write_text(text)
            else:
                require(path.exists(), f"NOT_HYDRATED: {path.name}; run build")
                require(path.read_text() == text, f"projection drift: {path.name}")
        print(encoded({"mode": args.command, "planValidation": "PASS", "releaseStatus": "NOT_READY"}))


if __name__ == "__main__":
    main()
