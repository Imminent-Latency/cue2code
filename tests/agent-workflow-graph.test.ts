import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { agentFeatures } from "../lib/agent-settings";
import {
  AGENT_ROSTER,
  buildWorkflowGraph,
  buildWorkflowWaterfall,
  stageMeta,
  summarizeAgentUsage,
  tokenComposition,
} from "../lib/agent-workflow-graph";
import { TraceStore, traced, tracedRoot } from "../lib/agent-traces";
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
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-wf-test-"));
  const prevTraceDb = process.env.C2C_TRACE_DATABASE;
  try {
    process.env.C2C_TRACE_DATABASE = path.join(dir, "diagnostics.sqlite");
    const db = await TraceStore.open();

    const reflectRoot = await db.start({ role: "reflect", kind: "workflow", mode: "practice" });
    const childModel = await db.start(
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
    await childModel.finish("succeeded");
    const childAudit = await db.start(
      { role: "reflection coach", kind: "audit", model: "gpt-6.2-astra", effort: "low", mode: "practice" },
      childModel,
    );
    childAudit.update({
      usage: { totalTokens: 300, inputTokens: 250, outputTokens: 50 },
    });
    await childAudit.finish("succeeded");
    await reflectRoot.finish("succeeded");

    const ratingRoot = await db.start({ role: "rating attribution", kind: "workflow", mode: "practice" });
    const ratingChild = await db.start(
      { role: "evaluator", kind: "rating-attribution", model: "gpt-6.2-sol", mode: "practice" },
      ratingRoot,
    );
    ratingChild.update({
      usage: { totalTokens: 500, inputTokens: 400, outputTokens: 100 },
    });
    await ratingChild.finish("succeeded");
    await ratingRoot.finish("succeeded");

    const rootsPage = await db.list({ rootsOnly: true, roles: ["reflect", "rating attribution"] });
    assert.equal(rootsPage.runs.length, 2);
    assert.equal(rootsPage.rootRoles.includes("reflect"), true);
    assert.equal(rootsPage.familySummaries[reflectRoot.id].runCount, 3);
    assert.equal(rootsPage.familySummaries[reflectRoot.id].totalTokens, 1500);
    assert.deepEqual(rootsPage.familySummaries[reflectRoot.id].models, ["gpt-6.2-astra"]);

    const usage = await db.usageSummary("practice");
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

    await db.close();
  } finally {
    if (prevTraceDb === undefined) delete process.env.C2C_TRACE_DATABASE;
    else process.env.C2C_TRACE_DATABASE = prevTraceDb;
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

test("AGENT_ROSTER, stageMeta, and TraceStore classify Phase 1-5 workflows cleanly", async () => {
  assert.equal(AGENT_ROSTER.length, 6);
  assert.deepEqual(
    new Set(AGENT_ROSTER.map((a) => a.primaryFeatureId)),
    new Set(agentFeatures.map((f) => f.id)),
  );
  for (const agentDef of AGENT_ROSTER) {
    const bpHtml = renderToStaticMarkup(createElement(AgentBlueprintGraphic, { agentId: agentDef.id }));
    assert.match(bpHtml, /Workflow blueprint/);
  }
  const evaluator = AGENT_ROSTER.find((a) => a.id === "evaluator")!;
  assert.ok(evaluator.workflowRoles.includes("debrief"));
  assert.equal(stageMeta({ role: "java reference", kind: "reference-help" }).label, "Promptbook reply");
  assert.equal(stageMeta({ role: "evaluator", kind: "evaluation-reply" }).label, "Debrief reply");

  const stageWindow: UsageWindowSummary = {
    windowKey: "last30d",
    label: "Last 30 days",
    calls: 5,
    succeededCalls: 5,
    failedCalls: 0,
    inputTokens: 5000,
    cachedInputTokens: 1000,
    outputTokens: 1000,
    reasoningTokens: 0,
    totalTokens: 6000,
    durationMs: 4000,
    sessions: 2,
    avgCallsPerSession: 2.5,
    avgTokensPerSession: 3000,
    byFeature: [
      {
        key: "coaching",
        label: "Focused coaching",
        calls: 2,
        succeededCalls: 2,
        failedCalls: 0,
        inputTokens: 2000,
        cachedInputTokens: 500,
        outputTokens: 400,
        reasoningTokens: 0,
        totalTokens: 2400,
        durationMs: 1200,
      },
    ],
    byStage: [
      {
        key: "audit",
        label: "Verification audit",
        calls: 3,
        succeededCalls: 3,
        failedCalls: 0,
        inputTokens: 3000,
        cachedInputTokens: 500,
        outputTokens: 600,
        reasoningTokens: 0,
        totalTokens: 3600,
        durationMs: 2800,
      },
    ],
  };
  assert.equal(summarizeAgentUsage(stageWindow, "auditor").totalTokens, 3600);
  assert.equal(summarizeAgentUsage(stageWindow, "auditor").calls, 3);
  assert.equal(summarizeAgentUsage(stageWindow, "focused").totalTokens, 2400);
  assert.equal(summarizeAgentUsage(stageWindow, "focused").calls, 2);

  const db = await TraceStore.open(":memory:");
  try {
    const debriefRoot = await db.start({ role: "debrief", kind: "workflow", mode: "practice" });
    const debriefChild = await db.start(
      { role: "evaluator", kind: "evaluation-reply", model: "glm-5.3-flash", mode: "practice" },
      debriefRoot,
    );
    debriefChild.update({ usage: { totalTokens: 400, inputTokens: 300, outputTokens: 100 } });
    await debriefChild.finish("succeeded");
    await debriefRoot.finish("succeeded");

    const refRoot = await db.start({ role: "java help", kind: "workflow", mode: "practice" });
    const refChild = await db.start(
      { role: "java reference", kind: "reference-help", model: "gemma4:31b", mode: "practice" },
      refRoot,
    );
    refChild.update({ usage: { totalTokens: 250, inputTokens: 200, outputTokens: 50 } });
    await refChild.finish("succeeded");
    await refRoot.finish("succeeded");

    const auditSpan = await db.start(
      { role: "reflection coach", kind: "audit", model: "beam", mode: "practice" },
      debriefRoot,
    );
    await auditSpan.finish("succeeded");

    const auditList = await db.list({ kind: "audit" });
    assert.equal(auditList.runs.length, 1);
    assert.equal(auditList.runs[0]!.kind, "audit");

    const usage = await db.usageSummary("practice");
    const wAll = usage.windows.find((w) => w.windowKey === "allTime")!;
    assert.equal(wAll.byFeature.find((f) => f.key === "evaluation")?.totalTokens, 400);
    assert.equal(wAll.byStage.find((s) => s.key === "evaluation-reply")?.totalTokens, 400);
    assert.equal(wAll.byFeature.find((f) => f.key === "java-help")?.totalTokens, 250);
    assert.equal(wAll.byStage.find((s) => s.key === "java-help-reply")?.totalTokens, 250);

    // Verify non-overlapping byAgentModel partitioning, audit deduplication, and active-model filtering
    const reflectRoot = await db.start({ role: "reflect", kind: "workflow", mode: "practice" });
    const coachOld = await db.start(
      { role: "reflection coach", kind: "model", model: "gpt-6.2-astra", mode: "practice" },
      reflectRoot,
    );
    coachOld.update({
      usage: { totalTokens: 1000, inputTokens: 900, cachedInputTokens: 600, outputTokens: 100 },
    });
    await coachOld.finish("succeeded");

    const coachNew = await db.start(
      { role: "reflection coach", kind: "model", model: "agy-acp/gemini-4-hydrogen", mode: "practice" },
      reflectRoot,
    );
    coachNew.update({
      usage: { totalTokens: 500, inputTokens: 400, cachedInputTokens: 100, outputTokens: 100 },
    });
    await coachNew.finish("succeeded");

    const reflectAudit = await db.start(
      { role: "reflection coach", kind: "audit", model: "openai-compat/ollama-cloud/inkling-2-small", mode: "practice" },
      reflectRoot,
    );
    reflectAudit.update({
      usage: { totalTokens: 300, inputTokens: 250, cachedInputTokens: 50, outputTokens: 50 },
    });
    await reflectAudit.finish("succeeded");
    await reflectRoot.finish("succeeded");

    const afterReflect = (await db.usageSummary("practice")).windows.find(
      (w) => w.windowKey === "allTime",
    )!;
    // Coach includes both coach model calls (1000 + 500 = 1500), excluding the audit span (300).
    const coachAll = summarizeAgentUsage(afterReflect, "coach");
    assert.equal(coachAll.calls, 2);
    assert.equal(coachAll.totalTokens, 1500);
    assert.equal(coachAll.uncachedInputTokens, 600);
    assert.equal(coachAll.cachedInputTokens, 700);
    assert.equal(coachAll.outputTokens, 200);

    // Filtered to current coach model: only gemini-4-hydrogen (500 tok: 300 uncached, 100 cached, 100 out).
    const coachCurrent = summarizeAgentUsage(
      afterReflect,
      "coach",
      "agy-acp/gemini-4-hydrogen",
    );
    assert.equal(coachCurrent.calls, 1);
    assert.equal(coachCurrent.totalTokens, 500);
    assert.equal(coachCurrent.uncachedInputTokens, 300);
    assert.equal(coachCurrent.cachedInputTokens, 100);
    assert.equal(coachCurrent.outputTokens, 100);
    assert.equal(coachCurrent.cacheHitRate, 25);

    // Unused model yields clean zeros rather than falling back to all-model totals.
    const coachUnused = summarizeAgentUsage(afterReflect, "coach", "unused-model");
    assert.equal(coachUnused.calls, 0);
    assert.equal(coachUnused.totalTokens, 0);

    // Auditor owns the audit span exclusively (300 tok on inkling-2-small).
    const auditorInkling = summarizeAgentUsage(
      afterReflect,
      "auditor",
      "openai-compat/ollama-cloud/inkling-2-small",
    );
    assert.equal(auditorInkling.calls, 1);
    assert.equal(auditorInkling.totalTokens, 300);
    assert.equal(auditorInkling.uncachedInputTokens, 200);
    assert.equal(auditorInkling.cachedInputTokens, 50);
    assert.equal(auditorInkling.outputTokens, 50);
  } finally {
    await db.close();
  }
});

test("tracedRoot detaches background debriefs, backfillUsage re-classifies stale rows, and waterfall plots Phase 1-2 harness markers", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-wf-detach-"));
  const dbPath = path.join(dir, "diagnostics.sqlite");
  try {
    const db = await TraceStore.open(dbPath);
    let reflectRootId = "";
    let detachedRootId = "";

    await traced(
      { role: "reflect", kind: "workflow", mode: "practice" },
      async (parent) => {
        reflectRootId = parent.id;
        await tracedRoot(
          { role: "debrief", kind: "workflow", mode: "practice" },
          async (detached) => {
            detachedRootId = detached.id;
            await traced(
              { role: "evaluator", kind: "evaluation-reply", model: "glm-5.3-flash", mode: "practice" },
              async (child) => {
                child.update({ usage: { totalTokens: 600, inputTokens: 450, outputTokens: 150 } });
              },
              db,
            );
          },
          db,
        );
      },
      db,
    );

    assert.ok(reflectRootId && detachedRootId);
    assert.notEqual(detachedRootId, reflectRootId);
    const detachedDetail = await db.detail(detachedRootId);
    assert.equal(detachedDetail.run.parentId, null);
    assert.equal(detachedDetail.family.length, 2);

    const reflectDetail = await db.detail(reflectRootId);
    assert.equal(reflectDetail.family.length, 1);

    const wInitial = (await db.usageSummary("practice")).windows.find((w) => w.windowKey === "allTime")!;
    assert.equal(wInitial.byFeature.find((f) => f.key === "evaluation")?.totalTokens, 600);
    assert.equal(wInitial.byFeature.find((f) => f.key === "reflection")?.totalTokens ?? 0, 0);

    // Seed stale pre-fix ledger rows and reopen store to verify automatic reclassification.
    const refRoot = await db.start({ role: "java help", kind: "workflow", mode: "practice" });
    const refChild = await db.start(
      { role: "java reference", kind: "reference-help", model: "gemma4:31b", mode: "practice" },
      refRoot,
    );
    refChild.update({ usage: { totalTokens: 320, inputTokens: 250, outputTokens: 70 } });
    await refChild.finish("succeeded");
    await refRoot.finish("succeeded");

    await db.db.run(
      "UPDATE agent_usage_ledger SET feature='other', stage='other-model' WHERE id=?",
      [refChild.id],
    );
    await db.db.run(
      "UPDATE agent_usage_ledger SET feature='other', stage='other-model' WHERE rootId=?",
      [detachedRootId],
    );
    await db.close();

    const reopened = await TraceStore.open(dbPath);
    const wAfter = (await reopened.usageSummary("practice")).windows.find((w) => w.windowKey === "allTime")!;
    assert.equal(wAfter.byFeature.find((f) => f.key === "java-help")?.totalTokens, 320);
    assert.equal(wAfter.byStage.find((s) => s.key === "java-help-reply")?.totalTokens, 320);
    assert.equal(wAfter.byFeature.find((f) => f.key === "evaluation")?.totalTokens, 600);
    assert.equal(wAfter.byStage.find((s) => s.key === "evaluation-reply")?.totalTokens, 600);
    await reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  // Phase 1-2 harness waterfall marker tones
  const family = sampleReflectFamily();
  const t0 = 1_700_000_000_000;
  const harnessEvents: TraceEvent[] = [
    { seq: 1, at: t0 + 125_000, kind: "tool.batch.started", summary: "round 1 · 3 calls", data: { round: 1, count: 3 } },
    { seq: 2, at: t0 + 135_000, kind: "audit.hydrator", data: { blockingCount: 0 } },
    { seq: 3, at: t0 + 145_000, kind: "audit.hydrator", data: { blockingCount: 1 } },
    { seq: 4, at: t0 + 155_000, kind: "audit.result", data: { ok: true, goalpostDowngradedCount: 0 } },
    { seq: 5, at: t0 + 165_000, kind: "audit.result", data: { ok: false, goalpostDowngradedCount: 1 } },
    { seq: 6, at: t0 + 175_000, kind: "tool.stall_breaker", data: { round: 2 } },
    { seq: 7, at: t0 + 185_000, kind: "question-review.index", data: { milestones: 4 } },
    { seq: 8, at: t0 + 195_000, kind: "question-review.sanitized", data: { count: 2 } },
  ];
  const wf = buildWorkflowWaterfall(family, { "r-model": harnessEvents }, t0 + 210_000);
  const modelRow = wf.rows.find((r) => r.id === "r-model")!;
  assert.deepEqual(
    modelRow.markers.map((m) => m.tone),
    ["tool", "audit", "warn", "audit", "warn", "warn", "audit", "warn"],
  );
});
