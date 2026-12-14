export type ScenarioId = 'million' | 'refund' | 'retry'

/** The scenario strings are human-readable. Raw evidence amounts are base-unit integers. */
export interface Scenario {
  id: ScenarioId
  title: string
  description: string
  origin: string
  destination: string
  sellToken: string
  buyToken: string
  sellAmount: string
  buyAmount: string
}

export type BridgeStatus =
  | 'origin_tx_pending'
  | 'origin_tx_succeeded'
  | 'origin_tx_confirmed'
  | 'origin_tx_reverted'
  | 'bridge_pending'
  | 'bridge_filled'
  | 'bridge_failed'
  | 'unknown'

export type FailureStatus =
  | 'refund_pending'
  | 'refund_succeeded'
  | 'manual_action_required'
  | 'no_actions_required'
  | 'failed'

export interface Failure {
  status: FailureStatus
  reason?: string
  recovery?: {
    chainId: number
    token: string
    settledAmount?: string | null
  }
}

export interface Observation {
  status: BridgeStatus
  failure?: Failure
  txHash?: string
  settledBuyAmount?: string
  zid?: string
  bridge?: string
}

export type RecoveryEvent = { at: number } & (
  | { kind: 'submitted' | 'disconnected' | 'reconnected' }
  | ({ kind: 'status' } & Observation)
)

export interface Decision {
  state: 'idle' | 'submitted' | 'confirmed' | 'bridging' | 'disconnected'
    | 'unknown' | 'refunding' | 'refunded' | 'retrying' | 'delivered'
    | 'reverted' | 'review' | 'retained' | 'support' | 'failed'
  action: 'start' | 'poll' | 'reconnect' | 'review' | 'done' | 'support'
  terminal: boolean
  submissions: number
  reason: string
  zid?: string
  bridge?: string
}

export interface Transfer {
  originChain: number
  originTxHash: string
  quoteId: string
}

/** Synthetic demo evidence. Real status reads are deliberately separate from these journals. */
export interface Journal extends Transfer {
  version: 1
  scenario: ScenarioId
  events: RecoveryEvent[]
}

export interface Receipt {
  chain: string
  chainId: number
  token: string
  amount: string
  txHash: string
}
