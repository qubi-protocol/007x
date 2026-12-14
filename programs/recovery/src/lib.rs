//! One ordered, single-transfer journal in. One read-only decision out.
#![deny(unsafe_code)]

use serde::{Deserialize, Serialize};

#[cfg(target_arch = "wasm32")]
#[allow(unsafe_code)]
mod wasm;

pub const MAX_BYTES: usize = 1_048_576;
pub const MAX_EVENTS: usize = 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;

#[derive(Deserialize)]
pub struct Event {
    at: u64,
    kind: Kind,
    status: Option<Status>,
    failure: Option<Failure>,
}

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Submitted,
    Disconnected,
    Reconnected,
    Status,
}

#[derive(Deserialize, PartialEq, Clone, Copy)]
#[serde(rename_all = "snake_case")]
enum Status {
    OriginTxPending,
    OriginTxConfirmed,
    OriginTxReverted,
    BridgePending,
    BridgeFilled,
    BridgeFailed,
    Unknown,
}

#[derive(Deserialize)]
struct Failure {
    status: FailureStatus,
    recovery: Option<Recovery>,
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum FailureStatus {
    RefundPending,
    RefundSucceeded,
    ManualActionRequired,
    NoActionsRequired,
    Failed,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Recovery {
    chain_id: u64,
    token: String,
    settled_amount: Option<String>,
}

impl Recovery {
    fn has_receipt(&self) -> bool {
        (1..=MAX_SAFE_INTEGER).contains(&self.chain_id)
            && self.token.strip_prefix("0x").is_some_and(|address| {
                address.len() == 40 && address.bytes().all(|b| b.is_ascii_hexdigit())
            })
            && self.settled_amount.as_ref().is_some_and(|s| {
                (1..=78).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_digit())
            })
    }
}

#[derive(Debug, PartialEq, Eq, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Idle,
    Submitted,
    Confirmed,
    Bridging,
    Disconnected,
    Unknown,
    Refunding,
    Refunded,
    Retrying,
    Delivered,
    Reverted,
    Review,
    Retained,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Start,
    Poll,
    Reconnect,
    Review,
    Done,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Decision {
    pub state: State,
    pub action: Action,
    pub terminal: bool,
    pub submissions: u8,
    pub reason: &'static str,
}

impl State {
    fn decision(self) -> Decision {
        use State::*;
        let (action, reason) = match self {
            Idle => (Action::Start, "Ready for a single origin submission."),
            Submitted => (
                Action::Poll,
                "Origin transaction recorded. Waiting for a receipt.",
            ),
            Confirmed => (
                Action::Poll,
                "Origin confirmed. Destination delivery is still pending.",
            ),
            Bridging => (Action::Poll, "The bridge is processing the transfer."),
            Disconnected => (
                Action::Reconnect,
                "Tracking paused. Reconnect to check the original transaction.",
            ),
            Unknown => (
                Action::Review,
                "Outcome unknown. Check the original transaction before taking action.",
            ),
            Refunding => (
                Action::Poll,
                "Automatic refund in progress. No signature needed.",
            ),
            Refunded => (
                Action::Done,
                "Refund confirmed. Check the recovered token, network and amount.",
            ),
            Retrying => (
                Action::Poll,
                "0x is retrying delivery. No signature needed.",
            ),
            Delivered => (
                Action::Done,
                "The bridge reports delivery to the destination.",
            ),
            Reverted => (
                Action::Done,
                "Origin transaction reverted. No transfer occurred.",
            ),
            Review => (
                Action::Review,
                "Recovery evidence is incomplete. Review the transfer before taking action.",
            ),
            Retained => (
                Action::Done,
                "The bridge reports that funds stayed on the origin chain.",
            ),
        };
        Decision {
            state: self,
            action,
            terminal: action == Action::Done,
            submissions: u8::from(self != Idle),
            reason,
        }
    }
}

fn interpret(status: Status, failure: Option<&Failure>) -> Result<State, &'static str> {
    use FailureStatus::*;
    use State::*;
    if status != Status::BridgeFailed && failure.is_some() {
        return Err("Unexpected failure on a non-failed bridge status");
    }
    Ok(match status {
        Status::OriginTxPending => Submitted,
        Status::OriginTxConfirmed => Confirmed,
        Status::OriginTxReverted => Reverted,
        Status::BridgePending => Bridging,
        Status::BridgeFilled => Delivered,
        Status::Unknown => Unknown,
        Status::BridgeFailed => match failure {
            None => Review,
            Some(f) => match f.status {
                RefundPending => Refunding,
                RefundSucceeded if f.recovery.as_ref().is_some_and(Recovery::has_receipt) => {
                    Refunded
                }
                RefundSucceeded | Failed => Review,
                ManualActionRequired => Retrying,
                NoActionsRequired => Retained,
            },
        },
    })
}

// A poll can skip intermediate states. Unknown observations and transport changes
// cannot erase previously established progress or switch a refund into a fill.
fn accepts(progress: State, next: State) -> bool {
    use State::*;
    match next {
        Unknown | Review => true,
        Submitted | Reverted => progress == Submitted,
        Confirmed => matches!(progress, Submitted | Confirmed),
        Bridging => matches!(progress, Submitted | Confirmed | Bridging),
        Refunding | Refunded => progress != Retrying,
        Delivered | Retrying => progress != Refunding,
        Retained => !matches!(progress, Refunding | Retrying),
        Idle | Disconnected => false,
    }
}

/// Evaluate ordered events. Timestamps are elapsed milliseconds and may coincide.
pub fn evaluate(events: &[Event]) -> Result<Decision, &'static str> {
    use State::*;
    if events.len() > MAX_EVENTS {
        return Err("Journal exceeds 1024 events");
    }

    let mut state = Idle;
    let mut progress = Idle;
    let mut disconnected = false;
    let mut last_at = 0;
    for e in events {
        if e.at < last_at || e.at > MAX_SAFE_INTEGER {
            return Err("Expected ordered, nonnegative safe integer timestamps");
        }
        last_at = e.at;
        if state.decision().terminal {
            return Err("Unexpected event after terminal decision");
        }
        if e.kind != Kind::Status && (e.status.is_some() || e.failure.is_some()) {
            return Err("Unexpected status data on a control event");
        }
        if state == Idle && e.kind != Kind::Submitted {
            return Err("Expected a submission before tracking");
        }
        match e.kind {
            Kind::Submitted if state == Idle => {
                state = Submitted;
                progress = Submitted;
            }
            Kind::Submitted => return Err("Duplicate origin submission"),
            Kind::Disconnected if !disconnected => disconnected = true,
            Kind::Disconnected => return Err("Already disconnected"),
            Kind::Reconnected if disconnected => disconnected = false,
            Kind::Reconnected => return Err("Already connected"),
            Kind::Status if disconnected => {
                return Err("Cannot observe a status while disconnected")
            }
            Kind::Status => {
                let next = interpret(e.status.ok_or("Missing status")?, e.failure.as_ref())?;
                // A reported refund with no settled amount still rules out a
                // destination fill. Keep that constraint until evidence arrives.
                let checkpoint = match next {
                    Review
                        if matches!(
                            e.failure.as_ref().map(|f| &f.status),
                            Some(FailureStatus::RefundSucceeded)
                        ) =>
                    {
                        Refunding
                    }
                    Review if matches!(progress, Submitted | Confirmed) => Bridging,
                    Unknown | Review => progress,
                    _ => next,
                };
                if !accepts(progress, checkpoint) {
                    return Err("Conflicting or out-of-order transfer status");
                }
                progress = checkpoint;
                state = next;
            }
        }
    }
    Ok(if disconnected { Disconnected } else { state }.decision())
}

pub fn evaluate_json(input: &[u8]) -> Result<Decision, &'static str> {
    if input.len() > MAX_BYTES {
        return Err("Journal exceeds 1 MiB");
    }
    let events: Vec<Event> = serde_json::from_slice(input).map_err(|_| "Invalid journal format")?;
    evaluate(&events)
}
