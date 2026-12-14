# Should I send it again?

> Archived review of the previous release. The current [SDK](sdk.md#keep-checking-while-the-sender-contacts-support) continues observing unresolved xBridge transfers. To repeat this historical deployment check, use the linked frontend commit and its captured responses. For current deployments, use the [release guide](release.md).

**No.** The retry failed permanently. The wallet stops tracking, keeps the original submission and gives the sender a reference to copy for support.

> Recovery failed. Do not send again. Contact 0x support. Reference (zid) sim-007x-arb-01.

[Open this case](https://007x-frontend.vercel.app/recovery) · [Read its API response](https://007x-backend.vercel.app/v1/recovery/failed) · [Try the successful retry](https://007x-frontend.vercel.app/drew) · [Explore qubi-protocol](https://github.com/qubi-protocol)

These are simulated transfers. The browser and API are deployed on Vercel. The bridge messages and blockchain responses come from controlled examples. No funds moved.

## 1. What changed when recovery failed

Previously, the SDK returned `review` for both permanent failure and a refund with a missing amount. The old API had no page for this case. A request to `GET /v1/recovery/failed` returned [HTTP 404 with `NOT_FOUND`](evidence/recovery-before.json#L5). The old wallet had no permanent-failure screen.

The same URL now returns [HTTP 200](evidence/recovery-after.json#L29). Here are the fields a wallet needs to decide what to do.

```json
{
  "decision": {
    "state": "failed",
    "action": "support",
    "terminal": true,
    "submissions": 1,
    "reason": "Recovery failed. Do not send again. Contact 0x support.",
    "zid": "sim-007x-arb-01",
    "bridge": "arbitrum_bridge"
  },
  "polling": false,
  "receipt": null,
  "walletText": "Recovery failed. Do not send again. Contact 0x support. Reference (zid) sim-007x-arb-01."
}
```

The [0x recovery guide](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery) treats `failure.status = failed` as terminal. The wallet displays the latest [provider reference](https://docs.0x.org/api-reference/cross-chain-ap-is/cross-chain/cross-chain-get-status.md) (`zid`). It preserves the previous reference if a later response omits it. The API’s `requestId` tracks a single HTTP request.

**Reading the comparisons.** Each row links to the wallet and its live JSON. The older API lacked the ten-case route, so the “Before” links show the [previous SDK](https://github.com/qubi-protocol/007x/tree/5f2a2e69888cb5ae9f4eb4b1cff15cb4215dec63) running equivalent inputs. The earlier text is the SDK’s reason. The original two wallet screens and their captured HTTP responses appear below. Each new case has one submission. An open case can accept more evidence. Only `poll` calls for automatic checks.

| Open a case | Earlier SDK decision and reason | Current API decision and exact wallet text |
| --- | --- | --- |
| [Recovery failed](https://007x-frontend.vercel.app/recovery?case=failed) · [API](https://007x-backend.vercel.app/v1/recovery/failed) | [Before](evidence/recovery-before.json#L153) · `review` / `review` · open<br>“Recovery evidence is incomplete. Review the transfer before taking action.” | [After](evidence/recovery-after.json#L29) · `failed` / `support` · closed · no receipt<br>“Recovery failed. Do not send again. Contact 0x support. Reference (zid) sim-007x-arb-01.” |
| [Incomplete refund](https://007x-frontend.vercel.app/recovery?case=refund-incomplete) · [API](https://007x-backend.vercel.app/v1/recovery/refund-incomplete) | [Before](evidence/recovery-before.json#L191) · `review` / `review` · open<br>“Recovery evidence is incomplete. Review the transfer before taking action.” | [After](evidence/recovery-after.json#L52) · `review` / `review` · open · no receipt<br>“Do not send again. Recovery evidence is incomplete. Review the transfer before taking action.” |

## 2. When can the wallet promise a retry?

The same `manual_action_required` status can mean different things. The [documented Stargate example and xBridge exception](https://docs.0x.org/cross-chain/cross-chain-api/key-concepts/handling-failures-and-recovery#recovery-behavior-by-bridge) explain why the bridge and reason matter. A rejected xBridge message can retain that status. Since the response alone cannot establish rejection, 007X directs the sender to support and leaves the case open. Without bridge identity the wallet asks for review.

| Open a case | Earlier SDK decision and reason | Current API decision and exact wallet text |
| --- | --- | --- |
| [Stargate retry](https://007x-frontend.vercel.app/recovery?case=stargate) · [API](https://007x-backend.vercel.app/v1/recovery/stargate) | [Before](evidence/recovery-before.json#L222) · `retrying` / `poll` · open<br>“0x is retrying delivery. No signature needed.” | [After](evidence/recovery-after.json#L75) · `retrying` / `poll` · open · no receipt<br>“0x is retrying delivery. Do not send again. No signature needed.” |
| [xBridge message](https://007x-frontend.vercel.app/recovery?case=xbridge) · [API](https://007x-backend.vercel.app/v1/recovery/xbridge) | [Before](evidence/recovery-before.json#L248) · `retrying` / `poll` · open<br>“0x is retrying delivery. No signature needed.” | [After](evidence/recovery-after.json#L97) · `support` / `support` · open · no receipt<br>“A retry is not confirmed. Do not send again. Contact 0x support. Reference (zid) sim-007x-xbridge-02.” |
| [Unknown bridge](https://007x-frontend.vercel.app/recovery?case=ambiguous) · [API](https://007x-backend.vercel.app/v1/recovery/ambiguous) | [Before](evidence/recovery-before.json#L275) · `retrying` / `poll` · open<br>“0x is retrying delivery. No signature needed.” | [After](evidence/recovery-after.json#L120) · `review` / `review` · open · no receipt<br>“Do not send again. Recovery evidence is incomplete. Review the transfer before taking action.” |
| [Successful retry](https://007x-frontend.vercel.app/recovery?case=delivered) · [API](https://007x-backend.vercel.app/v1/recovery/delivered) | [Before](evidence/recovery-before.json#L300) · `delivered` / `done` · closed<br>“The bridge reports delivery to the destination.” | [After](evidence/recovery-after.json#L142) · `delivered` / `done` · closed · receipt `…b703`<br>“The bridge reports delivery to the destination.” |

### Original two-click walkthrough

Open [the walkthrough](https://007x-frontend.vercel.app/drew), choose **Reconnect**, then **Check retry**. The sender submitted once. The receipt appears on the second click. **Check with API** compares the selected journal with the deployed service.

| Click | Earlier wallet | Current wallet | HTTP response before and after |
| --- | --- | --- | --- |
| Reconnect | “No. Base confirmed your payment. The last step hit its limit. 0x is trying it again.” | “No. The Stargate call on Arbitrum ran out of gas. 0x is retrying it. No new signature is needed.” | [Before](evidence/recovery-before.json#L12) · [After](evidence/replay-after.json#L2) · [Live step 7](https://007x-backend.vercel.app/v1/replay/retry?step=7). Both return `retrying` and no receipt. |
| Check retry | “The money arrived. The tracking number stayed the same. You paid once.” | “The money arrived. The tracking number stayed the same. You paid once.” | [Before](evidence/recovery-before.json#L75) · [After](evidence/replay-after.json#L71) · [Live step 8](https://007x-backend.vercel.app/v1/replay/retry?step=8). Both return `delivered` and a simulated 250,000 USDC receipt. |

Compare the [previous wallet](https://github.com/qubi-protocol/007x-frontend/blob/980a3f76acc544cc19bd2e89edd5af58525a9ee2/app/drew/Recovery.tsx#L11) with the [released wallet](https://github.com/qubi-protocol/007x-frontend/blob/4cc9553ea767e6aec4b48861612da041fc240563/app/drew/Recovery.tsx#L11). The original walkthrough replays a fixed journal. The next cases exercise a separate destination receipt check.

## 3. Which transaction settled the bridge?

In the old SDK, [origin, bridge, swap](evidence/recovery-before.json#L316) selected the swap (`…c703`). [Reversing the array](evidence/recovery-before.json#L584) selected the bridge (`…b703`). Both transactions are on Arbitrum. Checking the network alone would still accept the wrong payment.

The [new matcher](https://github.com/qubi-protocol/007x/blob/28dca282b55ffe5da1e542c32c58dfad21781c2a/packages/sdk/src/observer.ts#L236) locates the bridge step linking the original submission to the expected chain. It checks the bridge, output token and unique transaction hashes. It then compares a separate destination RPC receipt and ERC-20 transfer log with the intended recipient and settled amount. Both orders now select `…b703`. Missing, ambiguous or contradictory evidence leaves the case open.

| Open a case | Earlier SDK decision and reason | Current API decision and exact wallet text |
| --- | --- | --- |
| [Matched bridge leg](https://007x-frontend.vercel.app/recovery?case=destination) · [API](https://007x-backend.vercel.app/v1/recovery/destination) | [Before](evidence/recovery-before.json#L316) · `delivered` / `done` · closed · selected `…c703`<br>“The bridge reports delivery to the destination.” | [After](evidence/recovery-after.json#L170) · `delivered` / `done` · closed · receipt `…b703`<br>“Destination RPC receipt and ERC-20 Transfer match the bridge report at this block.” |
| [Unrelated swap](https://007x-frontend.vercel.app/recovery?case=unrelated) · [API](https://007x-backend.vercel.app/v1/recovery/unrelated) | [Before](evidence/recovery-before.json#L385) · `delivered` / `done` · closed · selected `…c703`<br>“The bridge reports delivery to the destination.” | [After](evidence/recovery-after.json#L199) · `review` / `review` · open · no receipt<br>“Do not send again. Missing, conflicting or ambiguous bridge transaction hashes.” |
| [Wrong recipient](https://007x-frontend.vercel.app/recovery?case=contradictory) · [API](https://007x-backend.vercel.app/v1/recovery/contradictory) | [Before](evidence/recovery-before.json#L446) · `delivered` / `done` · closed · selected `…c703`<br>“The bridge reports delivery to the destination.” | [After](evidence/recovery-after.json#L222) · `review` / `review` · open · no receipt<br>“Do not send again. No Transfer from the expected token to the intended recipient.” |
| [Provider report only](https://007x-frontend.vercel.app/recovery?case=provider-only) · [API](https://007x-backend.vercel.app/v1/recovery/provider-only) | [Before](evidence/recovery-before.json#L515) · `delivered` / `done` · closed · selected `…c703`<br>“The bridge reports delivery to the destination.” | [After](evidence/recovery-after.json#L245) · `review` / `review` · open · no receipt<br>“Do not send again. 0x reports a fill. The destination RPC has not been checked.” |

The old observer did not read destination logs, so the wrong-recipient case previously used only the provider’s input. The new simulation supplies a separate receipt for that check. A match describes evidence at one block. It does not establish chain finality or the recipient’s net balance. See [the evidence requirements and limits](sdk.md#interpreting-destination-evidence).

## Reproduce the review

| Component | Commit | CI | Regression coverage | Test executions |
| --- | --- | --- | --- | ---: |
| Protocol and SDK | [`28dca28`](https://github.com/qubi-protocol/007x/commit/28dca282b55ffe5da1e542c32c58dfad21781c2a) | [Run 8](https://github.com/qubi-protocol/007x/actions/runs/49339999768) | [Rust](https://github.com/qubi-protocol/007x/blob/28dca282b55ffe5da1e542c32c58dfad21781c2a/programs/recovery/tests/journal.rs#L178) · [Wallet advice](https://github.com/qubi-protocol/007x/blob/28dca282b55ffe5da1e542c32c58dfad21781c2a/packages/sdk/test/recovery.test.mjs#L11) · [Observer](https://github.com/qubi-protocol/007x/blob/28dca282b55ffe5da1e542c32c58dfad21781c2a/packages/sdk/test/observer.test.mjs#L78) | 73 |
| Express API | [`d85504b`](https://github.com/qubi-protocol/007x-backend/commit/d85504b214acca2a5990222630a3208986f45265) | [Run 7](https://github.com/qubi-protocol/007x-backend/actions/runs/49340308879) | [HTTP contract](https://github.com/qubi-protocol/007x-backend/blob/d85504b214acca2a5990222630a3208986f45265/test/http.test.mjs#L276) · [Case inputs](https://github.com/qubi-protocol/007x-backend/blob/d85504b214acca2a5990222630a3208986f45265/src/recovery.ts) | 17 |
| Wallet | [`4cc9553`](https://github.com/qubi-protocol/007x-frontend/commit/4cc9553ea767e6aec4b48861612da041fc240563) | [Run 8](https://github.com/qubi-protocol/007x-frontend/actions/runs/49340353128) | [Desktop and mobile](https://github.com/qubi-protocol/007x-frontend/blob/4cc9553ea767e6aec4b48861612da041fc240563/tests/recovery.spec.ts#L69) · [Deployed check](https://github.com/qubi-protocol/007x-frontend/blob/4cc9553ea767e6aec4b48861612da041fc240563/scripts/check-recovery.mjs) | 38 |

The three suites ran 128 tests in total. The [release record](evidence/recovery-after.json) captures ten browser responses and the two-click walkthrough. The production check used the real frontend and backend with no browser request interception. The release operator supplied the source revisions to the check. They are recorded separately from the API responses.

**Replay the archived evidence offline.** In the protocol checkout, use Node.js 22 or later. Once the dependencies are installed the [comparison script](evidence/reproduce.mjs) needs no network access. It verifies the digests, replays the failure events and compares both transaction orders with fixed synthetic destination logs.

```sh
npm ci
npm run sdk
node docs/evidence/reproduce.mjs
```

**Check the current deployment.** Run these commands in the [frontend checkout](https://github.com/qubi-protocol/007x-frontend/tree/4cc9553ea767e6aec4b48861612da041fc240563). The check reads the live URLs. Use the revision flags only when you know which builds are deployed. The [archived run](evidence/recovery-after.json#L1) records this release’s revisions.

```sh
npm ci
npx playwright install chromium
node scripts/check-recovery.mjs
```

For the permanent failure, the release check recorded request `bcc72bb8-3642-461d-aed8-0f4261a1a07c` and SHA-256 `b115c9f5bced9127c970c1a86569cbaef0e7e2c640707e771a611a74c21b95dc`. New requests receive fresh IDs. The same decision, wallet text, evidence and receipt produce the same digest. For the [two-click check](evidence/recovery-after.json#L9), the digest covers the submitted journal.

[Earlier responses and SDK inputs](evidence/recovery-before.json) · [New walkthrough responses](evidence/replay-after.json) · [New wallet and API responses](evidence/recovery-after.json)
