# 007X v0.1.3 · Engineering review

**A failure on someone else’s transfer now leaves yours open.** The wallet withholds the other sender’s support reference. If the transfer matches and the network is slow to confirm it, the wallet keeps the provider’s outcome and flags the disagreement separately.

**The same Rust engine ran in all three places.** The [protocol release](https://github.com/qubi-protocol/007x/releases/tag/v0.1.3), [browser](https://007x-frontend.vercel.app/drew#release) and [API](https://007x-backend.vercel.app/health) agreed on SHA-256 `a25c67e97571d221524e13eb0678cceff0a10555593d801ccedf459ee203360e`. Both deployed revisions and the two hashes are in the [production record](evidence/v013/deployed.json#L1-L21).

[Try the two-click walkthrough](https://007x-frontend.vercel.app/drew) · [Open all ten wallet cases](https://007x-frontend.vercel.app/recovery) · [Follow an actual payment](evm-transfer.md) · [View the organization](https://github.com/qubi-protocol)

## Seven checks

The recovery desk simulates transfers. The browser calls a deployed API, and the optional audit runs real cryptography on the simulated report. The historical payment below is a separate read-only investigation.

| Check and outcome | Change and independent evidence | Reproduce |
| --- | --- | --- |
| **1 · Transfer identity — Passed** | [SDK change](https://github.com/qubi-protocol/007x/commit/7741a2cd3fd554847dcc569802d8bd98dd3b8842) · [Wrong transfer, lagging RPC, origin status and uint256 tests](https://github.com/qubi-protocol/007x/blob/7741a2cd3fd554847dcc569802d8bd98dd3b8842/packages/sdk/test/observer.test.mjs#L81-L154) · [Protocol CI](https://github.com/qubi-protocol/007x/actions/runs/49348630484/job/151863386252) · [Wallet rejection test](https://github.com/qubi-protocol/007x-frontend/blob/9d82198d2ae4f68cee5e9203cf7c8a9013990a01/tests/recovery.spec.ts#L174) | In the protocol, run `npm run sdk` then `node --test packages/sdk/test/observer.test.mjs`. [Decision rules](sdk.md#bind-the-transfer-before-interpreting-a-failure) |
| **2 · Signed Rust engine — Passed** | [Release source](https://github.com/qubi-protocol/007x/commit/7741a2cd3fd554847dcc569802d8bd98dd3b8842) · [Signing job](https://github.com/qubi-protocol/007x/actions/runs/49346410220) · [Protocol CI](https://github.com/qubi-protocol/007x/actions/runs/49348630484/job/151863386252) · [API CI](https://github.com/qubi-protocol/007x-backend/actions/runs/49347257406/job/151858431982) · [Browser CI](https://github.com/qubi-protocol/007x-frontend/actions/runs/49347858880/job/151860598162) · [Live comparison](https://github.com/qubi-protocol/007x-frontend/actions/runs/49348138924/job/151861643643) | In the protocol, run `node scripts/check-tag.mjs v0.1.3`. [Rebuild on the pinned runner](release.md) |
| **3 · Independent diagnosis — Passed** | [Backend change](https://github.com/qubi-protocol/007x-backend/commit/993cb17ae1c874a4a867b4775f661136431a546a) · [HTTP 429 and 503 tests](https://github.com/qubi-protocol/007x-backend/blob/993cb17ae1c874a4a867b4775f661136431a546a/test/http.test.mjs#L108) · [Recorded pairs](https://github.com/qubi-protocol/007x-backend/blob/993cb17ae1c874a4a867b4775f661136431a546a/docs/diagnosis.json) · [Backend CI](https://github.com/qubi-protocol/007x-backend/actions/runs/49347257406/job/151858431982) · [Live incident desk](https://007x-frontend.vercel.app/#incident) | In the backend, run `npm run build` then `node scripts/check-diagnosis.mjs`. [Plain diagnosis after throttling](evidence/v013/staging-repeat.json#L24) |
| **4 · Real EVM payment — Passed** | [Historical verifier](https://github.com/qubi-protocol/007x/commit/7d7beb97aefa931f7e8601d9d512ca71631fb22f) · [Tests](../packages/sdk/test/history.test.mjs) · [CI](https://github.com/qubi-protocol/007x/actions/runs/49348630484/job/151863386252) · [Live RPC result](evidence/v013/transfer.json) | In the protocol, run `node scripts/verify-transfer.mjs`. [Decode and compare the payment](evm-transfer.md) |
| **5 · xBridge tracking — Passed** | [Wallet change](https://github.com/qubi-protocol/007x-frontend/commit/9d82198d2ae4f68cee5e9203cf7c8a9013990a01) · [Three later outcomes and a foreign failure](https://github.com/qubi-protocol/007x-frontend/blob/9d82198d2ae4f68cee5e9203cf7c8a9013990a01/tests/recovery.spec.ts#L138) · [Browser CI](https://github.com/qubi-protocol/007x-frontend/actions/runs/49347858880/job/151860598162) · [Try xBridge](https://007x-frontend.vercel.app/recovery?case=xbridge) | In the frontend, run `npm run build` then `npm run test:e2e -- tests/recovery.spec.ts`. The wallet rechecks after 5 seconds and again 10 seconds later. It preserves one submission, retains support details if unresolved, and stops on a terminal result. |
| **6 · Deployment and staging — Passed on repeat** | [Deployment automation](https://github.com/qubi-protocol/007x-frontend/commit/9d82198d2ae4f68cee5e9203cf7c8a9013990a01) · [Live test](https://github.com/qubi-protocol/007x-frontend/actions/runs/49348138924/job/151861643643) · [Downloaded report and ten cases](evidence/v013/deployed.json) · [First run with one error](evidence/v013/staging-first.json) · [Repeat](evidence/v013/staging-repeat.json) | In the protocol, run `node scripts/check-evidence.mjs`. To repeat the live test, use the command below. [Staging procedure and targets](https://github.com/qubi-protocol/007x-backend/blob/993cb17ae1c874a4a867b4775f661136431a546a/docs/staging.md) |
| **7 · Archived qubi proofs — Passed** | [Backend change](https://github.com/qubi-protocol/007x-backend/commit/993cb17ae1c874a4a867b4775f661136431a546a) · [Native verifier CI](https://github.com/qubi-protocol/007x-backend/actions/runs/49347257406/job/151858431444) · [CI output](evidence/v013/v14-result.json) · [Live archive endpoint](https://007x-backend.vercel.app/v1/proofs/v14) | In the backend, run `node scripts/replay-proof.mjs`. It checks both original statements and rejects both alternatives. The archive carries `incidentReportSha256: null`. |

The protocol, API and frontend suites ran **167 tests** across the referenced revisions. The protocol ran 84 workspace and native tests plus two release tests. The API ran 26 tests. The frontend ran 54 desktop and mobile tests plus one release mismatch test. The native proof run, deployment check and staging traffic are separate.

## Read the payment in plain English

A sender authorized the bridge to spend 8.78 USDC and then deposited that amount on Base. The deposit named a recipient and specified **8.773803 USDC** for delivery on Arbitrum. The recipient’s token transfer matched those instructions. The smaller amount was already in the original call. The records do not establish that 0x routed the payment.

[1 · Base approval](https://basescan.org/tx/0x74b46b366da887384e37df6fb88f6b7d1f173fd7176bd902c73d09cf29b6d7ca) · [2 · Base deposit](https://basescan.org/tx/0x6dd38bdfa38b2dd71f45df8137249c728fc3c2f0c3a14b5ad540aa7af3e2596b) · [3 · Arbitrum delivery](https://arbiscan.io/tx/0xfa2217c8a617b8f564c0c0c8e7b405baf6939421cf97b5f90760851c61c7ed7c) · [Across record](https://app.across.to/api/deposit/status?depositId=6551136&originChainId=8453)

## How to repeat the checks

Use Node.js 26 and run `npm ci` in each checkout you use. Rust tests use Rust 1.96.0. Install Chromium for Playwright with `npx playwright install chromium`. The signed release check needs GitHub CLI with attestation support. The three commands below use the protocol checkout.

```sh
node scripts/check-tag.mjs v0.1.3
node scripts/verify-transfer.mjs
node scripts/check-evidence.mjs
```

The [paired deployment command](https://github.com/qubi-protocol/007x-frontend/blob/9d82198d2ae4f68cee5e9203cf7c8a9013990a01/scripts/deploy-pair.mjs) checks the two app revisions and packages, deploys the API and wallet via Vercel CLI, then dispatches [the production workflow](https://github.com/qubi-protocol/007x-frontend/blob/9d82198d2ae4f68cee5e9203cf7c8a9013990a01/.github/workflows/deployed.yml). To run only the browser check, use the frontend checkout at [the deployed revision](https://github.com/qubi-protocol/007x-frontend/tree/9d82198d2ae4f68cee5e9203cf7c8a9013990a01). It makes one real audit request and checks its download against a fresh plain diagnosis. A later deployment will cause these pinned revision checks to fail.

```sh
node scripts/check-recovery.mjs --frontend-revision 9d82198d2ae4f68cee5e9203cf7c8a9013990a01 --backend-revision 993cb17ae1c874a4a867b4775f661136431a546a
```

The recorded audit request was `5ce5dd8b-4225-47d2-bd83-20676e2e4d08`. Plain diagnosis request `485d9b54-b1ca-4e3a-a22e-c78a03fed478` returned the same report. Its SHA-256 was `19d71ea313246df87acac559d26b585e5c9b176e4cb0acedfb4cb13f1fc0c7d7`. The diagnosis locates the gas failure at event 7 even after delivery at event 8. The live audit signs and seals this report using fresh keys. The separate V14 verifier makes no claim about the payment or the incident.

## What happened under load

Two bounded measurements used the same protected Vercel preview in `iad1` on 15 December 2026 in Bangkok. The raw records use UTC. The [targets](https://github.com/qubi-protocol/007x-backend/blob/993cb17ae1c874a4a867b4775f661136431a546a/docs/staging.md) preceded both runs. Client elapsed time includes the network and response body. A health check ran first. There was no route warm-up. Instance reuse and cold starts were not independently measurable.

| Route | Requests per run · concurrency | p95 target | First p95 | Repeat p50 / p95 | Unexpected errors, first / repeat |
| --- | --- | ---: | ---: | ---: | ---: |
| Replay | 20 · 3 | 1,000 ms | 639.26 ms | 282.34 / 384.45 ms | 1 of 20 (5%) / 0 |
| Plain diagnosis | 20 · 3 | 1,000 ms | 326.88 ms | 311.41 / 357.62 ms | 0 / 0 |
| Report audit | 10 · 2 | 2,000 ms | 333.18 ms | 317.41 / 335.74 ms | 0 / 0 |
| Diagnosis during audit pressure | 20 · 3 | 1,000 ms | 350.53 ms | 299.02 / 379.09 ms | 0 / 0 |
| Concurrent audit probes | 8 · 2 | 2,000 ms | 342.75 ms | 293.19 / 365.95 ms | 0 / 0 |

The first replay request failed at the transport layer before an HTTP status arrived. Its cause was not established. The first run missed the zero-error target. The repeat used the same code, targets and concurrency after quota reset. The table reports successful calls. Both records include all samples, including errors and throttles.

The preview audit allowance was ten per instance per minute. Two of eight probes in the first run and one of eight in the repeat returned HTTP 429. Each recorded throttle included a retry delay. All 40 diagnoses under pressure succeeded, including a request issued after each observed throttle. The report digest matched the sealed report in both runs. This is a small preview experiment with per-instance quotas. It cannot establish production capacity or a fleet-wide rate limit.
