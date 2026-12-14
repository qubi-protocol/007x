import test from 'node:test'
import assert from 'node:assert/strict'
import {
  readStatus, reconcileOrigin, checkTransfer, matchDestination, matchReceipt, recheckDelayMs,
  evaluate, walletGuidance,
} from '../dist/index.js'

// Synthetic EVM-only fixture. All results are supplied locally by fake().
const ref = { originChain: 8453, originTxHash: '0x' + '01'.repeat(32), quoteId: 'q-0001' }
const expected = { chainId: 42161, bridge: 'stargate', token: '0x' + 'ab'.repeat(20), recipient: '0x' + 'cd'.repeat(20) }
const destination = { ...expected, rpcUrl: 'https://destination.invalid/' }
const settled = '99999999999999999991'
const transactions = [
  { txHash: ref.originTxHash, chainId: ref.originChain, chain: 'base', timestamp: 1712345678 },
  { txHash: '0x' + '02'.repeat(32), chainId: 42161, chain: 'arbitrum', timestamp: 1712345680 },
]
const leg = {
  type: 'bridge', bridge: expected.bridge, originChainId: ref.originChain, destinationChainId: expected.chainId,
  sellToken: '0x' + '22'.repeat(20), buyToken: expected.token, sellAmount: '100000000000000000000',
  quotedBuyAmount: '99999999999999999992', minBuyAmount: '99000000000000000000', estimatedTimeSeconds: 2,
  settledBuyAmount: settled, transactions: structuredClone(transactions),
}
const fill = {
  status: 'bridge_filled', transactions, zid: 'request-id', bridge: expected.bridge, failure: null, steps: [leg],
}
const receipt = { transactionHash: ref.originTxHash, blockNumber: '0x34255', status: '0x1' }
const word = (number) => '0x' + BigInt(number).toString(16).padStart(64, '0')
const transfer = {
  address: expected.token, transactionHash: transactions[1].txHash, removed: false, blockNumber: '0x42',
  topics: [
    '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef',
    word('0x' + '11'.repeat(20)), word(expected.recipient),
  ],
  data: word(settled),
}
const rpc = {
  chainId: '0xa4b1',
  receipt: { transactionHash: transactions[1].txHash, status: '0x1', blockNumber: '0x42', logs: [transfer] },
}

function fake({ chain = '0x2105', rx = receipt, data = fill, dest = rpc } = {}) {
  const calls = []
  return {
    calls, apiKey: 'demo-only', rpcUrl: 'https://rpc.invalid/',
    async fetch(url, init) {
      assert.equal(init.redirect, 'error')
      assert.equal(init.credentials, 'omit')
      if (init.method === 'GET') {
        assert.equal(url.origin, 'https://api.0x.org')
        assert.equal(url.pathname, '/cross-chain/status')
        assert.deepEqual(Object.fromEntries(url.searchParams), { ...ref, originChain: '8453' })
        assert.equal(init.headers['0x-api-key'], 'demo-only')
        calls.push('status')
        return Response.json(data)
      }
      assert.equal(init.method, 'POST')
      const toDestination = url.href === destination.rpcUrl
      if (!toDestination) assert.equal(url.href, 'https://rpc.invalid/')
      assert.equal(init.headers['0x-api-key'], undefined)
      const { method, id, params } = JSON.parse(init.body)
      assert.ok(['eth_getTransactionReceipt', 'eth_chainId'].includes(method))
      assert.deepEqual(params, method === 'eth_chainId' ? [] : [toDestination ? transactions[1].txHash : ref.originTxHash])
      if (toDestination) {
        calls.push('destination.' + method)
        return Response.json({ jsonrpc: '2.0', id, result: method === 'eth_chainId' ? dest.chainId : dest.receipt })
      }
      calls.push(method)
      return Response.json({ jsonrpc: '2.0', id, result: method === 'eth_chainId' ? chain : rx })
    },
  }
}

function assertReview(result) {
  assert.equal(result.decision.state, 'review')
  assert.equal(result.decision.action, 'review')
  assert.equal(result.decision.terminal, false)
  assert.equal(result.decision.submissions, 1)
  assert.ok(!('blockNumber' in result.destination))
}

test('a foreign permanent failure never closes this transfer or leaks its support reference', async () => {
  const failed = { ...fill, status: 'bridge_failed', failure: { status: 'failed' }, zid: 'foreign-reference' }
  const other = { ...transactions[0], txHash: '0x' + '93'.repeat(32) }
  for (const change of [
    { transactions: undefined }, { transactions: [] }, { transactions: [other] },
    { transactions: [{ ...transactions[0], chainId: 137 }] }, { quoteId: 'foreign-quote' },
    { steps: [{ ...leg, transactions: [other] }], transactions: [other, ...transactions] },
    { steps: [{ ...leg, transactions: [transactions[0], other] }] },
    { steps: [{ ...leg, originChainId: 137 }] }, { steps: [{ ...leg, destinationChainId: 137 }] },
    { bridge: 'xbridge' }, { steps: [{ ...leg, bridge: 'xbridge' }] },
    { steps: undefined, bridge: 'xbridge' }, { steps: undefined, bridge: undefined },
    { steps: undefined, transactions: [...transactions, other] }, { steps: [leg, leg] },
  ]) {
    for (const rx of [receipt, null]) {
      const options = { ...fake({ data: { ...failed, ...change }, rx }), destination }
      await assert.rejects(readStatus(ref, options), /origin transaction|Conflicting/)
      const result = await checkTransfer(ref, options)
      assertReview(result)
      assert.deepEqual(result.observation, { status: 'unknown' })
      assert.equal(result.decision.zid, undefined)
      assert.equal(result.originDisagreement, undefined)
      assert.doesNotMatch(JSON.stringify(result) + walletGuidance(result.decision), /foreign-reference/)
      assert.equal(options.calls.some(call => call.startsWith('destination.')), false)
    }
  }
})

test('a correctly identified permanent failure survives a lagging origin RPC with a separate warning', async () => {
  const data = { ...fill, status: 'bridge_failed', failure: { status: 'failed' }, zid: 'correct-reference' }
  for (const rx of [receipt, null]) {
    const options = { ...fake({ data, rx }), destination }
    const result = await checkTransfer(ref, options)
    assert.deepEqual(result.observation, await readStatus(ref, options))
    const { state, action, zid, submissions, terminal } = result.decision
    assert.deepEqual([state, action, zid, submissions, terminal], ['failed', 'support', data.zid, 1, true])
    assert.equal(result.destination.status, rx ? 'not_observed' : 'review')
    assert.equal(Boolean(result.originDisagreement), !rx)
    assert.equal(recheckDelayMs(result.decision), null)
  }
})

test('origin_tx_succeeded stays unresolved even with a successful origin receipt', async () => {
  const data = { status: 'origin_tx_succeeded', transactions: transactions.slice(0, 1) }
  const options = { ...fake({ data }), destination }
  const observation = await readStatus(ref, options)
  assert.equal(observation.status, data.status)
  const result = await checkTransfer(ref, options)
  assert.deepEqual(result.observation, observation)
  assert.equal(result.decision.state, 'unknown')
  assert.equal(result.decision.action, 'review')
  assert.equal(result.decision.terminal, false)
  assert.equal(result.destination.status, 'not_observed')
  assert.match(walletGuidance(result.decision), /Do not send again/)
})

test('WASM, readStatus and checkTransfer agree on positive uint256 refund boundaries', async () => {
  const maximum = (1n << 256n) - 1n
  for (const value of ['0', '01', '1', String(maximum), String(maximum + 1n)]) {
    const valid = value === '1' || value === String(maximum)
    const recovery = { chainId: ref.originChain, token: expected.token, settledAmount: value }
    const failure = { status: 'refund_succeeded', recovery,
      transactions: [{ chainId: ref.originChain, txHash: '0x' + '53'.repeat(32) }] }
    const data = { ...fill, status: 'bridge_failed', failure }
    const native = evaluate([{ kind: 'submitted', at: 0 }, { kind: 'status', at: 1, status: data.status, failure }])
    const options = { ...fake({ data }), destination }
    const observation = await readStatus(ref, options)
    assert.equal(observation.failure.recovery.settledAmount, valid ? value : null)
    const result = await checkTransfer(ref, options)
    assert.equal(result.decision.state, valid ? 'refunded' : 'review')
    assert.equal(result.decision.state, native.state)
    assert.equal(result.decision.terminal, valid)
  }
})

test('an independent receipt check validates its input and compares the exact token transfer', () => {
  const input = { chainId: expected.chainId, txHash: transactions[1].txHash, token: expected.token, settledBuyAmount: settled }
  assert.equal(matchReceipt(input, expected.recipient, rpc).status, 'matched')
  for (const bad of [{ chainId: 10 }, { token: '0x' + 'ee'.repeat(20) }, { txHash: '0x0' },
    { settledBuyAmount: '0' }, { settledBuyAmount: String(1n << 256n) }]) {
    assert.equal(matchReceipt({ ...input, ...bad }, expected.recipient, rpc).status, 'review')
  }
  assert.equal(matchReceipt(input, '', rpc).status, 'review')
})

test('xBridge support and bounded observation coexist until a verified fill, failure or open handoff', async () => {
  const route = { ...destination, bridge: 'xbridge' }
  const delivered = { ...fill, bridge: route.bridge, steps: [{ ...leg, bridge: route.bridge }], zid: 'x-1' }
  const pending = { ...delivered, status: 'bridge_failed', failure: { status: 'manual_action_required', reason: 'internal' } }
  const failed = { ...pending, failure: { status: 'failed' } }
  for (const [followup, state, delays] of [
    [delivered, 'delivered', [5000]], [failed, 'failed', [5000]], [pending, 'support', [5000, 10000]],
  ]) {
    const reads = []
    const waits = []
    for (let i = 0; i < 4; i++) {
      const options = { ...fake({ data: i ? followup : pending }), destination: route }
      const result = await checkTransfer(ref, options)
      reads.push(result)
      assert.equal(result.decision.submissions, 1)
      const delay = recheckDelayMs(result.decision, i)
      if (delay === null) break
      waits.push(delay)
      assert.equal(result.decision.action, 'support')
      assert.match(walletGuidance(result.decision), /Do not send again.*0x support.*x-1/)
      assert.doesNotMatch(walletGuidance(result.decision), /is retrying/)
    }
    assert.deepEqual(waits, delays)
    assert.equal(reads.length, delays.length + 1)
    const last = reads.at(-1)
    assert.equal(last.decision.state, state)
    assert.equal(last.decision.terminal, state !== 'support')
    assert.equal(last.decision.zid, 'x-1')
    assert.equal(last.destination.status === 'matched', state === 'delivered')
  }
})

test('only a bound ERC-20 destination receipt can complete a delivery check', async () => {
  const options = fake()
  const result = await checkTransfer(ref, { ...options, destination })
  const { decision, origin, observation } = result
  assert.deepEqual(options.calls, [
    'status', 'eth_chainId', 'eth_getTransactionReceipt',
    'destination.eth_chainId', 'destination.eth_getTransactionReceipt',
  ])
  assert.deepEqual(origin, { status: 'confirmed', blockNumber: '0x34255' })
  assert.equal(observation.txHash, transactions[1].txHash)
  assert.equal(observation.settledBuyAmount, settled)
  assert.equal(observation.bridge, expected.bridge)
  assert.equal(observation.zid, fill.zid)
  assert.equal(decision.state, 'delivered')
  assert.equal(result.destination.status, 'matched')
  assert.equal(result.destination.blockNumber, '0x42')
  assert.equal(result.destination.recipient, expected.recipient)
  assert.deepEqual(result.destination, matchDestination(ref, expected, fill, rpc))
  assert.ok(!JSON.stringify(result).includes(options.apiKey))
  assert.ok(!JSON.stringify(result).includes('.invalid'))
})

test('provider status alone cannot establish delivery or identify an unbound destination', async () => {
  const unbound = await checkTransfer(ref, fake())
  assertReview(unbound)
  assert.equal(unbound.destination.status, 'review')
  assert.deepEqual(unbound.observation, { status: 'bridge_filled', zid: fill.zid, bridge: expected.bridge })
  assert.deepEqual(await readStatus(ref, fake()), unbound.observation)
  const options = fake()
  const bound = await checkTransfer(ref, { ...options, destination: expected })
  assertReview(bound)
  assert.equal(bound.destination.status, 'provider_only')
  assert.deepEqual(bound.destination, matchDestination(ref, expected, fill))
  assert.deepEqual(options.calls, ['status', 'eth_chainId', 'eth_getTransactionReceipt'])
  assert.deepEqual(await readStatus(ref, { ...fake(), destination: expected }), bound.observation)
  assert.equal(bound.observation.txHash, transactions[1].txHash)
  assert.equal(bound.observation.settledBuyAmount, settled)
})

test('chain-bound step, transaction and log selection is independent of ordering', () => {
  const unrelated = { chainId: 137, txHash: '0x' + 'ee'.repeat(32) }
  const otherStep = { ...leg, destinationChainId: 137, transactions: [transactions[0], unrelated] }
  const unrelatedLog = { ...transfer, address: leg.sellToken }
  for (const reverse of [true, false]) {
    const order = (items) => reverse ? items.reverse() : items
    const swap = { ...transactions[1], txHash: '0x' + '31'.repeat(32) }
    const approval = { ...transactions[0], txHash: '0x' + '32'.repeat(32) }
    const data = { ...fill, transactions: order([unrelated, approval, ...transactions, swap]),
      steps: order([otherStep, { ...leg, transactions: order([...transactions]) }]) }
    const node = { ...rpc, receipt: { ...rpc.receipt, logs: order([unrelatedLog, transfer]) } }
    assert.deepEqual(matchDestination(ref, expected, data, node), matchDestination(ref, expected, fill, rpc))
  }
  const mixed = { ...expected, bridge: 'StArGaTe', token: '0x' + 'AB'.repeat(20) }
  const { bridge, ...withoutOptionalBridge } = fill
  assert.equal(matchDestination(ref, mixed, withoutOptionalBridge, rpc).status, 'matched')
})

test('missing, conflicting or ambiguous provider evidence never triggers destination RPC', async () => {
  const other = { ...transactions[1], txHash: '0x' + '77'.repeat(32) }
  const changes = [
    { steps: [] }, { steps: [leg, leg] }, { steps: [{ ...leg, bridge: 'other' }] },
    { bridge: 'other' }, { steps: [{ ...leg, originChainId: 1 }] }, { steps: [{ ...leg, destinationChainId: 1 }] },
    { steps: [{ ...leg, buyToken: leg.sellToken }] }, { transactions: [transactions[0]] },
    { transactions: [transactions[0], other] }, { steps: [{ ...leg, transactions: [] }] },
    { steps: [{ ...leg, transactions: [...transactions, other] }] },
    { steps: [{ ...leg, transactions: [other, ...transactions] }] },
    { steps: [{ ...leg, transactions: [transactions[0], other] }] },
    { steps: [{ ...leg, transactions: [{ ...transactions[0], txHash: other.txHash }, transactions[1]] }] },
    { steps: [{ ...leg, transactions: [transactions[0], { ...transactions[1], txHash: null }] }] },
    ...[undefined, null, 12, '1.0', '0', '-1', '007', String(1n << 256n)].map(settledBuyAmount =>
      ({ steps: [{ ...leg, settledBuyAmount }] })),
  ]
  for (const change of changes) {
    const data = { ...fill, ...change }
    const options = { ...fake({ data }), destination }
    assert.equal(matchDestination(ref, expected, data, rpc).status, 'review')
    assertReview(await checkTransfer(ref, options))
    assert.equal(options.calls.length, 3)
    await assert.rejects(readStatus(ref, options))
  }
  for (const bad of [undefined, { ...expected, chainId: 8453 }, { ...expected, recipient: '' },
    { ...expected, token: '0x' + 'ee'.repeat(20) }, { ...expected, bridge: '' }]) {
    assert.equal(matchDestination(ref, bad, fill, rpc).status, 'review')
  }
})

test('receipt conflicts, invalid ABI, removed logs and duplicate payments fail closed', async () => {
  const logs = [
    [], [transfer, transfer], [{ ...transfer, address: leg.sellToken }], [{ ...transfer, removed: true }],
    [{ ...transfer, transactionHash: ref.originTxHash }], [{ ...transfer, blockNumber: '0x43' }],
    [{ ...transfer, topics: [word(0), ...transfer.topics.slice(1)] }],
    [{ ...transfer, topics: [...transfer.topics, word(0)] }],
    [{ ...transfer, topics: [...transfer.topics.slice(0, 2), word(5)] }],
    [{ ...transfer, topics: [transfer.topics[0], word(1n << 160n), word(expected.recipient)] }],
    [{ ...transfer, data: '0x1234' }], [{ ...transfer, data: word(BigInt(settled) + 1n) }],
    [transfer, { ...transfer, data: word(1) }], [{ ...transfer, data: word(1) }, transfer],
    [transfer, { ...transfer, topics: [transfer.topics[0], word(expected.recipient), word(1)] }],
  ]
  const badReceipts = [
    null, { ...rpc.receipt, status: '0x0' }, { ...rpc.receipt, blockNumber: null },
    { ...rpc.receipt, transactionHash: ref.originTxHash }, ...logs.map(logs => ({ ...rpc.receipt, logs })),
  ]
  for (const receipt of badReceipts) {
    const dest = { ...rpc, receipt }
    assert.equal(matchDestination(ref, expected, fill, dest).status, 'review')
    assertReview(await checkTransfer(ref, { ...fake({ dest }), destination }))
  }
  const wrong = fake({ dest: { ...rpc, chainId: '0x1' } })
  assertReview(await checkTransfer(ref, { ...wrong, destination }))
  assert.equal(wrong.calls.at(-1), 'destination.eth_chainId')
  await assert.rejects(checkTransfer(ref, { ...fake(), destination: { ...destination, rpcUrl: 'http://destination.invalid' } }), /HTTPS/)
})

test('a missing receipt or contradictory origin status requires review', async () => {
  for (const rx of [null, { ...receipt, status: '0x0' }]) {
    const options = fake({ rx })
    assertReview(await checkTransfer(ref, { ...options, destination }))
    assert.equal(options.calls.length, 3)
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
  data.failure.transactions.push({ ...refundTx, txHash: '0x' + '04'.repeat(32) })
  assertReview(await checkTransfer(ref, opts))
})

test('support references survive provider reads, missing top-level bridge and permanent failures', async () => {
  const failure = { status: 'manual_action_required', reason: 'out_of_gas', transactions: [], recovery: null }
  const reported = { status: 'bridge_failed', transactions, zid: '0x100', failure, steps: [leg] }
  for (const [bridge, state] of [['STARGATE', 'retrying'], ['xbridge', 'support'], ['arbitrum_bridge', 'retrying'], ['other', 'review']]) {
    const options = fake({ data: { ...reported, steps: [{ ...leg, bridge }] } })
    const { observation, decision, destination } = await checkTransfer(ref, options)
    assert.equal(decision.state, state)
    assert.equal(destination.status, 'not_observed')
    assert.equal(observation.bridge, bridge)
    assert.equal(observation.zid, reported.zid)
    assert.equal(decision.zid, reported.zid)
    assert.equal(decision.bridge, bridge)
    assert.equal(observation.txHash, undefined)
    assert.equal(options.calls.length, 3)
  }
  const conflicting = fake({ data: { ...reported, bridge: 'xbridge' } })
  assertReview(await checkTransfer(ref, conflicting))
  await assert.rejects(readStatus(ref, conflicting), /Conflicting/)
  assertReview(await checkTransfer(ref, fake({ data: { ...reported, steps: [leg, leg] } })))
  const failed = { ...reported, failure: { ...failure, status: 'failed' } }
  for (const rx of [null, { ...receipt, status: '0x0' }]) {
    const { decision } = await checkTransfer(ref, fake({ data: failed, rx }))
    assert.equal(decision.terminal, true)
    assert.equal(decision.state, 'failed')
    assert.equal(decision.action, 'support')
    assert.equal(decision.zid, reported.zid)
    assert.match(decision.reason, /disagree/)
  }
})

test('an unfilled retry with a published destination hash never queries the destination', async () => {
  const data = {
    ...fill, status: 'bridge_failed',
    failure: { status: 'manual_action_required', reason: 'out_of_gas', transactions, recovery: null },
  }
  const options = { ...fake({ data }), destination }
  const result = await checkTransfer(ref, options)
  assert.equal(result.decision.state, 'retrying')
  assert.equal(result.destination.status, 'not_observed')
  assert.equal(matchDestination(ref, expected, data, rpc).status, 'not_observed')
  assert.equal(options.calls.length, 3)
  assert.equal(result.observation.txHash, undefined)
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

test('manual action with contradictory destination instructions withholds retry advice', async () => {
  for (const recovery of [{ chainId:1, manualTransaction:null }, { chainId:42161, manualTransaction:{to:expected.token} }]) {
    const data = { ...fill, status:'bridge_failed', failure:{ status:'manual_action_required', reason:'out_of_gas', recovery } }
    const checked = await checkTransfer(ref,{ ...fake({ data }), destination })
    assertReview(checked)
    assert.doesNotMatch(checked.decision.reason,/is retrying/)
  }
})
