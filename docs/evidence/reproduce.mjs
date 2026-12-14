// Run with the SDK built at this release. No network or wallet is required.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { evaluate, matchDestination, receipt, replay, walletGuidance } from '@qubi-protocol/007x'

const read = async name => JSON.parse(await readFile(new URL(name, import.meta.url), 'utf8'))
const { previousSdk: before, liveHttp } = await read('recovery-before.json')
const { recovery } = await read('recovery-after.json')
const steps = await read('replay-after.json')
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const cases = new Map()
for (const { response: { requestId, mode, sha256, ...sample } } of recovery) {
  assert.equal(mode, 'simulation')
  assert.ok(requestId)
  assert.equal(hash(sample), sha256)
  assert.equal(sample.decision.submissions, 1)
  assert.equal(sample.walletText, walletGuidance(sample.decision))
  assert.equal(sample.polling, sample.decision.action === 'poll')
  if (sample.decision.state !== 'delivered') assert.equal(sample.receipt, null)
  cases.set(sample.id, sample)
}
assert.equal(cases.size, 10)

for (const id of ['failed', 'refund-incomplete', 'stargate', 'xbridge', 'ambiguous']) {
  const prior = before[id]
  const updated = evaluate(prior.events)
  const current = cases.get(id)
  assert.equal(current.decision.state, updated.state)
  assert.equal(current.decision.action, updated.action)
  assert.equal(current.decision.terminal, updated.terminal)
  if (updated.zid) assert.equal(current.decision.zid, updated.zid)
  assert.equal(current.walletText, walletGuidance(updated))
  console.log(id, prior.decision.state, '→', updated.state, current.walletText)
}
for (const key of ['step7', 'step8']) {
  const { body } = steps[key]
  assert.equal(hash(body.journal), body.sha256)
  assert.equal(body.decision.state, liveHttp[key].decision.state)
  assert.deepEqual(evaluate(body.journal.events), body.decision)
  assert.deepEqual(receipt(body.journal), body.receipt)
  assert.deepEqual(body.decision, cases.get(key === 'step7' ? 'stargate' : 'delivered').decision)
}
assert.deepEqual(receipt(replay('retry')), cases.get('delivered').receipt)
console.log('Two clicks, one submission, 250,000 simulated USDC delivered')

// Use the archived arrays in both orders. Build the separate synthetic RPC
// input from fixed expectations, without picking a hash from either array.
const ref = liveHttp.step8.journal
const expected = { chainId: 42161, bridge: 'stargate', recipient: '0x' + 'cd'.repeat(20), token: '0x' + 'ab'.repeat(20) }
const bridgeHash = '0x' + 'b703'.repeat(16)
const swapHash = '0x' + 'c703'.repeat(16)
const rpc = recipient => ({
  chainId: '0xa4b1',
  receipt: {
    status: '0x1', transactionHash: bridgeHash, blockNumber: '0x1',
    logs: [{
      address: expected.token,
      topics: [
        '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
        '0x' + '00'.repeat(12) + '11'.repeat(20),
        '0x' + recipient.slice(2).padStart(64, '0'),
      ],
      data: '0x' + (250000000000n).toString(16).padStart(64, '0'),
    }],
  },
})
assert.equal(before.destination.observation.txHash, swapHash)
assert.equal(before.reordered.observation.txHash, bridgeHash)
const match = (id, node) => matchDestination(ref, expected, before[id].input, node)
const proof = rpc(expected.recipient)
const matched = match('destination', proof)
assert.equal(matched.status, 'matched')
assert.equal(matched.txHash, bridgeHash)
assert.deepEqual(match('reordered', proof), matched)
assert.equal(cases.get('destination').receipt.txHash, matched.txHash)
assert.equal(match('unrelated', proof).status, 'review')
assert.equal(match('contradictory', rpc('0x' + 'ef'.repeat(20))).status, 'review')
assert.equal(match('provider-only').status, 'provider_only')
for (const id of ['unrelated', 'contradictory', 'provider-only']) {
  assert.equal(cases.get(id).decision.state, 'review')
  assert.equal(cases.get(id).receipt, null)
}
console.log('Both orders select the bridge. Swap only, wrong recipient and provider only yield no receipt.')
