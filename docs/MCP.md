# MCP server

선택적 `capabilityCatalogs` 또는 host `policy.getCapabilityCatalog`를 설정하면 `capability_discover`와 `capability_preflight` 두 읽기 전용 tool을 추가한다. 설정 없는 기본 서버는 기존 9개 tool을 유지한다. [카탈로그 설정과 요청 예제](CAPABILITY_CATALOG.md)를 참고한다. `examples/usl.config.json`에는 로컬 demo 카탈로그가 등록돼 있다.

2026-09-22: `resource-graph` 연결은 선택적 `"profile": "profile.json"` 경로를 받는다. 관리자 설정이 선택한 역할 타입·필수 metadata 계약을 매 요청에 적용한다. 클라이언트는 이 제약을 교체할 수 없다. `engineering-review` 예제와 [공학 계약 안내](ENGINEERING_CONTRACTS.md)를 참고한다.

2026-09-14: 고정 연결 설정에 `"format": "resource-graph"`를 지정하면 열린 도메인 타입과 역할을 가진 자원 응답을 읽는다. `examples/usl.config.json`의 `resources` 연결을 참고한다. 이 형식에는 `kgSource`를 쓰지 않는다. [범용 연결](RESOURCE_GRAPH.md), [Lean 호스트 연결](LEAN4_INTEGRATION.md).

For an existing native graph file, configure a fixed connection ID at server
startup. The server reads and adapts that file afresh for each request, without
a USL source file or registry entry. The included
[usl.config.json](../examples/usl.config.json) registers `game`; call `context`
with `{ "connection": "game", "query": { "focus": "game:dash", "target":
"checkout:game" }, "compact": true }`. `source`, `program`, and `connection`
are alternative inputs, so supply exactly one. Each native result envelope
contains `source`, `identities`, `result`, and a receipt binding their digests.
For a dynamic owner API rather than a fixed graph file, a host can still supply
`policy.getConnection`; [adapter-mcp.ts](../examples/adapter-mcp.ts) shows that
SDK integration. See [ADAPTER_INTEGRATION.md](ADAPTER_INTEGRATION.md).

USL provides a local stdio MCP server through `src/mcp.ts`. It uses the
official TypeScript MCP SDK v2 `McpServer` and `serveStdio` API. Start it with:

```sh
npx tsx src/mcp.ts
```

Start with a config file:

```sh
npx tsx src/mcp.ts --config examples/usl.config.json
# equivalently after building: usl-mcp --config examples/usl.config.json
```

Its top-level JSON object has these required fields and optional `connections`;
unknown fields are rejected:

```json
{
  "allowedLocators": ["file://host/approved/source.usl"],
  "maxResources": 16,
  "maxInputBytes": 1048576,
  "maxOutputBytes": 1048576,
  "programs": { "game": "game.usl" },
  "connections": {
    "game-graph": {
      "graph": "native-graph.json",
      "namespace": "game.graph",
      "kgSource": "game-kg"
    }
  }
}
```

`allowedLocators` is an array of valid locator strings. `maxResources`,
`maxInputBytes`, and `maxOutputBytes` are nonnegative safe integers.
`programs` maps IDs to `.usl` files; `connections` maps IDs to a
property-graph JSON file, namespace, and optional KG source. Every path is
relative to the config file's directory. This makes the example portable as a
directory: move it with its fixture files, or update the relative paths.

`expectedSourceDigest` is optional for a registered file connection. When set,
it must be `sha256:` followed by 64 lowercase hexadecimal characters and pins
the exact raw bytes of that connection's `graph` file. USL performs its normal
bounded read, hashes that same byte buffer before decoding or adapting it, and
rejects any difference, including a parseable whitespace or newline edit. It
does not pin a profile file. The pin is fixed in the startup registration: a
client or later mutation of the configuration object cannot repin a resolver,
and USL never updates it automatically.

Add this field only with the actual digest obtained from the reviewed source;
the example above intentionally retains the unpinned refresh behavior.

This is an integrity comparison only. A matching byte pin does not grant
authority, prove that the graph owner is authorized, or establish freshness of
the represented external resource. Leave it absent when the registered owner
intentionally wants the existing per-request dynamic graph refresh behavior;
the normal byte bound still applies and an invalid newest graph is returned as
an error without falling back to an older graph.

`USL_MCP_POLICY` supports the same shape for environments that cannot use a
file; its relative paths use the startup working directory. The config is read
once at startup. Do not set a nonempty `USL_MCP_POLICY` together with
`--config`; the server rejects that ambiguous launch. Without either, it uses
`DEFAULT_USL_POLICY`, no programs, and no connections.

`stdout` is the MCP JSON-RPC channel. Diagnostics are written only to `stderr`.
The server exposes `check`, `compile`, `context`, `observe`, `compare`,
`validate_observation`, `graph_import`, `hswm_prepare`, and `project`. Every
tool delegates to `executeUslOperation`, also used by the new offline CLI
commands. Existing CLI source commands use the same underlying language API.

The startup configuration fixes `allowedLocators`, `maxResources`,
`maxInputBytes`, and `maxOutputBytes`. A tool argument can request fewer
resources or bytes, but cannot expand an allowlist or a limit. The default
policy has an empty allowlist, so `observe` reads nothing until the launching
application supplies a concrete policy. Program IDs are resolved only by an
administrator-supplied registry callback; they are never interpreted as file
paths. The server has no tool for arbitrary filesystem paths, shell execution,
or KG writes.

`startUslMcpServer({ programs: { game: "/approved/game.usl" } })` opens an
administrator-owned ID-to-file registry once at startup. A client uses
`{ "program": "game" }`, never a path. The registry recompiles a changed file
before each use and atomically installs only a valid result. An invalid newest
edit is returned as an error and cannot be silently served as the prior
snapshot. Closing stdio or the returned server handle closes its file watchers.

`graph_import` accepts raw GraphSpec text and explicit USL bindings. It checks
document identity and produces declarations only; it does not execute graph
nodes. `hswm_prepare` prepares an argument bundle and does not contact HSWM.
`project` produces a projection only and does not write a KG.

The implementation follows the official [MCP TypeScript SDK v2 server guide](https://ts.sdk.modelcontextprotocol.io/v2/get-started/first-server).

## Client launch configuration

The repository includes [mcp-client.json](../examples/mcp-client.json), a local
stdio launch example using this checkout's absolute paths, and
[mcp-adapter-client.json](../examples/mcp-adapter-client.json) for the same
server with the fixed native `game` connection. Adjust the three launcher paths
for a different checkout. Both start `src/mcp.ts` through Node and the installed
`tsx` runner, so no custom server TypeScript is required. Do not use ordinary
`npm run` as a client's stdio command: npm's banner shares stdout.
The `mcpServers` wrapper is a common client convention; use the equivalent
command/args/env fields required by your client.

The shared config registers `agent-navigation.usl` as `navigation`, a native
graph as `game`, and permits no endpoint reads. After connecting, send either:

```json
{
  "name": "context",
  "arguments": {
    "program": "navigation",
    "query": { "focus": "concept", "target": "checkout" },
    "compact": true
  }
}
```

```json
{
  "name": "context",
  "arguments": {
    "connection": "game",
    "query": { "focus": "game:dash", "target": "checkout:game" },
    "compact": true
  }
}
```

Only send `knownContextDigest` when the receiver still holds that exact context.
For real observation, the host must supply the concrete participant/grounding
locators it authorizes in `allowedLocators`, as well as resolver configuration.
Client tool arguments cannot grant those permissions. JSON inputs containing
inherited options or accessors are rejected by the shared API as well.

For an already-built installation, the package supplies `usl` and `usl-mcp`
executables (`node dist/src/cli.js` and `node dist/src/mcp.js`). Building the USL
TypeScript implementation is separate from updating a registered `.usl` file;
the latter refreshes automatically. This example does not modify any client's
global configuration.
