import type { Decision, Journal, Receipt } from '@qubi-protocol/007x-core'
import { inspect, receipt, restore } from './journal.js'

export interface IncidentReport {
  version: 1
  journal: Journal
  decision: Decision
  receipt: Receipt | null
  diagnosis: {
    code: 'tracking' | 'connection_lost' | 'destination_gas' | 'bridge_expired' | 'delivered' | 'refunded'
    headline: string
    detail: string
    next: string
    /** One-based index of the event supporting this diagnosis. */
    evidenceStep: number
  }
  metrics: {
    elapsedMs: number
    offlineMs: number
    lastStatusAgeMs: number | null
    observations: number
  }
}

type Diagnosis = IncidentReport['diagnosis']
type Cause = { code: 'destination_gas' | 'bridge_expired', step: number }

function diagnose(
  decision: Decision, result: Receipt | null, cause: Cause | undefined,
  lastStep: number, statusStep: number,
): Diagnosis {
  if (decision.state === 'disconnected') {
    return {
      code: 'connection_lost',
      headline: 'Connection lost',
      detail: 'Status checks paused. The outcome is still unknown.',
      next: 'Reconnect to check the original transfer.',
      evidenceStep: lastStep,
    }
  }

  // Keep the first observed cause after resolution, but make the next action current.
  if (cause?.code === 'destination_gas') {
    return {
      code: cause.code,
      headline: 'Destination ran out of gas',
      detail: result
        ? 'The retry delivered ' + result.token + ' on ' + result.chain + '.'
        : 'The destination call failed. A retry is in progress.',
      next: result ? 'Review the delivery receipt.' : 'Track the retry without a new signature.',
      evidenceStep: cause.step,
    }
  }
  if (cause?.code === 'bridge_expired') {
    return {
      code: cause.code,
      headline: 'Bridge transfer expired',
      detail: result
        ? 'The bridge returned ' + result.token + ' on ' + result.chain + '.'
        : 'The bridge started an automatic refund.',
      next: result ? 'Review the refund receipt.' : 'Wait for the simulated refund to settle.',
      evidenceStep: cause.step,
    }
  }
  if (result) {
    const refunded = decision.state === 'refunded'
    return {
      code: refunded ? 'refunded' : 'delivered',
      headline: refunded ? 'Refund confirmed' : 'Delivery confirmed',
      detail: 'The simulation recorded ' + result.token + ' on ' + result.chain + '.',
      next: 'Review the receipt.',
      evidenceStep: lastStep,
    }
  }
  return {
    code: 'tracking',
    headline: 'Tracking transfer',
    detail: decision.reason,
    next: 'Continue checking the original transfer.',
    evidenceStep: statusStep || 1,
  }
}

/** Diagnose only the supplied simulation events. All durations use the journal clock. */
export function investigate(input: Journal): IncidentReport {
  const journal = restore(JSON.stringify(input))
  const decision = inspect(journal)
  const result = receipt(journal)
  const events = journal.events
  const end = events[events.length - 1]!.at
  let offlineSince: number | undefined
  let offlineMs = 0
  let statusStep = 0
  let observations = 0
  let cause: Cause | undefined

  for (const [index, event] of events.entries()) {
    if (event.kind === 'disconnected') offlineSince = event.at
    if (event.kind === 'reconnected' && offlineSince !== undefined) {
      offlineMs += event.at - offlineSince
      offlineSince = undefined
    }
    if (event.kind !== 'status') continue
    statusStep = index + 1
    observations++
    if (event.status !== 'bridge_failed' || cause) continue
    if (event.failure?.reason === 'out_of_gas') cause = { code: 'destination_gas', step: statusStep }
    if (event.failure?.reason === 'expired') cause = { code: 'bridge_expired', step: statusStep }
  }
  if (offlineSince !== undefined) offlineMs += end - offlineSince

  return {
    version: 1,
    journal,
    decision,
    receipt: result,
    diagnosis: diagnose(decision, result, cause, events.length, statusStep),
    metrics: {
      elapsedMs: end - events[0]!.at,
      offlineMs,
      lastStatusAgeMs: statusStep ? end - events[statusStep - 1]!.at : null,
      observations,
    },
  }
}
