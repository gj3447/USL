const { execFileSync } = require("node:child_process")
const { resolve } = require("node:path")

module.exports = class SkosProfileProvider {
  id() { return "usl-skos-tagged-labels" }
  async callApi(prompt) {
    const root = resolve(__dirname, "../../..")
    const output = execFileSync(process.execPath, ["--max-old-space-size=256", "--import", "tsx", "scripts/evaluate-standard-profile-adapters.ts", prompt], {
      cwd: root, encoding: "utf8", timeout: 10000, maxBuffer: 128 * 1024,
      env: { PATH: process.env.PATH, TSX_DISABLE_CACHE: "1", NODE_DISABLE_COMPILE_CACHE: "1" },
    }).trim()
    return { output, cost: 0 }
  }
}
