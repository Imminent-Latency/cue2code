import type { AgentSettings } from "../agent-settings";
import type { ResolvedOpenAiCompatProvider } from "../openai-compat-store";

export interface RuntimeCapabilities {
  localLsp: boolean;
  localRunners: boolean;
  localCliAgents: boolean;
  localProfiles: boolean;
  localSnapshots: boolean;
  aocWorkspaces: boolean;
  backgroundWarmups: boolean;
  evalSuite: boolean;
  questionReviewConcurrency: number;
}

export type PlatformCapability = keyof Omit<
  RuntimeCapabilities,
  "questionReviewConcurrency"
>;

export type LlmPriority = "interactive" | "background";

export type JobKind =
  | "rating-drain"
  | "debrief-warmup"
  | "solving-chunk"
  | (string & {});

export interface JobDispatcher {
  dispatch(
    kind: JobKind,
    payload: Record<string, unknown>,
    fallback: () => Promise<void>,
  ): Promise<{ dispatched: boolean }>;
}

export interface RunCoordinator {
  acquireLock(
    key: string,
    ttlMs?: number,
  ): Promise<{ release: () => Promise<void> } | null>;
  registerAbort(key: string): {
    signal: AbortSignal;
    release: () => Promise<void>;
  };
  requestAbort(key: string): Promise<boolean>;
  isAbortRequested(key: string): Promise<boolean>;
}

export interface LlmRequestContext {
  providerId: string;
  modelId: string;
  rawModel: string;
  role?: string;
  kind?: string;
  attemptId?: string;
  priority: LlmPriority;
  effort?: string;
}

export interface LlmBeforeRequestResult {
  release?: () => Promise<void> | void;
  overrideProviderId?: string;
  overrideRawModel?: string;
  extraHeaders?: Record<string, string>;
}

export interface LlmUpstreamErrorInfo {
  status?: number;
  message: string;
  retryable: boolean;
}

export type LlmUpstreamErrorDecision =
  | { action: "retry"; providerId: string; rawModel: string }
  | { action: "abort"; reason?: string }
  | void;

export interface LlmGatewayHooks {
  beforeRequest?(
    ctx: LlmRequestContext,
    signal?: AbortSignal,
  ): Promise<LlmBeforeRequestResult | void>;
  onUpstreamError?(
    ctx: LlmRequestContext,
    err: LlmUpstreamErrorInfo,
  ): Promise<LlmUpstreamErrorDecision>;
  afterResponse?(
    ctx: LlmRequestContext,
    usage: {
      inputTokens?: number;
      outputTokens?: number;
      durationMs: number;
    },
  ): Promise<void> | void;
}

export interface TracePreprocessor {
  preprocess(event: {
    type: string;
    role: string;
    kind: string;
    payload: unknown;
  }): unknown;
}

export interface AiPreferences {
  mode: "managed" | "custom";
  allowManagedFallback: boolean;
}

/** One thing a host counts against an account's AI allowance. */
export interface AiAllowanceMeter {
  /** Stable key, for example `requests`. */
  id: string;
  /** Lower-case plural noun for the figures, for example `requests`. */
  unit: string;
  used: number;
  limit: number;
}

/** How much of the AI a host provides the current account has used. */
export interface AiAllowance {
  meters: AiAllowanceMeter[];
  /** When the allowance starts again, as epoch milliseconds. */
  resetsAt?: number;
}

export interface PlatformContext {
  aiConfiguration?: AiPreferences & { label: string; available: boolean };
  saveAiPreferences?: (preferences: AiPreferences) => Promise<void>;
  /**
   * The account's use of the AI the host provides. A host that does not meter
   * AI leaves this out. It returns null when no allowance applies right now,
   * for example while the account uses its own provider.
   */
  readAiAllowance?: () => Promise<AiAllowance | null> | AiAllowance | null;
  defaultAgentModel?: string;
  resolveAgentModel?: (model: string) => string;
  resolveInternalProvider?: (id: string) => ResolvedOpenAiCompatProvider | undefined;
  capabilities?: Partial<RuntimeCapabilities>;
  requestAuthorized?: (req: Request) => Promise<void> | void;
  tenantId?: string;
  /** Opaque, browser-safe ID of the practice profile bound to this request. */
  practiceProfileId?: string;
  readAgentSettings?: () => AgentSettings;
  saveAgentSettings?: (
    settings: AgentSettings,
  ) => Promise<AgentSettings> | AgentSettings;
  readOpenAiCompatProviders?: () => ResolvedOpenAiCompatProvider[];
  upsertOpenAiCompatProvider?: (
    input: unknown,
  ) => Promise<ResolvedOpenAiCompatProvider> | ResolvedOpenAiCompatProvider;
  deleteOpenAiCompatProvider?: (id: string) => Promise<boolean> | boolean;
  jobDispatcher?: JobDispatcher;
  runCoordinator?: RunCoordinator;
  llmGateway?: LlmGatewayHooks;
  tracePreprocessor?: TracePreprocessor;
}
