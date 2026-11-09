import { readFile, access } from "node:fs/promises"
import { watch } from "node:fs"
import { join } from "node:path"
import { captureGitStatePackage } from "../../src/addons/portable-transfer-git-recovery.js"
import { openCooperativeSnapshotOwner } from "../../src/addons/portable-snapshot-owner.js"
import { runCliProcess } from "../../src/cli-process.js"

const input = JSON.parse(await readFile(process.argv[2]!, "utf8"))
const owner = input.ownerOptions ? await openCooperativeSnapshotOwner(input.ownerOptions) : undefined
const wait = () => new Promise<void>(() => { setInterval(() => {}, 1000) })
await captureGitStatePackage(input.request, { ...(owner ? { owner } : {}), checkpoint: async event => {
  if (input.phase === "COPY_IO" && event.phase === "STAGING") {
    let sent = false
    watch(join(event.operationDirectory, "work"), { recursive: true }, (_event, path) => {
      if (!sent && String(path).endsWith("capture.bundle")) { sent = true; process.send?.(event) }
    })
    return
  }
  if (event.phase !== input.phase) return
  if (input.descendant) {
    const { ready, done } = input.descendant
    const pending = runCliProcess({ executable: process.execPath, args: ["-e",
      `const fs=require('node:fs');fs.writeFileSync(${JSON.stringify(ready)},String(process.pid));setTimeout(()=>fs.writeFileSync(${JSON.stringify(done)},'done'),1500)`],
      cwd: process.cwd(), env: {}, input: "", timeoutMs: 4000, maxOutputBytes: 128 })
    for (let n = 0; n < 200; n++) {
      if (await access(ready).then(() => true, () => false)) break
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    process.send?.(event); await pending
  } else { process.send?.(event); await wait() }
} })
