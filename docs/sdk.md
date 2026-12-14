# 007X TypeScript SDK

The SDK is an ESM workspace package. Its synchronous API runs the Rust engine in WebAssembly. Simulations use no credentials or network. Three optional server-side functions inspect existing EVM transfers. No function signs, broadcasts, approves spending or instructs a bridge to retry.

## Run a complete recovery

Use Node.js 22 or later from the repository root. The repository includes the generated WebAssembly module so you can run the TypeScript SDK without a Rust toolchain.

```sh
npm ci
npm run sdk
node --input-type=module <<'JS'
import {
  advance, createJournal, disconnect, inspect, receipt, reconnect, restore,
} from '@qubi-protocol/007x'

const journal = createJournal('million')
const interrupted = disconnect(advance(journal))
const stored = JSON.stringify(interrupted)
console.log(inspect(interrupted).action) // reconnect

let resumed = reconnect(restore(stored))
while (inspect(resumed).action === 'poll') resumed = advance(resumed)
console.log(inspect(resumed).submissions) // 1
console.log(receipt(resumed)) // 1000000 USDC on Arbitrum, simulated
JS
```

Keep the latest journal in durable storage between steps. In a browser, save the string under an application-specific local storage key. Pass it to `restore` on reload. A disconnected journal stays paused until the caller chooses `reconnect`. If restoration fails, display the error and retain the original evidence for review. Starting over would erase the history that distinguishes a resume from another submission.

## Simulated fixtures

| Scenario ID | Origin on Base | Outcome |
| --- | --- | --- |
| `million` | 1,000,000 USDC | 1,000,000 USDC delivered on Arbitrum |
| `refund` | 25 WETH swapped into USDC before bridging | 75,000 USDC refunded on Base |
| `retry` | 250,000 USDC | Destination retry, then 250,000 USDC delivered on Arbitrum |

The amounts, hashes, rate and timings are invented test data. The simulator assumes zero fees. Each event advances a synthetic clock by two seconds. Neither the clock nor the asset quantities represent network measurements or a price quote.

| Export | Contract |
| --- | --- |
| `scenarios` | Frozen scenario descriptions and display amounts as decimal strings. |
| `createJournal(id)` | Create version 1 of a synthetic transfer with one origin submission and stable identifiers. |
| `advance(journal)` | Consume one scripted observation while polling. Return the input unchanged if paused or finished. |
| `disconnect(journal)`, `reconnect(journal)` | Change tracking state without repeating submission. Repeating the same control is a no-op. |
| `replay(id)` | Produce a complete eight-event example including one interruption after the first poll. |
| `restore(json)` | Reconstruct the exact simulation, check all keys, values, identifiers and event ordering, and run the engine. Limit of 256 KiB and 1,024 events. |
| `inspect(journal, count?)` | Evaluate the first `count` events or the whole journal. Zero returns idle. Counts beyond the available range throw. |
| `receipt(journal, count?)` | Return the simulated settled token, decimal amount, chain and hash for a completed outcome, otherwise null. |
| `describe(event)` | Produce a timeline title and explanation for a demo event. |
| `evaluate(events)` | Interpret one ordered list of trusted observations with the Rust engine. See the [protocol](protocol.md). |

The simulation API returns new values when the state changes. Treat journals as immutable. Use `restore` at input boundaries. A valid fixture history is reproducible by anyone. It cannot establish the authenticity of a transfer or prove that any funds moved. The recorded submission count applies to this simulation alone.

## Optional server-side observations

For a previously submitted EVM transfer, load the origin chain ID, 32-byte transaction hash and quote ID from your own trusted record. Supply a server-side 0x API key and the HTTPS endpoint of a trusted origin RPC provider. Keep both out of client bundles, logs and imported journals. Never accept a provider URL from end users.

```ts
import { checkTransfer, type Transfer } from '@qubi-protocol/007x'

async function investigate(transfer: Transfer, apiKey: string, rpcUrl: string) {
  const { decision, observation, origin } = await checkTransfer(transfer, { apiKey, rpcUrl })
  return { next: decision.action, explanation: decision.reason, origin, observation }
}
```

- `readStatus(transfer, { apiKey })` calls the [0x cross-chain status endpoint](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status) once. The SDK requires a quote ID to disambiguate bundled operations. When a positive status lacks a matching origin transaction, the read fails. Unknown status values lead to review.
- `reconcileOrigin(transfer, { rpcUrl })` checks the network with `eth_chainId`, then checks the original hash with [eth_getTransactionReceipt](https://ethereum.org/developers/docs/apis/json-rpc/). A missing receipt is pending or unavailable. A mined status is an observation at one node and may still be affected by reorganization.
- `checkTransfer` runs both reads and evaluates the observed status. If the service and node disagree, the result requires review. The decision's submission count refers to the one supplied transfer reference. This check cannot detect other transactions outside that reference.

All three functions take an optional `signal` or injected `fetch`. Each HTTP request times out after 10 seconds by default. A supplied signal replaces that timeout. Plan application-level backoff for repeated reads. On a network or validation error, retain the reference and recheck later. No adapter initiates a new transaction.

The SDK keeps API observations separate from synthetic journals. For real integrations, save each returned observation with the original transfer reference and a monotonically increasing time. Feed the ordered, same-transfer observations to `evaluate` with one initial submitted event. Use the actual recovery chain, token address and base-unit `settledAmount` for a refund. Token metadata resolution and independent destination-chain verification remain outside the adapter. The [0x recovery guide](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery) describes how the refund token may differ from the input and why a pending retry requires no new signature.

## Verification and benchmark

```sh
npm run sdk
npm test -w @qubi-protocol/007x
node scripts/bench.mjs
```

Tests interrupt each fixture at every polling boundary. They also check the replay cursor, corrupted evidence, contradictory statuses and API/RPC disagreements using mocked responses. The test suite never contacts providers.

The benchmark cycles through all three eight-event histories on one thread. Each operation has 1,500 warmup calls, followed by 15,000 timed calls using Node's `performance.now()`. It reports nearest-rank median and 95th percentile elapsed microseconds. Every run checks the expected terminal state and a single submission outside the timing window.

- **Inspect in memory** includes JavaScript serialization, the WebAssembly call, Rust evaluation and result decoding.
- **Restore + inspect** also parses and validates the JSON string, reconstructs the fixture and checks it with the engine before inspection.

The benchmark excludes module startup, persistent storage, networking, rendering and settlement. Timings vary by hardware and load. Use the same machine and Node version for comparisons.
