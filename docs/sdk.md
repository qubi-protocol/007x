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

### Keeping earlier exports usable

The Second Chance fixture now includes `bridge: stargate` at the gas failure. `restore` upgrades the older missing field only for an otherwise exact match to that simulation. Compare a new digest after migration. For arbitrary observations `evaluate` makes no such assumption. Use `walletGuidance(decision)` to display the next action with the latest provider reference when support is required.

## Optional server-side observations

For a previously submitted EVM transfer, load the origin chain ID, 32-byte transaction hash and quote ID from your own record. Also save the selected bridge’s destination chain ID, provider ID, output token contract and intended recipient at quote time. Derive these expectations independently of the status response. Configure the 0x API key and both trusted HTTPS RPC endpoints on the server. Keep them out of client bundles, logs, public API inputs and imported journals.

```ts
import { checkTransfer, type DestinationExpectation, type Transfer } from '@qubi-protocol/007x'

async function observe(
  ref: Transfer, expected: DestinationExpectation,
  server: { apiKey: string, originRpc: string, destinationRpc: string },
) {
  const { decision, origin, observation, destination } = await checkTransfer(ref, {
    apiKey: server.apiKey,
    rpcUrl: server.originRpc,
    destination: { ...expected, rpcUrl: server.destinationRpc },
  })
  return { decision, origin, observation, destination }
}
```

- `readStatus(ref, { apiKey, destination: expected })` calls the [0x status endpoint](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status) once. The SDK always sends the quote ID to disambiguate bundled transfers. The observation preserves the provider’s `bridge` and request `zid` when available. Without `destination`, a fill carries only the provider status and identifiers. With it, a valid fill also carries the bridge transaction hash and settled amount. A binding conflict rejects the read.
- `reconcileOrigin(ref, { rpcUrl })` checks the origin network with `eth_chainId` and the original hash with [eth_getTransactionReceipt](https://ethereum.org/developers/docs/apis/json-rpc/#eth_gettransactionreceipt). A null receipt is pending or unavailable.
- `checkTransfer` combines these reads. For a reported fill with matching origin and bridge evidence it can also check the destination RPC. Use its returned `decision` for the next action. Replaying the raw provider observation alone through `evaluate` bypasses the RPC checks.

### Bind the transfer before interpreting a failure

Save the expected route before starting observation. For a failure the original chain and hash must appear in the provider’s transaction list. When there is a bridge step, it must bind the same origin transaction to the expected bridge and chain. If steps are omitted, require an unambiguous origin in the overall list. A supplied quote ID must match the request.

| Evidence | `readStatus` | `checkTransfer` |
| --- | --- | --- |
| Missing or conflicting origin or bridge | Rejects the response. | Returns nonterminal `review`, one submission and a neutral `unknown` observation. Discards the foreign failure and support ID. |
| Correct transfer, permanent failure | Returns the bound failure and available `zid`. | Returns terminal `failed` with support guidance. No settlement. |
| Correct transfer, permanent failure, lagging RPC | Preserves the provider status. | Preserves the terminal decision and reports `originDisagreement` separately. |

The [0x status schema](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status.md) includes `origin_tx_succeeded`. The [lifecycle guide](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status) leaves its transition unspecified. The SDK preserves that observation and Rust returns nonterminal `unknown` with a review action. Wait for further evidence before claiming a settlement. A refund amount must be a positive, canonical decimal string in the range 1 through 2²⁵⁶ − 1. Zero, leading zeroes and overflow keep the refund open in both Rust and TypeScript.

### Keep checking while the sender contacts support

The sender can contact support while the integration continues to observe a transfer. `recheckDelayMs(decision, completedRechecks)` returns the next delay in milliseconds or `null` to end this observation window. Only `decision.terminal` closes the transfer. For an unresolved xBridge message, check the original reference after five seconds and again ten seconds later. Pause after two rechecks, retain the latest trusted support ID and escalate if the message is still unresolved. The timing is an application policy. No recheck signs or submits a transaction.

[Watch the unresolved example](https://007x-frontend.vercel.app/recovery?case=xbridge) or select a simulated later [verified delivery](https://007x-frontend.vercel.app/recovery?case=xbridge&outcome=delivered) or [permanent failure](https://007x-frontend.vercel.app/recovery?case=xbridge&outcome=failed). The [observer tests](../packages/sdk/test/observer.test.mjs) replay these branches and verify both transfer identity and the recheck budget.

### Interpreting destination evidence

| `destination.status` | Evidence | Effect on the delivery decision |
| --- | --- | --- |
| `not_observed` | No fill reported. A retry hash can appear while recovery is still in progress. | Follow the current status or recovery decision. |
| `provider_only` | The selected bridge leg matches, but no destination RPC was configured. | Review. |
| `review` | Missing expectations, ambiguous transactions, conflicting status or inadequate receipt evidence. | Withhold delivery. |
| `matched` | A successful receipt on the expected network includes one matching ERC-20 transfer. | Report delivery observed at the supplied block. |

The [0x response schema](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status.md) places transactions both on individual steps and in an overall list. The matcher requires one bridge step between the expected chains, matching `bridge` and `buyToken`, a positive `settledBuyAmount` and one hash on each chain in that step. Both chain/hash pairs must also appear in the overall list. Other transactions there can be swaps or retries. Their position has no effect. A [quoted amount](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status) cannot substitute for the actual settled amount.

The destination check compares the RPC network, transaction hash, block number and success status, then decodes the expected token’s [ERC-20 Transfer event](https://eips.ethereum.org/EIPS/eip-20#transfer-1). The recipient must match the stored address. The amount must equal the provider’s settled amount in base units, compared as a 256-bit integer. Multiple incoming transfers, an outgoing transfer by the same recipient, removed logs and native-token routes require review. The match depends on the trusted RPC and the token contract’s event semantics. It cannot establish finality, a net balance change or ownership of the recipient address. A reorganization can invalidate a receipt.

For offline analysis, `matchDestination(ref, expected, rawStatus, { chainId, receipt })` takes the two destination JSON-RPC result values directly, including the hexadecimal network ID. It performs no network reads or source authentication. The caller supplies the origin reference and checks the origin receipt separately. The [synthetic observer tests](../packages/sdk/test/observer.test.mjs) include complete samples, reordered steps and conflicting evidence.

When no provider status is available, `matchReceipt({ chainId, txHash, token, settledBuyAmount }, recipient, { chainId, receipt })` independently checks a destination event against a known transaction, token, recipient and base-unit amount. Use numeric chain IDs in expectations and hexadecimal chain IDs for JSON-RPC results. A match here identifies a destination token transfer only. It cannot attribute that transfer to 0x or establish its origin.

All three functions take an optional `signal` or injected `fetch`. Each HTTP request times out after 10 seconds by default. A supplied signal replaces that timeout. Plan application-level backoff for repeated reads. On a network or validation error, retain the reference and recheck later. No adapter initiates a new transaction.

Keep live observations separate from synthetic journals. Save each check with its original reference and observation time. The submission count describes that one reference. Refunds use the provider’s recovery chain, token and base-unit `settledAmount`. The destination check covers fills only. The [0x recovery guide](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery) explains why refunds can use a different token and how 0x handles retries.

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
