// Offline consistency checks for the published v0.1.3 records. Native proof,
// signing and live RPC verification have separate, independently runnable checks.
import { readFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { verifyTransfer } from './verify-transfer.mjs'
const read = file => JSON.parse(readFileSync(new URL(file,import.meta.url)))
const evidence = name => read('../docs/evidence/v013/' + name + '.json')
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const pin = read('../release.lock.json')
const { release, walkthrough, recovery, audit } = evidence('deployed')
const wasm = 'a25c67e97571d221524e13eb0678cceff0a10555593d801ccedf459ee203360e'
for (const app of [release.frontend,release.backend]) {
  assert.equal(app.source, pin.source)
  assert.equal(app.manifestSha256, pin.manifestSha256)
  assert.equal(app.wasmSha256, wasm)
}
assert.equal(walkthrough.submissions,1)
assert.equal(audit.report.diagnosis.evidenceStep,7)
assert.equal(audit.report.decision.state,'delivered')
assert.equal(audit.sha256,digest(audit.report))
assert.equal(audit.downloadedSha256,audit.sha256)
assert.equal(audit.audit.verified && audit.audit.tamperRejected,true)
assert.equal(new Set(recovery.map(item=>item.response.id)).size,10)
for (const {response: {requestId,mode,sha256,...result}} of recovery) {
  assert.ok(requestId)
  assert.equal(mode,'simulation')
  assert.equal(digest(result),sha256)
  assert.equal(result.decision.submissions,1)
  if (result.decision.state !== 'delivered') assert.equal(result.receipt,null)
  if (result.id === 'xbridge') assert.equal(result.polling && !result.decision.terminal,true)
}
console.log('Browser and API engine match. Ten wallets, downloaded audit and journal checked.')
const { source, ...transfer } = evidence('transfer')
assert.equal(source, 'live RPC and archive')
assert.deepEqual(verifyTransfer(read('../docs/evm-transfer.json')), transfer)
const native = evidence('v14-result')
assert.equal(native.backendRevision, release.backend.revision)
assert.equal(native.archive.incidentReportSha256, null)
for (const proof of [native.archive.generic,native.archive.grouped]) {
  assert.equal(proof.accepted_primary && proof.rejected_alternate,true)
  assert.match(proof.receiptSha256,/^[a-f0-9]{64}$/)
}
console.log('Historical payment matches the archive. V14 covers only archived statements.')
for (const name of ['staging-first','staging-repeat']) {
  const record = evidence(name)
  assert.equal(record.release.revision,release.backend.revision)
  assert.equal(record.release.environment,'preview')
  assert.equal(record.consistent,true)
  assert.equal(record.evidence.throttle.status,429)
  assert.ok(record.evidence.throttle.retryAfterSeconds > 0)
  assert.ok(record.evidence.afterThrottle.startedMs >= record.evidence.throttle.receivedMs)
  assert.equal(record.evidence.afterThrottle.status,200)
  assert.equal(record.evidence.sealed.reportSha256,audit.sha256)
  assert.equal(digest(record.evidence.afterThrottle.report),audit.sha256)
  assert.equal(record.evidence.afterThrottle.reportSha256,audit.sha256)
  let passed = true
  for (const [phase, {samples,summary}] of Object.entries(record.phases)) {
    assert.equal(samples.length,summary.requests)
    const ms = samples.filter(x=>x.outcome==='ok').map(x=>x.elapsedMs).sort((a,b)=>a-b)
    for(const percentile of [50,95]) {
      assert.equal(ms[Math.ceil(ms.length * percentile / 100) - 1] ?? null,summary['p'+percentile+'Ms'])
    }
    const n429 = samples.filter(x=>x.status===429 && x.outcome==='throttled').length
    assert.equal(n429,summary.throttles)
    const errors = samples.length-ms.length-n429
    assert.equal(errors,summary.errors)
    assert.equal(errors/samples.length,summary.errorRate)
    const target = ['audit','probes'].includes(phase) ? 2000 : 1000
    const all = samples.map(x=>x.elapsedMs).sort((a,b)=>a-b)
    const p95 = all[Math.ceil(all.length * .95)-1]
    assert.equal(p95,summary.allP95Ms)
    const met = errors===0 && p95<=target && (phase==='probes' ? n429>0 : n429===0)
    assert.equal(met,summary.passed)
    passed &&= met
    console.log(name,phase,'p95',summary.p95Ms,'ms, errors',errors,'throttles',n429)
  }
  assert.equal(record.passed,passed)
}
console.log('Both staging records agree with the samples, including the first replay miss.')
