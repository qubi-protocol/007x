import { test } from 'node:test'
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { createJournal, disconnect, replay, inspect, investigate, scenarios } from '@qubi-protocol/007x'

if (Number(process.versions.node.split('.')[0]) < 26) {
  test.skip('qubi local audit requires Node.js 26 or later', () => {})
} else {
  const { generateKeys, sealJournal, auditJournal, openJournal, qubiVersion } = await import('../dist/index.js')
  const { decodeBatch, encodeBatch } = await import('@qubi-protocol/sdk')
  const { owner, recipient } = generateKeys()
  const { privateKey, publicKey } = recipient

  test('the installed qubi SDK is the pinned published release', () => {
    assert.equal(qubiVersion, '0.1.2')
    assert.equal(owner.publicKey.asymmetricKeyType, 'ml-dsa-65')
    assert.equal(publicKey.asymmetricKeyType, 'ml-kem-768')
  })

  test('a local incident audit binds the diagnosis, event prefix, decision and simulation metrics', async () => {
    const { auditIncident } = await import('../dist/index.js')
    const journal = replay('retry')
    journal.events = journal.events.slice(0, 7)
    const canonical = JSON.stringify(investigate(journal))
    const result = auditIncident(journal)
    assert.equal(result.sha256, createHash('sha256').update(canonical).digest('hex'))
    assert.equal(result.plaintextBytes, Buffer.byteLength(canonical))
    assert.equal(result.diagnosis, 'destination_gas')
    assert.equal(result.byteExact && result.tamperRejected, true)
    assert.throws(() => auditIncident({ ...journal, diagnosis: 'delivered' }))
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
    const check = spawnSync(process.execPath, [cli, '--incident'], { input: JSON.stringify(journal), encoding: 'utf8' })
    assert.equal(check.status, 0, check.stderr)
    const repeated = JSON.parse(check.stdout)
    assert.equal(repeated.sha256, result.sha256)
    assert.notEqual(repeated.acceptedDigest, result.acceptedDigest)
  })

  for (const { id } of scenarios) {
    test(id + ' JSON is recovered byte-for-byte, including export formatting', () => {
      const original = replay(id)
      const json = JSON.stringify(original, null, 2) + '\n'
      const { delivery, privateInventory, pins } = sealJournal(json, owner, publicKey)
      const accepted = auditJournal(delivery, privateInventory, pins, privateKey)
      assert.equal(accepted.plaintextBytes, Buffer.byteLength(json))
      const { journal, plaintext } = openJournal(delivery, pins, accepted, privateKey)
      assert.deepEqual(plaintext, Buffer.from(json))
      assert.deepEqual(journal, original)
      assert.deepEqual(inspect(journal), inspect(original))
    })
  }

  test('a malformed or modified simulation is rejected before signing', () => {
    const journal = replay('million')
    journal.events.at(-1).settledBuyAmount = '0'
    assert.throws(() => sealJournal(JSON.stringify(journal), owner, publicKey), /simulation/)
    assert.throws(() => sealJournal('{}', owner, publicKey), /journal/)
  })

  test('an altered encrypted body fails both local audit and recipient opening', () => {
    const { delivery, privateInventory, pins } = sealJournal(JSON.stringify(replay('retry')), owner, publicKey)
    const accepted = auditJournal(delivery, privateInventory, pins, privateKey)
    const batch = decodeBatch(delivery)
    batch.items[0].envelope.body[0] ^= 1
    const modified = encodeBatch(batch)
    assert.throws(() => auditJournal(modified, privateInventory, pins, privateKey))
    assert.throws(() => openJournal(modified, pins, accepted, privateKey), /digest/i)
    assert.throws(() => openJournal(delivery.subarray(0, 70), pins, accepted, privateKey))
  })

  test('audit rejects a different owner, recipient, inventory, epoch and scope', () => {
    const { delivery, privateInventory, pins } = sealJournal(JSON.stringify(replay('refund')), owner, publicKey)
    const foreign = generateKeys()
    const other = sealJournal(JSON.stringify(replay('refund')), owner, publicKey)
    const accepted = auditJournal(delivery, privateInventory, pins, privateKey)
    for (const change of [
      { authorityPublicKey: foreign.owner.publicKey },
      { id: 'other-scope' },
      { epoch: pins.epoch + 1 },
      { inventoryDigest: other.pins.inventoryDigest },
    ]) {
      const altered = { ...pins, ...change }
      assert.throws(() => auditJournal(delivery, privateInventory, altered, privateKey))
      assert.throws(() => openJournal(delivery, altered, accepted, privateKey))
    }
    assert.throws(() => auditJournal(delivery, other.privateInventory, pins, privateKey))
    assert.throws(() => auditJournal(delivery, privateInventory, pins, foreign.recipient.privateKey))
    assert.throws(() => openJournal(delivery, pins, accepted, foreign.recipient.privateKey))
  })

  test('recipient checks independently supplied acceptance even for a valid second batch', () => {
    const json = JSON.stringify(replay('million'))
    const first = sealJournal(json, owner, publicKey)
    const second = sealJournal(json, owner, publicKey)
    const accepted = auditJournal(first.delivery, first.privateInventory, first.pins, privateKey)
    const again = auditJournal(second.delivery, second.privateInventory, second.pins, privateKey)
    assert.notDeepEqual(again.expectedDigest, accepted.expectedDigest)
    assert.throws(() => openJournal(second.delivery, second.pins, accepted, privateKey), /digest/i)
    assert.throws(() => openJournal(first.delivery, first.pins, { ...accepted, plaintextBytes: 1 }, privateKey))
  })

  test('CLI can open an interrupted journal and emits a bounded report without private data', () => {
    const cli = fileURLToPath(new URL('../dist/cli.js', import.meta.url))
    const invoke = input => spawnSync(process.execPath, [cli], { input, encoding: 'utf8' })
    const sample = JSON.parse(invoke('').stdout)
    assert.equal(sample.scenario, 'million')
    const result = invoke(JSON.stringify(disconnect(createJournal('refund'))))
    assert.equal(result.status, 0)
    assert.equal(result.stderr, '')
    const report = JSON.parse(result.stdout)
    assert.equal(report.state, 'disconnected')
    assert.equal(report.scenario, 'refund')
    assert.equal(report.byteExact, true)
    assert.equal(report.tamperRejected, true)
    assert.match(report.acceptedDigest, /^[a-f0-9]{96}$/)
    assert.doesNotMatch(result.stdout, /private|inventory|key|originTxHash/i)
    for (const bad of ['secret-example', 'x'.repeat(256 * 1024 + 1)]) {
      const failed = invoke(bad)
      assert.equal(failed.status, 1)
      assert.equal(failed.stdout, '')
      assert.doesNotMatch(failed.stderr, /secret-example/)
    }
  })
}
