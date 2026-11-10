import { copyFile, mkdir } from "node:fs/promises"
const target = new URL("../dist/src/addons/", import.meta.url)
await mkdir(target, { recursive: true })
await copyFile(new URL("../src/addons/graph-engine-rdflib.py", import.meta.url), new URL("graph-engine-rdflib.py", target))
