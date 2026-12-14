import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { AgentInterruptedError } from "../lib/agent-abort";
import {
  clearLocalLlmBridgeState,
  completeLocalLlmJob,
  getLocalLlmBridgeStatus,
  localLlmBridgeScopeKey,
  pendingLocalLlmJobs,
  recordLocalLlmBridgePoll,
  requestLocalLlmViaBridge,
} from "../lib/local-llm-bridge";
import { OpenAiCompatRuntime } from "../lib/openai-compat-runtime";
import { upsertOpenAiCompatProvider } from "../lib/openai-compat-store";
import { withPlatformContext } from "../lib/platform";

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

test("local-llm-bridge tracks heartbeats, isolates scopes, fast-fails missing extension/permission, and honors AbortSignal", async () => {
  clearLocalLlmBridgeState();
  try {
    const scopeA = "tenantA::profile1";
    const scopeB = "tenantB::profile2";
    const now = Date.now();

    assert.equal(getLocalLlmBridgeStatus(scopeA, now).active, false);

    recordLocalLlmBridgePoll(
      scopeA,
      { extReachable: false, hasPermission: false },
      now,
    );
    assert.equal(getLocalLlmBridgeStatus(scopeA, now).active, true);
    assert.equal(getLocalLlmBridgeStatus(scopeB, now).active, false);

    await assert.rejects(
      () =>
        requestLocalLlmViaBridge(
          {
            url: "http://127.0.0.1:11434/api/tags",
            method: "GET",
            headers: {},
            timeoutMs: 5000,
          },
          { scopeKey: scopeA },
        ),
      (err: Error & { code?: string }) => err.code === "BRIDGE_NOT_DETECTED",
    );

    recordLocalLlmBridgePoll(
      scopeA,
      { extReachable: true, hasPermission: false, version: "0.5.0" },
      Date.now(),
    );
    await assert.rejects(
      () =>
        requestLocalLlmViaBridge(
          {
            url: "http://127.0.0.1:11434/api/tags",
            method: "GET",
            headers: {},
            timeoutMs: 5000,
          },
          { scopeKey: scopeA },
        ),
      (err: Error & { code?: string }) =>
        err.code === "LOCAL_LLM_PERMISSION_MISSING",
    );

    recordLocalLlmBridgePoll(
      scopeA,
      { extReachable: true, hasPermission: true, version: "0.5.0" },
      Date.now(),
    );

    // AbortSignal cancels pending job with AgentInterruptedError and removes it from pending queue.
    const ac = new AbortController();
    const abortedReq = requestLocalLlmViaBridge(
      {
        url: "http://127.0.0.1:11434/v1/chat/completions",
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        timeoutMs: 10_000,
        signal: ac.signal,
      },
      { scopeKey: scopeA },
    );
    assert.equal(pendingLocalLlmJobs(scopeB).length, 0);
    assert.equal(pendingLocalLlmJobs(scopeA).length, 1);
    ac.abort();
    await assert.rejects(
      () => abortedReq,
      (err) => err instanceof AgentInterruptedError,
    );
    assert.equal(pendingLocalLlmJobs(scopeA).length, 0);

    // Happy-path roundtrip through pendingLocalLlmJobs + completeLocalLlmJob.
    const okReq = requestLocalLlmViaBridge(
      {
        url: "http://localhost:11434/v1/models",
        method: "GET",
        headers: { Accept: "application/json" },
        timeoutMs: 10_000,
      },
      { scopeKey: scopeA },
    );
    const jobs = pendingLocalLlmJobs(scopeA);
    assert.equal(jobs.length, 1);
    assert.equal(jobs[0].url, "http://localhost:11434/v1/models");
    completeLocalLlmJob(scopeA, {
      id: jobs[0].id,
      result: {
        status: 200,
        ok: true,
        text: JSON.stringify({ data: [{ id: "qwen3:8b" }] }),
        retryAfter: "2",
      },
    });
    const resolved = await okReq;
    assert.equal(resolved.status, 200);
    assert.equal(resolved.ok, true);
    assert.equal(resolved.headers.get("retry-after"), "2");
    assert.match(resolved.text, /qwen3:8b/);
  } finally {
    clearLocalLlmBridgeState();
  }
});

test("OpenAiCompatRuntime routes ollama-local through local-llm-bridge and reports Bridge transport", async () => {
  clearLocalLlmBridgeState();
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-local-bridge-"));
  const file = path.join(dir, "providers.json");

  try {
    await withEnv(
      {
        C2C_OPENAI_PROVIDERS_FILE: file,
        C2C_LOCAL_LLM_DIRECT: undefined,
        OLLAMA_API_KEY: undefined,
        OPENROUTER_API_KEY: undefined,
      },
      async () => {
        upsertOpenAiCompatProvider(
          {
            id: "ollama-local",
            name: "Ollama (Local)",
            baseUrl: "http://127.0.0.1:11434/v1",
            enabled: true,
          },
          file,
        );

        const rt = new OpenAiCompatRuntime();
        const initialStatuses = await rt.statuses();
        const localStatus = initialStatuses.find(
          (s) => s.name === "Ollama (Local)",
        );
        assert.ok(localStatus);
        assert.equal(localStatus.transport, "Local via Cue2Code Bridge");
        assert.equal(localStatus.signedIn, true);

        const scopeKey = localLlmBridgeScopeKey();
        let stopped = false;
        let sawModels = false;
        let sawChat = false;

        const poller = (async () => {
          while (!stopped) {
            recordLocalLlmBridgePoll(scopeKey, {
              extReachable: true,
              hasPermission: true,
              version: "0.5.0",
            });
            for (const job of pendingLocalLlmJobs(scopeKey)) {
              if (job.url.endsWith("/models")) {
                sawModels = true;
                completeLocalLlmJob(scopeKey, {
                  id: job.id,
                  result: {
                    status: 200,
                    ok: true,
                    text: JSON.stringify({ data: [{ id: "qwen3:8b" }] }),
                  },
                });
              } else if (job.url.endsWith("/chat/completions")) {
                sawChat = true;
                completeLocalLlmJob(scopeKey, {
                  id: job.id,
                  result: {
                    status: 200,
                    ok: true,
                    text: JSON.stringify({
                      choices: [
                        {
                          message: {
                            role: "assistant",
                            content: JSON.stringify({ answer: "local-ok" }),
                          },
                        },
                      ],
                    }),
                  },
                });
              }
            }
            await new Promise((r) => setTimeout(r, 15));
          }
        })();

        try {
          const models = await rt.listModels({ force: true });
          assert.ok(
            models.some((m) => m.model === "openai-compat/ollama-local/qwen3:8b"),
          );

          const schema = z.toJSONSchema(z.object({ answer: z.string() }));
          const session = await rt.openSession({
            modelId: "openai-compat/ollama-local/qwen3:8b",
            effort: "low",
            baseInstructions: "Return { answer }",
            outputSchema: schema,
            dynamicTools: [],
            handleTool: async () => ({ ok: true, data: {} }),
          });
          const turn = await withPlatformContext({}, () =>
            session.promptTurn("hello", { timeoutMs: 10_000 }),
          );
          assert.deepEqual(turn.value, { answer: "local-ok" });
          assert.equal(sawModels, true);
          assert.equal(sawChat, true);
        } finally {
          stopped = true;
          await poller;
        }
      },
    );
  } finally {
    clearLocalLlmBridgeState();
    rmSync(dir, { recursive: true, force: true });
  }
});
