import type { ResearchBundle } from "./research-types";
import type { LanguageId } from "./languages";
export type Phase = "active" | "paused" | "review" | "learn" | "complete";
export type Exposure = "new" | "revisit" | "solved" | "unknown";
export type Edit = { offset: number; length: number; text: string };
export type EditorSelection = {
  startLine: number;
  startColumn: number;
  endLine: number;
  endColumn: number;
  text: string;
};
export type EditorContextDraft = {
  file: string;
  cursor: { line: number; column: number; lineText: string };
  selection?: EditorSelection;
};
export type EditorChatContext = EditorContextDraft & {
  source: "recording" | "coached";
  seq?: number;
};
export type EvidenceEvent = {
  seq: number;
  at: number;
  type:
    | "edit"
    | "focus"
    | "pause-activity"
    | "pause"
    | "resume"
    | "run"
    | "submit"
    | "assistance"
    | "finish"
    | "recover";
  edits?: Edit[];
  version?: number;
  origin?: string;
  detail?: string;
  jobId?: string;
  assistanceId?: string;
  assistanceStage?: "request" | "response";
};
export type JavaHelp = {
  research?: ResearchBundle;
  id: string;
  threadId?: string;
  question: string;
  requestSeq: number;
  askedAt: number;
  state: "pending" | "ready" | "failed";
  answer?: string;
  chatTitle?: string;
  kind?: "reference" | "clarification" | "redirect";
  topics?: string[];
  sources?: string[];
  model?: string;
  effort?: string;
  generatedAt?: number;
  deliveredAt?: number;
  responseSeq?: number;
  error?: string;
  editor?: EditorChatContext;
};
export type Problem = {
  questionId: string;
  questionFrontendId: string;
  title: string;
  titleSlug: string;
  difficulty: string;
  content: string;
  javaStarter: string;
  cppStarter?: string | null;
  starters?: Partial<Record<LanguageId, string | null>>;
  exampleInputs: { raw: string };
  metadata?: {
    params?: { name: string; type: string }[];
    systemdesign?: boolean;
  } | null;
  topicTags?: { name: string; slug?: string }[];
  acRate?: number;
  locked?: boolean;
  supportCode?: Partial<Record<LanguageId, string>>;
  contentSha256?: string;
  contentLength?: number;
  firstParty?: boolean;
};
export type JudgeJob = {
  id: string;
  kind: "run" | "submit";
  state: string;
  remoteId?: string | number;
  source: string;
  sourceSha256?: string;
  input?: string;
  seq: number;
  createdAt: number;
  result?: Record<string, unknown>;
  summary?: { verdict: string };
  url?: string;
  sourceVerification?: { matches: boolean; questionMatches: boolean };
  error?: string;
};
export type Finding = {
  skill: string;
  observation: string;
  evidence: number[];
  learnerEvidence?: { messageId: string; quote: string }[];
};
export type Moment = {
  seq: number;
  endSeq?: number | null;
  label: string;
  observation: string;
  interpretation: string;
  question: string;
  confidence: "low" | "medium" | "high";
};
export type Evaluation = {
  questionReview?: import("./question-review").QuestionReview;
  development?: import("./reflection-development").ReflectionDevelopment;
  research?: ResearchBundle;
  summary: string;
  strengths: Finding[];
  gaps: Finding[];
  moments: Moment[];
  exercise: { skill: string; title: string; prompt: string; rubric?: string };
  model?: string;
  effort?: string;
  version: string;
  createdAt: number;
  evidenceThrough: number;
  exposureRevision?: number;
  debriefStatus?: "pending" | "ready" | "failed";
  debriefError?: string;
  debriefSynthesizedAt?: number;
  debriefModel?: string;
  debriefEffort?: string;
};
export type Annotation = {
  id: string;
  seq: number;
  judgement: "agree" | "correct" | "unsure";
  comment: string;
  createdAt: number;
  interpretationVisible: boolean;
  interpretation?: string;
  evaluationRevision?: number;
};
export type Followup = {
  research?: ResearchBundle;
  evaluationRevision?: number;
  answer: string;
  answeredAt: number;
  feedback?: string;
  outcome?: "independent" | "partial" | "needs-practice" | "unassessed";
  next?: {
    title: string;
    slug: string;
    reason: string;
    revisitAt: number;
    research?: ResearchBundle;
  };
  coachedCode?: string;
  messages?: CoachingMessage[];
  plannedAfter?: string;
};
export type Understanding = {
  status: "sufficient" | "needs-evidence";
  summary: string;
  criteria: {
    concept: string;
    status: "demonstrated" | "open";
    evidence: { messageId: string; quote: string }[];
  }[];
  support: "independent" | "coached" | "unassessed";
};
export type CoachingMessage = {
  research?: ResearchBundle;
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  replyTo?: string;
  understanding?: Understanding;
  editor?: EditorChatContext;
};
export type ReplayFocus = {
  startSeq: number;
  endSeq: number;
  mode: "snapshot" | "range" | "loop";
  label: string;
  /** Exact recorded snapshot to inspect when pausing from the coach message. */
  pauseSeq?: number | null;
};
export type ReflectionCheck = {
  status: "open" | "explained" | "inferred" | "needs-practice";
  evidence: { messageId: string; quote: string }[];
  recordingEvidence?: number[];
  assessment?: string;
  uncertainty?: string | null;
};
export type ReflectionMessage = {
  research?: ResearchBundle;
  id: string;
  role: "user" | "assistant";
  text: string;
  createdAt: number;
  replyTo?: string;
  focus?: ReplayFocus | null;
  status?: "exploring" | "ready";
  checks?: Record<
    "approach" | "timeComplexity" | "spaceComplexity",
    ReflectionCheck
  >;
  evaluationRevision?: number;
  kind?: "intake";
  editor?: EditorChatContext;
};
export type ReflectionIntake = {
  id: string;
  familiarity: "new" | "revisit" | "solved";
  intendedImplementation?: string;
  spaceComplexity: string;
  timeComplexity: string;
  submittedAt: number;
};
export type LearningExit = {
  reason: "sufficient" | "skipped" | "manual";
  at: number;
};
export type WorkContinuation = {
  id: string;
  kind: "continuation";
  date: string;
  minutes?: number;
  note?: string;
  recordedAt: number;
};
export type WorkSegment =
  | {
      id: string;
      kind: "assessment";
      startedAt: number;
      endedAt: number | null;
      endReason?: "pause" | "assessment-ended";
    }
  | WorkContinuation;
export type PendingReflectionDraft = {
  replyTo: string;
  draft: Record<string, unknown>;
  issues: {
    kind:
      | "missing-evidence"
      | "contradicted-claim"
      | "unsupported-interpretation"
      | "invalid-evidence"
      | "invalid-response";
    domain: "recording" | "technical" | "learner" | "response";
    message: string;
    sequences: number[];
  }[];
  retrievedEvidence?: { receipts: unknown[] };
  sources?: import("./research-types").ResearchSource[];
  model?: string;
  effort?: string;
  savedAt: number;
};

export type Attempt = {
  id: string;
  /** Separates fresh coaching evidence after an explicit coaching reset. */
  evidenceEpoch?: string;
  language?: LanguageId;
  problem: Problem;
  createdAt: number;
  /** Target solving time. The clock counts down to this first. */
  budgetMs: number;
  /** Extra active time after the target, before the attempt locks. Calibration sessions only. */
  overtimeMs?: number;
  /** When the attempt locks: target plus overtime plus time spent paused. */
  deadline: number;
  phase: Phase;
  initialSource: string;
  source: string;
  version: number;
  lastSeq: number;
  pauses: {
    start: number;
    end?: number;
    reason?: "manual" | "window-blur" | "tab-hidden";
  }[];
  workSegments?: WorkSegment[];
  endedAt?: number;
  sealed?: boolean;
  exposure: Exposure;
  exposureSource?: "default" | "reported" | "remembered";
  exposureUpdatedAt?: number;
  events: EvidenceEvent[];
  checkpoints: { seq: number; source: string }[];
  jobs: JudgeJob[];
  evaluations: Evaluation[];
  annotations: Annotation[];
  followup?: Followup;
  javaHelp?: JavaHelp[];
  /** Private mid-session milestone notes; reused after sealing to accelerate review. */
  solvingChunks?: import("./solving-chunks").SolvingChunkNote[];
  demonstration?: boolean;
  prescription?: {
    id: string;
    intent?: import("./skill-ratings").PrescriptionIntent;
    difficultyScore?: number;
    difficultyModifier?: number;
    standardMinutes?: number;
    prescribedMinutes?: number;
    selectionSpoilerRevealed?: boolean;
    rated?: boolean;
  };
  revisitOf?: {
    attemptId: string;
    rootAttemptId?: string;
    /** "starter" is a redo from a blank editor. Older revisits have no value and began from the last code. */
    startFrom?: "last" | "starter";
    clockSource: "remaining" | "extended" | "full";
    remainingMs: number;
    direction?: string;
    priorComplexity?: {
      timeComplexity?: string;
      spaceComplexity?: string;
    };
  };
  learningExit?: LearningExit;
  previousLearningExits?: LearningExit[];
  reflection?: {
    /** Reviewed investigation checkpoint, retained if generating the reply fails. */
    questionReview?: import("./question-review").QuestionReview;
    /** Audited draft checkpoint retained across timeout/failure retries for the same pending reply. */
    pendingDraft?: PendingReflectionDraft;
    /** Timestamp when reusable pre-intake question review finished without generating a draft reply. */
    preparedReviewAt?: number;
    messages: ReflectionMessage[];
    intake?: ReflectionIntake;
    /** Explicit 1-tap check-in skip timestamp (`Skip check-in`). */
    checkInSkippedAt?: number;
    /** True when the learner chose `Come back later` so coaching stays queued without blocking the next session. */
    coachingDeferred?: boolean;
    /** Private preliminary analysis; never shown before the learner answers. */
    analysis?: Evaluation;
    /** Public readiness flag; analysis content stays on the server. */
    analysisReady?: boolean;
    /** Explicitly moving on while an optional optimization was offered. */
    optimizationDeferredAt?: number;
  };
};
export type AttemptSummary = Pick<
  Attempt,
  | "id"
  | "createdAt"
  | "phase"
  | "budgetMs"
  | "overtimeMs"
  | "endedAt"
  | "exposure"
> & {
  title: string;
  slug: string;
  difficulty: string;
  verdict: string;
  events: number;
  gap?: string;
  demonstration?: boolean;
  language?: LanguageId;
  continuationDates?: string[];
  coachingDeferred?: boolean;
  checkInSettled?: boolean;
  remainingMs?: number;
  revisitOf?: {
    attemptId: string;
    rootAttemptId?: string;
    direction?: string;
  };
};
