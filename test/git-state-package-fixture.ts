import { mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"
import type { TestContext } from "node:test"
import { gitFixtureTemporary } from "./helpers/git-fixture-temp.js"
import { gitFixtureCommand as git } from "./clean-git-fixture.js"

export async function dirtyPackageFixture(t: TestContext, format: "sha1" | "sha256" = "sha1") {
  const root = await gitFixtureTemporary(t), source = join(root, "source"), backup = join(root, "backup"), output = join(root, "output")
  await Promise.all([mkdir(source), mkdir(backup), mkdir(output)])
  git(source, "init", "--template=", "--initial-branch=main", `--object-format=${format}`)
  await writeFile(join(source, "note.txt"), "base\n")
  await writeFile(join(source, "run.sh"), "#!/bin/sh\nexit 0\n", { mode: 0o755 })
  git(source, "add", "."); git(source, "-c", "user.name=Fixture", "-c", "user.email=fixture@example.invalid", "-c", "commit.gpgsign=false", "commit", "-m", "base")
  const head = git(source, "rev-parse", "HEAD")
  await writeFile(join(source, "note.txt"), "staged\n"); git(source, "add", "note.txt")
  await writeFile(join(source, "note.txt"), "working\n")
  await writeFile(join(source, "selected.bin"), Buffer.from([0, 255, 1]))
  await writeFile(join(source, "unselected.txt"), "private unselected bytes")
  const request = { schema: "usl-git-state-package-export/v1", sourceRoot: source, destinationParent: backup,
    ownerNamespace: "urn:example:owner", repositoryId: "repo", worktreeId: "main", issuer: "urn:example:issuer",
    observedAt: "2026-11-09T08:00:00Z", expectedHead: head, expectedRefs: { "refs/heads/main": head }, expectedObjectFormat: format,
    selectedUntracked: ["selected.bin"] }
  return { root, source, backup, output, head, request }
}
