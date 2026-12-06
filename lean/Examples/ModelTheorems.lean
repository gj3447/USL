import Usl

open Lean

-- Collect the public, source-declared theorems of the five model modules.
-- Lake's editor indexes identify authored declarations. Lean's environment
-- supplies their kinds, including for attributed and multiline declarations.
run_cmd do
  let modules := ["Usl.Core", "Usl.Verification", "Usl.Contracts", "Usl.Attempt", "Usl.Bindings"]
  let modelModules := modules.map String.toName
  let mut indexed : Std.HashSet String := {}
  for mod in modules do
    let path := ".lake/build/lib/lean/" ++ mod.replace "." "/" ++ ".ilean"
    let index ← IO.ofExcept <| Json.parse (← IO.FS.readFile path)
    let moduleName ← IO.ofExcept <| index.getObjValAs? String "module"
    unless moduleName == mod do throwError "unexpected compiled module at {path}"
    let declarations ← IO.ofExcept <| (← IO.ofExcept <| index.getObjVal? "decls").getObj?
    for (name, _) in declarations.toList do
      if !name.startsWith "_private." then indexed := indexed.insert name

  let env ← getEnv
  let mut matched := 0
  let mut theorems : Array String := #[]
  for (name, info) in env.constants.toList do
    if let some i := env.getModuleIdxFor? name then
      if modelModules.contains env.header.moduleNames[i.toNat]! && indexed.contains name.toString then
        matched := matched + 1
        if info matches .thmInfo _ then theorems := theorems.push name.toString
  unless matched == indexed.size do throwError "compiled declaration index disagrees with imported environment"
  IO.println (toJson (theorems.qsort (· < ·))).compress
