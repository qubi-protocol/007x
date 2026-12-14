# Investigate a stuck transfer

[Start the tour](https://007x-frontend.vercel.app/#tour) · [Open the incident desk](https://007x-frontend.vercel.app/#incident) · [Inspect the API](https://007x-backend.vercel.app/openapi.json)

## What would you tell the sender?

A sender is waiting for a simulated 250,000 USDC transfer from Base to Arbitrum. An interruption and a failed destination call appear in the same history. The right response changes as new evidence arrives.

| Point in time | What we can tell the sender | Evidence |
| --- | --- | --- |
| [Event 3](https://007x-backend.vercel.app/v1/replay/retry?step=3) | “We lost contact. We can look up your original transfer.” | The last status check showed an unconfirmed origin transaction. |
| [Event 7](https://007x-backend.vercel.app/v1/replay/retry?step=7) | “The destination ran out of gas. The service is retrying. You don’t need to sign again.” | The original transaction succeeded. The destination reported `out_of_gas`. There is no settlement receipt yet. |
| [Event 8](https://007x-backend.vercel.app/v1/replay/retry?step=8) | “The retry delivered 250,000 USDC to Arbitrum.” | A delivery receipt now includes the settled amount and destination hash. The diagnosis still points to event 7. |

```mermaid
sequenceDiagram
    autonumber
    actor Person as Sender
    participant UI as Incident desk
    participant Log as Recorded events
    participant Check as Recovery rules
    participant File as Report
    Person->>UI: Where is my transfer?
    UI->>Log: Read events up to the selected point
    Log-->>UI: One transfer and its observations
    UI->>Check: What do we know now?
    alt The connection dropped
        Check-->>UI: Look up the original transfer
    else The destination call failed
        Check-->>UI: A retry is pending
    else Funds reached the destination
        Check-->>UI: Return the settlement receipt
    end
    UI->>File: Record the finding and its evidence
    File-->>Person: Show the next action and submission count
```

## Reproduce the evidence

Build with Node.js 26 from the protocol checkout. The first two results below run locally. The last sends a synthetic journal to the hosted API.

```sh
npm ci --include=optional
npm run build
npm run --silent cli -- replay retry --step 7 --journal > retry.json
npm run --silent cli -- inspect --json < retry.json | jq '{diagnosis, metrics, reportSha256}'
npm run --silent qubi -- --incident < retry.json
curl -fsS https://007x-backend.vercel.app/v1/incidents \
  -H 'Content-Type: application/json' --data-binary @retry.json |
  jq '{requestId, sha256, finding: .report.diagnosis, audit}'
```

Compare the CLI’s `reportSha256` with the local qubi output and the server’s `sha256`. All three hash the same compact UTF-8 report using SHA-256. The batch digests should differ because each encrypted delivery uses fresh keys and randomness. To repeat the local check on a browser download, extract only the journal.

```sh
jq -c '.report.journal' 007x-retry-step-7-report.json | npm run --silent qubi -- --incident
```

## When an audit is unavailable

`POST /v1/diagnose` accepts the same journal and reconstructs the complete diagnosis without using the audit quota or loading the cryptographic adapter. If the audited request returns 429 or 503, the incident desk requests this plain result and verifies it against the local evidence before offering a download. The user can still see the cause at event seven after the receipt arrives at event eight. [Compare the recorded responses](https://github.com/qubi-protocol/007x-backend/blob/main/docs/diagnosis.json).

## Engineering decisions

- **Bound the time window.** The browser sends only events through the selected step. The SDK reconstructs the entire supplied journal and runs the Rust rules. A report for step 7 has no access to a later receipt. The scenario name alone cannot establish a failure.
- **Keep time sources separate.** At event 7 the scripted clock reads 12 seconds with 2 seconds offline and four status observations. Express request duration measures actual processing time. Neither value measures live bridge performance.
- **Correlate without retaining the payload.** Match the response’s request ID with the structured completion log. A successful incident request records the scenario, selected event count, state and diagnosis code. [Operator walkthrough](https://github.com/qubi-protocol/007x-backend/blob/main/docs/incident.md).
- **Contain expensive work.** Requests are limited to 64 KiB. Both cryptographic routes share 60 audit slots per rolling minute on a warm instance. The service returns 429 and a retry delay when the budget is full. A production rollout across replicas would need shared admission control.
- **Preserve the distinction between file integrity and truth.** The server signs and encrypts a rebuilt report. It can see the journal. Downloaded JSON is plaintext. The experiment cannot authenticate a real payment. The [public proof verifier](proof.md) operates on different, archived inputs.

See the [full sequence](architecture.md#inside-one-incident), [SDK implementation](../packages/sdk/src/incident.ts), [qubi integration](../packages/qubi/src/index.ts) and [coverage of every fixture prefix](../packages/sdk/test/incident.test.mjs).
