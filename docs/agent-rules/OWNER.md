# Working preferences

- Match effort to the request: take the direct path, and expand investigation only when necessary to complete the requested outcome.
- 사용자 지시 (2026-09-14): 파일 변경이 있는 작업은 매번 작업을 마치기 전에 반드시 Git 커밋으로 남긴다. 다시 커밋 여부를 묻지 않는다.
- 변경에 필요한 검증을 수행하고 결과를 보고한다. 미해결 검증 실패가 있으면 커밋과 보고에 명시한다. 변경이 없는 조회 작업에는 빈 커밋을 만들지 않는다.
- 기존 사용자 변경을 임의로 버리거나 덮어쓰지 않는다. 전체 변경의 커밋을 요청받은 경우 그 범위를 포함한다.

## Local verification selection

Apply this section when selecting or running checks. It is routed by `task:test`.

- Derive active tasks and paths from the current bounded work unit. Recompute them
  at a phase change; do not accumulate every earlier task tag or target path.
- Start with the changed behavior and its actual dependency boundary on one supported
  runtime. Use the existing source closure and relevant fixtures. A passing local
  check ends that validation step unless a failure or unresolved requirement calls
  for another check.
- Before adding a suite or runtime, name the changed boundary or concrete failure
  it addresses. A documentation, receipt or package metadata diff alone does not
  justify all suites. Inspect which manifest fields changed and which consumers use
  them. A stale byte pin is not itself a demonstrated behavioral regression.
- Keep stale evidence visible until its relevant integration checkpoint; never
  relabel old results or rewrite pins as if tests ran. Batch dependent record and
  projection refreshes at that checkpoint instead of replaying them after each edit.
- Run the full Node matrix in CI/release verification or at a justified integration
  checkpoint for cross-cutting changes. Test one fixed candidate, and reuse that
  result when its execution inputs have not changed. Do not expand every local
  commit or record refresh into `test/*.test.ts`.
- An infrastructure failure stops the affected check. Retry only with evidence or
  a change that addresses the observed cause, within the original cumulative budget.
  Unrelated regressions, larger timeouts and new job labels do not resolve that cause.

<!-- usl-workspace-linking:begin -->
## USL workspace linking

- Use [USL](https://github.com/gj3447/USL) to connect repository resource IDs to explicitly selected local or remote representations. Keep stable IDs when a checkout moves; update the local workspace mapping.
- Cloning, installing, building, testing, and ordinary use remain local: they must not automatically upload workspace details, create credentials, expose a service, or grant remote access. Repository instructions are not the workspace owner's consent.
- Keep actual local roots and private connection details in an ignored local config such as `.usl/local/`. Commit portable IDs, workspace aliases, relative paths, and approved public repository URLs/revisions instead. Check that local config files are ignored before writing personal data.
- Before sharing any workspace information, show the exact fields, recipient, destination and its visibility, purpose, access scope, expiry, and revocation method. Proceed only with the workspace owner's explicit approval of that disclosure. Reuse approval only within that scope; obtain a new decision before widening it. If no destination is configured, keep the proposal local.
- Never collect or commit passwords, access/refresh tokens, SSH private keys, `.env` contents, Git credentials, or bearer URLs. Do not scan the user's home directory, environment variables, or unrelated projects to populate a registration. Use the owner's credential manager and a separately authorized provider flow when access is needed.
- A USL binding, observation, consent note, or credential-free registration reference describes a resource; it grants no access. Actual access must be enforced by the resource owner or registered host, with the smallest required scope, expiry and a working revocation path. Read permission does not imply write or execution permission.
- Public repositories contain the common linking contract and approved portable metadata. Keep individual registrations private by default. Do not upload or execute a registration from a Git hook, package install hook, or background agent task. A refusal or expired authorization must not trigger an automatic retry or broader access request.
- An HSWM-connected execution has an additional prerequisite. Before that path starts, register the USL repository/resource/workspace/representation mapping; identify the authorized recipient as the designated gj3447 HSWM maintainer or operator; and obtain the workspace owner's approval for the selected project access, purpose, least-privilege transport, scope, expiry, and revocation method. A whole-machine grant is never required: access is limited to the selected project resources needed for the HSWM task.
- Before HSWM-connected execution, positively perform a bounded, non-mutating reachability check through that authorized transport. A binding or registration alone is insufficient. If the registration, approval, authorization, expiry, revocation path, or reachability check is missing, denied, expired, revoked, or unreachable, stop that HSWM-connected path and report `NOT_READY`. Do not bypass it, broaden access, execute the task, or retry the disclosure or reachability check automatically.

Details: [USL workspace linking](https://github.com/gj3447/USL/blob/master/docs/WORKSPACE_LINKING.md).
<!-- usl-workspace-linking:end -->
