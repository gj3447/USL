#!/usr/bin/env python3
"""Read a pinned owner tool graph. Never execute its commands or grant access."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import sys
from urllib.parse import quote

ROOT = Path(__file__).resolve().parents[1]
CATALOG = ROOT / 'connections/loop-tools/catalog.json'
BINDING = ROOT / '.usl/local/loop-guide.json'
BASE = 'https://github.com/airobotics-ailab/HOW_TO_LOOP_ENGINEERING/entity/'
HOW = 'https://github.com/airobotics-ailab/HOW_TO_LOOP_ENGINEERING/howto/'
USE = 'urn:usl:tool-guide:'
PROV = 'http://www.w3.org/ns/prov#'
GROUPS = {'owners': 'Owner', 'tools': 'Tool', 'guides': 'Guide', 'steps': 'Step', 'commands': 'Command', 'evidence': 'Evidence', 'principles': 'Principle', 'sources': 'Source'}
REFS = {'owner': 'owners', 'guide': 'guides', 'tool': 'tools', 'sources': 'sources', 'commands': 'commands', 'requires': 'steps', 'evidence': 'evidence', 'principles': 'principles'}
PRED = {'owner': 'ownedBy', 'guide': 'inGuide', 'tool': 'usesTool', 'sources': PROV + 'wasDerivedFrom', 'commands': 'hasCommand', 'requires': 'requires', 'evidence': 'evidencedBy', 'principles': 'appliesPrinciple'}
FILES = {'catalog/howto.json', 'catalog/howto-sources.json', 'catalog/cli.json', 'docs/CLI_USAGE.md'}

class GuideError(Exception):
    pass

def unique_pairs(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise GuideError('DUPLICATE_JSON_KEY')
        result[key] = value
    return result

def read_bytes(path, limit=1024 * 1024):
    fd = os.open(path, os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, 'rb') as handle:
        if not stat.S_ISREG(os.fstat(handle.fileno()).st_mode):
            raise GuideError('SOURCE_NOT_REGULAR')
        raw = handle.read(limit + 1)
    if len(raw) > limit:
        raise GuideError('INPUT_LIMIT')
    return raw

def decode(raw):
    return json.loads(raw.decode('utf8'), object_pairs_hook=unique_pairs)

def sha(raw):
    return 'sha256:' + hashlib.sha256(raw).hexdigest()

def uri(key):
    return BASE + quote(key, safe='')

def require(condition, code):
    if not condition:
        raise GuideError(code)

def direct_guidance(intent):
    return {'status': 'NO_AGENT_LOOP_NEEDED', 'intent': intent,
            'guidance': '설치 확인은 loop-tools doctor/각 CLI 도움말, 단순 작업은 직접 수행한다.',
            'execution': 'NOT_EXECUTED', 'authorization': 'NOT_GRANTED'}

class Guide:
    def __init__(self, catalog_path=CATALOG, binding_path=BINDING):
        catalog_bytes = read_bytes(catalog_path)
        self.catalog = decode(catalog_bytes)
        self.mapping_digest = sha(catalog_bytes)
        require(self.catalog.get('schema') == 'usl-loop-guide/v1', 'INVALID_CATALOG')
        require(self.catalog['source']['repository'] == 'https://github.com/airobotics-ailab/HOW_TO_LOOP_ENGINEERING', 'WRONG_SOURCE_OWNER')
        require(re.fullmatch('[a-f0-9]{40}', self.catalog['source']['revision']), 'INVALID_SOURCE_REVISION')
        binding = decode(read_bytes(binding_path, 16384))
        require(set(binding) == {'schema', 'sourceRoot'} and binding['schema'] == 'usl-loop-guide-binding/v1', 'INVALID_BINDING')
        source_root = Path(binding['sourceRoot']).resolve(strict=True)
        require(source_root.is_dir(), 'SOURCE_ROOT_NOT_DIRECTORY')
        pins = self.catalog['source']['files']
        require(set(pins) == FILES, 'INVALID_SOURCE_SET')
        loaded = {}
        for name, digest in pins.items():
            raw = read_bytes(source_root / name)
            require(sha(raw) == digest, 'SOURCE_CHANGED:' + name)
            if name.endswith('.json'):
                loaded[name] = decode(raw)
        self.howto = loaded['catalog/howto.json']
        require(self.howto['schema'] == 'loop-engineering/howto@1', 'UNSUPPORTED_SOURCE_SCHEMA')
        require(loaded['catalog/howto-sources.json']['schema'] == 'loop-engineering/howto-sources@1', 'UNSUPPORTED_SOURCE_SCHEMA')
        groups = {k: self.howto[k] for k in GROUPS if k != 'sources'}
        groups['sources'] = loaded['catalog/howto-sources.json']['sources']
        self.nodes, self.kinds = {}, {}
        for group, rows in groups.items():
            require(isinstance(rows, list) and len(rows) <= 512, 'GRAPH_LIMIT')
            for row in rows:
                identity = row['id']
                require(identity not in self.nodes, 'DUPLICATE_ID')
                self.nodes[identity], self.kinds[identity] = row, group
        for row in self.nodes.values():
            for field, group in REFS.items():
                values = row.get(field, [])
                for target in values if isinstance(values, list) else [values]:
                    require(self.kinds.get(target) == group, 'WRONG_REFERENCE:' + row['id'] + ':' + field)
        cli = loaded['catalog/cli.json']
        require(cli['schema'] == 'loop-engineering/cli@1', 'UNSUPPORTED_CLI_SCHEMA')
        self.cli = {row['id']: row for row in cli['tools']}
        require(len(self.cli) == len(cli['tools']), 'DUPLICATE_CLI_ID')
        self.profiles = {row['command']: row for row in self.catalog['profiles']}
        require(len(self.profiles) == 3 == len(self.catalog['profiles']), 'INVALID_PROFILE_SET')
        require(set(self.profiles) == {'loop-mini', 'loop-aider', 'loop-eval'}, 'UNKNOWN_CLI_ALIAS')
        for alias, profile in self.profiles.items():
            require(set(profile) == {'id', 'command', 'cli', 'tool', 'step', 'intents', 'inputs', 'outputs', 'preconditions', 'budget'}, 'INVALID_USAGE_FIELDS')
            require(profile['id'].startswith('urn:usl:loop-guide:'), 'INVALID_USAGE_ID')
            for field in ('intents', 'inputs', 'outputs', 'preconditions', 'budget'):
                values = profile[field]
                require(isinstance(values, list) and 0 < len(values) <= 32 and all(isinstance(v, str) and 0 < len(v) <= 4096 for v in values), 'INVALID_USAGE_VALUE')
            tool, step = self.nodes[profile['tool']], self.nodes[profile['step']]
            declared = self.cli[profile['cli']]
            require(self.kinds[profile['tool']] == 'tools' and self.kinds[profile['step']] == 'steps', 'WRONG_PROFILE_ROLE')
            require(declared['command'] == alias and declared['version'] == tool['version'], 'CLI_BINDING_CHANGED')
            require(step['when'] and step['not_when'] and step['commands'], 'MISSING_USAGE_CONDITIONS')
            require(all(self.nodes[c]['tool'] == profile['tool'] for c in step['commands']), 'COMMAND_TOOL_MISMATCH')
            self.closure([profile['step']])

    def closure(self, seeds):
        selected, active = set(), set()
        def visit(identity, prerequisites=False):
            require(identity in self.nodes, 'UNKNOWN_ID')
            if identity in selected:
                return
            if prerequisites:
                require(identity not in active, 'PREREQUISITE_CYCLE')
                active.add(identity)
                for prior in self.nodes[identity].get('requires', []):
                    visit(prior, True)
                active.remove(identity)
            selected.add(identity)
            require(len(selected) <= 128, 'SLICE_LIMIT')
            for field in REFS:
                values = self.nodes[identity].get(field, [])
                for target in values if isinstance(values, list) else [values]:
                    visit(target, field == 'requires')
        for seed in seeds:
            visit(seed, self.kinds.get(seed) == 'steps')
        return sorted(selected)

    def describe(self, alias):
        require(alias in self.profiles, 'UNKNOWN_TOOL')
        profile = self.profiles[alias]
        tool, step = self.nodes[profile['tool']], self.nodes[profile['step']]
        selected = self.closure([profile['step']])
        commands = [{**self.nodes[c], 'evidenceRecord': self.nodes[self.nodes[c]['evidence']]} for c in step['commands']]
        return {'tool': tool, 'command': alias, 'owner': self.nodes[tool['owner']], 'declaredVersion': tool['version'],
                'when': step['when'], 'notWhen': step['not_when'], 'usage': step['body'],
                'inputs': profile['inputs'], 'outputs': profile['outputs'], 'preconditions': profile['preconditions'],
                'budget': profile['budget'], 'commands': commands,
                'prerequisites': [self.nodes[p] for p in selected if self.kinds[p] == 'steps' and p != step['id']],
                'sources': [self.nodes[p] for p in selected if self.kinds[p] == 'sources'],
                'selection': selected, 'source': self.catalog['source'],
                'mappingAuthority': 'SECONDARY_AI_LOCAL_APPLICATION', 'mappingDigest': self.mapping_digest, 'readiness': 'NOT_CHECKED',
                'execution': 'NOT_EXECUTED', 'authorization': 'NOT_GRANTED'}

    def select(self, intent):
        if intent in ('inspect', 'direct'):
            return direct_guidance(intent)
        matches = [self.describe(alias) for alias, p in self.profiles.items() if intent in p['intents']]
        require(len(matches) == 1, 'NO_UNIQUE_USAGE_MATCH')
        return {'status': 'GUIDANCE_MATCH', 'intent': intent, 'match': matches[0]}

    def graph(self, alias):
        profile = self.profiles[alias]
        selected = self.closure([profile['step']])
        context = {'@vocab': HOW, 'key': HOW + 'key', 'title': 'http://www.w3.org/2000/01/rdf-schema#label',
                   'prov': PROV, 'use': USE}
        for field, predicate in PRED.items():
            context[field] = {'@id': predicate if ':' in predicate else HOW + predicate, '@type': '@id'}
        graph = []
        for identity in selected:
            row = self.nodes[identity]
            node = {'@id': uri(identity), '@type': HOW + GROUPS[self.kinds[identity]], 'key': identity}
            for field, value in row.items():
                if field == 'id' or value is None:
                    continue
                if field in REFS:
                    value = [uri(v) for v in value] if isinstance(value, list) else uri(value)
                node[field] = value
            graph.append(node)
        profile_node = {'@id': profile['id'], '@type': USE + 'UsageProfile',
                        'use:tool': {'@id': uri(profile['tool'])}, 'use:step': {'@id': uri(profile['step'])},
                        'use:input': profile['inputs'], 'use:output': profile['outputs'],
                        'use:precondition': profile['preconditions'], 'use:budget': profile['budget'],
                        'use:intent': profile['intents'], 'use:authorization': 'NOT_GRANTED',
                        'use:mappingDigest': self.mapping_digest,
                        'use:execution': 'NOT_EXECUTED', 'use:readiness': 'NOT_CHECKED'}
        graph.append(profile_node)
        for name, digest in self.catalog['source']['files'].items():
            location = self.catalog['source']['repository'] + '/blob/' + self.catalog['source']['revision'] + '/' + name
            profile_node.setdefault('prov:wasDerivedFrom', []).append({'@id': location})
            graph.append({'@id': location, '@type': PROV + 'Entity', 'use:observedByteDigest': digest})
        return {'@context': context, '@graph': graph}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--binding', type=Path, default=BINDING, help='private source-root binding; no credential fields')
    sub = parser.add_subparsers(dest='action', required=True)
    sub.add_parser('list', help='list the three declared loop CLIs and supported intents')
    show = sub.add_parser('show', help='show usage, conditions, commands and evidence for one CLI')
    show.add_argument('tool', choices=['loop-mini', 'loop-aider', 'loop-eval'])
    choose = sub.add_parser('select', help='match an explicit situation; never executes a suggested command')
    choose.add_argument('--intent', choices=['execute', 'edit', 'evaluate', 'inspect', 'direct'], required=True)
    graph = sub.add_parser('graph', help='export one bounded usage graph as JSON-LD')
    graph.add_argument('tool', choices=['loop-mini', 'loop-aider', 'loop-eval'])
    sub.add_parser('check', help='check source pins, typed references and usage bindings only')
    args = parser.parse_args()
    try:
        # Choosing no loop does not depend on tool installation or source availability.
        guide = None if args.action == 'select' and args.intent in ('inspect', 'direct') else Guide(binding_path=args.binding)
        if args.action == 'list':
            result = {'tools': [{k: p[k] for k in ('command', 'intents', 'inputs', 'outputs')} for p in guide.profiles.values()], 'execution': 'NOT_EXECUTED'}
        elif args.action == 'show': result = guide.describe(args.tool)
        elif args.action == 'select': result = direct_guidance(args.intent) if guide is None else guide.select(args.intent)
        elif args.action == 'graph': result = guide.graph(args.tool)
        else: result = {'status': 'PASS', 'tools': len(guide.profiles), 'sourceFiles': len(FILES), 'scope': 'PINS_TYPED_REFERENCES_AND_DECLARED_USAGE_ONLY', 'runtimeExecution': 'NOT_PERFORMED'}
        raw = json.dumps(result, ensure_ascii=False, indent=2)
        require(len(raw.encode()) <= 1024 * 1024, 'OUTPUT_LIMIT')
        print(raw)
        return 0
    except (GuideError, OSError, ValueError, KeyError, TypeError, RecursionError) as error:
        code = str(error) if isinstance(error, GuideError) else type(error).__name__
        print(json.dumps({'status': 'HOLD', 'reason': code, 'execution': 'NOT_EXECUTED'}, ensure_ascii=False), file=sys.stderr)
        return 2

if __name__ == '__main__':
    raise SystemExit(main())
