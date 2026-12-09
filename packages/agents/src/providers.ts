import type { BridgeEvent, BridgeToolSpec, LocalBridgeTransport } from "./bridge";

export type AgentModelInfo = {
  id: string;
  label: string;
  providerId: string;
};

export type AgentTurnMessage = {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  name?: string;
  toolCallId?: string;
};

export type AgentTurnRequest = {
  model?: string;
  systemPrompt?: string;
  messages: AgentTurnMessage[];
  tools?: BridgeToolSpec[];
  onTool?: (name: string, args: Record<string, unknown>) => Promise<unknown> | unknown;
  signal?: AbortSignal;
};

export type AgentTurnStreamEvent =
  | { kind: "delta"; text: string }
  | { kind: "thought"; text: string }
  | { kind: "tool_call"; tool: string; args?: Record<string, unknown> }
  | { kind: "tool_result"; tool: string; result: unknown }
  | { kind: "done"; text: string }
  | { kind: "error"; error: string };

export interface AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly kind: "local-bridge" | "host-proxy" | "browser-byok";
  listModels(): Promise<AgentModelInfo[]>;
  runTurn(
    request: AgentTurnRequest,
    onEvent: (event: AgentTurnStreamEvent) => void,
  ): Promise<{ text: string; toolCalls: number }>;
}

export class AcpBridgeAgentProvider implements AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly kind = "local-bridge" as const;
  private readonly transport: LocalBridgeTransport;

  constructor(
    transport: LocalBridgeTransport,
    options: { id?: string; label?: string } = {},
  ) {
    this.transport = transport;
    this.id = options.id ?? `acp:${transport.id}`;
    this.label = options.label ?? "Local ACP Companion";
  }

  async listModels(): Promise<AgentModelInfo[]> {
    const cap = await this.transport.probe();
    return cap.providers.map((p) => ({
      id: p.id,
      label: p.label,
      providerId: this.id,
    }));
  }

  async runTurn(
    request: AgentTurnRequest,
    onEvent: (event: AgentTurnStreamEvent) => void,
  ): Promise<{ text: string; toolCalls: number }> {
    const prompt = request.messages
      .filter((m) => m.role === "user")
      .map((m) => m.content)
      .join("\n\n");

    if (this.transport.runTurn) {
      const res = await this.transport.runTurn({
        prompt,
        systemPrompt: request.systemPrompt,
        tools: request.tools,
        providerId: request.model,
        onTool: request.onTool,
        signal: request.signal,
        onEvent: (ev: BridgeEvent) => {
          if (ev.kind === "delta") onEvent({ kind: "delta", text: ev.text });
          else if (ev.kind === "thought") onEvent({ kind: "thought", text: ev.text });
          else if (ev.kind === "tool_call") {
            onEvent({ kind: "tool_call", tool: ev.tool, args: ev.args });
          } else if (ev.kind === "error") {
            onEvent({ kind: "error", error: ev.error });
          }
        },
      });
      onEvent({ kind: "done", text: res.text });
      return { text: res.text, toolCalls: res.toolCalls };
    }

    const res = await this.transport.request<{ text?: string; toolCalls?: number }>(
      "acp/turn",
      {
        providerId: request.model,
        systemPrompt: request.systemPrompt,
        messages: request.messages,
        tools: request.tools,
      },
    );
    const text = String(res?.text ?? "");
    if (text) onEvent({ kind: "delta", text });
    onEvent({ kind: "done", text });
    return { text, toolCalls: res?.toolCalls ?? 0 };
  }
}

export class HostProxyAgentProvider implements AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly kind = "host-proxy" as const;
  private readonly handler: (
    request: AgentTurnRequest,
    onEvent: (event: AgentTurnStreamEvent) => void,
  ) => Promise<{ text: string; toolCalls: number }>;
  private readonly modelsLoader: () => Promise<AgentModelInfo[]>;

  constructor(options: {
    id?: string;
    label?: string;
    models?: AgentModelInfo[] | (() => Promise<AgentModelInfo[]>);
    runTurn: (
      request: AgentTurnRequest,
      onEvent: (event: AgentTurnStreamEvent) => void,
    ) => Promise<{ text: string; toolCalls: number }>;
  }) {
    this.id = options.id ?? "host-proxy";
    this.label = options.label ?? "Host AI Proxy";
    this.handler = options.runTurn;
    this.modelsLoader =
      typeof options.models === "function"
        ? options.models
        : async () => (Array.isArray(options.models) ? options.models : []);
  }

  async listModels(): Promise<AgentModelInfo[]> {
    return this.modelsLoader();
  }

  async runTurn(
    request: AgentTurnRequest,
    onEvent: (event: AgentTurnStreamEvent) => void,
  ): Promise<{ text: string; toolCalls: number }> {
    return this.handler(request, onEvent);
  }
}

export type DirectBrowserByokConfig = {
  id?: string;
  label?: string;
  baseUrl: string;
  apiKey?: string;
  defaultModel: string;
  models?: string[];
  fetchImpl?: typeof fetch;
  maxToolRounds?: number;
};

export class DirectBrowserByokProvider implements AgentProvider {
  readonly id: string;
  readonly label: string;
  readonly kind = "browser-byok" as const;
  private readonly baseUrl: string;
  private readonly apiKey?: string;
  private readonly defaultModel: string;
  private readonly models: string[];
  private readonly fetchImpl: typeof fetch;
  private readonly maxToolRounds: number;

  constructor(config: DirectBrowserByokConfig) {
    this.id = config.id ?? "browser-byok";
    this.label = config.label ?? "Direct Browser API (BYOK)";
    this.baseUrl = config.baseUrl.replace(/\/+$/, "");
    this.apiKey = config.apiKey;
    this.defaultModel = config.defaultModel;
    this.models = config.models ?? [config.defaultModel];
    this.fetchImpl = config.fetchImpl ?? ((...args) => globalThis.fetch(...args));
    this.maxToolRounds = config.maxToolRounds ?? 6;
  }

  async listModels(): Promise<AgentModelInfo[]> {
    return this.models.map((m) => ({
      id: m,
      label: m,
      providerId: this.id,
    }));
  }

  async runTurn(
    request: AgentTurnRequest,
    onEvent: (event: AgentTurnStreamEvent) => void,
  ): Promise<{ text: string; toolCalls: number }> {
    const history: any[] = [];
    if (request.systemPrompt) {
      history.push({ role: "system", content: request.systemPrompt });
    }
    for (const msg of request.messages) {
      history.push({ role: msg.role, content: msg.content });
    }

    const openAiTools =
      request.tools && request.tools.length > 0
        ? request.tools.map((t) => ({
            type: "function",
            function: {
              name: t.name,
              description: t.description,
              parameters: t.inputSchema,
            },
          }))
        : undefined;

    let fullText = "";
    let toolCalls = 0;

    for (let round = 0; round < this.maxToolRounds; round += 1) {
      const headers: Record<string, string> = {
        "Content-Type": "application/json",
      };
      if (this.apiKey) {
        headers.Authorization = `Bearer ${this.apiKey}`;
      }
      const res = await this.fetchImpl(`${this.baseUrl}/chat/completions`, {
        method: "POST",
        headers,
        signal: request.signal,
        body: JSON.stringify({
          model: request.model || this.defaultModel,
          messages: history,
          ...(openAiTools ? { tools: openAiTools } : {}),
          stream: false,
        }),
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        const msg = `Provider returned ${res.status}${body ? `: ${body.slice(0, 200)}` : ""}`;
        onEvent({ kind: "error", error: msg });
        throw new Error(msg);
      }

      const json = (await res.json()) as any;
      const choice = json?.choices?.[0];
      const message = choice?.message ?? {};
      if (typeof message.content === "string" && message.content.length > 0) {
        fullText += message.content;
        onEvent({ kind: "delta", text: message.content });
      }

      const pendingCalls = Array.isArray(message.tool_calls)
        ? message.tool_calls
        : [];
      if (pendingCalls.length === 0 || !request.onTool) {
        onEvent({ kind: "done", text: fullText });
        return { text: fullText, toolCalls };
      }

      history.push(message);
      for (const tc of pendingCalls) {
        const fnName = String(tc?.function?.name ?? "");
        let parsedArgs: Record<string, unknown> = {};
        try {
          parsedArgs =
            typeof tc?.function?.arguments === "string"
              ? JSON.parse(tc.function.arguments || "{}")
              : {};
        } catch {
          parsedArgs = {};
        }
        toolCalls += 1;
        onEvent({ kind: "tool_call", tool: fnName, args: parsedArgs });
        let output: unknown;
        try {
          output = await request.onTool(fnName, parsedArgs);
        } catch (error) {
          output = {
            error: error instanceof Error ? error.message : String(error),
          };
        }
        onEvent({ kind: "tool_result", tool: fnName, result: output });
        history.push({
          role: "tool",
          tool_call_id: tc.id,
          content: typeof output === "string" ? output : JSON.stringify(output),
        });
      }
    }

    onEvent({ kind: "done", text: fullText });
    return { text: fullText, toolCalls };
  }
}
