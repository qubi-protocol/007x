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

fn manual(bridge: &str) -> Value {
    let mut event = failed("manual_action_required");
    event["bridge"] = json!(bridge);
    event["failure"]["reason"] = json!("out_of_gas");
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
    let mut retry = manual("stargate");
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
fn only_recognized_routes_and_gas_failures_are_retry_candidates() {
    for name in ["stargate", "stargate_v2", "arbitrum_bridge"] {
        let mut event = manual(name);
        let retry = after_submit(&[event.clone()]).unwrap();
        assert_eq!(retry.bridge.as_deref(), Some(name));
        assert_eq!(retry.state, State::Retrying);
        assert_eq!(retry.action, Action::Poll);
        let expected = if name == "arbitrum_bridge" {
            "A destination retry is possible. Do not send again. Check the original transfer."
        } else {
            "0x is retrying delivery. Do not send again. No signature needed."
        };
        assert_eq!(retry.reason, expected);
        assert!(!retry.terminal);
        assert_eq!(retry.submissions, 1);
        for reason in [json!(null), json!("unknown"), json!("expired")] {
            event["failure"]["reason"] = reason;
            let review = after_submit(&[event.clone()]).unwrap();
            assert_eq!(review.state, State::Review);
            assert_eq!(review.action, Action::Review);
            assert!(!review.terminal);
        }
    }
    let mut missing = manual("stargate");
    missing.as_object_mut().unwrap().remove("bridge");
    for event in [
        missing,
        manual("unrecognized"),
        failed("manual_action_required"),
    ] {
        let review = after_submit(&[event]).unwrap();
        assert_eq!(review.state, State::Review);
        assert_eq!(review.action, Action::Review);
        assert!(!review.terminal);
        assert_eq!(review.submissions, 1);
    }
}

#[test]
fn xbridge_requires_support_but_allows_later_evidence() {
    let mut event = manual("xbridge");
    event["failure"].as_object_mut().unwrap().remove("reason");
    let support = after_submit(&[event.clone()]).unwrap();
    assert_eq!(support.state, State::Support);
    assert_eq!(support.action, Action::Support);
    assert_eq!(
        support.reason,
        "A retry is not confirmed. Do not send again. Contact 0x support."
    );
    assert!(!support.terminal);
    assert_eq!(support.submissions, 1);
    let delivered = after_submit(&[
        event,
        disconnect(),
        reconnect(),
        manual("xBridge"),
        status("bridge_filled"),
    ])
    .unwrap();
    assert_eq!(delivered.state, State::Delivered);
    assert_eq!(delivered.submissions, 1);
}

#[test]
fn recovery_failure_stops_polling_even_when_a_retry_was_possible() {
    for prior in [
        manual("xbridge"),
        manual("stargate_v2"),
        failed("refund_pending"),
        status("unknown"),
    ] {
        let events = [prior, failed("failed")];
        let failure = after_submit(&events).unwrap();
        assert_eq!(failure.state, State::Failed);
        assert_eq!(failure.action, Action::Support);
        assert_eq!(
            failure.reason,
            "Recovery failed. Do not send again. Contact 0x support."
        );
        assert!(failure.terminal);
        assert_eq!(failure.submissions, 1);
        let mut duplicate = submitted();
        duplicate["at"] = json!(5);
        for next in [
            duplicate,
            failed("failed"),
            status("bridge_filled"),
            disconnect(),
        ] {
            let mut journal = events.to_vec();
            journal.push(next);
            assert_eq!(
                after_submit(&journal),
                Err("Unexpected event after terminal decision")
            );
        }
    }
}

#[test]
fn support_references_survive_transport_changes_and_partial_responses() {
    let mut pending = status("bridge_pending");
    pending["zid"] = json!("request_1:trace.2");
    pending["bridge"] = json!("stargate_v2");
    let mut events = vec![pending, disconnect()];
    let offline = after_submit(&events).unwrap();
    assert_eq!(offline.zid.as_deref(), Some("request_1:trace.2"));
    assert_eq!(offline.bridge.as_deref(), Some("stargate_v2"));
    let mut action = failed("manual_action_required");
    action["failure"]["reason"] = json!("out_of_gas");
    events.extend([reconnect(), action]);
    assert_eq!(after_submit(&events).unwrap().state, State::Retrying);
    let mut latest = manual("stargate");
    latest["zid"] = json!("latest-id");
    events.extend([latest, failed("failed")]);
    let failure = after_submit(&events).unwrap();
    assert_eq!(failure.zid.as_deref(), Some("latest-id"));
    assert_eq!(failure.bridge.as_deref(), Some("stargate"));
    let absent = serde_json::to_value(after_submit(&[]).unwrap()).unwrap();
    assert!(absent.get("zid").is_none());
    assert!(absent.get("bridge").is_none());
}

#[test]
fn rejects_malformed_references_and_route_switches() {
    for field in ["zid", "bridge"] {
        for bad in ["", " ", "line\nbreak", "<script>", "a/b", &"x".repeat(129)] {
            let mut event = status("bridge_pending");
            event[field] = json!(bad);
            assert!(after_submit(&[event]).is_err());
        }
        let mut control = disconnect();
        control[field] = json!("request");
        assert!(after_submit(&[control]).is_err());
    }
    assert_eq!(
        after_submit(&[
            manual("arbitrum_bridge"),
            status("unknown"),
            manual("xbridge")
        ]),
        Err("Conflicting bridge route")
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
fn succeeded_origin_alone_never_settles_a_transfer() {
    let succeeded = status("origin_tx_succeeded");
    let decision = after_submit(std::slice::from_ref(&succeeded)).unwrap();
    assert_eq!(decision.state, State::Unknown);
    assert_eq!(decision.action, Action::Review);
    assert!(!decision.terminal);
    assert_eq!(
        after_submit(&[succeeded, status("bridge_pending")])
            .unwrap()
            .state,
        State::Bridging
    );
}

#[test]
fn refund_amount_must_be_a_canonical_positive_uint256() {
    let max = "115792089237316195423570985008687907853269984665640564039457584007913129639935";
    let overflow = "115792089237316195423570985008687907853269984665640564039457584007913129639936";
    for (amount, state) in [
        ("0", State::Review),
        ("01", State::Review),
        ("1", State::Refunded),
        (max, State::Refunded),
        (overflow, State::Review),
    ] {
        let mut event = refund();
        event["failure"]["recovery"]["settledAmount"] = json!(amount);
        assert_eq!(after_submit(&[event]).unwrap().state, state);
    }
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
        vec![manual("xbridge")],
        vec![manual("arbitrum_bridge")],
    ] {
        events.push(duplicate.clone());
        assert_eq!(after_submit(&events), Err("Duplicate origin submission"));
    }
}

#[test]
fn review_does_not_mean_success_or_permit_another_submission() {
    for uncertain in [
        status("bridge_failed"),
        failed("manual_action_required"),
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
fn gaps_do_not_allow_manual_or_refund_evidence_to_regress_to_retained() {
    for previous in [
        manual("stargate_v2"),
        manual("arbitrum_bridge"),
        manual("xbridge"),
        failed("manual_action_required"),
        failed("refund_pending"),
        failed("refund_succeeded"),
    ] {
        let events = [
            previous,
            status("unknown"),
            disconnect(),
            reconnect(),
            status("bridge_failed"),
            failed("no_actions_required"),
        ];
        assert!(after_submit(&events[..5]).is_ok());
        assert_eq!(
            after_submit(&events),
            Err("Conflicting or out-of-order transfer status")
        );
    }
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
        vec![manual("xbridge"), status("unknown"), refund()],
        vec![manual("arbitrum_bridge"), failed("refund_pending")],
        vec![
            failed("refund_pending"),
            status("unknown"),
            manual("xbridge"),
        ],
        vec![
            manual("xbridge"),
            disconnect(),
            reconnect(),
            status("bridge_pending"),
        ],
        vec![manual("stargate"), failed("no_actions_required")],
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
