#!/usr/bin/env node
import { inspect, replay, restore } from '@qubi-protocol/007x'

async function readJournal(): Promise<string> {
  const chunks: Buffer[] = []
  let bytes = 0
  if (!process.stdin.isTTY) {
    for await (const chunk of process.stdin) {
      bytes += chunk.length
      if (bytes > 256 * 1024) throw new Error('Journal exceeds 256 KiB')
      chunks.push(chunk)
    }
  }
  if (!bytes) return JSON.stringify(replay('million'))
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks))
}

async function run() {
  const incident = process.argv.length === 3 && process.argv[2] === '--incident'
  if (process.argv.length !== 2 && !incident) throw new Error('Use --incident or omit flags, with a journal on standard input')
  if (Number(process.versions.node.split('.')[0]) < 26) throw new Error('qubi requires Node.js 26 or later')
  const { generateKeys, sealJournal, auditJournal, openJournal, qubiVersion, auditIncident } = await import('./index.js')
  const { decodeBatch, encodeBatch } = await import('@qubi-protocol/sdk')
  const json = await readJournal()
  if (incident) {
    console.log(JSON.stringify(auditIncident(restore(json)), null, 2))
    return
  }
  const { owner, recipient } = generateKeys()
  const { delivery, privateInventory, pins } = sealJournal(json, owner, recipient.publicKey)
  const accepted = auditJournal(delivery, privateInventory, pins, recipient.privateKey)
  const { journal, plaintext } = openJournal(delivery, pins, accepted, recipient.privateKey)
  if (!plaintext.equals(Buffer.from(json))) throw new Error('Round-trip verification failed')

  // Change one encrypted byte using the public batch codec. The original stays untouched.
  const altered = decodeBatch(delivery)
  const body = altered.items[0]!.envelope.body
  body[0] = body[0]! ^ 1
  const tamperedDelivery = encodeBatch(altered)
  let tamperRejected = false
  try {
    openJournal(tamperedDelivery, pins, accepted, recipient.privateKey)
  } catch {
    tamperRejected = true
  }
  if (!tamperRejected) throw new Error('Changed ciphertext was accepted')

  console.log(JSON.stringify({
    simulation: true, scenario: journal.scenario, state: inspect(journal).state,
    sdk: '@qubi-protocol/sdk@' + qubiVersion, format: 'qubi/batch/v1',
    audit: 'local with recipient witness', plaintextBytes: accepted.plaintextBytes,
    sealedBytes: delivery.length, acceptedDigest: accepted.expectedDigest.toString('hex'),
    byteExact: true, tamperRejected,
  }, null, 2))
}

run().catch((error: unknown) => {
  // JSON parser diagnostics can include snippets of the input. Keep those private.
  const code = (error as NodeJS.ErrnoException)?.code
  console.error(code === 'ERR_MODULE_NOT_FOUND'
    ? 'Install the optional SDK and build the workspaces before running the demo.'
    : error instanceof SyntaxError ? 'Invalid journal JSON.'
    : error instanceof Error ? error.message : 'Could not audit journal.')
  process.exitCode = 1
})
