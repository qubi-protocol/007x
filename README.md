# 007X · Cross-chain transfer recovery

[<img src="https://github.com/qubi-protocol.png?size=48" alt="" width="22" height="22" align="absmiddle"> **qubi-protocol**](https://github.com/qubi-protocol) · **Protocol & SDK** · [Express API](https://github.com/qubi-protocol/007x-backend) · [Simulator](https://github.com/qubi-protocol/007x-frontend)

[![Verify 007x](https://github.com/qubi-protocol/007x/actions/workflows/verify.yml/badge.svg?branch=main)](https://github.com/qubi-protocol/007x/actions/workflows/verify.yml)

[**Seven release checks**](docs/release-review.md) · [Verify v0.1.3](docs/release.md) · [Trace a real transfer](docs/evm-transfer.md) · [Browser engine](https://007x-frontend.vercel.app/drew#release) · [API fingerprint](https://007x-backend.vercel.app/health)

[**When a retry fails**](https://007x-frontend.vercel.app/recovery) · [Support decision JSON](https://007x-backend.vercel.app/v1/recovery/failed) · [Before and after · ten wallet decisions](docs/recovery-review.md) · [Destination checks](docs/sdk.md#interpreting-destination-evidence)

**A transfer leaves Base. The screen goes offline. Did the money arrive?**

[**Try Drew Raines’s two-click walkthrough**](https://007x-frontend.vercel.app/drew) · [Explore the API Products role](https://007x-frontend.vercel.app/drew#role) · [Read the design review](docs/design-review.md)

Select **Reconnect**, then **Check retry**. Follow 250,000 simulated USDC from Base to Arbitrum. The receipt shows delivery and the submission count stays at one. At any step, choose **Check with API** to compare the browser with the Express service.

007X follows the original transaction after a connection drops. It keeps a journal of what the wallet observed, explains what to do next and shows the evidence for a delivery or refund. You can also use qubi to protect that journal with post-quantum cryptography and test whether a changed copy gets through.

[**Take the guided tour**](https://007x-frontend.vercel.app/#tour) · [**Try the simulator**](https://007x-frontend.vercel.app/) · [**Run a qubi audit**](https://007x-frontend.vercel.app/#qubi) · [**Explore the API**](https://007x-backend.vercel.app/) · [Architecture](docs/architecture.md) · [SDK guide](docs/sdk.md)

All three missions use simulated transfers. No wallet, funds or API key required. 007X is an independent project that models the [0x Cross-Chain API](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status).

[![Launch the 007X simulator and follow a transfer from Base to Arbitrum](https://raw.githubusercontent.com/qubi-protocol/007x-frontend/main/docs/mission.jpg)](https://007x-frontend.vercel.app/)

## Run a longer mission

1. Open [The Missing Million](https://007x-frontend.vercel.app/) and select **Start mission**. Follow 1,000,000 simulated USDC from Base to Arbitrum.
2. Select **Kill connection** while the transfer is in progress. Reload the page. With browser storage enabled, the app restores the interrupted transfer.
3. Select **Reconnect**. Compare the original transaction ID with the one in the recovered journal. The submission count should stay at **one**.
4. At the finish, expand **Replay and SHA-256 match** to see the API comparison. Choose **Run qubi audit** to test whether the encrypted journal survives a round trip unchanged.

## Follow a transfer in plain English

[**Start the guided tour**](https://007x-frontend.vercel.app/#tour) · [**Investigate a failed delivery**](https://007x-frontend.vercel.app/#incident) · [**Compare public proofs**](https://007x-frontend.vercel.app/#proof)

When the screen loses contact, the transfer may still be moving. 007X keeps the same tracking number. It waits for evidence before showing where the money landed.

```mermaid
sequenceDiagram
    autonumber
    actor You as Sender
    participant App as Wallet demo
    participant Log as Saved events
    participant SDK as Recovery rules
    participant API as 007X API
    participant Q as qubi SDK
    You->>App: Start one transfer
    App->>Log: Save its tracking number
    You->>App: Disconnect and reload
    App->>Log: Find the original transfer
    Log-->>App: Same number, one submission
    You->>App: Reconnect
    App->>SDK: Check the latest evidence
    alt Destination needs a retry
        SDK-->>App: Keep tracking the same transfer
        App-->>You: Wait for delivery
    else A refund is confirmed
        SDK-->>App: Return the amount and currency
        App-->>You: Show the refund on Base
    else Delivery is confirmed
        SDK-->>App: Return the destination receipt
        App-->>You: Show delivery on Arbitrum
    end
    opt Check a report in the incident desk
        You->>App: Pick a step and request an audit
        App->>API: Send the events through that step
        API->>SDK: Rebuild the report
        SDK-->>API: Finding, next action and evidence
        API->>Q: Seal and reopen the file
        Q-->>API: Original matches, edited copy rejected
        API-->>App: Return report and audit summary
        App-->>You: Compare and download the report
    end
```

### Why did the transfer appear to fail twice?

Open **Second Chance** in the incident desk. At step 3 the app loses contact. At step 7 the destination runs out of gas, the fee budget for running code on that network. At step 8 the retry delivers 250,000 simulated USDC. The sender submitted once.

Choose **Audit report with qubi** at step 7. The server tests whether an encrypted copy opens exactly and whether a one-byte edit gets caught. Changing the step gives you a new report to check.

[Read the incident design](docs/incidents.md) · [Trace every handoff](docs/architecture.md#inside-one-incident) · [Reproduce the separate V14 experiment](docs/proof.md)

| Mission | Question | Inspect the evidence |
| --- | --- | --- |
| The Missing Million | What can the wallet say while it is offline? | [Connection lost](https://007x-backend.vercel.app/v1/replay/million?step=3) → [Delivery](https://007x-backend.vercel.app/v1/replay/million) |
| Wrong Currency? | Why did a transfer that started with WETH return USDC on Base? | [Refund pending](https://007x-backend.vercel.app/v1/replay/refund?step=7) → [Refund receipt](https://007x-backend.vercel.app/v1/replay/refund) |
| Second Chance | Who retries a failed destination call? | [Retry in progress](https://007x-backend.vercel.app/v1/replay/retry?step=7) → [Delivery](https://007x-backend.vercel.app/v1/replay/retry) |

## How 007X uses the qubi SDK

007X integrates [@qubi-protocol/sdk 0.1.2](https://www.npmjs.com/package/@qubi-protocol/sdk/v/0.1.2) in the [Express server](https://github.com/qubi-protocol/007x-backend/blob/main/src/qubi.ts) and [local Node.js package](packages/qubi/src/index.ts). Choose [Run qubi audit](https://007x-frontend.vercel.app/#qubi) to protect a journal or [Audit report with qubi](https://007x-frontend.vercel.app/#incident) to include the diagnosis and metrics.

A support engineer reviewing a transfer needs to know whether the file they received matches the one approved for delivery. The [qubi research demo](https://007x-frontend.vercel.app/#qubi) tests that question with a real cryptographic operation on a synthetic journal.

The server generates fresh keys for each audit. It uses **ML-DSA-65** to sign approval of the journal and recipient, and **ML-KEM-768** to establish a secret for that recipient. See [NIST FIPS 204 on digital signatures](https://csrc.nist.gov/pubs/fips/204/final) and [NIST FIPS 203 on key encapsulation](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.203.pdf).

```mermaid
sequenceDiagram
    autonumber
    actor User as Reviewer
    participant UI as Incident desk
    participant API as Express API
    participant SDK as 007X SDK
    participant Q as qubi SDK
    participant K as Node crypto
    User->>UI: Audit report with qubi
    UI->>API: Submit just the observed journal
    API->>SDK: Rebuild the report
    SDK-->>API: Diagnosis, receipt and supporting events
    API->>Q: Generate authority and recipient keys
    Q->>K: Create post-quantum key pairs
    K-->>Q: ML-DSA-65 and ML-KEM-768
    Q-->>API: Fresh keys for this request
    API->>Q: issueInventory for one approved file
    Q-->>API: Signed inventory and opening
    API->>Q: sealBatch for the recipient
    Q-->>API: Encrypted delivery
    API->>API: Pin the approved batch digest
    API->>Q: auditBatch with recipient key
    Q-->>API: Audited item and byte counts
    API->>Q: openBatchItem with original digest
    Q-->>API: Original report bytes
    API->>API: Compare exact bytes
    API->>Q: Open an altered copy with the same pin
    alt Changed copy rejected and original matches
        Q-->>API: Reject changed delivery
        API-->>UI: Report, hashes and audit results
        UI->>UI: Compare with locally computed evidence
        UI-->>User: Enable download on a match
    else Audit busy or unavailable
        API-->>UI: 429 with Retry-After or 503
        UI->>API: POST /v1/diagnose with the same journal
        API-->>UI: Plain report and SHA-256
        UI->>UI: Compare with the local report and digest
        UI-->>User: Offer a matching plain report without an audit
    end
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

## qubi public proof research

**Could someone reuse a receipt for another delivery?** The [V14 replay](https://007x-frontend.vercel.app/#proof) tests that question with two archived RISC Zero receipts. The native verifier accepted each receipt for the original delivery. Changing to a different approved delivery failed the journal comparison in both cases.

```mermaid
sequenceDiagram
    autonumber
    actor Reader as Reviewer
    participant Runner as Replay script
    participant Archive as Public V14 files
    participant Host as TypeScript host
    participant Rust as RISC Zero verifier
    Reader->>Runner: Reproduce the public replay
    Runner->>Archive: Check pinned revision and file hashes
    Archive-->>Runner: Public inputs, guest program and receipts
    Runner->>Host: Reconstruct the two statements
    Host->>Rust: Prepare pinned ML-KEM public key
    Rust-->>Host: Public preprocessing
    loop Generic and grouped receipts
        Host->>Host: Check enrollment and owner approval
        Host->>Rust: Compare receipt with delivery journal
        alt Original statement
            Rust->>Rust: Verify pinned guest and proof
            Rust-->>Host: Accept
        else Alternate statement
            Rust-->>Host: Reject journal mismatch
        end
    end
    Host-->>Runner: Two acceptances and two rejections
    Runner-->>Reader: Compare with published replay record
```

The [replay script](https://github.com/qubi-protocol/007x-frontend/blob/main/scripts/replay-proof.mjs) produces the [public verification record](https://007x-frontend.vercel.app/v14.json). The browser checks its pinned identifiers and displays the outcomes. [Repeat the native check](docs/proof.md) to verify the proofs yourself.

V14 is research into post-quantum zero-knowledge proofs. It covers a synthetic one-byte file and one recipient. The live SDK audit uses private keys and creates no public proof of a 007X report. Quantum soundness and zero-knowledge guarantees remain [open research questions](https://github.com/qubi-protocol/protocol/blob/1dfb060e777ef41011745008b9a9222dc17c20a6/SECURITY.md).

**Research background.** Drew Raines reports running more than one billion simulations during qubi research. That figure is separate from the two publicly replayable receipts and the 007X test suite.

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
      Post["POST inspect or incidents"] --> Body["Read bounded JSON"]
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
      Input["Journal or incident report"] --> Sign["ML-DSA-65 approval"]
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
  Result -.->|Audit journal or report| Qubi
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
| The provider reports a permanent recovery failure | Stop polling. Keep the support reference and withhold a receipt. |
| Stargate reports a gas failure with manual recovery | Track the 0x retry. Keep the original submission. |
| xBridge requires manual recovery | Escalate with the provider reference. A retry may be impossible. |
| A bridge leg or destination receipt is missing from a live delivery check | Withhold a delivery decision until the SDK can match the evidence. |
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
npm run --silent qubi -- --incident < journal.json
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

### Rust engine fingerprints and release provenance

**Current release [v0.1.3](https://github.com/qubi-protocol/007x/releases/tag/v0.1.3)**

The [signing workflow](https://github.com/qubi-protocol/007x/actions/runs/49346410220) authenticated one manifest covering the Rust module and both npm archives. The [browser](https://007x-frontend.vercel.app/drew#release) and [API](https://007x-backend.vercel.app/health) hash the bytes used to instantiate the engine. Their expected SHA-256 is `a25c67e97571d221524e13eb0678cceff0a10555593d801ccedf459ee203360e`.

From a clean main checkout with Node.js 26, npm, tar and an authenticated GitHub CLI, [verify the signed assets](docs/release.md) and compare the locally built SDK.

```sh
node scripts/check-tag.mjs v0.1.3
```

**Earlier comparison**

For protocol revision `28dca282b55ffe5da1e542c32c58dfad21781c2a`, the verification job recorded these SHA-256 hashes of the raw WebAssembly bytes. [Protocol commit](https://github.com/qubi-protocol/007x/commit/28dca282b55ffe5da1e542c32c58dfad21781c2a) · [CI job and build log](https://github.com/qubi-protocol/007x/actions/runs/49339999768/job/151832304420)

| Engine measured | SHA-256 |
| --- | --- |
| Embedded in the core package at this revision | `c56ef40249a67113e6f84d2d7044592d0a0789943e7f832164efdd471216b908` |
| Rebuilt twice on the CI host | `790127b01647bcc33ca2c9e4911ff945137693e3d10000f0969db5915442afd4` |

Both clean builds produced identical bytes. The embedded module had a different digest and returned the same results as the rebuilt module on all 11,671 test journals, covering 15 states. To repeat the comparison, check out the linked revision, follow the [toolchain setup](docs/protocol.md#reproducing-the-engine), and run `node scripts/verify-engine.mjs`. The script prints both hashes. Cargo uses `target/.fingerprint` internally to decide when to rebuild.

The [earlier deployment record](https://github.com/qubi-protocol/007x/blob/7b6460c191ec085223c5389b4341f4fa856229b4/docs/evidence/recovery-after.json#L1-L8) recorded operator-supplied revisions. The current check reads both deployed revisions and requires both engine hashes to match the signed release.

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
