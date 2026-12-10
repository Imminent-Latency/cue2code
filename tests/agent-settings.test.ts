import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  agentFeatures,
  agentSettingsSchema,
  availableTeamProfiles,
  expectationForModel,
  lowSettings,
  normalizeDefaultLanguage,
  recommendedDefaultProfile,
  recommendedDefaultSettings,
  resolveAgentChoice,
  resolveAuditorChoice,
  resolveAuditorFallbackPolicy,
  resolveDefaultLanguage,
  summarizeFeatureSetExpectation,
  summarizeProviderExpectation,
  validateAgentChoice,
  type AgentSettings,
  type EvalModelHint,
} from "../lib/agent-settings";
import {
  baselineAgentModel,
  readAgentSettings,
  saveAgentSettings,
} from "../lib/agent-settings-store";
import { agent, AgentRuntime } from "../lib/agents";
import { GET, POST } from "../app/api/agent/settings/route";
import {
  aggregateEvalModelHints,
  collectEvalModelHints,
} from "../lib/eval-model-hints";

test("Low is platform-wide; custom edits are per feature and cannot leak into a preset", () => {
  const s = lowSettings("baseline");
  s.features.reflection = { model: "different", effort: "high" };
  for (const f of agentFeatures)
    assert.deepEqual(resolveAgentChoice(s, f.role, "baseline"), {
      model: "baseline",
      effort: "low",
    });
  s.preset = "custom";
  assert.deepEqual(resolveAgentChoice(s, "reflection coach", "baseline"), {
    model: "different",
    effort: "high",
  });
  assert.equal(resolveAgentChoice(s, "coach", "baseline").effort, "low");
  assert.throws(() => agentSettingsSchema.parse({ ...s, preset: "thirsty" }));
  assert.throws(() =>
    agentSettingsSchema.parse({
      ...s,
      features: { reflection: s.features.reflection },
    }),
  );
  assert.throws(
    () =>
      validateAgentChoice(s.features.reflection, [
        { model: "different", name: "Different", efforts: ["low"] },
      ]),
    /does not advertise/,
  );
  assert.throws(
    () => validateAgentChoice(s.features.reflection, []),
    /catalog/,
  );
});
test("settings survive reload, normalize Low, and reject corrupt data without a hidden fallback", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "duo-settings-"));
  const file = path.join(dir, "settings.json");
  try {
    assert.equal(readAgentSettings(file, "baseline").preset, "low");
    const s = lowSettings("baseline");
    s.preset = "custom";
    s.features.planning = { model: "smaller", effort: "low" };
    saveAgentSettings(s, file, "baseline");
    assert.deepEqual(readAgentSettings(file, "baseline"), s);
    const legacy = structuredClone(s) as any;
    delete legacy.features.reference;
    writeFileSync(file, JSON.stringify(legacy));
    assert.deepEqual(readAgentSettings(file, "baseline"), s);
    s.preset = "low";
    saveAgentSettings(s, file, "baseline");
    assert.deepEqual(
      readAgentSettings(file, "baseline"),
      lowSettings("baseline"),
    );
    writeFileSync(file, "broken");
    assert.throws(() => readAgentSettings(file), /could not be read/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
test("each harness sends its resolved model and effort, with settings fixed for the running turn", async () => {
  let settings: AgentSettings = lowSettings(baselineAgentModel());
  const runtime = new AgentRuntime(() => structuredClone(settings));
  runtime.connect = async () => {};
  runtime.status = async () => ({
    signedIn: true,
    plan: "test",
    model: "test",
    provider: "test",
  });
  runtime.models = async () => [
    {
      model: baselineAgentModel(),
      name: "Baseline",
      efforts: ["low", "medium"],
    },
    { model: "alternate", name: "Alternate", efforts: ["low", "high"] },
  ];
  const sent: { method: string; params: any }[] = [];
  let changeDuringTurn = false;
  runtime.rpc = async (method, params: any) => {
    sent.push({ method, params });
    if (method === "thread/start") {
      if (changeDuringTurn)
        settings.features.reflection = { model: "alternate", effort: "high" };
      return { thread: { id: "test-thread" }, model: params.model };
    }
    if (method === "turn/start") {
      queueMicrotask(() => {
        runtime.receive({
          method: "item/completed",
          params: {
            threadId: "test-thread",
            item: { type: "agentMessage", text: '{"technicalClaims":[]}' },
          },
        });
        runtime.receive({
          method: "turn/completed",
          params: { threadId: "test-thread", turn: { status: "completed" } },
        });
      });
      return { turn: { id: "test-turn" } };
    }
    return {};
  };
  for (const f of agentFeatures) {
    sent.length = 0;
    await runtime.run(f.role, "Test", {}, {});
    assert.equal(
      sent.find((r) => r.method === "thread/start")!.params.model,
      baselineAgentModel(),
    );
    assert.equal(
      sent.find((r) => r.method === "turn/start")!.params.effort,
      "low",
    );
    if (f.id === "reference") {
      const start = sent.find((r) => r.method === "thread/start")!.params;
      assert.deepEqual(
        start.dynamicTools.map((t: any) => t.name),
        [
          "read_java_reference",
          "read_java_source",
          "search_java_reference",
          "read_secondary_reference",
        ],
      );
      assert.equal(runtime.contexts.size, 0);
      assert.equal(runtime.referenceContexts.size, 0);
      assert.equal(runtime.researchContexts.size, 0);
    }
  }
  settings.preset = "custom";
  changeDuringTurn = true;
  const running = await runtime.run("reflection coach", "Test", {}, {});
  assert.equal(running.effort, "low");
  const next = await runtime.run("reflection coach", "Test", {}, {});
  assert.equal(next.model, "alternate");
  assert.equal(next.effort, "high");
  settings.features.reflection.effort = "unsupported";
  const count = sent.length;
  await assert.rejects(
    runtime.run("reflection coach", "Test", {}, {}),
    /does not advertise/,
  );
  assert.equal(sent.length, count); // Nothing sent to inference after validation fails.
});
test("settings API rejects cross-origin changes and untuned presets before writing", async () => {
  const request = (method: string, origin: string, body?: unknown) =>
    new Request("http://127.0.0.1:4318/api/agent/settings", {
      method,
      headers: {
        host: "127.0.0.1:4318",
        origin,
        "content-type": "application/json",
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
  assert.equal(
    (await GET(request("GET", "https://elsewhere.example"))).status,
    400,
  );
  assert.equal(
    (
      await POST(
        request("POST", "https://elsewhere.example", lowSettings("test")),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await POST(
        request("POST", "http://127.0.0.1:4318", {
          ...lowSettings("test"),
          preset: "optimal",
        }),
      )
    ).status,
    400,
  );
});

test("evidence audit repairs once and refuses a second unsupported reply", async () => {
  for (const rejectAgain of [false, true]) {
    const runtime = new AgentRuntime(() => lowSettings(baselineAgentModel()));
    runtime.connect = async () => {};
    runtime.status = async () => ({
      signedIn: true,
      plan: "test",
      model: "test",
      provider: "test",
    });
    runtime.models = async () => [
      { model: baselineAgentModel(), name: "Baseline", efforts: ["low"] },
    ];
    let thread = 0;
    let audits = 0;
    let candidates = 0;
    const auditThreads = new Set<string>();
    runtime.rpc = async (method, params: any) => {
      if (method === "thread/start") {
        const id = `audit-test-${++thread}`;
        if (!params.dynamicTools.length) auditThreads.add(id);
        assert.equal(params.model, baselineAgentModel());
        return { thread: { id }, model: params.model };
      }
      if (method === "turn/start") {
        const audit = auditThreads.has(params.threadId);
        const value = audit
          ? {
              ok: ++audits > 1 && !rejectAgain,
              issues:
                audits > 1 && !rejectAgain
                  ? []
                  : [
                      {
                        kind: "unsupported-interpretation",
                        domain: "technical",
                        message: "Remove unsupported complexity assertion",
                        sequences: [],
                      },
                    ],
            }
          : {
              message:
                ++candidates === 1
                  ? "Unsupported claim"
                  : "Revised explanation",
              technicalClaims: [],
            };
        queueMicrotask(() => {
          runtime.receive({
            method: "item/completed",
            params: {
              threadId: params.threadId,
              item: { type: "agentMessage", text: JSON.stringify(value) },
            },
          });
          runtime.receive({
            method: "turn/completed",
            params: {
              threadId: params.threadId,
              turn: { status: "completed" },
            },
          });
        });
        return { turn: { id: `turn-${audits}-${candidates}` } };
      }
      return {};
    };
    const run = runtime.run("reflection coach", "Test", {}, {});
    if (rejectAgain) await assert.rejects(run, /could not verify/);
    else {
      const result = await run;
      assert.equal(result.value.message, "Revised explanation");
      assert.deepEqual(result.research?.audit, { passes: 2, revised: true });
    }
    assert.equal(candidates, 2);
    assert.equal(audits, 2);
    assert.equal(runtime.researchContexts.size, 0);
  }
});

test("defaultLanguage persists across Low and Custom presets and normalizes default Java", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "duo-lang-settings-"));
  const file = path.join(dir, "settings.json");
  try {
    const initial = readAgentSettings(file, "baseline");
    assert.equal(resolveDefaultLanguage(initial), "java");
    assert.equal(normalizeDefaultLanguage("java"), undefined);
    assert.equal(normalizeDefaultLanguage("cpp"), "cpp");
    assert.equal(initial.defaultLanguage, undefined);

    const savedCppLow = saveAgentSettings(
      { ...lowSettings("baseline"), defaultLanguage: "cpp" },
      file,
      "baseline",
    );
    assert.equal(savedCppLow.defaultLanguage, "cpp");
    assert.equal(readAgentSettings(file, "baseline").defaultLanguage, "cpp");
    assert.equal(
      resolveDefaultLanguage(readAgentSettings(file, "baseline")),
      "cpp",
    );

    const custom = lowSettings("baseline");
    custom.preset = "custom";
    custom.features.planning = { model: "smaller", effort: "low" };
    custom.defaultLanguage = "cpp";
    saveAgentSettings(custom, file, "baseline");
    assert.equal(readAgentSettings(file, "baseline").defaultLanguage, "cpp");

    saveAgentSettings(
      { ...lowSettings("baseline"), defaultLanguage: "java" },
      file,
      "baseline",
    );
    const resetJava = readAgentSettings(file, "baseline");
    assert.equal(resetJava.defaultLanguage, undefined);
    assert.equal(resolveDefaultLanguage(resetJava), "java");
    assert.deepEqual(resetJava, lowSettings("baseline"));

    assert.equal(
      agentSettingsSchema.parse({
        ...lowSettings("baseline"),
        defaultLanguage: "python",
      }).defaultLanguage,
      "python",
    );

    assert.throws(() =>
      agentSettingsSchema.parse({
        ...lowSettings("baseline"),
        defaultLanguage: "haskell",
      }),
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("auditor feature slot, Team Profiles, configurable Custom fallback, and settings API modelHints", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "duo-auditor-settings-"));
  const file = path.join(dir, "settings.json");
  try {
    // 1. Legacy v1 config without features.auditor falls back to reflection by default
    const legacy = structuredClone(lowSettings("coach-local")) as any;
    legacy.preset = "custom";
    legacy.features.reflection = { model: "coach-local", effort: "high" };
    delete legacy.features.auditor;
    writeFileSync(file, JSON.stringify(legacy));
    const migratedMatch = readAgentSettings(file, "baseline-sol");
    assert.deepEqual(migratedMatch.features.auditor, {
      model: "coach-local",
      effort: "high",
    });
    assert.equal(resolveAuditorFallbackPolicy(migratedMatch), "match-reflection");

    // 2. Legacy v1 config with explicit auditorFallback="baseline" falls back to baseline
    legacy.auditorFallback = "baseline";
    writeFileSync(file, JSON.stringify(legacy));
    const migratedBaseline = readAgentSettings(file, "baseline-sol");
    assert.deepEqual(migratedBaseline.features.auditor, {
      model: "baseline-sol",
      effort: "low",
    });

    // 3. Team Profiles pair fastModel for auditor
    const profiles = availableTeamProfiles([
      { model: "gpt-6.2-astra", name: "Astra", efforts: ["low", "medium"] },
      { model: "gpt-6.2-sol", name: "Sol", efforts: ["low"] },
    ]);
    assert.equal(profiles.length, 1);
    assert.deepEqual(profiles[0]!.features.auditor, {
      model: "gpt-6.2-sol",
      effort: "low",
    });

    // 4. resolveAuditorChoice precedence: explicit > custom feature > active coach
    const customSettings = lowSettings("baseline-sol");
    customSettings.preset = "custom";
    customSettings.features.reflection = { model: "coach-m", effort: "medium" };
    customSettings.features.auditor = { model: "auditor-m", effort: "low" };
    assert.deepEqual(
      resolveAuditorChoice(
        customSettings,
        { model: "coach-m", effort: "medium" },
        "baseline-sol",
      ),
      { model: "auditor-m", effort: "low" },
    );
    assert.deepEqual(
      resolveAuditorChoice(
        customSettings,
        { model: "coach-m", effort: "medium" },
        "baseline-sol",
        { model: "cli-auditor", effort: "high" },
      ),
      { model: "cli-auditor", effort: "high" },
    );

    // 5. GET /api/agent/settings exposes modelHints cleanly (stubbing live CLI discovery)
    const runtime = agent();
    const origModels = runtime.models;
    const prevEvalsDir = process.env.DUO_EVALS_DIR;
    process.env.DUO_EVALS_DIR = path.join(dir, "evals");
    runtime.models = async () => [
      { model: "gpt-6.2-sol", name: "Sol", efforts: ["low"] },
    ];
    try {
      const res = await GET(
        new Request("http://127.0.0.1:4318/api/agent/settings", {
          headers: { host: "127.0.0.1:4318" },
        }),
      );
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.equal(typeof body.modelHints, "object");
      assert.deepEqual(
        body.recommended,
        recommendedDefaultSettings(
          [{ model: "gpt-6.2-sol", name: "Sol", efforts: ["low"] }],
          baselineAgentModel(),
        ),
      );
    } finally {
      runtime.models = origModels;
      if (prevEvalsDir === undefined) delete process.env.DUO_EVALS_DIR;
      else process.env.DUO_EVALS_DIR = prevEvalsDir;
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("aggregateEvalModelHints merges newest full auditor metrics under resolved aliases", () => {
  type EvalRuns = Parameters<typeof aggregateEvalModelHints>[0];
  type DetailFn = Parameters<typeof aggregateEvalModelHints>[1];
  type EvalDetail = ReturnType<DetailFn>;

  const baseModelSummary = {
    effort: "low",
    coachOkCount: 0,
    coldTotal: 0,
    coldOk: 0,
    auditPass1Count: 0,
    avgDeterministicScore: null,
    avgJudgeScore: null,
    judgeScoredCount: 0,
    p95DurationMs: 6500,
    timeouts: 0,
    provider5xx: 0,
    justifiedReadyCount: 0,
    prematureReadyCount: 0,
    learnerExitCount: 0,
    deliveryErrorCount: 0,
    deliveredTurns: 0,
    attemptedTurns: 0,
  };

  const runs = [
    {
      id: "opening-run",
      label: "opening-run",
      mode: "opening",
      harness: "classic",
      auditor: "gpt-6.2-sol",
      suite: "opening:curated",
      reviewMode: "reuse",
      judgeSpec: "agy/gemini-4-neon-low",
      createdAt: null,
      mtimeMs: 1000,
      hasTracesDb: true,
      totalItems: 5,
      models: ["ollama/beam"],
      modelCount: 1,
    },
    {
      id: "aud-smoke",
      label: "aud-smoke",
      mode: "auditor",
      harness: "classic",
      auditor: "ollama/beam",
      suite: "auditor-golden",
      reviewMode: "reuse",
      judgeSpec: "none",
      createdAt: null,
      mtimeMs: 9000,
      hasTracesDb: true,
      totalItems: 1,
      models: ["ollama/beam"],
      modelCount: 1,
    },
    {
      id: "aud-old",
      label: "aud-old",
      mode: "auditor",
      harness: "classic",
      auditor: "ollama/beam",
      suite: "auditor-golden",
      reviewMode: "reuse",
      judgeSpec: "none",
      createdAt: null,
      mtimeMs: 2000,
      hasTracesDb: true,
      totalItems: 60,
      models: ["ollama/beam"],
      modelCount: 1,
    },
    {
      id: "aud-new",
      label: "aud-new",
      mode: "auditor",
      harness: "classic",
      auditor: "ollama/beam",
      suite: "auditor-golden",
      reviewMode: "reuse",
      judgeSpec: "none",
      createdAt: null,
      mtimeMs: 5000,
      hasTracesDb: true,
      totalItems: 60,
      models: ["ollama/beam"],
      modelCount: 1,
    },
  ] as unknown as EvalRuns;

  const details: Record<string, EvalDetail> = {
    "opening-run": {
      modelSummaries: [
        {
          ...baseModelSummary,
          modelSpec: "ollama/beam",
          resolvedModel: "openai-compat/ollama-cloud/beam",
          totalCases: 4,
          warmTotal: 4,
          warmOk: 3,
          auditPass1Rate: 0.75,
          medianDurationMs: 28300,
          totalObservedTokens: 120000,
          tokensPerApproved: 40000,
        },
      ],
    } as unknown as EvalDetail,
    "aud-smoke": {
      modelSummaries: [
        {
          ...baseModelSummary,
          modelSpec: "ollama/beam",
          resolvedModel: "openai-compat/ollama-cloud/beam",
          totalCases: 1,
          warmTotal: 1,
          warmOk: 1,
          auditPass1Rate: null,
          medianDurationMs: 99900,
          totalObservedTokens: 1000,
          tokensPerApproved: null,
          auditorMetrics: {
            blockingRecall: 50,
            falsePositiveRate: 50,
            movingGoalpostRate: 0,
            avgCleanToolRounds: 0,
            hydratorCatches: 0,
            tp: 0,
            fp: 0,
            tn: 1,
            fn: 0,
            goalpostTotal: 0,
            goalpostFailures: 0,
          },
        },
      ],
    } as unknown as EvalDetail,
    "aud-old": {
      modelSummaries: [
        {
          ...baseModelSummary,
          modelSpec: "ollama/beam",
          resolvedModel: "openai-compat/ollama-cloud/beam",
          totalCases: 60,
          warmTotal: 36,
          warmOk: 34,
          auditPass1Rate: null,
          medianDurationMs: 8000,
          totalObservedTokens: 1200000,
          tokensPerApproved: null,
          auditorMetrics: {
            blockingRecall: 92,
            falsePositiveRate: 5.6,
            movingGoalpostRate: 0,
            avgCleanToolRounds: 0,
            hydratorCatches: 8,
            tp: 22,
            fp: 2,
            tn: 34,
            fn: 2,
            goalpostTotal: 12,
            goalpostFailures: 0,
          },
        },
      ],
    } as unknown as EvalDetail,
    "aud-new": {
      modelSummaries: [
        {
          ...baseModelSummary,
          modelSpec: "ollama/beam",
          resolvedModel: "openai-compat/ollama-cloud/beam",
          totalCases: 60,
          warmTotal: 36,
          warmOk: 36,
          auditPass1Rate: null,
          medianDurationMs: 3696,
          totalObservedTokens: 1055403,
          tokensPerApproved: null,
          auditorMetrics: {
            blockingRecall: 100,
            falsePositiveRate: 0,
            movingGoalpostRate: 0,
            avgCleanToolRounds: 0.08,
            hydratorCatches: 8,
            tp: 24,
            fp: 0,
            tn: 36,
            fn: 0,
            goalpostTotal: 12,
            goalpostFailures: 0,
          },
        },
      ],
    } as unknown as EvalDetail,
  };

  const hints = aggregateEvalModelHints(runs, (id) => details[id]!);
  const beam = hints["ollama/beam"];
  assert.ok(beam);
  assert.equal(beam.summaryText, "Warm 75% (3/4) · 28.3s p50 · 40K tok/ok");
  assert.equal(
    beam.auditorSummaryText,
    "Recall 100% · FPR 0% · 3.7s p50 · 18K tok/chk",
  );
  assert.equal(beam.auditorRecall, 100);
  assert.equal(beam.auditorFpr, 0);
  assert.equal(beam.auditorP50Ms, 3696);
  assert.deepEqual(hints["openai-compat/ollama-cloud/beam"], beam);
  assert.deepEqual(hints["openai-compat/ollama/beam"], beam);

  const liveHints = collectEvalModelHints();
  if (liveHints["ollama/beam"]?.auditorSummaryText) {
    assert.ok(liveHints["ollama/beam"].auditorSummaryText.includes("Recall"));
  }

  // Split runs across >4 directories still retain hints for models in older batches
  const splitRuns = Array.from({ length: 6 }, (_, i) => ({
    id: `open-${i}`,
    label: `open-${i}`,
    mode: "opening",
    harness: "classic",
    auditor: "ollama/beam",
    suite: "opening:curated",
    reviewMode: "reuse",
    judgeSpec: "none",
    createdAt: null,
    mtimeMs: 10_000 - i * 1000,
    hasTracesDb: true,
    totalItems: 5,
    models: [`model-${i}`],
    modelCount: 1,
  })) as unknown as EvalRuns;
  const splitHints = aggregateEvalModelHints(splitRuns, (id) => ({
    modelSummaries: [
      {
        ...baseModelSummary,
        modelSpec: `model-${id.replace("open-", "")}`,
        resolvedModel: `model-${id.replace("open-", "")}`,
        totalCases: 4,
        warmTotal: 4,
        warmOk: 4,
        auditPass1Rate: 1,
        medianDurationMs: 5000,
        totalObservedTokens: 40000,
        tokensPerApproved: 10000,
      },
    ],
  }) as unknown as EvalDetail);
  assert.ok(splitHints["model-5"], "Expected 6th split run model hint to be retained");
});

test("availableTeamProfiles includes eval-tuned profiles when Ollama Cloud models exist and aggregateEvalModelHints tracks specialized modes", () => {
  const fullCatalog = [
    { model: "gpt-6.1-terra", name: "GPT-6.1 Terra", efforts: ["low", "medium"] },
    { model: "gpt-6-luna", name: "GPT-6-Luna", efforts: ["low", "medium"] },
    { model: "gpt-6.2-astra", name: "Astra", efforts: ["low", "medium"] },
    { model: "gpt-6.2-sol", name: "Sol", efforts: ["low"] },
    { model: "claude-acp/opus", name: "Claude · Opus 5.5", efforts: ["low", "medium"] },
    { model: "claude-acp/sonnet", name: "Claude · Sonnet 5.5", efforts: ["low"] },
    { model: "claude-acp/haiku", name: "Claude · Haiku 5.5", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/inkling-2-small", name: "Ollama Cloud · inkling-2-small", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/beam", name: "Ollama Cloud · beam", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/gemma4:31b", name: "Ollama Cloud · gemma4:31b", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/glm-5.3-flash", name: "Ollama Cloud · glm-5.3-flash", efforts: ["low"] },
  ];
  const fullProfiles = availableTeamProfiles(fullCatalog);
  assert.deepEqual(
    fullProfiles.map((p) => p.id),
    ["hybrid-eval", "openai-low", "claude-low", "ollama-eval"],
  );
  assert.equal(fullProfiles[0]!.recommended, true);

  const codexOnly = fullProfiles.find((p) => p.id === "openai-low")!;
  assert.equal(codexOnly.features.reflection.model, "gpt-6.1-terra");
  assert.equal(codexOnly.features.coaching.model, "gpt-6.1-terra");
  assert.equal(codexOnly.features.evaluation.model, "gpt-6.1-terra");
  assert.equal(codexOnly.features.auditor.model, "gpt-6.1-terra");
  assert.equal(codexOnly.features.planning.model, "gpt-6.1-terra");
  assert.equal(codexOnly.features.reference.model, "gpt-6-luna");

  const claudeOnly = fullProfiles.find((p) => p.id === "claude-low")!;
  assert.equal(claudeOnly.features.reflection.model, "claude-acp/sonnet");
  assert.equal(claudeOnly.features.coaching.model, "claude-acp/sonnet");
  assert.equal(claudeOnly.features.auditor.model, "claude-acp/haiku");
  assert.equal(claudeOnly.features.reference.model, "claude-acp/haiku");
  assert.equal(claudeOnly.features.evaluation.model, "claude-acp/sonnet");
  assert.equal(claudeOnly.features.planning.model, "claude-acp/sonnet");

  const ollamaOnly = fullProfiles.find((p) => p.id === "ollama-eval")!;
  assert.equal(ollamaOnly.features.reflection.model, "openai-compat/ollama-cloud/glm-5.3-flash");
  assert.equal(ollamaOnly.features.coaching.model, "openai-compat/ollama-cloud/gemma4:31b");
  assert.equal(ollamaOnly.features.auditor.model, "openai-compat/ollama-cloud/inkling-2-small");
  assert.equal(ollamaOnly.features.reference.model, "openai-compat/ollama-cloud/gemma4:31b");
  assert.equal(ollamaOnly.features.evaluation.model, "openai-compat/ollama-cloud/inkling-2-small");
  assert.equal(ollamaOnly.features.planning.model, "openai-compat/ollama-cloud/glm-5.3-flash");

  const mixedFull = fullProfiles.find((p) => p.id === "hybrid-eval")!;
  assert.equal(mixedFull.provider, "Codex + Ollama Cloud");
  assert.equal(mixedFull.recommended, true);
  assert.equal(mixedFull.features.reflection.model, "gpt-6.1-terra");
  assert.equal(mixedFull.features.coaching.model, "gpt-6.1-terra");
  assert.equal(mixedFull.features.auditor.model, "openai-compat/ollama-cloud/inkling-2-small");
  assert.equal(mixedFull.features.reference.model, "openai-compat/ollama-cloud/gemma4:31b");
  assert.equal(mixedFull.features.evaluation.model, "openai-compat/ollama-cloud/inkling-2-small");
  assert.equal(mixedFull.features.planning.model, "openai-compat/ollama-cloud/glm-5.3-flash");

  const fallbackCatalog = [
    { model: "claude-acp/opus", name: "Opus", efforts: ["low", "medium"] },
    { model: "claude-acp/sonnet", name: "Sonnet", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/beam", name: "Beam", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/gemma4:31b", name: "Gemma 4", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/glm-5.3-flash", name: "GLM 5.3", efforts: ["low"] },
  ];
  const fallbackProfiles = availableTeamProfiles(fallbackCatalog);
  const hybridFallback = fallbackProfiles.find((p) => p.id === "hybrid-eval")!;
  const ollamaFallback = fallbackProfiles.find((p) => p.id === "ollama-eval")!;
  assert.equal(hybridFallback.provider, "Claude + Ollama Cloud");
  assert.equal(hybridFallback.recommended, true);
  assert.equal(hybridFallback.features.reflection.model, "claude-acp/sonnet");
  assert.equal(hybridFallback.features.coaching.model, "claude-acp/sonnet");
  assert.equal(hybridFallback.features.auditor.model, "openai-compat/ollama-cloud/glm-5.3-flash");
  assert.equal(hybridFallback.features.reference.model, "openai-compat/ollama-cloud/gemma4:31b");
  assert.equal(hybridFallback.features.evaluation.model, "openai-compat/ollama-cloud/gemma4:31b");
  assert.equal(hybridFallback.features.planning.model, "openai-compat/ollama-cloud/glm-5.3-flash");
  assert.equal(ollamaFallback.features.reflection.model, "openai-compat/ollama-cloud/glm-5.3-flash");
  assert.equal(ollamaFallback.features.auditor.model, "openai-compat/ollama-cloud/glm-5.3-flash");
  assert.equal(ollamaFallback.features.reference.model, "openai-compat/ollama-cloud/gemma4:31b");
  assert.equal(ollamaFallback.features.evaluation.model, "openai-compat/ollama-cloud/gemma4:31b");

  type EvalRuns = Parameters<typeof aggregateEvalModelHints>[0];
  type EvalDetail = ReturnType<Parameters<typeof aggregateEvalModelHints>[1]>;
  const baseModelSummary = {
    modelSpec: "ollama/gemma4:31b",
    resolvedModel: "openai-compat/ollama-cloud/gemma4:31b",
    effort: "low",
    totalCases: 12,
    coachOkCount: 12,
    warmTotal: 0,
    warmOk: 0,
    coldTotal: 0,
    coldOk: 0,
    auditPass1Count: 0,
    auditPass1Rate: null,
    avgDeterministicScore: null,
    avgJudgeScore: null,
    judgeScoredCount: 0,
    medianDurationMs: 2600,
    p95DurationMs: 5700,
    totalObservedTokens: 10000,
    tokensPerApproved: null,
    timeouts: 0,
    provider5xx: 0,
    justifiedReadyCount: 0,
    prematureReadyCount: 0,
    learnerExitCount: 0,
    deliveryErrorCount: 0,
    deliveredTurns: 0,
    attemptedTurns: 0,
  };
  const runs = [
    {
      id: "ref-run",
      label: "ref-run",
      mode: "reference-help",
      harness: "classic",
      auditor: "off",
      suite: "reference-help-all",
      reviewMode: "n/a",
      judgeSpec: "none",
      createdAt: null,
      mtimeMs: 3000,
      hasTracesDb: true,
      totalItems: 36,
      models: ["ollama/gemma4:31b"],
      modelCount: 1,
    },
    {
      id: "debrief-run",
      label: "debrief-run",
      mode: "debrief",
      harness: "classic",
      auditor: "off",
      suite: "debrief-all",
      reviewMode: "n/a",
      judgeSpec: "none",
      createdAt: null,
      mtimeMs: 4000,
      hasTracesDb: true,
      totalItems: 12,
      models: ["ollama/glm-5.3-flash"],
      modelCount: 1,
    },
    {
      id: "rating-run",
      label: "rating-run",
      mode: "rating",
      harness: "classic",
      auditor: "off",
      suite: "rating-all",
      reviewMode: "n/a",
      judgeSpec: "none",
      createdAt: null,
      mtimeMs: 5000,
      hasTracesDb: true,
      totalItems: 14,
      models: ["ollama/glm-5.3-flash"],
      modelCount: 1,
    },
  ] as unknown as EvalRuns;
  const details: Record<string, EvalDetail> = {
    "ref-run": {
      modelSummaries: [{ ...baseModelSummary, totalCases: 36, coachOkCount: 36, medianDurationMs: 2600 }],
    } as unknown as EvalDetail,
    "debrief-run": {
      modelSummaries: [
        {
          ...baseModelSummary,
          modelSpec: "ollama/glm-5.3-flash",
          resolvedModel: "openai-compat/ollama-cloud/glm-5.3-flash",
          totalCases: 12,
          coachOkCount: 12,
          medianDurationMs: 8200,
        },
      ],
    } as unknown as EvalDetail,
    "rating-run": {
      modelSummaries: [
        {
          ...baseModelSummary,
          modelSpec: "ollama/glm-5.3-flash",
          resolvedModel: "openai-compat/ollama-cloud/glm-5.3-flash",
          totalCases: 14,
          coachOkCount: 14,
          medianDurationMs: 1400,
        },
      ],
    } as unknown as EvalDetail,
  };
  const hints = aggregateEvalModelHints(runs, (id) => details[id]!);
  assert.equal(hints["openai-compat/ollama-cloud/gemma4:31b"]?.referenceSummaryText, "Ref 100% (36/36) · 2.6s p50");
  assert.equal(hints["openai-compat/ollama-cloud/gemma4:31b"]?.referencePassRate, 100);
  assert.equal(hints["openai-compat/ollama-cloud/gemma4:31b"]?.referenceP50Ms, 2600);
  assert.equal(
    hints["openai-compat/ollama-cloud/glm-5.3-flash"]?.evaluationSummaryText,
    "Debrief 100% (12/12) · 8.2s p50 | Rating 100% (14/14) · 1.4s p50",
  );
  assert.equal(hints["openai-compat/ollama-cloud/glm-5.3-flash"]?.debriefPassRate, 100);
  assert.equal(hints["openai-compat/ollama-cloud/glm-5.3-flash"]?.debriefP50Ms, 8200);
  assert.equal(hints["openai-compat/ollama-cloud/glm-5.3-flash"]?.ratingPassRate, 100);
  assert.equal(hints["openai-compat/ollama-cloud/glm-5.3-flash"]?.ratingP50Ms, 1400);
});

test("Best Balance Default and single-provider shortlist profiles exclude heavy Ollama flagships", () => {
  const excludedHeavyModels = new Set([
    "openai-compat/ollama-cloud/mistral-large-4",
    "openai-compat/ollama-cloud/kimi-k3.1-pro",
    "openai-compat/ollama-cloud/ergo",
    "openai-compat/ollama-cloud/glm-5.4",
    "openai-compat/ollama-cloud/muse-spark-open",
    "openai-compat/ollama-cloud/deepseek-v4-pro:0813",
    "openai-compat/ollama-cloud/minimax-m3.1-flash",
    "openai-compat/ollama-cloud/mimo-v2.6-flash",
  ]);
  const allFourProvidersCatalog = [
    { model: "agy-acp/gemini-4-hydrogen", name: "Antigravity · Gemini 4 Hydrogen", efforts: ["low", "medium"] },
    { model: "agy-acp/gemini-4-neon", name: "Antigravity · Gemini 4 Neon", efforts: ["low", "medium"] },
    { model: "gpt-6.1-terra", name: "GPT-6.1 Terra", efforts: ["low", "medium"] },
    { model: "claude-acp/sonnet", name: "Claude · Sonnet 5.5", efforts: ["low", "medium"] },
    { model: "openai-compat/ollama-cloud/inkling-2-small", name: "Ollama Cloud · inkling-2-small", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/gpt-oss:120b", name: "Ollama Cloud · gpt-oss:120b", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/glm-5.3-flash", name: "Ollama Cloud · glm-5.3-flash", efforts: ["low"] },
    { model: "openai-compat/ollama-cloud/gemma4:31b", name: "Ollama Cloud · gemma4:31b", efforts: ["low"] },
    ...[...excludedHeavyModels].map((model) => ({ model, name: model, efforts: ["low"] })),
  ];

  const profiles = availableTeamProfiles(allFourProvidersCatalog);
  assert.deepEqual(
    profiles.map((p) => p.id),
    ["hybrid-eval", "openai-low", "claude-low", "gemini-low", "ollama-eval"],
  );
  const bestBalance = profiles[0]!;
  assert.equal(bestBalance.label, "Best Balance (Default)");
  assert.equal(bestBalance.provider, "Antigravity + Ollama Cloud");
  assert.equal(bestBalance.recommended, true);
  assert.deepEqual(bestBalance.features, {
    reflection: { model: "agy-acp/gemini-4-hydrogen", effort: "low" },
    coaching: { model: "agy-acp/gemini-4-hydrogen", effort: "low" },
    auditor: { model: "openai-compat/ollama-cloud/inkling-2-small", effort: "low" },
    evaluation: { model: "openai-compat/ollama-cloud/inkling-2-small", effort: "low" },
    reference: { model: "openai-compat/ollama-cloud/gpt-oss:120b", effort: "low" },
    planning: { model: "openai-compat/ollama-cloud/glm-5.3-flash", effort: "low" },
  });

  for (const profile of profiles) {
    assert.equal(
      profile.id === "hybrid-eval",
      Boolean(profile.recommended),
      `Expected only hybrid-eval to be marked recommended (${profile.id})`,
    );
    for (const choice of Object.values(profile.features)) {
      assert.equal(
        excludedHeavyModels.has(choice.model),
        false,
        `Profile ${profile.id} must not select excluded model ${choice.model}`,
      );
    }
  }

  // Codex + Claude without Antigravity or Ollama emits Codex + Claude Best Balance.
  const codexClaude = recommendedDefaultProfile([
    { model: "gpt-6.1-terra", name: "Terra", efforts: ["low"] },
    { model: "claude-acp/sonnet", name: "Sonnet", efforts: ["low"] },
    { model: "claude-acp/haiku", name: "Haiku", efforts: ["low"] },
  ])!;
  assert.equal(codexClaude.id, "hybrid-eval");
  assert.equal(codexClaude.provider, "Codex + Claude");
  assert.equal(codexClaude.features.reflection.model, "gpt-6.1-terra");
  assert.equal(codexClaude.features.reference.model, "claude-acp/haiku");

  // Single-provider recommendation precedence & empty catalog fallback.
  assert.equal(
    recommendedDefaultProfile([
      { model: "agy-acp/gemini-4-hydrogen", name: "Hydrogen", efforts: ["low"] },
    ])?.id,
    "gemini-low",
  );
  assert.equal(
    recommendedDefaultProfile([
      { model: "claude-acp/sonnet", name: "Sonnet", efforts: ["low"] },
    ])?.id,
    "claude-low",
  );
  assert.equal(
    recommendedDefaultProfile([
      { model: "openai-compat/ollama-cloud/glm-5.3-flash", name: "GLM 5.3", efforts: ["low"] },
      { model: "openai-compat/ollama-cloud/gpt-oss:120b", name: "OSS 120B", efforts: ["low"] },
    ])?.id,
    "ollama-eval",
  );

  const derived = recommendedDefaultSettings(allFourProvidersCatalog, "gpt-6.2-sol");
  assert.equal(derived.preset, "custom");
  assert.deepEqual(derived.features, bestBalance.features);
  assert.deepEqual(
    recommendedDefaultSettings([], "gpt-6.2-sol"),
    lowSettings("gpt-6.2-sol"),
  );
});

test("expectationForModel, summarizeFeatureSetExpectation, and summarizeProviderExpectation classify quality and speed cleanly", () => {
  const hydroHint: EvalModelHint = {
    model: "agy-acp/gemini-4-hydrogen",
    warmOk: 10,
    warmTotal: 10,
    approvalRate: 100,
    judgeScore: 4.5,
    medianDurationMs: 16_500,
    tokensPerApproved: 95_000,
    auditPass1Rate: 92,
    sourceRunLabel: "open",
    summaryText: "Warm 100% (10/10) · 16.5s p50 · 95K tok/ok",
    auditorSummaryText: "Recall 100% · FPR 0% · 5.1s p50 · 23K tok/chk",
    auditorRecall: 100,
    auditorFpr: 0,
    auditorP50Ms: 5_100,
    referenceSummaryText: "Ref 100% (36/36) · 4.2s p50",
    referencePassRate: 100,
    referenceP50Ms: 4_200,
    debriefPassRate: 100,
    debriefP50Ms: 9_000,
    ratingPassRate: 100,
    ratingP50Ms: 3_300,
  };
  const inklingHint: EvalModelHint = {
    model: "ollama/inkling-2-small",
    warmOk: 5,
    warmTotal: 6,
    approvalRate: 83,
    medianDurationMs: 67_600,
    tokensPerApproved: 530_000,
    auditPass1Rate: 100,
    sourceRunLabel: "open",
    summaryText: "Warm 83% (5/6) · 67.6s p50",
    auditorSummaryText: "Recall 100% · FPR 0% · 2.5s p50 · 28K tok/chk",
    auditorRecall: 100,
    auditorFpr: 0,
    auditorP50Ms: 2_500,
    debriefPassRate: 100,
    debriefP50Ms: 6_600,
    ratingPassRate: 100,
    ratingP50Ms: 1_700,
  };
  const ossHint: EvalModelHint = {
    model: "ollama/gpt-oss:120b",
    warmOk: 8,
    warmTotal: 10,
    approvalRate: 80,
    medianDurationMs: 10_800,
    tokensPerApproved: 194_000,
    auditPass1Rate: 87.5,
    sourceRunLabel: "open",
    summaryText: "Warm 80% (8/10) · 10.8s p50",
    referencePassRate: 100,
    referenceP50Ms: 900,
  };
  const flashHint: EvalModelHint = {
    model: "ollama/glm-5.3-flash",
    warmOk: 9,
    warmTotal: 10,
    approvalRate: 90,
    medianDurationMs: 22_200,
    tokensPerApproved: 182_000,
    auditPass1Rate: 100,
    sourceRunLabel: "open",
    summaryText: "Warm 90% (9/10) · 22.2s p50",
    ratingPassRate: 100,
    ratingP50Ms: 1_300,
  };
  const brokenHint: EvalModelHint = {
    model: "ollama/broken",
    warmOk: 0,
    warmTotal: 10,
    approvalRate: 0,
    medianDurationMs: 0,
    tokensPerApproved: null,
    auditPass1Rate: null,
    sourceRunLabel: "open",
    summaryText: "Warm 0% (0/10)",
  };

  // Per-role model expectations
  const reflExp = expectationForModel(hydroHint, "reflection")!;
  assert.equal(reflExp.qualityLabel, "High");
  assert.equal(reflExp.speedLabel, "Fast");
  assert.equal(reflExp.compactText, "High quality (4.5/5 · 100%) · Fast (~16.5s)");

  const audExp = expectationForModel(inklingHint, "auditor")!;
  assert.equal(audExp.qualityLabel, "High");
  assert.equal(audExp.speedLabel, "Fast");
  assert.equal(audExp.compactText, "High quality (100% recall · 0% FPR) · Fast (~2.5s)");

  const refExp = expectationForModel(ossHint, "reference")!;
  assert.equal(refExp.qualityLabel, "High");
  assert.equal(refExp.speedLabel, "Fast");
  assert.equal(refExp.compactText, "High quality (100%) · Fast (~0.9s)");

  const evalExp = expectationForModel(inklingHint, "evaluation")!;
  assert.equal(evalExp.qualityLabel, "High");
  assert.equal(evalExp.speedLabel, "Fast");
  assert.equal(evalExp.compactText, "High quality (100%) · Fast (~4.2s)");

  const planExp = expectationForModel(flashHint, "planning")!;
  assert.equal(planExp.qualityLabel, "High");
  assert.equal(planExp.speedLabel, "Fast");
  assert.equal(planExp.compactText, "High quality (100%) · Fast (~1.3s)");

  // Failed 0/10 model with 0ms duration never gets a "Fast" speed tier.
  const brokenExp = expectationForModel(brokenHint, "reflection")!;
  assert.equal(brokenExp.qualityLabel, "Low");
  assert.equal(brokenExp.speedLabel, undefined);
  assert.equal(brokenExp.compactText, "Low quality (0%)");

  assert.equal(expectationForModel(undefined, "reflection"), undefined);

  const hintsMap: Record<string, EvalModelHint> = {
    "agy-acp/gemini-4-hydrogen": hydroHint,
    "openai-compat/ollama-cloud/inkling-2-small": inklingHint,
    "openai-compat/ollama-cloud/gpt-oss:120b": ossHint,
    "openai-compat/ollama-cloud/glm-5.3-flash": flashHint,
  };
  const teamExp = summarizeFeatureSetExpectation(
    {
      reference: { model: "openai-compat/ollama-cloud/gpt-oss:120b" },
      reflection: { model: "agy-acp/gemini-4-hydrogen" },
      auditor: { model: "openai-compat/ollama-cloud/inkling-2-small" },
      evaluation: { model: "openai-compat/ollama-cloud/inkling-2-small" },
      coaching: { model: "agy-acp/gemini-4-hydrogen" },
      planning: { model: "openai-compat/ollama-cloud/glm-5.3-flash" },
    },
    hintsMap,
  )!;
  assert.equal(teamExp.qualityLabel, "High");
  assert.equal(teamExp.speedLabel, "Fast");
  assert.equal(teamExp.benchmarkedRoles, 6);
  assert.equal(teamExp.timingSummary, "~16.5s coach · ~0.9s ref · ~2.5s audit");

  const agyProv = summarizeProviderExpectation("agy-acp", "Antigravity", hintsMap)!;
  assert.equal(agyProv.qualityLabel, "High");
  assert.equal(agyProv.timingSummary, "~16.5s coach · ~4.2s ref · ~5.1s audit");

  const ollamaProv = summarizeProviderExpectation("openai-compat", "Ollama Cloud", hintsMap)!;
  assert.equal(ollamaProv.qualityLabel, "High");

  assert.equal(summarizeProviderExpectation("openai-compat", "OpenRouter", hintsMap), undefined);
  assert.equal(summarizeProviderExpectation("agy-acp", "Antigravity", {}), undefined);
});
