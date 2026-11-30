import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import {
  buildWorkflowGraph,
  buildWorkflowWaterfall,
  summarizeAgentUsage,
  tokenComposition,
} from "../lib/agent-workflow-graph";
import { TraceStore } from "../lib/agent-traces";
import { GET } from "../app/api/diagnostics/route";
import type {
  TraceDetail,
  TraceEvent,
  TraceRun,
  UsageWindowSummary,
} from "../lib/agent-trace-types";
import {
  AgentBlueprintGraphic,
  WorkflowTraceVisuals,
} from "../components/workflow-trace-visuals";

function makeRun(overrides: Partial<TraceRun> & { id: string; role: string; kind: string }): TraceRun {
  const { id, role, kind, ...rest } = overrides;
  return {
    id,
    parentId: null,
    rootId: "r-root",
    role,
    kind,
    attemptId: "a-1",
    subjectId: null,
    mode: "practice",
    model: "gpt-6.2-astra",
    effort: "low",
    startedAt: 1_000_000,
    endedAt: 1_010_000,
    status: "succeeded",
    error: null,
    threadId: null,
    usage: null,
    ...rest,
  };
}

function sampleReflectFamily(): TraceRun[] {
  const t0 = 1_700_000_000_000;
  return [
    makeRun({
      id: "r-root",
      parentId: null,
      rootId: "r-root",
      role: "reflect",
      kind: "workflow",
      model: null,
      effort: null,
      startedAt: t0,
      endedAt: t0 + 208_000,
    }),
    makeRun({
      id: "r-qr",
      parentId: "r-root",
      rootId: "r-root",
      role: "reflection coach",
      kind: "question-review",
      startedAt: t0,
      endedAt: t0 + 121_400,
    }),
    makeRun({
      id: "r-qgen",
      parentId: "r-qr",
      rootId: "r-root",
      role: "reflection coach",
      kind: "question-generation",
      startedAt: t0,
      endedAt: t0 + 14_500,
      usage: { totalTokens: 26_000, inputTokens: 22_000, outputTokens: 4_000 },
    }),
    makeRun({
      id: "r-qa1",
      parentId: "r-qr",
      rootId: "r-root",
      role: "reflection coach",
      kind: "question-analysis",
      startedAt: t0 + 14_500,
      endedAt: t0 + 71_200,
      usage: { totalTokens: 60_000, inputTokens: 50_000, outputTokens: 10_000 },
    }),
    makeRun({
      id: "r-qa2",
      parentId: "r-qr",
      rootId: "r-root",
      role: "reflection coach",
      kind: "question-analysis",
      startedAt: t0 + 14_500,
      endedAt: t0 + 68_000,
      usage: { totalTokens: 40_000, inputTokens: 35_000, outputTokens: 5_000 },
    }),
    makeRun({
      id: "r-res",
      parentId: "r-qr",
      rootId: "r-root",
      role: "java reference",
      kind: "research",
      startedAt: t0 + 20_000,
      endedAt: t0 + 34_900,
      usage: { totalTokens: 49_000, inputTokens: 45_000, outputTokens: 4_000 },
    }),
    makeRun({
      id: "r-qj",
      parentId: "r-qr",
      rootId: "r-root",
      role: "reflection coach",
      kind: "question-judgment",
      startedAt: t0 + 71_200,
      endedAt: t0 + 121_400,
      usage: { totalTokens: 187_000, inputTokens: 170_000, outputTokens: 17_000 },
    }),
    makeRun({
      id: "r-model",
      parentId: "r-root",
      rootId: "r-root",
      role: "reflection coach",
      kind: "model",
      startedAt: t0 + 121_400,
      endedAt: t0 + 207_900,
      usage: { totalTokens: 115_000, inputTokens: 105_000, outputTokens: 10_000 },
    }),
    makeRun({
      id: "r-audit1",
      parentId: "r-model",
      rootId: "r-root",
      role: "reflection coach",
      kind: "audit",
      startedAt: t0 + 150_500,
      endedAt: t0 + 159_400,
      usage: { totalTokens: 40_000, inputTokens: 38_000, outputTokens: 2_000 },
    }),
    makeRun({
      id: "r-audit2",
      parentId: "r-model",
      rootId: "r-root",
      role: "reflection coach",
      kind: "audit",
      startedAt: t0 + 203_200,
      endedAt: t0 + 207_900,
      usage: { totalTokens: 40_500, inputTokens: 38_500, outputTokens: 2_000 },
    }),
  ];
}

test("buildWorkflowGraph computes hierarchy, numbered siblings, non-overlapping geometry, and live parallelism", () => {
  const family = sampleReflectFamily();
  const layout = buildWorkflowGraph(family, 1_700_000_250_000);

  assert.equal(layout.rootId, "r-root");
  assert.equal(layout.nodes.length, 10);
  assert.equal(layout.edges.length, 9);
  assert.equal(layout.summary.totalTokens, 557_500);
  assert.equal(layout.summary.auditCount, 2);
  assert.equal(layout.summary.modelCallCount, 8);
  assert.ok(layout.summary.maxParallelism >= 3);

  const qa1 = layout.nodes.find((n) => n.id === "r-qa1");
  const qa2 = layout.nodes.find((n) => n.id === "r-qa2");
  const a1 = layout.nodes.find((n) => n.id === "r-audit1");
  const a2 = layout.nodes.find((n) => n.id === "r-audit2");
  assert.equal(qa1?.label, "Evidence analyst #1");
  assert.equal(qa2?.label, "Evidence analyst #2");
  assert.equal(a1?.label, "Audit #1");
  assert.equal(a2?.label, "Audit #2");

  // Depth placement strictly increases along edges.
  const nodeMap = new Map(layout.nodes.map((n) => [n.id, n]));
  for (const edge of layout.edges) {
    const from = nodeMap.get(edge.from)!;
    const to = nodeMap.get(edge.to)!;
    assert.ok(to.depth > from.depth);
    assert.ok(to.x > from.x);
  }

  // No two node bounding boxes overlap.
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const n1 = layout.nodes[i];
      const n2 = layout.nodes[j];
      const overlapX = n1.x < n2.x + n2.w && n1.x + n1.w > n2.x;
      const overlapY = n1.y < n2.y + n2.h && n1.y + n1.h > n2.y;
      assert.equal(overlapX && overlapY, false, `Overlap between ${n1.id} and ${n2.id}`);
    }
  }

  // Orphan parent falls back safely to root; running run measures elapsed up to `now`.
  const t0 = 1_700_000_000_000;
  const runningAndOrphan = buildWorkflowGraph(
    [
      makeRun({
        id: "r-root",
        role: "java help",
        kind: "workflow",
        startedAt: t0,
        endedAt: null,
        status: "running",
      }),
      makeRun({
        id: "r-child",
        parentId: "missing-parent",
        rootId: "r-root",
        role: "java reference",
        kind: "model",
        startedAt: t0 + 1_000,
        endedAt: null,
        status: "running",
      }),
    ],
    t0 + 12_500,
  );
  assert.equal(runningAndOrphan.edges.length, 1);
  assert.equal(runningAndOrphan.edges[0].from, "r-root");
  assert.equal(runningAndOrphan.summary.runningCount, 2);
  assert.equal(runningAndOrphan.summary.totalDurationMs, 12_500);
});

test("buildWorkflowWaterfall computes DFS order, bounded bars, ticks, and event milestone markers", () => {
  const family = sampleReflectFamily();
  const t0 = 1_700_000_000_000;
  const events: TraceEvent[] = [
    { seq: 1, at: t0 + 130_000, kind: "tool.call", summary: "run_notebook", data: {} },
    { seq: 2, at: t0 + 180_000, kind: "validation.failed", summary: "Claim drift", data: {} },
    { seq: 3, at: t0 + 207_000, kind: "message.completed", data: {} },
  ];
  const wf = buildWorkflowWaterfall(family, { "r-model": events }, t0 + 210_000);
  assert.equal(wf.rows.length, 10);
  assert.equal(wf.ticks.length, 5);
  assert.equal(wf.ticks[0].pct, 0);
  assert.equal(wf.ticks[4].pct, 100);

  for (const row of wf.rows) {
    assert.ok(row.startPct >= 0 && row.startPct <= 100);
    assert.ok(row.widthPct >= 0 && row.startPct + row.widthPct <= 100.0001);
  }
  const modelRow = wf.rows.find((r) => r.id === "r-model")!;
  assert.equal(modelRow.markers.length, 3);
  assert.deepEqual(
    modelRow.markers.map((m) => m.tone),
    ["tool", "warn", "done"],
  );
});

test("summarizeAgentUsage and tokenComposition aggregate features and ratios cleanly", () => {
  const window: UsageWindowSummary = {
    windowKey: "last30d",
    label: "Last 30 days",
    calls: 10,
    succeededCalls: 9,
    failedCalls: 1,
    inputTokens: 100_000,
    cachedInputTokens: 60_000,
    outputTokens: 20_000,
    reasoningTokens: 5_000,
    totalTokens: 120_000,
    durationMs: 40_000,
    sessions: 3,
    avgCallsPerSession: 3.3,
    avgTokensPerSession: 40_000,
    byFeature: [
      {
        key: "reflection",
        label: "Reflection chat",
        calls: 6,
        succeededCalls: 6,
        failedCalls: 0,
        inputTokens: 70_000,
        cachedInputTokens: 49_000,
        outputTokens: 12_000,
        reasoningTokens: 3_000,
        totalTokens: 82_000,
        durationMs: 24_000,
      },
      {
        key: "background-solving",
        label: "Background",
        calls: 2,
        succeededCalls: 1,
        failedCalls: 1,
        inputTokens: 20_000,
        cachedInputTokens: 10_000,
        outputTokens: 5_000,
        reasoningTokens: 1_500,
        totalTokens: 25_000,
        durationMs: 10_000,
      },
      {
        key: "java-help",
        label: "Java help",
        calls: 2,
        succeededCalls: 2,
        failedCalls: 0,
        inputTokens: 10_000,
        cachedInputTokens: 1_000,
        outputTokens: 3_000,
        reasoningTokens: 500,
        totalTokens: 13_000,
        durationMs: 6_000,
      },
    ],
    byStage: [],
  };

  const coachStats = summarizeAgentUsage(window, "coach");
  assert.equal(coachStats.calls, 8);
  assert.equal(coachStats.totalTokens, 107_000);
  assert.equal(coachStats.failedCalls, 1);
  assert.equal(coachStats.successRate, 88);

  const refStats = summarizeAgentUsage(window, "reference");
  assert.equal(refStats.calls, 2);
  assert.equal(refStats.totalTokens, 13_000);
  assert.equal(refStats.cacheHitRate, 10);

  const comp = tokenComposition(window);
  assert.equal(
    comp.uncachedInputPct + comp.cachedInputPct + comp.visibleOutputPct + comp.reasoningPct,
    100,
  );
  assert.equal(comp.cacheHitRate, 60);
  assert.equal(comp.successRate, 90);
  assert.equal(comp.avgDurationMs, 4000);
});

test("TraceStore and diagnostics API support root workflow filtering, familySummaries, and byModel usage", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "duo-wf-test-"));
  const prevTraceDb = process.env.DUO_TRACE_DATABASE;
  try {
    process.env.DUO_TRACE_DATABASE = path.join(dir, "diagnostics.sqlite");
    const db = new TraceStore();

    const reflectRoot = db.start({ role: "reflect", kind: "workflow", mode: "practice" });
    const childModel = db.start(
      { role: "reflection coach", kind: "model", model: "gpt-6.2-astra", effort: "low", mode: "practice" },
      reflectRoot,
    );
    childModel.update({
      usage: {
        totalTokens: 1200,
        inputTokens: 1000,
        cachedInputTokens: 400,
        outputTokens: 200,
        reasoningTokens: 50,
      },
    });
    childModel.finish("succeeded");
    const childAudit = db.start(
      { role: "reflection coach", kind: "audit", model: "gpt-6.2-astra", effort: "low", mode: "practice" },
      childModel,
    );
    childAudit.update({
      usage: { totalTokens: 300, inputTokens: 250, outputTokens: 50 },
    });
    childAudit.finish("succeeded");
    reflectRoot.finish("succeeded");

    const ratingRoot = db.start({ role: "rating attribution", kind: "workflow", mode: "practice" });
    const ratingChild = db.start(
      { role: "evaluator", kind: "rating-attribution", model: "gpt-6.2-sol", mode: "practice" },
      ratingRoot,
    );
    ratingChild.update({
      usage: { totalTokens: 500, inputTokens: 400, outputTokens: 100 },
    });
    ratingChild.finish("succeeded");
    ratingRoot.finish("succeeded");

    const rootsPage = db.list({ rootsOnly: true, roles: ["reflect", "rating attribution"] });
    assert.equal(rootsPage.runs.length, 2);
    assert.equal(rootsPage.rootRoles.includes("reflect"), true);
    assert.equal(rootsPage.familySummaries[reflectRoot.id].runCount, 3);
    assert.equal(rootsPage.familySummaries[reflectRoot.id].totalTokens, 1500);
    assert.deepEqual(rootsPage.familySummaries[reflectRoot.id].models, ["gpt-6.2-astra"]);

    const usage = db.usageSummary("practice");
    const wAll = usage.windows.find((w) => w.windowKey === "allTime")!;
    assert.ok(wAll.byModel && wAll.byModel.length === 2);
    assert.equal(wAll.byModel.find((m) => m.key === "gpt-6.2-astra")?.totalTokens, 1500);
    assert.equal(wAll.byStage.find((s) => s.key === "rating-attribution")?.totalTokens, 500);

    const apiRes = await (
      await GET(
        new Request("http://127.0.0.1:4318/api/diagnostics?roots=1&roles=reflect", {
          headers: { host: "127.0.0.1:4318", origin: "http://127.0.0.1:4318" },
        }),
      )
    ).json();
    assert.equal(apiRes.runs.length, 1);
    assert.equal(apiRes.runs[0].role, "reflect");
    assert.equal(apiRes.familySummaries[reflectRoot.id].totalTokens, 1500);

    db.close();
  } finally {
    if (prevTraceDb === undefined) delete process.env.DUO_TRACE_DATABASE;
    else process.env.DUO_TRACE_DATABASE = prevTraceDb;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AgentBlueprintGraphic and WorkflowTraceVisuals render valid SSR markup", () => {
  const family = sampleReflectFamily();
  const detail: TraceDetail = {
    run: family[0],
    family,
    events: [
      { seq: 1, at: family[0].startedAt + 1000, kind: "tool.call", summary: "run_notebook", data: {} },
    ],
  };

  const bpHtml = renderToStaticMarkup(createElement(AgentBlueprintGraphic, { agentId: "coach" }));
  assert.match(bpHtml, /Workflow blueprint/);
  assert.match(bpHtml, /Solving analysis/);
  assert.match(bpHtml, /Verification audit/);

  const wfHtml = renderToStaticMarkup(
    createElement(MantineProvider, {
      children: createElement(WorkflowTraceVisuals, {
        detail,
        selectedId: "r-model",
        onSelect: () => {},
      }),
    }),
  );
  assert.match(wfHtml, /Workflow execution map/);
  assert.match(wfHtml, /Evidence analyst #1/);
  assert.match(wfHtml, /Audit #2/);
  assert.match(wfHtml, /557\.5k/);
});
