# 007X · Cross-chain transfer recovery

[<img src="https://github.com/qubi-protocol.png?size=48" alt="" width="22" height="22" align="absmiddle"> **qubi-protocol**](https://github.com/qubi-protocol) · **Protocol & SDK** · [Express API](https://github.com/qubi-protocol/007x-backend) · [Simulator](https://github.com/qubi-protocol/007x-frontend)

[![Verify 007x](https://github.com/qubi-protocol/007x/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/qubi-protocol/007x/actions/workflows/verify.yml)

**A transfer leaves Base. The screen goes offline. Did the money arrive?**

007X follows the original transaction after a connection drops. It keeps a journal of what the wallet observed, explains what to do next and shows the evidence for a delivery or refund. You can also use qubi to protect that journal with post-quantum cryptography and test whether a changed copy gets through.

[**Try the simulator**](https://007x-frontend.vercel.app/) · [**Run a qubi audit**](https://007x-frontend.vercel.app/#qubi) · [**Explore the API**](https://007x-backend.vercel.app/) · [Architecture](docs/architecture.md) · [SDK guide](docs/sdk.md)

All three missions use simulated transfers. No wallet, funds or API key required. 007X is an independent project that models the [0x Cross-Chain API](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status).

[![Launch the 007X simulator and follow a transfer from Base to Arbitrum](https://raw.githubusercontent.com/qubi-protocol/007x-frontend/main/docs/mission.jpg)](https://007x-frontend.vercel.app/)

## Try it in a minute

1. Open [The Missing Million](https://007x-frontend.vercel.app/) and select **Start mission**. Follow 1,000,000 simulated USDC from Base to Arbitrum.
2. Select **Kill connection** while the transfer is in progress. Reload the page. With browser storage enabled, the app restores the interrupted transfer.
3. Select **Reconnect**. Compare the original transaction ID with the one in the recovered journal. The submission count should stay at **one**.
4. At the finish, expand **Replay and SHA-256 match** to see the API comparison. Choose **Run qubi audit** to test whether the encrypted journal survives a round trip unchanged.

```mermaid
flowchart LR
  A["One submission"] --> B["Connection lost"]
  B --> C["Reload the saved journal"]
  C --> D["Check the original transfer"]
  D -->|Still pending| D
  D -->|Delivered| E["Destination receipt"]
  D -->|Refunded| F["Recovered asset and amount"]
  classDef pending fill:#fff1cd,stroke:#ab7000,color:#453000
  classDef settled fill:#d9f8ef,stroke:#08735d,color:#053d33
  class B,D pending
  class E,F settled
```

| Mission | Question | Inspect the evidence |
| --- | --- | --- |
| The Missing Million | What can the wallet say while it is offline? | [Connection lost](https://007x-backend.vercel.app/v1/replay/million?step=3) → [Delivery](https://007x-backend.vercel.app/v1/replay/million) |
| Wrong Currency? | Why did a transfer that started with WETH return USDC on Base? | [Refund pending](https://007x-backend.vercel.app/v1/replay/refund?step=7) → [Refund receipt](https://007x-backend.vercel.app/v1/replay/refund) |
| Second Chance | Who retries a failed destination call? | [Retry in progress](https://007x-backend.vercel.app/v1/replay/retry?step=7) → [Delivery](https://007x-backend.vercel.app/v1/replay/retry) |

## Post-quantum protection for the journal

A support engineer reviewing a transfer needs to know whether the file they received matches the one approved for delivery. The [qubi research demo](https://007x-frontend.vercel.app/#qubi) tests that question with a real cryptographic operation on a synthetic journal.

The server generates fresh keys for each audit. It uses **ML-DSA-65** to sign approval of the journal and recipient, and **ML-KEM-768** to establish a secret for that recipient. See [NIST FIPS 204 on digital signatures](https://csrc.nist.gov/pubs/fips/204/final) and [NIST FIPS 203 on key encapsulation](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.203.pdf).

```mermaid
flowchart TD
  J["Validated simulation journal"] --> A["Sign approval for one recipient"]
  A --> B["Seal and audit the encrypted batch"]
  B --> C["Open the original batch"]
  B --> D["Change one encrypted byte"]
  C --> E["Recovered bytes match"]
  D --> F["Changed copy rejected"]
  classDef pass fill:#d9f8ef,stroke:#08735d,color:#053d33
  classDef challenge fill:#ffe4ed,stroke:#ad2458,color:#661136
  class E pass
  class D,F challenge
```

The [audit endpoint](https://007x-backend.vercel.app/openapi.json) checks the generated keys at runtime. Look for these fields in a successful `POST /v1/qubi` response.

```json
{
  "algorithms": { "signature": "ML-DSA-65", "encapsulation": "ML-KEM-768" },
  "verified": true,
  "tamperRejected": true
}
```

**What the result means.** The same server process holds the owner and recipient keys. It can read the journal. A successful audit checks file integrity within that experiment. It cannot prove an on-chain payment, protect the underlying blockchain or establish who authored a real-world transfer. Browser exports remain plain JSON. [Read the experiment and trust assumptions](docs/qubi.md).

## Inside 007X

Follow one transfer from a saved browser session, a local command or an HTTP request. Each route runs the same SDK and Rust rules. The final layer is optional and protects a copy of the validated journal.

```mermaid
flowchart TB
  subgraph Entry["01 · Choose one entry point"]
    direction LR
    subgraph Client["Browser · Next.js"]
      direction TB
      Start["Start a mission"] --> Save["Save the origin reference"]
      Save --> Pause["Interrupt and reload"]
      Pause --> Resume["Resume or export"]
    end
    subgraph Local["Local tools · Node.js"]
      direction TB
      CLI["CLI or MCP server"] --> Select["Journal or scenario"]
      Select --> Cursor["Choose a replay step"]
    end
    subgraph HTTP["HTTP API · Express"]
      direction TB
      Get["GET replay"] --> Builtin["Load scenario"]
      Post["POST inspect"] --> Body["Read bounded JSON"]
    end
    Client ~~~ Local ~~~ HTTP
  end
  subgraph Events["02 · TypeScript SDK · one transfer"]
    direction LR
    subgraph Identity["Transfer reference"]
      direction TB
      Chain["Origin chain"] --> Hash["Transaction hash"] --> Quote["Quote ID"]
    end
    subgraph Journal["Simulation journal"]
      direction TB
      Version["Check format version"] --> Fixture["Match scenario data"] --> Time["Check event order"]
    end
    subgraph Prefix["Replay window"]
      direction TB
      Full["Validate full history"] --> Step["Select event prefix"] --> Bytes["Encode as UTF-8 JSON"]
    end
    Identity --> Journal --> Prefix
  end
  subgraph Core["03 · Rust in WebAssembly · no network or wallet access"]
    direction LR
    subgraph Guards["Admission rules"]
      direction TB
      Limits["Bound input size"] --> Once["One submission"] --> Order["Reject regressions"]
    end
    subgraph Progress["Progress"]
      direction TB
      Track["Update checkpoint"] --> Link["Check connection"] --> Known["Preserve known progress"]
    end
    subgraph Rules["Outcome rules"]
      direction TB
      Status["Read bridge status"] --> Failure["Resolve recovery state"] --> Final["Check terminal evidence"]
    end
    Guards --> Progress --> Rules
  end
  subgraph Result["04 · Decision and evidence"]
    State["State and reason"] --> Next["Poll, reconnect or review"]
    State --> Done["Stop on a final outcome"]
    Done --> Paid["Delivery receipt"]
    Done --> Back["Refund receipt"]
    Done --> Hold["Reverted or retained"]
  end
  subgraph Qubi["05 · Optional qubi audit · one process with fresh keys"]
    direction LR
    subgraph Approve["Owner"]
      direction TB
      Input["Validated journal"] --> Sign["ML-DSA-65 approval"]
    end
    subgraph Seal["Delivery"]
      direction TB
      Key["ML-KEM-768 secret"] --> Cipher["Seal the batch"]
    end
    subgraph Audit["Auditor and recipient"]
      direction TB
      Pin["Check accepted digest"] --> Exact["Compare recovered bytes"]
      Pin --> Reject["Reject changed copy"]
    end
    Approve --> Seal --> Audit
  end
  Entry --> Events
  Events --> Core
  Core --> Result
  Result -.->|Audit the associated journal| Qubi
  classDef layer fill:#f1f4fb,stroke:#93a4c3,color:#172544
  classDef group fill:#ffffff,stroke:#b4bfd5,color:#273651
  class Entry,Events,Core,Result,Qubi layer
  class Client,Local,HTTP,Identity,Journal,Prefix,Guards,Progress,Rules,Approve,Seal,Audit group
  classDef capture fill:#e7e7ff,stroke:#5655a9,color:#24205a
  classDef decision fill:#d9f8ef,stroke:#08735d,color:#053d33
  classDef audit fill:#ffe4ed,stroke:#ad2458,color:#661136
  class Resume,Cursor,Builtin,Body,Bytes capture
  class Once,Known,Final,State,Paid,Back,Hold decision
  class Sign,Key,Exact,Reject audit
```

For a closer look, see the [state transitions](docs/architecture.md#2-how-the-engine-decides), [deployment boundaries](docs/architecture.md#3-where-the-code-runs) and [qubi audit sequence](docs/architecture.md#4-what-the-qubi-audit-verifies).

### What the rules enforce

| Evidence | 007X decision |
| --- | --- |
| A second submission appears in the same journal | Reject the journal. |
| An origin receipt arrives while the bridge is still pending | Keep tracking. Withhold the destination receipt. |
| The provider reports `manual_action_required` for a 0x destination retry | Continue polling. No wallet signature is requested. |
| The refund lacks its settled amount | Flag it for review. The quoted amount cannot substitute for evidence. |
| An event appears after a terminal result | Reject the conflicting history. Keep the original separately for investigation. |

## For developers

### Run the CLI and SDK

Use Node.js 22 or newer for the SDK and tools. Choose Node.js 26 to include the qubi experiment. The SDK ships with the Rust engine compiled to WebAssembly.

```sh
npm ci --include=optional
npm run build
npm run --silent cli -- replay million --step 3
npm run --silent cli -- replay million
```

The first report shows `disconnected` and recommends `reconnect`. The second shows `delivered` for the same origin hash. To compare two moments in the destination retry, run this example from the repository root.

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

Step 7 returns `retrying`, `poll` and a null receipt. Step 8 supplies the delivery evidence. Both decisions count one submission. [Follow the incident investigation](https://github.com/qubi-protocol/007x-backend/blob/main/docs/incident.md).

### Inspect and seal the same journal locally

```sh
npm run --silent cli -- replay refund --journal > journal.json
npm run --silent cli -- validate --json < journal.json
npm run --silent cli -- inspect < journal.json
# Optional, with Node.js 26 or newer
npm run --silent qubi < journal.json
```

The [read-only MCP server](docs/tools.md#connect-an-mcp-client) accepts the same journal as inline JSON. Its tools list scenarios, replay a mission, inspect the evidence and validate the journal.

### One protocol, three repositories

| Repository | Role |
| --- | --- |
| [007x](https://github.com/qubi-protocol/007x) | Rust state machine, WebAssembly bindings, TypeScript SDK, CLI, MCP server and local qubi adapter. |
| [007x-frontend](https://github.com/qubi-protocol/007x-frontend) | [Next.js simulator](https://007x-frontend.vercel.app/) with disconnects, replay, server comparison and journal export. |
| [007x-backend](https://github.com/qubi-protocol/007x-backend) | [Express API](https://007x-backend.vercel.app/) for replay, inspection and qubi audits. See the [OpenAPI contract](https://007x-backend.vercel.app/openapi.json). |

```text
programs/recovery/    Rust state machine and native tests
packages/core/        WebAssembly module and TypeScript bindings
packages/sdk/         Journals, scenarios, receipts and optional EVM reads
packages/tools/       CLI and MCP server
packages/qubi/        Node.js journal sealing and recovery
```

See [the architecture diagrams](docs/architecture.md) for the state machine, deployment boundaries, packaging and cryptographic checks. The [protocol specification](docs/protocol.md) maps each observation to a decision.

### Verification and performance

| Command | What it checks |
| --- | --- |
| `npm test` | [Native Rust](programs/recovery/tests/journal.rs), [SDK](packages/sdk/test), [CLI and MCP](packages/tools/tests) and [qubi](packages/qubi/test/qubi.test.mjs). Requires Rust and Cargo. Use Node.js 26 for the cryptographic tests. |
| `node scripts/verify-engine.mjs` | Two clean builds on the same host and comparison of shipped and rebuilt Wasm decisions. See the [toolchain setup](docs/protocol.md#reproducing-the-engine). |
| `npm run bench` | Local inspection and restore timings using the [benchmark script](scripts/bench.mjs). |
| `npm run pack:sdk` | Builds the core and SDK archives used by the frontend and backend. |

**Local sample.** In-memory inspection took **7.88 µs at the median** and **10.58 µs at the 95th percentile** on Node.js v26.3.0, macOS ARM64. The benchmark rotated through three eight-event journals for 15,000 measured calls after 1,500 warmups. These times exclude startup, storage, network calls, rendering and blockchain settlement. [Benchmark method](docs/sdk.md#verification-and-benchmark) · [CI runs](https://github.com/qubi-protocol/007x/actions/workflows/verify.yml).

### Limits

007X rejects a second submission **within one journal**. It has no authority over a wallet or another process. The optional [server-side EVM reads](docs/sdk.md) inspect an existing transfer separately from the simulations. The project has no trading signer, custody service or transaction submission endpoint. See the [security model](SECURITY.md).
