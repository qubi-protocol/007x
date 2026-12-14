import { evaluate } from '@qubi-protocol/007x-core'
import type { Decision, Journal, Observation, Receipt, RecoveryEvent, Scenario, ScenarioId } from '@qubi-protocol/007x-core'

const base = { origin: 'Base', destination: 'Arbitrum', buyToken: 'USDC' }

export const scenarios: readonly Scenario[] = Object.freeze([
  {
    ...base, id: 'million', title: 'The Missing Million',
    description: 'Lose contact with a seven-figure transfer. Recover the original submission and confirm delivery.',
    sellToken: 'USDC', sellAmount: '1000000', buyAmount: '1000000',
  },
  {
    ...base, id: 'refund', title: 'Wrong Currency?',
    description: 'A bridge expires after a swap. Trace why the refund lands on Base in USDC instead of WETH.',
    sellToken: 'WETH', sellAmount: '25', buyAmount: '75000',
  },
  {
    ...base, id: 'retry', title: 'Second Chance',
    description: 'The destination call runs out of gas. Watch 0x retry delivery without another signature.',
    sellToken: 'USDC', sellAmount: '250000', buyAmount: '250000',
  },
] satisfies Scenario[])
scenarios.forEach(scenario => Object.freeze(scenario))

// Synthetic, human-recognizable identifiers. No onchain or wallet operations.
const hashes = {
  million: ['a701', 'b701'],
  refund: ['a702', 'b702'],
  retry: ['a703', 'b703'],
} as const

const refundToken = '0x833589fcd6edb6e08f4c7c32d4f71b54bda02913'
const journalLimit = 1_024
const maxJsonBytes = 256 * 1024

function scenarioFor(id: ScenarioId): Scenario {
  const scenario = scenarios.find(item => item.id === id)
  if (!scenario) throw new Error('Unknown simulation scenario')
  return scenario
}

export function createJournal(id: ScenarioId): Journal {
  scenarioFor(id)
  return {
    version: 1,
    scenario: id,
    originChain: 8453,
    originTxHash: '0x' + hashes[id][0].repeat(16),
    quoteId: '0x' + hashes[id][0].repeat(8),
    events: [{ kind: 'submitted', at: 0 }],
  }
}

function observations(journal: Journal): Observation[] {
  const { scenario, originTxHash } = journal
  const txHash = '0x' + hashes[scenario][1].repeat(16)
  const settled = (BigInt(scenarioFor(scenario).buyAmount) * 1_000_000n).toString()
  const recovery = { chainId: 8453, token: refundToken }
  const stages: Observation[] = [
    { status: 'origin_tx_pending', txHash: originTxHash },
    { status: 'origin_tx_confirmed', txHash: originTxHash },
    { status: 'bridge_pending' },
  ]
  if (scenario === 'refund') {
    stages.push(
      { status: 'bridge_failed', failure: {
        status: 'refund_pending', reason: 'expired', recovery: { ...recovery, settledAmount: null },
      } },
      { status: 'bridge_failed', txHash, failure: {
        status: 'refund_succeeded', reason: 'expired', recovery: { ...recovery, settledAmount: settled },
      } },
    )
  } else {
    stages.push(
      scenario === 'retry'
        ? { status: 'bridge_failed', bridge: 'stargate', failure: { status: 'manual_action_required', reason: 'out_of_gas' } }
        : { status: 'bridge_pending' },
      { status: 'bridge_filled', txHash, settledBuyAmount: settled },
    )
  }
  return stages
}

function append(journal: Journal, event: RecoveryEvent): Journal {
  if (journal.events.length >= journalLimit) throw new Error('Journal event limit reached')
  const result = { ...journal, events: [...journal.events, event] }
  evaluate(result.events)
  return result
}

function tick(journal: Journal): number {
  return (journal.events.at(-1)?.at ?? 0) + 2_000
}

/** Advance one observation, never submit. Disconnected or completed transfers remain unchanged. */
export function advance(journal: Journal): Journal {
  if (inspect(journal).action !== 'poll') return journal
  const seen = journal.events.filter(event => event.kind === 'status').length
  const next = observations(journal)[seen]
  if (!next) return journal
  return append(journal, { at: tick(journal), kind: 'status', ...next })
}

export function disconnect(journal: Journal): Journal {
  if (inspect(journal).action !== 'poll') return journal
  return append(journal, { kind: 'disconnected', at: tick(journal) })
}

export function reconnect(journal: Journal): Journal {
  if (inspect(journal).action !== 'reconnect') return journal
  return append(journal, { kind: 'reconnected', at: tick(journal) })
}

/** A reproducible run with an interruption after the first poll. */
export function replay(id: ScenarioId): Journal {
  let run = reconnect(disconnect(advance(createJournal(id))))
  for (;;) {
    const next = advance(run)
    if (next === run) return run
    run = next
  }
}

export function inspect(journal: Journal, count = journal.events.length): Decision {
  if (!Number.isInteger(count) || count < 0 || count > journal.events.length) {
    throw new RangeError('Invalid event count')
  }
  return evaluate(journal.events.slice(0, count))
}

function decimalUsdc(value: string): string {
  if (!/^\d+$/.test(value)) throw new Error('Invalid USDC base units')
  const units = value.padStart(7, '0')
  const decimals = units.slice(-6).replace(/0+$/, '')
  return units.slice(0, -6) + (decimals ? '.' + decimals : '')
}

/** A simulation receipt is based on settlement evidence, never a quote or retry hash. */
export function receipt(journal: Journal, count = journal.events.length): Receipt | null {
  const { state } = inspect(journal, count)
  const event = journal.events[count - 1]
  if (!event || event.kind !== 'status' || !event.txHash) return null
  if (state !== 'delivered' && state !== 'refunded') return null
  // A raw provider observation must never inherit the demo's Arbitrum/USDC label.
  // Only the original fixture can produce this synthetic receipt.
  try {
    restore(JSON.stringify({ ...journal, events: journal.events.slice(0, count) }))
  } catch {
    return null
  }
  if (state === 'delivered' && event.settledBuyAmount) {
    return {
      chain: 'Arbitrum', chainId: 42161, token: 'USDC', txHash: event.txHash,
      amount: decimalUsdc(event.settledBuyAmount),
    }
  }
  const recovery = event.failure?.recovery
  if (state === 'refunded' && recovery?.chainId === 8453 && recovery.token === refundToken && recovery.settledAmount) {
    return {
      chain: 'Base', chainId: recovery.chainId, token: 'USDC', txHash: event.txHash,
      amount: decimalUsdc(recovery.settledAmount),
    }
  }
  return null
}

// Compare against the small canonical fixture tree, accepting unordered JSON object keys.
function matches(input: unknown, expected: unknown): boolean {
  if (input === expected) return true
  if (!input || typeof input !== 'object' || !expected || typeof expected !== 'object') return false
  if (Array.isArray(input) !== Array.isArray(expected)) return false
  return Object.keys(input).length === Object.keys(expected).length
    && Object.entries(expected).every(([key, value]) => Object.hasOwn(input, key)
      && matches((input as Record<string, unknown>)[key], value))
}

/** Validate untrusted local storage or an exported synthetic journal, including all evidence. */
export function restore(json: string): Journal {
  if (typeof json !== 'string' || json.length > maxJsonBytes || new TextEncoder().encode(json).length > maxJsonBytes) {
    throw new Error('Expected a journal up to 256 KiB')
  }
  const input = JSON.parse(json)
  if (!Array.isArray(input?.events) || input.events.length < 1 || input.events.length > journalLimit) {
    throw new Error('Invalid journal length')
  }
  const result = createJournal(input.scenario)
  const steps = observations(result)
  let index = 0
  for (const event of input.events.slice(1)) {
    const at = tick(result)
    if (event?.kind === 'disconnected' || event?.kind === 'reconnected') {
      result.events.push({ kind: event.kind, at })
    } else if (event?.kind === 'status' && steps[index]) {
      const observation = steps[index++]!
      // The original v1 Second Chance fixture predates explicit bridge identity.
      // Migrate only this exact built-in fixture. All other fields are compared below.
      if (observation.bridge === 'stargate' && !Object.hasOwn(event, 'bridge')) {
        event.bridge = observation.bridge
      }
      result.events.push({ at, kind: 'status', ...observation })
    } else {
      throw new Error('Unexpected journal event')
    }
  }
  if (!matches(input, result)) throw new Error('Journal does not match the simulation')
  evaluate(result.events)
  return result
}

export function describe(event: RecoveryEvent): { title: string, detail: string } {
  switch (event.kind) {
    case 'submitted': return { title: 'Transfer submitted', detail: 'Saved the origin hash and quote ID before polling.' }
    case 'disconnected': return { title: 'Connection lost', detail: 'Status checks paused. Settlement may still be in progress.' }
    case 'reconnected': return { title: 'Connection restored', detail: 'Resumed checks with the original hash. No new submission.' }
  }
  switch (event.status) {
    case 'origin_tx_pending': return { title: 'Origin pending', detail: 'Waiting for the origin transaction receipt.' }
    case 'origin_tx_succeeded': return { title: 'Review required', detail: 'Origin status alone cannot establish delivery. Do not send again.' }
    case 'origin_tx_confirmed': return { title: 'Origin confirmed', detail: 'The receipt confirms execution on the origin chain.' }
    case 'origin_tx_reverted': return { title: 'Origin reverted', detail: 'Execution reverted on the origin chain.' }
    case 'bridge_pending': return { title: 'Bridge in transit', detail: 'Waiting for delivery on the destination chain.' }
    case 'bridge_filled': return { title: 'Delivery confirmed', detail: 'The bridge reports that the destination received the funds.' }
    case 'bridge_failed': {
      switch (event.failure?.status) {
        case 'refund_pending': return { title: 'Refund pending', detail: 'The route expired. The bridge is processing a refund.' }
        case 'refund_succeeded':
        case 'manual_action_required':
        case 'failed': {
          const decision = evaluate([{ kind: 'submitted', at: 0 }, event])
          const title = decision.state === 'refunded' ? 'Refund confirmed'
            : decision.state === 'failed' ? 'Recovery failed'
            : decision.state === 'support' ? 'Contact 0x support'
            : decision.state === 'retrying' ? 'Destination retry' : 'Review required'
          return { title, detail: walletGuidance(decision) }
        }
        case 'no_actions_required': return { title: 'Funds retained', detail: 'The bridge did not move funds off the origin chain.' }
        default: return { title: 'Review required', detail: 'Inspect the failure data before taking any action.' }
      }
    }
    case 'unknown': return { title: 'Unknown outcome', detail: 'No reliable settlement evidence is available.' }
  }
}

/** The support reference belongs to 0x. Never substitute the request ID of our own HTTP service. */
export function walletGuidance(decision: Decision): string {
  if (decision.action === 'support') {
    return decision.reason + (decision.zid
      ? ' Reference (zid) ' + decision.zid + '.'
      : ' The support reference is missing. Keep the original transaction ID.')
  }
  if (decision.action === 'review') return 'Do not send again. ' + decision.reason
  return decision.reason
}
