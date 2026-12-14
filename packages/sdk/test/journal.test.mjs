import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createJournal, advance, disconnect, reconnect, replay, restore, inspect,
  receipt, evaluate, describe, scenarios,
} from '../dist/index.js'

for (const scenario of scenarios) {
  test(scenario.id + ' replays after a restart with one submission', () => {
    const full = replay(scenario.id)
    const saved = JSON.stringify(full)
    assert.equal(JSON.stringify(restore(saved)), saved)
    assert.deepEqual(replay(scenario.id), full)
    assert.equal(inspect(full, 0).state, 'idle')
    assert.equal(inspect(full, 3).state, 'disconnected')
    assert.equal(inspect(full, 4).state, 'submitted')
    assert.equal(full.events.filter(e => e.kind === 'submitted').length, 1)
    for (let i = 0; i < full.events.length; i++) {
      assert.equal(receipt(full, i), null)
      assert.ok(describe(full.events[i]).title.length)
    }
    assert.equal(inspect(full).submissions, 1)
    assert.equal(inspect(full).terminal, true)
    assert.equal(advance(full), full)
    assert.equal(disconnect(full), full)
    assert.equal(reconnect(full), full)
    assert.equal(receipt(full).amount, scenario.buyAmount)
    assert.equal(receipt(full).token, 'USDC')
  })

  test(scenario.id + ' supports a disconnect at every polling boundary', () => {
    let run = createJournal(scenario.id)
    const origin = run.originTxHash
    const branches = []
    for (let i = 0; i < 5; i++) {
      const offline = disconnect(run)
      assert.equal(advance(offline), offline)
      assert.equal(disconnect(offline), offline)
      const snapshot = restore(JSON.stringify(offline))
      const resumed = reconnect(snapshot)
      assert.equal(reconnect(resumed), resumed)
      assert.equal(inspect(resumed).state, inspect(run).state)
      assert.equal(resumed.originTxHash, origin)
      assert.equal(inspect(run).submissions, 1)
      run = advance(resumed)
      branches.push(inspect(run).state)
    }
    assert.deepEqual(branches.slice(0, 3), ['submitted', 'confirmed', 'bridging'])
    assert.equal(inspect(run).terminal, true)
    assert.deepEqual(receipt(run), receipt(replay(scenario.id)))
  })
}

test('refund identifies the bridge asset and not the sold token', () => {
  const refund = replay('refund')
  assert.equal(scenarios.find(s => s.id === 'refund').sellToken, 'WETH')
  assert.equal(inspect(refund, 7).state, 'refunding')
  assert.equal(inspect(refund).state, 'refunded')
  assert.equal(receipt(refund).chain, 'Base')
  assert.equal(receipt(refund).token, 'USDC')
  assert.equal(receipt(refund).amount, '75000')
})

test('manual_action_required waits for 0x and never requests a new signature', () => {
  const retry = replay('retry')
  assert.equal(inspect(retry, 7).state, 'retrying')
  assert.equal(inspect(retry, 7).action, 'poll')
  assert.equal(inspect(retry).state, 'delivered')
  assert.equal(receipt(retry).chain, 'Arbitrum')
})

test('restore accepts alternate JSON key order and rejects fabricated evidence', () => {
  const journal = replay('million')
  const reordered = Object.fromEntries(Object.entries(journal).reverse())
  assert.deepEqual(restore(JSON.stringify(reordered)), journal)
  for (const mutate of [
    j => j.originTxHash = '0x' + 'f'.repeat(64),
    j => j.events[2].at++,
    j => j.events[2].kind = 'reconnected',
    j => j.events[3].kind = 'submitted',
    j => j.events.at(-1).settledBuyAmount = '99999',
    j => j.events[0].unknown = 'forged',
    j => j.events[0] = null,
    j => j.scenario = 'constructor',
    j => j.events.push({ kind: 'disconnected', at: 16000 }),
    j => j.events = new Array(1025).fill({ kind: 'status' }),
  ]) {
    const copy = structuredClone(journal)
    mutate(copy)
    assert.throws(() => restore(JSON.stringify(copy)))
  }
  for (const payload of ['null', '{}', '[]', '{"events":[{}]}', ' ', '"'.repeat(256 * 1024 + 1)]) {
    assert.throws(() => restore(payload))
  }
})

test('unknown scenarios, invalid scrub positions and duplicate submissions are rejected', () => {
  assert.throws(() => replay('unrecognized'))
  const journal = createJournal('million')
  for (const count of [2, -1, NaN, 0.1]) assert.throws(() => inspect(journal, count))
  assert.throws(() => evaluate([...journal.events, ...journal.events]), /submission/)
  assert.throws(() => evaluate(Array(1025).fill(journal.events[0])), /1024/)
})

test('the Rust core accepts skipped states, stalls for missing evidence and refuses contradictory delivery', () => {
  const submitted = { at: 0, kind: 'submitted' }
  const unknown = { at: 1, kind: 'status', status: 'unknown' }
  const dropped = { at: 2, kind: 'status', status: 'bridge_failed' }
  const filled = { at: 4, kind: 'status', status: 'bridge_filled' }
  const refunding = { ...dropped, failure: { status: 'refund_pending' } }
  assert.equal(evaluate([submitted, unknown]).action, 'review')
  assert.equal(evaluate([submitted, dropped]).action, 'review')
  assert.equal(evaluate([submitted, filled]).state, 'delivered')
  assert.throws(() => evaluate([submitted, refunding, filled]))
  assert.throws(() => evaluate([submitted, filled, filled]))
})
