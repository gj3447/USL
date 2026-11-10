/** Local loop-eval provider entry: fixed SDK call, no model or network. */
import { validateSkosTaggedLabels } from "../src/addons/standard-profile-adapters.js"
import { contractDigest } from "../src/contract-core.js"

const text = process.argv[2] ?? ""
if (Buffer.byteLength(text) > 64 * 1024) throw new Error("evaluation input limit")
const { dataset, options } = JSON.parse(text)
const before = contractDigest(dataset), result = validateSkosTaggedLabels(dataset, options)
if (contractDigest(dataset) !== before) throw new Error("validator mutated its input")
console.log(JSON.stringify(result.status === "CHECKED"
  ? { status: result.status, conforms: result.conforms, conditions: result.violations.map(v => v.condition), checkedLabels: result.checkedLabels, authority: result.authority }
  : { status: result.status, code: result.code }))
