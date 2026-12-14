import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { matchReceipt } from '../dist/index.js'
import { verifyTransfer } from '../../../scripts/verify-transfer.mjs'

const file = new URL('../../../docs/evm-transfer.json', import.meta.url)
const archive = JSON.parse(await readFile(file, 'utf8'))
const expected = {
  chainId: 42161,
  txHash: '0xfa2217c8a617b8f564c0c0c8e7b405baf6939421cf97b5f90760851c61c7ed7c',
  token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
  settledBuyAmount: '8773803',
}
const recipient = '0x43244df83f1650c0ee034028c4c9add6fa16f651'

test('Across deposit 6551136 joins the approval, origin calldata and destination logs offline', () => {
  const script = fileURLToPath(new URL('../../../scripts/verify-transfer.mjs', import.meta.url))
  const report = JSON.parse(execFileSync(process.execPath, [script, '--offline'], { encoding: 'utf8' }))
  assert.deepEqual(report, { source: 'archive only', ...verifyTransfer(archive) })
  assert.equal(report.provider0x, 'unavailable')
  assert.equal(report.acrossDepositId, '6551136')
  assert.equal(report.approval.spender, '0x09aea4b2242abc8bb4bb78d537a67a245a7bec64')
  assert.equal(report.approval.allowance, '8780000')
  assert.equal(report.origin.amount, report.approval.allowance)
  assert.equal(report.origin.txHash, '0x6dd38bdfa38b2dd71f45df8137249c728fc3c2f0c3a14b5ad540aa7af3e2596b')
  assert.equal(report.destination.txHash, expected.txHash)
  assert.equal(report.destination.token, expected.token)
  assert.equal(report.destination.amount, expected.settledBuyAmount)
  assert.equal(report.destination.recipient, recipient)
  assert.deepEqual([report.approval, report.origin, report.destination].map(row => row.gasUsed), [55437, 73709, 106719])
})

test('the SDK checks the real destination receipt directly without inventing a 0x response', () => {
  const result = matchReceipt(expected, recipient, archive.fill)
  assert.equal(result.status, 'matched')
  assert.equal(result.recipient, recipient)
  assert.equal(result.settledBuyAmount, expected.settledBuyAmount)
  for (const change of [
    { chainId: 8453 }, { token: archive.approval.tx.to }, { txHash: archive.origin.tx.hash },
    { settledBuyAmount: '8773804' },
  ]) assert.equal(matchReceipt({ ...expected, ...change }, recipient, archive.fill).status, 'review')
  assert.equal(matchReceipt(expected, archive.origin.tx.from, archive.fill).status, 'review')
})

test('an unrelated approval, altered relay, misdirected payment or stale log invalidates the replay', () => {
  for (const change of [
    row => { row.approval.tx.input = row.approval.tx.input.replace(row.origin.tx.to.slice(2), '11'.repeat(20)) },
    row => { row.origin.receipt.logs[1].topics[2] = '0x' + '00'.repeat(32) },
    row => { row.fill.receipt.logs[0].topics[1] = '0x' + '00'.repeat(32) },
    row => { row.fill.tx.input = row.fill.tx.input.replace(recipient.slice(2), '22'.repeat(20)) },
    row => { row.fill.receipt.logs[1].topics[2] = '0x' + '00'.repeat(32) },
    row => { row.fill.receipt.logs[1].data = '0x' + '00'.repeat(32) },
    row => { row.fill.receipt.logs[1].address = row.approval.tx.to },
    row => { row.fill.receipt.logs[1].removed = true },
    row => { row.fill.receipt.logs[1].blockHash = row.origin.block.hash },
    row => { row.fill.receipt.status = '0x0' },
  ]) {
    const edited = structuredClone(archive)
    change(edited)
    assert.throws(() => verifyTransfer(edited), assert.AssertionError)
  }
})
