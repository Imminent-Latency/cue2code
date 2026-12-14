import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";

const shared = globalThis as typeof globalThis & {
  __c2cSecretScope?: AsyncLocalStorage<Set<string>>;
  __c2cProcessSecrets?: Set<string>;
  __c2cEnvSeeded?: boolean;
};

const secretScope = (shared.__c2cSecretScope ??= new AsyncLocalStorage<Set<string>>());
const processSecrets = (shared.__c2cProcessSecrets ??= new Set<string>());

const MIN_SECRET_LENGTH = 8;
const TRIVIAL_SECRET_VALUES = new Set([
  "true",
  "false",
  "null",
  "undefined",
  "localhost",
  "development",
  "production",
  "test",
  "practice",
]);

function addSecretVariants(target: Set<string>, raw: string): void {
  const trimmed = raw.trim();
  if (trimmed.length < MIN_SECRET_LENGTH) return;
  if (TRIVIAL_SECRET_VALUES.has(trimmed.toLowerCase())) return;
  if (/^\d+$/.test(trimmed)) return;

  target.add(trimmed);
  const encoded = encodeURIComponent(trimmed);
  if (encoded !== trimmed && encoded.length >= MIN_SECRET_LENGTH) {
    target.add(encoded);
  }

  // Register alignment-invariant base64 substrings across all 3 octet offsets.
  const buf = Buffer.from(trimmed, "utf8");
  for (const prefixLen of [0, 1, 2] as const) {
    const padded = prefixLen === 0 ? buf : Buffer.concat([Buffer.alloc(prefixLen, 0), buf]);
    const fullGroupsBytes = Math.floor(padded.length / 3) * 3;
    if (fullGroupsBytes < 3) continue;
    const b64 = padded.subarray(0, fullGroupsBytes).toString("base64");
    const startChar = prefixLen === 0 ? 0 : prefixLen === 1 ? 2 : 3;
    const slice = b64.slice(startChar);
    if (slice.length >= MIN_SECRET_LENGTH) {
      target.add(slice);
      const urlSlice = slice.replace(/\+/g, "-").replace(/\//g, "_");
      if (urlSlice !== slice) target.add(urlSlice);
    }
  }
}

function ensureEnvSecretsSeeded(): void {
  if (shared.__c2cEnvSeeded) return;
  shared.__c2cEnvSeeded = true;
  for (const [k, v] of Object.entries(process.env)) {
    if (!v) continue;
    if (/(?:_KEY|_TOKEN|_SECRET|_PASSWORD|SIGNING|PRIVATE_KEY)$/i.test(k)) {
      addSecretVariants(processSecrets, v);
    }
  }
}

/** Register long-lived runtime secrets (such as provider env keys or host signing secrets). */
export function registerProcessSecrets(secrets: Iterable<string | null | undefined>): void {
  ensureEnvSecretsSeeded();
  for (const s of secrets) {
    if (typeof s === "string") addSecretVariants(processSecrets, s);
  }
}

/** Collect all currently active literal secret needles (process baseline + request scope). */
export function activeLiteralSecrets(): string[] {
  ensureEnvSecretsSeeded();
  const scoped = secretScope.getStore();
  if (!scoped || scoped.size === 0) return [...processSecrets];
  const combined = new Set(processSecrets);
  for (const s of scoped) combined.add(s);
  return [...combined];
}

/** Run `fn` with additional literal secrets scrubbed from all traces and durable errors. */
export function withSecretRedactionScope<T>(
  secrets: Iterable<string | null | undefined>,
  fn: () => T,
): T {
  const next = new Set(secretScope.getStore() ?? []);
  for (const s of secrets) {
    if (typeof s === "string") addSecretVariants(next, s);
  }
  if (next.size === 0) return fn();
  return secretScope.run(next, fn);
}

/** Replace any registered literal secret needles inside `text`. */
export function scrubLiteralSecrets(text: string): string {
  const needles = activeLiteralSecrets();
  if (needles.length === 0 || !text) return text;
  let out = text;
  // Sort longest first so a shorter base64 slice does not split a longer raw needle.
  needles.sort((a, b) => b.length - a.length);
  for (const needle of needles) {
    if (out.includes(needle)) {
      out = out.split(needle).join("[REDACTED]");
    }
  }
  return out;
}

const HEADER_SECRET_KEY_RE =
  /^(?:authorization|proxy-authorization|x-api-key|x-csrftoken|x-csrf-token|x-xsrf-token|x-auth-token|x-session-token|cookie|set-cookie|password|secret|private[-_]?key|api[-_]?key|access[-_]?token|refresh[-_]?token|id[-_]?token|session[-_]?token|auth[-_]?token|credentials|LEETCODE_SESSION|csrftoken)$/i;

const UNPARSED_JSON_SECRET_RE =
  /("(?:api[_-]?key|access[_-]?token|refresh[_-]?token|id[_-]?token|session[_-]?token|auth[_-]?token|authorization|proxy-authorization|cookie|set-cookie|x-api-key|x-csrftoken|x-csrf-token|x-xsrf-token|password|secret|credentials)"\s*:\s*")([^"\n]{4,})("?)/gi;

export function redactStringPatterns(value: string): string {
  let out = scrubLiteralSecrets(value);
  out = out
    .replace(/\b(Bearer|Basic|Digest|Token)\s+[^\s"',;]+/gi, "$1 [REDACTED]")
    .replace(/\bsk-[a-zA-Z0-9_-]{12,}/g, "[REDACTED]")
    .replace(/\bAIza[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
    .replace(/\bgsk_[0-9A-Za-z_-]{20,}/g, "[REDACTED]")
    .replace(/\bcsk-[0-9A-Za-z_-]{16,}/g, "[REDACTED]")
    .replace(/\bgh[pousr]_[0-9A-Za-z_]{20,}/g, "[REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, "[REDACTED]")
    .replace(
      /-----BEGIN [^-]*PRIVATE KEY-----[\s\S]*?-----END [^-]*PRIVATE KEY-----/g,
      "[REDACTED]",
    )
    .replace(
      /((?:(?:__Secure-|__Host-)?[A-Za-z0-9._-]*session[_-]?token|LEETCODE_SESSION|csrftoken|x-csrf-?token|api[_-]?key|access[_-]?token|refresh[_-]?token|authorization|password)\s*[=:]\s*)(?!(?:Bearer|Basic|Digest|Token)\b)[^\s;,"'}]+/gi,
      "$1[REDACTED]",
    )
    .replace(UNPARSED_JSON_SECRET_RE, "$1[REDACTED]$3");
  return out;
}

/**
 * Redact credentials, cookies, tokens, and registered literal secrets recursively
 * from arbitrary trace, diagnostic, and error values.
 */
export function redact(value: unknown, depth = 0): any {
  if (depth > 32) {
    return { omitted: true, reason: "depth-limit" };
  }
  if (typeof value === "string") {
    if (/^\s*[\[{]/.test(value) && value.length <= 2 * 1024 * 1024) {
      try {
        const parsed = JSON.parse(value);
        const cleaned = redact(parsed, depth + 1);
        const clean = JSON.stringify(cleaned);
        if (clean !== JSON.stringify(parsed)) return clean;
      } catch {
        /* Fall through to pattern/literal scrubbing on unparseable JSON fragments. */
      }
    }
    return redactStringPatterns(value);
  }
  if (Array.isArray(value)) return value.map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    if (value instanceof Date) return value.toISOString();
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      return { omitted: true, reason: "non-plain-value" };
    }
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        HEADER_SECRET_KEY_RE.test(k) ? "[REDACTED]" : redact(v, depth + 1),
      ]),
    );
  }
  return value;
}

export type SafeErrorSummary = {
  code: string;
  httpStatus?: number;
  retryable: boolean;
  correlationId: string;
  message: string;
};

/**
 * Normalize an unknown error into a secret-scrubbed, bounded summary suitable for
 * durable database error columns and diagnostic payloads.
 */
export function normalizeSafeError(
  err: unknown,
  opts: {
    httpStatus?: number;
    retryable?: boolean;
    fallback?: string;
    maxLength?: number;
  } = {},
): SafeErrorSummary {
  const maxLength = opts.maxLength ?? 280;
  const correlationId = randomUUID().slice(0, 8);
  const rawMessage =
    typeof err === "string"
      ? err
      : err instanceof Error
        ? err.message
        : err && typeof err === "object" && "message" in err
          ? String((err as { message?: unknown }).message ?? "")
          : "";
  const statusFromErr =
    opts.httpStatus ??
    (err && typeof err === "object" && "status" in err && typeof (err as any).status === "number"
      ? (err as any).status
      : undefined);
  const codeFromErr =
    err && typeof err === "object" && "code" in err && typeof (err as any).code === "string"
      ? (err as any).code.slice(0, 64)
      : statusFromErr
        ? `HTTP_${statusFromErr}`
        : "RUNTIME_ERROR";

  const stripped = redactStringPatterns(rawMessage)
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[EMAIL_REDACTED]")
    .replace(/\/Users\/[^/\s"'`<>]+(?:\/[^\s"'`<>]*)?/g, "[HOME_DIR]")
    .replace(/\/home\/[^/\s"'`<>]+(?:\/[^\s"'`<>]*)?/g, "[HOME_DIR]")
    .replace(/C:\\Users\\[^\\\s"'`<>]+(?:\\[^\s"'`<>]*)?/gi, "[HOME_DIR]")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  const baseMessage = stripped || opts.fallback || "Request failed.";
  const bounded =
    baseMessage.length <= maxLength
      ? baseMessage
      : `${baseMessage.slice(0, Math.max(0, maxLength - 1))}…`;

  return {
    code: redactStringPatterns(codeFromErr),
    ...(statusFromErr !== undefined ? { httpStatus: statusFromErr } : {}),
    retryable: Boolean(opts.retryable),
    correlationId,
    message: bounded,
  };
}

export function protectedKeyHashPreview(text: string): string {
  const hash = createHash("sha256").update(text, "utf8").digest("hex").slice(0, 12);
  return `[UNPARSEABLE_JSON_OMITTED bytes=${Buffer.byteLength(text, "utf8")} sha256=${hash}]`;
}
