import test from 'node:test'
import assert from 'node:assert/strict'
import { readStatus, reconcileOrigin, checkTransfer } from '../dist/index.js'

const ref = { originChain: 8453, originTxHash: '0x' + '01'.repeat(32), quoteId: 'q-0001' }
const transactions = [
  { txHash: ref.originTxHash, chainId: ref.originChain },
  { txHash: '0x' + '02'.repeat(32), chainId: 42161 },
]
const fill = {
  status: 'bridge_filled', transactions, zid: 'request-id', failure: null,
  steps: [{ type: 'bridge', settledBuyAmount: '99999999999999999991' }],
}
const receipt = { transactionHash: ref.originTxHash, blockNumber: '0x34255', status: '0x1' }

function fake({ chain = '0x2105', rx = receipt, data = fill } = {}) {
  const calls = []
  return {
    calls, apiKey: 'demo-only', rpcUrl: 'https://rpc.invalid/',
    async fetch(url, init) {
      assert.equal(init.redirect, 'error')
      if (init.method === 'GET') {
        assert.equal(url.origin, 'https://api.0x.org')
        assert.equal(url.pathname, '/cross-chain/status')
        assert.deepEqual(Object.fromEntries(url.searchParams), { ...ref, originChain: '8453' })
        assert.equal(init.headers['0x-api-key'], 'demo-only')
        calls.push('status')
        return Response.json(data)
      }
      assert.equal(init.method, 'POST')
      assert.equal(url.href, 'https://rpc.invalid/')
      assert.equal(init.headers['0x-api-key'], undefined)
      const { method, id, params } = JSON.parse(init.body)
      assert.ok(['eth_getTransactionReceipt', 'eth_chainId'].includes(method))
      assert.deepEqual(params, method === 'eth_chainId' ? [] : [ref.originTxHash])
      calls.push(method)
      return Response.json({ jsonrpc: '2.0', id, result: method === 'eth_chainId' ? chain : rx })
    },
  }
}

test('confirmed origin and 0x delivery reconcile with three read-only requests', async () => {
  const options = fake()
  const { decision, origin, observation } = await checkTransfer(ref, options)
  assert.deepEqual(options.calls, ['status', 'eth_chainId', 'eth_getTransactionReceipt'])
  assert.deepEqual(origin, { status: 'confirmed', blockNumber: '0x34255' })
  assert.equal(observation.txHash, transactions[1].txHash)
  assert.equal(observation.settledBuyAmount, '99999999999999999991')
  assert.equal(decision.state, 'delivered')
})

test('a missing receipt or contradictory origin status requires review', async () => {
  for (const rx of [null, { ...receipt, status: '0x0' }]) {
    const { decision } = await checkTransfer(ref, fake({ rx }))
    assert.equal(decision.action, 'review')
    assert.equal(decision.terminal, false)
  }
  const { decision } = await checkTransfer(ref, fake({
    rx: { ...receipt, status: '0x0' }, data: { status: 'origin_tx_reverted', transactions },
  }))
  assert.equal(decision.state, 'reverted')
})

test('refund remains unresolved without recovered amount, and recovery uses actual base units', async () => {
  const recovery = { chainId: 8453, token: '0x' + '22'.repeat(20), amount: '250', settledAmount: null }
  const refundTx = { chainId: 8453, txHash: '0x' + '03'.repeat(32) }
  const data = { status: 'bridge_failed', transactions,
    failure: { status: 'refund_succeeded', transactions: [refundTx], recovery } }
  const opts = fake({ data })
  assert.equal((await checkTransfer(ref, opts)).decision.action, 'review')
  recovery.settledAmount = '249'
  const { observation, decision } = await checkTransfer(ref, opts)
  assert.equal(decision.state, 'refunded')
  assert.equal(observation.failure.recovery.settledAmount, '249')
  assert.equal(observation.txHash, refundTx.txHash)
})

test('provider errors, malformed status and unrelated receipts fail closed', async () => {
  const wrongChain = fake({ chain: '0x1' })
  await assert.rejects(reconcileOrigin(ref, wrongChain), /network/)
  assert.deepEqual(wrongChain.calls, ['eth_chainId'])
  await assert.rejects(reconcileOrigin(ref, fake({ rx: { ...receipt, transactionHash: transactions[1].txHash } })), /receipt/)
  await assert.rejects(reconcileOrigin(ref, { ...fake(), rpcUrl: 'http://rpc.invalid/' }), /HTTPS/)
  await assert.rejects(readStatus(ref, fake({ data: { ...fill, transactions: [] } })), /matching origin/)
  await assert.rejects(readStatus(ref, fake({ data: { ...fill, failure: {} } })), /Conflicting/)
  await assert.rejects(readStatus({ ...ref, quoteId: '' }, fake()), /quote ID/)
  await assert.rejects(readStatus(ref, { ...fake(), apiKey: '' }), /API key/)
  await assert.rejects(readStatus(ref, { ...fake(), fetch: async () => new Response('', { status: 429 }) }), /HTTP 429/)
})

test('unrecognized status or failure never claims delivery', async () => {
  for (const data of [{ status: 'new_status' }, { status: 'bridge_failed', transactions, failure: { status: 'new_reason' } }]) {
    const { decision } = await checkTransfer(ref, fake({ data }))
    assert.equal(decision.action, 'review')
  }
})
