import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { investigate, replay } from "@qubi-protocol/007x";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));

function run(args, input = "", code = 0) {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli, ...args], {
    input, encoding: "utf8", timeout: 10_000
  });
  assert.equal(status, code, stderr);
  if (code) {
    assert.equal(stdout, "");
    assert.match(stderr, /007X/);
    return stderr;
  }
  assert.equal(stderr, "");
  return stdout;
}

test("list and human-readable replay label simulations and show what settled", () => {
  assert.deepEqual(JSON.parse(run(["list", "--json"])).map(x => x.id), ["million", "refund", "retry"]);
  const output = run(["replay", "refund"]);
  assert.match(output, /SIMULATION/);
  assert.match(output, /bridge_failed \/ refund_succeeded/);
  assert.match(output, /Receipt .*USDC on Base/);
});

test("round-trip replay, validation, and journal inspection agree despite input key order", () => {
  const journal = JSON.parse(run(["replay", "million", "--journal"]));
  assert.deepEqual(journal, replay("million"));
  const input = JSON.stringify(Object.fromEntries(Object.entries(journal).reverse()));
  const replayed = JSON.parse(run(["replay", "million", "--json"]));
  assert.deepEqual(JSON.parse(run(["inspect", "--json"], input)), replayed);
  const summary = JSON.parse(run(["validate", "--json"], input));
  assert.equal(summary.valid, true);
  assert.equal(summary.submissions, 1);
  assert.equal(summary.sha256, replayed.sha256);
  assert.match(summary.sha256, /^[a-f0-9]{64}$/);
  assert.equal(replayed.decision.state, "delivered");
  assert.equal(replayed.receipt.amount, "1000000");
});

test("scrubbing reports a disconnected transfer without giving away future events", () => {
  const input = run(["replay", "retry", "--step", "3", "--journal"]);
  const report = JSON.parse(run(["inspect", "--json"], input));
  assert.equal(report.events.length, 3);
  assert.equal(report.decision.action, "reconnect");
  assert.equal(report.receipt, null);
  assert.doesNotMatch(input, /bridge_filled/);
});

test("reject tampering, extraneous arguments, invalid steps, and oversized input", () => {
  const j = replay("million");
  j.events.at(-1).settledBuyAmount = "100";
  run(["validate"], JSON.stringify(j), 1);
  run(["replay", "retry", "--step", "99"], "", 1);
  run(["inspect", "../../unrelated"], JSON.stringify(j), 1);
  run(["list", "--journal"], "", 1);
  run(["validate"], "a".repeat(66_000), 1);
});

test("CLI incident digest binds the diagnosis and evidence at this step only", () => {
  const journal = replay("retry");
  const input = JSON.stringify(journal);
  journal.events = journal.events.slice(0, 7);
  const report = JSON.parse(run(["inspect", "--step", "7", "--json"], input));
  assert.equal(report.diagnosis.code, "destination_gas");
  assert.equal(report.metrics.offlineMs, 2000);
  assert.equal(report.reportSha256, createHash("sha256").update(JSON.stringify(investigate(journal))).digest("hex"));
  assert.notEqual(report.reportSha256, report.sha256);
  assert.notEqual(report.reportSha256, JSON.parse(run(["inspect", "--json"], input)).reportSha256);
});
