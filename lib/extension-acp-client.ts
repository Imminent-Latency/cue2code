import { bridge, getActiveExtensionId } from "./browser";
import { isBridgeVersionAtLeast, type BridgeSender } from "./leetcode-bridge";

export const ACP_COMPANION_MIN_BRIDGE_VERSION = "0.2.0";
export const ACP_PORT_NAME = "cue2code-acp-v1";

export type ExtensionAcpProviderInfo = {
  id: string;
  label: string;
  authMode: "local-cli" | "byok-api-key" | string;
};

export type ExtensionAcpToolSpec = {
  name: string;
  description: string;
  inputSchema?: Record<string, unknown>;
};

export type ExtensionAcpEvent =
  | { kind: "connected"; providers: ExtensionAcpProviderInfo[] }
  | { kind: "provider_ready"; provider: string; label: string; authMode: string }
  | { kind: "permission"; decision: "allowed" | "denied"; tool: string }
  | { kind: "update"; sessionId?: string; update: Record<string, any> }
  | { kind: "tool_call"; id: string; name: string; arguments: Record<string, unknown> }
  | { kind: "disconnected"; message: string };

export type ExtensionAcpTurnResult = {
  text: string;
  thoughts: string[];
  stopReason: string;
  usage?: Record<string, unknown>;
  toolCalls: number;
};

export type ExtensionAcpCapability = {
  supported: boolean;
  bridgeReachable: boolean;
  version?: string;
  acpRelay: boolean;
  nativeMessagingPermission: boolean;
  reason?: string;
};

export async function probeExtensionAcpCapability(
  send: BridgeSender = bridge,
): Promise<ExtensionAcpCapability> {
  try {
    const ping = await send("ping");
    const version =
      typeof ping?.version === "string" ? ping.version : undefined;
    const versionOk = isBridgeVersionAtLeast(
      version,
      ACP_COMPANION_MIN_BRIDGE_VERSION,
    );
    const acpRelay = Boolean(ping?.acpRelay);
    const nativeMessagingPermission =
      ping?.nativeMessagingPermission !== false;
    const supported = versionOk && acpRelay && nativeMessagingPermission;
    return {
      supported,
      bridgeReachable: true,
      version,
      acpRelay,
      nativeMessagingPermission,
      ...(!supported
        ? {
            reason: ping?.transport === "firefox-extension"
              ? "The local ACP companion requires a desktop Chromium browser."
              : !versionOk || !acpRelay
              ? `Reload Cue2Code Local Bridge (>= v${ACP_COMPANION_MIN_BRIDGE_VERSION}) to enable local ACP companion.`
              : "Native messaging permission is missing on the Cue2Code Chrome extension.",
          }
        : {}),
    };
  } catch (err) {
    return {
      supported: false,
      bridgeReachable: false,
      acpRelay: false,
      nativeMessagingPermission: false,
      reason:
        err instanceof Error
          ? err.message
          : "Cue2Code Chrome extension is not reachable.",
    };
  }
}

export type ChromeExternalPort = {
  name?: string;
  postMessage: (msg: any) => void;
  disconnect: () => void;
  onMessage: { addListener: (fn: (msg: any) => void) => void };
  onDisconnect: { addListener: (fn: () => void) => void };
};

export type ExtensionAcpClientOptions = {
  onEvent?: (event: ExtensionAcpEvent) => void;
  onTool?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
  connectPort?: (extId: string, portName: string) => ChromeExternalPort;
};

export class ExtensionAcpClient {
  private port: ChromeExternalPort | null = null;
  private seq = 0;
  private pending = new Map<
    number,
    {
      resolve: (value: any) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private readyResolve?: (providers: ExtensionAcpProviderInfo[]) => void;
  private readyReject?: (err: Error) => void;
  private readyTimer?: ReturnType<typeof setTimeout>;
  private providerResolve?: (info: {
    provider: string;
    label: string;
    authMode: string;
  }) => void;
  private providerReject?: (err: Error) => void;
  private providerTimer?: ReturnType<typeof setTimeout>;
  private activeTurn?: {
    text: string;
    thoughts: string[];
    toolCalls: number;
    usage?: Record<string, unknown>;
  };

  private readonly onEvent: (event: ExtensionAcpEvent) => void;
  private readonly onTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
  private readonly connectPortImpl?: (
    extId: string,
    portName: string,
  ) => ChromeExternalPort;

  constructor(options: ExtensionAcpClientOptions = {}) {
    this.onEvent = options.onEvent ?? (() => {});
    this.onTool =
      options.onTool ??
      (async () => {
        throw new Error("No browser tool handler registered.");
      });
    this.connectPortImpl = options.connectPort;
  }

  private openPort(extId: string): ChromeExternalPort {
    if (this.connectPortImpl) {
      return this.connectPortImpl(extId, ACP_PORT_NAME);
    }
    const chromeObj = (globalThis as any).chrome;
    if (!chromeObj?.runtime?.connect) {
      throw new Error(
        "Open this app in Chromium with Cue2Code Local Bridge installed.",
      );
    }
    return chromeObj.runtime.connect(extId, { name: ACP_PORT_NAME });
  }

  private lastChromeError(): string | undefined {
    const chromeObj = (globalThis as any).chrome;
    return chromeObj?.runtime?.lastError?.message;
  }

  async connect(
    extId: string = getActiveExtensionId(),
  ): Promise<ExtensionAcpProviderInfo[]> {
    if (this.port) {
      this.disconnect();
    }
    const port = this.openPort(extId);
    this.port = port;

    const readyPromise = new Promise<ExtensionAcpProviderInfo[]>(
      (resolve, reject) => {
        this.readyResolve = resolve;
        this.readyReject = reject;
        this.readyTimer = setTimeout(() => {
          this.fail(new Error("ACP companion connection timed out."));
        }, 15_000);
      },
    );

    port.onMessage.addListener((envelope) => {
      if (this.port === port) {
        void this.handleEnvelope(envelope);
      }
    });
    port.onDisconnect.addListener(() => {
      if (this.port === port) {
        this.fail(new Error(this.lastChromeError() || "Companion disconnected."));
      }
    });

    return readyPromise;
  }

  private async handleEnvelope(envelope: any) {
    if (!envelope || typeof envelope !== "object") return;
    if (envelope.type === "bridge_ready") {
      clearTimeout(this.readyTimer);
      this.readyTimer = undefined;
      const providers = Array.isArray(envelope.providers)
        ? (envelope.providers as ExtensionAcpProviderInfo[])
        : [];
      this.onEvent({ kind: "connected", providers });
      this.readyResolve?.(providers);
      this.readyResolve = undefined;
      this.readyReject = undefined;
      return;
    }
    if (envelope.type === "provider_ready") {
      clearTimeout(this.providerTimer);
      this.providerTimer = undefined;
      const info = {
        provider: String(envelope.provider ?? ""),
        label: String(envelope.label ?? envelope.provider ?? ""),
        authMode: String(envelope.authMode ?? "local-cli"),
      };
      this.onEvent({ kind: "provider_ready", ...info });
      this.providerResolve?.(info);
      this.providerResolve = undefined;
      this.providerReject = undefined;
      return;
    }
    if (envelope.type === "permission_decision") {
      this.onEvent({
        kind: "permission",
        decision: envelope.decision === "allowed" ? "allowed" : "denied",
        tool: String(envelope.tool ?? "unknown"),
      });
      return;
    }
    if (envelope.type === "bridge_error") {
      this.fail(new Error(String(envelope.message || "Companion bridge error")));
      return;
    }
    if (envelope.type === "browser_tool") {
      const port = this.port;
      const toolId = String(envelope.id ?? "");
      const name = String(envelope.name ?? "");
      const args =
        envelope.arguments && typeof envelope.arguments === "object"
          ? (envelope.arguments as Record<string, unknown>)
          : {};
      if (this.activeTurn) {
        this.activeTurn.toolCalls++;
      }
      this.onEvent({ kind: "tool_call", id: toolId, name, arguments: args });
      try {
        const data = await this.onTool(name, args);
        if (port && this.port === port) {
          port.postMessage({
            type: "browser_tool_result",
            id: toolId,
            ok: true,
            data,
          });
        }
      } catch (err) {
        if (port && this.port === port) {
          port.postMessage({
            type: "browser_tool_result",
            id: toolId,
            ok: false,
            error:
              err instanceof Error ? err.message : "Browser tool execution failed",
          });
        }
      }
      return;
    }
    if (envelope.type !== "acp" || !envelope.message) return;

    const msg = envelope.message;
    if (msg.method === "session/update") {
      const update = msg.params?.update;
      if (update && typeof update === "object") {
        this.onEvent({
          kind: "update",
          sessionId: msg.params?.sessionId,
          update,
        });
        if (this.activeTurn) {
          const kind = update.sessionUpdate;
          if (
            kind === "agent_message_chunk" &&
            update.content?.type === "text" &&
            typeof update.content.text === "string"
          ) {
            this.activeTurn.text += update.content.text;
          } else if (
            kind === "agent_thought_chunk" &&
            update.content?.type === "text" &&
            typeof update.content.text === "string"
          ) {
            this.activeTurn.thoughts.push(update.content.text);
          } else if (kind === "usage_update") {
            this.activeTurn.usage = (update.usage ?? update) as Record<
              string,
              unknown
            >;
          }
        }
      }
      return;
    }

    if (msg.id !== undefined && !msg.method) {
      const item = this.pending.get(msg.id);
      if (!item) return;
      this.pending.delete(msg.id);
      clearTimeout(item.timer);
      if (msg.error) {
        item.reject(new Error(String(msg.error.message || "ACP request error")));
      } else {
        item.resolve(msg.result);
      }
    }
  }

  async selectProvider(
    providerId: string,
    options?: { apiKey?: string },
  ): Promise<{
    provider: { provider: string; label: string; authMode: string };
    init: Record<string, any>;
  }> {
    if (!this.port) throw new Error("Not connected to ACP companion");
    const readyPromise = new Promise<{
      provider: string;
      label: string;
      authMode: string;
    }>((resolve, reject) => {
      this.providerResolve = resolve;
      this.providerReject = reject;
      this.providerTimer = setTimeout(() => {
        this.fail(new Error(`Timed out starting provider ${providerId}`));
      }, 20_000);
    });
    this.port.postMessage({
      type: "select_provider",
      provider: providerId,
      ...(options?.apiKey ? { apiKey: options.apiKey } : {}),
    });
    const provider = await readyPromise;
    const init = await this.request("initialize", {});
    if (init?.protocolVersion !== 1 || !init?.agentCapabilities) {
      this.disconnect();
      throw new Error("Incompatible ACP initialization handshake");
    }
    return { provider, init };
  }

  async newSession(
    options: {
      instructions?: string;
      tools?: ExtensionAcpToolSpec[];
      model?: string;
      effort?: string;
    } = {},
  ): Promise<{
    sessionId: string;
    models: Array<{ modelId: string; name?: string }>;
    configOptions: any[];
    tier?: Record<string, unknown>;
  }> {
    const res = await this.request(
      "session/new",
      {
        ...(options.instructions ? { instructions: options.instructions } : {}),
        ...(options.tools ? { tools: options.tools } : {}),
      },
      30_000,
    );
    const sessionId = String(res?.sessionId ?? "");
    const configOptions: any[] = Array.isArray(res?.configOptions)
      ? res.configOptions
      : [];
    if (options.model) {
      const modelCfg = configOptions.find(
        (c) => c?.category === "model" || c?.id === "model",
      );
      if (modelCfg) {
        await this.request("session/set_config_option", {
          sessionId,
          configId: modelCfg.id,
          value: options.model,
        });
      } else {
        await this.request("session/set_model", {
          sessionId,
          modelId: options.model,
        });
      }
    }
    if (options.effort) {
      const thoughtCfg = configOptions.find(
        (c) =>
          c?.category === "thought_level" ||
          ["effort", "thought_level", "reasoning_effort"].includes(c?.id),
      );
      if (thoughtCfg) {
        await this.request("session/set_config_option", {
          sessionId,
          configId: thoughtCfg.id,
          value: options.effort,
        });
      }
    }
    return {
      sessionId,
      models: Array.isArray(res?.models?.availableModels)
        ? res.models.availableModels
        : [],
      configOptions,
      tier: res?._meta?.antigravity?.tier,
    };
  }

  async prompt(
    sessionId: string,
    text: string,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<ExtensionAcpTurnResult> {
    if (options.signal?.aborted) {
      throw new Error("Turn cancelled");
    }
    const turn = {
      text: "",
      thoughts: [] as string[],
      toolCalls: 0,
      usage: undefined as Record<string, unknown> | undefined,
    };
    this.activeTurn = turn;
    const onAbort = () => this.cancel(sessionId);
    options.signal?.addEventListener("abort", onAbort, { once: true });
    try {
      const res = await this.request(
        "session/prompt",
        { sessionId, prompt: [{ type: "text", text }] },
        options.timeoutMs ?? 90_000,
      );
      return {
        text: turn.text,
        thoughts: turn.thoughts,
        stopReason: String(res?.stopReason ?? "end_turn"),
        usage: (res?.usage ?? turn.usage) as Record<string, unknown> | undefined,
        toolCalls: turn.toolCalls,
      };
    } finally {
      options.signal?.removeEventListener("abort", onAbort);
      if (this.activeTurn === turn) {
        this.activeTurn = undefined;
      }
    }
  }

  request(method: string, params: unknown, timeoutMs = 45_000): Promise<any> {
    if (!this.port) return Promise.reject(new Error("Not connected"));
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        this.disconnect();
        reject(new Error(`${method} timed out`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.port!.postMessage({
          type: "acp",
          message: { jsonrpc: "2.0", id, method, params },
        });
      } catch (err) {
        this.pending.delete(id);
        clearTimeout(timer);
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  cancel(sessionId: string) {
    this.port?.postMessage({
      type: "acp",
      message: {
        jsonrpc: "2.0",
        method: "session/cancel",
        params: { sessionId },
      },
    });
  }

  async closeSession(sessionId: string) {
    if (!this.port) return;
    await this.request("session/close", { sessionId }, 5_000).catch(() => {});
  }

  private fail(error: Error) {
    clearTimeout(this.readyTimer);
    clearTimeout(this.providerTimer);
    this.readyTimer = undefined;
    this.providerTimer = undefined;
    this.readyReject?.(error);
    this.providerReject?.(error);
    this.readyResolve = undefined;
    this.readyReject = undefined;
    this.providerResolve = undefined;
    this.providerReject = undefined;

    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      item.reject(error);
    }
    this.pending.clear();
    const port = this.port;
    this.port = null;
    try {
      port?.disconnect();
    } catch {}
    this.onEvent({ kind: "disconnected", message: error.message });
  }

  disconnect() {
    this.fail(new Error("Disconnected"));
  }
}
