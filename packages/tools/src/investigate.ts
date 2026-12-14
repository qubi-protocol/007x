import { createHash } from "node:crypto";
import {
  describe, inspect, investigate as diagnose, replay, restore, scenarios, type Journal
} from "@qubi-protocol/007x";

export const MAX_INPUT = 65_536;

export function load(input: string): Journal {
  if (Buffer.byteLength(input) > MAX_INPUT) throw new Error("Journal exceeds 64 KiB.");
  if (!input.trim()) throw new Error("Supply a 007X journal as JSON.");
  try {
    return restore(input);
  } catch {
    throw new Error("Invalid 007X journal. Check the version, scenario and event sequence.");
  }
}

export function example(id: string): Journal {
  const scenario = scenarios.find(s => s.id === id);
  if (!scenario) throw new Error(`Choose a scenario from: ${scenarios.map(s => s.id).join(", ")}.`);
  // Use the same reconstruction as a saved journal so digest bytes ignore key order.
  return restore(JSON.stringify(replay(scenario.id)));
}

export function through(journal: Journal, step = journal.events.length): Journal {
  if (!Number.isSafeInteger(step) || step < 1 || step > journal.events.length) {
    throw new Error(`Step must be a whole number from 1 to ${journal.events.length}.`);
  }
  return { ...journal, events: journal.events.slice(0, step) };
}

export function summarize(journal: Journal) {
  const decision = inspect(journal);
  const submissions = journal.events.filter(e => e.kind === "submitted").length;
  if (submissions !== 1 || decision.submissions !== submissions) {
    throw new Error("Expected one original submission.");
  }
  return {
    mode: "simulation",
    scenario: journal.scenario,
    eventCount: journal.events.length,
    submissions,
    decision,
    sha256: createHash("sha256").update(JSON.stringify(journal)).digest("hex"),
  };
}

export function investigate(journal: Journal) {
  const incident = diagnose(journal);
  const scenario = scenarios.find(s => s.id === journal.scenario)!;
  const events = journal.events.map((event, i) => ({
    step: i + 1,
    elapsedMs: event.at,
    observation: event.kind === "status"
      ? [event.status, event.failure?.status].filter(Boolean).join(" / ")
      : event.kind,
    ...describe(event),
  }));
  return {
    ...summarize(journal),
    title: scenario.title,
    route: {
      from: `${scenario.sellAmount} ${scenario.sellToken} on ${scenario.origin}`,
      to: `${scenario.buyAmount} ${scenario.buyToken} on ${scenario.destination}`,
      originTxHash: journal.originTxHash,
      quoteId: journal.quoteId,
    },
    events,
    receipt: incident.receipt,
    diagnosis: incident.diagnosis,
    metrics: incident.metrics,
    reportSha256: createHash("sha256").update(JSON.stringify(incident)).digest("hex"),
  };
}

export function render(report: ReturnType<typeof investigate>): string {
  const { decision, route, receipt } = report;
  return [
    `007X  /  ${report.title}  /  SIMULATION`,
    `Quote  ${route.from} → ${route.to}`,
    `Origin transaction  ${route.originTxHash}`,
    "",
    ...report.events.map(event => {
      const elapsed = `+${(event.elapsedMs / 1000).toFixed(2)}s`.padStart(8);
      return `${String(event.step).padStart(2, "0")}   ${elapsed}   ${event.title}  [${event.observation}]\n                ${event.detail}`;
    }),
    "",
    `State  ${decision.state}   |   Next  ${decision.action}   |   Origin submissions  ${report.submissions}`,
    decision.reason,
    `Evidence at step ${report.diagnosis.evidenceStep}  /  ${report.diagnosis.headline}`,
    report.diagnosis.next,
    `Simulated time  ${report.metrics.elapsedMs} ms  |  Offline  ${report.metrics.offlineMs} ms  |  Status checks  ${report.metrics.observations}`,
    ...(receipt ? [`Receipt  ${receipt.amount} ${receipt.token} on ${receipt.chain}  /  ${receipt.txHash}`] : []),
    `Journal SHA-256  ${report.sha256}`,
    `Incident SHA-256  ${report.reportSha256}`,
  ].join("\n");
}
