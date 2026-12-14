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

/** Save these expectations from the chosen quote and its intended recipient. */
export interface DestinationExpectation {
  chainId: number
  bridge: string
  token: string
  recipient: string
}

export interface BoundLeg {
  chainId: number
  token: string
  txHash: string
  settledBuyAmount: string
}

/** Raw result values from eth_chainId and eth_getTransactionReceipt. */
export interface DestinationRpc {
  chainId: unknown
  receipt: unknown
}

export type DestinationEvidence =
  | { status: 'not_observed' | 'review', reason: string }
  | (BoundLeg & { status: 'provider_only', reason: string })
  | (BoundLeg & { status: 'matched', reason: string, recipient: string, blockNumber: string })

export interface TransferCheck {
  observation: Observation
  origin: OriginReceipt
  /** Evidence about progress, separate from the provider's transfer identity. */
  originDisagreement?: string
  decision: Decision
  destination: DestinationEvidence
}

type StatusOptions = ReadOptions & { apiKey: string, destination?: DestinationExpectation }
type CheckOptions = ReadOptions & {
  apiKey: string
  rpcUrl: string
  destination?: DestinationExpectation & { rpcUrl?: string }
}

const bridgeStatuses = new Set<BridgeStatus>([
  'origin_tx_pending', 'origin_tx_succeeded', 'origin_tx_confirmed', 'origin_tx_reverted',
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

function validAddress(value: unknown): value is string {
  return typeof value === 'string' && /^0x[0-9a-fA-F]{40}$/.test(value) && !/^0x0{40}$/.test(value)
}

function identifier(value: unknown): value is string {
  return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,128}$/.test(value)
}

function amount(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9]\d{0,77}$/.test(value) && BigInt(value) < (1n << 256n)
}

function quantity(value: unknown): value is string {
  return typeof value === 'string' && /^0x(?:0|[1-9a-fA-F][0-9a-fA-F]{0,63})$/.test(value)
}

function network(value: unknown, expected: number): boolean {
  return quantity(value) && BigInt(value) === BigInt(expected)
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

function uniqueHash(rows: unknown, chain: number): string | undefined {
  if (!Array.isArray(rows)) return
  let hash: string | undefined
  for (const row of rows) {
    if (!record(row) || !validChain(row.chainId)) return
    if (row.chainId !== chain) continue
    if (hash || !validHash(row.txHash)) return
    hash = row.txHash.toLowerCase()
  }
  return hash
}

function includesHash(rows: unknown, chain: number, hash: string): boolean {
  return Array.isArray(rows) && rows.some((row: unknown) => record(row) && row.chainId === chain
    && validHash(row.txHash) && row.txHash.toLowerCase() === hash.toLowerCase())
}

function bridgeSteps(steps: unknown): Record<string, unknown>[] {
  if (!Array.isArray(steps)) return []
  return steps.filter((step: unknown) => record(step) && step.type === 'bridge')
}

function parseStatus(data: Record<string, unknown>, ref: Transfer): Observation {
  if (typeof data.status !== 'string') throw new Error('Malformed 0x response')
  const status = bridgeStatuses.has(data.status as BridgeStatus) ? data.status as BridgeStatus : 'unknown'
  const result: Observation = { status }
  if (status === 'unknown') return result
  for (const name of ['zid', 'bridge'] as const) {
    const id = data[name]
    if (id === undefined) continue
    if (!identifier(id)) throw new Error('Malformed 0x ' + name)
    result[name] = id
  }
  const legs = bridgeSteps(data.steps)
  if (!result.bridge && legs.length === 1 && legs[0]?.originChainId === ref.originChain && identifier(legs[0].bridge)) {
    result.bridge = legs[0].bridge
  }

  if (status === 'bridge_failed') {
    const failure = parseFailure(data.failure)
    if (failure) result.failure = failure
    if (failure?.status === 'refund_succeeded' && failure.recovery && record(data.failure)) {
      const hash = uniqueHash(data.failure.transactions, failure.recovery.chainId)
      if (hash) result.txHash = hash
    }
  } else if (status.startsWith('origin_tx_')) result.txHash = ref.originTxHash
  return result
}

function providerConflict(
  data: Record<string, unknown>, ref: Transfer, observation: Observation, expected?: DestinationExpectation,
): string | undefined {
  const { status, bridge } = observation
  if (status === 'unknown') return
  if (status !== 'bridge_failed' && data.failure != null) return 'Conflicting 0x status and failure.'
  if (data.quoteId !== undefined && data.quoteId !== ref.quoteId) return 'Conflicting quote ID.'
  if (status === 'origin_tx_pending' && (data.transactions == null ||
    (Array.isArray(data.transactions) && data.transactions.length === 0))) return
  if (!includesHash(data.transactions, ref.originChain, ref.originTxHash)) {
    return 'Missing matching origin transaction in 0x status.'
  }
  if (expected && bridge && (!identifier(expected.bridge) || expected.bridge.toLowerCase() !== bridge.toLowerCase())) {
    return 'Conflicting bridge identity. Check the original transfer.'
  }
  if (status !== 'bridge_failed') return
  if (observation.failure?.status === 'manual_action_required' && record(data.failure)
    && record(data.failure.recovery)) {
    const info = data.failure.recovery
    if (info.manualTransaction != null || (expected && info.chainId !== expected.chainId)) {
      return 'Unexpected recovery instructions. Review the original transfer.'
    }
  }
  const legs = bridgeSteps(data.steps)
  // A top-level transaction list can also contain unrelated approvals. Bind to
  // the selected bridge step or require an unambiguous standalone origin.
  if (legs.length > 1 || (data.steps !== undefined && legs.length === 0)
    || (expected && !bridge) || (!bridge && observation.failure?.status === 'failed')
    || legs.some(leg => !identifier(leg.bridge) || leg.originChainId !== ref.originChain
      || leg.bridge.toLowerCase() !== bridge?.toLowerCase() || (expected && leg.destinationChainId !== expected.chainId))
    || uniqueHash(legs.length ? legs[0]!.transactions : data.transactions, ref.originChain) !== ref.originTxHash.toLowerCase()) {
    return 'Conflicting or ambiguous bridge details. Check the original transfer.'
  }
}

function review(reason: string): DestinationEvidence {
  return { status: 'review', reason }
}

// keccak256("Transfer(address,address,uint256)"). A standard ERC-20 transfer has
// two indexed addresses and exactly one non-indexed uint256 value.
const transferTopic = '0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef'

/** Compare an independently sourced ERC-20 transfer expectation with destination evidence.
 * This establishes no provider status, route identity or transaction finality. */
export function matchReceipt(expected: BoundLeg, recipient: string, rpc: DestinationRpc): DestinationEvidence {
  if (!record(expected) || !validChain(expected.chainId) || !validHash(expected.txHash)
    || !validAddress(expected.token) || /^0xe{40}$/i.test(expected.token) || !amount(expected.settledBuyAmount)
    || !validAddress(recipient) || !record(rpc)) return review('Invalid destination receipt expectations.')
  const leg: BoundLeg = {
    chainId: expected.chainId, txHash: expected.txHash.toLowerCase(),
    token: expected.token.toLowerCase(), settledBuyAmount: expected.settledBuyAmount,
  }
  if (!network(rpc.chainId, leg.chainId)) return review('Wrong destination network.')
  const rx = rpc.receipt
  if (rx === null) return review('The destination receipt is pending or unavailable.')
  if (!record(rx) || !validHash(rx.transactionHash) || rx.transactionHash.toLowerCase() !== leg.txHash
    || !quantity(rx.blockNumber) || rx.status !== '0x1' || !Array.isArray(rx.logs)) {
    return review('Missing, reverted or unrelated destination receipt.')
  }
  const to = '0x' + recipient.slice(2).toLowerCase().padStart(64, '0')
  let incoming: bigint | undefined
  for (const log of rx.logs) {
    if (!record(log) || !validAddress(log.address) || !Array.isArray(log.topics)
      || (log.removed !== undefined && log.removed !== false)
      || (log.transactionHash !== undefined && (!validHash(log.transactionHash) || log.transactionHash.toLowerCase() !== leg.txHash))
      || (log.blockNumber !== undefined && log.blockNumber !== rx.blockNumber)) {
      return review('Malformed, removed or unrelated destination log.')
    }
    if (log.address.toLowerCase() !== leg.token) continue
    const [topic, from, target] = log.topics
    if (!validHash(topic) || topic.toLowerCase() !== transferTopic) continue
    if (log.topics.length !== 3 || !validHash(from) || !validHash(target)
      || !/^0x0{24}/.test(from) || !/^0x0{24}/.test(target) || !validHash(log.data)) {
      return review('Malformed ERC-20 Transfer event.')
    }
    if (from.toLowerCase() === to) return review('The recipient also sent tokens in this transaction.')
    if (target.toLowerCase() !== to) continue
    if (incoming !== undefined) return review('Multiple transfers to the expected recipient.')
    incoming = BigInt(log.data)
  }
  if (incoming === undefined) return review('No Transfer from the expected token to the intended recipient.')
  if (incoming !== BigInt(leg.settledBuyAmount)) return review('Transfer amount differs from the settled bridge amount.')
  return {
    ...leg, status: 'matched', recipient, blockNumber: rx.blockNumber,
    reason: 'Destination RPC receipt and ERC-20 Transfer match the expected transfer at this block.',
  }
}

/** Pure comparison of supplied 0x and RPC results. The caller authenticates their sources. */
export function matchDestination(
  ref: Transfer, expected: DestinationExpectation | undefined, data: unknown, rpc?: DestinationRpc,
): DestinationEvidence {
  validateReference(ref)
  if (!record(data) || !bridgeStatuses.has(data.status as BridgeStatus)) return review('Unrecognized provider status.')
  if (data.status !== 'bridge_filled') return { status: 'not_observed', reason: 'No destination fill reported.' }
  if (!expected || !validChain(expected.chainId) || expected.chainId === ref.originChain
    || !identifier(expected.bridge) || !validAddress(expected.token) || /^0xe{40}$/i.test(expected.token)
    || !validAddress(expected.recipient)) {
    return review('Supply a trusted destination chain, bridge, ERC-20 token and recipient.')
  }
  if (data.failure !== null || !Array.isArray(data.steps) || !identifier(data.zid)) {
    return review('Incomplete or conflicting provider fill.')
  }
  // Only one bridge leg between the nominated chains is supported. Never pair a
  // quoted amount from one step with a hash from a different step or retry.
  const legs = bridgeSteps(data.steps).filter(step => step.originChainId === ref.originChain
    && step.destinationChainId === expected.chainId)
  const [leg] = legs
  if (legs.length !== 1 || !record(leg)) return review('Missing or ambiguous bridge leg for the expected chains.')
  const bridge = expected.bridge.toLowerCase()
  const token = expected.token.toLowerCase()
  if (!identifier(leg.bridge) || leg.bridge.toLowerCase() !== bridge
    || (data.bridge !== undefined && (!identifier(data.bridge) || data.bridge.toLowerCase() !== bridge))
    || !validAddress(leg.buyToken) || leg.buyToken.toLowerCase() !== token || !amount(leg.settledBuyAmount)) {
    return review('Bridge, output token or settled amount does not match the expected leg.')
  }
  const origin = ref.originTxHash.toLowerCase()
  const txHash = uniqueHash(leg.transactions, expected.chainId)
  // Other transactions (swaps, retries) may share either network in the full list.
  if (!txHash || txHash === origin || !includesHash(data.transactions, expected.chainId, txHash)
    || uniqueHash(leg.transactions, ref.originChain) !== origin || !includesHash(data.transactions, ref.originChain, origin)) {
    return review('Missing, conflicting or ambiguous bridge transaction hashes.')
  }
  const bound = { chainId: expected.chainId, txHash, token, settledBuyAmount: leg.settledBuyAmount }
  if (rpc === undefined) {
    return { ...bound, status: 'provider_only', reason: '0x reports a fill. The destination RPC has not been checked.' }
  }
  return matchReceipt(bound, expected.recipient, rpc)
}

async function request(url: URL, init: RequestInit, options: ReadOptions): Promise<unknown> {
  const response = await (options.fetch ?? globalThis.fetch)(url, {
    ...init, credentials: 'omit', redirect: 'error', cache: 'no-store',
    signal: options.signal ?? AbortSignal.timeout(10_000),
  })
  if (!response.ok) throw new Error('Read failed with HTTP ' + response.status)
  return response.json()
}

async function readProvider(ref: Transfer, options: StatusOptions) {
  validateReference(ref)
  if (!options.apiKey?.trim()) throw new TypeError('Missing 0x API key')
  const url = new URL('https://api.0x.org/cross-chain/status')
  url.searchParams.set('originChain', String(ref.originChain))
  url.searchParams.set('originTxHash', ref.originTxHash)
  url.searchParams.set('quoteId', ref.quoteId)
  const data = await request(url, { method: 'GET', headers: { '0x-api-key': options.apiKey } }, options)
  if (!record(data)) throw new Error('Malformed 0x response')
  const observation = parseStatus(data, ref)
  const conflict = providerConflict(data, ref, observation, options.destination)
  // Discard the entire unbound response before it can reach the state machine,
  // UI, journal or a caller inspecting the raw observation.
  if (conflict) return { observation: { status: 'unknown' } as Observation, destination: review(conflict), conflict }
  const destination = observation.status === 'bridge_filled'
    ? matchDestination(ref, options.destination, data)
    : { status: 'not_observed' as const, reason: 'No destination fill reported.' }
  if (destination.status === 'provider_only') {
    observation.txHash = destination.txHash
    observation.settledBuyAmount = destination.settledBuyAmount
  }
  return { observation, destination, conflict }
}

/** One provider read. A fill without destination expectations carries no destination hash or amount. */
export async function readStatus(ref: Transfer, options: StatusOptions): Promise<Observation> {
  const { observation, destination, conflict } = await readProvider(ref, options)
  if (conflict) throw new Error(conflict)
  if (options.destination && destination.status === 'review') throw new Error(destination.reason)
  return observation
}

function rpcReader(rpcUrl: string, options: ReadOptions) {
  const url = new URL(rpcUrl)
  if (url.protocol !== 'https:' || url.username || url.password) throw new TypeError('Expected an HTTPS RPC URL')
  return async (id: number, method: string, params: string[]): Promise<unknown> => {
    const data = await request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', method, params, id }),
    }, options)
    if (!record(data) || data.jsonrpc !== '2.0' || data.id !== id || 'error' in data || !('result' in data)) {
      throw new Error('Invalid JSON-RPC response for ' + method)
    }
    return data.result
  }
}

/** Connect only to a trusted operator-configured RPC. A null receipt means pending or unavailable. */
export async function reconcileOrigin(ref: Transfer, options: ReadOptions & { rpcUrl: string }): Promise<OriginReceipt> {
  validateReference(ref)
  const rpc = rpcReader(options.rpcUrl, options)
  if (!network(await rpc(1, 'eth_chainId', []), ref.originChain)) throw new Error('Wrong origin network')
  const rx = await rpc(2, 'eth_getTransactionReceipt', [ref.originTxHash])
  if (rx === null) return { status: 'pending', blockNumber: null }
  if (!record(rx) || !validHash(rx.transactionHash)
    || rx.transactionHash.toLowerCase() !== ref.originTxHash.toLowerCase()
    || !quantity(rx.blockNumber)
    || (rx.status !== '0x1' && rx.status !== '0x0')) {
    throw new Error('Malformed or unrelated origin receipt')
  }
  return { status: rx.status === '0x1' ? 'confirmed' : 'reverted', blockNumber: rx.blockNumber }
}

/** A single read-only check, not a settlement or finality guarantee. Fail closed on disagreement. */
export async function checkTransfer(ref: Transfer, options: CheckOptions): Promise<TransferCheck> {
  const [provider, origin] = await Promise.all([readProvider(ref, options), reconcileOrigin(ref, options)])
  const { observation } = provider
  let { destination } = provider
  const expected = observation.status === 'origin_tx_reverted' ? 'reverted'
    : observation.status === 'origin_tx_pending' ? 'pending' : 'confirmed'
  const conflict = observation.status !== 'unknown' && observation.status !== 'origin_tx_succeeded' && origin.status !== expected
  const originDisagreement = 'Origin receipt and 0x disagree. Recheck the same transfer.'
  if (conflict) {
    destination = review(originDisagreement)
  } else if (destination.status === 'provider_only' && options.destination?.rpcUrl !== undefined) {
    const rpc = rpcReader(options.destination.rpcUrl, options)
    const chainId = await rpc(1, 'eth_chainId', [])
    const receipt = network(chainId, destination.chainId)
      ? await rpc(2, 'eth_getTransactionReceipt', [destination.txHash]) : null
    destination = matchReceipt(destination, options.destination.recipient, { chainId, receipt })
  }
  const decision = evaluate([{ kind: 'submitted', at: 0 }, { kind: 'status', at: 1, ...observation }])
  // Rust interprets the provider status. Apply stricter evidence requirements
  // to live reads without changing the deterministic synthetic journal format.
  const reason = destination.status === 'review' || destination.status === 'provider_only'
    ? destination.reason
    : observation.failure?.status === 'refund_succeeded' && !observation.txHash
      ? 'Missing or ambiguous recovery transaction. Review the refund.' : undefined
  if (reason) {
    if (conflict && decision.state === 'failed') {
      return { observation, origin, destination, originDisagreement, decision: { ...decision, reason: decision.reason + ' ' + reason } }
    }
    return { observation, origin, destination, ...(conflict ? { originDisagreement } : {}),
      decision: { ...decision, state: 'review', action: 'review', terminal: false, reason } }
  }
  if (destination.status === 'matched') {
    return { observation, origin, destination, decision: { ...decision, reason: destination.reason } }
  }
  return { observation, origin, destination, decision }
}

/** Time until the next read of the same transfer. A null delay pauses this
 * observation window. Only decision.terminal closes the transfer. */
export function recheckDelayMs(
  decision: { state: string, terminal: boolean }, completedRechecks = 0,
): number | null {
  if (decision.terminal || !Number.isSafeInteger(completedRechecks) || completedRechecks < 0) return null
  switch (decision.state) {
    case 'submitted':
    case 'confirmed':
    case 'bridging':
    case 'refunding':
    case 'retrying':
    case 'support':
      return [5_000, 10_000][completedRechecks] ?? null
    default:
      return null
  }
}
