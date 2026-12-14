import assert from "node:assert/strict";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { z } from "zod";
import { AgentInterruptedError } from "../lib/agent-abort";
import { TraceStore } from "../lib/agent-traces";
import { AgentRuntime } from "../lib/agents";
import { lowSettings } from "../lib/agent-settings";
import {
  isHardQuotaError,
  OpenAiCompatRuntime,
  sanitizeJsonSchemaForOpenAi,
  stripThinkTags,
} from "../lib/openai-compat-runtime";
import {
  deleteOpenAiCompatProvider,
  getOpenAiCompatProvider,
  isOpenAiCompatModelId,
  normalizeOpenAiCompatModelId,
  parseOpenAiCompatModelId,
  readOpenAiCompatProviders,
  toPublicOpenAiCompatProvider,
  upsertOpenAiCompatProvider,
} from "../lib/openai-compat-store";
import { demoProblem } from "../lib/demo";
import type { Attempt } from "../lib/types";
import { withPlatformContext, withPracticeSearch, type LlmRequestContext } from "../lib/platform";

function isolatedProviderEnv(
  file: string,
  extra: Record<string, string | undefined> = {},
): Record<string, string | undefined> {
  return {
    C2C_OPENAI_PROVIDERS_FILE: file,
    OLLAMA_API_KEY: undefined,
    OPENROUTER_API_KEY: undefined,
    OLLAMA_LOCAL_ENABLED: undefined,
    OLLAMA_CLOUD_BASE_URL: undefined,
    OPENROUTER_BASE_URL: undefined,
    OLLAMA_HOST: undefined,
    OPENAI_COMPAT_BASE_URL: undefined,
    OPENAI_COMPAT_API_KEY: undefined,
    OPENAI_COMPAT_MODELS: undefined,
    C2C_LOCAL_LLM_DIRECT: undefined,
    ...extra,
  };
}

function withEnv(
  patch: Record<string, string | undefined>,
  fn: () => Promise<void> | void,
) {
  const saved: Record<string, string | undefined> = {};
  for (const [k, v] of Object.entries(patch)) {
    saved[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  const restore = () => {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  try {
    const res = fn();
    if (res && typeof (res as Promise<void>).then === "function") {
      return (res as Promise<void>).finally(restore);
    }
    restore();
    return res;
  } catch (err) {
    restore();
    throw err;
  }
}

async function withHttpServer(
  handler: (
    req: IncomingMessage,
    bodyText: string,
    res: ServerResponse,
  ) => void | Promise<void>,
  fn: (baseUrl: string) => Promise<void>,
) {
  const server = createServer(async (req, res) => {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(Buffer.from(c));
    await handler(req, Buffer.concat(chunks).toString("utf8"), res);
  });
  await new Promise<void>((resolve) =>
    server.listen(0, "127.0.0.1", () => resolve()),
  );
  const addr = server.address();
  assert.ok(addr && typeof addr === "object");
  const baseUrl = `http://127.0.0.1:${addr.port}/v1`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

function sampleAttempt(): Attempt {
  return {
    id: crypto.randomUUID(),
    problem: { ...demoProblem, title: "Two Sum", titleSlug: "two-sum" },
    createdAt: 1000,
    budgetMs: 600_000,
    deadline: 601_000,
    phase: "review",
    sealed: true,
    initialSource: "class Solution {}",
    source: "class Solution { int[] twoSum(int[] nums, int target) { return new int[]{}; } }",
    version: 1,
    lastSeq: 1,
    pauses: [],
    exposure: "new",
    events: [
      {
        seq: 1,
        at: 5000,
        type: "edit",
        edits: [{ offset: 15, length: 0, text: " int x = 1;" }],
      },
    ],
    checkpoints: [
      {
        seq: 1,
        source: "class Solution { int x = 1; }",
      },
    ],
    jobs: [],
    evaluations: [],
    annotations: [],
  };
}

test("model ID normalization and parsing preserves OpenRouter vendor paths and Ollama tags", () => {
  assert.equal(
    normalizeOpenAiCompatModelId("ollama/qwen3-coder:480b"),
    "openai-compat/ollama-cloud/qwen3-coder:480b",
  );
  assert.equal(
    normalizeOpenAiCompatModelId("openrouter/deepseek/deepseek-r1:free"),
    "openai-compat/openrouter/deepseek/deepseek-r1:free",
  );
  assert.equal(normalizeOpenAiCompatModelId("gpt-6.2-sol"), "gpt-6.2-sol");
  assert.equal(isOpenAiCompatModelId("claude-acp/sonnet"), false);
  assert.equal(isOpenAiCompatModelId("gpt-6.2-sol"), false);

  assert.deepEqual(
    parseOpenAiCompatModelId("openrouter/anthropic/claude-sonnet-4.5"),
    {
      providerId: "openrouter",
      rawModel: "anthropic/claude-sonnet-4.5",
      canonicalId: "openai-compat/openrouter/anthropic/claude-sonnet-4.5",
    },
  );
  assert.deepEqual(
    parseOpenAiCompatModelId("openai-compat/custom/my/model:v1"),
    {
      providerId: "custom",
      rawModel: "my/model:v1",
      canonicalId: "openai-compat/custom/my/model:v1",
    },
  );
});

test("provider config store resolves env keys, persists 0o600 files, masks secrets, and rejects non-http URLs", () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-providers-"));
  const file = path.join(dir, "providers.json");
  try {
    withEnv(
      {
        C2C_OPENAI_PROVIDERS_FILE: file,
        OLLAMA_API_KEY: "ollama-secret-12345678",
        OPENROUTER_API_KEY: undefined,
      },
      () => {
        const initial = readOpenAiCompatProviders(file);
        const ollama = initial.find((p) => p.id === "ollama-cloud");
        assert.ok(ollama);
        assert.equal(ollama.enabled, true);
        assert.equal(ollama.requiresExtension, false);
        assert.equal(ollama.apiKeySource, "env");
        assert.equal(ollama.resolvedApiKey, "ollama-secret-12345678");
        const ollamaLocal = initial.find((p) => p.id === "ollama-local");
        assert.ok(ollamaLocal);
        assert.equal(ollamaLocal.requiresExtension, true);
        const pub = toPublicOpenAiCompatProvider(ollama);
        assert.equal(pub.requiresExtension, false);
        assert.equal(toPublicOpenAiCompatProvider(ollamaLocal).requiresExtension, true);
        assert.equal(pub.hasApiKey, true);
        assert.equal(pub.apiKeyPreview, "••••5678");
        assert.equal((pub as any).apiKey, undefined);
        assert.equal((pub as any).resolvedApiKey, undefined);

        const saved = upsertOpenAiCompatProvider(
          {
            id: "together",
            name: "Together AI",
            baseUrl: "https://api.together.xyz/v1/",
            apiKey: "sk-together-abcdef99",
            enabled: true,
            models: ["Qwen/Qwen3-Coder"],
          },
          file,
        );
        assert.equal(saved.requiresExtension, false);
        const customLocal = upsertOpenAiCompatProvider(
          {
            id: "local-vllm",
            name: "Local vLLM",
            baseUrl: "http://127.0.0.1:8000/v1",
            enabled: true,
          },
          file,
        );
        assert.equal(customLocal.requiresExtension, true);
        assert.equal(deleteOpenAiCompatProvider("local-vllm", file), true);
        assert.equal(saved.baseUrl, "https://api.together.xyz/v1");
        assert.equal(saved.apiKeySource, "saved");
        assert.equal(statSync(file).mode & 0o777, 0o600);

        // Partial update without apiKey preserves the stored secret.
        const updated = upsertOpenAiCompatProvider(
          {
            id: "together",
            name: "Together Cloud",
            baseUrl: "https://api.together.xyz/v1",
            enabled: true,
          },
          file,
        );
        assert.equal(updated.resolvedApiKey, "sk-together-abcdef99");

        // Explicit clear removes the stored secret.
        const cleared = upsertOpenAiCompatProvider(
          {
            id: "together",
            name: "Together Cloud",
            baseUrl: "https://api.together.xyz/v1",
            clearApiKey: true,
            enabled: true,
          },
          file,
        );
        assert.equal(cleared.resolvedApiKey, undefined);

        assert.throws(() =>
          upsertOpenAiCompatProvider(
            {
              id: "bad",
              name: "Bad",
              baseUrl: "file:///etc/passwd",
              enabled: true,
            },
            file,
          ),
        );

        assert.equal(deleteOpenAiCompatProvider("together", file), true);
        assert.equal(getOpenAiCompatProvider("together", file), undefined);
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("sanitizeJsonSchemaForOpenAi and stripThinkTags clean schemas and reasoning blocks", () => {
  const cleaned = sanitizeJsonSchemaForOpenAi({
    $schema: "https://json-schema.org/draft/2020-12/schema",
    type: "object",
    properties: {
      nested: {
        $schema: "ignore-me",
        type: "string",
      },
    },
  });
  assert.equal("$schema" in cleaned, false);
  assert.equal("$schema" in cleaned.properties.nested, false);
  assert.equal(
    stripThinkTags("<think>thinking {bad json}</think>\n{\"ok\":true}"),
    '{"ok":true}',
  );
});

test("OpenAiCompatRuntime lists /models, falls back to /api/tags, executes tools, degrades params, and redacts secrets", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-oai-rt-"));
  const file = path.join(dir, "providers.json");
  const secretKey = "sk-live-secret-token-9876";

  try {
    await withHttpServer(
      async (req, bodyText, res) => {
        if (req.url === "/v1/models") {
          // Simulate Ollama server lacking /v1/models so /api/tags fallback is exercised
          res.writeHead(404, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "not found" }));
          return;
        }
        if (req.url === "/api/tags") {
          assert.equal(req.headers.authorization, `Bearer ${secretKey}`);
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              models: [{ name: "qwen3-coder:480b", model: "qwen3-coder:480b" }],
            }),
          );
          return;
        }
        if (req.url === "/v1/chat/completions") {
          assert.equal(req.headers.authorization, `Bearer ${secretKey}`);
          assert.equal(req.headers["http-referer"], "http://127.0.0.1:4318");
          const body = JSON.parse(bodyText);
          // Reject reasoning_effort once to test graceful parameter fallback
          if ("reasoning_effort" in body) {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                error: { message: "Unknown parameter: reasoning_effort" },
              }),
            );
            return;
          }
          // Reject response_format json_schema on non-tool calls to test downgrade
          if (body.response_format?.type === "json_schema") {
            res.writeHead(400, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                error: { message: "response_format json_schema unsupported" },
              }),
            );
            return;
          }

          const hasToolResult = body.messages.some((m: any) => m.role === "tool");
          if (!hasToolResult && body.tools?.length) {
            // Verify $schema was stripped from tool parameters
            assert.equal("$schema" in body.tools[0].function.parameters, false);
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: "assistant",
                      content: null,
                      tool_calls: [
                        {
                          id: "call_read_1",
                          type: "function",
                          function: {
                            name: "read_evidence",
                            arguments: JSON.stringify({ seq: 1 }),
                          },
                        },
                      ],
                    },
                  },
                ],
                usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
              }),
            );
            return;
          }

          // First final answer returns plain prose to trigger 1x format-repair turn
          const hasRepairPrompt = body.messages.some(
            (m: any) =>
              m.role === "user" &&
              typeof m.content === "string" &&
              m.content.includes("was not valid JSON"),
          );
          if (!hasRepairPrompt) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: "assistant",
                      content: "Here is my rough draft without JSON.",
                    },
                  },
                ],
                usage: { prompt_tokens: 80, completion_tokens: 15, total_tokens: 95 },
              }),
            );
            return;
          }

          // Final repaired JSON wrapped in <think> + fence
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content:
                      "<think>Checked seq 1 edit {ok}</think>\n```json\n{\"summary\":\"Checked edit at seq 1.\",\"technicalClaims\":[]}\n```",
                  },
                },
              ],
              usage: {
                prompt_tokens: 90,
                completion_tokens: 25,
                completion_tokens_details: { reasoning_tokens: 10 },
                total_tokens: 115,
              },
            }),
          );
          return;
        }
        res.writeHead(404);
        res.end();
      },
      async (baseUrl) => {
        await withEnv(
          {
            C2C_OPENAI_PROVIDERS_FILE: file,
            OLLAMA_CLOUD_BASE_URL: baseUrl,
            OLLAMA_API_KEY: secretKey,
            C2C_LOCAL_LLM_DIRECT: "1",
          },
          async () => {
            upsertOpenAiCompatProvider(
              {
                id: "ollama-cloud",
                name: "Ollama Cloud",
                baseUrl,
                apiKey: secretKey,
                enabled: true,
                headers: { "HTTP-Referer": "http://127.0.0.1:4318" },
              },
              file,
            );

            const rt = new OpenAiCompatRuntime();
            const probe = await rt.testProvider("ollama-cloud");
            assert.equal(probe.ok, true);
            assert.deepEqual(probe.models, ["qwen3-coder:480b"]);

            // Execute full AgentRuntime.run() through OpenAI-compatible transport WITHOUT Codex
            const traceStore = await TraceStore.open(":memory:");
            try {
              const attempt = sampleAttempt();
              const runtime = new AgentRuntime(
                () => lowSettings("ollama/qwen3-coder:480b"),
                traceStore,
              );

              const schema = z.toJSONSchema(
                z.object({
                  summary: z.string(),
                }),
              );
              // Skip evidence audit on first check, then also verify audited flow below
              const out = await runtime.run(
                "evaluator",
                "Inspect the attempt evidence and summarize it.",
                { problem: attempt.problem.title },
                schema,
                attempt,
                { model: "ollama/qwen3-coder:480b", effort: "low" },
                { skipEvidenceAudit: true },
              );

              assert.equal(out.model, "openai-compat/ollama-cloud/qwen3-coder:480b");
              assert.equal(out.value.summary, "Checked edit at seq 1.");
              assert.ok(
                (out.retrievedEvidence?.receipts ?? []).some(
                  (r) => r.tool === "read_evidence" && (r.input as any)?.seq === 1,
                ),
              );

              const trace = await traceStore.detail(out.traceId!);
              assert.equal(
                trace.events.some(
                  (e) =>
                    e.kind === "tool.completed" &&
                    (e.data as any)?.tool === "read_evidence",
                ),
                true,
              );
              assert.equal(
                (trace.run.usage as any)?.totalTokens,
                120 + 95 + 115,
              );
              assert.equal(
                JSON.stringify(trace).includes(secretKey),
                false,
                "Secret API key must never appear in traces",
              );
            } finally {
              await traceStore.close();
            }
          },
        );
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("OpenAiCompatRuntime respects AbortSignal during HTTP requests", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-oai-abort-"));
  const file = path.join(dir, "providers.json");
  try {
    await withHttpServer(
      async () => {
        // Leave connection open until aborted by client
      },
      async (baseUrl) => {
        await withEnv(
          isolatedProviderEnv(file, { C2C_LOCAL_LLM_DIRECT: "1" }),
          async () => {
            upsertOpenAiCompatProvider(
              {
                id: "openrouter",
                name: "OpenRouter",
                baseUrl,
                apiKey: "or-key-12345678",
                enabled: true,
              },
              file,
            );
            const rt = new OpenAiCompatRuntime();
            const session = await rt.openSession({
              modelId: "openrouter/openai/gpt-4o-mini",
              effort: "low",
              baseInstructions: "Respond in JSON.",
              outputSchema: { type: "object" },
              dynamicTools: [],
              handleTool: async () => ({ ok: true, data: {} }),
            });
            const controller = new AbortController();
            setTimeout(() => controller.abort(), 40);
            await assert.rejects(
              () =>
                session.promptTurn(
                  { hello: "world" },
                  { timeoutMs: 5000, signal: controller.signal },
                ),
              (err: unknown) => err instanceof AgentInterruptedError,
            );
          },
        );
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("AgentRuntime.run executes validateOutput + evidence audit + revision loop on OpenAI-compat models", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-oai-audit-"));
  const file = path.join(dir, "providers.json");
  let auditCalls = 0;

  try {
    await withHttpServer(
      async (req, bodyText, res) => {
        if (req.url !== "/v1/chat/completions") {
          res.writeHead(404);
          res.end();
          return;
        }
        const body = JSON.parse(bodyText);
        const lastUser = String(body.messages?.at(-1)?.content ?? "");
        const isAudit =
          body.messages?.length === 2 && lastUser.includes('"candidateSchema"');

        res.writeHead(200, { "Content-Type": "application/json" });
        if (isAudit) {
          auditCalls++;
          if (auditCalls === 1) {
            res.end(
              JSON.stringify({
                choices: [
                  {
                    message: {
                      role: "assistant",
                      content: JSON.stringify({
                        ok: false,
                        issues: [
                          {
                            kind: "contradicted-claim",
                            domain: "recording",
                            sequences: [1],
                            message: "Correct the edit summary.",
                          },
                        ],
                      }),
                    },
                  },
                ],
                usage: { prompt_tokens: 30, completion_tokens: 15, total_tokens: 45 },
              }),
            );
            return;
          }
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: JSON.stringify({ ok: true, issues: [] }),
                  },
                },
              ],
              usage: { prompt_tokens: 30, completion_tokens: 10, total_tokens: 40 },
            }),
          );
          return;
        }

        if (lastUser.includes("Revise your previous response")) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: JSON.stringify({
                      summary: "Revised grounded summary.",
                      technicalClaims: [],
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 60, completion_tokens: 20, total_tokens: 80 },
            }),
          );
          return;
        }

        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: JSON.stringify({
                    summary: "Initial overclaimed draft.",
                    technicalClaims: [],
                  }),
                },
              },
            ],
            usage: { prompt_tokens: 50, completion_tokens: 15, total_tokens: 65 },
          }),
        );
      },
      async (baseUrl) => {
        await withEnv(
          isolatedProviderEnv(file, { C2C_LOCAL_LLM_DIRECT: "1" }),
          async () => {
            upsertOpenAiCompatProvider(
              {
                id: "ollama-cloud",
                name: "Ollama Cloud",
                baseUrl,
                apiKey: "ollama-audit-key-1234",
                enabled: true,
              },
              file,
            );
            const traceStore = await TraceStore.open(":memory:");
            try {
              const attempt = sampleAttempt();
              const runtime = new AgentRuntime(
                () => lowSettings("ollama/gemma4:31b"),
                traceStore,
              );
              const schema = z.toJSONSchema(z.object({ summary: z.string() }));
              const out = await runtime.run(
                "evaluator",
                "Summarize the attempt.",
                { problem: attempt.problem.title },
                schema,
                attempt,
                { model: "ollama/gemma4:31b", effort: "low" },
                {
                  validateOutput: (v) => {
                    if (!v || typeof (v as any).summary !== "string") {
                      throw new Error("Missing summary");
                    }
                  },
                },
              );
              assert.equal(out.value.summary, "Revised grounded summary.");
              assert.deepEqual(out.research?.audit, { passes: 2, revised: true });
              assert.equal(auditCalls, 2);
            } finally {
              await traceStore.close();
            }
          },
        );
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("OpenAiCompatRuntime executes inline JSON tool call emitted in content and completes final output", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-oai-inline-tool-"));
  const file = path.join(dir, "providers.json");
  let reqCount = 0;
  const toolCalls: { name: string; args: unknown }[] = [];

  try {
    await withHttpServer(
      async (req, bodyText, res) => {
        assert.equal(req.url, "/v1/chat/completions");
        reqCount++;
        const body = JSON.parse(bodyText);
        res.writeHead(200, { "Content-Type": "application/json" });
        if (reqCount === 1) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: JSON.stringify({
                      name: "run_notebook",
                      args: { code: "print(1 + 1)" },
                    }),
                  },
                },
              ],
              usage: { prompt_tokens: 40, completion_tokens: 15, total_tokens: 55 },
            }),
          );
          return;
        }
        const lastMsg = body.messages[body.messages.length - 1];
        assert.match(String(lastMsg.content), /Tool `run_notebook` result:/);
        assert.match(String(lastMsg.content), /"output":2/);
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: JSON.stringify({ ok: true, answer: 2 }),
                },
              },
            ],
            usage: { prompt_tokens: 70, completion_tokens: 12, total_tokens: 82 },
          }),
        );
      },
      async (baseUrl) => {
        await withEnv(isolatedProviderEnv(file, { C2C_LOCAL_LLM_DIRECT: "1" }), async () => {
          upsertOpenAiCompatProvider(
            {
              id: "ollama-cloud",
              name: "Ollama Cloud",
              baseUrl,
              apiKey: "sk-inline-tool-test",
              enabled: true,
            },
            file,
          );
          const runtime = new OpenAiCompatRuntime();
          const session = await runtime.openSession({
            modelId: "ollama/inkling-2-small",
            effort: "low",
            baseInstructions: "Compute carefully.",
            outputSchema: {
              type: "object",
              properties: { ok: { type: "boolean" }, answer: { type: "number" } },
            },
            dynamicTools: [
              {
                type: "function",
                name: "run_notebook",
                description: "Run code",
                inputSchema: { type: "object", properties: { code: { type: "string" } } },
              },
            ],
            handleTool: async (name: string, args: unknown) => {
              toolCalls.push({ name, args });
              return { ok: true, data: { output: 2 } };
            },
          });
          const calls: LlmRequestContext[] = [];
          const out = await withPlatformContext({
            llmGateway: {
              async beforeRequest(ctx) { calls.push({ ...ctx }); },
            },
          }, () => withPracticeSearch("search-fixture", () =>
            session.promptTurn("What is 1+1?", { timeoutMs: 10_000 }),
          ));
          assert.equal(calls.length, 2);
          assert.ok(calls[0].interactionId);
          assert.equal(calls[0].interactionId, calls[1].interactionId);
          assert.ok(calls[0].requestId);
          assert.notEqual(calls[0].requestId, calls[1].requestId);
          assert.ok(calls.every((ctx) => ctx.practiceSearchId === "search-fixture"));
          assert.deepEqual(out.value, { ok: true, answer: 2 });
          assert.deepEqual(toolCalls, [
            { name: "run_notebook", args: { code: "print(1 + 1)" } },
          ]);
        });
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("OpenAiCompatRuntime breaks 2-round no-op loops and AgentRuntime separates local-validation vs audit-repair budgets", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "c2c-oai-stall-"));
  const file = path.join(dir, "providers.json");
  let completionReqs = 0;
  let sawToolsDisabled = false;
  let sawSearchToolOnCompat = false;
  let auditCalls = 0;

  try {
    await withHttpServer(
      async (_req, bodyText, res) => {
        completionReqs++;
        const body = JSON.parse(bodyText);
        if (Array.isArray(body.tools)) {
          if (body.tools.some((t: any) => String(t?.function?.name).startsWith("search_"))) {
            sawSearchToolOnCompat = true;
          }
        }
        res.writeHead(200, { "Content-Type": "application/json" });

        // Audit calls always supply candidateSchema
        if (bodyText.includes("candidateSchema")) {
          auditCalls++;
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content:
                      auditCalls === 1
                        ? JSON.stringify({
                            ok: false,
                            issues: [
                              {
                                kind: "unsupported-interpretation",
                                domain: "learner",
                                message: "Qualify your claim.",
                                sequences: [],
                              },
                            ],
                          })
                        : JSON.stringify({ ok: true, issues: [] }),
                  },
                },
              ],
            }),
          );
          return;
        }

        // Rounds 1 & 2: trivial no-op run_notebook("pass")
        if (completionReqs <= 2) {
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    tool_calls: [
                      {
                        id: `noop_${completionReqs}`,
                        type: "function",
                        function: {
                          name: "run_notebook",
                          arguments: JSON.stringify({ code: "pass" }),
                        },
                      },
                    ],
                  },
                },
              ],
            }),
          );
          return;
        }

        // Round 3: tools MUST be forced off after 2 no-op rounds
        if (completionReqs === 3) {
          assert.equal(body.tools, undefined);
          sawToolsDisabled = true;
          // Emit invalid schema first to trigger 1 local validation repair
          res.end(
            JSON.stringify({
              choices: [
                {
                  message: {
                    role: "assistant",
                    content: JSON.stringify({ technicalClaims: [] }),
                  },
                },
              ],
            }),
          );
          return;
        }

        // Round 4: local validation repaired -> goes to audit #1 (fails), then Round 5 -> audit #2 (passes)
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: JSON.stringify({
                    summary: "Grounded summary",
                    technicalClaims: [],
                  }),
                },
              },
            ],
          }),
        );
      },
      async (baseUrl) => {
        await withEnv(isolatedProviderEnv(file, { C2C_LOCAL_LLM_DIRECT: "1" }), async () => {
          upsertOpenAiCompatProvider(
            {
              id: "ollama-cloud",
              name: "Ollama Cloud",
              baseUrl,
              apiKey: "sk-stall-test",
              enabled: true,
            },
            file,
          );
          const traceStore = await TraceStore.open(":memory:");
          try {
            const attempt = sampleAttempt();
            const runtime = new AgentRuntime(
              () => lowSettings("ollama/gemma4:31b"),
              traceStore,
            );
            const schema = z.toJSONSchema(z.object({ summary: z.string() }));
            const out = await runtime.run(
              "evaluator",
              "Summarize with evidence.",
              { problem: attempt.problem.title },
              schema,
              attempt,
              { model: "ollama/gemma4:31b", effort: "low" },
              {
                validateOutput: (v) => {
                  if (!v || typeof (v as any).summary !== "string") {
                    throw new Error("Missing summary field");
                  }
                },
              },
            );
            assert.equal(sawSearchToolOnCompat, false);
            assert.equal(sawToolsDisabled, true);
            assert.equal(out.value.summary, "Grounded summary");
            assert.equal(auditCalls, 2);
            assert.deepEqual(out.research?.audit, { passes: 3, revised: true });
          } finally {
            await traceStore.close();
          }
        });
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("openai-compat fast-fails hard quota 429 errors without retrying while retrying transient 429s", async () => {
  assert.equal(isHardQuotaError("you have reached your session usage limit"), true);
  assert.equal(isHardQuotaError("weekly usage limit exceeded"), true);
  assert.equal(isHardQuotaError("too many concurrent requests"), false);

  const dir = mkdtempSync(path.join(tmpdir(), "c2c-429-"));
  const file = path.join(dir, "providers.json");
  let reqCount = 0;
  let mode: "quota" | "transient" = "quota";
  try {
    await withHttpServer(
      async (req, _bodyText, res) => {
        if (req.url === "/v1/models") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ data: [{ id: "beam" }] }));
          return;
        }
        reqCount++;
        if (mode === "quota") {
          res.writeHead(429, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              error: {
                message:
                  "you have reached your session usage limit, upgrade at https://ollama.com/upgrade",
              },
            }),
          );
          return;
        }
        if (reqCount === 1) {
          res.writeHead(429, {
            "Content-Type": "application/json",
            "Retry-After": "0",
          });
          res.end(JSON.stringify({ error: { message: "rate limited temporarily" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            choices: [
              {
                message: {
                  role: "assistant",
                  content: JSON.stringify({ ok: true }),
                },
              },
            ],
          }),
        );
      },
      async (baseUrl) => {
        await withEnv(isolatedProviderEnv(file, { C2C_LOCAL_LLM_DIRECT: "1" }), async () => {
          upsertOpenAiCompatProvider(
            {
              id: "ollama-cloud",
              name: "Ollama Cloud",
              baseUrl,
              apiKey: "sk-quota-test",
              enabled: true,
            },
            file,
          );
          const rt = new OpenAiCompatRuntime();
          const schema = z.toJSONSchema(z.object({ ok: z.boolean() }));

          const session1 = await rt.openSession({
            modelId: "ollama/beam",
            effort: "low",
            handleTool: async () => ({ ok: true, data: {} }),
            baseInstructions: "Return { ok: true }",
            outputSchema: schema,
            dynamicTools: [],
          });
          await assert.rejects(
            () => session1.promptTurn({ hi: 1 }, { timeoutMs: 30_000 }),
            /session usage limit/i,
          );
          assert.equal(reqCount, 1);

          mode = "transient";
          reqCount = 0;
          const session2 = await rt.openSession({
            modelId: "ollama/beam",
            effort: "low",
            handleTool: async () => ({ ok: true, data: {} }),
            baseInstructions: "Return { ok: true }",
            outputSchema: schema,
            dynamicTools: [],
          });
          const calls: LlmRequestContext[] = [];
          const responses: LlmRequestContext[] = [];
          const out = await withPlatformContext({
            llmGateway: {
              async beforeRequest(ctx) { calls.push({ ...ctx }); },
              afterResponse(ctx) { responses.push({ ...ctx }); },
            },
          }, () => session2.promptTurn({ hi: 2 }, { timeoutMs: 30_000 }));
          assert.equal(reqCount, 2);
          assert.equal(calls.length, 2);
          assert.ok(calls[0].requestId);
          assert.equal(calls[0].requestId, calls[1].requestId);
          assert.equal(calls[0].originalRawModel, "beam");
          assert.equal(calls[0].originalProviderId, "ollama-cloud");
          assert.deepEqual(responses, [calls[1]]);
          assert.deepEqual(out.value, { ok: true });
        });
      },
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
