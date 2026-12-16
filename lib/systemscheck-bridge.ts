import { bridge } from "./browser";
import {
  classifyBridgeTransportFailure,
  isBridgeVersionAtLeast,
  type BridgeSender,
  type PopupHandle,
} from "./leetcode-bridge";

export const SC_MIN_BRIDGE_VERSION = "0.5.0";
export const SC_LOGIN_URL = "https://systemscheck.dev/login";

export type SystemsCheckBridgeStateKind =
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

export type SystemsCheckConnection = {
  kind: SystemsCheckBridgeStateKind;
  bridgeReachable: boolean;
  isSignedIn: boolean;
  username?: string;
  version?: string;
  hasSessionCookie?: boolean;
  label: string;
  detail: string;
  actionLabel: string;
  externalUrl?: string;
  checkedAt: number;
};

export function canOpenSystemsCheck(
  connection: SystemsCheckConnection,
): boolean {
  return connection.kind === "ready" || connection.kind === "signed-out";
}

export function initialSystemsCheckConnection(
  now = Date.now(),
): SystemsCheckConnection {
  return {
    kind: "checking",
    bridgeReachable: false,
    isSignedIn: false,
    label: "Checking Systems Check bridge…",
    detail: "Contacting Cue2Code Bridge in this browser.",
    actionLabel: "Checking…",
    checkedAt: now,
  };
}

export async function probeSystemsCheckBridge(
  send: BridgeSender = bridge,
  now = Date.now(),
): Promise<SystemsCheckConnection> {
  type PingMeta = {
    version?: string;
    hasSystemsCheckSessionCookie?: boolean;
    systemsCheckPermission?: boolean;
  };
  let meta: PingMeta | undefined;
  try {
    meta = await send("ping");
  } catch (e) {
    const failure = classifyBridgeTransportFailure(e, now);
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

  if (!isBridgeVersionAtLeast(meta?.version, SC_MIN_BRIDGE_VERSION)) {
    return {
      kind: "extension-outdated",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta?.version,
      label: `Update extension for Systems Check (v${meta?.version ?? "?"} loaded)`,
      detail: `Systems Check requires Cue2Code Bridge v${SC_MIN_BRIDGE_VERSION}+.`,
      actionLabel: "Re-check extension",
      checkedAt: now,
    };
  }

  if (meta?.systemsCheckPermission === false) {
    return {
      kind: "permissions-missing",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta.version,
      label: "Extension missing Systems Check permission",
      detail:
        "Bridge responded, but site access to https://systemscheck.dev/* is not granted in Cue2Code Bridge options.",
      actionLabel: "Re-check permissions",
      checkedAt: now,
    };
  }

  try {
    const status = await send("scStatus");
    const vSuffix = meta?.version ? ` (v${meta.version})` : "";
    if (status?.isSignedIn) {
      return {
        kind: "ready",
        bridgeReachable: true,
        isSignedIn: true,
        username: status.username,
        version: meta?.version,
        hasSessionCookie: meta?.hasSystemsCheckSessionCookie,
        label: `Signed in as ${status.username || "Cadet"}`,
        detail: `Bridge active${vSuffix} · Systems Check cookies stay in your browser.`,
        actionLabel: "Check connection",
        checkedAt: now,
      };
    }
    return {
      kind: "signed-out",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta?.version,
      hasSessionCookie: meta?.hasSystemsCheckSessionCookie,
      label: "Bridge connected · Systems Check signed out",
      detail: `Extension${vSuffix} is active. Sign in for personal inputs and answer transmission.`,
      actionLabel: "Sign in to Systems Check",
      externalUrl: status?.loginUrl || SC_LOGIN_URL,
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
        label: "Bridge connected · Systems Check rate-limited",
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
        label: "Bridge connected · Systems Check signed out",
        detail: message,
        actionLabel: "Sign in to Systems Check",
        externalUrl: SC_LOGIN_URL,
        checkedAt: now,
      };
    }
    return {
      kind: "network-error",
      bridgeReachable: true,
      isSignedIn: false,
      version: meta?.version,
      label: "Bridge connected · Cannot reach Systems Check",
      detail: message,
      actionLabel: "Retry check",
      checkedAt: now,
    };
  }
}

export function watchSystemsCheckLogin({
  popup,
  check,
  shouldStop = () => false,
  firstDelayMs = 1800,
  intervalMs = 2500,
  maxDurationMs = 180_000,
  now = () => Date.now(),
}: {
  popup: PopupHandle | null;
  check: () => Promise<SystemsCheckConnection>;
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
