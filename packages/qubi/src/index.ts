import { createHash, type KeyObject } from 'node:crypto'
import { investigate, restore, type Journal } from '@qubi-protocol/007x'
import {
  auditBatch, batchDigest, decodeBatch, decodeInventory, encodeBatch, encodeInventory,
  inventoryDigest, issueInventory, keygen, openBatchItem, sealBatch, version,
} from '@qubi-protocol/sdk'

const itemId = '007x-journal.json'
const maxBatchBytes = 1024 * 1024
const maxInventoryBytes = 128 * 1024

export const qubiVersion = version

export interface KeyPair {
  publicKey: KeyObject
  privateKey: KeyObject
}

export interface JournalPins {
  id: string
  epoch: number
  authorityPublicKey: KeyObject
  inventoryDigest: Buffer
}

export interface SealedJournal {
  /** Only these encrypted bytes go through the untrusted delivery channel. */
  delivery: Buffer
  /** Local audit witness. Keep private. */
  privateInventory: Buffer
  /** Authenticate these independently of the delivery. */
  pins: JournalPins
}

export interface Acceptance {
  expectedDigest: Buffer
  plaintextBytes: number
}

export function generateKeys(): { owner: KeyPair, recipient: KeyPair } {
  if (Number(process.versions.node.split('.')[0]) < 26) throw new Error('qubi requires Node.js 26 or later')
  return { owner: keygen('authority'), recipient: keygen('recipient') }
}

/** Validate before signing. Preserve the exact original JSON bytes, including whitespace. */
export function sealJournal(
  json: string, owner: KeyPair, recipientPublicKey: KeyObject,
  scope = { id: '007x-simulation', epoch: 1 },
): SealedJournal {
  restore(json)
  return sealRecord(itemId, Buffer.from(json), owner, recipientPublicKey, scope)
}

function sealRecord(
  name: string, plaintext: Buffer, owner: KeyPair, recipientPublicKey: KeyObject,
  scope: { id: string, epoch: number },
): SealedJournal {
  const items = [{ id: name, plaintext, recipientPublicKeys: [recipientPublicKey] }]
  const { id, epoch } = scope
  const inventory = issueInventory({ id, epoch, signingKey: owner.privateKey, items })
  const pins = {
    id, epoch, authorityPublicKey: owner.publicKey,
    inventoryDigest: inventoryDigest(inventory.signedInventory),
  }
  return {
    delivery: encodeBatch(sealBatch({ inventory, items, trust: pins })),
    privateInventory: encodeInventory(inventory),
    pins,
  }
}

function readDelivery(bytes: Buffer, name = itemId) {
  if (!Buffer.isBuffer(bytes) || bytes.length > maxBatchBytes) throw new Error('Invalid qubi journal size')
  const batch = decodeBatch(bytes)
  if (batch.items.length !== 1 || batch.items[0]?.id !== name) throw new Error('Unexpected 007X batch contents')
  return batch
}

/** The auditor authenticates the candidate against trusted owner pins and private witness material. */
export function auditJournal(
  delivery: Buffer, privateInventory: Buffer, pins: JournalPins, recipientPrivateKey: KeyObject,
): Acceptance {
  return auditRecord(itemId, delivery, privateInventory, pins, recipientPrivateKey)
}

function auditRecord(
  name: string, delivery: Buffer, privateInventory: Buffer, pins: JournalPins, recipientPrivateKey: KeyObject,
): Acceptance {
  if (!Buffer.isBuffer(privateInventory) || privateInventory.length > maxInventoryBytes) {
    throw new Error('Invalid private inventory size')
  }
  const batch = readDelivery(delivery, name)
  const expectedDigest = batchDigest(batch)
  const audit = auditBatch({
    batch, expectedDigest, inventory: decodeInventory(privateInventory), trust: pins,
    recipientPrivateKeys: [recipientPrivateKey],
  })
  const item = audit.items[0]
  if (audit.itemCount !== 1 || item?.id !== name || item.recipientCount !== 1) {
    throw new Error('Expected one audited file and one recipient')
  }
  // Only now is the candidate digest an accepted pin.
  return { expectedDigest, plaintextBytes: item.plaintextBytes }
}

/** Supply the authenticated audit result separately. Never derive the accepted pin from the incoming bytes. */
export function openJournal(
  delivery: Buffer, pins: JournalPins, accepted: Acceptance, recipientPrivateKey: KeyObject,
): { journal: Journal, plaintext: Buffer } {
  const plaintext = openBatchItem({
    batch: readDelivery(delivery), itemId, trust: pins,
    expectedDigest: accepted.expectedDigest, privateKey: recipientPrivateKey,
  })
  if (plaintext.length !== accepted.plaintextBytes) throw new Error('Unexpected journal byte count')
  const json = new TextDecoder('utf-8', { fatal: true }).decode(plaintext)
  return { journal: restore(json), plaintext }
}

/** Recompute a report from observed events. Never trust a caller-supplied diagnosis. */
export function auditIncident(journal: Journal) {
  const report = investigate(journal)
  const plaintext = Buffer.from(JSON.stringify(report))
  const name = '007x-incident.json'
  const { owner, recipient } = generateKeys()
  const { delivery, pins, privateInventory } = sealRecord(
    name, plaintext, owner, recipient.publicKey, { id: '007x-incident', epoch: 1 },
  )
  const accepted = auditRecord(name, delivery, privateInventory, pins, recipient.privateKey)
  const options = { itemId: name, trust: pins, expectedDigest: accepted.expectedDigest, privateKey: recipient.privateKey }
  const recovered = openBatchItem({ ...options, batch: readDelivery(delivery, name) })
  if (accepted.plaintextBytes !== plaintext.length || !recovered.equals(plaintext)) {
    throw new Error('Recovered report differs from approved bytes')
  }
  const changed = readDelivery(delivery, name)
  const body = changed.items[0]!.envelope.body
  body[0] = body[0]! ^ 1
  let tamperRejected = false
  try {
    openBatchItem({ ...options, batch: changed })
  } catch {
    tamperRejected = true
  }
  if (!tamperRejected) throw new Error('Changed incident was accepted')
  return {
    mode: 'simulation' as const, qubiVersion, scenario: report.journal.scenario,
    state: report.decision.state, diagnosis: report.diagnosis.code,
    sha256: createHash('sha256').update(plaintext).digest('hex'),
    acceptedDigest: accepted.expectedDigest.toString('hex'),
    plaintextBytes: plaintext.length, sealedBytes: delivery.length, byteExact: true, tamperRejected,
  }
}
