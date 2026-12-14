const HOME_MAC_RE = /\/Users\/[A-Za-z0-9._-]+/g;
const HOME_LINUX_RE = /\/home\/[A-Za-z0-9._-]+/g;
const HOME_WIN_BS_RE = /[A-Za-z]:\\Users\\[^\\/\s"'<>|]+/g;
const HOME_WIN_FS_RE = /[A-Za-z]:\/Users\/[^/\s"'<>|]+/g;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const AUTH_QUERY_RE =
  /([?&](?:access_token|id_token|refresh_token|token|api_key|apikey|key|secret|sig|signature|session|auth|password)=)([^&#\s"']+)/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;
const CONTEXT_IP_RE =
  /(from\s+|ip=|ip:\s*|client\s+|remote\s+|x-forwarded-for:\s*|x-real-ip:\s*|ECONNREFUSED\s+|https?:\/\/)(\d{1,3}(?:\.\d{1,3}){3})\b/gi;

const CODE_EXEMPT_KEYS = new Set([
  "source",
  "initialSource",
  "visibleSource",
  "replaySource",
  "lineText",
]);

const JOB_EXEMPT_KEYS = new Set(["input", "result", "stdout", "stderr"]);

/**
 * Scrubs incidental PII from unstructured text (home paths, email addresses,
 * auth query parameters, JWTs, and network-context IPv4 addresses).
 */
export function scrubPiiString(text: string): string {
  if (!text) return text;
  return text
    .replace(HOME_MAC_RE, "[HOME_DIR]")
    .replace(HOME_LINUX_RE, "[HOME_DIR]")
    .replace(HOME_WIN_BS_RE, "[HOME_DIR]")
    .replace(HOME_WIN_FS_RE, "[HOME_DIR]")
    .replace(JWT_RE, "[REDACTED_JWT]")
    .replace(AUTH_QUERY_RE, "$1[REDACTED]")
    .replace(EMAIL_RE, "[REDACTED_EMAIL]")
    .replace(CONTEXT_IP_RE, (full, prefix: string, ip: string) => {
      if (ip === "127.0.0.1" || ip === "0.0.0.0") return full;
      const parts = ip.split(".").map(Number);
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n > 255)) {
        return full;
      }
      return `${prefix}[REDACTED_IP]`;
    });
}

/**
 * Walks structured diagnostic payloads and scrubs incidental PII while keeping
 * user source code, UTF-16 replay events, and judge inputs/results untouched.
 */
export function scrubBoundaryPii<T>(
  value: T,
  opts: { scrubNotes?: boolean; maxDepth?: number } = {},
): T {
  const maxDepth = opts.maxDepth ?? 48;
  const scrubNotes = opts.scrubNotes === true;

  const walk = (
    node: unknown,
    depth: number,
    inJob = false,
  ): unknown => {
    if (node === null || node === undefined) return node;
    if (typeof node === "string") return scrubPiiString(node);
    if (typeof node !== "object") return node;
    if (depth > maxDepth) return undefined;

    if (Array.isArray(node)) {
      return node.map((item) => walk(item, depth + 1, inJob));
    }

    const rec = node as Record<string, unknown>;
    const isEditorSelection =
      typeof rec.startLine === "number" && typeof rec.endLine === "number";
    const isAttemptObject =
      typeof rec.initialSource === "string" ||
      (rec.problem !== undefined &&
        rec.problem !== null &&
        typeof rec.problem === "object");

    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      if (CODE_EXEMPT_KEYS.has(k)) {
        out[k] = v;
        continue;
      }
      if (isEditorSelection && k === "text") {
        out[k] = v;
        continue;
      }
      if (inJob && JOB_EXEMPT_KEYS.has(k)) {
        out[k] = v;
        continue;
      }
      if (isAttemptObject && k === "events") {
        out[k] = v;
        continue;
      }
      if (k === "note" && !scrubNotes) {
        out[k] = v;
        continue;
      }
      if (k === "jobs" && Array.isArray(v)) {
        out[k] = v.map((job) => walk(job, depth + 1, true));
        continue;
      }
      out[k] = walk(v, depth + 1, false);
    }
    return out;
  };

  return walk(value, 0, false) as T;
}

/**
 * Scrubs incidental PII from stored diagnostic reports/feedback while preserving
 * user-authored support `note` text, source code, and judge inputs/results.
 */
export function scrubIncidentalPii<T>(value: T): T {
  return scrubBoundaryPii(value, { scrubNotes: false });
}

/**
 * Scrubs incidental PII across portable archives, including user-submitted
 * `note` text, while still exempting source code and judge inputs/results.
 */
export function scrubPortableArchivePii<T>(value: T): T {
  return scrubBoundaryPii(value, { scrubNotes: true });
}
