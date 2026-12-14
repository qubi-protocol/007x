import type { KeyObject } from 'node:crypto'
import { restore, type Journal } from '@qubi-protocol/007x'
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
  const items = [{ id: itemId, plaintext: Buffer.from(json), recipientPublicKeys: [recipientPublicKey] }]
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

function readDelivery(bytes: Buffer) {
  if (!Buffer.isBuffer(bytes) || bytes.length > maxBatchBytes) throw new Error('Invalid qubi journal size')
  const batch = decodeBatch(bytes)
  if (batch.items.length !== 1 || batch.items[0]?.id !== itemId) throw new Error('Expected one 007X journal')
  return batch
}

/** The auditor authenticates the candidate against trusted owner pins and private witness material. */
export function auditJournal(
  delivery: Buffer, privateInventory: Buffer, pins: JournalPins, recipientPrivateKey: KeyObject,
): Acceptance {
  if (!Buffer.isBuffer(privateInventory) || privateInventory.length > maxInventoryBytes) {
    throw new Error('Invalid private inventory size')
  }
  const batch = readDelivery(delivery)
  const expectedDigest = batchDigest(batch)
  const audit = auditBatch({
    batch, expectedDigest, inventory: decodeInventory(privateInventory), trust: pins,
    recipientPrivateKeys: [recipientPrivateKey],
  })
  const item = audit.items[0]
  if (audit.itemCount !== 1 || item?.id !== itemId || item.recipientCount !== 1) {
    throw new Error('Expected one audited journal and one recipient')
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
