import type { AgentChoice, AgentProviderId } from "../agent-settings";

export type ToolExecutionMode = "read-only-parallel" | "stateful-serial";

export type HarnessTraceSink = {
  event: (kind: string, data?: unknown) => void;
};

export type ToolDeclaration = {
  type: "function";
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mode?: ToolExecutionMode;
};

export type ToolResult<TOutput = unknown> = {
  ok: boolean;
  data: TOutput;
};

export type ToolExecutionContext = {
  signal?: AbortSignal;
  trace?: HarnessTraceSink;
};

export type ToolSpec<TInput = unknown, TOutput = unknown> = {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  mode: ToolExecutionMode;
  execute: (input: TInput, ctx: ToolExecutionContext) => Promise<ToolResult<TOutput>>;
};

export type ToolCallRequest = {
  id: string;
  name: string;
  rawArguments: string;
};

export type ToolCallDispatchEntry<TOutput = unknown> = {
  callId: string;
  toolName: string;
  parsedArgs: unknown;
  argError?: string;
  mode: ToolExecutionMode;
  ok: boolean;
  data: TOutput;
  serializedContent: string;
  durationMs: number;
  truncated: boolean;
};

export type RoundBudget = {
  maxRounds: number;
  maxConcurrentTools: number;
  maxBatchOutputBytes: number;
  maxCallsPerRound?: number;
  deadlineMs: number;
};

export const DEFAULT_ROUND_BUDGET: Omit<RoundBudget, "deadlineMs"> = {
  maxRounds: 10,
  maxConcurrentTools: 8,
  maxBatchOutputBytes: 40_000,
  maxCallsPerRound: 24,
};

export type BatchDispatchResult = {
  entries: ToolCallDispatchEntry[];
  totalBytes: number;
  truncatedCount: number;
  parallelCount: number;
  serialCount: number;
};

export type TransportMessage =
  | { role: "system" | "user" | "assistant"; content: string | null; tool_calls?: unknown[] }
  | { role: "tool"; tool_call_id: string; content: string };

export type TransportTurnResponse = {
  text: string;
  toolCalls: ToolCallRequest[];
  finishReason?: string | null;
  usage?: {
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningOutputTokens: number;
    totalTokens: number;
  };
};

export interface ModelTransport {
  readonly id: AgentProviderId;
  generateTurn(req: {
    choice: AgentChoice;
    systemPrompt: string;
    messages: TransportMessage[];
    tools?: ToolDeclaration[];
    outputJsonSchema?: Record<string, unknown>;
    signal?: AbortSignal;
    timeoutMs: number;
  }): Promise<TransportTurnResponse>;
}

const DEFAULT_SERIAL_TOOLS = new Set([
  "run_notebook",
  "verify_trace_math",
  "suggest_coaching_preference",
]);

const SERIAL_PREFIXES = ["save_", "write_", "update_", "commit_", "set_"];

/** Classifies whether a tool call can safely execute concurrently with peers in the same round. */
export function classifyToolExecutionMode(
  toolName: string,
  overrides?: Record<string, ToolExecutionMode>,
): ToolExecutionMode {
  if (overrides?.[toolName]) return overrides[toolName]!;
  if (DEFAULT_SERIAL_TOOLS.has(toolName)) return "stateful-serial";
  if (SERIAL_PREFIXES.some((p) => toolName.startsWith(p))) {
    return "stateful-serial";
  }
  return "read-only-parallel";
}
