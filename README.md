# 007X · Recovery protocol and SDK

**What should a wallet show when a transfer goes quiet?** Replay the transfer with 007X. Cut the connection, resume tracking the original transaction and inspect the evidence for delivery or a refund.

[Live API](https://007x-backend.vercel.app/) · [Recovery incident walkthrough](https://github.com/qubi-protocol/007x-backend/blob/main/docs/incident.md) · [Protocol](docs/protocol.md) · [TypeScript SDK](docs/sdk.md) · [CLI and MCP](docs/tools.md) · [Architecture](docs/architecture.md) · [qubi](docs/qubi.md) · [Security](SECURITY.md)

This independent project models the [0x Cross-Chain API](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status). The three simulations use synthetic transactions, amounts and timing. Run them offline after setup, without a wallet, funds or API key.

## Replay a disconnect

Use Node.js 22 or newer. Node.js 26 enables the optional qubi experiment. The TypeScript packages include a compiled Rust engine, so you can try the CLI without installing Rust.

```sh
npm ci
npm run build
npm run --silent cli -- replay million --step 3
npm run --silent cli -- replay million
```

At event 3, the client is **disconnected** and the next action is **reconnect**. The full replay reports **delivered**. Compare the origin hash and submission count across both reports. The hash stays fixed and the count stays at one.

| Scenario | What to investigate |
| --- | --- |
| `million` · The Missing Million | A 1,000,000 USDC transfer from Base to Arbitrum loses contact. Which transaction should the client track? |
| `refund` · Wrong Currency? | The bridge expires after a WETH sale. Why does the refund arrive in USDC on Base? |
| `retry` · Second Chance | A destination call runs out of gas. Who retries the call, and when can the wallet show a receipt? |

## Try the SDK

Run this from the repository root after the build.

```sh
node --input-type=module <<'JS'
import { inspect, receipt, replay } from '@qubi-protocol/007x'

const journal = replay('retry')
for (const step of [7, journal.events.length]) {
  const { state, action, submissions } = inspect(journal, step)
  console.log({ step, state, action, submissions, receipt: receipt(journal, step) })
}
JS
```

At step 7, 0x is retrying the simulated destination call. The SDK returns `retrying`, `poll` and a null receipt. The final event supplies the settlement data. Both decisions count one origin submission.

### Inspect an exported journal

Use a JSON export from the [browser demo](https://github.com/qubi-protocol/007x-frontend) or generate one locally with the first command.

```sh
npm run --silent cli -- replay refund --journal > journal.json
npm run --silent cli -- validate --json < journal.json
npm run --silent cli -- inspect < journal.json
```

The [local MCP server](docs/tools.md#connect-an-mcp-client) accepts the same journal as inline JSON. Its four read-only tools list scenarios, replay a mission, inspect evidence and validate a journal.

## Three repositories, one engine

```mermaid
flowchart LR
  UI["007x-frontend · Next.js 16"] --> SDK["007x · TypeScript SDK"]
  API["007x-backend · Express"] --> SDK
  Tools["CLI and MCP"] --> SDK
  SDK --> Core["Rust via WebAssembly"]
  Core --> Result["State, next action and reason"]
```

| Private repository | Role |
| --- | --- |
| [007x](https://github.com/qubi-protocol/007x) | This repository. Owns the protocol, SDK, simulations and local tools. |
| [007x-frontend](https://github.com/qubi-protocol/007x-frontend) | Next.js 16 app for interactive disconnects, reloads, replay and JSON export. |
| [007x-backend](https://github.com/qubi-protocol/007x-backend) | Express service for matching decisions via `POST /v1/inspect`, scenario replay via `GET /v1/replay/:id` and health checks via `GET /health`. |

```text
programs/recovery/    Rust state machine and native tests
packages/core/        WebAssembly module and TypeScript bindings
packages/sdk/         Journals, scenarios, receipts and optional EVM reads
packages/tools/       CLI and MCP server
packages/qubi/        Optional encrypted journal exchange
scripts/              Engine build, packaging and benchmarks
docs/                 Protocol and integration guides
```

Run `npm run pack:sdk` to produce `dist/core.tgz` and `dist/sdk.tgz`. Copy both archives into the `vendor/` directory of each consuming repository. Update its npm lockfile and rerun its tests whenever the archives change. The [architecture guide](docs/architecture.md) explains how the three repositories share the same decisions.

## Verify and rebuild

| Command | Scope |
| --- | --- |
| `npm test` | Run native Rust tests and workspace tests, including mocked provider reads and MCP stdio checks. Requires Rust and Cargo. |
| `npm run build` | Compile the TypeScript core, SDK, tools and qubi adapter. |
| `npm run bench` | Measure local replay and restore times, excluding network and settlement time. |
| `npm run engine` | Regenerate WebAssembly after Rust changes. Follow the [pinned build instructions](docs/protocol.md#reproducing-the-engine), then run `npm test`. |

With Node.js 26 and optional dependencies installed, run `npm run qubi` after building. The [qubi experiment](docs/qubi.md) seals a synthetic journal, audits the encrypted delivery and recovers the original bytes. The post-quantum cryptography protects the file exchange. It makes no claim about the underlying chain.

## Limits

The engine rejects duplicate submissions **within one journal**. It cannot prevent a wallet or another process from sending a new transaction. Replay validates the simulation evidence without establishing real balances or finality.

The SDK's optional [server-side reads](docs/sdk.md) inspect an existing EVM transfer. They run separately from the simulations. 007X has no signer, custody service, deployed contract or transaction submission endpoint.
