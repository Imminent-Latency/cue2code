import {
  CPP_MIN_BRIDGE_VERSION,
  isBridgeVersionAtLeast,
  type BridgeConnection,
  type BridgeStateKind,
} from "./leetcode-bridge";
import type { AocConnection } from "./aoc-bridge";
import type { LanguageId } from "./languages";

export const ENGINE_ERROR_RE =
  /unavailable|took too long|could not load|timed out|failed/i;
export const JAVA_ERROR_RE =
  /unavailable|took too long|could not load|timed out/i;
export const CPP_ERROR_RE = /unavailable/i;
export const JAVA_IDLE_STATES = new Set(["Not loaded", "Java sleeping"]);
export const CPP_IDLE_STATES = new Set(["Not loaded", "C++23 sleeping"]);
export const JAVA_QUIET_PENDING_STATES = new Set(["Checking Java…"]);
export const CPP_QUIET_PENDING_STATES = new Set(["Checking C++23…"]);
export const ENGINE_READY_STATES: Partial<Record<LanguageId, string>> = {
  java: "Java ready",
  cpp: "C++23 ready",
  python: "Python 3.14 ready",
  javascript: "JS ready",
  typescript: "TS 7 ready",
  rust: "Rust ready",
  csharp: "C# ready",
};
export const ENGINE_IDLE_STATES = new Set([
  "Not loaded",
  "Java sleeping",
  "C++23 sleeping",
  "Python sleeping",
  "JS sleeping",
  "TS 7 sleeping",
  "Rust sleeping",
  "C# sleeping",
]);

function formatJavaDetailSuffix(javaStatus: string, javaDetail?: string): string {
  const trimmedDetail = javaDetail?.trim() ?? "";
  return trimmedDetail &&
    trimmedDetail !== javaStatus &&
    !/preview API profile/i.test(trimmedDetail)
    ? ` (${trimmedDetail})`
    : "";
}

export const SESSION_BRIDGE_CACHE_KEY = "cue2code-session-bridge";
export const SESSION_AGENT_CACHE_KEY = "cue2code-session-agent";
export const SESSION_CACHE_TTL_MS = 15 * 60 * 1000;

export type StartProblemBlocker = {
  blocked: boolean;
  pending: boolean;
  reason: string;
  canRetryEngine?: boolean;
};

type CachedEntry<T> = {
  cachedAt: number;
  value: T;
};

function defaultSessionStorage(): Pick<Storage, "getItem" | "setItem"> | null {
  try {
    return typeof window !== "undefined" && window.sessionStorage
      ? window.sessionStorage
      : null;
  } catch {
    return null;
  }
}

export function readCachedBridgeConnection(
  storage: Pick<Storage, "getItem"> | null = defaultSessionStorage(),
  now = Date.now(),
): BridgeConnection | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(SESSION_BRIDGE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CachedEntry<BridgeConnection>;
    if (
      !parsed ||
      typeof parsed.cachedAt !== "number" ||
      now - parsed.cachedAt < 0 ||
      now - parsed.cachedAt > SESSION_CACHE_TTL_MS
    ) {
      return null;
    }
    const v = parsed.value;
    if (
      !v ||
      typeof v.kind !== "string" ||
      v.kind === "checking" ||
      typeof v.label !== "string" ||
      typeof v.detail !== "string"
    ) {
      return null;
    }
    return v;
  } catch {
    return null;
  }
}

export function writeCachedBridgeConnection(
  value: BridgeConnection,
  storage: Pick<Storage, "setItem"> | null = defaultSessionStorage(),
  now = Date.now(),
): void {
  if (!storage || value.kind === "checking") return;
  try {
    const payload: CachedEntry<BridgeConnection> = { cachedAt: now, value };
    storage.setItem(SESSION_BRIDGE_CACHE_KEY, JSON.stringify(payload));
  } catch {}
}

export function readCachedAgentStatus(
  storage: Pick<Storage, "getItem"> | null = defaultSessionStorage(),
  now = Date.now(),
): Record<string, any> | undefined {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(SESSION_AGENT_CACHE_KEY);
    if (!raw) return undefined;
    const parsed = JSON.parse(raw) as CachedEntry<Record<string, any>>;
    if (
      !parsed ||
      typeof parsed.cachedAt !== "number" ||
      now - parsed.cachedAt < 0 ||
      now - parsed.cachedAt > SESSION_CACHE_TTL_MS
    ) {
      return undefined;
    }
    const v = parsed.value;
    if (!v || typeof v !== "object" || typeof v.signedIn !== "boolean") {
      return undefined;
    }
    return v;
  } catch {
    return undefined;
  }
}

export function writeCachedAgentStatus(
  value: Record<string, any> | undefined,
  storage: Pick<Storage, "setItem"> | null = defaultSessionStorage(),
  now = Date.now(),
): void {
  if (!storage || !value || typeof value.signedIn !== "boolean") return;
  try {
    const payload: CachedEntry<Record<string, any>> = { cachedAt: now, value };
    storage.setItem(SESSION_AGENT_CACHE_KEY, JSON.stringify(payload));
  } catch {}
}

function checkBrowserEngineBlocker(
  language: LanguageId,
  engineStatus: string | undefined,
  action: "starting" | "resuming",
): StartProblemBlocker | null {
  if (!engineStatus) return null;
  const readyState = ENGINE_READY_STATES[language];
  if (ENGINE_ERROR_RE.test(engineStatus)) {
    return {
      blocked: true,
      pending: false,
      canRetryEngine: true,
      reason: `${engineStatus}. Retry loading engine before ${action}.`,
    };
  }
  if (readyState && engineStatus !== readyState && !ENGINE_IDLE_STATES.has(engineStatus)) {
    return {
      blocked: true,
      pending: true,
      reason: engineStatus,
    };
  }
  return null;
}

export function getStartProblemBlocker({
  sessionLanguage,
  isDemo,
  connection,
  agentStatus,
  javaStatus,
  javaDetail,
  cppStatus,
  engineStatus,
  busy,
  hasValidMinutes,
}: {
  sessionLanguage: LanguageId;
  isDemo: boolean;
  connection: BridgeConnection;
  agentStatus: { signedIn?: boolean } | undefined;
  javaStatus: string;
  javaDetail?: string;
  cppStatus: string;
  engineStatus?: string;
  busy: boolean;
  hasValidMinutes: boolean;
}): StartProblemBlocker {
  if (busy) {
    return { blocked: true, pending: true, reason: "Working…" };
  }
  if (!hasValidMinutes) {
    return {
      blocked: true,
      pending: false,
      reason: "Choose a timebox between 1 and 90 minutes.",
    };
  }
  if (isDemo) return { blocked: false, pending: false, reason: "" };
  if (connection.kind === "checking" || agentStatus === undefined) {
    return {
      blocked: true,
      pending: true,
      reason: "Waiting for connections to finish loading…",
    };
  }
  if (!connection.isSignedIn) {
    return {
      blocked: true,
      pending: false,
      reason: `${connection.label}. Fix in Settings → Connections.`,
    };
  }
  if (sessionLanguage === "java") {
    if (JAVA_ERROR_RE.test(javaStatus)) {
      const detailSuffix = formatJavaDetailSuffix(javaStatus, javaDetail);
      return {
        blocked: true,
        pending: false,
        canRetryEngine: true,
        reason: `${javaStatus}${detailSuffix}. Retry loading Java before starting.`,
      };
    }
    if (javaStatus !== "Java ready") {
      return {
        blocked: true,
        pending: true,
        reason: JAVA_IDLE_STATES.has(javaStatus)
          ? "Starting Java engine…"
          : javaStatus,
      };
    }
  }
  if (sessionLanguage === "cpp") {
    if (cppStatus !== "C++23 ready" && !CPP_ERROR_RE.test(cppStatus)) {
      return {
        blocked: true,
        pending: true,
        reason: CPP_IDLE_STATES.has(cppStatus)
          ? "Starting C++23 toolchain…"
          : cppStatus,
      };
    }
  }
  if (sessionLanguage !== "java" && sessionLanguage !== "cpp") {
    const blocker = checkBrowserEngineBlocker(sessionLanguage, engineStatus, "starting");
    if (blocker) return blocker;
  }
  return { blocked: false, pending: false, reason: "" };
}

export function getResumeAttemptBlocker({
  language,
  javaStatus,
  javaDetail,
  cppStatus,
  engineStatus,
  busy,
}: {
  language: LanguageId;
  javaStatus: string;
  javaDetail?: string;
  cppStatus: string;
  engineStatus?: string;
  busy: boolean;
}): StartProblemBlocker {
  if (busy) {
    return { blocked: true, pending: true, reason: "Working…" };
  }
  if (language === "java") {
    if (JAVA_ERROR_RE.test(javaStatus)) {
      const detailSuffix = formatJavaDetailSuffix(javaStatus, javaDetail);
      return {
        blocked: true,
        pending: false,
        canRetryEngine: true,
        reason: `${javaStatus}${detailSuffix}. Retry loading Java before resuming.`,
      };
    }
    if (javaStatus !== "Java ready") {
      return {
        blocked: true,
        pending: true,
        reason: JAVA_IDLE_STATES.has(javaStatus)
          ? "Starting Java engine…"
          : javaStatus,
      };
    }
  }
  if (language === "cpp") {
    if (cppStatus !== "C++23 ready" && !CPP_ERROR_RE.test(cppStatus)) {
      return {
        blocked: true,
        pending: true,
        reason: CPP_IDLE_STATES.has(cppStatus)
          ? "Starting C++23 toolchain…"
          : cppStatus,
      };
    }
  }
  if (language !== "java" && language !== "cpp") {
    const blocker = checkBrowserEngineBlocker(language, engineStatus, "resuming");
    if (blocker) return blocker;
  }
  return { blocked: false, pending: false, reason: "" };
}

export type ConnectionIssue = {
  id: string;
  label: string;
  target: "connections";
};

export type ConnectionAlert = {
  key: string;
  message: string;
  linkLabel: string;
  target: "connections";
  issues: ConnectionIssue[];
};

export type ConnectionPendingStatus = {
  key: string;
  message: string;
  items: string[];
};

const BRIDGE_ISSUE_LABELS: Partial<Record<BridgeStateKind, string>> = {
  "signed-out": "LeetCode is signed out",
  "extension-missing": "Cue2Code Local Bridge extension isn't connected",
  "permissions-missing": "Cue2Code Local Bridge needs LeetCode permission",
  "unsupported-browser": "LeetCode bridge requires Chromium, Chrome, or Dia",
  "untrusted-origin": "LeetCode bridge is blocked in this tab",
  "verification-required": "LeetCode requires browser verification",
  "rate-limited": "LeetCode is temporarily rate limiting requests",
  "network-error": "Could not reach LeetCode",
};

export function getConnectionAlert({
  connection,
  agentStatus,
  language,
  javaStatus,
  cppStatus,
  engineStatus,
}: {
  connection?: BridgeConnection;
  agentStatus: { signedIn?: boolean } | undefined;
  language: LanguageId;
  javaStatus: string;
  cppStatus: string;
  engineStatus?: string;
}): ConnectionAlert | null {
  const issues: ConnectionIssue[] = [];

  if (connection && connection.kind !== "checking" && connection.kind !== "ready") {
    const label = BRIDGE_ISSUE_LABELS[connection.kind];
    if (label) {
      issues.push({
        id: `bridge:${connection.kind}`,
        label,
        target: "connections",
      });
    }
  } else if (
    connection?.kind === "ready" &&
    language === "cpp" &&
    !isBridgeVersionAtLeast(connection.version, CPP_MIN_BRIDGE_VERSION)
  ) {
    issues.push({
      id: "bridge:cpp-version",
      label: "Cue2Code Local Bridge needs an update for C++23",
      target: "connections",
    });
  }

  if (agentStatus !== undefined && !agentStatus.signedIn) {
    issues.push({
      id: "agent:signed-out",
      label: "No AI runtime is connected",
      target: "connections",
    });
  }

  if (language === "java" && JAVA_ERROR_RE.test(javaStatus)) {
    issues.push({
      id: "toolchain:java",
      label: "Java engine failed to load",
      target: "connections",
    });
  }

  if (language === "cpp" && CPP_ERROR_RE.test(cppStatus)) {
    issues.push({
      id: "toolchain:cpp",
      label: "C++23 local toolchain (clangd) is unavailable",
      target: "connections",
    });
  }

  const readyState = ENGINE_READY_STATES[language];
  if (
    language !== "java" &&
    language !== "cpp" &&
    engineStatus &&
    ENGINE_ERROR_RE.test(engineStatus)
  ) {
    issues.push({
      id: `toolchain:${language}`,
      label: `${readyState ?? language} runtime failed to load`,
      target: "connections",
    });
  }

  if (issues.length === 0) return null;

  const message =
    issues.length === 1
      ? `${issues[0].label}.`
      : `Connection issues: ${issues.map((i) => i.label).join(" · ")}.`;

  return {
    key: issues.map((i) => i.id).join("|"),
    message,
    linkLabel: "Fix in Settings → Connections",
    target: "connections",
    issues,
  };
}

export function getConnectionPendingStatus({
  connection,
  agentStatus,
  language,
  javaStatus,
  cppStatus,
  engineStatus,
}: {
  connection?: BridgeConnection;
  agentStatus: { signedIn?: boolean } | undefined;
  language: LanguageId;
  javaStatus: string;
  cppStatus: string;
  engineStatus?: string;
}): ConnectionPendingStatus | null {
  const keys: string[] = [];
  const items: string[] = [];

  if (connection?.kind === "checking") {
    keys.push("bridge:checking");
    items.push("Connecting to LeetCode…");
  }

  if (agentStatus === undefined) {
    keys.push("agent:checking");
    items.push("Checking AI runtime…");
  }

  if (
    language === "java" &&
    javaStatus &&
    !JAVA_IDLE_STATES.has(javaStatus) &&
    !JAVA_QUIET_PENDING_STATES.has(javaStatus) &&
    javaStatus !== "Java ready" &&
    !JAVA_ERROR_RE.test(javaStatus)
  ) {
    keys.push("toolchain:java-starting");
    items.push(javaStatus);
  }

  if (
    language === "cpp" &&
    cppStatus &&
    !CPP_IDLE_STATES.has(cppStatus) &&
    !CPP_QUIET_PENDING_STATES.has(cppStatus) &&
    cppStatus !== "C++23 ready" &&
    !CPP_ERROR_RE.test(cppStatus)
  ) {
    keys.push("toolchain:cpp-starting");
    items.push(cppStatus);
  }

  if (
    language !== "java" &&
    language !== "cpp" &&
    engineStatus &&
    !ENGINE_IDLE_STATES.has(engineStatus) &&
    engineStatus !== ENGINE_READY_STATES[language] &&
    !ENGINE_ERROR_RE.test(engineStatus)
  ) {
    keys.push(`toolchain:${language}-starting`);
    items.push(engineStatus);
  }

  if (items.length === 0) return null;

  return {
    key: keys.join("|"),
    message: items.join(" · "),
    items,
  };
}

export function getAocConnectionAlert(
  aocConnection: AocConnection,
): ConnectionAlert | null {
  if (aocConnection.kind === "checking" || aocConnection.kind === "ready") {
    return null;
  }
  const detail = aocConnection.detail ? ` ${aocConnection.detail}` : "";
  return {
    key: `aoc:${aocConnection.kind}:${aocConnection.version ?? ""}`,
    message: `${aocConnection.label}.${detail}`,
    linkLabel: "Fix in Settings → Connections",
    target: "connections",
    issues: [
      {
        id: `aoc:${aocConnection.kind}`,
        label: aocConnection.label,
        target: "connections",
      },
    ],
  };
}

export function getAocConnectionPendingStatus(
  aocConnection: AocConnection,
): ConnectionPendingStatus | null {
  if (aocConnection.kind !== "checking") return null;
  return {
    key: "aoc:checking",
    message: "Checking Advent of Code connection…",
    items: ["Checking Advent of Code connection…"],
  };
}
