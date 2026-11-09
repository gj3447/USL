import { readFile } from "node:fs/promises"
import { openCooperativeSnapshotOwner } from "../../src/addons/portable-snapshot-owner.js"

const options: unknown = JSON.parse(await readFile(process.argv[2]!, "utf8"))
const owner = await openCooperativeSnapshotOwner(options), pin = (await owner.inspect()).pin
const wait = () => new Promise<void>(() => { setInterval(() => {}, 1000) })
if (process.argv[3] === "write") await owner.mutate(pin, "next", async () => { process.send?.("ready"); await wait() })
else { await owner.acquire(pin, 60_000); process.send?.("ready"); await wait() }
