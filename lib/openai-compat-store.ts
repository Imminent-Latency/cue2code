import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import { c2cEnv } from "./env.mjs";
import { getPlatformContext } from "./platform/context";

export type OpenAiCompatStructuredMode =
  | "auto"
  | "json_schema"
  | "json_object"
  | "prompt";

export const openAiCompatStructuredModeSchema = z.enum([
  "auto",
  "json_schema",
  "json_object",
  "prompt",
]);

const providerIdSchema = z
  .string()
  .trim()
  .regex(/^[a-z0-9][a-z0-9_-]{0,47}$/, {
    message:
      "Provider id must be lowercase alphanumeric with hyphens/underscores (1–48 chars).",
  });

const envVarNameSchema = z
  .string()
  .trim()
  .regex(/^[A-Z][A-Z0-9_]{0,63}$/, {
    message: "Environment variable name must be uppercase letters, digits, or _.",
  });

export const openAiCompatBaseUrlSchema = z
  .string()
  .trim()
  .url({ message: "Base URL must be a valid http:// or https:// URL." })
  .refine(
    (value) => {
      try {
        const u = new URL(value);
        return u.protocol === "http:" || u.protocol === "https:";
      } catch {
        return false;
      }
    },
    { message: "Base URL must start with http:// or https://." },
  )
  .transform((value) => value.replace(/\/+$/, ""));

export const openAiCompatProviderRecordSchema = z
  .object({
    id: providerIdSchema,
    name: z.string().trim().min(1).max(80),
    baseUrl: openAiCompatBaseUrlSchema,
    apiKey: z.string().trim().max(512).optional(),
    apiKeyEnv: envVarNameSchema.optional(),
    enabled: z.boolean(),
    models: z.array(z.string().trim().min(1).max(160)).max(200).optional(),
    headers: z.record(z.string().trim().min(1), z.string().max(512)).optional(),
    structuredOutputs: openAiCompatStructuredModeSchema.optional(),
  })
  .strict();

export type OpenAiCompatProviderRecord = z.infer<
  typeof openAiCompatProviderRecordSchema
>;

export const openAiCompatProviderInputSchema = z
  .object({
    id: providerIdSchema,
    name: z.string().trim().min(1).max(80),
    baseUrl: openAiCompatBaseUrlSchema,
    apiKey: z.string().trim().max(512).optional(),
    clearApiKey: z.boolean().optional(),
    apiKeyEnv: envVarNameSchema.optional(),
    enabled: z.boolean(),
    models: z.array(z.string().trim().min(1).max(160)).max(200).optional(),
    headers: z.record(z.string().trim().min(1), z.string().max(512)).optional(),
    structuredOutputs: openAiCompatStructuredModeSchema.optional(),
  })
  .strict();

export type OpenAiCompatProviderInput = z.infer<
  typeof openAiCompatProviderInputSchema
>;

const providersFileSchema = z
  .object({
    version: z.literal(1),
    providers: z.array(openAiCompatProviderRecordSchema),
  })
  .strict();

export type ResolvedOpenAiCompatProvider = OpenAiCompatProviderRecord & {
  builtIn: boolean;
  apiKeyRequired: boolean;
  supportsOllamaTagsFallback: boolean;
  requiresExtension: boolean;
  resolvedApiKey: string | undefined;
  apiKeySource: "saved" | "env" | "none";
  defaultHeaders: Record<string, string>;
};

export type PublicOpenAiCompatProvider = {
  id: string;
  name: string;
  baseUrl: string;
  enabled: boolean;
  builtIn: boolean;
  apiKeyRequired: boolean;
  supportsOllamaTagsFallback: boolean;
  requiresExtension: boolean;
  hasApiKey: boolean;
  apiKeySource: "saved" | "env" | "none";
  apiKeyPreview: string | null;
  envVarName?: string;
  models: string[];
  structuredOutputs: OpenAiCompatStructuredMode;
};

export function isLocalhostBaseUrl(baseUrl: string): boolean {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]"
    );
  } catch {
    return false;
  }
}

type BuiltInPresetSpec = {
  id: "ollama-cloud" | "openrouter" | "ollama-local";
  name: string;
  defaultBaseUrl: () => string;
  apiKeyEnv?: string;
  apiKeyRequired: boolean;
  supportsOllamaTagsFallback: boolean;
  defaultEnabled: (hasEnvKey: boolean) => boolean;
  defaultHeaders: Record<string, string>;
};

function normalizeOllamaLocalBaseUrl(host?: string): string {
  const raw = (host ?? "").trim();
  if (!raw) return "http://127.0.0.1:11434/v1";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  const trimmed = withScheme.replace(/\/+$/, "");
  if (trimmed.endsWith("/v1")) return trimmed;
  return `${trimmed}/v1`;
}

const BUILTIN_PRESETS: BuiltInPresetSpec[] = [
  {
    id: "ollama-cloud",
    name: "Ollama Cloud",
    defaultBaseUrl: () =>
      (process.env.OLLAMA_CLOUD_BASE_URL || "https://ollama.com/v1").replace(
        /\/+$/,
        "",
      ),
    apiKeyEnv: "OLLAMA_API_KEY",
    apiKeyRequired: true,
    supportsOllamaTagsFallback: true,
    defaultEnabled: (hasEnvKey) => hasEnvKey,
    defaultHeaders: {},
  },
  {
    id: "openrouter",
    name: "OpenRouter",
    defaultBaseUrl: () =>
      (process.env.OPENROUTER_BASE_URL || "https://openrouter.ai/api/v1").replace(
        /\/+$/,
        "",
      ),
    apiKeyEnv: "OPENROUTER_API_KEY",
    apiKeyRequired: true,
    supportsOllamaTagsFallback: false,
    defaultEnabled: (hasEnvKey) => hasEnvKey,
    defaultHeaders: {
      "HTTP-Referer": "http://127.0.0.1:4318",
      "X-Title": "Cue2Code",
    },
  },
  {
    id: "ollama-local",
    name: "Ollama (Local)",
    defaultBaseUrl: () => normalizeOllamaLocalBaseUrl(process.env.OLLAMA_HOST),
    apiKeyRequired: false,
    supportsOllamaTagsFallback: true,
    defaultEnabled: () => process.env.OLLAMA_LOCAL_ENABLED === "1",
    defaultHeaders: {},
  },
];

export function providersStoreFile(): string {
  return (
    c2cEnv("OPENAI_PROVIDERS_FILE") ||
    path.join(process.cwd(), ".local", "openai-providers.json")
  );
}

function readSavedProviderRecords(
  file = providersStoreFile(),
): OpenAiCompatProviderRecord[] {
  try {
    const raw = JSON.parse(readFileSync(/*turbopackIgnore: true*/ file, "utf8"));
    return providersFileSchema.parse(raw).providers;
  } catch (e) {
    if ((e as NodeJS.ErrnoException)?.code === "ENOENT") return [];
    throw new Error(
      "Saved OpenAI-compatible provider config could not be read.",
    );
  }
}

function writeSavedProviderRecords(
  records: OpenAiCompatProviderRecord[],
  file = providersStoreFile(),
) {
  mkdirSync(path.dirname(file), { recursive: true });
  const temp = `${file}.${randomUUID()}.tmp`;
  writeFileSync(
    temp,
    JSON.stringify({ version: 1, providers: records }, null, 2) + "\n",
    { mode: 0o600 },
  );
  renameSync(temp, file);
}

function readEnvValue(varName?: string): string | undefined {
  if (!varName) return undefined;
  const val = process.env[varName]?.trim();
  return val || undefined;
}

function envCustomProviderRecord(): OpenAiCompatProviderRecord | undefined {
  const baseUrlRaw = process.env.OPENAI_COMPAT_BASE_URL?.trim();
  if (!baseUrlRaw) return undefined;
  const idRaw = (process.env.OPENAI_COMPAT_PROVIDER_ID || "custom-env").trim();
  const idParsed = providerIdSchema.safeParse(idRaw);
  const urlParsed = openAiCompatBaseUrlSchema.safeParse(baseUrlRaw);
  if (!idParsed.success || !urlParsed.success) return undefined;
  const models = (process.env.OPENAI_COMPAT_MODELS || "")
    .split(",")
    .map((m) => m.trim())
    .filter(Boolean);
  const apiKey = process.env.OPENAI_COMPAT_API_KEY?.trim() || undefined;
  return {
    id: idParsed.data,
    name: (process.env.OPENAI_COMPAT_NAME || "OpenAI-Compatible").trim(),
    baseUrl: urlParsed.data,
    ...(apiKey ? { apiKey } : {}),
    enabled: true,
    ...(models.length ? { models } : {}),
    structuredOutputs: "auto",
  };
}

function resolveKeyDetails(
  savedKey?: string,
  envKey?: string,
): { resolvedApiKey: string | undefined; apiKeySource: "saved" | "env" | "none" } {
  const trimmedSaved = savedKey?.trim() || undefined;
  if (trimmedSaved) {
    return { resolvedApiKey: trimmedSaved, apiKeySource: "saved" };
  }
  const trimmedEnv = envKey?.trim() || undefined;
  if (trimmedEnv) {
    return { resolvedApiKey: trimmedEnv, apiKeySource: "env" };
  }
  return { resolvedApiKey: undefined, apiKeySource: "none" };
}

function sanitizeModelList(models?: string[]): string[] | undefined {
  if (!models?.length) return undefined;
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const m of models) {
    const trimmed = m.trim();
    if (!trimmed || seen.has(trimmed)) continue;
    seen.add(trimmed);
    clean.push(trimmed);
  }
  return clean.length ? clean : undefined;
}

export function readOpenAiCompatProviders(
  file?: string,
): ResolvedOpenAiCompatProvider[] {
  if (file === undefined) {
    const custom = getPlatformContext()?.readOpenAiCompatProviders;
    if (custom) return custom();
  }
  const savedList = readSavedProviderRecords(file ?? providersStoreFile());
  const savedById = new Map(savedList.map((p) => [p.id, p]));
  const result: ResolvedOpenAiCompatProvider[] = [];
  const handled = new Set<string>();

  for (const spec of BUILTIN_PRESETS) {
    handled.add(spec.id);
    const saved = savedById.get(spec.id);
    const envVarName = saved?.apiKeyEnv ?? spec.apiKeyEnv;
    const envKey = readEnvValue(envVarName);
    const { resolvedApiKey, apiKeySource } = resolveKeyDetails(
      saved?.apiKey,
      envKey,
    );
    const defaultUrl = spec.defaultBaseUrl();
    const resolvedBaseUrl = saved?.baseUrl ?? defaultUrl;
    result.push({
      id: spec.id,
      name: saved?.name ?? spec.name,
      baseUrl: resolvedBaseUrl,
      ...(saved?.apiKey ? { apiKey: saved.apiKey } : {}),
      ...(envVarName ? { apiKeyEnv: envVarName } : {}),
      enabled:
        saved !== undefined
          ? saved.enabled
          : spec.defaultEnabled(Boolean(envKey)),
      ...(saved?.models?.length ? { models: saved.models } : {}),
      ...(saved?.headers ? { headers: saved.headers } : {}),
      structuredOutputs: saved?.structuredOutputs ?? "auto",
      builtIn: true,
      apiKeyRequired: spec.apiKeyRequired,
      supportsOllamaTagsFallback: spec.supportsOllamaTagsFallback,
      requiresExtension: isLocalhostBaseUrl(resolvedBaseUrl),
      resolvedApiKey,
      apiKeySource,
      defaultHeaders: { ...spec.defaultHeaders },
    });
  }

  const envCustom = envCustomProviderRecord();
  if (envCustom && !handled.has(envCustom.id) && !savedById.has(envCustom.id)) {
    handled.add(envCustom.id);
    const { resolvedApiKey, apiKeySource } = resolveKeyDetails(
      undefined,
      envCustom.apiKey,
    );
    result.push({
      ...envCustom,
      apiKey: undefined,
      builtIn: false,
      apiKeyRequired: Boolean(resolvedApiKey),
      supportsOllamaTagsFallback: false,
      requiresExtension: isLocalhostBaseUrl(envCustom.baseUrl),
      resolvedApiKey,
      apiKeySource,
      defaultHeaders: {},
    });
  }

  for (const saved of savedList) {
    if (handled.has(saved.id)) continue;
    handled.add(saved.id);
    const envKey = readEnvValue(saved.apiKeyEnv);
    const { resolvedApiKey, apiKeySource } = resolveKeyDetails(
      saved.apiKey,
      envKey,
    );
    result.push({
      ...saved,
      structuredOutputs: saved.structuredOutputs ?? "auto",
      builtIn: false,
      apiKeyRequired: false,
      supportsOllamaTagsFallback: false,
      requiresExtension: isLocalhostBaseUrl(saved.baseUrl),
      resolvedApiKey,
      apiKeySource,
      defaultHeaders: {},
    });
  }

  return result;
}

export function getOpenAiCompatProvider(
  id: string,
  file?: string,
): ResolvedOpenAiCompatProvider | undefined {
  const internal = file === undefined ? getPlatformContext()?.resolveInternalProvider?.(id) : undefined;
  return internal ?? readOpenAiCompatProviders(file).find((p) => p.id === id);
}

export function maskSecretPreview(secret?: string): string | null {
  const val = secret?.trim();
  if (!val) return null;
  if (val.length >= 8) return `••••${val.slice(-4)}`;
  return "••••";
}

export function toPublicOpenAiCompatProvider(
  provider: ResolvedOpenAiCompatProvider,
): PublicOpenAiCompatProvider {
  return {
    id: provider.id,
    name: provider.name,
    baseUrl: provider.baseUrl,
    enabled: provider.enabled,
    builtIn: provider.builtIn,
    apiKeyRequired: provider.apiKeyRequired,
    supportsOllamaTagsFallback: provider.supportsOllamaTagsFallback,
    requiresExtension:
      provider.requiresExtension ?? isLocalhostBaseUrl(provider.baseUrl),
    hasApiKey: Boolean(provider.resolvedApiKey),
    apiKeySource: provider.apiKeySource,
    apiKeyPreview: maskSecretPreview(provider.resolvedApiKey),
    ...(provider.apiKeyEnv ? { envVarName: provider.apiKeyEnv } : {}),
    models: [...(provider.models ?? [])],
    structuredOutputs: provider.structuredOutputs ?? "auto",
  };
}

export function upsertOpenAiCompatProvider(
  input: unknown,
  file = providersStoreFile(),
): ResolvedOpenAiCompatProvider {
  const parsed = openAiCompatProviderInputSchema.parse(input);
  const existingList = readSavedProviderRecords(file);
  const existing = existingList.find((p) => p.id === parsed.id);
  const nextApiKey = parsed.clearApiKey
    ? undefined
    : parsed.apiKey !== undefined && parsed.apiKey.length > 0
      ? parsed.apiKey
      : existing?.apiKey;
  const models = sanitizeModelList(parsed.models);
  const record: OpenAiCompatProviderRecord = openAiCompatProviderRecordSchema.parse(
    {
      id: parsed.id,
      name: parsed.name,
      baseUrl: parsed.baseUrl,
      ...(nextApiKey ? { apiKey: nextApiKey } : {}),
      ...(parsed.apiKeyEnv
        ? { apiKeyEnv: parsed.apiKeyEnv }
        : existing?.apiKeyEnv
          ? { apiKeyEnv: existing.apiKeyEnv }
          : {}),
      enabled: parsed.enabled,
      ...(models ? { models } : {}),
      ...(parsed.headers && Object.keys(parsed.headers).length
        ? { headers: parsed.headers }
        : existing?.headers
          ? { headers: existing.headers }
          : {}),
      structuredOutputs: parsed.structuredOutputs ?? existing?.structuredOutputs ?? "auto",
    },
  );
  const filtered = existingList.filter((p) => p.id !== record.id);
  filtered.push(record);
  writeSavedProviderRecords(filtered, file);
  return getOpenAiCompatProvider(record.id, file)!;
}

export function deleteOpenAiCompatProvider(
  id: string,
  file = providersStoreFile(),
): boolean {
  const existingList = readSavedProviderRecords(file);
  const filtered = existingList.filter((p) => p.id !== id);
  if (filtered.length === existingList.length) return false;
  writeSavedProviderRecords(filtered, file);
  return true;
}

export function normalizeOpenAiCompatModelId(modelId: string): string {
  const trimmed = modelId.trim();
  if (!trimmed) return trimmed;
  if (trimmed.startsWith("ollama/")) {
    const raw = trimmed.slice("ollama/".length).trim();
    return raw ? `openai-compat/ollama-cloud/${raw}` : trimmed;
  }
  if (trimmed.startsWith("ollama-cloud/")) {
    const raw = trimmed.slice("ollama-cloud/".length).trim();
    return raw ? `openai-compat/ollama-cloud/${raw}` : trimmed;
  }
  if (trimmed.startsWith("ollama-local/")) {
    const raw = trimmed.slice("ollama-local/".length).trim();
    return raw ? `openai-compat/ollama-local/${raw}` : trimmed;
  }
  if (trimmed.startsWith("openrouter/")) {
    const raw = trimmed.slice("openrouter/".length).trim();
    return raw ? `openai-compat/openrouter/${raw}` : trimmed;
  }
  return trimmed;
}

export function parseOpenAiCompatModelId(modelId: string): {
  providerId: string;
  rawModel: string;
  canonicalId: string;
} | null {
  const canonicalId = normalizeOpenAiCompatModelId(modelId);
  const prefix = "openai-compat/";
  if (!canonicalId.startsWith(prefix)) return null;
  const rest = canonicalId.slice(prefix.length);
  const slash = rest.indexOf("/");
  if (slash <= 0) return null;
  const providerId = rest.slice(0, slash).trim();
  const rawModel = rest.slice(slash + 1).trim();
  if (!providerId || !rawModel) return null;
  if (!providerIdSchema.safeParse(providerId).success) return null;
  return {
    providerId,
    rawModel,
    canonicalId: `${prefix}${providerId}/${rawModel}`,
  };
}

export function isOpenAiCompatModelId(modelId: string): boolean {
  return parseOpenAiCompatModelId(modelId) !== null;
}
