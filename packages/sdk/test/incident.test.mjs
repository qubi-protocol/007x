import test from 'node:test'
import assert from 'node:assert/strict'
import {
  advance, createJournal, disconnect, inspect, investigate, receipt, reconnect, replay, scenarios,
} from '../dist/index.js'

const through = (journal, count) => ({ ...journal, events: journal.events.slice(0, count) })

for (const { id } of scenarios) {
  test('investigate every ' + id + ' prefix without disclosing future observations', () => {
    const complete = replay(id)
    const expected = {
      million: ['tracking', 'delivered'],
      retry: ['destination_gas', 'destination_gas'],
      refund: ['bridge_expired', 'bridge_expired'],
    }[id]
    const codes = ['tracking', 'tracking', 'connection_lost', 'tracking', 'tracking', 'tracking', ...expected]
    const steps = [1, 2, 3, 2, 5, 6, 7, id === 'million' ? 8 : 7]
    const ages = [null, 0, 2000, 4000, 0, 0, 0, 0]
    const observations = [0, 1, 1, 1, 2, 3, 4, 5]
    for (let i = 0; i < complete.events.length; i++) {
      const seen = through(complete, i + 1)
      const report = investigate(seen)
      assert.equal(report.version, 1)
      assert.deepEqual(report.journal, seen)
      assert.deepEqual(report.decision, inspect(seen))
      assert.deepEqual(report.receipt, receipt(seen))
      assert.equal(report.diagnosis.code, codes[i])
      assert.equal(report.diagnosis.evidenceStep, steps[i])
      assert.deepEqual(report.metrics, {
        elapsedMs: i * 2000, offlineMs: i < 3 ? 0 : 2000,
        lastStatusAgeMs: ages[i], observations: observations[i],
      })
      if (i < 6) {
        assert.deepEqual(report.diagnosis, investigate(through(replay('million'), i + 1)).diagnosis)
      }
      if (i < 7) assert.equal(report.receipt, null)
    }
  })
}

test('connection loss temporarily supersedes the original cause, even after several interruptions', () => {
  for (const id of ['retry', 'refund']) {
    const pending = through(replay(id), 7)
    const interrupted = disconnect(pending)
    const offline = investigate(interrupted)
    assert.equal(offline.diagnosis.code, 'connection_lost')
    assert.equal(offline.diagnosis.evidenceStep, 8)
    assert.equal(offline.metrics.offlineMs, 2000)
    assert.equal(offline.metrics.lastStatusAgeMs, 2000)
    const resumed = reconnect(interrupted)
    assert.deepEqual(investigate(resumed).diagnosis, investigate(pending).diagnosis)
    const interruptedAgain = disconnect(resumed)
    const partial = investigate(interruptedAgain)
    assert.equal(partial.diagnosis.evidenceStep, 10)
    assert.equal(partial.metrics.offlineMs, 4000)
    assert.equal(partial.metrics.lastStatusAgeMs, 6000)
    const resolved = investigate(advance(reconnect(interruptedAgain)))
    assert.equal(resolved.metrics.offlineMs, 6000)
    assert.equal(resolved.diagnosis.evidenceStep, 7)
    assert.equal(resolved.diagnosis.code, investigate(pending).diagnosis.code)
    assert.notEqual(resolved.diagnosis.next, investigate(pending).diagnosis.next)
    assert.match(resolved.diagnosis.next, /receipt/i)
    assert.match(resolved.diagnosis.detail, new RegExp(resolved.receipt.chain))
    assert.equal(resolved.decision.action, 'done')
    assert.equal(resolved.decision.submissions, 1)
  }
})

test('the simulation clock counts only observed intervals before the first status', () => {
  const start = createJournal('retry')
  assert.deepEqual(investigate(start).metrics, {
    elapsedMs: 0, offlineMs: 0, lastStatusAgeMs: null, observations: 0,
  })
  const offline = disconnect(start)
  assert.deepEqual(investigate(offline).metrics, {
    elapsedMs: 2000, offlineMs: 0, lastStatusAgeMs: null, observations: 0,
  })
  const resumed = reconnect(offline)
  assert.deepEqual(investigate(resumed).metrics, {
    elapsedMs: 4000, offlineMs: 2000, lastStatusAgeMs: null, observations: 0,
  })
  assert.deepEqual(investigate(advance(resumed)).metrics, {
    elapsedMs: 6000, offlineMs: 2000, lastStatusAgeMs: 0, observations: 1,
  })
})

test('cause references use actual event positions without assuming a built-in replay', () => {
  let run = createJournal('refund')
  for (let step = 0; step < 5; step++) run = advance(run)
  const report = investigate(run)
  assert.equal(report.diagnosis.evidenceStep, 5)
  assert.equal(report.diagnosis.code, 'bridge_expired')
  assert.equal(report.metrics.offlineMs, 0)
  assert.equal(report.metrics.elapsedMs, 10000)
  assert.equal(report.receipt.chain, 'Base')
})

test('the report is deterministic, ordered and detached from the input', () => {
  const input = replay('million')
  const original = structuredClone(input)
  const report = investigate(input)
  assert.deepEqual(Object.keys(report), ['version', 'journal', 'decision', 'receipt', 'diagnosis', 'metrics'])
  assert.deepEqual(Object.keys(report.diagnosis), ['code', 'headline', 'detail', 'next', 'evidenceStep'])
  assert.deepEqual(Object.keys(report.metrics), ['elapsedMs', 'offlineMs', 'lastStatusAgeMs', 'observations'])
  const reordered = Object.fromEntries(Object.entries(input).reverse())
  assert.equal(JSON.stringify(investigate(reordered)), JSON.stringify(report))
  report.journal.events[0].at++
  assert.deepEqual(input, original)
})

test('investigate rejects corrupted identifiers, timestamps, failure evidence and terminal data', () => {
  for (const change of [
    j => j.events = [],
    j => j.scenario = 'retry',
    j => j.originTxHash = 'wrong',
    j => j.events[0].at = 2000,
    j => j.events[1].kind = 'submitted',
    j => j.events[6].failure.reason = 'out_of_gas',
    j => j.events.at(-1).failure.recovery.settledAmount = '99',
    j => j.events.push({ kind: 'disconnected', at: 16000 }),
  ]) {
    const journal = replay('refund')
    change(journal)
    assert.throws(() => investigate(journal))
  }
})
