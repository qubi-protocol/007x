import test from 'node:test'
import assert from 'node:assert/strict'
import { describe, evaluate, receipt, replay, restore, walletGuidance } from '../dist/index.js'

const submitted = { kind: 'submitted', at: 0 }
const event = (bridge, status, reason, zid) => ({
  at: 1000, kind: 'status', status: 'bridge_failed', bridge, zid, failure: { status, reason },
})
const unresolved = (bridge, reason) => event(bridge, 'manual_action_required', reason, 'support-123')

test('permanent failure supersedes a retry even if the last response omits the zid', () => {
  const retry = unresolved('arbitrum_bridge', 'out_of_gas')
  const failed = event('arbitrum_bridge', 'failed', 'out_of_gas')
  const journal = [submitted, retry, failed]
  const d = evaluate(journal)
  assert.deepEqual([d.state,d.action,d.terminal,d.submissions,d.zid], ['failed','support',true,1,'support-123'])
  assert.match(walletGuidance(d), /Do not send again.*0x support.*support-123/)
  assert.throws(() => evaluate([...journal, retry]), /terminal/)
  assert.match(describe(failed).detail, /support reference is missing/)
  const latest = evaluate([...journal.slice(0,-1), { ...failed, zid:'updated-345' }])
  assert.match(walletGuidance(latest), /updated-345/)
  assert.doesNotMatch(walletGuidance(latest), /support-123/)
})

test('manual action guidance changes with the bridge, and missing evidence never promises a retry', () => {
  const retry = unresolved('stargate', 'out_of_gas')
  assert.equal(evaluate([submitted,retry]).state,'retrying')
  assert.match(describe(retry).detail, /0x is retrying/)
  for (const [bridge,reason,next] of [
    ['xbridge','internal','support'], ['xbridge','out_of_gas','support'],
    ['stargate',undefined,'review'], [undefined,'out_of_gas','review'], ['unrecognized','internal','review'],
  ]) {
    const observation=unresolved(bridge,reason)
    const d=evaluate([submitted,observation])
    assert.deepEqual([d.action,d.terminal,d.submissions],[next,false,1])
    assert.doesNotMatch(describe(observation).detail, /is retrying|retry in progress/i)
    assert.match(describe(observation).detail, /Do not send again/)
    if (next==='support') assert.match(describe(observation).detail, /0x support.*support-123/)
  }
})

test('an incomplete refund remains open and never gets a confirmed title', () => {
  const refund = event('across_v4','refund_succeeded','expired','refund-123')
  refund.failure.recovery = { chainId:8453, token:'0x'+'ab'.repeat(20), settledAmount:null }
  const d = evaluate([submitted, refund])
  assert.deepEqual([d.action, d.terminal],['review',false])
  assert.equal(describe(refund).title,'Review required')
})

test('old Second Chance exports migrate only after full fixture validation', () => {
  const current = replay('retry')
  const old = structuredClone(current)
  delete old.events[6].bridge
  assert.equal(evaluate(old.events.slice(0,7)).state,'review')
  assert.deepEqual(restore(JSON.stringify(old)),current)
  old.events[6].bridge='xbridge'
  assert.throws(()=>restore(JSON.stringify(old)),/does not match/)
})

test('simulation receipts refuse an unrelated destination hash or substituted amount', () => {
  for (const override of [{txHash:'0x'+'dd'.repeat(32)}, {settledBuyAmount:'1'}, {bridge:'unrelated'}]) {
    const journal=replay('retry')
    Object.assign(journal.events.at(-1),override)
    if (override.bridge) assert.throws(()=>receipt(journal), /Conflicting bridge route/)
    else assert.equal(receipt(journal),null)
  }
})
