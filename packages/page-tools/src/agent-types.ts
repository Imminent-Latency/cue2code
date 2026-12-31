import type {
  InspectedElement,
  PageAnnotation,
  PageRegionSelection,
  ViewportSize,
} from "./types";

export type AgentProtocol = "a2a" | "acp";

export type AgentAuthConfig =
  | { kind: "none" }
  | { kind: "bearer"; token: string }
  | { kind: "header"; headerName: string; value: string };

export type A2aSkillSummary = {
  id: string;
  name?: string;
  description?: string;
};

export type A2aAgentCardSummary = {
  name: string;
  description?: string;
  version?: string;
  rpcUrl: string;
  protocolVersion?: string;
  streaming: boolean;
  skills: A2aSkillSummary[];
  raw?: unknown;
};

export type A2aAgentTarget = {
  id: string;
  protocol: "a2a";
  name: string;
  url: string;
  rpcUrl?: string;
  /** The JSON-RPC interface version. Targets without one use A2A 0.3. */
  protocolVersion?: string;
  transportMode?: "auto" | "direct" | "proxy";
  auth?: AgentAuthConfig;
  description?: string;
  streaming?: boolean;
  skills?: A2aSkillSummary[];
};

export type AcpPermissionMode = "workspace-write" | "read-only";

export type AcpAgentTarget = {
  id: string;
  protocol: "acp";
  name: string;
  providerId: string;
  cwd?: string;
  model?: string;
  permissionMode?: AcpPermissionMode;
  description?: string;
};

export type AgentTarget = A2aAgentTarget | AcpAgentTarget;

export type AcpProviderDescriptor = {
  id: string;
  label: string;
  installed: boolean;
  detail?: string;
};

export type AcpDiscoveryResult = {
  available: boolean;
  workspaceDir?: string;
  providers: AcpProviderDescriptor[];
  reason?: string;
};

export type AgentFeedbackAttachment = {
  kind: "image";
  mimeType: string;
  dataUrl: string;
  name?: string;
};

type FeedbackItem<T> = Omit<T, "url"> & { url?: string };

export type AgentFeedbackPayload = {
  markdown: string;
  prompt?: string;
  structured: {
    url?: string;
    pageTitle?: string;
    viewport?: ViewportSize;
    pageWidth?: number;
    selectedElement?: InspectedElement<unknown, unknown>;
    annotations: FeedbackItem<PageAnnotation<unknown, unknown>>[];
    regions?: FeedbackItem<PageRegionSelection<unknown, unknown>>[];
    sketchStrokeCount?: number;
  };
  attachments?: AgentFeedbackAttachment[];
};

export type AgentRunStatus =
  | "idle"
  | "connecting"
  | "submitted"
  | "working"
  | "input-required"
  | "completed"
  | "failed"
  | "canceled";

export type AgentArtifact = {
  id: string;
  name?: string;
  mimeType?: string;
  text?: string;
  data?: unknown;
  uri?: string;
};

export type AgentToolStep = {
  id: string;
  title: string;
  kind?: string;
  status: "running" | "completed" | "failed";
  detail?: string;
};

export type AgentStreamEvent =
  | { type: "session"; sessionId?: string; contextId?: string; taskId?: string }
  | { type: "status"; status: AgentRunStatus; message?: string }
  /** Something the user should know about this turn that did not stop it. */
  | { type: "notice"; message: string }
  | { type: "thought"; delta: string }
  | { type: "text"; delta: string; replace?: boolean }
  | { type: "tool"; step: AgentToolStep }
  | { type: "artifact"; artifact: AgentArtifact; append?: boolean }
  | { type: "done"; status: AgentRunStatus; text?: string }
  | { type: "error"; message: string };

export type AgentUsedTransport = "direct" | "proxy" | "local-acp";

export type AgentRunTurnRequest<TTarget extends AgentTarget = AgentTarget> = {
  target: TTarget;
  feedback?: AgentFeedbackPayload;
  followUpText?: string;
  sessionId?: string;
  contextId?: string;
  taskId?: string;
  signal?: AbortSignal;
  onEvent?: (event: AgentStreamEvent) => void;
};

export type AgentRunTurnResult = {
  status: AgentRunStatus;
  text: string;
  thoughts: string[];
  tools: AgentToolStep[];
  artifacts: AgentArtifact[];
  sessionId?: string;
  contextId?: string;
  taskId?: string;
  usedTransport?: AgentUsedTransport;
  error?: string;
};

export type AgentCancelRequest<TTarget extends AgentTarget = AgentTarget> = {
  target: TTarget;
  sessionId?: string;
  taskId?: string;
};

export type AgentClientAdapter<TTarget extends AgentTarget = AgentTarget> = {
  sendTurn: (request: AgentRunTurnRequest<TTarget>) => Promise<AgentRunTurnResult>;
  cancel: (request: AgentCancelRequest<TTarget>) => Promise<void>;
};
