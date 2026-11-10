/** Post-build gate: intentionally excluded from the pre-build *.test.ts suite. */
import assert from "node:assert/strict"
import { test } from "node:test"
import { execFile } from "node:child_process"
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises"
import { dirname, join, delimiter } from "node:path"
import { tmpdir } from "node:os"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import { createHash } from "node:crypto"
import { Client } from "@modelcontextprotocol/client"
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio"
import { holdPythonEngineRuntime } from "./python-engine-runtime-fixture.js"

const run = promisify(execFile)
const root = fileURLToPath(new URL("..", import.meta.url))
const source = 'usl "0.1"; namespace "installed"; resource a = "https://example.test/a"; resource b = "https://example.test/b"; meaning pair(left: url, right: url) = "pair"; link ab = pair(left: a, right: b);'

test("packed package runs installed CLI, every SDK export and MCP outside its source checkout", {
  timeout: process.env.USL_PACKAGE_INSTALL_TMPDIR ? 360_000 : 180_000,
}, async t => {
  const scratch = await mkdtemp(join(tmpdir(), "usl-package-"))
  t.after(() => rm(scratch, { recursive: true, force: true }))
  // Managed runners can keep Git fixtures in a small private tmpfs while npm's
  // installed dependencies/tarball use the already admitted bulk scratch.
  const installScratch = process.env.USL_PACKAGE_INSTALL_TMPDIR
    ? await mkdtemp(join(process.env.USL_PACKAGE_INSTALL_TMPDIR, "usl-package-install-")) : scratch
  if (installScratch !== scratch) t.after(() => rm(installScratch, { recursive: true, force: true }))
  const consumer = join(installScratch, "consumer"), elsewhere = join(scratch, "unrelated-cwd")
  await mkdir(consumer); await mkdir(elsewhere)
  const manifest = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
    name: string; version: string; dependencies: Record<string, string>; bin: Record<string, string>; engines: Record<string, string>; exports: Record<string, { import: string; types: string }>
  }
  const optionalSdk = {
    "graph-engine-adapter": "createGraphEngineAdapter",
    "graph-engine-rdflib": "createRdfLibGraphEngine",
    "rdf-canonical-digest": "createRdfCanonicalizer",
    "standard-interchange": "createStandardInterchange",
    "fragment-bindings": "createFragmentResolver", "fragment-local": "createLocalFragmentReader",
    "git-workspace": "exportGitWorkspacePackage",
    "git-dependencies": "exportGitObjectClosure", "git-dependency-package": "importGitDependencyPackage",
    "native-github": "createNativeGithubAdapter", "native-github-profile": "createNativeGithubProfileHost",
    "standard-profiles": "parseStandardProfileRegistry", "revision-merge": "createRevisionConsumer",
    "revision-retention": "createRevisionRetentionController", "owner-reconciliation": "createOwnerReconciliationHost",
    "storage-guard-reconciliation": "createStorageGuardReconciliationOwner",
  }
  for (const name of Object.keys(optionalSdk)) assert.ok(manifest.exports[`./${name}`], `required SDK subpath missing: ${name}`)
  // Fail visibly if build was omitted; never compile silently inside this gate.
  assert.match(await readFile(join(root, "dist/src/cli.js"), "utf8"), /^#!\/usr\/bin\/env node/)
  const env = { ...process.env, PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}`, NODE_OPTIONS: "", NODE_PATH: "", USL_MCP_POLICY: "", USL_GIT_REPOS: "{}", USL_KG_SOURCES: "{}", npm_config_update_notifier: "false" }
  const npm = process.platform === "win32" ? "npm.cmd" : "npm"
  const packed = await run(npm, ["pack", "--json", "--ignore-scripts", "--pack-destination", installScratch], { cwd: root, env, timeout: 60_000, maxBuffer: 4 * 1024 * 1024 })
  const [archive] = JSON.parse(packed.stdout) as Array<{ filename: string; integrity: string; files: Array<{ path: string }> }>
  assert.ok(archive)
  assert.ok(archive.files.some(f => f.path === "licenses/rdf-canonize-BSD-3-Clause.txt"), "canonicalization adapter license must be shipped")
  assert.ok(archive.files.some(f => f.path === "dist/src/addons/graph-engine-rdflib.py"), "graph-engine worker must be shipped")
  for (const item of Object.values(manifest.exports)) {
    assert.ok(archive.files.some(f => f.path === item.import.replace(/^\.\//, "")), `missing export ${item.import}`)
    assert.ok(archive.files.some(f => f.path === item.types.replace(/^\.\//, "")), `missing declarations ${item.types}`)
  }
  // Keep the exact tested dependency versions. A semver install can silently
  // test different runtime libraries and also requires registry metadata.
  const tarball = `file:${join(installScratch, archive.filename)}`
  const consumerManifest = { name: "usl-package-consumer", version: "1.0.0", private: true, type: "module", dependencies: { usl: tarball } }
  const lock = JSON.parse(await readFile(join(root, "package-lock.json"), "utf8")) as { name: string; version: string; packages: Record<string, unknown> }
  lock.name = consumerManifest.name; lock.version = consumerManifest.version
  lock.packages[""] = consumerManifest
  lock.packages["node_modules/usl"] = { version: manifest.version, resolved: tarball, integrity: archive.integrity, dependencies: manifest.dependencies, bin: manifest.bin, engines: manifest.engines }
  await writeFile(join(consumer, "package.json"), JSON.stringify(consumerManifest))
  await writeFile(join(consumer, "package-lock.json"), JSON.stringify(lock))
  await run(npm, ["ci", "--ignore-scripts", "--no-audit", "--no-fund", "--omit=dev"], {
    cwd: consumer, env, timeout: installScratch === scratch ? 90_000 : 240_000, maxBuffer: 4 * 1024 * 1024,
  })
  const installed = join(consumer, "node_modules/usl")
  assert.ok((await realpath(installed)).startsWith(consumer), "package must be installed, not linked to the checkout")
  const bin = join(consumer, "node_modules/.bin/usl")
  const mcpBin = join(consumer, "node_modules/.bin/usl-mcp")
  const stateBin = join(consumer, "node_modules/.bin/usl-git-state")
  const fixture = join(elsewhere, "input.usl")
  await writeFile(fixture, source)
  const invoke = (args: string[]) => run(bin, args, { cwd: elsewhere, env, timeout: 15_000, maxBuffer: 1024 * 1024 })
  assert.match((await invoke(["--help"])).stdout, /USL/)
  const check = await invoke(["check", "--source", fixture])
  assert.equal(check.stderr, ""); assert.equal(JSON.parse(check.stdout).valid, true)
  const context = await invoke(["context", "--source", fixture, "--focus", "a", "--target", "b"])
  assert.equal(JSON.parse(context.stdout).target.status, "FOUND")
  await assert.rejects(invoke(["unknown-command"]), (error: unknown) => {
    const e = error as { code?: number; stdout?: string }; return e.code === 64 && e.stdout === ""
  })
  const sdkProbe = join(consumer, "exports.mjs")
  await writeFile(sdkProbe, `import assert from 'node:assert/strict';\nfor (const name of ${JSON.stringify(Object.keys(manifest.exports).map(k => k === "." ? "usl" : "usl/" + k.slice(2)))}) { const exported = await import(name); assert(Object.keys(exported).length > 0, name); }\nfor (const [name, symbol] of Object.entries(${JSON.stringify(optionalSdk)})) { assert.equal(typeof (await import('usl/' + name))[symbol], 'function', name + ':' + symbol); }\n`)
  await run(process.execPath, [sdkProbe], { cwd: elsewhere, env, timeout: 20_000 })
  const interchangeProbe = join(consumer, "interchange.mjs")
  await writeFile(interchangeProbe, `import assert from 'node:assert/strict';
import { createStandardInterchange, pinInterchangeContexts } from 'usl/standard-interchange';
import { createRdfCanonicalizer } from 'usl/rdf-canonical-digest';
const engine = createStandardInterchange(), policy = pinInterchangeContexts([]);
const rdf = await engine.run({ operation: 'read-rdf', text: '<urn:s> <urn:p> "01"^^<http://www.w3.org/2001/XMLSchema#integer> .', syntax: 'N-Triples', blankNodeScope: 'urn:installed:scope' });
assert.equal(rdf.status, 'OK'); assert.equal(rdf.value.dataset.quads[0].object.value, '01');
const ld = await engine.run({ operation: 'jsonld', text: JSON.stringify(rdf.value.dataset), action: 'from-rdf', policy, expectedPolicyDigest: policy.digest, blankNodeScope: 'urn:installed:scope' });
assert.equal(ld.status, 'OK'); assert.equal(ld.value.document[0]['urn:p'][0]['@value'], '01');
assert(rdf.receipt.heapLimitBytes < 200 * 1024 * 1024);
const canonicalizer = createRdfCanonicalizer();
const ca = await canonicalizer.canonicalize({format:'application/n-quads',text:'_:a <urn:p> _:b .'});
const cb = await canonicalizer.canonicalize({format:'application/n-quads',text:'_:x <urn:p> _:y .'});
assert.equal(ca.status,'OK'); assert.equal(cb.status,'OK');
assert.equal(ca.datasetDigest.digest,cb.datasetDigest.digest); assert.notEqual(ca.rawByteDigest.digest,cb.rawByteDigest.digest);
assert.equal(ca.datasetDigest.algorithm,'RDFC-1.0'); assert(ca.value.runtime.heapLimitBytes < 170*1024*1024);
`)
  await run(process.execPath, ["--max-old-space-size=512", interchangeProbe], { cwd: elsewhere, env, timeout: 20_000 })
  if (process.platform === "linux") {
    const python = await holdPythonEngineRuntime()
    const graphProbe = join(consumer, "graph-engine.mjs")
    try {
      await writeFile(graphProbe, `import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { createGraphEngineAdapter, graphOwnerDescriptor, graphSnapshotDigest } from 'usl/graph-engine-adapter';
import { createRdfLibGraphEngine } from 'usl/graph-engine-rdflib';
import { contractDigest } from 'usl';
const engine = await createRdfLibGraphEngine({pythonExecutable:process.argv[2]});
const dataset = {schema:'usl-rdf-dataset/v1',graphs:[{termType:'DefaultGraph',value:''}],blankNodeScopes:[],quads:[]};
const descriptor = graphOwnerDescriptor({schema:'usl-graph-owner/v1',id:'urn:installed:owner',namespace:'urn:installed:scope',version:'1',scopeDigest:contractDigest({scope:'fixture'}),operations:['ASK'],durability:'PROCESS_LOCAL',updateContract:'NONE'});
const ownerDigest=contractDigest(descriptor), pin={ownerNamespace:descriptor.namespace,datasetId:'urn:installed:dataset',revision:'1',stateDigest:graphSnapshotDigest(dataset)};
const owner={descriptor,authorize:async call=>({allowed:true,ownerDigest,bindingDigest:call.bindingDigest}),read:async()=>({ownerDigest,pin,data:dataset})};
const adapter=createGraphEngineAdapter(engine,owner);
const request={schema:'usl-graph-engine-request/v1',id:'urn:installed:ask',engineDigest:adapter.engineDigest,ownerDigest,dataset:pin,operation:'ASK',query:'ASK { ?s ?p ?o }'};
const result=await adapter.execute(request);
assert.equal(result.status,'OK',JSON.stringify(result)); assert.deepEqual(result.value,{kind:'BOOLEAN',value:false}); assert.equal(result.effect,'NONE');
const worker=new URL('graph-engine-rdflib.py',import.meta.resolve('usl/graph-engine-rdflib'));
const original=await readFile(worker);
try {
  await writeFile(worker,Buffer.concat([original,Buffer.from('\\n# changed installed worker\\n')]));
  assert.equal((await adapter.execute({...request,id:'urn:installed:changed'})).code,'ENGINE_SOURCE_CHANGED');
  await writeFile(worker,Buffer.alloc(65537,32));
  assert.equal((await adapter.execute({...request,id:'urn:installed:grown'})).code,'ENGINE_SOURCE_UNAVAILABLE');
  await assert.rejects(createRdfLibGraphEngine({pythonExecutable:process.argv[2]}));
} finally { await writeFile(worker,original); }
`)
      await run(process.execPath, [graphProbe, python.executable], { cwd: elsewhere, env, timeout: 20_000 })
    } finally { await python.close() }
    const fragmentProbe = join(consumer, "fragments.mjs")
    await writeFile(fragmentProbe, `import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { createFragmentAnchor, createFragmentResolver, createFragmentResolverPolicy, fragmentByteDigest } from 'usl/fragment-bindings';
import { createLocalFragmentReader } from 'usl/fragment-local';
const root = dirname(fileURLToPath(import.meta.url));
const owner = 'urn:installed:fragment-owner', scopeDigest = fragmentByteDigest(Buffer.from('scope'));
const original = 'left target right', current = 'header left target right';
await writeFile(new URL('origin.txt', import.meta.url), original); await writeFile(new URL('current.txt', import.meta.url), current);
const pin = (text, revision) => ({ ownerNamespace: owner, sourceId: 'urn:installed:document', revisionId: 'urn:installed:' + revision, representationId: 'urn:installed:text', mediaType: 'text/plain', byteDigest: fragmentByteDigest(Buffer.from(text)), byteLength: Buffer.byteLength(text) });
const origin = { key: 'urn:installed:origin', pin: pin(original, 'original'), workspace: 'notes', path: 'origin.txt' };
const candidate = { key: 'urn:installed:current', pin: pin(current, 'current'), workspace: 'notes', path: 'current.txt' };
const anchor = createFragmentAnchor({ schema: 'usl-fragment-anchor-input/v1', id: 'urn:installed:fragment', source: origin.pin, position: { type: 'TextPositionSelector', start: 5, end: 11 }, provenance: ['urn:installed:selection'], contextCodePoints: 4 }, Buffer.from(original));
const reader = createLocalFragmentReader({ schema: 'usl-local-fragment-reader/v1', id: 'urn:installed:reader', ownerNamespace: owner, scopeDigest, roots: { notes: root }, sources: [origin, candidate] });
const now = Date.now(), policy = createFragmentResolverPolicy({ schema: 'usl-fragment-resolver-policy/v1', id: 'urn:installed:policy', version: 1, ownerNamespace: owner, scopeDigest, reader: reader.descriptor, validFrom: new Date(now - 1000).toISOString(), validUntil: new Date(now + 30000).toISOString(), sources: [origin, candidate].map(({ key, pin }) => ({ key, pin })), anchors: [{ id: anchor.id, digest: anchor.digest, originKey: origin.key }] });
const resolver = createFragmentResolver(policy, reader), result = await resolver.search(anchor, { schema: 'usl-fragment-search/v1', id: 'urn:installed:search', policyDigest: policy.digest, scopeDigest, expectedAnchorDigest: anchor.digest, sourceKeys: [candidate.key] });
assert.equal(result.status, 'MATCHED'); assert.equal((await resolver.readMatch(result, result.candidates[0].id)).text, 'target');
resolver.revoke(); assert.equal((await resolver.readMatch(result, result.candidates[0].id)).status, 'HOLD');
`)
    await run(process.execPath, [fragmentProbe], { cwd: elsewhere, env, timeout: 20_000 })
  }
  // Exercise the optional addon through the installed bin, including source
  // removal before verify/import. No source-tree or tsx fallback is available.
  const gitSource = join(elsewhere, "git-source"), backup = join(elsewhere, "backup"), output = join(elsewhere, "output")
  await mkdir(gitSource); await mkdir(backup); await mkdir(output)
  const git = (cwd: string, args: string[]) => run("git", ["-C", cwd, "-c", "core.hooksPath=/dev/null", ...args], {
    env: { ...env, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: process.platform === "win32" ? "NUL" : "/dev/null" }, timeout: 15_000 })
  await git(gitSource, ["init", "--template=", "--initial-branch=main"])
  await writeFile(join(gitSource, "note.txt"), "base\n"); await git(gitSource, ["add", "note.txt"])
  await git(gitSource, ["-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "base"])
  const head = (await git(gitSource, ["rev-parse", "HEAD"])).stdout.trim()
  await writeFile(join(gitSource, "note.txt"), "staged\n"); await git(gitSource, ["add", "note.txt"])
  await writeFile(join(gitSource, "note.txt"), "working\n")
  const exportSpec = join(elsewhere, "export.json"), verifySpec = join(elsewhere, "verify.json"), importSpec = join(elsewhere, "import.json")
  await writeFile(exportSpec, JSON.stringify({ schema: "usl-git-state-package-export/v1", sourceRoot: gitSource,
    ownerNamespace: "urn:installed:owner", repositoryId: "repo", worktreeId: "main", issuer: "urn:installed:issuer", observedAt: "2026-11-09T08:00:00Z",
    expectedHead: head, expectedRefs: { "refs/heads/main": head }, expectedObjectFormat: "sha1", selectedUntracked: [] }))
  const stateCli = (args: string[]) => run(stateBin, args, { cwd: elsewhere, env, timeout: 30_000, maxBuffer: 1024 * 1024 })
  const exported = JSON.parse((await stateCli(["export", "--spec", exportSpec, "--destination-parent", backup])).stdout)
  const captureSpec = join(elsewhere, "capture.json")
  if (process.platform === "linux") {
    await writeFile(captureSpec, JSON.stringify({ ...JSON.parse(await readFile(exportSpec, "utf8")), schema: "usl-git-state-capture/v1", requestId: "installed:capture" }))
    const captured = JSON.parse((await stateCli(["capture", "--spec", captureSpec, "--destination-parent", backup])).stdout)
    assert.equal(captured.status, "COMPLETE"); assert.equal(captured.attempts, 1)
  }
  const workspaceSpec = join(elsewhere, "workspace.json")
  await writeFile(workspaceSpec, JSON.stringify({ schema: "usl-git-workspace-export/v1", ownerNamespace: "urn:installed:owner", rootRepositoryId: "repo",
    repositories: [{ repositoryId: "repo", expectedHead: head, expectedRefs: { "refs/heads/main": head }, objectFormat: "sha1", objectStores: [join(gitSource, ".git/objects")] }],
    worktrees: [{ worktreeId: "main", repositoryId: "repo", sourceRoot: gitSource, path: "main", expectedHead: head, expectedBranch: "refs/heads/main", selectedUntracked: [] }],
    historicalLinks: [], mounts: [], lfsSources: [] }))
  const workspace = JSON.parse((await stateCli(["export", "--spec", workspaceSpec, "--destination-parent", backup])).stdout)
  await rm(gitSource, { recursive: true })
  if (process.platform === "linux") {
    const inspected = JSON.parse((await stateCli(["inspect", "--spec", captureSpec, "--destination-parent", backup])).stdout)
    const reused = JSON.parse((await stateCli(["capture", "--spec", captureSpec, "--destination-parent", backup])).stdout)
    assert.equal(inspected.status, "COMPLETE"); assert.equal(reused.packageDigest, inspected.packageDigest); assert.equal(reused.attempts, 1)
    await assert.rejects(stateCli(["discard", "--spec", captureSpec, "--destination-parent", backup]))
  }
  const pins = { artifactPath: exported.artifactPath, expectedPackageDigest: exported.packageDigest,
    allowedOwnerNamespace: "urn:installed:owner", expectedRepositoryId: "repo", expectedWorktreeId: "main" }
  await writeFile(verifySpec, JSON.stringify({ schema: "usl-git-state-package-verify/v1", ...pins }))
  assert.equal(JSON.parse((await stateCli(["verify", "--spec", verifySpec])).stdout).verification, "BYTES_AND_IDENTITY_ONLY")
  await writeFile(importSpec, JSON.stringify({ schema: "usl-git-state-package-import/v1", ...pins, worktreePath: "main",
    files: [{ nativeId: "note", representationId: "note-restored", path: "note.txt", expectedByteLength: 8,
      expectedByteDigest: "sha256:" + createHash("sha256").update("working\n").digest("hex") }] }))
  const restored = JSON.parse((await stateCli(["import", "--spec", importSpec, "--destination-parent", output, "--destination-name", "restored"])).stdout)
  assert.equal(await readFile(join(restored.destinationPath, "worktrees/main/note.txt"), "utf8"), "working\n")
  assert.equal((await git(join(restored.destinationPath, "worktrees/main"), ["show", ":note.txt"])).stdout, "staged\n")
  await assert.rejects(stateCli(["import", "--spec", importSpec, "--destination-parent", output, "--destination-name", "restored"]))
  const workspacePins = { artifactPath: workspace.artifactPath, expectedPackageDigest: workspace.packageDigest, allowedOwnerNamespace: "urn:installed:owner", expectedRootRepositoryId: "repo" }
  await writeFile(workspaceSpec, JSON.stringify({ schema: "usl-git-workspace-verify/v1", ...workspacePins }))
  assert.equal(JSON.parse((await stateCli(["verify", "--spec", workspaceSpec])).stdout).verification, "BYTES_IDENTITY_AND_DEPENDENCIES_ONLY")
  await writeFile(workspaceSpec, JSON.stringify({ schema: "usl-git-workspace-import/v1", ...workspacePins }))
  const restoredWorkspace = JSON.parse((await stateCli(["import", "--spec", workspaceSpec, "--destination-parent", output, "--destination-name", "workspace"])).stdout)
  assert.equal(await readFile(join(restoredWorkspace.destinationPath, "worktrees/main/note.txt"), "utf8"), "working\n")
  assert.equal((await git(join(restoredWorkspace.destinationPath, "worktrees/main"), ["show", ":note.txt"])).stdout, "staged\n")
  await assert.rejects(stateCli(["import", "--spec", workspaceSpec, "--destination-parent", output, "--destination-name", "workspace"]))
  const config = join(elsewhere, "mcp.json")
  await writeFile(config, JSON.stringify({ programs: {}, allowedLocators: [], maxResources: 64, maxInputBytes: 1048576, maxOutputBytes: 1048576 }))
  const client = new Client({ name: "installed-package-gate", version: "1" })
  try {
    await client.connect(new StdioClientTransport({ command: mcpBin, args: ["--config", config], cwd: elsewhere, env, stderr: "pipe" }))
    assert.equal((await client.listTools()).tools.length, 9)
    const result = await client.callTool({ name: "check", arguments: { source } })
    assert.notEqual(result.isError, true)
  } finally { await client.close() }
})
