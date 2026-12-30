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
    /**
     * Run the job no sooner than this. A host must honor it for its fallback too:
     * a rating drain that is waiting for a verdict requeues itself with a delay.
     */
    options?: { delayMs?: number },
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
  /** Identifies the root assessment when a request belongs to a revisit chain. */
  rootAttemptId?: string;
  /** Identifies the saved recommendation when a request belongs to an assessment. */
  attemptPrescriptionId?: string;
  demonstration?: boolean;
  /** Identifies a problem search before an assessment exists. */
  practiceSearchId?: string;
  /** Stable across tool rounds and nested agent calls for one interaction. */
  interactionId?: string;
  /** Stable across upstream retries within one model call. */
  requestId?: string;
  /** Routing choice before the gateway applies failover. */
  originalProviderId?: string;
  originalRawModel?: string;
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
      cachedInputTokens?: number;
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

export interface TraceStoragePolicy {
  /** Maximum serialized UTF-8 bytes allowed per stored trace event. */
  maxEventBytes?: number;
  /** Maximum traversal nodes when stripping/redacting nested trace payloads. */
  maxTraversalNodes?: number;
  /** Replace identical same-run `turn.input.payload` with a reference to committed `request.input`. */
  dedupTurnInputRefs?: boolean;
  /** Intern stage-distinct static prompts and schemas in `trace_static_blobs`. */
  internStaticBlobs?: boolean;
}

export interface SanitizationMetricEvent {
  kind:
    | "trace.event.compacted"
    | "trace.event.field_omitted"
    | "model.echo.overlap";
  eventKind?: string;
  role?: string;
  bytesBefore?: number;
  bytesAfter?: number;
  staticRefHit?: boolean;
  turnInputRefHit?: boolean;
  hit?: boolean;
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
  /** Number of decimal places that can be displayed. Defaults to zero. */
  fractionDigits?: number;
  /** An optional explanation shown in settings. */
  description?: string;
}

/** Advises the host when a search or a newly saved practice assessment starts. */
export interface PracticeSessionUsage {
  beginSearch(input: { searchId: string; previousSearchId?: string }): Promise<void>;
  endSearch(input: { searchId: string; outcome: "ready" | "failed" }): Promise<void>;
  launch(input: {
    attemptId: string;
    rootAttemptId?: string;
    searchId?: string;
  }): Promise<void>;
}

/** How much of the AI a host provides the current account has used. */
export interface AiAllowance {
  meters: AiAllowanceMeter[];
  /** This report is informational and its limits are not enforced. */
  preview?: boolean;
  /** When the allowance starts again, as epoch milliseconds. */
  resetsAt?: number;
}

/** A practice profile that the host keeps for the current account. */
export interface HostedPracticeProfile {
  /** Opaque, browser-safe ID. */
  id: string;
  name: string;
  /** Epoch milliseconds. */
  createdAt: number;
  lastUsedAt: number;
  /** The profile every account starts with. It cannot be removed. */
  isDefault: boolean;
}

/**
 * Practice profiles kept by the host instead of the local registry.
 *
 * The host owns the list, which profile a request is bound to, and each profile's
 * storage. The app keeps the practice behavior: it reads each profile's summary and
 * seeds a new profile through `withProfile`. Every method acts on the current account
 * only and rejects a profile that does not belong to it.
 */
export interface PracticeProfileHost {
  list(): Promise<HostedPracticeProfile[]>;
  /** Add an empty profile. It does not become the selected one. */
  create(name: string): Promise<HostedPracticeProfile>;
  /** Make the profile the one new pages open. Open pages keep the profile they loaded. */
  select(profileId: string): Promise<void>;
  rename(profileId: string, name: string): Promise<void>;
  /** Remove the profile and its practice data. The default profile cannot be removed. */
  remove(profileId: string): Promise<void>;
  /** Run `fn` with the profile's storage bound in place of the request's own. */
  withProfile<T>(profileId: string, fn: () => Promise<T>): Promise<T>;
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
  /**
   * Lets the account create, switch, rename and remove practice profiles in a runtime
   * without local profiles. A host that leaves this out keeps the single bound profile.
   */
  practiceProfiles?: PracticeProfileHost;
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
  practiceSessionUsage?: PracticeSessionUsage;
  tracePreprocessor?: TracePreprocessor;
  traceStoragePolicy?: TraceStoragePolicy;
  observeSanitizationMetric?: (metric: SanitizationMetricEvent) => void;
}
