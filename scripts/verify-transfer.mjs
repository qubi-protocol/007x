// A historical replay of one direct Across deposit, not a general bridge decoder.
// No npm dependencies. All network methods are read-only. See docs/evm-transfer.md.
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { pathToFileURL } from 'node:url'

const base = {
  id: '0x2105', pool: '0x09aea4b2242abc8bb4bb78d537a67a245a7bec64',
  token: '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913',
}
const arb = {
  id: '0xa4b1', pool: '0xe35e9842fceaca96570b734083f4a58e8f7c5f2a',
  token: '0xaf88d065e77c8cc2239327c5edb3a432268e5831',
}
const approvalTopic = '0x8c5be1e5ebec7d5bd14f71427d1e84f3dd0314c0f7b2291e5b200ac8c7c3b925'
const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'
const depositTopic = '0x32ed1a409ef04c7b0227189c3a103dc5ac10e775a15b785dcc510201f7c25ad3'
const fillTopic = '0x44b559f101f8fbcc8a0ea43fa91a05a729a5ea6e14a7c75aa750374690137208'
const depositId = 6551136n
const word = value => '0x' + BigInt(value).toString(16).padStart(64, '0')
const units = value => BigInt(value).toString()
const usdc = value => (BigInt(value) / 1000000n) + '.' + (BigInt(value) % 1000000n).toString().padStart(6, '0')
const address = value => {
  assert.match(value, /^0x0{24}[0-9a-f]{40}$/)
  return '0x' + value.slice(-40)
}
function decode(data, count, prefix = '0x', suffix = '') {
  assert.ok(data.startsWith(prefix) && data.endsWith(suffix), 'Unexpected selector or suffix')
  assert.equal(data.length, prefix.length + count * 64 + suffix.length, 'Unexpected ABI length')
  const bytes = data.slice(prefix.length, data.length - suffix.length)
  assert.match(bytes, /^[0-9a-f]+$/)
  return bytes.match(/.{64}/g).map(hex => '0x' + hex)
}

function checkTransaction(record, chain, to, expectedLogs) {
  const { tx, receipt, block } = record
  assert.equal(record.chainId, chain.id)
  assert.equal(tx.chainId, chain.id)
  assert.equal(tx.to, to)
  assert.equal(tx.value, '0x0')
  assert.equal(receipt.status, '0x1')
  assert.equal(receipt.to, tx.to)
  assert.equal(receipt.from, tx.from)
  assert.match(tx.hash, /^0x[0-9a-f]{64}$/)
  assert.match(block.hash, /^0x[0-9a-f]{64}$/)
  assert.equal(tx.blockHash, block.hash)
  assert.equal(tx.blockNumber, block.number)
  assert.ok(BigInt(receipt.gasUsed) > 0n)
  assert.equal(receipt.logs.length, expectedLogs)
  for (const part of [receipt, ...receipt.logs]) {
    assert.equal(part.transactionHash, tx.hash)
    assert.equal(part.blockHash, block.hash)
    assert.equal(part.blockNumber, block.number)
    assert.equal(part.transactionIndex, tx.transactionIndex)
  }
  for (const log of receipt.logs) assert.equal(log.removed, false)
  return {
    chainId: Number(chain.id), txHash: tx.hash, blockNumber: Number(block.number),
    blockHash: block.hash, timeUTC: new Date(Number(block.timestamp) * 1000).toISOString(),
    gasUsed: Number(receipt.gasUsed),
  }
}

function event(record, contract, topic) {
  const logs = record.receipt.logs.filter(log => log.address === contract && log.topics[0] === topic)
  assert.equal(logs.length, 1, 'Expected a unique event from ' + contract)
  return logs[0]
}

function checkTokenEvent(record, token, topic, sender, target, amount) {
  const log = event(record, token, topic)
  assert.deepEqual(log.topics, [topic, sender, target])
  assert.equal(log.data, amount)
  return Number(log.logIndex)
}

export function verifyTransfer({ approval, origin, fill }) {
  const approved = checkTransaction(approval, base, base.token, 1)
  const deposited = checkTransaction(origin, base, base.pool, 2)
  const delivered = checkTransaction(fill, arb, arb.pool, 2)
  assert.ok(approved.blockNumber < deposited.blockNumber)
  assert.equal(approval.tx.from, origin.tx.from)

  // This call includes three trailing bytes after the empty ABI message.
  const [owner, recipient, input, output, sold, bought, network, relayer, quote, deadline, duration, offset, size] =
    decode(origin.tx.input, 13, '0xad5425c6', '73c0de')
  assert.equal(address(owner), origin.tx.from)
  assert.equal(address(input), base.token)
  assert.equal(address(output), arb.token)
  assert.equal(network, word(arb.id))
  assert.equal(address(relayer), fill.tx.from)
  assert.equal(offset, word(384))
  assert.equal(size, word(0))
  assert.ok(BigInt(bought) > 0n && BigInt(sold) >= BigInt(bought))
  assert.deepEqual(decode(approval.tx.input, 2, '0x095ea7b3'), [word(base.pool), sold])
  const allowanceIndex = checkTokenEvent(approval, base.token, approvalTopic, owner, word(base.pool), sold)
  const inputIndex = checkTokenEvent(origin, base.token, transferTopic, owner, word(base.pool), sold)

  const deposit = event(origin, base.pool, depositTopic)
  assert.deepEqual(deposit.topics, [depositTopic, network, word(depositId), owner])
  const exclusivity = word(BigInt(origin.block.timestamp) + BigInt(duration))
  assert.deepEqual(decode(deposit.data, 11), [
    input, output, sold, bought, quote, deadline, exclusivity, recipient, relayer, word(320), word(0),
  ])

  // Match the full relay tuple and the actual recipient/amount in the execution
  // fields, so a changed relay cannot pass on its deposit ID alone.
  assert.deepEqual(decode(fill.tx.input, 16, '0xdeff4b24'), [
    word(96), word(base.id), relayer, owner, recipient, relayer, input, output,
    sold, bought, word(base.id), word(depositId), deadline, exclusivity, word(384), word(0),
  ])
  const relay = event(fill, arb.pool, fillTopic)
  assert.deepEqual(relay.topics, [fillTopic, word(base.id), deposit.topics[2], relayer])
  assert.deepEqual(decode(relay.data, 15), [
    input, output, sold, bought, word(base.id), deadline, exclusivity, relayer, owner,
    recipient, word(0), recipient, word(0), bought, word(0),
  ])
  const outputIndex = checkTokenEvent(fill, arb.token, transferTopic, relayer, recipient, bought)
  return {
    acrossDepositId: units(depositId), provider0x: 'unavailable',
    approval: { ...approved, spender: base.pool, logIndex: allowanceIndex, allowance: units(sold) },
    origin: { ...deposited, depositor: address(owner), token: address(input), logIndex: inputIndex,
      amount: units(sold), usdc: usdc(sold) },
    destination: { ...delivered, recipient: address(recipient), token: address(output), logIndex: outputIndex,
      amount: units(bought), usdc: usdc(bought) },
  }
}

const take = (object, keys) => Object.fromEntries(keys.split(' ').map(key => [key, object[key]]))
export function snapshot(chainId, tx, receipt, block) {
  return {
    chainId,
    block: take(block, 'number hash timestamp'),
    tx: take(tx, 'chainId hash blockNumber blockHash transactionIndex from to value input'),
    receipt: {
      ...take(receipt, 'transactionHash blockNumber blockHash transactionIndex from to gasUsed status'),
      logs: receipt.logs.map(log => take(log,
        'transactionHash blockNumber blockHash transactionIndex logIndex address topics data removed')),
    },
  }
}

function reader(url, chain) {
  assert.equal(new URL(url).protocol, 'https:')
  async function rpc(method, params) {
    const response = await fetch(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, id: 1 }),
      signal: AbortSignal.timeout(15000), redirect: 'error',
    })
    assert.ok(response.ok, method + ' failed with HTTP ' + response.status)
    const body = await response.json()
    assert.ok(body.id === 1 && body.jsonrpc === '2.0' && !body.error && body.result != null,
      'RPC could not supply ' + method + ' for chain ' + Number(chain.id))
    return body.result
  }

  return async (number, contract, topics) => {
    const chainId = await rpc('eth_chainId', [])
    assert.equal(chainId, chain.id, 'Unexpected RPC network')
    const block = await rpc('eth_getBlockByNumber', [number, false])
    assert.equal(block.number, number)
    const logs = await rpc('eth_getLogs', [{ blockHash: block.hash, address: contract, topics }])
    assert.equal(logs.length, 1, 'Expected one matching event in the pinned block')
    const hash = logs[0].transactionHash
    const tx = await rpc('eth_getTransactionByHash', [hash])
    const receipt = await rpc('eth_getTransactionReceipt', [hash])
    assert.equal(tx.hash, hash)
    assert.equal(block.transactions[Number(tx.transactionIndex)], hash)
    return snapshot(chainId, tx, receipt, block)
  }
}

async function readLive(archive) {
  const fromBase = reader(process.env.BASE_RPC_URL || 'https://base-rpc.publicnode.com', base)
  const fromArb = reader(process.env.ARBITRUM_RPC_URL || 'https://arb1.arbitrum.io/rpc', arb)
  const origin = await fromBase(archive.origin.block.number, base.pool, [depositTopic, word(arb.id), word(depositId)])
  const approval = await fromBase(archive.approval.block.number, base.token, [approvalTopic, word(origin.tx.from), word(base.pool)])
  const fill = await fromArb(archive.fill.block.number, arb.pool, [fillTopic, word(base.id), word(depositId)])
  return { approval, origin, fill }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2)
  assert.ok(!args.length || (args.length === 1 && args[0] === '--offline'),
    'Usage: node scripts/verify-transfer.mjs [--offline]')
  const archive = JSON.parse(await readFile(new URL('../docs/evm-transfer.json', import.meta.url), 'utf8'))
  const live = !args.length
  const records = live ? await readLive(archive) : archive
  const result = verifyTransfer(records)
  if (live) assert.deepEqual(records, archive, 'Live chain evidence differs from the archived records')
  console.log(JSON.stringify({ source: live ? 'live RPC and archive' : 'archive only', ...result }, null, 2))
}
