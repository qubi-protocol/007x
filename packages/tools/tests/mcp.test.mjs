import assert from "node:assert/strict";
import { before, after, test } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { replay } from "@qubi-protocol/007x";

const client = new Client({ name: "007x-test", version: "0.1.0" });
const transport = new StdioClientTransport({
  command: process.execPath,
  args: [fileURLToPath(new URL("../dist/mcp.js", import.meta.url))],
});
const call = (name, args = {}) => client.callTool({ name, arguments: args });
before(() => client.connect(transport));
after(() => client.close());

test("only four offline read-only tools are advertised over stdio", async () => {
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map(t => t.name).sort(),
    ["inspect_journal", "list_scenarios", "replay_scenario", "validate_journal"]);
  for (const { annotations } of tools) {
    assert.equal(annotations.readOnlyHint, true);
    assert.equal(annotations.openWorldHint, false);
    assert.equal(annotations.destructiveHint, false);
  }
  const { structuredContent } = await call("list_scenarios");
  assert.equal(structuredContent.scenarios.length, 3);
});

test("each built-in simulation matches the supplied journal and validation digest", async () => {
  for (const scenario of ["million", "retry", "refund"]) {
    const journal = JSON.stringify(replay(scenario));
    const response = await call("replay_scenario", { scenario });
    const report = response.structuredContent;
    assert.deepEqual(JSON.parse(response.content[0].text), report);
    assert.equal(report.submissions, 1);
    assert.equal(report.mode, "simulation");
    assert.deepEqual((await call("inspect_journal", { journal })).structuredContent, report);
    const checked = await call("validate_journal", { journal });
    assert.equal(checked.structuredContent.valid, true);
    assert.equal(checked.structuredContent.sha256, report.sha256);
  }
});

test("a destination retry in progress is not delivery", async () => {
  const { structuredContent } = await call("replay_scenario", { scenario: "retry", step: 7 });
  assert.equal(structuredContent.decision.state, "retrying");
  assert.equal(structuredContent.decision.action, "poll");
  assert.equal(structuredContent.receipt, null);
  assert.equal(structuredContent.diagnosis.code, "destination_gas");
  assert.equal(structuredContent.diagnosis.evidenceStep, 7);
  assert.equal(structuredContent.metrics.observations, 4);
  assert.match(structuredContent.reportSha256, /^[a-f0-9]{64}$/);
});

test("reject paths, URLs, unknown keys, large input and invalid evidence, then keep serving", async () => {
  const valid = replay("refund");
  const journal = JSON.stringify(valid);
  for (const [name, args] of [
    ["inspect_journal", { journal: "../fixture.json" }],
    ["inspect_journal", { journal: "https://example.invalid/journal.json" }],
    ["inspect_journal", { journal, path: "../fixture.json" }],
    ["list_scenarios", { extra: true }],
    ["replay_scenario", { scenario: "../fixture" }],
    ["replay_scenario", { scenario: "retry", step: 0 }],
    ["replay_scenario", { scenario: "retry", step: 1.1 }],
    ["replay_scenario", { scenario: "retry", step: 999 }],
    ["validate_journal", { journal: JSON.stringify({ ...valid, extra: 1 }) }],
    ["validate_journal", { journal: " ".repeat(65536) + journal }],
    ["validate_journal", { journal: JSON.stringify({ ...valid, events: [valid.events[0], ...valid.events] }) }],
  ]) {
    const result = await call(name, args);
    assert.equal(result.isError, true, `${name} should reject malformed input`);
    assert.equal(result.structuredContent, undefined);
  }
  assert.equal((await call("validate_journal", { journal })).structuredContent.valid, true);
});
