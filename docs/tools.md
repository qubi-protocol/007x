# Inspect a recovery journal

The CLI and the local MCP server replay the same simulated transfers as the browser. Both call the TypeScript SDK, which runs the Rust recovery engine in WebAssembly. They don't connect to a wallet, node or API.

## Run the CLI

Use Node.js 22 or newer from the repository root. Setup installs the locked dependencies and builds the two workspaces.

```sh
npm ci
npm run sdk
npm run tools
npm run --silent cli -- list
npm run --silent cli -- replay million
```

### Investigate an interruption

```sh
npm run --silent cli -- replay million --step 3
npm run --silent cli -- replay retry --step 7
npm run --silent cli -- replay refund --json
```

Steps count events from 1. At the third event in the million-dollar scenario the connection drops. The report shows a single submission, the next action is `reconnect`, and there is no receipt. At step 7 of `retry`, the destination retry is still pending. In the completed refund scenario, compare the original quote with the receipt. WETH was swapped before the bridge step, so the simulated refund is USDC on Base.

### Check exported evidence

The CLI and MCP replay reports include `diagnosis.evidenceStep`, the observation that explains the current incident, and `metrics` on the simulation clock. In the retry case, event 3 supports a connection loss. Evidence of a gas failure first appears at event 7.

Use `reportSha256` to compare the complete SDK incident report with `POST /v1/incidents` at the same step. The separate `sha256` field covers the journal alone. Both tools work offline and perform no key operations. See [the incident walkthrough](incidents.md) to run qubi locally.

```sh
npm run --silent cli -- replay refund --journal > journal.json
npm run --silent cli -- validate --json < journal.json
npm run --silent cli -- inspect --step 7 < journal.json
npm run --silent cli -- inspect < journal.json
```

Use `--silent` so npm keeps its banner out of JSON pipelines. `--journal` emits a replayable SDK journal. `--json` emits a report for another application. Both input commands read JSON on standard input. The shell opens the file. The CLI accepts no path argument.

Validation checks the complete journal against the simulation's event sequence and transfer identifiers, even when inspecting a prefix. A valid journal may describe a transfer still in progress. A successful command returns status 0. Rejected input returns status 1 and a diagnostic on standard error.

The SHA-256 digest covers the selected events and transfer metadata after SDK reconstruction and compact JSON serialization. Spacing and input key order do not affect it. Use it to compare two replays of the same version. A digest alone cannot authenticate a source or prove real settlement.

## Connect an MCP client

After building the workspaces, configure a local stdio server. Replace the path with the absolute path of your checkout. Running Node directly keeps stdout available for MCP.

```json
{
  "mcpServers": {
    "007x": {
      "command": "node",
      "args": ["/absolute/path/to/007x/packages/tools/dist/mcp.js"]
    }
  }
}
```

Try asking your client to replay `retry` at step 7, then at completion, and compare the evidence for delivery.

| Tool | Arguments | Result |
| --- | --- | --- |
| `list_scenarios` | None | Available simulations and routes |
| `replay_scenario` | `scenario`, optional `step` | Decision and evidence for `million`, `refund` or `retry` |
| `inspect_journal` | `journal`, optional `step` | Decision, timeline and any settlement receipt |
| `validate_journal` | `journal` | Validity, digest, submission count and decision |

Pass `journal` as an inline JSON string. Tools never resolve paths, fetch URLs or accept credentials. All four are read-only. Each successful result is returned as structured data and JSON text. A rejected tool call returns `isError` and a diagnostic. The journal input limit is 64 KiB for both interfaces. The stdio transport bounds its incoming buffer at 512 KiB to allow for JSON escaping.

## Test the tools

```sh
npm test -w @qubi-protocol/007x-tools
```

Tests run the compiled CLI and connect a real MCP client to a local stdio child process. They check agreement across interfaces, receipt timing, malformed input, unexpected arguments, oversized data and modified evidence.
