"""Small authored fixtures for the read-only owner-graph consumer."""
import copy
import importlib.util
import json
import os
import subprocess
import sys
from pathlib import Path
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location('loop_guide', ROOT / 'scripts/loop-guide.py')
m = importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)

class LoopGuideTests(unittest.TestCase):
    def setUp(self):
        self.folder = tempfile.TemporaryDirectory(prefix='usl-loop-guide-')
        self.addCleanup(self.folder.cleanup)
        self.root = Path(self.folder.name)
        self.catalog = json.loads((ROOT / 'connections/loop-tools/catalog.json').read_text())
        owners = [{'id': 'owner:loop', 'title': 'Fixture owner'}, {'id': 'owner:rules', 'title': 'Fixture evaluator owner'}]
        how = {'schema': 'loop-engineering/howto@1', 'owners': owners, 'tools': [],
               'guides': [{'id': 'guide:harness-cli', 'title': 'Fixture guide', 'owner': 'owner:loop'}],
               'steps': [{'id': 'step:h-contract', 'title': 'Contract', 'guide': 'guide:harness-cli', 'owner': 'owner:loop', 'requires': [], 'commands': [], 'sources': []}],
               'commands': [], 'evidence': [{'id': 'evidence:not-run', 'title': 'Unexecuted', 'status': 'NOT_RUN'}], 'principles': []}
        cli = {'schema': 'loop-engineering/cli@1', 'tools': []}
        for p in self.catalog['profiles']:
            how['tools'].append({'id': p['tool'], 'title': p['command'], 'owner': 'owner:loop', 'version': '1', 'sources': ['source:fixture']})
            how['steps'].append({'id': p['step'], 'title': p['command'], 'owner': 'owner:loop', 'guide': 'guide:harness-cli',
                                 'when': 'selected situation', 'not_when': 'not a grant', 'body': 'Fixture usage', 'commands': ['command:' + p['cli']], 'requires': ['step:h-contract'], 'sources': ['source:fixture']})
            how['commands'].append({'id': 'command:' + p['cli'], 'title': 'Example', 'tool': p['tool'], 'code': 'DATA ONLY', 'effect': 'model-call',
                                    'expected': 'Fixture outcome', 'failure': 'Stop', 'sources': ['source:fixture'], 'evidence': 'evidence:not-run'})
            cli['tools'].append({'id': p['cli'], 'command': p['command'], 'version': '1'})
        self.how = how
        self.contents = {'catalog/howto.json': how, 'catalog/cli.json': cli,
                         'catalog/howto-sources.json': {'schema': 'loop-engineering/howto-sources@1', 'sources': [{'id': 'source:fixture', 'title': 'Fixture source', 'url': 'https://example.invalid/source'}]},
                         'docs/CLI_USAGE.md': 'Fixture only'}
        self.binding = self.root / 'binding.json'
        self.binding.write_text(json.dumps({'schema': 'usl-loop-guide-binding/v1', 'sourceRoot': str(self.root)}))
        self.write()

    def write(self):
        for name, value in self.contents.items():
            path = self.root / name; path.parent.mkdir(parents=True, exist_ok=True)
            raw = (json.dumps(value) if name.endswith('.json') else value).encode()
            path.write_bytes(raw); self.catalog['source']['files'][name] = m.sha(raw)
        self.catalog_path = self.root / 'consumer.json'
        self.catalog_path.write_text(json.dumps(self.catalog))

    def guide(self):
        return m.Guide(self.catalog_path, self.binding)

    def test_context_selects_only_the_requested_tool_and_preserves_unexecuted_evidence(self):
        guide = self.guide()
        for intent, alias in [('execute', 'loop-mini'), ('edit', 'loop-aider'), ('evaluate', 'loop-eval')]:
            card = guide.select(intent)['match']
            self.assertEqual(card['command'], alias)
            self.assertEqual([p for p in card['selection'] if guide.kinds[p] == 'tools'], [card['tool']['id']])
            self.assertEqual(card['commands'][0]['evidenceRecord']['status'], 'NOT_RUN')
            self.assertEqual(card['authorization'], 'NOT_GRANTED')
        self.assertEqual(guide.select('direct')['status'], 'NO_AGENT_LOOP_NEEDED')
        self.assertEqual(guide.select('inspect')['status'], 'NO_AGENT_LOOP_NEEDED')
        result = subprocess.run([sys.executable, '-B', str(ROOT / 'scripts/loop-guide.py'), '--binding', str(self.root / 'missing.json'), 'select', '--intent', 'direct'], capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout)['status'], 'NO_AGENT_LOOP_NEEDED')

    def test_changed_source_is_rejected_without_automatic_repin(self):
        (self.root / 'docs/CLI_USAGE.md').write_text('changed')
        with self.assertRaisesRegex(m.GuideError, 'SOURCE_CHANGED'): self.guide()

    def test_wrong_reference_role_and_prerequisite_cycle_are_rejected(self):
        self.how['commands'][0]['tool'] = 'owner:loop'; self.write()
        with self.assertRaisesRegex(m.GuideError, 'WRONG_REFERENCE'): self.guide()
        self.how['commands'][0]['tool'] = 'tool:howto:mini'
        self.how['steps'][0]['requires'] = ['step:h-mini']; self.write()
        with self.assertRaisesRegex(m.GuideError, 'PREREQUISITE_CYCLE'): self.guide()

    def test_command_text_is_data_and_private_root_is_not_returned(self):
        marker = self.root / 'must-not-exist'
        self.how['commands'][0]['code'] = 'touch ' + str(marker); self.write()
        card = self.guide().describe('loop-mini')
        self.assertEqual(card['commands'][0]['code'], 'touch ' + str(marker))
        self.assertFalse(marker.exists())
        # Registration paths are not emitted; this authored command can itself contain arbitrary text.
        card['commands'][0]['code'] = 'redacted fixture command'
        self.assertNotIn(str(self.root), json.dumps(card))

    def test_jsonld_keeps_owner_identity_relations_and_local_mapping_separate(self):
        guide = self.guide(); doc = guide.graph('loop-eval')
        nodes = {n['@id']: n for n in doc['@graph']}
        command = nodes[m.uri('command:promptfoo')]
        self.assertEqual(command['tool'], m.uri('tool:howto:eval'))
        self.assertEqual(nodes[m.uri('tool:howto:eval')]['owner'], m.uri('owner:loop'))
        self.assertEqual(doc['@context']['sources']['@id'], m.PROV + 'wasDerivedFrom')
        profile = nodes['urn:usl:loop-guide:eval']
        self.assertEqual(profile['use:authorization'], 'NOT_GRANTED')
        self.assertEqual(len(profile['prov:wasDerivedFrom']), 4)
        self.assertNotIn(m.uri('tool:howto:mini'), nodes)

if __name__ == '__main__':
    unittest.main()
