import { bridge } from "./browser";
import {
  classifyBridgeTransportFailure,
  isBridgeVersionAtLeast,
  type BridgeSender,
  type PopupHandle,
} from "./leetcode-bridge";

export const AOC_MIN_BRIDGE_VERSION = "0.1.10";
export const AOC_LOGIN_URL = "https://adventofcode.com/2026/auth/login";

export type AocBridgeStateKind =
  | "checking"
  | "ready"
  | "signed-out"
  | "extension-missing"
  | "extension-outdated"
  | "unsupported-browser"
  | "untrusted-origin"
  | "permissions-missing"
  | "rate-limited"
  | "network-error";

export type AocConnection = {
  kind: AocBridgeStateKind;
  bridgeReachable: boolean;
  isSignedIn: boolean;
  username?: string;
  stars?: number;
  version?: string;
  hasSessionCookie?: boolean;
  label: string;
  detail: string;
  actionLabel: string;
  externalUrl?: string;
  checkedAt: number;
};

export function initialAocConnection(now = Date.now()): AocConnection {
  return {
    kind: "checking",
    bridgeReachable: false,
    isSignedIn: false,
    label: "Checking Advent of Code bridge…",
    detail: "Contacting Cue2Code Local Bridge in this browser.",
    actionLabel: "Checking…",
    checkedAt: now,
  };
}

export async function probeAocBridge(
  send: BridgeSender = bridge,
  now = Date.now(),
): Promise<AocConnection> {
  type PingMeta = {
    version?: string;
    hasAocSessionCookie?: boolean;
    aocPermission?: boolean;
  };
  let meta: PingMeta | undefined;
  try {
    meta = await send("ping");
  } catch (e) {
    const failure = classifyBridgeTransportFailure(e, now);
    if (failure?.kind === "extension-missing" || failure?.kind === "unsupported-browser") {
      return { ...failure, detail: failure.detail + " Public descriptions and manual paste are available." };
    }
    return (
      failure ?? {
        kind: "extension-missing",
        bridgeReachable: false,
        isSignedIn: false,
        label: "Browser bridge unavailable",
        detail: e instanceof Error ? e.message : String(e),
        actionLabel: "Retry connection",
        checkedAt: now,
      }
    );
  }

  if (!isBridgeVersionAtLeast(meta?.version, AOC_MIN_BRIDGE_VERSION)) {
    return {
      kind: "extension-outdated",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta?.version,
      label: `Reload extension for AoC (v${meta?.version ?? "?"} loaded)`,
      detail: `Advent of Code requires Cue2Code Local Bridge v${AOC_MIN_BRIDGE_VERSION}+. Open chrome://extensions and reload Cue2Code Local Bridge from spikes/leetcode/extension.`,
      actionLabel: "Re-check extension",
      checkedAt: now,
    };
  }

  if (meta?.aocPermission === false) {
    return {
      kind: "permissions-missing",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta.version,
      label: "Extension missing Advent of Code permission",
      detail:
        "Bridge responded, but site access to https://adventofcode.com/* is disabled in chrome://extensions.",
      actionLabel: "Re-check permissions",
      checkedAt: now,
    };
  }

  try {
    const status = await send("aocStatus");
    const vSuffix = meta?.version ? ` (v${meta.version})` : "";
    if (status?.isSignedIn) {
      const starPart =
        typeof status.stars === "number" ? ` · ★ ${status.stars}` : "";
      return {
        kind: "ready",
        bridgeReachable: true,
        isSignedIn: true,
        username: status.username,
        stars: typeof status.stars === "number" ? status.stars : 0,
        version: meta?.version,
        hasSessionCookie: meta?.hasAocSessionCookie,
        label: `Signed in as ${status.username || "Adventurer"}${starPart}`,
        detail: `Bridge active${vSuffix} · Advent of Code cookies stay in your browser.`,
        actionLabel: "Check connection",
        checkedAt: now,
      };
    }
    return {
      kind: "signed-out",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta?.version,
      hasSessionCookie: meta?.hasAocSessionCookie,
      label: "Bridge connected · AoC sign-in needed",
      detail: `Extension${vSuffix} is active, but this browser isn't signed in to Advent of Code 2026.`,
      actionLabel: "Sign in to AoC",
      externalUrl: status?.loginUrl || AOC_LOGIN_URL,
      checkedAt: now,
    };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code = (e as { code?: string })?.code;
    if (code === "RATE_LIMITED" || /429|rate limit/i.test(message)) {
      return {
        kind: "rate-limited",
        bridgeReachable: true,
        isSignedIn: false,
        version: meta?.version,
        label: "Bridge connected · AoC rate-limited",
        detail: message,
        actionLabel: "Retry check",
        checkedAt: now,
      };
    }
    if (code === "SIGNED_OUT" || /sign in/i.test(message)) {
      return {
        kind: "signed-out",
        bridgeReachable: true,
        isSignedIn: false,
        version: meta?.version,
        label: "Bridge connected · AoC sign-in needed",
        detail: message,
        actionLabel: "Sign in to AoC",
        externalUrl: AOC_LOGIN_URL,
        checkedAt: now,
      };
    }
    return {
      kind: "network-error",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta?.version,
      label: "Bridge connected · Cannot reach Advent of Code",
      detail: message,
      actionLabel: "Retry check",
      checkedAt: now,
    };
  }
}

export function watchAocLogin({
  popup,
  check,
  shouldStop = () => false,
  firstDelayMs = 1800,
  intervalMs = 2500,
  maxDurationMs = 180_000,
  now = () => Date.now(),
}: {
  popup: PopupHandle | null;
  check: () => Promise<AocConnection>;
  shouldStop?: () => boolean;
  firstDelayMs?: number;
  intervalMs?: number;
  maxDurationMs?: number;
  now?: () => number;
}): () => void {
  const startedAt = now();
  let stopped = false;
  let timer: ReturnType<typeof setTimeout> | undefined;

  const stop = () => {
    stopped = true;
    if (timer !== undefined) {
      clearTimeout(timer);
      timer = undefined;
    }
  };

  const tick = async () => {
    if (stopped) return;
    if (now() - startedAt > maxDurationMs || shouldStop()) {
      stop();
      return;
    }
    try {
      const next = await check();
      if (stopped) return;
      if (next.kind === "ready") {
        stop();
        try {
          popup?.close();
        } catch {
          /* Cross-origin opener policy may block close after third-party OAuth redirects. */
        }
        return;
      }
    } catch {
      /* Keep polling quietly until ready, timeout, or explicit stop. */
    }
    if (!stopped) {
      timer = setTimeout(() => {
        void tick();
      }, intervalMs);
    }
  };

  timer = setTimeout(() => {
    void tick();
  }, firstDelayMs);

  return stop;
}
