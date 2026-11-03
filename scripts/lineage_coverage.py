"""Repository coverage for the existing lineage view; no external resource reads.

Git paths identify versioned artifacts, not semantic entities. Native graph IDs
remain scoped to their source document, and declared status is never a fresh run.
"""
from functools import lru_cache
import hashlib
import json
import re
from pathlib import Path
import subprocess

ROOT = Path(__file__).resolve().parents[1]
FOLDER = "research/development-lineage/"
GENERATED = {FOLDER + name for name in (
    "graph.json", "next.graph.json", "philosophy.graph.json", "inventory.json",
    "bindings.json", "selections.json", "profile.json", "mcp.json", "host.json",
    "trace.jsonld", "bindings-extra.json",
)} | {"docs/DEVELOPMENT_LINEAGE.md"}
# These inputs are hashed from the working tree, separately from historical blobs.
# The exact allowlist avoids requiring a generated view to pin its own commit.
INPUTS = {
    FOLDER + "catalog.json", "scripts/build-development-lineage.py",
    "scripts/lineage_coverage.py", "scripts/test_lineage_coverage.py",
    "scripts/validate-development-lineage.py", "scripts/validate-development-lineage.ts",
    "schemas/development-lineage/lineage.shacl.ttl", "README.md", ".github/workflows/verify.yml", ".gitignore",
}
WORK_TYPES = {"Task", "OriginalTask", "WorkItem", "ImplementationWork", "Package", "RemainingTask"}


def generated_path(path):
    return path in GENERATED or bool(re.fullmatch(re.escape(FOLDER) + r"views/(overview|page-[0-9]{3}|section-[A-Za-z0-9_.-]+)\.graph\.json", path))


def digest(data):
    return "sha256:" + hashlib.sha256(data).hexdigest()


def git(*args):
    # Historical pins refer to original objects, never mutable refs/replace views.
    return subprocess.check_output(["git", "--no-replace-objects", *args], cwd=ROOT)


def commit_records(revision):
    records = []
    for line in git("log", "--reverse", "--topo-order", "--format=%H%x09%T%x09%P%x09%aI%x09%cI%x09%s", revision).decode().splitlines():
        commit, tree, parents, authored_at, committed_at, subject = line.split("\t", 5)
        records.append({"commit": commit, "tree": tree, "parents": parents.split(),
                        "authoredAt": authored_at, "committedAt": committed_at, "subject": subject})
    return records


@lru_cache(maxsize=None)
def blob(revision, path):
    return git("show", revision + ":" + path)


def tree(revision):
    entries = []
    for record in git("ls-tree", "-rlz", revision).split(b"\0"):
        if not record:
            continue
        fields, path = record.split(b"\t", 1)
        mode, kind, oid, size = fields.decode().split()
        entries.append({"path": path.decode(), "mode": mode, "gitType": kind,
                        "gitObject": oid, "bytes": int(size) if size != "-" else None})
    return sorted(entries, key=lambda row: row["path"])


def graph_summary(path, data):
    """Check document-local structure and retain all native IDs without merging."""
    if not isinstance(data, dict) or data.get("schema") != "usl-resource-graph/v1":
        return None
    resources, meanings, links = data["resources"], data["meanings"], data["links"]
    def ids(items):
        values = [item["id"] for item in items]
        assert len(values) == len(set(values)), f"duplicate native ID: {path}"
        return values
    resource_ids, meaning_ids, link_ids = ids(resources), ids(meanings), ids(links)
    resource_set, meaning_set = set(resource_ids), set(meaning_ids)
    for link in links:
        assert link["meaning"] in meaning_set, f"unknown native meaning: {path}"
        participants = link["participants"]
        assert participants, f"empty native relation: {path}"
        assert len({p["role"] for p in participants}) == len(participants), f"duplicate native role: {path}"
        assert all(p["resource"] in resource_set for p in participants), f"dangling native endpoint: {path}"
    # Prior versions of this generated view are indexed as pinned artifacts;
    # recursively importing them would duplicate old work and grow indefinitely.
    self_projection = generated_path(path)
    work = []
    if not self_projection:
        for position, resource in enumerate(resources):
            if not any(t.rsplit(":", 1)[-1] in WORK_TYPES for t in resource["types"]):
                continue
            metadata = resource.get("metadata", {})
            work.append({"nativeId": resource["id"], "nativeTypes": resource["types"],
                         "selector": f"/resources/{position}", "metadata": metadata})
    return {"path": path, "schema": data["schema"], "resources": resource_ids,
            "meanings": meaning_ids, "links": link_ids, "work": work,
            "scope": "PRIOR_SELF_PROJECTION" if self_projection else "PINNED_NATIVE_DOCUMENT"}


@lru_cache(maxsize=None)
def inventory(revision):
    artifacts, graphs = [], []
    for entry in tree(revision):
        row = {**entry, "sourceCommit": revision,
               "section": entry["path"].split("/", 1)[0] if "/" in entry["path"] else "repository-root"}
        if entry["gitType"] == "blob":
            raw = blob(revision, entry["path"])
            row["sha256"] = digest(raw)
            if entry["path"].endswith(".json") and entry["mode"] != "120000":
                try:
                    data = json.loads(raw)
                except (ValueError, UnicodeError):
                    data = None
                summary = graph_summary(entry["path"], data)
                if summary:
                    graphs.append(summary)
        else:
            # Gitlink target commits are owner references; never read a sibling checkout.
            row["scope"] = "GITLINK_REFERENCE_NO_CONTENT_READ"
        artifacts.append(row)
    return {"artifacts": artifacts, "graphs": graphs}


def projection_inputs():
    return [{"path": path, "sha256": digest((ROOT / path).read_bytes()),
             "bytes": (ROOT / path).stat().st_size, "scope": "CURRENT_PROJECTION_INPUT_NOT_PINNED_GIT_BLOB"}
            for path in sorted(INPUTS)]


def current_drift(revision):
    """Compare tree, index, worktree and untracked inputs without rewriting history."""
    expected = {item["path"]: item for item in tree(revision)}
    tracked = set(git("ls-files", "-z").decode().split("\0")) - {""}
    other = set(git("ls-files", "--others", "--exclude-standard", "-z").decode().split("\0")) - {""}
    live = tracked | other
    changed = set(git("diff", "--name-only", "-z", revision, "--").decode().split("\0")) - {""}
    changed |= set(git("diff", "--cached", "--name-only", "-z", revision, "--").decode().split("\0")) - {""}
    changed |= set(expected).symmetric_difference(live)
    # Read bytes as well: skip-worktree/assume-unchanged must not hide changed input.
    for path, entry in expected.items():
        if generated_path(path) or path in INPUTS or entry["gitType"] != "blob":
            continue
        target = ROOT / path
        try:
            if target.is_symlink() != (entry["mode"] == "120000"):
                changed.add(path)
                continue
            raw = str(target.readlink()).encode() if entry["mode"] == "120000" else target.read_bytes()
            if entry["mode"] != "120000" and bool(target.stat().st_mode & 0o111) != (entry["mode"] == "100755"):
                changed.add(path)
        except (OSError, ValueError):
            changed.add(path)
            continue
        if raw != blob(revision, path):
            changed.add(path)
    result = sorted(path for path in changed if not generated_path(path) and path not in INPUTS)
    if subprocess.run(["git", "merge-base", "--is-ancestor", revision, "HEAD"], cwd=ROOT, capture_output=True).returncode:
        result.append("SNAPSHOT_NOT_ANCESTOR_OF_HEAD")
    return result


def work_uid(path, native_id):
    # Composite scope is explicit; identical native IDs in separate documents are not unified.
    return "reference:usl-lineage:" + hashlib.sha256(json.dumps([path, native_id], separators=(",", ":")).encode()).hexdigest()
