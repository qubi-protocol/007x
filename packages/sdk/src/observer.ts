import { evaluate } from '@qubi-protocol/007x-core'
import type { BridgeStatus, Decision, Failure, FailureStatus, Observation, Transfer } from '@qubi-protocol/007x-core'

export interface ReadOptions {
  /** Supply a mock in tests. The default uses the environment's fetch. */
  fetch?: typeof fetch
  signal?: AbortSignal
}

export interface OriginReceipt {
  status: 'confirmed' | 'reverted' | 'pending'
  blockNumber: string | null
}

const bridgeStatuses = new Set<BridgeStatus>([
  'origin_tx_pending', 'origin_tx_confirmed', 'origin_tx_reverted',
  'bridge_pending', 'bridge_failed', 'bridge_filled', 'unknown',
])
const failureStatuses = new Set<FailureStatus>([
  'refund_pending', 'refund_succeeded', 'manual_action_required', 'no_actions_required', 'failed',
])

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function validChain(chain: unknown): chain is number {
  return typeof chain === 'number' && Number.isSafeInteger(chain) && chain > 0
}

function validHash(hash: unknown): hash is string {
  return typeof hash === 'string' && /^0x[0-9a-fA-F]{64}$/.test(hash)
}

function amount(value: unknown): value is string {
  return typeof value === 'string' && /^\d{1,78}$/.test(value)
}

function validateReference(ref: Transfer): void {
  if (!validChain(ref.originChain) || !validHash(ref.originTxHash)
    || typeof ref.quoteId !== 'string' || !/^[A-Za-z0-9_-]{1,66}$/.test(ref.quoteId)) {
    throw new TypeError('Expected an EVM chain ID, transaction hash and quote ID')
  }
}

function parseFailure(data: unknown): Failure | undefined {
  if (!record(data) || !failureStatuses.has(data.status as FailureStatus)) return undefined
  const failure: Failure = { status: data.status as FailureStatus }
  if (typeof data.reason === 'string') failure.reason = data.reason
  const r = data.recovery
  if (record(r) && validChain(r.chainId) && typeof r.token === 'string'
      && /^0x[0-9a-fA-F]{40}$/.test(r.token)) {
    failure.recovery = {
      chainId: r.chainId,
      token: r.token,
      settledAmount: amount(r.settledAmount) ? r.settledAmount : null,
    }
  }
  return failure
}

function parseStatus(data: unknown, ref: Transfer): Observation {
  if (!record(data) || typeof data.status !== 'string') throw new Error('Malformed 0x response')
  const status = bridgeStatuses.has(data.status as BridgeStatus) ? data.status as BridgeStatus : 'unknown'
  const result: Observation = { status }
  if (typeof data.zid === 'string') result.zid = data.zid
  if (status === 'unknown') return result
  if (status !== 'bridge_failed' && data.failure != null) throw new Error('Conflicting 0x status and failure')
  const transactions: unknown[] = Array.isArray(data.transactions) ? data.transactions : []
  const origin = transactions.find(tx => record(tx) && tx.chainId === ref.originChain
    && validHash(tx.txHash) && tx.txHash.toLowerCase() === ref.originTxHash.toLowerCase())
  if (status !== 'origin_tx_pending' && !origin) throw new Error('Missing matching origin transaction in 0x status')

  if (status === 'bridge_failed') {
    const failure = parseFailure(data.failure)
    if (failure) result.failure = failure
    if (failure?.status === 'refund_succeeded' && failure.recovery && record(data.failure)
        && Array.isArray(data.failure.transactions)) {
      const tx: unknown = [...data.failure.transactions].reverse().find((tx: unknown) =>
        record(tx) && tx.chainId === failure.recovery?.chainId && validHash(tx.txHash))
      if (record(tx) && validHash(tx.txHash)) result.txHash = tx.txHash
    }
  } else if (status === 'bridge_filled') {
    const steps: unknown[] = Array.isArray(data.steps) ? data.steps : []
    const bridge = steps.find(step => record(step) && step.type === 'bridge')
    if (record(bridge) && amount(bridge.settledBuyAmount)) result.settledBuyAmount = bridge.settledBuyAmount
    const tx = [...transactions].reverse().find(tx => record(tx) && validChain(tx.chainId)
      && tx.chainId !== ref.originChain && validHash(tx.txHash))
    if (record(tx) && validHash(tx.txHash)) result.txHash = tx.txHash
  } else if (status.startsWith('origin_tx_')) result.txHash = ref.originTxHash
  return result
}

async function request(url: URL, init: RequestInit, options: ReadOptions): Promise<unknown> {
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    ...init, credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error('Read failed with HTTP ' + response.status)
  return response.json()
}

/** One read from 0x. Use server-side only. Never expose API keys to browser clients. */
export async function readStatus(ref: Transfer, options: ReadOptions & { apiKey: string }): Promise<Observation> {
  validateReference(ref)
  if (!options.apiKey?.trim()) throw new TypeError('Missing 0x API key')
  const url = new URL('https://api.0x.org/cross-chain/status')
  url.searchParams.set('originChain', String(ref.originChain))
  url.searchParams.set('originTxHash', ref.originTxHash)
  url.searchParams.set('quoteId', ref.quoteId)
  const data = await request(url, { method: 'GET', headers: { '0x-api-key': options.apiKey } }, options)
  return parseStatus(data, ref)
}

/** Connect only to a trusted operator-configured RPC. A null receipt means pending or unavailable. */
export async function reconcileOrigin(ref: Transfer, options: ReadOptions & { rpcUrl: string }): Promise<OriginReceipt> {
  validateReference(ref)
  const url = new URL(options.rpcUrl)
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('Expected an HTTPS RPC URL')
  async function rpc(id: number, method: string, params: string[]): Promise<unknown> {
    const data = await request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
    }, options)
    if (!record(data) || data.jsonrpc !== '2.0' || data.id !== id || data.error || !('result' in data)) {
      throw new Error('Invalid JSON-RPC response for ' + method)
    }
    return data.result
  }
  const chain = await rpc(1, 'eth_chainId', [])
  if (typeof chain !== 'string' || !/^0x[0-9a-fA-F]+$/.test(chain) || BigInt(chain) !== BigInt(ref.originChain)) {
    throw new Error('Wrong origin network')
  }
  const rx = await rpc(2, 'eth_getTransactionReceipt', [ref.originTxHash])
  if (rx === null) return { status: 'pending', blockNumber: null }
  if (!record(rx) || !validHash(rx.transactionHash)
    || rx.transactionHash.toLowerCase() !== ref.originTxHash.toLowerCase()
    || typeof rx.blockNumber !== 'string' || !/^0x[0-9a-fA-F]+$/.test(rx.blockNumber)
    || (rx.status !== '0x1' && rx.status !== '0x0')) {
    throw new Error('Malformed or unrelated origin receipt')
  }
  return { status: rx.status === '0x1' ? 'confirmed' : 'reverted', blockNumber: rx.blockNumber }
}

/** A single read-only check, not a settlement or finality guarantee. Fail closed on disagreement. */
export async function checkTransfer(
  ref: Transfer, options: ReadOptions & { rpcUrl: string, apiKey: string },
): Promise<{ observation: Observation, origin: OriginReceipt, decision: Decision }> {
  const [observation, origin] = await Promise.all([readStatus(ref, options), reconcileOrigin(ref, options)])
  const expected = observation.status === 'origin_tx_reverted' ? 'reverted'
    : observation.status === 'origin_tx_pending' ? 'pending' : 'confirmed'
  const conflict = observation.status !== 'unknown' && origin.status !== expected
  const evidence: Observation = conflict ? { status: 'unknown' } : observation
  const decision = evaluate([{ kind: 'submitted', at: 0 }, { kind: 'status', at: 1, ...evidence }])
  if (conflict) decision.reason = 'Origin receipt and 0x disagree. Recheck the same transfer.'
  return { observation, origin, decision }
}
