//! One ordered, single-transfer journal in. One read-only decision out.
#![deny(unsafe_code)]

use serde::{Deserialize, Serialize};

#[cfg(target_arch = "wasm32")]
#[allow(unsafe_code)]
mod wasm;

pub const MAX_BYTES: usize = 1_048_576;
pub const MAX_EVENTS: usize = 1024;
const MAX_SAFE_INTEGER: u64 = (1 << 53) - 1;
const MAX_UINT256: &str =
    "115792089237316195423570985008687907853269984665640564039457584007913129639935";

#[derive(Deserialize)]
pub struct Event {
    at: u64,
    kind: Kind,
    status: Option<Status>,
    failure: Option<Failure>,
    zid: Option<String>,
    bridge: Option<String>,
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
    OriginTxSucceeded,
    OriginTxReverted,
    BridgePending,
    BridgeFilled,
    BridgeFailed,
    Unknown,
}

#[derive(Deserialize)]
struct Failure {
    status: FailureStatus,
    reason: Option<String>,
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
            && self.settled_amount.as_deref().is_some_and(|s| {
                // Canonical positive decimal strings of equal width sort numerically.
                (1..=MAX_UINT256.len()).contains(&s.len())
                    && !s.starts_with('0')
                    && s.bytes().all(|b| b.is_ascii_digit())
                    && (s.len() < MAX_UINT256.len() || s <= MAX_UINT256)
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
    Support,
    Failed,
}

#[derive(Debug, PartialEq, Eq, Clone, Copy, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum Action {
    Start,
    Poll,
    Reconnect,
    Review,
    Support,
    Done,
}

#[derive(Debug, PartialEq, Eq, Serialize)]
pub struct Decision {
    pub state: State,
    pub action: Action,
    pub terminal: bool,
    pub submissions: u8,
    pub reason: &'static str,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub zid: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bridge: Option<String>,
}

impl State {
    fn terminal(self) -> bool {
        matches!(
            self,
            Self::Refunded | Self::Delivered | Self::Reverted | Self::Retained | Self::Failed
        )
    }

    fn decision(self, zid: Option<&str>, bridge: Option<&str>) -> Decision {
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
            Retrying if bridge.map(route) == Some("stargate") => (
                Action::Poll,
                "0x is retrying delivery. Do not send again. No signature needed.",
            ),
            Retrying => (
                Action::Poll,
                "A destination retry is possible. Do not send again. Check the original transfer.",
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
            Support => (
                Action::Support,
                "A retry is not confirmed. Do not send again. Contact 0x support.",
            ),
            Failed => (
                Action::Support,
                "Recovery failed. Do not send again. Contact 0x support.",
            ),
        };
        Decision {
            state: self,
            action,
            terminal: self.terminal(),
            submissions: u8::from(self != Idle),
            reason,
            zid: zid.map(str::to_owned),
            bridge: bridge.map(str::to_owned),
        }
    }
}

fn valid_reference(value: &str) -> bool {
    (1..=128).contains(&value.len())
        && value
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'-' | b'_' | b'.' | b':'))
}

fn route(bridge: &str) -> &str {
    if bridge.eq_ignore_ascii_case("stargate") || bridge.eq_ignore_ascii_case("stargate_v2") {
        "stargate"
    } else if bridge.eq_ignore_ascii_case("xbridge") || bridge.eq_ignore_ascii_case("x_bridge") {
        "xbridge"
    } else if bridge.eq_ignore_ascii_case("arbitrum_bridge") {
        "arbitrum_bridge"
    } else {
        bridge
    }
}

fn manual_action(bridge: Option<&str>, reason: Option<&str>) -> State {
    match (bridge.map(route), reason) {
        (Some("xbridge"), _) => State::Support,
        (Some("stargate" | "arbitrum_bridge"), Some("out_of_gas")) => State::Retrying,
        _ => State::Review,
    }
}

fn interpret(
    status: Status,
    failure: Option<&Failure>,
    bridge: Option<&str>,
) -> Result<State, &'static str> {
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
        // The API lists this origin status without specifying its settlement semantics.
        Status::OriginTxSucceeded | Status::Unknown => Unknown,
        Status::BridgeFailed => match failure {
            None => Review,
            Some(f) => match f.status {
                FailureStatus::RefundPending => Refunding,
                FailureStatus::RefundSucceeded
                    if f.recovery.as_ref().is_some_and(Recovery::has_receipt) =>
                {
                    Refunded
                }
                FailureStatus::RefundSucceeded => Review,
                FailureStatus::Failed => Failed,
                FailureStatus::ManualActionRequired => manual_action(bridge, f.reason.as_deref()),
                FailureStatus::NoActionsRequired => Retained,
            },
        },
    })
}

// Persist the evidence branch separately from the user-facing advice. For example,
// an incomplete refund and an unspecified manual action both require review.
#[derive(Clone, Copy, PartialEq)]
enum Progress {
    Submitted,
    Confirmed,
    Bridging,
    Refund,
    Manual,
}

impl Progress {
    fn advance(self, next: State, failure: Option<&Failure>) -> Result<Self, &'static str> {
        use Progress::*;
        let conflict = "Conflicting or out-of-order transfer status";
        let branch = match next {
            State::Submitted | State::Reverted => Submitted,
            State::Confirmed => Confirmed,
            State::Bridging | State::Retained => Bridging,
            State::Refunding | State::Refunded => Refund,
            State::Retrying | State::Support => Manual,
            State::Review => match failure.map(|f| &f.status) {
                Some(FailureStatus::RefundSucceeded) => Refund,
                Some(FailureStatus::ManualActionRequired) => Manual,
                _ if matches!(self, Submitted | Confirmed) => Bridging,
                _ => self,
            },
            State::Delivered if self == Refund => return Err(conflict),
            State::Delivered | State::Failed | State::Unknown => self,
            State::Idle | State::Disconnected => return Err(conflict),
        };
        let accepted = match branch {
            Submitted => self == Submitted,
            Confirmed => matches!(self, Submitted | Confirmed),
            Bridging => matches!(self, Submitted | Confirmed | Bridging),
            Refund => self != Manual,
            Manual => self != Refund,
        };
        if !accepted {
            return Err(conflict);
        }
        Ok(branch)
    }
}

/// Evaluate ordered events. Timestamps are elapsed milliseconds and may coincide.
pub fn evaluate(events: &[Event]) -> Result<Decision, &'static str> {
    use State::*;
    if events.len() > MAX_EVENTS {
        return Err("Journal exceeds 1024 events");
    }

    let mut state = Idle;
    let mut progress = Progress::Submitted;
    let mut zid = None;
    let mut bridge: Option<&str> = None;
    let mut disconnected = false;
    let mut last_at = 0;
    for e in events {
        if e.at < last_at || e.at > MAX_SAFE_INTEGER {
            return Err("Expected ordered, nonnegative safe integer timestamps");
        }
        last_at = e.at;
        if state.terminal() {
            return Err("Unexpected event after terminal decision");
        }
        if e.kind != Kind::Status
            && (e.status.is_some() || e.failure.is_some() || e.zid.is_some() || e.bridge.is_some())
        {
            return Err("Unexpected status data on a control event");
        }
        if state == Idle && e.kind != Kind::Submitted {
            return Err("Expected a submission before tracking");
        }
        match e.kind {
            Kind::Submitted if state == Idle => {
                state = Submitted;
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
                if let Some(reference) = e.zid.as_deref() {
                    if !valid_reference(reference) {
                        return Err("Invalid support reference");
                    }
                    zid = Some(reference);
                }
                if let Some(name) = e.bridge.as_deref() {
                    if !valid_reference(name) {
                        return Err("Invalid bridge name");
                    }
                    if bridge.is_some_and(|prior| !route(prior).eq_ignore_ascii_case(route(name))) {
                        return Err("Conflicting bridge route");
                    }
                    bridge = Some(name);
                }
                state = interpret(
                    e.status.ok_or("Missing status")?,
                    e.failure.as_ref(),
                    bridge,
                )?;
                progress = progress.advance(state, e.failure.as_ref())?;
            }
        }
    }
    Ok(if disconnected { Disconnected } else { state }.decision(zid, bridge))
}

pub fn evaluate_json(input: &[u8]) -> Result<Decision, &'static str> {
    if input.len() > MAX_BYTES {
        return Err("Journal exceeds 1 MiB");
    }
    let events: Vec<Event> = serde_json::from_slice(input).map_err(|_| "Invalid journal format")?;
    evaluate(&events)
}
