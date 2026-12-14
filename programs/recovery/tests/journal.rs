use recovery_007x::{evaluate_json, Action, Decision, State, MAX_BYTES, MAX_EVENTS};
use serde_json::{json, Value};

fn submitted() -> Value {
    json!({"kind":"submitted","at":0})
}

fn status(value: &str) -> Value {
    json!({"kind":"status","at":5,"status":value})
}

fn failed(code: &str) -> Value {
    let mut event = status("bridge_failed");
    event["failure"] = json!({"status":code});
    event
}

fn after_submit(events: &[Value]) -> Result<Decision, &'static str> {
    let mut journal = vec![submitted()];
    journal.extend_from_slice(events);
    evaluate_json(&serde_json::to_vec(&journal).unwrap())
}

fn disconnect() -> Value {
    json!({"kind":"disconnected","at":5})
}

fn reconnect() -> Value {
    json!({"kind":"reconnected","at":5})
}

fn refund() -> Value {
    let mut event = failed("refund_succeeded");
    event["failure"]["recovery"] = json!({
        "chainId":8453,
        "token":"0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        "settledAmount":"999900000001"
    });
    event
}

#[test]
fn idle_is_the_only_start_decision() {
    let idle = evaluate_json(b"[]").unwrap();
    assert_eq!(idle.state, State::Idle);
    assert_eq!(idle.action, Action::Start);
    assert_eq!(idle.submissions, 0);
    let waiting = after_submit(&[]).unwrap();
    assert_eq!(waiting.submissions, 1);
    assert_eq!(waiting.action, Action::Poll);
}

#[test]
fn disconnection_and_replay_preserve_the_single_origin() {
    let mut events = vec![
        status("origin_tx_pending"),
        status("origin_tx_confirmed"),
        status("bridge_pending"),
    ];
    let before = after_submit(&events).unwrap();
    events.push(disconnect());
    let offline = after_submit(&events).unwrap();
    assert_eq!(offline.action, Action::Reconnect);
    assert_eq!(offline.submissions, 1);
    events.push(reconnect());
    assert_eq!(after_submit(&events).unwrap(), before);
    events.push(status("bridge_pending"));
    events.push(status("bridge_filled"));
    let delivered = after_submit(&events).unwrap();
    assert_eq!(delivered, after_submit(&events).unwrap());
    assert_eq!(delivered.state, State::Delivered);
    assert_eq!(delivered.submissions, 1);
    assert!(delivered.terminal);
}

#[test]
fn gaps_in_polling_are_normal() {
    for event in [
        status("origin_tx_confirmed"),
        status("bridge_pending"),
        status("bridge_filled"),
        failed("refund_pending"),
        refund(),
        failed("manual_action_required"),
    ] {
        assert!(after_submit(&[event]).is_ok());
    }
}

#[test]
fn a_retry_hash_alone_cannot_prove_delivery() {
    let mut retry = failed("manual_action_required");
    retry["txHash"] = json!(format!("0x{}", "1".repeat(64)));
    let waiting = after_submit(&[retry.clone(), retry.clone()]).unwrap();
    assert_eq!(waiting.state, State::Retrying);
    assert_eq!(waiting.action, Action::Poll);
    assert!(!waiting.terminal);
    assert_eq!(
        after_submit(&[retry, status("bridge_filled")])
            .unwrap()
            .state,
        State::Delivered
    );
}

#[test]
fn refund_waits_for_concrete_settlement_data() {
    let pending = failed("refund_pending");
    assert_eq!(
        after_submit(std::slice::from_ref(&pending)).unwrap().state,
        State::Refunding
    );
    let mut missing = refund();
    for invalid in [
        json!(null),
        json!(""),
        json!("-1"),
        json!("1.1"),
        json!("1e4"),
    ] {
        missing["failure"]["recovery"]["settledAmount"] = invalid;
        missing["failure"]["recovery"]["amount"] = json!("100");
        let unconfirmed = after_submit(&[pending.clone(), missing.clone()]).unwrap();
        assert_eq!(unconfirmed.action, Action::Review);
        assert!(!unconfirmed.terminal);
    }
    let settled = after_submit(&[pending, missing, refund()]).unwrap();
    assert_eq!(settled.state, State::Refunded);
    assert_eq!(settled.action, Action::Done);
}

#[test]
fn refund_requires_a_valid_evm_asset_and_network() {
    for (key, value) in [
        ("chainId", json!(0)),
        ("chainId", json!(9_007_199_254_740_992u64)),
        ("token", json!("USDC")),
        ("token", json!("0x1234")),
        ("token", json!(format!("0x{}", "zz".repeat(20)))),
        ("settledAmount", json!("1".repeat(79))),
    ] {
        let mut event = refund();
        event["failure"]["recovery"][key] = value;
        assert_eq!(after_submit(&[event]).unwrap().state, State::Review);
    }
}

#[test]
fn rejects_duplicate_submission_in_all_tracking_states() {
    let mut duplicate = submitted();
    duplicate["at"] = json!(6);
    for mut events in [
        vec![],
        vec![disconnect()],
        vec![status("bridge_pending"), disconnect(), reconnect()],
        vec![failed("refund_pending")],
        vec![status("unknown")],
        vec![failed("manual_action_required")],
    ] {
        events.push(duplicate.clone());
        assert_eq!(after_submit(&events), Err("Duplicate origin submission"));
    }
}

#[test]
fn review_does_not_mean_success_or_permit_another_submission() {
    for uncertain in [
        status("bridge_failed"),
        failed("failed"),
        failed("refund_succeeded"),
        status("unknown"),
    ] {
        let d = after_submit(&[uncertain]).unwrap();
        assert_eq!(d.action, Action::Review);
        assert!(!d.terminal);
        assert_eq!(d.submissions, 1);
    }
    assert_eq!(
        after_submit(&[status("unknown"), status("bridge_filled")])
            .unwrap()
            .state,
        State::Delivered
    );
}

#[test]
fn rejects_reordered_or_incompatible_observations() {
    for events in [
        vec![status("bridge_pending"), status("origin_tx_pending")],
        vec![
            status("origin_tx_confirmed"),
            status("unknown"),
            status("origin_tx_reverted"),
        ],
        vec![
            failed("refund_pending"),
            disconnect(),
            reconnect(),
            status("bridge_filled"),
        ],
        vec![failed("manual_action_required"), refund()],
        vec![failed("refund_succeeded"), status("bridge_filled")],
        vec![status("bridge_failed"), status("origin_tx_reverted")],
        vec![failed("refund_pending"), failed("manual_action_required")],
        vec![
            status("bridge_pending"),
            json!({"at":4,"kind":"status","status":"bridge_filled"}),
        ],
        vec![
            json!({"at":5,"kind":"status","status":"bridge_filled","failure":{"status":"refund_pending"}}),
        ],
    ] {
        assert!(after_submit(&events).is_err(), "{events:?}");
    }
}

#[test]
fn every_terminal_stops_tracking() {
    for (event, state) in [
        (status("origin_tx_reverted"), State::Reverted),
        (status("bridge_filled"), State::Delivered),
        (failed("no_actions_required"), State::Retained),
        (refund(), State::Refunded),
    ] {
        let decision = after_submit(std::slice::from_ref(&event)).unwrap();
        assert_eq!(decision.state, state);
        assert!(decision.terminal);
        assert_eq!(decision.action, Action::Done);
        assert!(after_submit(&[event.clone(), event]).is_err());
    }
}

#[test]
fn rejects_invalid_transport_order_and_event_shape() {
    assert!(evaluate_json(br#"[{"kind":"status","at":0,"status":"bridge_filled"}]"#).is_err());
    for events in [
        vec![disconnect(), disconnect()],
        vec![reconnect()],
        vec![disconnect(), status("bridge_filled")],
        vec![json!({"kind":"status","at":1})],
        vec![json!({"kind":"disconnected","status":"bridge_filled","at":1})],
        vec![json!({"kind":"status","status":"bridge_filled","at":9_007_199_254_740_992u64})],
        vec![status("not_a_status")],
    ] {
        assert!(after_submit(&events).is_err());
    }
}

#[test]
fn journal_size_limits_apply_in_native_implementations() {
    let mut events = vec![status("origin_tx_pending"); MAX_EVENTS - 1];
    assert!(after_submit(&events).is_ok());
    events.push(status("bridge_filled"));
    assert!(after_submit(&events).is_err());
    assert!(evaluate_json(&vec![b' '; MAX_BYTES + 1]).is_err());
}
