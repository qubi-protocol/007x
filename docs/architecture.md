# How 007X follows one transfer

When a wallet loses contact with a bridge, the last confirmed fact is still useful. 007X records the original transfer reference, keeps observations in order and evaluates only the events visible at the selected moment. The same journal can answer two different questions.

- **What happened to the transfer?** Replay the evidence in the browser, API, CLI or MCP server.
- **Did the approved journal arrive intact?** Run the optional qubi experiment on the file.

[Try a mission](https://007x-frontend.vercel.app/) · [Inspect an interrupted transfer](https://007x-backend.vercel.app/v1/replay/million?step=3) · [Read the decision table](protocol.md#decision-table) · [Review the qubi experiment](qubi.md)

## Inside one incident

The [incident desk](https://007x-frontend.vercel.app/#incident) shows a transfer from two vantage points. The browser computes a report first. Express receives just the observed events and builds its own report. Both run the same SDK and Rust module in separate processes. A match detects differences between those two executions. Both could share a bug.

The numbered paths below trace [the UI](https://github.com/qubi-protocol/007x-frontend/blob/main/app/Incident.tsx), [report builder](../packages/sdk/src/incident.ts), [HTTP boundary](https://github.com/qubi-protocol/007x-backend/blob/main/src/index.ts) and [qubi adapter](https://github.com/qubi-protocol/007x-backend/blob/main/src/qubi.ts). The two SDK lanes represent code shared across processes. The log records only bounded metadata. The archived public proof runs [separately](proof.md).

```mermaid
sequenceDiagram
    autonumber
    actor Op as Operator
    participant UI as Incident desk
    participant S as 007X SDK
    participant R as Rust / Wasm
    participant A as Express 5
    participant Q as qubi SDK
    participant L as Request log

    Note over UI,R: Browser process · deterministic simulation
    Op->>UI: Select Second Chance, event 7
    UI->>S: replay retry, slice the first seven events
    UI->>S: investigate the selected journal
    activate S
    S->>S: Reconstruct event order, amounts and IDs
    S->>R: Evaluate ordered observations
    activate R
    loop Each observed event
        R->>R: Check order and unique submission
        alt Link went down
            R->>R: Keep last progress checkpoint
        else Link restored
            R->>R: Resume tracking the original reference
        else A status arrived
            R->>R: Apply bridge and recovery rules
        end
    end
    R-->>S: retrying, poll, one submission
    deactivate R
    S->>S: Locate out_of_gas at event 7
    S->>S: Sum offline intervals and age last status
    S-->>UI: Report with no receipt
    deactivate S
    UI-->>Op: Follow the retry without a new signature
    Op->>UI: Audit report with qubi
    UI->>UI: SHA-256 of compact UTF-8 report
    UI->>A: POST /v1/incidents with the journal only
    Note over A,L: Server process · fresh request ID, no persistent keys
    A->>A: Check query, encoding, deadline and size
    alt Body is not acceptable
        A-->>UI: 400, 408, 413 or 415
    else Body passes
        A->>S: Restore synthetic history on server
        S->>R: Validate all supplied transitions
        R-->>S: Reject or return decision
        S-->>A: Validation result
        alt Inconsistent simulation
            A-->>UI: 422 with request ID
        else Valid journal
            A->>S: Recompute diagnosis and receipt
            S->>R: Inspect validated prefix
            R-->>S: Decision at selected step
            S-->>A: Canonical report
            alt Shared audit budget exhausted
                A-->>UI: 429 with Retry-After
                UI->>A: POST /v1/diagnose with the original journal
                A-->>UI: Plain report with the same digest
            else Audit admitted
                A->>Q: Create authority and recipient keys
                Q-->>A: ML-DSA-65 and ML-KEM-768 key pairs
                A->>Q: Sign one-item inventory
                Q-->>A: Owner approval and inventory commitment
                A->>Q: Seal report for one recipient
                Q-->>A: Batch, encoded bytes and digest
                A->>Q: Audit with the private recipient key
                Q-->>A: File and recipient coverage
                A->>Q: Open using accepted digest
                Q-->>A: Recovered report bytes
                A->>A: Require exact equality
                A->>Q: Change one body byte and retain the digest
                alt Unexpected acceptance or failed audit
                    A-->>UI: 503 without private data
                    UI->>A: POST /v1/diagnose with the original journal
                    A-->>UI: Plain report with the same digest
                else Original verified and altered copy rejected
                    Q-->>A: Modified batch refused
                    A-->>UI: 200, report, SHA-256, audit, request ID
                    UI->>UI: Match local report, digest, algorithms and sizes
                    alt Everything matches
                        UI-->>Op: Enable plain JSON download
                    else Report differs
                        UI-->>Op: Withhold download and show error
                    end
                end
            end
        end
    end
    A--)L: On finish, record operation, ID, status and duration
    opt Change step during a request
        Op->>UI: Select event 8
        UI->>UI: Cancel old request and clear prior audit
        UI->>S: Compute new report from eight events
        S-->>UI: Receipt with original failure at event 7
        UI-->>Op: Show the recovery, require a new audit
    end
```

The last optional branch shows an interruption that can occur while the HTTP request is pending. Cancelling a browser request does not retract events already received by the server. The replaced view can no longer display the earlier verification.

## 1. What survives a disconnect

The SDK creates a versioned journal containing `originChain`, `originTxHash`, `quoteId`, the scenario ID and one `submitted` event. Each simulated poll adds an observation. A lost connection pauses observation while the underlying transfer outcome remains unresolved.

```mermaid
sequenceDiagram
  autonumber
  participant User as Visitor
  participant UI as Browser
  participant Store as Local storage
  participant SDK as SDK and Rust
  User->>UI: Start mission
  UI->>SDK: Create one simulated submission
  SDK-->>UI: Journal with origin hash and quote ID
  UI->>Store: Save journal
  User->>UI: Kill connection
  UI->>Store: Append disconnect and save
  User->>UI: Reload
  Store-->>UI: Saved journal
  UI->>SDK: Restore and inspect
  SDK-->>UI: Disconnected, one submission
  User->>UI: Reconnect
  UI->>SDK: Resume the original transfer
  SDK-->>UI: Next observation under the same hash
```

On reload, [`restore`](../packages/sdk/src/journal.ts) reconstructs the named simulation and checks the saved identifiers, event order, timestamps and amounts. This rejects altered fixtures. A journal that exactly matches a public simulation can still be recreated by anyone.

The demo begins with a known origin reference. If a real client crashes before saving that reference, recovery requires additional evidence from the signer, application or chain. No timeout alone establishes whether a payment occurred.

## 2. How the engine decides

The [Rust interpreter](../programs/recovery/src/lib.rs) separates transport state from transfer progress. This diagram shows representative paths. A poll may repeat an observation or skip intermediate states. The [protocol](protocol.md) defines the full set of decisions and input limits.

```mermaid
stateDiagram-v2
  direction TB
  [*] --> idle
  idle --> tracking: one submission
  state "Tracking the original transfer" as tracking {
    [*] --> submitted
    submitted --> confirmed: origin receipt
    submitted --> reverted: origin reverted
    confirmed --> bridging: bridge pending
    bridging --> delivered: bridge filled
    bridging --> retrying: destination retry
    retrying --> delivered: bridge filled
    retrying --> failed: permanent failure
    failed --> [*]: contact support
    bridging --> support: unresolved xBridge
    support --> delivered: later fill
    support --> failed: permanent failure
    bridging --> refunding: refund pending
    refunding --> refunded: recovery evidence
    bridging --> retained: funds stayed on origin
    reverted --> [*]
    delivered --> [*]
    refunded --> [*]
    retained --> [*]
  }
  tracking --> disconnected: lose contact while pending
  disconnected --> tracking: restore the saved checkpoint
  tracking --> unknown: unknown outcome
  tracking --> review: incomplete recovery evidence
  unknown --> tracking: compatible observation
  review --> tracking: compatible evidence
  tracking --> [*]: terminal decision
```

The interpreter preserves the last established progress behind a disconnection, unknown result or review decision. Reconnecting restores that checkpoint. It never appends another submission. After a terminal outcome, a new event is invalid. Preserve contradictions separately for investigation.

| Evidence | Decision | Reason |
| --- | --- | --- |
| Origin receipt only | `confirmed` → `poll` | The source chain executed the transaction. Destination delivery remains unconfirmed. |
| `failure.status = failed` | `failed` → `support` | Stop polling. Share the latest provider reference (`zid`). Issue no receipt. |
| Stargate with manual recovery and a gas failure | `retrying` → `poll` | 0x handles the retry. A transaction hash can appear before delivery. |
| xBridge with manual recovery | `support` → `support` | A rejection can look identical to a pending retry. Recheck at five and fifteen seconds. Keep the support reference if the case remains open. |
| Unidentified bridge with manual recovery | `review` → `review` | Preserve the evidence without promising a retry. |
| `bridge_failed` with `refund_pending` | `refunding` → `poll` | The expected refund amount is provisional. |
| `refund_succeeded` with missing settlement data | `review` | Wait for the recovered asset, network and actual amount. |
| `refund_succeeded` with complete recovery data | `refunded` → `done` | Show the recovered asset. A WETH sale before bridging can return USDC on Base. |

For the underlying API behavior, see [0x status tracking](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/tracking-transaction-status) and [failure recovery](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery). See the [destination retry investigation](https://github.com/qubi-protocol/007x-backend/blob/main/docs/incident.md) for a worked example.

## 3. Where the code runs

The protocol repository builds the Rust interpreter once per release. Each consumer runs its own copy via the TypeScript SDK. Browser replay works locally. Comparing decisions and requesting an audit send the synthetic journal to the Express service.

```mermaid
flowchart TB
  subgraph Source["007x · Build and packaging"]
    Rust["Rust recovery rules"] --> Wasm["WebAssembly bindings"]
    Wasm --> Core["core.tgz"]
    SDK["TypeScript journals and receipts"] --> Lib["sdk.tgz"]
    Lib --> Bundle["Install both archives"]
    Core --> Bundle
  end
  subgraph Client["007x-frontend · Next.js 16"]
    Browser["Browser SDK"] <--> Store["Saved simulation"]
  end
  subgraph Service["007x-backend · Express"]
    Verify["Inspect or replay"] --> Node["Server SDK"]
    Audit["Audit a journal or incident report"] --> Node
    Node -->|Validated audit input| Crypto["qubi with generated keys"]
  end
  Bundle -.-> Browser
  Bundle -.-> Node
  Browser -->|Optional comparison| Verify
  Browser -->|Optional audit| Audit
  classDef package fill:#e7e7ff,stroke:#5655a9,color:#24205a
  classDef runtime fill:#d9f8ef,stroke:#08735d,color:#053d33
  class Core,Lib package
  class Browser,Node runtime
```

| Boundary | What crosses it |
| --- | --- |
| [Core bindings](../packages/core/src/wasm.ts) → Rust | An ordered array of events encoded as UTF-8 JSON. The module returns a decision or a rejection. It has no host imports. |
| [Browser](https://github.com/qubi-protocol/007x-frontend) → [API](https://github.com/qubi-protocol/007x-backend) | `POST /v1/inspect` accepts the journal and optionally a `step` query. `POST /v1/qubi` audits the whole reconstructed simulation. Both accept up to 64 KiB of UTF-8 JSON. |
| [CLI and MCP](tools.md) → SDK | The CLI reads standard input. MCP accepts inline JSON. Both evaluate the selected event prefix locally. |
| [Optional operator integration](../packages/sdk/src/observer.ts) → external services | `checkTransfer` compares a [0x status read](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status) with the origin RPC network ID and transaction receipt. Delivery additionally requires a matched bridge leg, destination receipt and token transfer log. The simulator never requires these credentials. |

A mismatched origin receipt and provider status lead to review unless the recovery has permanently failed, in which case the support decision remains terminal. Transport failures and malformed responses can raise errors. The operator supplies a trusted HTTPS RPC URL and a server-side 0x API key and owns polling, persistence and access control. An origin receipt alone cannot establish destination finality.

## 4. What the qubi audit verifies

[Run the audit](https://007x-frontend.vercel.app/#qubi) or use the [local Node.js adapter](qubi.md). Each run generates an owner key pair and a recipient key pair. The hosted service first validates and reconstructs the journal, then serializes it to compact JSON. The local adapter preserves the exact input bytes, including whitespace.

```mermaid
sequenceDiagram
  autonumber
  participant App as Journal service
  participant Owner as Owner
  participant Batch as qubi batch
  participant Audit as Auditor
  participant Reader as Recipient
  App->>Owner: Approved bytes and recipient public key
  Owner->>Batch: ML-DSA-65 signed inventory
  App->>Batch: Seal with ML-KEM-768 recipient recovery
  Batch-->>Audit: Encrypted delivery and expected digest
  Audit->>Audit: Check inventory, recipient and contents
  Audit-->>Reader: Accepted batch digest
  Batch-->>Reader: Original sealed bytes
  Reader->>Reader: Open and compare with approved bytes
  App->>Reader: Change one encrypted byte, keep accepted digest
  Reader-->>App: Reject altered batch
```

These roles share one process in the experiment. The auditor uses the recipient's private key and sees plaintext. [ML-DSA-65](https://csrc.nist.gov/pubs/fips/204/final) signs the inventory. [ML-KEM-768](https://nvlpubs.nist.gov/nistpubs/FIPS/NIST.FIPS.203.pdf) establishes a shared secret for recipient recovery. The protocol has no dependency on those keys for ordinary replay.

- **Reproducible journal.** The server's `sha256` covers the reconstructed JSON. Matching digests help compare runs. Anyone with the file can compute the same value.
- **Fresh encrypted delivery.** The `acceptedDigest` identifies a particular sealed batch. Fresh keys and randomness make this value change across audits of the same journal.
- **Evidence of the check.** The server derives `algorithms.signature` and `algorithms.encapsulation` from the generated keys and checks the expected pair. A successful hosted audit reports `verified: true` and `tamperRejected: true`. It demonstrates exact recovery and rejection of the specific changed copy. [Inspect the service implementation](https://github.com/qubi-protocol/007x-backend/blob/main/src/qubi.ts).

This research experiment provides no public zero-knowledge proof. A multi-party deployment would need independent identity checks, trusted key distribution, authenticated digest delivery, revocation and a freshness policy. The experiment cannot prove settlement, secure a wallet or change a blockchain's consensus rules.

## 5. Compare the evidence

From the built protocol checkout, compare a local decision with the hosted service using the same synthetic journal. The server validates the full journal before selecting the first three events. Both reports should have the same digest, one submission, a disconnected client and no receipt.

```sh
npm run --silent cli -- replay million --step 3 --json
npm run --silent cli -- replay million --journal | \
  curl --fail --silent --show-error --header 'Content-Type: application/json' \
  --data-binary @- 'https://007x-backend.vercel.app/v1/inspect?step=3'
```

For a read-only example, open [event 3](https://007x-backend.vercel.app/v1/replay/million?step=3) and [the complete replay](https://007x-backend.vercel.app/v1/replay/million). The service also exposes [health](https://007x-backend.vercel.app/health), [scenarios](https://007x-backend.vercel.app/v1/scenarios) and the [OpenAPI contract](https://007x-backend.vercel.app/openapi.json).

| Evidence | Reproducible check |
| --- | --- |
| [Rust state transitions](../programs/recovery/tests/journal.rs) | Duplicate submissions, reordered observations, incomplete refunds and terminal states |
| [Wasm parity](../scripts/verify-engine.mjs) | Two independent builds on one host plus comparison of decisions and errors with the embedded module |
| [SDK replay](../packages/sdk/test/journal.test.mjs) | Disconnect and restore at every polling boundary |
| [Provider reconciliation](../packages/sdk/test/observer.test.mjs) | Mocked network mismatches and failures |
| [qubi checks](../packages/qubi/test/qubi.test.mjs) | Changed ciphertext, different keys, altered trust data and substituted inventory |
| [HTTP checks](https://github.com/qubi-protocol/007x-backend/blob/main/test/http.test.mjs) | API response behavior and input validation |
| [Browser tests](https://github.com/qubi-protocol/007x-frontend/tree/main/tests) | Interactive recovery flows |

### Update both applications

After changing Rust, follow the [engine rebuild instructions](protocol.md#reproducing-the-engine). Run `npm test` and `npm run pack:sdk` in this repository. The [packaging script](../scripts/package-sdk.sh) produces `dist/core.tgz` and `dist/sdk.tgz`. Copy both archives into each application’s `vendor/` directory. Refresh the lockfile in each checkout, verify a clean install and run that application's tests. Review the archives and lockfile together.
