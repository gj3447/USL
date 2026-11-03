"""Coverage/freshness regression tests, using isolated local Git repositories."""
import copy
import json
import os
from pathlib import Path
import subprocess
import tempfile
import unittest
from unittest.mock import patch
import lineage_coverage as coverage

original_git = coverage.git


class CoverageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="usl-lineage-tests-")
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.root_patch = patch.object(coverage, "ROOT", self.root)
        self.root_patch.start()
        self.addCleanup(self.root_patch.stop)
        git_patch = patch.object(coverage, "git", self.git)
        git_patch.start()
        self.addCleanup(git_patch.stop)
        self.addCleanup(coverage.blob.cache_clear)
        self.addCleanup(coverage.inventory.cache_clear)
        # Scope the Git ownership exception to this process's one new fixture,
        # including subprocess calls used to verify ancestry.
        env_patch = patch.dict(os.environ, {"GIT_CONFIG_COUNT": "1", "GIT_CONFIG_KEY_0": "safe.directory", "GIT_CONFIG_VALUE_0": str(self.root)})
        env_patch.start()
        self.addCleanup(env_patch.stop)
        self.git("init", "-q")
        self.git("config", "user.name", "Lineage test")
        self.git("config", "user.email", "lineage@example.invalid")
        self.write("src/a.txt", b"first\x00bytes")
        self.write("docs/a.md", b"documentation")
        self.write(".gitignore", b"private/\n")
        self.write("private/unread", b"not part of repository scope")
        self.commit()
        self.base = self.git("rev-parse", "HEAD").decode().strip()

    def git(self, *args):
        # Managed NFS scratch can remap ownership. Trust only this owned fixture,
        # without changing the user's global Git configuration.
        return subprocess.check_output(["git", "-c", f"safe.directory={self.root}", *args], cwd=self.root)

    def write(self, path, data):
        target = self.root / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(data)

    def commit(self):
        self.git("add", "-A")
        self.git("commit", "-qm", "fixture")

    def test_all_tracked_bytes_without_private_content(self):
        rows = coverage.inventory(self.base)["artifacts"]
        self.assertEqual({r["path"] for r in rows}, {".gitignore", "src/a.txt", "docs/a.md"})
        source = next(r for r in rows if r["path"] == "src/a.txt")
        self.assertEqual(source["sha256"], coverage.digest(b"first\x00bytes"))
        self.assertEqual(coverage.current_drift(self.base), [])

    def test_added_changed_deleted_and_staged_paths_are_stale(self):
        self.write("src/new.txt", b"new")
        self.write("src/a.txt", b"changed")
        (self.root / "docs/a.md").unlink()
        self.git("add", "src/a.txt")
        self.assertEqual(coverage.current_drift(self.base), ["docs/a.md", "src/a.txt", "src/new.txt"])

    def test_assume_unchanged_does_not_hide_source_drift(self):
        self.git("update-index", "--assume-unchanged", "src/a.txt")
        self.write("src/a.txt", b"hidden drift")
        self.assertEqual(coverage.current_drift(self.base), ["src/a.txt"])

    def test_staged_content_is_checked_when_worktree_matches_baseline(self):
        self.write("src/a.txt", b"staged change")
        self.git("add", "src/a.txt")
        self.write("src/a.txt", b"first\x00bytes")
        self.assertEqual(coverage.current_drift(self.base), ["src/a.txt"])

    def test_replaced_source_symlink_is_rejected_without_following_it(self):
        (self.root / "src/a.txt").unlink()
        (self.root / "src/a.txt").symlink_to("missing-owner-file")
        self.assertEqual(coverage.current_drift(self.base), ["src/a.txt"])

    def test_executable_mode_change_is_detected(self):
        self.git("config", "core.filemode", "false")
        (self.root / "src/a.txt").chmod(0o755)
        self.assertEqual(coverage.current_drift(self.base), ["src/a.txt"])

    def test_later_commit_does_not_rewrite_historical_inventory(self):
        before = copy.deepcopy(coverage.inventory(self.base))
        self.write("docs/a.md", b"new revision")
        self.commit()
        self.assertEqual(coverage.inventory(self.base), before)
        self.assertEqual(coverage.current_drift(self.base), ["docs/a.md"])

    def test_replacement_objects_do_not_rewrite_pinned_source_bytes(self):
        self.write("src/a.txt", b"replacement bytes")
        self.commit()
        replacement = self.git("rev-parse", "HEAD").decode().strip()
        self.git("replace", self.base, replacement)
        self.assertEqual(self.git("show", self.base + ":src/a.txt"), b"replacement bytes")
        # Exercise the production Git boundary, not the fixture's command helper.
        with patch.object(coverage, "git", original_git):
            self.assertEqual(coverage.blob(self.base, "src/a.txt"), b"first\x00bytes")

    def test_commit_dates_and_parents_are_distinct_and_ignore_replacements(self):
        authored = "2001-02-03T04:05:06+09:00"
        committed = "2002-03-04T05:06:07-04:00"
        self.write("src/a.txt", b"dated commit")
        with patch.dict(os.environ, {"GIT_AUTHOR_DATE": authored, "GIT_COMMITTER_DATE": committed}):
            self.commit()
        revision = self.git("rev-parse", "HEAD").decode().strip()
        self.git("replace", revision, self.base)
        with patch.object(coverage, "git", original_git):
            records = coverage.commit_records(revision)
        selected = next(row for row in records if row["commit"] == revision)
        self.assertEqual(selected["authoredAt"], authored)
        self.assertEqual(selected["committedAt"], committed)
        self.assertEqual(selected["parents"], [self.base])
        self.assertEqual([row["commit"] for row in records], [self.base, revision])

    def test_symlink_bytes_and_target_are_distinct(self):
        (self.root / "alias").symlink_to("src/a.txt")
        self.commit()
        revision = self.git("rev-parse", "HEAD").decode().strip()
        row = next(r for r in coverage.inventory(revision)["artifacts"] if r["path"] == "alias")
        self.assertEqual(row["mode"], "120000")
        self.assertEqual(row["sha256"], coverage.digest(b"src/a.txt"))
        self.assertEqual(coverage.current_drift(revision), [])

    def test_only_exact_projection_paths_are_exempt(self):
        self.write("scripts/lineage_coverage.py", b"projection input")
        self.write("research/development-lineage/graph.json", b"generated")
        self.write("research/development-lineage/unregistered.json", b"new input")
        self.assertEqual(coverage.current_drift(self.base), ["research/development-lineage/unregistered.json"])

    def graph(self):
        return {"schema": "usl-resource-graph/v1", "resources": [
            {"id": "task:1", "types": ["urn:owner:WorkItem"], "metadata": {"status": "PLANNED", "authority": "SECONDARY_AI"}},
            {"id": "evidence:1", "types": ["urn:owner:Evidence"]}],
            "meanings": [{"id": "supports", "description": "Evidence supports declared work"}],
            "links": [{"id": "link:1", "meaning": "supports", "participants": [
                {"role": "work", "resource": "task:1"}, {"role": "evidence", "resource": "evidence:1"}]}]}

    def test_native_ids_status_and_document_scope_survive(self):
        graph = self.graph()
        summary = coverage.graph_summary("graph-a.json", graph)
        self.assertEqual(summary["resources"], ["task:1", "evidence:1"])
        self.assertEqual(summary["links"], ["link:1"])
        self.assertEqual(summary["work"][0]["metadata"], graph["resources"][0]["metadata"])
        self.assertEqual(summary["work"][0]["selector"], "/resources/0")
        self.assertNotEqual(coverage.work_uid("graph-a.json", "task:1"), coverage.work_uid("graph-b.json", "task:1"))

    def test_invalid_native_graphs_fail_closed(self):
        mutations = [
            lambda g: g["resources"].append(copy.deepcopy(g["resources"][0])),
            lambda g: g["links"][0].update(meaning="unknown"),
            lambda g: g["links"][0]["participants"][0].update(resource="missing"),
            lambda g: g["links"][0]["participants"][0].update(role="evidence"),
        ]
        for mutate in mutations:
            with self.subTest(mutation=mutate):
                value = self.graph()
                mutate(value)
                with self.assertRaises(AssertionError):
                    coverage.graph_summary("bad.json", value)

    def test_old_self_projection_is_indexed_without_recursive_work_import(self):
        result = coverage.graph_summary("research/development-lineage/graph.json", self.graph())
        self.assertEqual(result["scope"], "PRIOR_SELF_PROJECTION")
        self.assertEqual(result["resources"], ["task:1", "evidence:1"])
        self.assertEqual(result["work"], [])


if __name__ == "__main__":
    unittest.main()
