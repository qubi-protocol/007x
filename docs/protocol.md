# 007X recovery protocol

How should a wallet respond if it loses its connection after submitting a transfer? Keep the original transaction reference, resume tracking and wait for evidence of the outcome. A timeout tells us that an observation is missing. It tells us nothing about where the funds landed.

## Scope

The Rust engine evaluates an ordered journal for **one** transfer. It runs locally and has no access to a clock, wallet, storage or network. The SDK supplies events and applies decisions. The WebAssembly module used in the browser, CLI and MCP tools is compiled from the same [Rust source](../programs/recovery/src/lib.rs) that the native tests exercise.

The [core package](../packages/core/src/wasm.ts) exposes that module to the [TypeScript SDK](../packages/sdk/src/index.ts). The [Next.js frontend](https://github.com/qubi-protocol/007x-frontend) and [Express backend](https://github.com/qubi-protocol/007x-backend) consume the packaged pair. For the same version and ordered event prefix, the protocol produces the same decision in each environment.

A transfer reference contains the origin chain ID, origin transaction hash and quote ID. Persist all three before polling. The [0x status reference](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status) describes the query parameters. Saving the quote ID also disambiguates bundled operations.

The built-in simulations start with a known reference and one **synthetic** submission. If a real application crashes before recording the reference, this protocol cannot reconstruct it from a timeout. Recovery in that case requires independent evidence from the application, signer or network.

## Event contract

Pass a JSON array to Rust's `evaluate_json` or an array of [typed events](../packages/core/src/types.ts) to the SDK's `evaluate`. The `at` field is elapsed milliseconds, a nonnegative safe integer. Events sharing a timestamp keep their array order.

```json
[
  { "kind": "submitted", "at": 0 },
  { "kind": "status", "at": 2000, "status": "bridge_pending" },
  { "kind": "disconnected", "at": 4000 },
  { "kind": "reconnected", "at": 6000 },
  { "kind": "status", "at": 8000, "status": "bridge_failed",
    "bridge": "stargate", "zid": "sim-007x-stargate",
    "failure": { "status": "manual_action_required", "reason": "out_of_gas" } },
  { "kind": "status", "at": 10000, "status": "bridge_filled" }
]
```

Each prefix of this example has its own decision. At 4 seconds, tracking is paused. At 6 seconds, tracking resumes from the last observation. At 8 seconds, 0x is retrying the destination call. Only the final event reports delivery.

- An empty journal allows `start`. The first event must be `submitted`. A second submission is invalid in every state.
- `disconnected` suspends status reads. Only `reconnected` may follow. Reconnecting preserves progress and the original submission count.
- Observations can repeat or skip intermediate states. A regression, a contradictory outcome, or any event after a terminal decision raises an error. Stop the poller and inspect conflicting evidence.
- A valid journal has at most 1,024 events and 1 MiB of serialized event data. The simulation's `restore` additionally checks the complete fixture, including the transfer reference and amounts, against a 256 KiB limit.

## Decision table

The engine returns `state`, `action`, `terminal`, `submissions` and a human-readable `reason`. It carries forward the last observed `bridge` and `zid` when available. Use `walletGuidance(decision)` to include the support reference and never substitute the API request ID. Branch on the typed fields. A terminal decision ends observation of this journal. Use the [0x lifecycle](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status) and [recovery guide](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery) to interpret provider responses.

| Observation | State | Action |
| --- | --- | --- |
| Empty journal | idle | start |
| Submission or origin_tx_pending | submitted | poll |
| origin_tx_confirmed | confirmed | poll |
| bridge_pending | bridging | poll |
| Disconnection | disconnected | reconnect |
| unknown or origin_tx_succeeded | unknown | review |
| bridge_failed with refund_pending | refunding | poll |
| bridge_failed with failed | failed (terminal) | support |
| manual_action_required on Stargate with out_of_gas | retrying | poll |
| manual_action_required on Arbitrum Bridge with out_of_gas | retrying (retry possible) | poll |
| manual_action_required on xBridge | support (open) | support |
| Unclear manual recovery, missing recovery details or incomplete refund | review (open) | review |
| bridge_failed with refund_succeeded and recovery evidence | refunded | done |
| bridge_failed with no_actions_required | retained | done |
| origin_tx_reverted | reverted | done |
| bridge_filled | delivered | done |

[Compare the wallet outcomes](https://007x-frontend.vercel.app/recovery). A failed recovery ends the journal without a receipt. 0x can stop retrying an Arbitrum Bridge recovery before its deadline. An xBridge rejection can keep the manual status indefinitely. The status alone cannot establish that a rejection occurred or that another attempt will happen. The wallet escalates this case and can still record later evidence. This conservative policy recognizes a subset of the providers in the [0x recovery guide](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery). The sender’s action and tracking schedule are separate. An open xBridge support case is [rechecked twice](sdk.md#keep-checking-while-the-sender-contacts-support). A later terminal outcome stops all automatic checks.

The engine requires an EVM network ID, a 20-byte token address and a positive canonical decimal base-unit `settledAmount` within uint256 before reporting a refund. The amount and token on a quote can differ from the recovered amount and token. For example, a WETH sale on Base can swap to USDC before a bridge expires. A refund in USDC on Base is consistent with that route.

## Trust boundaries

- A delivery status is a provider assertion. The SDK's simulation receipt also requires the recorded transaction hash and settled amount. A retry hash alone never signals delivery.
- For live fills, use [checkTransfer](sdk.md#interpreting-destination-evidence). The caller pins the route at quote time. A match requires the specific bridge step and a successful destination receipt with a matching ERC-20 event. A provider-only observation cannot establish a live settlement. A mismatched origin or bridge keeps the case open and discards the foreign support ID. Once the transfer identity matches, a lagging origin RPC is reported separately and a permanent provider failure remains terminal.
- The engine accepts normalized status observations and ignores unrelated metadata. Callers must establish the identity and authenticity of those observations. Production applications need durable, transactional storage and independent submission controls. Counting records in a journal cannot guarantee exactly-once execution across clients.
- Terminal states are immutable inside one journal. Preserve a separate investigation record if a later provider correction or chain reorganization contradicts an earlier result.

## Reproducing the engine

The repository includes a precompiled module for JavaScript consumers. Rust builds on Apple Silicon and Linux can produce different Wasm bytes even with the same compiler version. To run the checks used in Linux CI, use Rust 1.96.0 and Node.js 26 from the repository root.

```sh
rustup toolchain install 1.96.0 --profile minimal --target wasm32-unknown-unknown
export RUSTUP_TOOLCHAIN=1.96.0
node scripts/verify-engine.mjs --strict
npm ci
npm test
```

[The verification script](../scripts/verify-engine.mjs) runs two independent builds in temporary directories on the same host and requires identical binary output. It then compares the freshly compiled and checked-in interpreters directly through their JSON interfaces. The suite checks complete decisions and error messages across all 15 states, disconnections, invalid transitions, incomplete refunds and journal length limits. Matching these cases establishes parity on the tested inputs only. The script leaves the embedded module untouched so the SDK tests exercise the shipped bytes.

Use the [pinned Linux build](../.github/workflows/prepare.yml) to regenerate `packages/core/src/engine-bytes.ts` after Rust changes. Strict mode also requires a byte-for-byte match with the checked-in module. On a different host, omit `--strict` for the behavioral comparison and [verify the tagged artifacts](release.md) separately.

[The build script](../scripts/build-engine.sh) locks Rust dependencies, remaps local source paths and rejects modules that import host functions. [The native tests](../programs/recovery/tests/journal.rs) cover disconnects, skipped polls, delayed evidence, contradictory statuses, duplicate submissions and resource limits. The SDK tests replay the embedded module against the simulation scenarios and mock read-only adapters.
