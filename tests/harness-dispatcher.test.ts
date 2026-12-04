import assert from "node:assert/strict";
import { test } from "node:test";
import { dispatchToolBatch } from "../lib/harness/dispatcher";
import { ReceiptLedger } from "../lib/harness/receipts";
import { RoundBudgetGuard } from "../lib/harness/round-guard";
import { classifyToolExecutionMode } from "../lib/harness/types";

test("dispatchToolBatch executes read-only calls concurrently in emission order", async () => {
  const events: Array<{ kind: string; data: unknown }> = [];
  let inFlight = 0;
  let peakInFlight = 0;

  const res = await dispatchToolBatch({
    round: 1,
    calls: [
      { id: "c1", name: "replay_seq", rawArguments: JSON.stringify({ seqs: [10] }) },
      { id: "c2", name: "diff_seqs", rawArguments: JSON.stringify({ pairs: [{ from: 1, to: 10 }] }) },
      { id: "c3", name: "read_jobs", rawArguments: JSON.stringify({ kind: "all" }) },
    ],
    handleTool: async (name) => {
      inFlight++;
      peakInFlight = Math.max(peakInFlight, inFlight);
      await new Promise((r) => setTimeout(r, name === "replay_seq" ? 30 : 10));
      inFlight--;
      return { ok: true, data: { tool: name } };
    },
    trace: { event: (kind, data) => events.push({ kind, data }) },
  });

  assert.equal(peakInFlight, 3);
  assert.equal(res.parallelCount, 3);
  assert.equal(res.serialCount, 0);
  assert.deepEqual(
    res.entries.map((e) => e.callId),
    ["c1", "c2", "c3"],
  );
  assert.equal(events[0]?.kind, "tool.batch.started");
});

test("dispatchToolBatch enforces stateful-serial barriers between parallel spans", async () => {
  const order: string[] = [];

  const res = await dispatchToolBatch({
    round: 1,
    calls: [
      { id: "c1", name: "replay", rawArguments: '{"seq":1}' },
      { id: "c2", name: "replay", rawArguments: '{"seq":2}' },
      { id: "c3", name: "verify_trace_math", rawArguments: '{"code":"x=1"}' },
      { id: "c4", name: "read_jobs", rawArguments: '{}' },
    ],
    handleTool: async (name, args: any) => {
      const tag = name === "replay" ? `replay:${args.seq}` : name;
      order.push(`start:${tag}`);
      await new Promise((r) => setTimeout(r, tag === "replay:1" ? 25 : 5));
      order.push(`end:${tag}`);
      return { ok: true, data: { tag } };
    },
  });

  assert.equal(res.parallelCount, 3);
  assert.equal(res.serialCount, 1);
  // Both parallel replay calls must finish BEFORE stateful verify_trace_math starts,
  // and verify_trace_math must finish BEFORE subsequent read_jobs starts.
  const verifyStart = order.indexOf("start:verify_trace_math");
  const verifyEnd = order.indexOf("end:verify_trace_math");
  const jobsStart = order.indexOf("start:read_jobs");
  assert.ok(order.indexOf("end:replay:1") < verifyStart);
  assert.ok(order.indexOf("end:replay:2") < verifyStart);
  assert.ok(verifyEnd < jobsStart);
});

test("dispatchToolBatch truncates oversized batch payloads within maxBatchOutputBytes", async () => {
  const res = await dispatchToolBatch({
    round: 1,
    maxBatchOutputBytes: 1200,
    calls: [
      { id: "big", name: "replay", rawArguments: '{"seq":1}' },
      { id: "small", name: "read_jobs", rawArguments: "{}" },
    ],
    handleTool: async (name) => ({
      ok: true,
      data: name === "replay" ? { code: "x".repeat(4000) } : { jobs: [] },
    }),
  });

  assert.ok(res.totalBytes <= 1200);
  assert.equal(res.truncatedCount, 1);
  assert.equal(res.entries[0]!.truncated, true);
  assert.match(res.entries[0]!.serializedContent, /Output trimmed to fit batch budget/);
  assert.equal(res.entries[1]!.truncated, false);
});

test("RoundBudgetGuard and ReceiptLedger enforce caps and deduplicate receipts", () => {
  const guard = new RoundBudgetGuard({
    maxRounds: 2,
    deadlineMs: Date.now() + 5000,
  });
  assert.equal(guard.startNextRound("Test"), 1);
  assert.equal(guard.hasRemainingRound(), true);
  assert.equal(guard.startNextRound("Test"), 2);
  assert.equal(guard.hasRemainingRound(), false);
  assert.throws(() => guard.startNextRound("Test"), /exceeded 2 tool rounds/);

  const ledger = new ReceiptLedger();
  const r1 = ledger.capture("replay_seq", { seqs: [1] }, { code: "a" });
  const r2 = ledger.capture("replay_seq", { seqs: [1] }, { code: "a" });
  assert.equal(r1, r2);
  assert.equal(ledger.bundle().receipts.length, 1);
  assert.equal(classifyToolExecutionMode("run_notebook"), "stateful-serial");
  assert.equal(classifyToolExecutionMode("replay_seq"), "read-only-parallel");
});
