export type AgentActivityStep = {
  id: string;
  kind: "tool" | "search" | "reasoning" | "audit" | "revision" | "stage" | "error";
  label: string;
  state: "running" | "complete" | "failed" | "interrupted";
  at: number;
  durationMs?: number;
  nested?: boolean;
  preview?: string;
  input?: unknown;
  output?: unknown;
  text?: string;
};
export type AgentActivityData = {
  traceId: string;
  status: string;
  label: string;
  startedAt: number;
  endedAt: number | null;
  serverNow: number;
  steps: AgentActivityStep[];
  detailsHidden: boolean;
  hasReasoningSummary: boolean;
  liveReasoning?: {
    text: string;
    source: "reasoning" | "stage";
    running: boolean;
  };
};
