import { bridge } from "./browser";
import {
  classifyBridgeTransportFailure,
  isBridgeVersionAtLeast,
  type BridgeSender,
} from "./leetcode-bridge";

export const LOCAL_OLLAMA_MIN_BRIDGE_VERSION = "0.5.0";

export type LocalOllamaBridgeStateKind =
  | "checking"
  | "ready"
  | "extension-missing"
  | "extension-outdated"
  | "unsupported-browser"
  | "untrusted-origin"
  | "permissions-missing";

export type LocalOllamaConnection = {
  kind: LocalOllamaBridgeStateKind;
  bridgeReachable: boolean;
  hasPermission: boolean;
  version?: string;
  label: string;
  detail: string;
  checkedAt: number;
};

export function initialLocalOllamaConnection(
  now = Date.now(),
): LocalOllamaConnection {
  return {
    kind: "checking",
    bridgeReachable: false,
    hasPermission: false,
    label: "Checking Local Ollama bridge…",
    detail: "Contacting Cue2Code Bridge in this browser.",
    checkedAt: now,
  };
}

export async function probeLocalOllamaBridge(
  send: BridgeSender = bridge,
  now = Date.now(),
): Promise<LocalOllamaConnection> {
  type PingMeta = {
    version?: string;
    localOllamaPermission?: boolean;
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
      label: failure?.label ?? "Cue2Code Bridge not detected",
      detail:
        failure?.detail ??
        "Install Cue2Code Bridge in this browser to connect Local Ollama.",
      checkedAt: now,
    };
  }

  if (!isBridgeVersionAtLeast(meta?.version, LOCAL_OLLAMA_MIN_BRIDGE_VERSION)) {
    return {
      kind: "extension-outdated",
      bridgeReachable: true,
      hasPermission: false,
      version: meta?.version,
      label: `Update extension for Local Ollama (v${meta?.version ?? "?"} loaded)`,
      detail: `Local Ollama proxying requires Cue2Code Bridge v${LOCAL_OLLAMA_MIN_BRIDGE_VERSION}+.`,
      checkedAt: now,
    };
  }

  if (meta?.localOllamaPermission !== true) {
    return {
      kind: "permissions-missing",
      bridgeReachable: true,
      hasPermission: false,
      version: meta?.version,
      label: "Local Ollama permission needed",
      detail:
        "Grant Local Ollama access in Extension setup so Cue2Code Bridge can reach 127.0.0.1 / localhost.",
      checkedAt: now,
    };
  }

  const vSuffix = meta?.version ? ` (v${meta.version})` : "";
  return {
    kind: "ready",
    bridgeReachable: true,
    hasPermission: true,
    version: meta?.version,
    label: "Connected via Cue2Code Bridge",
    detail: `Cue2Code Bridge${vSuffix} can proxy Local Ollama (127.0.0.1 / localhost) in local and hosted sessions.`,
    checkedAt: now,
  };
}
