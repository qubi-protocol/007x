# Design review · Recovering a transfer after a lost confirmation

**Should the wallet ask the sender to sign again?** In [Second Chance](https://007x-frontend.vercel.app/#incident), the sender loses contact while moving a simulated 250,000 USDC from Base to Arbitrum. At step 7 the original transaction has succeeded and the destination call has run out of gas. A retry is underway. Asking for another signature could start a second transfer.

**Decision** — Resume tracking the original transfer. Tell the sender what happens next, let support see why, and show a receipt only when settlement evidence arrives. At step 8 the transfer is delivered. Support still needs step 7 to explain the delay.

## What ships today

| Owner | Contract | Reason |
| --- | --- | --- |
| Wallet developer | Use `decision.action` for controls, `diagnosis` for the explanation and `receipt` for settlement details. | A past failure can coexist with a successful delivery. Branching on the headline would leave the sender waiting. |
| SDK and protocol | The [SDK](../packages/sdk/src/incident.ts) rebuilds the selected history. [Rust](../programs/recovery/src/lib.rs) rejects a second submission within one journal. | Reloading and replaying are safe within that history. Separate wallets can still create separate transactions. |
| API | Accept a bounded simulation journal. Recompute the report and return a request ID, digest and audit result. | Support can reproduce a finding without a database of user activity. Reusing the SDK means a shared logic error could pass both checks. |

The public demo uses synthetic events throughout. It has no signer and broadcasts nothing.

## Follow one audit request

[Reproduce step 7](incidents.md#reproduce-the-evidence) or click **Audit report with qubi** in the [incident desk](https://007x-frontend.vercel.app/#incident).

```mermaid
sequenceDiagram
    autonumber
    actor Agent as Support engineer
    participant UI as Incident desk
    participant API as 007X API
    participant SDK as SDK and Rust
    participant Q as qubi
    participant Log as Request log
    Agent->>UI: Select step 7 and request an audit
    UI->>API: POST /v1/incidents with events 1 through 7
    API->>SDK: Validate and replay the supplied history
    SDK-->>API: Validated journal, report and digest
    alt Audit budget exhausted
        API-->>UI: 429 with Retry-After and request ID
        API->>Log: Record request ID, 429 and HTTP duration
        UI->>API: POST /v1/diagnose with the same journal
        API-->>UI: Plain diagnosis and digest
        UI-->>Agent: Offer a matching report without audit
    else Audit slot available
        API->>Q: Seal and reopen the report with fresh keys
        Q-->>API: Bytes match and a changed copy failed
        API-->>UI: 200 with report, SHA-256, audit and request ID
        API->>Log: Record request ID, 200, duration and finding
        UI->>UI: Compare local report, digest and audit fields
        alt All checks pass
            UI-->>Agent: Enable plaintext report download
        else Evidence differs
            UI-->>Agent: Show error and withhold download
        end
    end
```

The [qubi check](https://github.com/qubi-protocol/007x-backend/blob/main/src/qubi.ts) tests report integrity within one request. The server sees the data. Fresh keys establish no enduring signer identity or onchain finality.

## On call and at scale

**Today** — Match `X-Request-ID` to `requestId` in the [completion log](https://github.com/qubi-protocol/007x-backend/blob/main/src/index.ts). Expect `operation=incidents`, `scenario=retry`, `steps=7`, `state=retrying` and `diagnosis=destination_gas` on success. A 200 confirms API processing. Check the receipt separately. For a 500, look up `engine_error` by the same ID. For a 422, check the event order and identifiers before retrying. [Operator walkthrough](https://github.com/qubi-protocol/007x-backend/blob/main/docs/incident.md).

**Proposed service indicators** — Track p95 HTTP duration by operation and status, 5xx share of completed requests, and audit throttles per audit attempt. Add edge timeout counts and browser mismatch reports. A response-finish log misses abandoned requests and client-side failures. Journal time is simulated.

**Scaling decision** — Both audit routes share 60 slots per rolling minute per warm instance. Replicas multiply the allowance. Before offering a customer quota, enforce it across replicas and isolate cryptographic work from status reads. Keep local diagnosis usable during audit outages.

## Proposed change · Add a bridge

1. **Agree on evidence.** Ask the partner for redacted examples of delayed fills, reversals and partial refunds. Document chain IDs, token contracts, base units, finality rules, polling limits and the escalation contact. A quoted recovery amount alone cannot close a refund.
2. **Map the provider response.** Extend the server-side [read-only adapter](../packages/sdk/src/observer.ts) separately from the simulator. Compare the origin network and transaction receipt with provider status. Route disagreement to review. Require destination evidence under the new bridge’s finality rules before declaring delivery.
3. **Set release conditions.** Product and wallet teams agree on pending and review messages. Privacy and compliance reviewers define allowed identifiers, retention and export access. Give support and partner teams a sample response, known limits and an escalation path.
4. **Roll out gradually.** Replay old fixtures first. Compare the new adapter against partner examples before enabling one route. Disable that route on contradictory settlement evidence and keep existing transfers available for investigation.

## Pull request checks

- [ ] Do [Rust tests](../programs/recovery/tests/journal.rs) reject duplicate submission and [SDK tests](../packages/sdk/test/incident.test.mjs) keep future receipts out of earlier steps?
- [ ] Do [adapter tests](../packages/sdk/test/observer.test.mjs) cover wrong networks, unknown statuses and missing recovery amounts?
- [ ] Do [HTTP tests](https://github.com/qubi-protocol/007x-backend/blob/main/test/http.test.mjs) match the [contract](https://github.com/qubi-protocol/007x-backend/blob/main/src/openapi.ts), including error bodies and shared limits?
- [ ] Did both consumers receive the same [core and SDK builds](../scripts/package-sdk.sh)? Do [browser tests](https://github.com/qubi-protocol/007x-frontend/blob/main/tests/incident.spec.ts) reject a changed report and invalidate downloads after a step change?
