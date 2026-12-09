export type BridgeProviderInfo = {
  id: string;
  label: string;
  authMode: string;
};

export type BridgeToolSpec = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
};

export type BridgeEvent =
  | { kind: "connected"; providers: BridgeProviderInfo[] }
  | { kind: "provider_ready"; provider: string; label: string; authMode: string }
  | { kind: "delta"; text: string }
  | { kind: "thought"; text: string }
  | { kind: "tool_call"; tool: string; args?: Record<string, unknown> }
  | { kind: "error"; error: string };

export type BridgeTurnResult = {
  text: string;
  thoughts: string[];
  toolCalls: number;
  usage?: Record<string, unknown>;
  stopReason?: string;
};

export type BridgeCapability = {
  available: boolean;
  reason?: string;
  version?: string;
  providers: BridgeProviderInfo[];
  methods?: string[];
};

export type ChromeExternalPort = {
  onMessage: { addListener(fn: (msg: unknown) => void): void };
  onDisconnect: { addListener(fn: () => void): void };
  postMessage(msg: unknown): void;
  disconnect(): void;
};

export type BridgeTurnRequest = {
  prompt: string;
  systemPrompt?: string;
  tools?: BridgeToolSpec[];
  providerId?: string;
  onEvent?: (event: BridgeEvent) => void;
  onTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  signal?: AbortSignal;
};

export interface LocalBridgeTransport {
  readonly id: string;
  probe(): Promise<BridgeCapability>;
  request<T = unknown>(method: string, params?: Record<string, unknown>): Promise<T>;
  runTurn?(request: BridgeTurnRequest): Promise<BridgeTurnResult>;
  dispose(): void;
}

export function isBridgeVersionAtLeast(actual: string, minimum: string): boolean {
  const a = actual.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const b = minimum.split(".").map((n) => Number.parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(a.length, b.length); i += 1) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x > y) return true;
    if (x < y) return false;
  }
  return true;
}

export type ChromeExtensionBridgeOptions = {
  extensionId: string;
  portName?: string;
  minBridgeVersion?: string;
  sendExternalMessage?: (extId: string, msg: unknown) => Promise<unknown>;
  connectExternalPort?: (extId: string, portName: string) => ChromeExternalPort;
  onEvent?: (event: BridgeEvent) => void;
  onTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
};

export class ChromeExtensionBridgeTransport implements LocalBridgeTransport {
  readonly id = "chrome-extension";
  private readonly extensionId: string;
  private readonly portName: string;
  private readonly minBridgeVersion: string;
  private readonly sendExternalMessageImpl?: (
    extId: string,
    msg: unknown,
  ) => Promise<unknown>;
  private readonly connectPortImpl?: (
    extId: string,
    portName: string,
  ) => ChromeExternalPort;
  private readonly onEvent: (event: BridgeEvent) => void;
  private readonly onTool: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown> | unknown;

  private port?: ChromeExternalPort;
  private nextId = 1;
  private readyResolve?: (providers: BridgeProviderInfo[]) => void;
  private readyReject?: (err: Error) => void;
  private readyTimer?: ReturnType<typeof setTimeout>;
  private providerResolve?: (info: BridgeProviderInfo) => void;
  private providerReject?: (err: Error) => void;
  private providerTimer?: ReturnType<typeof setTimeout>;
  private turnResolve?: (result: BridgeTurnResult) => void;
  private turnReject?: (err: Error) => void;
  private turnToolHandler?: (
    name: string,
    args: Record<string, unknown>,
  ) => Promise<unknown> | unknown;
  private turnEventHandler?: (event: BridgeEvent) => void;
  private activeTurn?: {
    text: string;
    thoughts: string[];
    toolCalls: number;
    usage?: Record<string, unknown>;
  };

  constructor(options: ChromeExtensionBridgeOptions) {
    this.extensionId = options.extensionId;
    this.portName = options.portName ?? "cue2code-acp-v1";
    this.minBridgeVersion = options.minBridgeVersion ?? "0.2.0";
    this.sendExternalMessageImpl = options.sendExternalMessage;
    this.connectPortImpl = options.connectExternalPort;
    this.onEvent = options.onEvent ?? (() => {});
    this.onTool =
      options.onTool ??
      (async () => {
        throw new Error("No browser tool handler registered.");
      });
  }

  private async sendMessage(msg: unknown): Promise<any> {
    if (this.sendExternalMessageImpl) {
      return this.sendExternalMessageImpl(this.extensionId, msg);
    }
    const chromeObj = (globalThis as any).chrome;
    if (!chromeObj?.runtime?.sendMessage) {
      return undefined;
    }
    return new Promise((resolve) => {
      chromeObj.runtime.sendMessage(this.extensionId, msg, (resp: unknown) => {
        resolve(resp);
      });
    });
  }

  async probe(): Promise<BridgeCapability> {
    if (!this.extensionId.trim()) {
      return {
        available: false,
        providers: [],
        reason: "No Chromium extension ID configured.",
      };
    }
    const pong = await this.sendMessage({ type: "ping" });
    if (!pong?.ok) {
      return {
        available: false,
        providers: [],
        reason: "Chromium extension bridge did not respond.",
      };
    }
    const version = String(pong.version ?? "");
    if (version && !isBridgeVersionAtLeast(version, this.minBridgeVersion)) {
      return {
        available: false,
        version,
        providers: [],
        reason: `Bridge version ${version} is older than required ${this.minBridgeVersion}.`,
      };
    }
    const resp = await this.sendMessage({ type: "acp.list_providers" });
    const providers = Array.isArray(resp?.providers)
      ? (resp.providers as BridgeProviderInfo[])
      : [];
    return {
      available: true,
      version: version || undefined,
      providers,
    };
  }

  private openPort(): ChromeExternalPort {
    if (this.connectPortImpl) {
      return this.connectPortImpl(this.extensionId, this.portName);
    }
    const chromeObj = (globalThis as any).chrome;
    if (!chromeObj?.runtime?.connect) {
      throw new Error("Chrome runtime.connect is not available in this browser.");
    }
    return chromeObj.runtime.connect(this.extensionId, { name: this.portName });
  }

  async connect(): Promise<BridgeProviderInfo[]> {
    if (this.port) return [];
    const port = this.openPort();
    this.port = port;
    const readyPromise = new Promise<BridgeProviderInfo[]>((resolve, reject) => {
      this.readyResolve = resolve;
      this.readyReject = reject;
      this.readyTimer = setTimeout(() => {
        this.fail(new Error("Bridge connection timed out."));
      }, 15_000);
    });
    port.onMessage.addListener((envelope) => {
      if (this.port === port) {
        void this.handleEnvelope(envelope);
      }
    });
    port.onDisconnect.addListener(() => {
      if (this.port === port) {
        this.fail(new Error("Bridge companion disconnected."));
      }
    });
    return readyPromise;
  }

  async request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    if (method === "bridge/ping") {
      return (await this.probe()) as T;
    }
    if (!this.port) {
      await this.connect();
    }
    const id = this.nextId++;
    this.port!.postMessage({ type: "acp_request", id, method, params });
    return { sent: true, id } as T;
  }

  async runTurn(request: BridgeTurnRequest): Promise<BridgeTurnResult> {
    if (!this.port) {
      await this.connect();
    }
    this.turnToolHandler = request.onTool;
    this.turnEventHandler = request.onEvent;
    if (request.providerId) {
      await this.startProvider(request.providerId, {
        systemPrompt: request.systemPrompt,
        tools: request.tools,
      });
    }
    this.activeTurn = { text: "", thoughts: [], toolCalls: 0 };
    return new Promise<BridgeTurnResult>((resolve, reject) => {
      this.turnResolve = resolve;
      this.turnReject = reject;
      const id = this.nextId++;
      this.port!.postMessage({
        type: "acp_turn",
        id,
        prompt: request.prompt,
        systemPrompt: request.systemPrompt,
        tools: request.tools,
      });
    });
  }

  async startProvider(
    providerId: string,
    options?: { systemPrompt?: string; tools?: BridgeToolSpec[] },
  ): Promise<BridgeProviderInfo> {
    if (!this.port) await this.connect();
    return new Promise<BridgeProviderInfo>((resolve, reject) => {
      this.providerResolve = resolve;
      this.providerReject = reject;
      this.providerTimer = setTimeout(() => {
        this.providerResolve = undefined;
        this.providerReject = undefined;
        reject(new Error(`Timed out starting provider ${providerId}.`));
      }, 20_000);
      this.port!.postMessage({
        type: "acp_start",
        id: this.nextId++,
        providerId,
        instructions: options?.systemPrompt,
        tools: options?.tools,
      });
    });
  }

  private async handleEnvelope(envelope: any): Promise<void> {
    if (!envelope || typeof envelope !== "object") return;
    if (envelope.type === "bridge_ready") {
      clearTimeout(this.readyTimer);
      const providers = Array.isArray(envelope.providers)
        ? (envelope.providers as BridgeProviderInfo[])
        : [];
      this.onEvent({ kind: "connected", providers });
      this.readyResolve?.(providers);
      this.readyResolve = undefined;
      this.readyReject = undefined;
      return;
    }
    if (envelope.type === "provider_ready") {
      clearTimeout(this.providerTimer);
      const info: BridgeProviderInfo = {
        id: String(envelope.provider ?? ""),
        label: String(envelope.label ?? envelope.provider ?? ""),
        authMode: String(envelope.authMode ?? "local"),
      };
      const event: BridgeEvent = {
        kind: "provider_ready",
        provider: info.id,
        label: info.label,
        authMode: info.authMode,
      };
      this.onEvent(event);
      this.turnEventHandler?.(event);
      this.providerResolve?.(info);
      this.providerResolve = undefined;
      this.providerReject = undefined;
      return;
    }
    if (envelope.type === "delta" && typeof envelope.text === "string") {
      if (this.activeTurn) this.activeTurn.text += envelope.text;
      const ev: BridgeEvent = { kind: "delta", text: envelope.text };
      this.onEvent(ev);
      this.turnEventHandler?.(ev);
      return;
    }
    if (envelope.type === "thought" && typeof envelope.text === "string") {
      if (this.activeTurn) this.activeTurn.thoughts.push(envelope.text);
      const ev: BridgeEvent = { kind: "thought", text: envelope.text };
      this.onEvent(ev);
      this.turnEventHandler?.(ev);
      return;
    }
    if (envelope.type === "tool_call") {
      const toolName = String(envelope.tool ?? "");
      const args =
        envelope.args && typeof envelope.args === "object"
          ? (envelope.args as Record<string, unknown>)
          : {};
      if (this.activeTurn) this.activeTurn.toolCalls += 1;
      const ev: BridgeEvent = { kind: "tool_call", tool: toolName, args };
      this.onEvent(ev);
      this.turnEventHandler?.(ev);
      try {
        const handler = this.turnToolHandler ?? this.onTool;
        const result = await handler(toolName, args);
        this.port?.postMessage({
          type: "tool_result",
          id: envelope.id,
          ok: true,
          result,
        });
      } catch (error) {
        this.port?.postMessage({
          type: "tool_result",
          id: envelope.id,
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      }
      return;
    }
    if (envelope.type === "turn_done") {
      const result: BridgeTurnResult = {
        text: this.activeTurn?.text ?? String(envelope.text ?? ""),
        thoughts: this.activeTurn?.thoughts ?? [],
        toolCalls: this.activeTurn?.toolCalls ?? 0,
        usage: envelope.usage ?? this.activeTurn?.usage,
        stopReason: envelope.stopReason,
      };
      this.activeTurn = undefined;
      this.turnResolve?.(result);
      this.turnResolve = undefined;
      this.turnReject = undefined;
      return;
    }
    if (envelope.type === "error") {
      this.fail(new Error(String(envelope.error ?? "Bridge error.")));
    }
  }

  private fail(err: Error): void {
    clearTimeout(this.readyTimer);
    clearTimeout(this.providerTimer);
    this.onEvent({ kind: "error", error: err.message });
    this.turnEventHandler?.({ kind: "error", error: err.message });
    this.readyReject?.(err);
    this.providerReject?.(err);
    this.turnReject?.(err);
    this.readyResolve = undefined;
    this.readyReject = undefined;
    this.providerResolve = undefined;
    this.providerReject = undefined;
    this.turnResolve = undefined;
    this.turnReject = undefined;
  }

  dispose(): void {
    clearTimeout(this.readyTimer);
    clearTimeout(this.providerTimer);
    try {
      this.port?.disconnect();
    } catch {
      /* ignore */
    }
    this.port = undefined;
  }
}

export type HttpWsBridgeOptions = {
  /** WebSocket endpoint, e.g. `ws://127.0.0.1:4319/bridge`. */
  url: string;
  /** Cryptographic pairing token printed by `@cue2code/companion`. */
  token: string;
  /** Optional custom WebSocket constructor (defaults to globalThis.WebSocket). */
  WebSocketImpl?: typeof WebSocket;
  requestTimeoutMs?: number;
};

type PendingRpc = {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: ReturnType<typeof setTimeout>;
};

export class HttpWsBridgeTransport implements LocalBridgeTransport {
  readonly id = "http-ws";
  private readonly url: string;
  private readonly token: string;
  private readonly WebSocketImpl?: typeof WebSocket;
  private readonly requestTimeoutMs: number;
  private ws?: WebSocket;
  private connectPromise?: Promise<WebSocket>;
  private nextId = 1;
  private readonly pending = new Map<number, PendingRpc>();
  private readonly notificationListeners = new Set<(method: string, params: any) => void>();

  constructor(options: HttpWsBridgeOptions) {
    this.url = options.url;
    this.token = options.token;
    this.WebSocketImpl = options.WebSocketImpl;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 30_000;
  }

  onNotification(listener: (method: string, params: any) => void): () => void {
    this.notificationListeners.add(listener);
    return () => this.notificationListeners.delete(listener);
  }

  private async ensureSocket(): Promise<WebSocket> {
    if (this.ws && this.ws.readyState === 1) {
      return this.ws;
    }
    if (this.connectPromise) {
      return this.connectPromise;
    }
    const Ctor = this.WebSocketImpl ?? globalThis.WebSocket;
    if (!Ctor) {
      throw new Error("WebSocket is not available in this runtime.");
    }
    const urlObj = new URL(this.url);
    if (this.token) {
      urlObj.searchParams.set("token", this.token);
    }

    this.connectPromise = new Promise<WebSocket>((resolve, reject) => {
      const ws = new Ctor(urlObj.toString());
      const onOpen = () => {
        cleanup();
        this.ws = ws;
        resolve(ws);
      };
      const onError = () => {
        cleanup();
        reject(new Error(`Failed to connect to companion at ${this.url}`));
      };
      const cleanup = () => {
        ws.removeEventListener("open", onOpen);
        ws.removeEventListener("error", onError);
        this.connectPromise = undefined;
      };
      ws.addEventListener("open", onOpen);
      ws.addEventListener("error", onError);
      ws.addEventListener("message", (event) => {
        this.handleMessage(String(event.data ?? ""));
      });
      ws.addEventListener("close", () => {
        if (this.ws === ws) this.ws = undefined;
        for (const [id, entry] of this.pending.entries()) {
          clearTimeout(entry.timer);
          entry.reject(new Error("Companion WebSocket connection closed."));
          this.pending.delete(id);
        }
      });
    });

    return this.connectPromise;
  }

  private handleMessage(raw: string): void {
    let msg: any;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg && typeof msg.id === "number" && this.pending.has(msg.id)) {
      const entry = this.pending.get(msg.id)!;
      this.pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.error) {
        entry.reject(
          new Error(
            typeof msg.error === "string"
              ? msg.error
              : String(msg.error?.message ?? "Companion RPC error"),
          ),
        );
      } else {
        entry.resolve(msg.result);
      }
      return;
    }
    if (msg && typeof msg.method === "string") {
      for (const listener of this.notificationListeners) {
        listener(msg.method, msg.params);
      }
    }
  }

  async probe(): Promise<BridgeCapability> {
    try {
      const caps = await this.request<{
        version?: string;
        providers?: BridgeProviderInfo[];
        methods?: string[];
      }>("bridge/capabilities");
      return {
        available: true,
        version: caps?.version,
        providers: Array.isArray(caps?.providers) ? caps.providers : [],
        methods: Array.isArray(caps?.methods) ? caps.methods : [],
      };
    } catch (error) {
      return {
        available: false,
        providers: [],
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }

  async request<T = unknown>(
    method: string,
    params?: Record<string, unknown>,
  ): Promise<T> {
    const ws = await this.ensureSocket();
    const id = this.nextId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Companion request "${method}" timed out.`));
      }, this.requestTimeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      ws.send(JSON.stringify({ jsonrpc: "2.0", id, method, params: params ?? {} }));
    });
  }

  dispose(): void {
    for (const [, entry] of this.pending) {
      clearTimeout(entry.timer);
      entry.reject(new Error("Companion transport disposed."));
    }
    this.pending.clear();
    try {
      this.ws?.close();
    } catch {
      /* ignore */
    }
    this.ws = undefined;
  }
}
