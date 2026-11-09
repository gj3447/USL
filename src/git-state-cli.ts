#!/usr/bin/env node
/** Explicit, bounded JSON requests for the optional Git state addon. */
import { parseArgs } from "node:util"
import { resolve } from "node:path"
import { exportGitStatePackage, importGitStatePackage, verifyGitStatePackage } from "./addons/portable-transfer-git-package.js"
import { exportGitWorkspacePackage, importGitWorkspacePackage, verifyGitWorkspacePackage } from "./addons/portable-transfer-git-workspace.js"
import { gitTransferInternals } from "./addons/portable-transfer-git.js"
import { captureGitStatePackage, confirmGitStateCapture, discardGitStateCapture, inspectGitStateCapture } from "./addons/portable-transfer-git-recovery.js"

const usage = `USL Git state addon
usage: usl-git-state export --spec FILE --destination-parent DIRECTORY
       usl-git-state verify --spec FILE
       usl-git-state import --spec FILE --destination-parent DIRECTORY --destination-name NAME
       usl-git-state capture|inspect|discard --spec FILE --destination-parent DIRECTORY
       usl-git-state confirm --spec FILE --destination-parent DIRECTORY --expected-package-digest SHA256
export/verify/import select the raw-state or recursive-workspace profile through the explicit spec schema.
Recovery commands apply to raw-state packages and require Linux and util-linux flock. Owner-backed captures use the host SDK.
The spec is bounded UTF-8 JSON with explicit owner and digest pins. No restored code is executed.`
class UsageError extends Error {}
const main = async () => {
  const [command, ...args] = process.argv.slice(2)
  if (command === "--help" || command === "-h" || (args.length === 1 && ["--help", "-h"].includes(args[0]!))) {
    console.log(usage); return
  }
  if (!["export", "verify", "import", "capture", "inspect", "discard", "confirm"].includes(command ?? "")) throw new UsageError(usage)
  let values: ReturnType<typeof parseArgs>['values']
  try { values = parseArgs({ args, allowPositionals: false, options: { spec: { type: "string" }, "destination-parent": { type: "string" }, "destination-name": { type: "string" }, "expected-package-digest": { type: "string" } } }).values }
  catch { throw new UsageError(usage) }
  const required = command === "verify" ? ["spec"] : command === "import" ? ["spec", "destination-parent", "destination-name"]
    : command === "confirm" ? ["spec", "destination-parent", "expected-package-digest"] : ["spec", "destination-parent"]
  if (Object.keys(values).length !== required.length || required.some(key => typeof values[key] !== "string" || !(values[key] as string).trim())) throw new UsageError(usage)
  if (command === "confirm" && !/^sha256:[a-f0-9]{64}$/u.test(values["expected-package-digest"] as string)) throw new UsageError("--expected-package-digest must be sha256:<64 lowercase hex characters>")
  const bytes = await gitTransferInternals.regularBytes(resolve(values.spec as string), 2 * 1024 * 1024, Date.now() + 30_000)
  const spec: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes))
  if (!spec || typeof spec !== "object" || Array.isArray(spec)) throw new Error("spec must be a JSON object")
  if ("destinationParent" in spec || "destinationName" in spec) throw new UsageError("destination must come from explicit caller flags")
  const destination = command === "verify" ? {} : { destinationParent: resolve(values["destination-parent"] as string),
    ...(command === "import" ? { destinationName: values["destination-name"] } : {}) }
  if (["capture", "inspect", "discard", "confirm"].includes(command!)) {
    const request = { ...spec, ...destination }
    const result = command === "capture" ? await captureGitStatePackage(request) : command === "inspect" ? await inspectGitStateCapture(request)
      : command === "discard" ? await discardGitStateCapture(request) : await confirmGitStateCapture(request, values["expected-package-digest"] as string)
    console.log(JSON.stringify(result))
    if (result.status !== "COMPLETE" && result.status !== "DISCARDED_PARTIAL") process.exitCode = 2
  }
  else if (command === "export") console.log(JSON.stringify(await ("schema" in spec && spec.schema === "usl-git-workspace-export/v1" ? exportGitWorkspacePackage : exportGitStatePackage)({ ...spec, ...destination })))
  else if (command === "import") console.log(JSON.stringify(await ("schema" in spec && spec.schema === "usl-git-workspace-import/v1" ? importGitWorkspacePackage : importGitStatePackage)({ ...spec, ...destination })))
  else if ("schema" in spec && spec.schema === "usl-git-workspace-verify/v1") console.log(JSON.stringify(await verifyGitWorkspacePackage(spec)))
  else {
    const { state, ...result } = await verifyGitStatePackage(spec)
    // Verification reports counts and pins, never dumps captured file contents.
    console.log(JSON.stringify({ ...result, stateSummary: { indexEntries: state.index.length, workingEntries: state.working.length,
      selectedUntracked: state.selectedUntracked, blobs: state.blobs.length }, execution: "NOT_REQUESTED", authority: "NOT_GRANTED" }))
  }
}
await main().catch(error => { console.error(error instanceof Error ? error.message : String(error)); process.exitCode = error instanceof UsageError ? 64 : 1 })
