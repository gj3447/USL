"""Contract attacks on the completion plan; these are not product acceptance runs."""
import copy
import json
import unittest
from functional_assurance import INPUT, NS, ROLES, CORE, validate_plan, projections, readiness, encoded, requirements_for


class FunctionalAssuranceTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.plan = json.loads(INPUT.read_text())

    def rejects(self, mutate):
        changed = copy.deepcopy(self.plan)
        mutate(changed)
        with self.assertRaises((ValueError, KeyError, IndexError)):
            validate_plan(changed)

    def test_core_and_product_have_different_exact_obligations(self):
        core = readiness(self.plan, NS + "profile:core")
        product = readiness(self.plan, NS + "profile:product")
        self.assertEqual(core["requiredRequirements"], sorted(NS + "requirement:" + x for x in CORE))
        self.assertEqual(len(core["pendingCases"]), 14)
        self.assertEqual(set(product["requiredRequirements"]), {x["id"] for x in self.plan["requirements"]})
        self.assertEqual(len(product["pendingCases"]), 24)
        self.assertEqual(core["status"], "NOT_READY")
        self.assertEqual(product["status"], "NOT_READY")

    def test_unknown_profile_never_becomes_vacuously_complete(self):
        with self.assertRaises(ValueError):
            readiness(self.plan, NS + "profile:missing")

    def test_historical_fixes_do_not_count_as_current_qualification(self):
        self.assertEqual(len(self.plan["findings"]), 6)
        self.assertTrue(all(x["status"] == "FIXED_FOCUSED_ONLY" for x in self.plan["findings"]))
        self.rejects(lambda p: p["cases"][0].update(execution="PASS"))
        self.rejects(lambda p: p["profiles"][0].update(releaseStatus="READY"))
        self.rejects(lambda p: p.update(status="COMPLETE"))

    def test_sources_are_bound_to_real_git_bytes(self):
        self.rejects(lambda p: p["sources"][0].update(sha256="sha256:" + "0" * 64))
        self.rejects(lambda p: p["sources"][0].update(path="../private"))
        self.rejects(lambda p: p["sources"][0].update(commit="HEAD"))

    def test_work_keeps_its_original_id_selector_title_and_state(self):
        for field, value in [("nativeId", "wrong"), ("id", "task:invented"), ("declaredStatus", "COMPLETE"), ("title", "rewritten"), ("pointer", "/tasks/0")]:
            with self.subTest(field=field):
                self.rejects(lambda p: p["workReferences"][0].update({field: value}))

    def test_unknown_work_and_orphan_case_are_rejected(self):
        self.rejects(lambda p: p["requirements"][0].update(work=["task:missing"]))
        self.rejects(lambda p: p["cases"][0].update(requirement=NS + "requirement:stdin"))

    def test_missing_negative_case_cannot_improve_completeness(self):
        self.rejects(lambda p: p["requirements"][0]["cases"].pop())
        self.rejects(lambda p: p["cases"][1].update(kind="positive"))
        self.rejects(lambda p: p["cases"][0].update(matrix=[]))

    def test_scope_cannot_silently_drop_stdin_or_an_extension(self):
        self.rejects(lambda p: p["profiles"][0]["requires"].remove(NS + "requirement:stdin"))
        self.rejects(lambda p: p["profiles"][-1]["extends"].pop())
        self.rejects(lambda p: p["requirements"].pop())

    def test_dependency_cycles_fail_but_other_relation_cycles_are_not_forbidden(self):
        self.rejects(lambda p: p["profiles"][0]["extends"].append(NS + "profile:product"))
        self.rejects(lambda p: p["stages"][0]["dependsOn"].append(NS + "stage:4"))

    def test_findings_preserve_fix_revision_and_test_selector(self):
        self.rejects(lambda p: p["findings"][0].update(fixedBy=p["sourceCommit"]))
        self.rejects(lambda p: p["findings"][0].update(testSelector="not an existing regression test"))
        self.rejects(lambda p: p["findings"].pop())

    def test_user_authority_and_owner_boundaries_do_not_promote(self):
        self.rejects(lambda p: p["userRequest"].update(authority="SECONDARY_AI"))
        self.rejects(lambda p: p["boundaries"].update(authority="GRANTED"))
        self.rejects(lambda p: p["boundaries"].update(universalPerfection="PROVEN"))

    def test_duplicate_ids_fail_across_kinds(self):
        self.rejects(lambda p: p["sources"].append(copy.deepcopy(p["sources"][0])))
        self.rejects(lambda p: p["profiles"][0].update(id=p["sources"][0]["id"]))

    def test_work_contribution_does_not_erase_original_dependencies(self):
        self.rejects(lambda p: p.update(mappingSemantics="WHOLE_PACKAGE_EQUIVALENCE"))
        graph, _, _ = projections(self.plan)
        work = next(x for x in graph["resources"] if x["id"] == "package:CP20")
        self.assertEqual(work["metadata"]["originalDependsOn"], ["package:CP11", "package:CP18", "package:CP19"])
        self.assertNotIn(NS + "requirement:interchange", requirements_for(self.plan, NS + "profile:core"))

    def test_projection_preserves_exact_cli_and_fix_paths(self):
        graph, profile, _ = projections(self.plan)
        nodes = {x["id"]: x for x in graph["resources"]}
        tuples = {(x["meaning"], *(p["resource"] for p in x["participants"])) for x in graph["links"]}
        for suffix, work in [("adapt-parity", "task:C02"), ("stdin", "task:C03"), ("package-bin", "task:C04")]:
            requirement = NS + "requirement:" + suffix
            self.assertIn((NS + "requires", NS + "profile:core", requirement), tuples)
            self.assertIn((NS + "maps_to", requirement, work), tuples)
            self.assertEqual(nodes[work]["metadata"]["nativeId"], work)
        for finding in self.plan["findings"]:
            commit = NS + "commit:" + finding["fixedBy"]
            self.assertIn((NS + "fixed_by", finding["id"], commit), tuples)
            self.assertIn("authoredAt", nodes[commit]["metadata"])
            self.assertIn("committedAt", nodes[commit]["metadata"])
        self.assertTrue(profile["closedMeanings"])
        self.assertEqual({m["id"] for m in profile["meanings"]}, {NS + k for k in ROLES})

    def test_input_collection_order_does_not_change_graph_identity(self):
        changed = copy.deepcopy(self.plan)
        for key in ("profiles", "requirements", "cases", "sources", "workReferences", "findings", "stages", "standards", "competencyQuestions"):
            changed[key].reverse()
        original = projections(self.plan)
        reordered = projections(changed)
        self.assertEqual(encoded(original[0]), encoded(reordered[0]))
        self.assertEqual(encoded(original[1]), encoded(reordered[1]))
        self.assertEqual(encoded(original[2]), encoded(reordered[2]))


if __name__ == "__main__":
    unittest.main()
