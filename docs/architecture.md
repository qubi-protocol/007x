# How 007X follows one transfer

The recovery question starts after an application has a transaction reference. A browser can lose contact before it learns whether a transfer succeeded. The useful operation on restart is to reconstruct the last observation, identify the same transfer and check again.

007X separates the **connection state** from the **transfer outcome**. A disconnect changes what the client can observe. The origin chain and bridge may continue processing.

## Repository boundaries

[007x](https://github.com/qubi-protocol/007x) contains the Rust engine, TypeScript bindings, SDK and local tools. The [Next.js 16 frontend](https://github.com/qubi-protocol/007x-frontend) and [Express backend](https://github.com/qubi-protocol/007x-backend) are separate private repositories. Each installs the same two packages locally and runs its own copy of the interpreter.

## Two sources of evidence

```mermaid
flowchart TD
  subgraph Demo["Offline simulation"]
    UI["007x-frontend · Next.js 16"] <--> Journal["Saved SDK journal"]
    Journal -->|JSON export| Tools["CLI and local MCP server"]
    Journal -->|Inspect| Server["007x-backend · Express"]
    Server --> Restore
    Journal -.->|Optional local experiment| Qubi["qubi journal sealing and recovery"]
    Tools --> Restore["SDK restore and inspect"]
    UI --> Restore
  end
  subgraph Reads["Optional operator-run SDK reads"]
    Status["0x cross-chain status"] --> Compare["checkTransfer"]
    RPC["Origin EVM receipt"] --> Compare
  end
  Restore --> Engine["Rust recovery rules in WebAssembly"]
  Compare --> Engine
  Engine --> Decision["State, next action, reason and submission count"]
```

The demo generates a controlled sequence of observations. The SDK's optional network adapter checks an existing transaction. Both use the same interpreter. A network response never becomes a saved demo journal.

### Compare client and server decisions

The browser evaluates the journal locally. To compare the same evidence on the server, use `POST /v1/inspect` in the Express service. Match the event count, transfer reference, decision and receipt for the same journal prefix. The service also exposes `GET /v1/replay/:id` for built-in scenarios and `GET /health` for availability. A matching result demonstrates reproducibility across runtimes. Both sides rely on the same evidence.

With the backend running locally on its default port, run these commands from the built protocol checkout. Both reports should show the same digest, a disconnected client and one submission.

```sh
npm run --silent cli -- replay million --step 3 --json
npm run --silent cli -- replay million --journal | \
  curl --fail --silent --show-error --header 'Content-Type: application/json' \
  --data-binary @- 'http://127.0.0.1:4100/v1/inspect?step=3'
```

### Update both consumers

Run `npm run pack:sdk` in the protocol checkout. The [packaging script](../scripts/package-sdk.sh) rebuilds the core and SDK and produces `dist/core.tgz` and `dist/sdk.tgz`. Copy the pair into each consumer's `vendor/` directory. Refresh both dependency archives and lockfile integrity values together, verify with a clean install and run each repository's own tests. Keep the archive pair and lockfile in the same change.

The [qubi experiment](qubi.md) operates on synthetic journals in Node.js 26 or newer. Its subject is the integrity and confidentiality of a file exchanged between parties. The recovery engine has no dependency on qubi keys or encryption.

## Replay a disconnect

1. **Identify the transfer.** The SDK creates a versioned simulation journal containing `originChain`, `originTxHash`, `quoteId`, the scenario ID and an initial `submitted` event. Each scenario has reproducible identifiers.
2. **Record observations.** Each simulated poll adds a status. A disconnect pauses polling. A reconnect preserves the transaction reference and previous progress. Event times are elapsed simulation milliseconds.
3. **Resume from saved evidence.** The SDK reconstructs the supported scenario and checks each saved value, event and timestamp before evaluating it. A duplicate submission, contradictory state or event after completion fails validation.
4. **Inspect a prefix.** For a selected event count, the SDK passes events through that point to WebAssembly. It derives the decision and receipt from that prefix. The final receipt stays hidden until the selected events provide the evidence.
5. **Compare outside the browser.** The CLI reads a journal from stdin. MCP accepts inline JSON. Both report a SHA-256 digest of the reconstructed journal so a reviewer can compare runs made with the same version.

## Three distinctions that matter

| Observation | Interpretation | Consequence |
| --- | --- | --- |
| Origin confirmed | The origin transaction succeeded. | Continue observing the bridge. |
| `bridge_failed` with `refund_pending` | The bridge has begun returning funds. | Wait for the actual recovered token, network and amount. |
| `bridge_failed` with `manual_action_required` | In the 0x destination retry flow, 0x submits the recovery transaction. | Keep polling. The wallet needs no additional signature. |

In the refund mission, the user sells WETH and the bridge receives USDC. The amount on the receipt comes from the recovery evidence. Using the first asset on the original quote would label the refund incorrectly. See [0x failure and recovery semantics](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery).

## Optional server-side observation

`checkTransfer` combines one [0x status read](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status) with an origin RPC network and receipt check. It takes an operator-supplied API key and trusted HTTPS RPC URL. It returns the observations and a decision for that snapshot. The caller owns scheduling, retries, persistence and access control.

An unavailable origin receipt can mean a pending transaction. A mismatch between origin evidence and provider status yields a review decision. Failed requests and malformed data can throw. Neither circumstance authorizes resubmission. Destination finality, reorg handling and independent balance verification remain outside this check.

## Implementation map

| Source | Responsibility |
| --- | --- |
| [Rust crate](../programs/recovery/src/lib.rs) | Ordered event validation and state transitions |
| [Wasm build](../scripts/build-engine.sh) | Compile the crate, check that the module has no imports and embed its bytes |
| [Wasm adapter](../packages/core/src/wasm.ts) | Pass UTF-8 JSON to the shared engine and decode its decision |
| [Journal](../packages/sdk/src/journal.ts) | Define simulations, restore evidence, describe events and derive receipts |
| [Observer](../packages/sdk/src/observer.ts) | Normalize status and origin receipt reads for an existing transfer |
| [Developer tools](../packages/tools/src) | Terminal reports, digests and read-only MCP tools |
| [qubi experiment](../packages/qubi) | Seal, audit and recover a synthetic journal |
| [Browser app](https://github.com/qubi-protocol/007x-frontend) | Interactive missions, replay and journal export |
| [HTTP service](https://github.com/qubi-protocol/007x-backend) | Server-side inspection, scenario replay and health checks |

The interpreter returns a decision without performing I/O. Embedding the compiled module keeps the same rules available in the browser and Node.js. A contract would be appropriate for an on-chain permission or spending policy. This project observes an existing transfer and has no authority to move assets.
