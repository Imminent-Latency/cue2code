import { bridge } from "./browser";
import {
  ACP_COMPANION_MIN_BRIDGE_VERSION,
  ExtensionAcpClient,
  type ExtensionAcpProviderInfo,
} from "./extension-acp-client";
import {
  classifyBridgeTransportFailure,
  isBridgeVersionAtLeast,
  type BridgeSender,
} from "./leetcode-bridge";

export const LOCAL_ACP_MIN_BRIDGE_VERSION = ACP_COMPANION_MIN_BRIDGE_VERSION;

export type LocalAcpBridgeStateKind =
  | "checking"
  | "ready"
  | "extension-missing"
  | "extension-outdated"
  | "unsupported-browser"
  | "untrusted-origin"
  | "permissions-missing";

export type LocalAcpConnection = {
  kind: LocalAcpBridgeStateKind;
  bridgeReachable: boolean;
  hasPermission: boolean;
  acpRelay: boolean;
  version?: string;
  label: string;
  detail: string;
  checkedAt: number;
};

export type LocalAcpCompanionCheckResult = {
  status: "connected" | "error";
  providers: ExtensionAcpProviderInfo[];
  message: string;
  checkedAt: number;
};

export function initialLocalAcpConnection(
  now = Date.now(),
): LocalAcpConnection {
  return {
    kind: "checking",
    bridgeReachable: false,
    hasPermission: false,
    acpRelay: false,
    label: "Checking local agent relay…",
    detail: "Contacting Cue2Code Bridge in this browser.",
    checkedAt: now,
  };
}

/**
 * Probes extension support and nativeMessaging permission without spawning the
 * local companion host process.
 */
export async function probeLocalAcpBridge(
  send: BridgeSender = bridge,
  now = Date.now(),
): Promise<LocalAcpConnection> {
  type PingMeta = {
    version?: string;
    transport?: string;
    acpRelay?: boolean;
    nativeMessagingPermission?: boolean;
  };
  let meta: PingMeta | undefined;
  try {
    meta = await send("ping");
  } catch (e) {
    const failure = classifyBridgeTransportFailure(e, now);
    return {
      kind: failure?.kind ?? "extension-missing",
      bridgeReachable: false,
      hasPermission: false,
      acpRelay: false,
      label: failure?.label ?? "Cue2Code Bridge not detected",
      detail:
        failure?.detail ??
        "Install Cue2Code Bridge in desktop Chromium to connect local coding agents.",
      checkedAt: now,
    };
  }

  if (meta?.transport === "firefox-extension" || meta?.acpRelay === false) {
    return {
      kind: "unsupported-browser",
      bridgeReachable: true,
      hasPermission: false,
      acpRelay: false,
      version: meta?.version,
      label: "Desktop Chromium required",
      detail:
        "Local coding agents (ACP) require Chrome, Edge, or Brave. Local Ollama works in Firefox.",
      checkedAt: now,
    };
  }

  if (!isBridgeVersionAtLeast(meta?.version, LOCAL_ACP_MIN_BRIDGE_VERSION)) {
    return {
      kind: "extension-outdated",
      bridgeReachable: true,
      hasPermission: false,
      acpRelay: Boolean(meta?.acpRelay),
      version: meta?.version,
      label: `Update extension for local agents (v${meta?.version ?? "?"} loaded)`,
      detail: `Local coding agents (ACP) require Cue2Code Bridge v${LOCAL_ACP_MIN_BRIDGE_VERSION}+.`,
      checkedAt: now,
    };
  }

  if (meta?.nativeMessagingPermission !== true) {
    return {
      kind: "permissions-missing",
      bridgeReachable: true,
      hasPermission: false,
      acpRelay: true,
      version: meta?.version,
      label: "Native messaging permission needed",
      detail:
        "Allow Local coding agents (ACP) in Cue2Code Bridge options → Local AI & agents.",
      checkedAt: now,
    };
  }

  const vSuffix = meta?.version ? ` (v${meta.version})` : "";
  return {
    kind: "ready",
    bridgeReachable: true,
    hasPermission: true,
    acpRelay: true,
    version: meta?.version,
    label: "Native messaging allowed",
    detail: `Cue2Code Bridge${vSuffix} can relay local coding agents via com.cue2code.acp.`,
    checkedAt: now,
  };
}

/**
 * Actively connects to the local com.cue2code.acp native messaging host to
 * verify companion installation and discover available local coding agents.
 */
export async function testLocalAcpCompanion({
  createClient = () => new ExtensionAcpClient(),
  now = Date.now(),
}: {
  createClient?: () => Pick<ExtensionAcpClient, "connect" | "disconnect">;
  now?: number;
} = {}): Promise<LocalAcpCompanionCheckResult> {
  const client = createClient();
  try {
    const providers = await client.connect();
    const names = providers.map((p) => p.label || p.id).filter(Boolean);
    return {
      status: "connected",
      providers,
      message:
        names.length > 0
          ? `Companion ready · ${names.join(", ")}.`
          : "Companion host com.cue2code.acp responded, but no ACP providers were reported.",
      checkedAt: now,
    };
  } catch (err) {
    const raw =
      err instanceof Error ? err.message : "Could not reach com.cue2code.acp.";
    const message = /native messaging host not found/i.test(raw)
      ? "Companion host com.cue2code.acp is not installed for this browser profile yet. Run node tools/setup-acp-companion.mjs --force."
      : raw;
    return {
      status: "error",
      providers: [],
      message,
      checkedAt: now,
    };
  } finally {
    try {
      client.disconnect();
    } catch {
      // Ignore cleanup errors after connection test.
    }
  }
}
