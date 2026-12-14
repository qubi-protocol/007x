#!/usr/bin/env node
import { parseArgs } from "node:util";
import { scenarios } from "@qubi-protocol/007x";
import { example, investigate, load, MAX_INPUT, render, summarize, through } from "./investigate.js";

const usage = `007X  /  Cross-chain recovery lab
Replay simulated transfers offline. No wallet, signatures or network access.

  007x list [--json]
  007x replay <scenario> [--step N] [--json | --journal]
  007x inspect [--step N] [--json] < journal.json
  007x validate [--json] < journal.json

Use --step to stop after N events. Use --journal to export replayable JSON.

  007x replay million
  007x replay refund --journal | 007x inspect
  007x replay retry --step 3 --journal | 007x validate --json`;

async function readJournal() {
  if (process.stdin.isTTY) throw new Error("Pipe a journal to stdin or redirect a JSON file.");
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_INPUT) throw new Error("Journal exceeds 64 KiB.");
    chunks.push(chunk);
  }
  return load(Buffer.concat(chunks).toString("utf8"));
}

function json(value: unknown) {
  return JSON.stringify(value, null, 2);
}

async function run() {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: {
      help: { type: "boolean", short: "h" },
      json: { type: "boolean" },
      journal: { type: "boolean" },
      step: { type: "string" },
    },
  });
  const [command, id] = positionals;
  if (values.help || command === "help" || !process.argv.slice(2).length) return usage;
  if (values.journal && (values.json || command !== "replay")) {
    throw new Error("Use --journal only with replay and omit --json.");
  }
  if (values.step !== undefined &&
      (!["inspect", "replay"].includes(command ?? "") || !/^[1-9]\d*$/.test(values.step))) {
    throw new Error("Use --step with a positive integer for replay or inspect.");
  }
  if (positionals.length > (command === "replay" ? 2 : 1)) {
    throw new Error("Unexpected argument. Journals are read from stdin.");
  }
  switch (command) {
    case "list":
      return values.json ? json(scenarios) : [
        "007X  /  Offline simulations",
        ...scenarios.map(s => `\n  ${s.id.padEnd(10)}${s.title}\n            ${s.description}`),
      ].join("\n");
    case "validate": {
      const result = summarize(await readJournal());
      return values.json ? json({ valid: true, ...result }) :
        `Valid simulation  /  ${result.scenario}  /  ${result.eventCount} events  /  ${result.decision.state}\nJournal SHA-256  ${result.sha256}`;
    }
    case "replay":
    case "inspect": {
      const source = command === "replay" ? example(id ?? "") : await readJournal();
      const selected = through(source, values.step === undefined ? undefined : Number(values.step));
      if (values.journal) return json(selected);
      const report = investigate(selected);
      return values.json ? json(report) : render(report);
    }
    default:
      throw new Error("Unknown command. Run 007x --help for usage.");
  }
}

try {
  console.log(await run());
} catch (error) {
  console.error("007X  / ", error instanceof Error ? error.message : "Cannot read the journal.");
  process.exitCode = 1;
}
