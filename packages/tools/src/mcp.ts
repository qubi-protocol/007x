#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";
import { scenarios } from "@qubi-protocol/007x";
import { example, investigate, load, MAX_INPUT, summarize, through } from "./investigate.js";

const server = new McpServer({ name: "007x-recovery", version: "0.1.0" }, {
  maxToolInputElements: 2,
});
const annotations = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
};
const journal = z.string().min(1).max(MAX_INPUT)
  .describe("Inline 007X simulation journal JSON, up to 64 KiB. Never supply a path or a URL.");
const step = z.number().int().positive().optional()
  .describe("Inspect through this event, counting from 1. Defaults to all events.");

function result(data: Record<string, unknown>): CallToolResult {
  return { structuredContent: data, content: [{ type: "text", text: JSON.stringify(data) }] };
}

server.registerTool("list_scenarios", {
  description: "List the offline 007X transfer simulations and their route details.",
  inputSchema: z.object({}).strict(),
  annotations,
}, () => result({ mode: "simulation", scenarios }));

server.registerTool("replay_scenario", {
  description: "Replay a built-in simulation. Explain the decision using only events up to the selected step.",
  inputSchema: z.object({ scenario: z.enum(["million", "refund", "retry"]), step }).strict(),
  annotations,
}, ({ scenario, step }) => result(investigate(through(example(scenario), step))));

server.registerTool("inspect_journal", {
  description: "Check and explain a supplied simulation journal, including the observed statuses and any receipt.",
  inputSchema: z.object({ journal, step }).strict(),
  annotations,
}, ({ journal, step }) => result(investigate(through(load(journal), step))));

server.registerTool("validate_journal", {
  description: "Check a simulation journal against the SDK and recovery rules. Returns a digest and decision for a valid journal. This does not establish on-chain settlement.",
  inputSchema: z.object({ journal }).strict(),
  annotations,
}, ({ journal }) => result({ valid: true, ...summarize(load(journal)) }));

// Leave room for JSON escaping and MCP metadata without an unbounded read.
await server.connect(new StdioServerTransport(process.stdin, process.stdout, {
  maxBufferSize: MAX_INPUT * 8,
}));
