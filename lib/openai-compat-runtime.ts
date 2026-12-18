import { randomUUID } from "node:crypto";
import type { AgentTrace } from "./agent-traces";
import type { AgentModel } from "./agent-settings";
import { dispatchToolBatch } from "./harness/dispatcher";
import { RoundBudgetGuard } from "./harness/round-guard";
import type { ToolExecutionMode } from "./harness/types";
import {
  extractStructuredJson,
  type AcpProviderStatus,
  type DynamicToolSpec,
} from "./acp-runtime";
import {
  AgentInterruptedError,
  throwIfAborted,
} from "./agent-abort";
import {
  getLlmInteractionId,
  getLlmPriority,
  getPlatformContext,
  getPracticeSearchId,
  type LlmRequestContext,
} from "./platform";
import {
  getOpenAiCompatProvider,
  isLocalhostBaseUrl,
  parseOpenAiCompatModelId,
  readOpenAiCompatProviders,
  type OpenAiCompatStructuredMode,
  type ResolvedOpenAiCompatProvider,
} from "./openai-compat-store";
import {
  localLlmDirectBypassEnabled,
  requestLocalLlmViaBridge,
} from "./local-llm-bridge";
import {
  normalizeSafeError,
  redactStringPatterns,
  withSecretRedactionScope,
} from "./secret-redaction";
import {
  projectToolTraceArgs,
  stripVerbatimProblemContentDeep,
} from "./problem-content";

const MAX_TOOL_ROUNDS = 24;
const MODEL_CATALOG_TTL_MS = 60_000;
const DEFAULT_OPENROUTER_CAP = 40;

function isTrivialNotebookCode(rawCode: unknown): boolean {
  if (typeof rawCode !== "string") return false;
  const meaningful = rawCode
    .split("\n")
    .map((line) => line.replace(/#.*$/, "").trim())
    .filter(Boolean);
  if (meaningful.length === 0) return true;
  return meaningful.every(
    (line) =>
      line === "pass" ||
      line === "..." ||
      /^print\(\s*["']ok["']\s*\)$/i.test(line),
  );
}

function isNoOpToolCall(toolName: string, args: unknown): boolean {
  if (toolName !== "run_notebook") return false;
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  return isTrivialNotebookCode((args as Record<string, unknown>).code);
}

function stableToolSignature(name: string, args: unknown): string {
  try {
    return `${name}:${JSON.stringify(args ?? {})}`;
  } catch {
    return `${name}:${String(args)}`;
  }
}

export function sanitizeJsonSchemaForOpenAi(schema: unknown): any {
  if (Array.isArray(schema)) {
    return schema.map(sanitizeJsonSchemaForOpenAi);
  }
  if (!schema || typeof schema !== "object") {
    return schema;
  }
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === "$schema") continue;
    out[k] = sanitizeJsonSchemaForOpenAi(v);
  }
  return out;
}

export function stripThinkTags(text: string): string {
  return text.replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function isLocalhostUrl(baseUrl: string): boolean {
  return isLocalhostBaseUrl(baseUrl);
}

function shouldRouteViaExtension(provider: ResolvedOpenAiCompatProvider): boolean {
  return (
    (provider.requiresExtension ?? isLocalhostUrl(provider.baseUrl)) &&
    !localLlmDirectBypassEnabled()
  );
}

async function fetchProviderHttp(
  provider: ResolvedOpenAiCompatProvider,
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: string },
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ status: number; ok: boolean; headers: Headers; text: string }> {
  if (shouldRouteViaExtension(provider)) {
    return requestLocalLlmViaBridge({
      url,
      method: init.method,
      headers: init.headers,
      body: init.body,
      timeoutMs,
      signal,
    });
  }
  return fetchJsonWithTimeout(url, init, timeoutMs, signal);
}

function buildHeaders(
  provider: ResolvedOpenAiCompatProvider,
  extra?: Record<string, string>,
): Record<string, string> {
  const headers: Record<string, string> = {
    ...provider.defaultHeaders,
    ...(provider.headers ?? {}),
    ...(extra ?? {}),
  };
  if (provider.resolvedApiKey) {
    headers["Authorization"] = `Bearer ${provider.resolvedApiKey}`;
  }
  return headers;
}

function ollamaTagsUrl(baseUrl: string): string {
  const trimmed = baseUrl.replace(/\/+$/, "");
  const root = trimmed.endsWith("/v1")
    ? trimmed.slice(0, -3).replace(/\/+$/, "")
    : trimmed;
  return `${root}/api/tags`;
}

function parseModelListPayload(
  payload: any,
): { id: string; name?: string }[] {
  const out: { id: string; name?: string }[] = [];
  const seen = new Set<string>();
  const add = (idRaw: unknown, nameRaw?: unknown) => {
    const id = typeof idRaw === "string" ? idRaw.trim() : "";
    if (!id || seen.has(id)) return;
    seen.add(id);
    const name = typeof nameRaw === "string" ? nameRaw.trim() : undefined;
    out.push({ id, name });
  };
  if (Array.isArray(payload?.data)) {
    for (const item of payload.data) {
      add(item?.id ?? item?.model ?? item?.name, item?.name ?? item?.id);
    }
  }
  if (Array.isArray(payload?.models)) {
    for (const item of payload.models) {
      add(item?.model ?? item?.name ?? item?.id, item?.name ?? item?.model);
    }
  }
  return out;
}

const POPULAR_MODEL_HINTS = [
  "qwen3-coder",
  "qwen3",
  "deepseek-r1",
  "deepseek-v3",
  "deepseek",
  "claude",
  "gpt-4o",
  "gpt-5",
  "o3",
  "o4",
  "gemini",
  "llama",
  "gemma",
  "mistral",
  "codestral",
];

function prioritizeCatalogIds(
  discovered: { id: string; name?: string }[],
  pinned: string[],
  limit = DEFAULT_OPENROUTER_CAP,
): { id: string; name?: string }[] {
  if (pinned.length > 0 || discovered.length <= limit) return discovered;
  const rank = (id: string) => {
    const lower = id.toLowerCase();
    const idx = POPULAR_MODEL_HINTS.findIndex((hint) => lower.includes(hint));
    return idx >= 0 ? idx : POPULAR_MODEL_HINTS.length;
  };
  return [...discovered]
    .sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id))
    .slice(0, limit);
}

function collectProviderSecrets(
  provider: ResolvedOpenAiCompatProvider,
  extraHeaders?: Record<string, string>,
): string[] {
  const out: string[] = [];
  const pushVal = (v: unknown) => {
    if (typeof v !== "string" || !v.trim()) return;
    out.push(v);
    const scheme = /^(?:Bearer|Basic|Digest|Token)\s+(.+)$/i.exec(v.trim());
    if (scheme?.[1]) out.push(scheme[1]);
  };
  pushVal(provider.resolvedApiKey);
  for (const map of [provider.defaultHeaders, provider.headers, extraHeaders]) {
    if (!map) continue;
    for (const [k, v] of Object.entries(map)) {
      if (/^(?:authorization|proxy-authorization|x-api-key|x-auth-token|x-session-token|cookie|x-csrf)/i.test(k)) {
        pushVal(v);
      }
    }
  }
  return out;
}

function sanitizeHttpErrorBody(status: number, bodyText: string): string {
  let errCode = "";
  let messageSource = bodyText;
  try {
    const parsed = JSON.parse(bodyText);
    const errObj = parsed?.error;
    if (errObj && typeof errObj === "object") {
      errCode = [errObj.type, errObj.code]
        .filter((x): x is string => typeof x === "string" && x.trim().length > 0)
        .map((x) => redactStringPatterns(x.trim()).slice(0, 40))
        .join("/");
      if (typeof errObj.message === "string" && errObj.message.trim()) {
        messageSource = errObj.message;
      }
    }
  } catch {
    /* Fall back to normalized raw body text. */
  }
  const safe = normalizeSafeError(messageSource, {
    httpStatus: status,
    retryable: status === 429 || status >= 500,
    fallback: "",
    maxLength: 260,
  });
  const label = errCode ? `HTTP ${status} ${errCode}` : `HTTP ${status}`;
  return safe.message ? `${label}: ${safe.message}` : label;
}

async function fetchJsonWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<{ status: number; ok: boolean; headers: Headers; text: string }> {
  const controller = new AbortController();
  let timedOut = false;
  let abortedByCaller = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Math.max(100, timeoutMs));
  timer.unref?.();
  const onAbort = () => {
    abortedByCaller = true;
    controller.abort();
  };
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new AgentInterruptedError("Stopped by user.", true);
    }
    signal.addEventListener("abort", onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...init, signal: controller.signal });
    const text = await res.text();
    return { status: res.status, ok: res.ok, headers: res.headers, text };
  } catch (err) {
    if (abortedByCaller || signal?.aborted) {
      throw new AgentInterruptedError("Stopped by user.", true);
    }
    if (timedOut) {
      throw new Error("Request to OpenAI-compatible provider timed out.");
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener("abort", onAbort);
  }
}

async function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) return;
  throwIfAborted(signal);
  await new Promise<void>((resolve, reject) => {
    // Keep retry backoff timer ref'd so CLI/eval processes wait instead of draining to exit 0.
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new AgentInterruptedError("Stopped by user.", true));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/** Detects account/session quota exhaustions that will not clear during a short backoff retry. */
export function isHardQuotaError(text: string): boolean {
  return /session usage limit|weekly usage limit|insufficient_quota|credit balance|quota exceeded/i.test(
    text,
  );
}

function isRetryableHttpFailure(status: number, bodyText: string): boolean {
  if (status === 429 && isHardQuotaError(bodyText)) return false;
  return [429, 502, 503, 504].includes(status);
}

function retryAfterMs(headers: Headers, defaultMs: number): number {
  const raw = headers.get("retry-after")?.trim();
  if (!raw) return defaultMs;
  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(10_000, Math.max(200, Math.round(seconds * 1000)));
  }
  const ts = Date.parse(raw);
  if (Number.isFinite(ts)) {
    return Math.min(10_000, Math.max(200, ts - Date.now()));
  }
  return defaultMs;
}

function extractMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof part.text === "string") {
          return part.text;
        }
        return "";
      })
      .join("");
  }
  return "";
}

type TokenAccumulator = {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningOutputTokens: number;
  totalTokens: number;
};

function addUsage(acc: TokenAccumulator, usage: any) {
  if (!usage || typeof usage !== "object") return;
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
  const input = num(
    usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens,
  );
  const cached = num(
    usage.prompt_tokens_details?.cached_tokens ??
      usage.cached_input_tokens ??
      usage.cachedInputTokens,
  );
  const output = num(
    usage.completion_tokens ?? usage.output_tokens ?? usage.outputTokens,
  );
  const reasoning = num(
    usage.completion_tokens_details?.reasoning_tokens ??
      usage.reasoning_tokens ??
      usage.reasoningOutputTokens ??
      usage.reasoningTokens,
  );
  const total =
    num(usage.total_tokens ?? usage.totalTokens) || input + output;
  acc.inputTokens += input;
  acc.cachedInputTokens += cached;
  acc.outputTokens += output;
  acc.reasoningOutputTokens += reasoning;
  acc.totalTokens += total;
}

function assertProviderConfiguredForUse(
  provider: ResolvedOpenAiCompatProvider | undefined,
  providerId: string,
): ResolvedOpenAiCompatProvider {
  if (!provider) {
    throw new Error(
      `OpenAI-compatible provider "${providerId}" is not configured. Add it in Settings → AI.`,
    );
  }
  if (provider.apiKeyRequired && !provider.resolvedApiKey) {
    const envHint = provider.apiKeyEnv
      ? `Set ${provider.apiKeyEnv} or configure it in Settings → AI.`
      : "Configure its API key in Settings → AI.";
    throw new Error(`${provider.name} requires an API key. ${envHint}`);
  }
  return provider;
}

export class OpenAiCompatRuntime {
  private readonly cache = new Map<
    string,
    { at: number; models: AgentModel[]; error?: string }
  >();

  private catalogKey(id: string) {
    return JSON.stringify([getPlatformContext()?.tenantId ?? "", id]);
  }

  clearCache() {
    this.cache.clear();
  }

  private async fetchProviderModelEntries(
    provider: ResolvedOpenAiCompatProvider,
    options?: { force?: boolean; timeoutMs?: number },
  ): Promise<{ models: AgentModel[]; error?: string }> {
    const cached = !options?.force ? this.cache.get(this.catalogKey(provider.id)) : undefined;
    if (cached && Date.now() - cached.at < MODEL_CATALOG_TTL_MS) {
      return {
        models: cached.models.map((m) => ({ ...m, efforts: [...m.efforts] })),
        error: cached.error,
      };
    }

    const pinned = provider.models ?? [];
    const discovered: { id: string; name?: string }[] = [];
    let fetchError: string | undefined;

    const shouldProbeRemote =
      (!provider.apiKeyRequired || Boolean(provider.resolvedApiKey)) &&
      (provider.enabled || options?.force);

    if (shouldProbeRemote) {
      const timeoutMs =
        options?.timeoutMs ?? (isLocalhostUrl(provider.baseUrl) ? 5000 : 5000);
      try {
        const res = await fetchProviderHttp(
          provider,
          `${provider.baseUrl}/models`,
          {
            method: "GET",
            headers: buildHeaders(provider, { Accept: "application/json" }),
          },
          timeoutMs,
        );
        if (res.ok) {
          discovered.push(...parseModelListPayload(JSON.parse(res.text)));
        } else {
          fetchError = sanitizeHttpErrorBody(res.status, res.text);
        }
      } catch (err) {
        fetchError = err instanceof Error ? err.message : String(err);
      }

      if (discovered.length === 0 && provider.supportsOllamaTagsFallback) {
        try {
          const tagsRes = await fetchProviderHttp(
            provider,
            ollamaTagsUrl(provider.baseUrl),
            {
              method: "GET",
              headers: buildHeaders(provider, { Accept: "application/json" }),
            },
            timeoutMs,
          );
          if (tagsRes.ok) {
            discovered.push(...parseModelListPayload(JSON.parse(tagsRes.text)));
            fetchError = undefined;
          } else if (!fetchError) {
            fetchError = sanitizeHttpErrorBody(tagsRes.status, tagsRes.text);
          }
        } catch (err) {
          if (!fetchError) {
            fetchError = err instanceof Error ? err.message : String(err);
          }
        }
      }
    }

    const catalogCap = provider.id === "openrouter" ? DEFAULT_OPENROUTER_CAP : 200;
    const limitedDiscovered = prioritizeCatalogIds(
      discovered,
      pinned,
      catalogCap,
    );
    const merged: { id: string; name?: string }[] = [];
    const seen = new Set<string>();
    for (const id of pinned) {
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, name: id });
    }
    for (const entry of limitedDiscovered) {
      if (seen.has(entry.id)) continue;
      seen.add(entry.id);
      merged.push(entry);
    }

    const models: AgentModel[] = merged.map((entry) => ({
      model: `openai-compat/${provider.id}/${entry.id}`,
      name: `${provider.name} · ${entry.name || entry.id}`,
      efforts: ["low", "medium", "high"],
      provider: "openai-compat",
      providerLabel: provider.name,
    }));

    this.cache.set(this.catalogKey(provider.id), {
      at: Date.now(),
      models,
      error: fetchError,
    });
    return {
      models: models.map((m) => ({ ...m, efforts: [...m.efforts] })),
      error: fetchError,
    };
  }

  async listModels(options?: {
    requestedModelId?: string;
    force?: boolean;
  }): Promise<AgentModel[]> {
    const providers = readOpenAiCompatProviders();
    const models: AgentModel[] = [];
    const seen = new Set<string>();
    const addModel = (m: AgentModel) => {
      if (seen.has(m.model)) return;
      seen.add(m.model);
      models.push(m);
    };

    const requested = options?.requestedModelId
      ? parseOpenAiCompatModelId(options.requestedModelId)
      : null;

    if (requested) {
      const targetProvider = assertProviderConfiguredForUse(
        getOpenAiCompatProvider(requested.providerId),
        requested.providerId,
      );
      addModel({
        model: requested.canonicalId,
        name: `${targetProvider.name} · ${requested.rawModel}`,
        efforts: ["low", "medium", "high"],
        provider: "openai-compat",
        providerLabel: targetProvider.name,
      });
      return models;
    }

    const enabledProviders = providers.filter(
      (p) => p.enabled && (!p.apiKeyRequired || Boolean(p.resolvedApiKey)),
    );
    const results = await Promise.all(
      enabledProviders.map((p) =>
        this.fetchProviderModelEntries(p, { force: options?.force }).catch(
          () => ({ models: [], error: undefined }),
        ),
      ),
    );
    for (const r of results) {
      for (const m of r.models) addModel(m);
    }
    return models;
  }

  async statuses(): Promise<AcpProviderStatus[]> {
    const providers = readOpenAiCompatProviders().filter(
      (p) => p.enabled || Boolean(p.resolvedApiKey),
    );
    const statuses: AcpProviderStatus[] = [];
    for (const p of providers) {
      const hasCreds = !p.apiKeyRequired || Boolean(p.resolvedApiKey);
      const cached = this.cache.get(this.catalogKey(p.id));
      const count = cached?.models.length ?? p.models?.length;
      const viaBridge = p.requiresExtension ?? isLocalhostUrl(p.baseUrl);
      let detail: string;
      if (!hasCreds) {
        detail = p.apiKeyEnv
          ? `Set ${p.apiKeyEnv} or add a key in Settings → AI.`
          : "Add an API key in Settings → AI.";
      } else if (!p.enabled) {
        detail = `Disabled (${p.baseUrl})${viaBridge ? " · requires Cue2Code Bridge" : ""}`;
      } else if (cached?.error && !count) {
        detail = `${viaBridge ? "Requires Cue2Code Bridge" : `Configured (${p.baseUrl})`} · ${cached.error}`;
      } else {
        detail = `${viaBridge ? "Ready via Cue2Code Bridge" : "Ready"} · ${p.baseUrl}`;
      }
      statuses.push({
        id: "openai-compat",
        name: p.name,
        transport: viaBridge
          ? "Local via Cue2Code Bridge"
          : "OpenAI-compatible HTTP",
        signedIn: Boolean(p.enabled && hasCreds),
        plan: p.apiKeySource === "env" ? p.apiKeyEnv ?? "env" : null,
        detail,
        ...(typeof count === "number" ? { modelCount: count } : {}),
      });
    }
    return statuses;
  }

  async testProvider(id: string): Promise<{
    ok: boolean;
    latencyMs: number;
    models: string[];
    detail: string;
  }> {
    const provider = readOpenAiCompatProviders().find((p) => p.id === id);
    if (!provider) {
      return {
        ok: false,
        latencyMs: 0,
        models: [],
        detail: `Unknown provider "${id}".`,
      };
    }
    if (provider.apiKeyRequired && !provider.resolvedApiKey) {
      return {
        ok: false,
        latencyMs: 0,
        models: provider.models ?? [],
        detail: provider.apiKeyEnv
          ? `${provider.name} requires an API key. Enter one or set ${provider.apiKeyEnv}.`
          : `${provider.name} requires an API key.`,
      };
    }
    const startedAt = Date.now();
    const probeProvider: ResolvedOpenAiCompatProvider = {
      ...provider,
      enabled: true,
    };
    const res = await this.fetchProviderModelEntries(probeProvider, {
      force: true,
      timeoutMs: isLocalhostUrl(provider.baseUrl) ? 8000 : 8000,
    });
    const latencyMs = Date.now() - startedAt;
    const rawModels = res.models
      .map((m) => parseOpenAiCompatModelId(m.model)?.rawModel)
      .filter((m): m is string => Boolean(m));
    if (res.error && rawModels.length === 0) {
      return {
        ok: false,
        latencyMs,
        models: [],
        detail: res.error,
      };
    }
    return {
      ok: true,
      latencyMs,
      models: rawModels,
      detail:
        rawModels.length > 0
          ? `Connected in ${latencyMs}ms · ${rawModels.length} ${rawModels.length === 1 ? "model" : "models"} listed`
          : `Connected in ${latencyMs}ms`,
    };
  }

  async openSession(options: {
    modelId: string;
    effort: string;
    baseInstructions: string;
    outputSchema: unknown;
    dynamicTools: DynamicToolSpec[];
    handleTool: (
      name: string,
      args: unknown,
    ) => Promise<{ ok: boolean; data: unknown }>;
    searchDomains?: string[];
    maxToolRounds?: number;
    toolExecutionModes?: Record<string, ToolExecutionMode>;
    trace?: AgentTrace;
    role?: string;
    kind?: string;
    attemptId?: string;
    rootAttemptId?: string;
    attemptPrescriptionId?: string;
    demonstration?: boolean;
  }): Promise<{
    sessionId: string;
    resolvedModel: string;
    promptTurn: (
      payload: unknown,
      turnOpts: {
        timeoutMs: number;
        signal?: AbortSignal;
        onPreemptRegister?: (cancel: () => void) => void;
        onPreemptCleanup?: () => void;
      },
    ) => Promise<{ value: any; searched: boolean }>;
    dispose: () => void;
  }> {
    const parsed = parseOpenAiCompatModelId(options.modelId);
    if (!parsed) {
      throw new Error(
        `Not an OpenAI-compatible model identifier: ${options.modelId}`,
      );
    }
    if (options.searchDomains) {
      throw new Error(
        "Web search is not supported on OpenAI-compatible endpoints without built-in web search.",
      );
    }
    const provider = assertProviderConfiguredForUse(
      getOpenAiCompatProvider(parsed.providerId),
      parsed.providerId,
    );

    const sessionId = `oai-${randomUUID()}`;
    const cleanOutputSchema = sanitizeJsonSchemaForOpenAi(options.outputSchema);
    const sanitizedTools = options.dynamicTools.map((t) => ({
      type: "function" as const,
      function: {
        name: t.name,
        description: t.description,
        parameters: sanitizeJsonSchemaForOpenAi(t.inputSchema),
      },
    }));

    const structuredInstruction = `${options.baseInstructions}\n\nCRITICAL OUTPUT CONTRACT:\nOnce you have finished any needed tool calls, return ONLY a single valid JSON object conforming strictly to the following JSON Schema. Do NOT wrap the JSON in Markdown code fences (\`\`\`json) and do NOT output prose outside the JSON object.\nJSON Schema:\n${JSON.stringify(cleanOutputSchema)}`;

    const messages: Record<string, any>[] = [
      { role: "system", content: structuredInstruction },
    ];

    let structuredCapability: OpenAiCompatStructuredMode =
      provider.structuredOutputs ?? "auto";
    let includeReasoningEffort = ["low", "medium", "high"].includes(
      options.effort,
    );
    let toolsEnabled = true;
    let turnOrdinal = 0;

    const callCompletions = async (
      allowTools: boolean,
      deadline: number,
      interactionId: string,
      signal?: AbortSignal,
    ): Promise<any> => {
      const requestId = randomUUID();
      const practiceSearchId = getPracticeSearchId();
      let transientRetries = 0;
      let gatewayFailovers = 0;
      let activeProvider = provider;
      let activeRawModel = parsed.rawModel;
      while (true) {
        throwIfAborted(signal);
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error(
            "Coaching took too long. Your attempt is saved; you can retry.",
          );
        }

        const gateway = getPlatformContext()?.llmGateway;
        const reqCtx: LlmRequestContext = {
          providerId: activeProvider.id,
          modelId: `openai-compat/${activeProvider.id}/${activeRawModel}`,
          rawModel: activeRawModel,
          ...(options.role ? { role: options.role } : {}),
          ...(options.kind ? { kind: options.kind } : {}),
          attemptId: options.attemptId,
          ...(options.rootAttemptId
            ? { rootAttemptId: options.rootAttemptId }
            : {}),
          attemptPrescriptionId: options.attemptPrescriptionId,
          demonstration: options.demonstration,
          practiceSearchId,
          interactionId,
          requestId,
          originalProviderId: provider.id,
          originalRawModel: parsed.rawModel,
          priority: getLlmPriority(),
          effort: options.effort,
        };
        const t0 = Date.now();
        const before = await gateway?.beforeRequest?.(reqCtx, signal);
        let failoverRetry = false;
        let waitRetryMs = 0;
        let downgradeContinue = false;

        try {
          if (
            before?.overrideProviderId &&
            before.overrideProviderId !== activeProvider.id
          ) {
            activeProvider = assertProviderConfiguredForUse(
              getOpenAiCompatProvider(before.overrideProviderId),
              before.overrideProviderId,
            );
          }
          if (before?.overrideRawModel) {
            activeRawModel = before.overrideRawModel;
          }
          reqCtx.providerId = activeProvider.id;
          reqCtx.rawModel = activeRawModel;
          reqCtx.modelId = `openai-compat/${activeProvider.id}/${activeRawModel}`;

          const attemptSecrets = collectProviderSecrets(
            activeProvider,
            before?.extraHeaders,
          );
          const outcome = await withSecretRedactionScope(attemptSecrets, async () => {
            const body: Record<string, any> = {
              model: activeRawModel,
              messages,
            };
            if (includeReasoningEffort) {
              body.reasoning_effort = options.effort;
            }
            const toolsAttached = Boolean(
              allowTools && toolsEnabled && sanitizedTools.length > 0,
            );
            if (toolsAttached) {
              body.tools = sanitizedTools;
              body.tool_choice = "auto";
            }
            if (!toolsAttached) {
              if (
                structuredCapability === "json_schema" ||
                structuredCapability === "auto"
              ) {
                body.response_format = {
                  type: "json_schema",
                  json_schema: {
                    name: "structured_output",
                    strict: false,
                    schema: cleanOutputSchema,
                  },
                };
              } else if (structuredCapability === "json_object") {
                body.response_format = { type: "json_object" };
              }
            } else if (structuredCapability === "json_schema") {
              body.response_format = {
                type: "json_schema",
                json_schema: {
                  name: "structured_output",
                  strict: false,
                  schema: cleanOutputSchema,
                },
              };
            }

            let res: { status: number; ok: boolean; headers: Headers; text: string };
            try {
              res = await fetchProviderHttp(
                activeProvider,
                `${activeProvider.baseUrl}/chat/completions`,
                {
                  method: "POST",
                  headers: buildHeaders(activeProvider, {
                    "Content-Type": "application/json",
                    Accept: "application/json",
                    ...(before?.extraHeaders ?? {}),
                  }),
                  body: JSON.stringify(body),
                },
                remaining,
                signal,
              );
            } catch (fetchErr) {
              if (
                fetchErr instanceof AgentInterruptedError ||
                signal?.aborted
              ) {
                throw fetchErr;
              }
              const msg = normalizeSafeError(fetchErr, {
                retryable: true,
                fallback: "Network request failed.",
              }).message;
              const decision = await gateway?.onUpstreamError?.(reqCtx, {
                message: msg,
                retryable: true,
              });
              if (decision?.action === "retry" && gatewayFailovers < 2) {
                gatewayFailovers++;
                activeProvider = assertProviderConfiguredForUse(
                  getOpenAiCompatProvider(decision.providerId),
                  decision.providerId,
                );
                activeRawModel = decision.rawModel;
                transientRetries = 0;
                failoverRetry = true;
                return { kind: "continue" as const };
              } else if (decision?.action === "abort") {
                throw new Error(
                  normalizeSafeError(decision.reason || msg).message,
                );
              } else {
                throw new Error(msg);
              }
            }

            if (res.ok) {
              let parsedJson: any;
              try {
                parsedJson = JSON.parse(res.text);
              } catch {
                const safeParseErr = normalizeSafeError(res.text, {
                  httpStatus: res.status,
                  fallback: "Malformed JSON response",
                });
                throw new Error(
                  `${activeProvider.name} returned malformed JSON (HTTP ${res.status}: ${safeParseErr.message})`,
                );
              }
              const usageObj = parsedJson?.usage;
              const numOrUndef = (v: unknown) =>
                typeof v === "number" && Number.isFinite(v)
                  ? Math.max(0, Math.round(v))
                  : undefined;
              const inputTokens = numOrUndef(
                usageObj?.prompt_tokens ??
                  usageObj?.input_tokens ??
                  usageObj?.inputTokens,
              );
              const cachedInputTokens = numOrUndef(
                usageObj?.prompt_tokens_details?.cached_tokens ??
                  usageObj?.input_tokens_details?.cached_tokens ??
                  usageObj?.cached_input_tokens ??
                  usageObj?.cachedInputTokens,
              );
              const outputTokens = numOrUndef(
                usageObj?.completion_tokens ??
                  usageObj?.output_tokens ??
                  usageObj?.outputTokens,
              );
              await gateway?.afterResponse?.(reqCtx, {
                ...(inputTokens !== undefined ? { inputTokens } : {}),
                ...(cachedInputTokens !== undefined ? { cachedInputTokens } : {}),
                ...(outputTokens !== undefined ? { outputTokens } : {}),
                durationMs: Date.now() - t0,
              });
              return { kind: "return" as const, value: parsedJson };
            }

            // Downgrade optional OpenAI params on 400/422 compatibility rejections.
            if (res.status === 400 || res.status === 422) {
              const lower = res.text.toLowerCase();
              if (
                toolsAttached &&
                (lower.includes("does not support tools") ||
                  (lower.includes("tool") && lower.includes("not support")))
              ) {
                toolsEnabled = false;
                downgradeContinue = true;
                return { kind: "continue" as const };
              }
              if (
                includeReasoningEffort &&
                (lower.includes("reasoning_effort") ||
                  lower.includes("unknown parameter") ||
                  lower.includes("unrecognized"))
              ) {
                includeReasoningEffort = false;
                downgradeContinue = true;
                return { kind: "continue" as const };
              }
              if (
                body.response_format &&
                (lower.includes("response_format") ||
                  lower.includes("json_schema") ||
                  lower.includes("json_object") ||
                  lower.includes("schema") ||
                  lower.includes("strict"))
              ) {
                if (body.response_format.type === "json_schema") {
                  structuredCapability = "json_object";
                } else {
                  structuredCapability = "prompt";
                }
                downgradeContinue = true;
                return { kind: "continue" as const };
              }
            }

            const retryable = isRetryableHttpFailure(res.status, res.text);
            const sanitizedMsg = `${activeProvider.name} request failed (${sanitizeHttpErrorBody(res.status, res.text)})`;
            const decision = await gateway?.onUpstreamError?.(reqCtx, {
              status: res.status,
              message: sanitizedMsg,
              retryable,
            });
            if (decision?.action === "retry" && gatewayFailovers < 2) {
              gatewayFailovers++;
              activeProvider = assertProviderConfiguredForUse(
                getOpenAiCompatProvider(decision.providerId),
                decision.providerId,
              );
              activeRawModel = decision.rawModel;
              transientRetries = 0;
              failoverRetry = true;
              return { kind: "continue" as const };
            }
            if (decision?.action === "abort") {
              throw new Error(
                normalizeSafeError(decision.reason || sanitizedMsg).message,
              );
            }

            if (retryable && transientRetries < 2) {
              transientRetries++;
              const waitMs = retryAfterMs(res.headers, 1500 * transientRetries);
              if (Date.now() + waitMs < deadline) {
                waitRetryMs = waitMs;
                return { kind: "continue" as const };
              }
            }

            throw new Error(sanitizedMsg);
          });
          if (outcome.kind === "return") return outcome.value;
          continue;
        } finally {
          await before?.release?.();
          if (waitRetryMs > 0) {
            await waitWithSignal(waitRetryMs, signal);
          }
        }
        if (failoverRetry || downgradeContinue || waitRetryMs > 0) {
          continue;
        }
      }
    };

    const promptTurn = async (
      payload: unknown,
      turnOpts: {
        timeoutMs: number;
        signal?: AbortSignal;
        onPreemptRegister?: (cancel: () => void) => void;
        onPreemptCleanup?: () => void;
      },
    ): Promise<{ value: any; searched: boolean }> => {
      throwIfAborted(turnOpts.signal);
      const ordinal = ++turnOrdinal;
      const interactionId = getLlmInteractionId() ?? randomUUID();
      const deadline = Date.now() + turnOpts.timeoutMs;
      const controller = new AbortController();
      let preempted = false;
      const onCallerAbort = () => controller.abort();
      if (turnOpts.signal) {
        if (turnOpts.signal.aborted) {
          throw new AgentInterruptedError("Stopped by user.", true);
        }
        turnOpts.signal.addEventListener("abort", onCallerAbort, { once: true });
      }
      turnOpts.onPreemptRegister?.(() => {
        preempted = true;
        controller.abort();
      });

      const totals: TokenAccumulator = {
        inputTokens: 0,
        cachedInputTokens: 0,
        outputTokens: 0,
        reasoningOutputTokens: 0,
        totalTokens: 0,
      };

      try {
        options.trace?.event("turn.input", {
          ordinal,
          payload,
          effort: options.effort,
          outputSchema: cleanOutputSchema,
        });
        options.trace?.event("turn.started", { ordinal, turnId: sessionId });

        const userText =
          typeof payload === "string" ? payload : JSON.stringify(payload);
        messages.push({ role: "user", content: userText });

        let jsonRepairs = 0;
        const maxJsonRepairs = 2;
        let toolsForcedOff = false;
        let consecutiveNoOpRounds = 0;
        let consecutiveSameToolErrors = 0;
        let lastRoundCallSig = "";
        let lastToolErrorSig = "";
        const effectiveMaxRounds = options.maxToolRounds ?? MAX_TOOL_ROUNDS;
        const roundGuard = new RoundBudgetGuard({
          maxRounds: effectiveMaxRounds,
          deadlineMs: deadline,
        });
        let round = 0;

        const updateLoopBreaker = (
          entries: Array<{
            name: string;
            args: unknown;
            ok: boolean;
            errorMsg?: string;
          }>,
        ): boolean => {
          if (!entries.length) return false;
          const roundSig = entries
            .map((e) => stableToolSignature(e.name, e.args))
            .join("|");
          const allNoOp = entries.every((e) => isNoOpToolCall(e.name, e.args));
          if (allNoOp || (roundSig && roundSig === lastRoundCallSig)) {
            consecutiveNoOpRounds++;
          } else {
            consecutiveNoOpRounds = 0;
          }
          lastRoundCallSig = roundSig;

          const allErrored = entries.every((e) => !e.ok);
          if (allErrored) {
            const errSig = entries
              .map((e) => `${e.name}:${e.errorMsg ?? "err"}`)
              .join("|");
            consecutiveSameToolErrors =
              errSig === lastToolErrorSig ? consecutiveSameToolErrors + 1 : 1;
            lastToolErrorSig = errSig;
          } else {
            consecutiveSameToolErrors = 0;
            lastToolErrorSig = "";
          }

          if (consecutiveNoOpRounds >= 2 || consecutiveSameToolErrors >= 3) {
            const reason =
              consecutiveNoOpRounds >= 2 ? "no-op-loop" : "repeated-error";
            options.trace?.event("tool.stall_breaker", {
              reason,
              round,
              consecutiveNoOpRounds,
              consecutiveSameToolErrors,
            });
            toolsForcedOff = true;
            messages.push({
              role: "user",
              content:
                "Tool loop detected. Stop calling tools now and immediately return ONLY the final valid JSON object matching the required output schema based on the evidence already gathered.",
            });
            return true;
          }
          return false;
        };

        while (true) {
          round++;
          if (round > effectiveMaxRounds + 3) {
            throw new Error(
              `${provider.name} exceeded ${effectiveMaxRounds} tool rounds without returning a final response.`,
            );
          }

          let completion: any;
          try {
            completion = await callCompletions(
              jsonRepairs === 0 && !toolsForcedOff && roundGuard.hasRemainingRound(),
              deadline,
              interactionId,
              controller.signal,
            );
          } catch (err) {
            if (preempted) {
              throw Object.assign(new Error("Background analysis preempted."), {
                traceStatus: "interrupted",
              });
            }
            throw err;
          }

          if (completion?.usage) {
            addUsage(totals, completion.usage);
            options.trace?.event("usage.updated", {
              turnId: sessionId,
              tokenUsage: totals,
            });
            options.trace?.update({ usage: totals });
          }

          const message = completion?.choices?.[0]?.message;
          if (!message || typeof message !== "object") {
            throw new Error(
              `${provider.name} returned no completion choice.`,
            );
          }

          const toolCalls = Array.isArray(message.tool_calls)
            ? message.tool_calls
            : [];
          if (toolCalls.length > 0 && jsonRepairs === 0 && !toolsForcedOff) {
            roundGuard.startNextRound(provider.name);
            const normalizedCalls = toolCalls.map((tc: any, idx: number) => ({
              id:
                typeof tc?.id === "string" && tc.id.trim()
                  ? tc.id
                  : `call_${ordinal}_${round}_${idx}`,
              type: "function",
              function: {
                name: String(tc?.function?.name ?? tc?.name ?? ""),
                arguments:
                  typeof tc?.function?.arguments === "string"
                    ? tc.function.arguments
                    : JSON.stringify(tc?.function?.arguments ?? {}),
              },
            }));

            messages.push({
              role: "assistant",
              content: extractMessageText(message.content) || null,
              tool_calls: normalizedCalls,
            });

            const dispatched = await dispatchToolBatch({
              calls: normalizedCalls.map((tc: any) => ({
                id: tc.id,
                name: tc.function.name,
                rawArguments: tc.function.arguments,
              })),
              round,
              handleTool: options.handleTool,
              modeOverrides: options.toolExecutionModes,
              signal: turnOpts.signal,
              trace: options.trace,
            });

            const roundEntries = dispatched.entries.map((e) => ({
              name: e.toolName,
              args: e.parsedArgs,
              ok: e.ok,
              errorMsg: e.ok
                ? undefined
                : String((e.data as any)?.error ?? e.serializedContent),
            }));

            for (const entry of dispatched.entries) {
              messages.push({
                role: "tool",
                tool_call_id: entry.callId,
                content: entry.serializedContent,
              });
            }
            updateLoopBreaker(roundEntries);
            if (!toolsForcedOff && !roundGuard.hasRemainingRound()) {
              toolsForcedOff = true;
              messages.push({
                role: "user",
                content:
                  "Tool budget reached. Stop calling tools now and immediately return ONLY the final valid JSON object matching the required output schema based on the evidence already gathered.",
              });
            }
            continue;
          }

          const rawText = extractMessageText(message.content);
          messages.push({ role: "assistant", content: rawText });
          const cleanedText = stripThinkTags(rawText);
          options.trace?.event("message.completed", {
            ordinal,
            turnId: sessionId,
            text: cleanedText,
          });

          try {
            let value = extractStructuredJson(cleanedText);
            if (typeof value === "string") {
              try {
                const unwrapped = JSON.parse(value.trim());
                if (unwrapped && typeof unwrapped === "object") {
                  value = unwrapped;
                }
              } catch {}
            }

            if (
              jsonRepairs === 0 &&
              !toolsForcedOff &&
              toolsEnabled &&
              sanitizedTools.length > 0 &&
              value &&
              typeof value === "object" &&
              !Array.isArray(value) &&
              typeof (value as any).name === "string" &&
              sanitizedTools.some((t) => t.function.name === (value as any).name) &&
              ((value as any).args !== undefined ||
                (value as any).arguments !== undefined) &&
              !("message" in value) &&
              !("status" in value) &&
              !("evaluation" in value) &&
              !("ok" in value) &&
              !("issues" in value)
            ) {
              const toolName = String((value as any).name);
              const rawArgs = (value as any).args ?? (value as any).arguments;
              let parsedArgs: unknown = {};
              let argError: string | undefined;
              if (typeof rawArgs === "string") {
                try {
                  parsedArgs = rawArgs.trim() ? JSON.parse(rawArgs) : {};
                } catch (e) {
                  argError = `Invalid JSON arguments for ${toolName}: ${String(e)}`;
                }
              } else if (rawArgs !== undefined && rawArgs !== null) {
                parsedArgs = rawArgs;
              }
              const callId = `inline_${ordinal}_${round}`;
              const startedAt = Date.now();
              options.trace?.event("tool.started", {
                callId,
                tool: toolName,
                input: argError
                  ? rawArgs
                  : projectToolTraceArgs(toolName, parsedArgs),
              });
              const result = argError
                ? { ok: false, data: { error: argError } }
                : await options.handleTool(toolName, parsedArgs);
              options.trace?.event("tool.completed", {
                callId,
                tool: toolName,
                ok: result.ok,
                durationMs: Date.now() - startedAt,
              });
              messages.push({
                role: "user",
                content: `Tool \`${toolName}\` result:\n${JSON.stringify(result.data)}\n\nContinue and return ONLY the final JSON object matching the required output schema when finished.`,
              });
              updateLoopBreaker([
                {
                  name: toolName,
                  args: argError ? rawArgs : parsedArgs,
                  ok: result.ok,
                  errorMsg: result.ok
                    ? undefined
                    : String((result.data as any)?.error ?? JSON.stringify(result.data)),
                },
              ]);
              continue;
            }

            options.trace?.event("turn.completed", {
              ordinal,
              rounds: round,
              usage: totals,
              output: value,
            });
            return { value, searched: false };
          } catch (parseErr) {
            const errMsg =
              parseErr instanceof Error ? parseErr.message : String(parseErr);
            if (jsonRepairs < maxJsonRepairs) {
              jsonRepairs++;
              toolsForcedOff = true;
              const posMatch = /position\s+(\d+)/i.exec(errMsg);
              const snippet = posMatch
                ? cleanedText.slice(
                    Math.max(0, Number(posMatch[1]) - 60),
                    Math.min(cleanedText.length, Number(posMatch[1]) + 60),
                  )
                : "";
              messages.push({
                role: "user",
                content:
                  `Your previous response was not valid JSON (${errMsg}${snippet ? ` near ${JSON.stringify(snippet)}` : ""}). Fix the JSON syntax error and reply with ONLY the complete valid JSON object matching the required schema—no markdown fences, no commentary.`,
              });
              continue;
            }
            throw new Error(
              `${provider.name} returned invalid JSON: ${errMsg}`,
            );
          }
        }
      } finally {
        turnOpts.onPreemptCleanup?.();
        if (turnOpts.signal) {
          turnOpts.signal.removeEventListener("abort", onCallerAbort);
        }
      }
    };

    return {
      sessionId,
      resolvedModel: parsed.canonicalId,
      promptTurn,
      dispose: () => {},
    };
  }

  /**
   * Plain-text multi-step REPL session for the Stage-C Python SDK pilot.
   * Deliberately omits `tools`, `tool_choice`, and `response_format` so HTTP
   * models emit pure fenced ```python``` blocks and plain Markdown prose.
   */
  async openTextReplSession(options: {
    modelId: string;
    effort: string;
    baseInstructions: string;
    trace?: AgentTrace;
  }): Promise<{
    sessionId: string;
    resolvedModel: string;
    sendMessage: (
      userText: string,
      turnOpts: { timeoutMs: number; signal?: AbortSignal },
    ) => Promise<{ text: string; rawText: string; usage: TokenAccumulator }>;
    dispose: () => void;
  }> {
    const parsed = parseOpenAiCompatModelId(options.modelId);
    if (!parsed) {
      throw new Error(
        `Not an OpenAI-compatible model identifier: ${options.modelId}`,
      );
    }
    const provider = assertProviderConfiguredForUse(
      getOpenAiCompatProvider(parsed.providerId),
      parsed.providerId,
    );

    const sessionId = `oai-repl-${randomUUID()}`;
    const messages: Record<string, any>[] = [
      { role: "system", content: options.baseInstructions },
    ];
    let includeReasoningEffort = ["low", "medium", "high"].includes(
      options.effort,
    );
    let stepOrdinal = 0;
    const totals: TokenAccumulator = {
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningOutputTokens: 0,
      totalTokens: 0,
    };

    const sendMessage = async (
      userText: string,
      turnOpts: { timeoutMs: number; signal?: AbortSignal },
    ): Promise<{ text: string; rawText: string; usage: TokenAccumulator }> => {
      throwIfAborted(turnOpts.signal);
      const ordinal = ++stepOrdinal;
      const deadline = Date.now() + turnOpts.timeoutMs;
      const strippedUserText = stripVerbatimProblemContentDeep(userText);
      const safeUserPayload =
        typeof strippedUserText === "string"
          ? strippedUserText.slice(0, 12_000)
          : strippedUserText;
      options.trace?.event("turn.input", {
        ordinal,
        payload: safeUserPayload,
        charLength: userText.length,
        effort: options.effort,
      });
      options.trace?.event("turn.started", { ordinal, turnId: sessionId });
      messages.push({ role: "user", content: userText });

      let transientRetries = 0;
      let completion: any;
      while (true) {
        throwIfAborted(turnOpts.signal);
        const remaining = deadline - Date.now();
        if (remaining <= 0) {
          throw new Error(
            "Coaching took too long. Your attempt is saved; you can retry.",
          );
        }
        const body: Record<string, any> = {
          model: parsed.rawModel,
          messages,
        };
        if (includeReasoningEffort) {
          body.reasoning_effort = options.effort;
        }
        const res = await withSecretRedactionScope(
          collectProviderSecrets(provider),
          () =>
            fetchProviderHttp(
              provider,
              `${provider.baseUrl}/chat/completions`,
              {
                method: "POST",
                headers: buildHeaders(provider, {
                  "Content-Type": "application/json",
                  Accept: "application/json",
                }),
                body: JSON.stringify(body),
              },
              remaining,
              turnOpts.signal,
            ),
        );
        if (res.ok) {
          try {
            completion = JSON.parse(res.text);
          } catch {
            const safeParseErr = normalizeSafeError(res.text, {
              httpStatus: res.status,
              fallback: "Malformed JSON response",
            });
            throw new Error(
              `${provider.name} returned malformed JSON (HTTP ${res.status}: ${safeParseErr.message})`,
            );
          }
          break;
        }
        if (
          (res.status === 400 || res.status === 422) &&
          includeReasoningEffort
        ) {
          const lower = res.text.toLowerCase();
          if (
            lower.includes("reasoning_effort") ||
            lower.includes("unknown parameter") ||
            lower.includes("unrecognized")
          ) {
            includeReasoningEffort = false;
            continue;
          }
        }
        if (
          isRetryableHttpFailure(res.status, res.text) &&
          transientRetries < 3
        ) {
          transientRetries++;
          const waitMs = retryAfterMs(
            res.headers,
            2000 * 2 ** (transientRetries - 1),
          );
          if (Date.now() + waitMs < deadline) {
            await waitWithSignal(waitMs, turnOpts.signal);
            continue;
          }
        }
        throw new Error(
          `${provider.name} request failed (${sanitizeHttpErrorBody(res.status, res.text)})`,
        );
      }

      if (completion?.usage) {
        addUsage(totals, completion.usage);
        options.trace?.event("usage.updated", {
          turnId: sessionId,
          tokenUsage: totals,
        });
        options.trace?.update({ usage: totals });
      }
      const choice = completion?.choices?.[0];
      const msg = choice?.message;
      if (!msg || typeof msg !== "object") {
        throw new Error(`${provider.name} returned no completion choice.`);
      }
      const finishReason =
        typeof choice?.finish_reason === "string" ? choice.finish_reason : null;
      const toolCalls = Array.isArray(msg.tool_calls) ? msg.tool_calls : [];
      const rawText = extractMessageText(msg.content);
      let text = stripThinkTags(rawText);
      // Defensive fallback if an upstream model emitted a run_notebook tool_call despite tools being omitted.
      if (!text.trim() && toolCalls.length > 0) {
        const synthesizedBlocks: string[] = [];
        for (const tc of toolCalls) {
          const argRaw = tc?.function?.arguments;
          let codeStr = "";
          if (typeof argRaw === "string") {
            try {
              const parsedArgs = JSON.parse(argRaw);
              if (typeof parsedArgs?.code === "string" && parsedArgs.code.trim()) {
                codeStr = parsedArgs.code.trim();
              }
            } catch {}
          } else if (
            argRaw &&
            typeof argRaw === "object" &&
            typeof (argRaw as any).code === "string"
          ) {
            codeStr = String((argRaw as any).code).trim();
          }
          if (codeStr) {
            synthesizedBlocks.push(`\`\`\`python\n${codeStr}\n\`\`\``);
          }
        }
        if (synthesizedBlocks.length > 0) {
          text = synthesizedBlocks.join("\n\n");
        }
      }
      messages.push({ role: "assistant", content: text || rawText });
      options.trace?.event("message.completed", {
        ordinal,
        turnId: sessionId,
        text,
      });
      options.trace?.event("turn.completed", {
        ordinal,
        usage: totals,
        textLength: text.length,
        finishReason,
        toolCallsCount: toolCalls.length,
      });
      return { text, rawText: text || rawText, usage: { ...totals } };
    };

    return {
      sessionId,
      resolvedModel: parsed.canonicalId,
      sendMessage,
      dispose: () => {},
    };
  }
}
