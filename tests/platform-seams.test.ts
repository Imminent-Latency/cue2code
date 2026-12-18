import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { GET as getCppLsp, POST as postCppLsp } from "../app/api/cpp/lsp/route";
import { GET as getJavaLsp, POST as postJavaLsp } from "../app/api/java/lsp/route";
import { GET as getRustLsp, POST as postRustLsp } from "../app/api/rust/lsp/route";
import { GET as getRustRun, POST as postRustRun } from "../app/api/rust/run/route";
import { POST as postAocRun } from "../app/api/aoc/run/route";
import { POST as postAoc } from "../app/api/aoc/route";
import { GET as getProfiles, POST as postProfiles } from "../app/api/profiles/route";
import { GET as getData, POST as postData } from "../app/api/data/route";
import { GET as getSettings, POST as postSettings } from "../app/api/agent/settings/route";
import { GET as getProviders, POST as postProviders } from "../app/api/agent/providers/route";
import { httpError, localRequest } from "../lib/http";
import {
  assertCapability,
  getCapabilities,
  getLlmPriority,
  hasCapability,
  withLlmPriority,
  withPlatformContext,
  type LlmRequestContext,
  type PlatformContext,
} from "../lib/platform";
import {
  readAgentSettings,
} from "../lib/agent-settings-store";
import { lowSettings, type AgentSettings } from "../lib/agent-settings";
import { readOpenAiCompatProviders } from "../lib/openai-compat-store";
import { OpenAiCompatRuntime } from "../lib/openai-compat-runtime";
import { AgentRuntime } from "../lib/agent-runtime";
import { AttemptStore } from "../lib/store";
import { demoProblem } from "../lib/demo";
import {
  cancelAndWait,
  isRunAborted,
  registerActiveRun,
} from "../lib/agent-abort";
import {
  drainPendingRatingJobs,
  kickoffBackgroundRatingDrain,
} from "../lib/rating-worker";
import {
  scheduleBackgroundDebrief,
  shouldWarmupDebrief,
} from "../lib/reflection-service";
import { scheduleBackgroundSolvingCheck } from "../lib/harnesses/solving-chunks/runner";
import { reviewQuestions } from "../lib/question-review-runner";
import { reviewTopics } from "../lib/question-review";
import type { Attempt } from "../lib/types";

function hostedDisabledContext(
  extra?: Partial<PlatformContext>,
): PlatformContext {
  return {
    requestAuthorized: () => {},
    capabilities: {
      localLsp: false,
      localRunners: false,
      localCliAgents: false,
      localProfiles: false,
      localSnapshots: false,
      aocWorkspaces: false,
      backgroundWarmups: false,
      questionReviewConcurrency: 1,
    },
    ...extra,
  };
}

function makeAttemptFixture(): Attempt {
  return {
    id: "99999999-1111-4111-8111-111111111111",
    language: "java",
    problem: demoProblem,
    budgetMs: 1200_000,
    createdAt: 1000,
    deadline: 1201_000,
    phase: "review",
    initialSource: "class Solution {}",
    source: "class Solution {}",
    version: 1,
    lastSeq: 1,
    pauses: [],
    exposure: "new",
    events: [{ seq: 1, at: 1050, type: "edit", edits: [], origin: "user" } as never],
    checkpoints: [],
    jobs: [],
    evaluations: [
      {
        createdAt: 2000,
        verdict: "ok",
        strengths: [],
        gaps: [],
      } as never,
    ],
    annotations: [],
    sealed: true,
    reflection: {
      messages: [
        {
          id: "m-1",
          role: "assistant",
          text: "Walk me through your approach",
          at: 2100,
          status: "ready",
          checks: {
            approach: { status: "explained" },
            complexity: { status: "explained" },
          },
        } as never,
      ],
    } as never,
  };
}

test("capabilities default to local mode and return HTTP 501 across disabled routes and CLI agents", async () => {
  const defaults = getCapabilities();
  assert.equal(defaults.localLsp, true);
  assert.equal(defaults.localRunners, true);
  assert.equal(defaults.localCliAgents, true);
  assert.equal(defaults.localProfiles, true);
  assert.equal(defaults.localSnapshots, true);
  assert.equal(defaults.aocWorkspaces, true);
  assert.equal(defaults.backgroundWarmups, true);
  assert.equal(defaults.questionReviewConcurrency, 3);

  await withPlatformContext(hostedDisabledContext(), async () => {
    assert.equal(hasCapability("localLsp"), false);
    assert.throws(() => assertCapability("localLsp"), { status: 501 });

    const req = (url: string, body?: unknown) =>
      new Request(url, {
        method: body === undefined ? "GET" : "POST",
        headers: {
          host: "hosted.example.com",
          ...(body !== undefined ? { "content-type": "application/json" } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });

    assert.equal((await getCppLsp(req("https://hosted.example.com/api/cpp/lsp"))).status, 501);
    assert.equal((await postCppLsp(req("https://hosted.example.com/api/cpp/lsp", { method: "ping" }))).status, 501);
    assert.equal((await getJavaLsp(req("https://hosted.example.com/api/java/lsp"))).status, 501);
    assert.equal((await postJavaLsp(req("https://hosted.example.com/api/java/lsp", { method: "prepare" }))).status, 501);
    assert.equal((await getRustLsp(req("https://hosted.example.com/api/rust/lsp"))).status, 501);
    assert.equal((await postRustLsp(req("https://hosted.example.com/api/rust/lsp", { method: "prepare" }))).status, 501);
    assert.equal((await getRustRun(req("https://hosted.example.com/api/rust/run"))).status, 501);
    assert.equal((await postRustRun(req("https://hosted.example.com/api/rust/run", { code: "fn main(){}" }))).status, 501);
    assert.equal((await postAocRun(req("https://hosted.example.com/api/aoc/run", { action: "toolchain" }))).status, 501);
    assert.equal(
      (
        await postAocRun(
          req("https://hosted.example.com/api/aoc/run", {
            action: "run-terminal",
            language: "java",
            day: 1,
            part: 1,
            runId: "r-hosted",
          }),
        )
      ).status,
      501,
    );
    assert.equal(
      (
        await postAoc(
          req("https://hosted.example.com/api/aoc", {
            action: "fs-write",
            language: "java",
            path: "src/Main.java",
            content: "x",
            day: 1,
          }),
        )
      ).status,
      200,
    );
    assert.equal((await getProfiles(req("https://hosted.example.com/api/profiles"))).status, 501);
    assert.equal(
      (await postProfiles(req("https://hosted.example.com/api/profiles", { action: "create", name: "Work" }))).status,
      501,
    );
    assert.equal((await getData(req("https://hosted.example.com/api/data"))).status, 501);
    assert.equal(
      (await postData(req("https://hosted.example.com/api/data", { action: "upload", archive: {} }))).status,
      501,
    );

    const runtime = new AgentRuntime();
    await assert.rejects(() => runtime.connect(), { status: 501 });
    await assert.rejects(() => runtime.login(), { status: 501 });
    const status = await runtime.status({ includeOpenAiCompat: false });
    assert.deepEqual(status.providers, []);
    const models = await runtime.models({ includeOpenAiCompat: false });
    assert.deepEqual(models, []);
  });
});

test("requestAuthorized supports async auth decisions and overrides loopback host checks", async () => {
  await withPlatformContext(
    {
      requestAuthorized: async (req) => {
        await new Promise((r) => setTimeout(r, 5));
        if (req.headers.get("authorization") !== "Bearer valid-session") {
          throw httpError("Unauthorized", 401);
        }
      },
    },
    async () => {
      await localRequest(
        new Request("https://cloud.example.com/api/state", {
          headers: {
            host: "cloud.example.com",
            authorization: "Bearer valid-session",
          },
        }),
      );

      await assert.rejects(
        () =>
          Promise.resolve(
            localRequest(
              new Request("https://cloud.example.com/api/state", {
                headers: { host: "cloud.example.com" },
              }),
            ),
          ),
        { status: 401 },
      );
    },
  );
});

test("PlatformContext overrides settings and OpenAI-compatible provider stores", async () => {
  let activeSettings: AgentSettings = {
    ...lowSettings("openai-compat/custom-gw/model-a"),
    preset: "custom",
  };
  let providers = [
    {
      id: "custom-gw",
      name: "Gateway",
      baseUrl: "http://127.0.0.1:9/v1",
      enabled: true,
      builtIn: false,
      apiKeyRequired: false,
      supportsOllamaTagsFallback: false,
      requiresExtension: false,
      resolvedApiKey: "test-key",
      apiKeySource: "saved" as const,
      defaultHeaders: {},
      models: ["model-a"],
      structuredOutputs: "auto" as const,
    },
  ];

  await withPlatformContext(
    hostedDisabledContext({
      readAgentSettings: () => activeSettings,
      saveAgentSettings: async (next) => {
        activeSettings = next;
        return activeSettings;
      },
      readOpenAiCompatProviders: () => providers,
      upsertOpenAiCompatProvider: async (raw) => {
        const input = raw as { id: string; name: string; baseUrl: string; enabled: boolean; models?: string[] };
        const entry = {
          ...providers[0]!,
          id: input.id,
          name: input.name,
          baseUrl: input.baseUrl,
          enabled: input.enabled,
          models: input.models ?? ["model-a"],
        };
        providers = [...providers.filter((p) => p.id !== entry.id), entry];
        return entry;
      },
      deleteOpenAiCompatProvider: async (id) => {
        const before = providers.length;
        providers = providers.filter((p) => p.id !== id);
        return providers.length < before;
      },
    }),
    async () => {
      assert.equal(readAgentSettings().features.reflection.model, "openai-compat/custom-gw/model-a");
      assert.equal(readOpenAiCompatProviders().length, 1);

      const getSetRes = await getSettings(
        new Request("https://cloud.example.com/api/agent/settings", {
          headers: { host: "cloud.example.com" },
        }),
      );
      assert.equal(getSetRes.status, 200);
      const settingsPayload = await getSetRes.json();
      assert.equal(settingsPayload.settings.features.reflection.model, "openai-compat/custom-gw/model-a");

      const updatedSettings = {
        ...activeSettings,
        defaultLanguage: "python" as const,
      };
      const postSetRes = await postSettings(
        new Request("https://cloud.example.com/api/agent/settings", {
          method: "POST",
          headers: {
            host: "cloud.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify(updatedSettings),
        }),
      );
      assert.equal(postSetRes.status, 200);
      assert.equal(readAgentSettings().defaultLanguage, "python");

      const getProvRes = await getProviders(
        new Request("https://cloud.example.com/api/agent/providers", {
          headers: { host: "cloud.example.com" },
        }),
      );
      assert.equal(getProvRes.status, 200);
      assert.equal((await getProvRes.json()).providers[0].id, "custom-gw");

      const saveProvRes = await postProviders(
        new Request("https://cloud.example.com/api/agent/providers", {
          method: "POST",
          headers: {
            host: "cloud.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            action: "save",
            provider: {
              id: "second-gw",
              name: "Second",
              baseUrl: "http://127.0.0.1:10/v1",
              enabled: true,
              models: ["model-b"],
            },
          }),
        }),
      );
      assert.equal(saveProvRes.status, 200);
      assert.equal(providers.some((p) => p.id === "second-gw"), true);

      const delProvRes = await postProviders(
        new Request("https://cloud.example.com/api/agent/providers", {
          method: "POST",
          headers: {
            host: "cloud.example.com",
            "content-type": "application/json",
          },
          body: JSON.stringify({ action: "delete", id: "second-gw" }),
        }),
      );
      assert.equal(delProvRes.status, 200);
      assert.equal(providers.some((p) => p.id === "second-gw"), false);
    },
  );
});

test("questionReviewConcurrency caps parallel answer batches", async () => {
  const attempt = makeAttemptFixture();
  const makeQuestions = () =>
    Array.from({ length: 9 }, (_, i) => ({
      id: `q-${i + 1}`,
      topic: reviewTopics[i % reviewTopics.length],
      kind: "technical" as const,
      question: `Question ${i + 1}?`,
      purpose: "Check reasoning.",
      priority: "medium" as const,
      anchors: { sequences: [1], learner: [], assistanceIds: [], sourceUrls: [] },
    }));

  const runWithConcurrency = async (concurrency: number) => {
    let activeAnalysis = 0;
    let maxConcurrent = 0;
    const questions = makeQuestions();

    await withPlatformContext(
      { capabilities: { questionReviewConcurrency: concurrency } },
      () =>
        reviewQuestions(attempt, async (stage, _policy, input: any) => {
          if (stage === "question-generation") {
            return {
              value: {
                questions,
                refreshIds: [],
                coverage: reviewTopics.map((topic, idx) => ({
                  topic,
                  questionIds: idx === 0 ? questions.map((q) => q.id) : [],
                  rationale: "Covered.",
                })),
              },
              model: "m",
              effort: "low",
            };
          }
          if (stage === "question-analysis") {
            activeAnalysis++;
            maxConcurrent = Math.max(maxConcurrent, activeAnalysis);
            await new Promise((r) => setTimeout(r, 20));
            activeAnalysis--;
            const ids: string[] = input.questions.map((q: { id: string }) => q.id);
            return {
              value: {
                answers: ids.map((id) => ({
                  questionId: id,
                  classification: "observed",
                  answer: "Answer backed by seq 1.",
                  justification: "Seq 1 edit happened.",
                  supporting: { sequences: [1], learner: [], assistanceIds: [], sourceUrls: [] },
                  conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
                  alternatives: [],
                  uncertainty: null,
                })),
              },
              model: "m",
              effort: "low",
            };
          }
          return {
            value: {
              refreshIds: [],
              verdicts: questions.map((q) => ({
                questionId: q.id,
                classification: "observed",
                answer: "Answer backed by seq 1.",
                justification: "Seq 1 edit happened.",
                supporting: { sequences: [1], learner: [], assistanceIds: [], sourceUrls: [] },
                conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
                alternatives: [],
                uncertainty: null,
                decision: "accept",
                missingEvidence: "none",
                coachingRole: "background",
                disposition: "resolved-internally",
              })),
              coverage: reviewTopics.map((topic, idx) => ({
                topic,
                questionIds: idx === 0 ? questions.map((q) => q.id) : [],
                rationale: "Covered.",
              })),
              missingQuestions: [],
              coverageComplete: true,
              limitations: [],
            },
            model: "m",
            effort: "low",
          };
        }),
    );
    return maxConcurrent;
  };

  assert.equal(await runWithConcurrency(1), 1);
  assert.equal(await runWithConcurrency(3), 3);
});

test("backgroundWarmups=false suppresses warmups; JobDispatcher and RunCoordinator route background work and aborts", async () => {
  const attempt = makeAttemptFixture();
  const db = await AttemptStore.open(":memory:");
  try {
    await withPlatformContext(hostedDisabledContext(), async () => {
      assert.equal(shouldWarmupDebrief(attempt), false);
      let debriefRan = false;
      scheduleBackgroundDebrief(db, attempt.id, async () => {
        debriefRan = true;
        return attempt.evaluations[0]!;
      });
      scheduleBackgroundSolvingCheck(db, attempt.id);
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(debriefRan, false);
    });

    const dispatched: Array<{ kind: string; payload: Record<string, unknown> }> = [];
    const lockedKeys: string[] = [];
    const abortedKeys = new Set<string>();
    const abortControllers = new Map<string, AbortController>();

    await withPlatformContext(
      {
        capabilities: { backgroundWarmups: true },
        jobDispatcher: {
          async dispatch(kind, payload) {
            dispatched.push({ kind, payload });
            return { dispatched: true };
          },
        },
        runCoordinator: {
          async acquireLock(key) {
            if (lockedKeys.includes(key)) return null;
            lockedKeys.push(key);
            return {
              release: async () => {
                const idx = lockedKeys.indexOf(key);
                if (idx >= 0) lockedKeys.splice(idx, 1);
              },
            };
          },
          registerAbort(key) {
            const ac = new AbortController();
            abortControllers.set(key, ac);
            return {
              signal: ac.signal,
              release: async () => {
                abortControllers.delete(key);
              },
            };
          },
          async requestAbort(key) {
            abortedKeys.add(key);
            abortControllers.get(key)?.abort();
            return true;
          },
          async isAbortRequested(key) {
            return abortedKeys.has(key);
          },
        },
      },
      async () => {
        kickoffBackgroundRatingDrain(db);
        scheduleBackgroundDebrief(db, attempt.id, async () => attempt.evaluations[0]!);
        scheduleBackgroundSolvingCheck(db, attempt.id);
        await new Promise((r) => setTimeout(r, 10));
        assert.deepEqual(
          dispatched.map((d) => d.kind),
          ["rating-drain", "debrief-warmup", "solving-chunk"],
        );

        let sawBackgroundPriority = false;
        const drainRes = await drainPendingRatingJobs(db, {
          gradeFn: async () => {
            sawBackgroundPriority = getLlmPriority() === "background";
            throw new Error("unused");
          },
        });
        assert.deepEqual(drainRes, { completedJobIds: [], failedJobIds: [] });
        assert.equal(lockedKeys.length, 0);

        const active = registerActiveRun("agent:coord-test");
        assert.equal(active.controller.signal.aborted, false);
        assert.equal(await isRunAborted("agent:coord-test"), false);
        await cancelAndWait("agent:coord-test", 200);
        assert.equal(active.controller.signal.aborted, true);
        assert.equal(await isRunAborted("agent:coord-test"), true);
        active.release();
        assert.equal(sawBackgroundPriority, false);
      },
    );
  } finally {
    await db.close();
  }
});

test("LlmGatewayHooks enforces concurrency slots, release on error, priority tagging, token metering, and 429 live failover", async () => {
  let serverACalls = 0;
  let serverBCalls = 0;

  const startMockServer = (
    handler: (
      body: any,
      res: http.ServerResponse,
    ) => Promise<void> | void,
  ) =>
    new Promise<{ server: http.Server; baseUrl: string }>((resolve) => {
      const server = http.createServer((req, res) => {
        const chunks: Buffer[] = [];
        req.on("data", (c) => chunks.push(c));
        req.on("end", async () => {
          const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          await handler(parsed, res);
        });
      });
      server.listen(0, "127.0.0.1", () => {
        const addr = server.address() as { port: number };
        resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}/v1` });
      });
    });

  const sA = await startMockServer(async (body, res) => {
    serverACalls++;
    if (String(body.model).includes("trigger-429")) {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "rate limited" } }));
      return;
    }
    if (String(body.model).includes("trigger-500")) {
      res.writeHead(500, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { message: "boom" } }));
      return;
    }
    await new Promise((r) => setTimeout(r, 35));
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ answer: "from-A" }) } }],
        usage: { prompt_tokens: 12, completion_tokens: 8 },
      }),
    );
  });

  const sB = await startMockServer((_body, res) => {
    serverBCalls++;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ answer: "from-B" }) } }],
        usage: { prompt_tokens: 30, completion_tokens: 15 },
      }),
    );
  });

  const providers = [
    {
      id: "gw-primary",
      name: "Primary Gateway",
      baseUrl: sA.baseUrl,
      enabled: true,
      builtIn: false,
      apiKeyRequired: false,
      supportsOllamaTagsFallback: false,
      requiresExtension: false,
      resolvedApiKey: "k-a",
      apiKeySource: "saved" as const,
      defaultHeaders: {},
      models: ["normal-model", "trigger-429", "trigger-500"],
      structuredOutputs: "auto" as const,
    },
    {
      id: "gw-backup",
      name: "Backup Gateway",
      baseUrl: sB.baseUrl,
      enabled: true,
      builtIn: false,
      apiKeyRequired: false,
      supportsOllamaTagsFallback: false,
      requiresExtension: false,
      resolvedApiKey: "k-b",
      apiKeySource: "saved" as const,
      defaultHeaders: {},
      models: ["backup-model"],
      structuredOutputs: "auto" as const,
    },
  ];

  let activeSlots = 0;
  let maxObservedSlots = 0;
  const recordedPriorities: string[] = [];
  const afterLogs: Array<{ modelId: string; inputTokens?: number; outputTokens?: number }> = [];

  class Semaphore {
    private queue: Array<() => void> = [];
    constructor(private readonly max: number) {}
    async acquire(): Promise<() => void> {
      while (activeSlots >= this.max) {
        await new Promise<void>((r) => this.queue.push(r));
      }
      activeSlots++;
      maxObservedSlots = Math.max(maxObservedSlots, activeSlots);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        activeSlots--;
        this.queue.shift()?.();
      };
    }
  }
  const sem = new Semaphore(3);

  const prevDirect = process.env.C2C_LOCAL_LLM_DIRECT;
  process.env.C2C_LOCAL_LLM_DIRECT = "1";
  try {
    await withPlatformContext(
      {
        readOpenAiCompatProviders: () => providers,
        llmGateway: {
          async beforeRequest(ctx: LlmRequestContext) {
            recordedPriorities.push(ctx.priority);
            const release = await sem.acquire();
            return { release };
          },
          async onUpstreamError(_ctx, err) {
            if (err.status === 429) {
              return {
                action: "retry",
                providerId: "gw-backup",
                rawModel: "backup-model",
              };
            }
          },
          afterResponse(ctx, usage) {
            afterLogs.push({
              modelId: ctx.modelId,
              inputTokens: usage.inputTokens,
              outputTokens: usage.outputTokens,
            });
          },
        },
      },
      async () => {
        const rt = new OpenAiCompatRuntime();
        const schema = {
          type: "object",
          properties: { answer: { type: "string" } },
          required: ["answer"],
          additionalProperties: false,
        };

        // 1. 4 concurrent calls with 3-slot semaphore -> maxObservedSlots === 3, and all slots released!
        await Promise.all(
          Array.from({ length: 4 }, (_, i) =>
            (i === 3 ? withLlmPriority("background", runOne) : runOne()),
          ),
        );
        async function runOne() {
          const s = await rt.openSession({
            modelId: "openai-compat/gw-primary/normal-model",
            effort: "low",
            baseInstructions: "Return json",
            outputSchema: schema,
            dynamicTools: [],
            handleTool: async () => ({ ok: false, data: {} }),
            role: "evaluator",
            kind: "model",
          });
          const r = await s.promptTurn("hi", { timeoutMs: 5000 });
          assert.equal(r.value.answer, "from-A");
        }
        assert.equal(maxObservedSlots, 3);
        assert.equal(activeSlots, 0);
        assert.equal(recordedPriorities.includes("background"), true);
        assert.equal(recordedPriorities.includes("interactive"), true);

        // 2. Slot is still released on upstream error.
        const errSession = await rt.openSession({
          modelId: "openai-compat/gw-primary/trigger-500",
          effort: "low",
          baseInstructions: "Return json",
          outputSchema: schema,
          dynamicTools: [],
          handleTool: async () => ({ ok: false, data: {} }),
        });
        await assert.rejects(() => errSession.promptTurn("fail", { timeoutMs: 5000 }));
        assert.equal(activeSlots, 0);

        // 3. Live 429 failover switches from Server A to Server B cleanly.
        const failoverSession = await rt.openSession({
          modelId: "openai-compat/gw-primary/trigger-429",
          effort: "low",
          baseInstructions: "Return json",
          outputSchema: schema,
          dynamicTools: [],
          handleTool: async () => ({ ok: false, data: {} }),
          role: "coach",
          kind: "model",
          attemptId: "att-1",
        });
        const failoverRes = await failoverSession.promptTurn("hello", { timeoutMs: 5000 });
        assert.equal(failoverRes.value.answer, "from-B");
        assert.equal(activeSlots, 0);
        assert.ok(serverACalls >= 5);
        assert.equal(serverBCalls, 1);
        assert.deepEqual(afterLogs.at(-1), {
          modelId: "openai-compat/gw-backup/backup-model",
          inputTokens: 30,
          outputTokens: 15,
        });
      },
    );
  } finally {
    if (prevDirect === undefined) delete process.env.C2C_LOCAL_LLM_DIRECT;
    else process.env.C2C_LOCAL_LLM_DIRECT = prevDirect;
    sA.server.close();
    sB.server.close();
  }
});

test("managed AI preferences hide configuration and accept only explicit preference changes", async () => {
  const policy = { mode: "managed" as const, label: "Included AI", available: true, allowManagedFallback: true };
  const config = hostedDisabledContext({ aiConfiguration: policy });
  const request = (body?: unknown) => new Request("http://localhost/api/agent/settings",
    body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {});
  let saved: unknown;
  await withPlatformContext({ ...config, saveAiPreferences: async value => { saved = value; } }, async () => {
    assert.deepEqual(await (await getSettings(request())).json(), { aiConfiguration: policy });
    assert.deepEqual(await (await getProviders(request())).json(), { providers: [] });
    assert.equal((await postSettings(request(lowSettings("example")))).status, 403);
    assert.equal((await postProviders(request({ action: "test", id: "example" }))).status, 403);
    const preference = { mode: "custom", allowManagedFallback: false };
    assert.equal((await postSettings(request({ action: "set-ai-preferences", ...preference }))).status, 200);
    assert.deepEqual(saved, preference);
  });
});

test("OpenAiCompatRuntime forwards rootAttemptId onto LlmRequestContext for revisit bundling", async () => {
  const recorded: Array<{ attemptId?: string; rootAttemptId?: string }> = [];
  const prevDirect = process.env.C2C_LOCAL_LLM_DIRECT;
  process.env.C2C_LOCAL_LLM_DIRECT = "1";
  const mockServer = http.createServer((_req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        choices: [{ message: { content: JSON.stringify({ ok: true }) } }],
      }),
    );
  });
  await new Promise<void>((resolve) => mockServer.listen(0, "127.0.0.1", resolve));
  const addr = mockServer.address();
  const baseUrl =
    addr && typeof addr === "object" ? `http://127.0.0.1:${addr.port}/v1` : "";
  try {
    await withPlatformContext(
      {
        readOpenAiCompatProviders: () => [
          {
            id: "gw-root",
            name: "Root Mock",
            baseUrl,
            enabled: true,
            builtIn: false,
            apiKeyRequired: false,
            supportsOllamaTagsFallback: false,
            requiresExtension: false,
            resolvedApiKey: "k-root",
            apiKeySource: "saved" as const,
            defaultHeaders: {},
            models: ["m1"],
            structuredOutputs: "auto" as const,
          },
        ],
        llmGateway: {
          async beforeRequest(ctx: LlmRequestContext) {
            recorded.push({
              attemptId: ctx.attemptId,
              rootAttemptId: ctx.rootAttemptId,
            });
            return {};
          },
        },
      },
      async () => {
        const { z } = await import("zod");
        const rt = new OpenAiCompatRuntime();
        const session = await rt.openSession({
          modelId: "openai-compat/gw-root/m1",
          effort: "low",
          baseInstructions: "Return json",
          outputSchema: z.object({ ok: z.boolean() }),
          dynamicTools: [],
          handleTool: async () => ({ ok: false, data: {} }),
          attemptId: "revisit-att-2",
          rootAttemptId: "root-att-1",
        });
        const res = await session.promptTurn("hi", { timeoutMs: 5000 });
        assert.equal(res.value.ok, true);
        assert.deepEqual(recorded, [
          { attemptId: "revisit-att-2", rootAttemptId: "root-att-1" },
        ]);
      },
    );
  } finally {
    if (prevDirect === undefined) delete process.env.C2C_LOCAL_LLM_DIRECT;
    else process.env.C2C_LOCAL_LLM_DIRECT = prevDirect;
    mockServer.close();
  }
});
