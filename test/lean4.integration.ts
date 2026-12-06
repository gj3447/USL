import { test } from "node:test"
import assert from "node:assert/strict"
import { createHash } from "node:crypto"
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { Effect, Either } from "effect"
import { leanDeclarationId, readLean4Export, lean4ExportSchema } from "../src/integrations/lean4.js"
import { dashGroundingGraph, readDashSources } from "../examples/lean4-workflow.js"
import { canDash } from "../examples/fixtures/game-workflow/dash-controller.js"
import { canDash as airDash } from "../examples/fixtures/game-workflow/dash-controller-reversed.js"
import { runCliProcess } from "../src/cli-process.js"
import { adaptResourceGraph, type ResourceGraph } from "../src/integrations/resource-graph.js"
import { agentContext } from "../src/language/navigation.js"
import { observeProgram } from "../src/language/runtime.js"
import { Resolvers } from "../src/resolve.js"
import { formatLocator } from "../src/locator.js"
import { initialAttemptState, transitionAttempt, type AttemptEvent } from "../src/attempt-state.js"
import { parseResourceBindings, resolveResourceRepresentation, selectResourceRepresentation } from "../src/resource-bindings.js"

const cwd = fileURLToPath(new URL("../lean/", import.meta.url))

async function readModelOutput(example: "Conformance" | "ModelTheorems") {
  const result = await runCliProcess({ executable: "lake", args: ["env", "lean", "--threads=1", `Examples/${example}.lean`],
    cwd, env: Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined)),
    input: "", timeoutMs: 30000, maxOutputBytes: 1024 * 1024 })
  assert.equal(result.reason, null, result.stderr)
  return JSON.parse(result.stdout)
}

// Compare the case inputs independently of their outcomes. A repeated passing row
// must not stand in for a different hop, role policy, budget or state transition.
function assertCaseInputs(label: string, observed: readonly unknown[], required: readonly unknown[]) {
  const keys = (inputs: readonly unknown[]) => inputs.map(value => JSON.stringify(value)).sort()
  assert.deepEqual(keys(observed), keys(required), label)
}

test("real Lean exports the dash theorem and binds the grounded clause to its source and example KG concept", async () => {
  const raw = await Effect.runPromise(readLean4Export({ cwd, file: "Examples/Dash.lean" }))
  const snapshot = lean4ExportSchema.parse(JSON.parse(raw))
  assert.equal(snapshot.check?.status, "PROCESS_EXIT_ZERO")
  assert.equal(`leanprover/lean4:v${snapshot.leanVersion}`, (await readFile(join(cwd, "lean-toolchain"), "utf8")).trim())
  const bytes = await readFile(join(cwd, "Examples/Dash.lean"))
  assert.equal(snapshot.check!.sourceDigest, `sha256:${createHash("sha256").update(bytes).digest("hex")}`)
  assert.deepEqual(snapshot.declarations.map(d => d.name), ["Demo.canDash", "Demo.dash_requires_ground"])
  assert.ok(snapshot.declarations.every(declaration => !declaration.axioms.includes("sorryAx")))
  const declaration = "Demo.dash_requires_ground"
  assert.match(snapshot.declarations.find(d => d.name === declaration)!.type, /grounded/)
  const sources = await readDashSources()
  const graph = dashGroundingGraph(raw, sources)
  for (const [id, original] of [["fixture:dash-spec", sources.specification], ["fixture:kg-projection", sources.projection]] as const) {
    assert.equal(graph.resources.find(node => node.id === id)?.metadata?.sourceDigest,
      `sha256:${createHash("sha256").update(original).digest("hex")}`)
  }
  assert.equal(graph.resources.find(node => node.id === "game:dash")?.locator, "kg://example/game:dash")
  const adapted = Either.getOrThrow(adaptResourceGraph(JSON.stringify(graph), { namespace: "lean.integration" }))
  const context = Either.getOrThrow(agentContext(adapted.plan, {
    focus: adapted.identities.resources[leanDeclarationId("lean:usl-example", declaration)]!, target: adapted.identities.resources["game:dash"]!,
  }))
  assert.equal(context.target?.status, "FOUND")
  const steps = context.target!.path!.steps
  assert.deepEqual(steps.map(step => [step.enteredRole, step.exitedRole]), [["formalization", "subject"], ["clause", "concept"]])
  assert.equal(context.interpretation.semanticTruth, "NOT_EVALUATED")
  assert.throws(() => dashGroundingGraph(raw, { ...sources, specification: Buffer.from("# Dash ability\n\nThe player may dash in the air.") }),
    /requirement text changed/)
  const reversed = JSON.parse(sources.projection.toString("utf8"))
  const relation = reversed.relations.find((r: { uid: string }) => r.uid === "game:dash-implementation")
  Object.assign(relation, { from_uid: relation.to_uid, to_uid: relation.from_uid })
  assert.throws(() => dashGroundingGraph(raw, { ...sources, projection: Buffer.from(JSON.stringify(reversed)) }),
    /fixture mismatch/)
  const respectsGround = (candidate: typeof canDash) => [false, true].every(grounded =>
    [-1, 0, 0.35].every(cooldown => !candidate(grounded, cooldown) || grounded))
  assert.equal(respectsGround(canDash), true)
  assert.equal(respectsGround(airDash), false)
  assert.equal(canDash(true, 0), true)
  assert.equal(canDash(true, 0.35), false)
})

test("the mixed Connections example still exports the two dash declarations and ten core theorems", async () => {
  const raw = await Effect.runPromise(readLean4Export({ cwd, file: "Examples/Connections.lean" }))
  const { declarations } = lean4ExportSchema.parse(JSON.parse(raw))
  assert.deepEqual(declarations.filter(d => d.name.startsWith("Demo.")).map(d => d.name), ["Demo.canDash", "Demo.dash_requires_ground"])
  assert.equal(declarations.filter(d => d.name.startsWith("Usl.") && d.kind === "theorem").length, 10)
  assert.equal(declarations.length, 12)
  assert.ok(declarations.every(d => !d.axioms.includes("sorryAx")))
})

test("all 54 public model theorems pass Lean with only the allowed foundational axioms", async () => {
  const raw = await Effect.runPromise(readLean4Export({ cwd, file: "Examples/ProofAudit.lean" }))
  const snapshot = lean4ExportSchema.parse(JSON.parse(raw))
  assert.equal(snapshot.declarations.length, 54)
  const modelNames: string[] = await readModelOutput("ModelTheorems")
  assert.deepEqual(snapshot.declarations.map(declaration => declaration.name).sort(), modelNames.sort())
  const allowedAxioms = new Set(["propext", "Classical.choice", "Quot.sound"])
  for (const declaration of snapshot.declarations) {
    assert.equal(declaration.kind, "theorem", declaration.name)
    assert.equal(declaration.unsafe, false, declaration.name)
    assert.equal(declaration.partial, false, declaration.name)
    for (const axiom of declaration.axioms) assert.ok(allowedAxioms.has(axiom), `${declaration.name} depends on ${axiom}`)
  }
})

test("transitive sorry is retained; failed compilation and duplicate exports never yield a successful report", async t => {
  const dir = await mkdtemp(join(cwd, ".lake", "usl-test-"))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, "Proofs.lean")
  await writeFile(file, [
    "import Usl.Export", "theorem unfinished : True := by sorry", "theorem indirect : True := unfinished",
    "axiom fixtureAssumption : True", "theorem dependsOnFixture : True := fixtureAssumption",
    "#usl_export [indirect, dependsOnFixture]", "",
  ].join("\n"))
  const snapshot = lean4ExportSchema.parse(JSON.parse(await Effect.runPromise(readLean4Export({ cwd, file }))))
  assert.ok(snapshot.declarations.find(d => d.name === "indirect")!.axioms.includes("sorryAx"))
  assert.deepEqual(snapshot.declarations.find(d => d.name === "dependsOnFixture")!.axioms, ["fixtureAssumption"])
  assert.ok(snapshot.check!.warnings.length > 0)
  await writeFile(file, "import Usl.Export\n#usl_export [True.intro]\nexample : False := by exact True.intro\n")
  await assert.rejects(Effect.runPromise(readLean4Export({ cwd, file })))
  await writeFile(file, "import Usl.Export\n#usl_export [True.intro]\n#usl_export [True.intro]\n")
  await assert.rejects(Effect.runPromise(readLean4Export({ cwd, file })), /exactly one/)
  await assert.rejects(Effect.runPromise(readLean4Export({ cwd, file, maxSourceBytes: 1 })), /maxInputBytes/)
  await assert.rejects(Effect.runPromise(readLean4Export({ cwd, file, timeoutMs: 0 })), /execution limit/)
})

test("100 paths, 80 role routes, 192 read budgets, 11 graph cases, attempt and binding cases agree with TypeScript", async t => {
  const expected = await readModelOutput("Conformance")
  const input: ResourceGraph = {
    schema: "usl-resource-graph/v1",
    resources: ["a", "b", "c", "d", "isolated"].map(id => ({ id, types: ["urn:test:Resource"], locator: `file://fixture/${id}` })),
    meanings: ["implements", "supports", "references"].map(id => ({ id, description: id })),
    links: [
      { id: "ab", meaning: "implements", participants: [{ role: "implementation", resource: "a" }, { role: "specification", resource: "b" }] },
      { id: "bcd", meaning: "supports", participants: [{ role: "subject", resource: "b" }, { role: "proof", resource: "c" }, { role: "evidence", resource: "d" }] },
      { id: "ca", meaning: "references", participants: [{ role: "source", resource: "c" }, { role: "target", resource: "a" }] },
    ],
  }
  const graph = Either.getOrThrow(adaptResourceGraph(JSON.stringify(input), { namespace: "conformance" }))
  const nodes = input.resources.map(resource => resource.id)
  const pairs = nodes.flatMap(start => nodes.map(target => [start, target] as const))
  assertCaseInputs("paths", expected.paths.map((p: { start: string; target: string; hops: number }) => [p.start, p.target, p.hops]),
    pairs.flatMap(pair => [0, 1, 2, 3].map(hops => [...pair, hops])))
  type Route = { meaning: string; enter: string; exit: string }
  const forward = ["implements", "implementation", "specification"], backward = ["implements", "specification", "implementation"]
  const policies = [[], [forward], [backward], [forward, backward]]
  assertCaseInputs("role routes", expected.routes.map((r: { start: string; target: string; policy: Route[] }) =>
    [r.start, r.target, r.policy.map(p => [p.meaning, p.enter, p.exit])]),
    pairs.filter(([start, target]) => start !== target).flatMap(pair => policies.map(policy => [...pair, policy])))
  const subsets = nodes.reduce<string[][]>((sets, id) => [...sets, ...sets.map(set => [...set, id])], [[]])
  assertCaseInputs("read budgets", expected.budgets.map((b: { allowed: string[]; budget: number }) => [[...b.allowed].sort(), b.budget]),
    subsets.flatMap(set => [0, 1, 2, 3, 4, 5].map(budget => [[...set].sort(), budget])))
  const phases = ["PLANNED", "INTENT_DURABLE", "AUTHORIZED", "SUCCEEDED", "INDETERMINATE", "REJECTED"]
  const events = ["INTENT_SAVED", "AUTHORIZE_START:false", "AUTHORIZE_START:true", "REJECT_BEFORE_START",
    "FINISH:false:false", "FINISH:false:true", "FINISH:true:false", "FINISH:true:true"]
  assertCaseInputs("attempt transitions", expected.attemptMatrix.map((a: { phase: string; event: string }) => [a.phase, a.event]),
    phases.flatMap(phase => events.map(event => [phase, event])))
  const intent = ["INTENT_SAVED"], authorized = [...intent, "AUTHORIZE_START:true"]
  assertCaseInputs("attempt traces", expected.attempts.map((a: { trace: string[] }) => a.trace),
    [[], intent, authorized, [...intent, "REJECT_BEFORE_START"],
      ...["FINISH:false:true", "FINISH:true:true", "FINISH:true:false"].map(event => [...authorized, event])])
  assertCaseInputs("graph cases", expected.validation.map((v: { name: string; valid: boolean }) => [v.name, v.valid]),
    [...["valid", "selected", "unary", "same_resource_distinct_roles", "no_links"].map(name => [name, true]),
      ...["empty_resources", "duplicate_resource", "duplicate_link", "empty_participants", "duplicate_role", "dangling_resource"].map(name => [name, false])])
  assertCaseInputs("binding selection", expected.bindings.map((b: { name: string; representations: string[]; selected: string | null }) =>
    [b.name, b.representations, b.selected]), [
    ["explicit-local", ["local", "github"], "local"], ["explicit-snapshot", ["local", "github"], "github"],
    ["explicit-missing", ["local", "github"], "archive"], ["omitted-ambiguous", ["local", "github"], null], ["omitted-single", ["only"], null],
  ])
  for (const path of expected.paths) {
    const context = Either.getOrThrow(agentContext(graph.plan, {
      focus: graph.identities.resources[path.start]!, target: graph.identities.resources[path.target]!, maxHops: path.hops,
    }))
    assert.equal(context.target?.status === "FOUND", path.found, JSON.stringify(path))
  }
  const calls: string[] = []
  await Effect.runPromise(observeProgram(graph.plan, { allowedLocators: ["file://fixture/a", "file://fixture/c"] })
    .pipe(Effect.provideService(Resolvers, { resolve: locator => Effect.sync(() => {
      calls.push(formatLocator(locator))
      return { locator, resolvedLocator: formatLocator(locator), contentHash: "a".repeat(64),
        resolvedAt: "2026-09-14T00:00:00.000Z", guaranteeLevel: "pure" as const, matchCount: 1 }
    }) })))
  assert.deepEqual(calls.sort(), expected.reads.map((id: string) => `file://fixture/${id}`).sort())
  for (const route of expected.routes) {
    const routes = route.policy.map((policy: { meaning: string; enter: string; exit: string }) => {
      const original = input.links.find(link => link.meaning === policy.meaning)!
      const meaning = graph.plan.links.find(link => link.name === graph.identities.links[original.id])!.meaning
      return { ...policy, meaning }
    })
    const context = Either.getOrThrow(agentContext(graph.plan, {
      focus: graph.identities.resources[route.start]!, target: graph.identities.resources[route.target]!, maxHops: 1, routes,
    }))
    assert.equal(context.target?.status === "FOUND", route.found, JSON.stringify(route))
    if (route.found) {
      const step = context.target!.path!.steps[0]!
      assert.ok(routes.some((policy: { meaning: string; enter: string; exit: string }) =>
        policy.meaning === step.meaning && policy.enter === step.enteredRole && policy.exit === step.exitedRole))
    }
  }
  for (const fixture of expected.validation) {
    assert.equal(Either.isRight(adaptResourceGraph(JSON.stringify(fixture.graph), { namespace: "validation" })), fixture.valid, fixture.name)
  }
  for (const fixture of expected.budgets) {
    const reads: string[] = []
    const result = await Effect.runPromise(observeProgram(graph.plan, {
      maxResources: fixture.budget,
      allowedLocators: fixture.allowed.map((id: string) => `file://fixture/${id}`),
    }).pipe(Effect.provideService(Resolvers, { resolve: locator => Effect.sync(() => {
      reads.push(formatLocator(locator))
      return { locator, resolvedLocator: formatLocator(locator), contentHash: "a".repeat(64),
        resolvedAt: "2026-09-14T00:00:00.000Z", guaranteeLevel: "pure" as const, matchCount: 1 }
    }) }), Effect.either))
    if (fixture.output === null) {
      assert.ok(Either.isLeft(result), JSON.stringify(fixture))
      assert.match(result.left.detail, /exceeding maxResources/)
      assert.deepEqual(reads, [], "an excessive request must fail before resolver IO")
    } else {
      assert.ok(Either.isRight(result), JSON.stringify(fixture))
      assert.deepEqual(reads.sort(), fixture.output.map((id: string) => `file://fixture/${id}`).sort())
      assert.ok(reads.length <= fixture.budget)
    }
  }
  const event = (text: string): AttemptEvent => {
    if (text === "INTENT_SAVED") return { type: text }
    if (text === "REJECT_BEFORE_START") return { type: text }
    const [type, first, second] = text.split(":")
    if (type === "AUTHORIZE_START") return { type, pinsMatch: first === "true" }
    if (type === "FINISH") return { type, started: first === "true", succeeded: second === "true" }
    throw new Error(`unknown Lean attempt event: ${text}`)
  }
  for (const fixture of expected.attempts) {
    const state = fixture.trace.reduce((current: ReturnType<typeof initialAttemptState>, encoded: string) => transitionAttempt(current, event(encoded)), initialAttemptState())
    assert.equal(state.phase, fixture.phase, JSON.stringify(fixture))
  }
  for (const fixture of expected.attemptMatrix) {
    const transition = () => transitionAttempt({ phase: fixture.phase }, event(fixture.event))
    if (fixture.result === "INVALID") assert.throws(transition, /invalid attempt transition:/, JSON.stringify(fixture))
    else assert.equal(transition().phase, fixture.result, JSON.stringify(fixture))
  }
  for (const fixture of expected.bindings) {
    const document = parseResourceBindings({ schema: "usl-resource-bindings/v1", resources: [{ id: "node:portable", representations: fixture.representations.map((id: string) =>
      ({ id, relation: "working-copy", kind: "workspace", workspace: "portable", path: `representations/${id}` })) }] })
    if (fixture.found) {
      const selected = selectResourceRepresentation(document, { resource: "node:portable", ...(fixture.selected === null ? {} : { representation: fixture.selected }) })
      assert.equal(selected.resource.id, "node:portable", fixture.name)
      assert.equal(selected.representation.id, fixture.selected ?? fixture.representations[0], fixture.name)
    } else {
      assert.throws(() => selectResourceRepresentation(document, { resource: "node:portable", ...(fixture.selected === null ? {} : { representation: fixture.selected }) }), /ambiguous|unknown representation/, fixture.name)
    }
    assert.equal(document.resources[0]!.id, fixture.resource, fixture.name)
    assert.deepEqual(document.resources[0]!.representations.map(representation => representation.id), fixture.representationIds, fixture.name)
  }
  const relocation = expected.relocation as { before: { resource: string; representationIds: string[]; addresses: string[] }; after: { resource: string; representationIds: string[]; addresses: string[] } }
  assert.equal(relocation.before.representationIds.length, 1); assert.equal(relocation.after.representationIds.length, 1)
  assert.equal(relocation.before.addresses.length, 1); assert.equal(relocation.after.addresses.length, 1)
  const root = await mkdtemp(join(cwd, ".lake", "usl-binding-relocation-")); t.after(() => rm(root, { recursive: true, force: true }))
  const beforePath = relocation.before.addresses[0]!, afterPath = relocation.after.addresses[0]!
  await mkdir(join(root, "before")); await mkdir(join(root, "after")); await writeFile(join(root, beforePath), "same-content")
  const binding = (state: typeof relocation.before) => parseResourceBindings({ schema: "usl-resource-bindings/v1", resources: [{ id: state.resource, representations: [{ id: state.representationIds[0]!, relation: "working-copy", kind: "workspace", workspace: "portable", path: state.addresses[0]! }] }] })
  const before = binding(relocation.before), after = binding(relocation.after)
  const beforeResolved = await resolveResourceRepresentation(before, { resource: relocation.before.resource, representation: relocation.before.representationIds[0]! }, { workspaces: { portable: root } })
  await rename(join(root, beforePath), join(root, afterPath))
  const afterResolved = await resolveResourceRepresentation(after, { resource: relocation.after.resource, representation: relocation.after.representationIds[0]! }, { workspaces: { portable: root } })
  assert.equal(beforeResolved.resource, relocation.before.resource)
  assert.equal(afterResolved.resource, relocation.after.resource)
  assert.equal(beforeResolved.representation, relocation.before.representationIds[0]!)
  assert.equal(afterResolved.representation, relocation.after.representationIds[0]!)
  assert.equal(afterResolved.resource, beforeResolved.resource)
  assert.equal(afterResolved.representation, beforeResolved.representation)
  assert.equal(beforeResolved.relativePath, relocation.before.addresses[0]!)
  assert.equal(afterResolved.relativePath, relocation.after.addresses[0]!)
  assert.notEqual(beforeResolved.locator, afterResolved.locator)
})
