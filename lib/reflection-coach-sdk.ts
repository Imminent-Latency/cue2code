import { CollectString, FunctionSnapshot, FutureSnapshot, MontyComplete, NameLookupSnapshot } from "@pydantic/monty";
import { z } from "zod";
import { AgentEvidence, type AuditIssue } from "./agent-evidence";
import {
  compactAuditPayload,
  evidenceAuditPolicyV2,
  evidenceAuditV2ModelSchema,
  hydrateAndVerifyCandidate,
  runEvidenceAuditRepairLoop,
} from "./harnesses/evidence-auditor";
import { AgentInterruptedError, currentAbortSignal, throwIfAborted } from "./agent-abort";
import type { AgentChoice } from "./agent-settings";
import type { AgentTrace } from "./agent-traces";
import { pauseAt, pauseMetadata, solvingTime } from "./assessment-time";
import { CppResearch } from "./cpp-research";
import { compactJobsForPrompt } from "./implementation-evidence";
import { referenceEvidence } from "./java-help";
import { JavaResearch, technicalClaimsSchema } from "./java-research";
import { languageConfig, type LanguageId } from "./languages";
import { getReferenceProvider } from "./harnesses/reference-help/registry";
import type { OpenAiCompatRuntime } from "./openai-compat-runtime";
import { omitOverlappingProblemOutput } from "./problem-content";
import { applyEdits, replay } from "./recording";
import {
  buildAttemptLearnerAliases,
  buildAttemptLearnersMap,
  hasDirectCoachQuestion,
  normalizeReflectionOutput,
  reflectionOutputSchema,
  resolveVerbatimSubstring,
  type ReflectionTopicKey,
  validateReflection,
} from "./reflection";
import {
  buildCompactAssistance,
  buildCompactEvents,
  buildEditIndex,
  checkoutNotebookSession,
  getNotebookPool,
  type IndexedEditEntry,
  normalizeMontyValue,
  truncateText,
  unifiedDiff,
} from "./reflection-notebook";
import type { ResearchBundle, ResearchSource } from "./research-types";
import {
  reflectionDevelopmentOutputSchema,
  type ReflectionDevelopment,
} from "./reflection-development";
import type { Attempt, ReflectionCheck } from "./types";

const MAX_PHASE1_CELLS = 24;
const PHASE2_RESERVE_MS = 25_000;
const HOST_CALL_TIMEOUT_MS = 20_000;
const SDK_STDOUT_CAP = 12_000;

/** Extracts all complete ```python / ```py fenced code blocks in document order. */
export function extractPythonFences(text: string): string[] {
  const blocks: string[] = [];
  const regex = /```(?:python|py)\b[^\r\n]*\r?\n([\s\S]*?)```/gi;
  for (const match of text.matchAll(regex)) {
    const code = (match[1] ?? "").trim();
    if (code) blocks.push(code);
  }
  return blocks;
}

/** Recursively converts Monty Map/Set outputs into plain JS objects/arrays. */
export function fromMontyValue(value: unknown): any {
  if (value === null || value === undefined) return value;
  if (value instanceof Map) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of value.entries()) {
      out[String(k)] = fromMontyValue(v);
    }
    return out;
  }
  if (value instanceof Set) {
    return [...value].map((v) => fromMontyValue(v));
  }
  if (Array.isArray(value)) {
    return value.map((v) => fromMontyValue(v));
  }
  if (typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = fromMontyValue(v);
    }
    return out;
  }
  return value;
}

function makePythonError(name: string, message: string): Error {
  const err = new Error(message);
  err.name = name;
  return err;
}

function resolveArgsAndKwargs(
  rawArgs: unknown[],
  rawKwargs: Record<string, unknown> | undefined,
  paramNames: string[],
): Record<string, any> {
  const out: Record<string, any> = {};
  for (let i = 0; i < rawArgs.length && i < paramNames.length; i++) {
    out[paramNames[i]!] = fromMontyValue(rawArgs[i]);
  }
  if (rawKwargs && typeof rawKwargs === "object") {
    for (const [k, v] of Object.entries(rawKwargs)) {
      out[k] = fromMontyValue(v);
    }
  }
  return out;
}

function isTrivialCellCode(code: string): boolean {
  const lines = code
    .split(/\r?\n/)
    .map((l) => l.replace(/#.*$/, "").trim())
    .filter(Boolean);
  if (!lines.length) return true;
  return lines.every(
    (l) => l === "pass" || l === "..." || /^print\(\s*["']ok["']\s*\)$/i.test(l),
  );
}

const JAVA_CLASS_DOC_PATHS: Record<string, string> = {
  priorityqueue: "java/util/PriorityQueue.html",
  hashmap: "java/util/HashMap.html",
  hashset: "java/util/HashSet.html",
  arraydeque: "java/util/ArrayDeque.html",
  arraylist: "java/util/ArrayList.html",
  arrays: "java/util/Arrays.html",
  collections: "java/util/Collections.html",
  treemap: "java/util/TreeMap.html",
  treeset: "java/util/TreeSet.html",
  deque: "java/util/Deque.html",
  list: "java/util/List.html",
  map: "java/util/Map.html",
  set: "java/util/Set.html",
  math: "java/lang/Math.html",
  string: "java/lang/String.html",
  stringbuilder: "java/lang/StringBuilder.html",
  integer: "java/lang/Integer.html",
  character: "java/lang/Character.html",
  system: "java/lang/System.html",
};

const CPP_DOC_PATHS: Record<string, string> = {
  "std::vector": "container/vector",
  vector: "container/vector",
  "std::unordered_map": "container/unordered_map",
  unordered_map: "container/unordered_map",
  "std::unordered_set": "container/unordered_set",
  unordered_set: "container/unordered_set",
  "std::map": "container/map",
  map: "container/map",
  "std::set": "container/set",
  set: "container/set",
  "std::priority_queue": "container/priority_queue",
  priority_queue: "container/priority_queue",
  "std::sort": "algorithm/sort",
  sort: "algorithm/sort",
  "std::string": "string/basic_string",
  string: "string/basic_string",
};

function resolveJavaDocTarget(target: string, section: string | null) {
  const clean = target.trim();
  if (/^[a-zA-Z0-9_-][a-zA-Z0-9_./-]*\.html$/.test(clean) && !clean.includes("..")) {
    return { path: clean, section };
  }
  const stripped = clean.replace(/^java\.(?:util|lang)\./i, "");
  const [clsPart, memberPart] = stripped.split(".", 2);
  const key = (clsPart ?? "").toLowerCase();
  const mappedPath = JAVA_CLASS_DOC_PATHS[key];
  if (!mappedPath) {
    throw makePythonError(
      "ValueError",
      `Unknown Java doc target "${target}". Pass a standard class name like "PriorityQueue", "HashMap", "Math.ceilDiv", or a path ending in .html like "java/util/PriorityQueue.html".`,
    );
  }
  const derivedSection =
    section ?? (memberPart ? memberPart.replace(/\(\)$/, "") : null);
  return { path: mappedPath, section: derivedSection };
}

function resolveCppDocTarget(target: string, section: string | null) {
  const clean = target.trim();
  const key = clean.toLowerCase();
  if (CPP_DOC_PATHS[key]) {
    return { source: "cppreference" as const, path: CPP_DOC_PATHS[key]!, section };
  }
  if (!clean.includes("..") && /^[a-zA-Z0-9_./-]+$/.test(clean)) {
    return { source: "cppreference" as const, path: clean, section };
  }
  throw makePythonError(
    "ValueError",
    `Unknown C++ doc target "${target}". Try "std::vector", "std::unordered_map", "std::sort", or a cppreference path like "container/vector".`,
  );
}

type DraftFinding = {
  skill: string;
  observation: string;
  evidence: number[];
  learnerEvidence: Array<{ messageId: string; quote: string }>;
};

type DraftState = {
  status: "exploring" | "ready";
  focus: {
    startSeq: number;
    endSeq: number;
    mode: "snapshot" | "range" | "loop";
    label: string;
    pauseSeq: number | null;
  } | null;
  checks: Record<ReflectionTopicKey, ReflectionCheck>;
  askedQuestionIds: string[];
  surfacedQuestionIds: string[];
  coachingSelectionNote: string;
  evaluation: {
    summary: string;
    strengths: DraftFinding[];
    gaps: DraftFinding[];
    moments: Array<{
      seq: number;
      endSeq?: number | null;
      label: string;
      observation: string;
      interpretation: string;
      question: string;
      confidence: "high" | "medium" | "low";
    }>;
    exercise: {
      skill: string;
      title: string;
      prompt: string;
      rubric: string;
    };
    development: ReflectionDevelopment;
  };
  technicalClaims: Array<{
    claim: string;
    basis: "documented" | "implementation-derived" | "unverified";
    sourceIds: string[];
    use: "explanation" | "assessment";
  }>;
};

/**
 * Stateful Python-callable builder managing atomic rollback, opening/follow-up
 * check transition enforcement, verified source IDs, and post-commit locking.
 */
export class ReflectionDraftBuilder {
  private readonly learnersMap: Map<string, string>;
  private readonly aliasesMap: Map<string, string>;
  private readonly userMessages: Array<{ id: string; text: string; createdAt: number }>;
  readonly isOpeningTurn: boolean;
  private readonly newTurnUserIds: Set<string>;
  private readonly priorChecks: Record<ReflectionTopicKey, ReflectionCheck>;
  private readonly allQuestionIds: Set<string>;
  private readonly verifiedQuestionIds: Set<string>;
  private state: DraftState;
  private mutatorLocked = false;
  private committedDraft: any | null = null;
  private mutationCount = 0;
  readonly correctionsLogged: Array<{
    topic: ReflectionTopicKey;
    status: string;
    assessment: string;
  }> = [];

  constructor(
    private readonly attempt: Attempt,
    previousDevelopment: ReflectionDevelopment | undefined,
    private readonly allQIds: string[],
    private readonly verifiedQIds: string[],
    private readonly turnOutputSchema: z.ZodTypeAny,
    private readonly getResearch: () => JavaResearch | CppResearch | undefined,
  ) {
    this.learnersMap = buildAttemptLearnersMap(attempt);
    this.aliasesMap = buildAttemptLearnerAliases(attempt);
    const messages = attempt.reflection?.messages ?? [];
    this.userMessages = messages
      .filter((m) => m.role === "user")
      .map((m) => ({ id: m.id, text: m.text, createdAt: m.createdAt }));
    const lastAssistantIdx = messages.findLastIndex((m) => m.role === "assistant");
    this.isOpeningTurn = lastAssistantIdx < 0;
    const afterAssistantMsgs =
      lastAssistantIdx >= 0 ? messages.slice(lastAssistantIdx + 1) : messages;
    this.newTurnUserIds = new Set(
      afterAssistantMsgs.filter((m) => m.role === "user").map((m) => m.id),
    );
    const lastAssistant =
      lastAssistantIdx >= 0 ? messages[lastAssistantIdx] : undefined;
    const emptyCheck = (): ReflectionCheck => ({
      status: "open",
      evidence: [],
      recordingEvidence: [],
      assessment: "Assessment pending.",
      uncertainty: "Not yet established.",
    });
    const seedChecks: Record<ReflectionTopicKey, ReflectionCheck> = lastAssistant?.checks
      ? structuredClone(lastAssistant.checks)
      : {
          approach: emptyCheck(),
          timeComplexity: emptyCheck(),
          spaceComplexity: emptyCheck(),
        };
    this.priorChecks = structuredClone(seedChecks);
    this.allQuestionIds = new Set(allQIds);
    this.verifiedQuestionIds = new Set(verifiedQIds);

    const initialDev: ReflectionDevelopment = previousDevelopment
      ? structuredClone(previousDevelopment)
      : {
          approaches: [],
          baselineApproachId: null,
          activeApproachId: null,
          baselineCorrection: [],
          optimization: { status: "not-discussed", approachId: null },
          revisits: [],
        };

    this.state = {
      status: "exploring",
      focus: null,
      checks: seedChecks,
      askedQuestionIds: [],
      surfacedQuestionIds: [],
      coachingSelectionNote: "",
      evaluation: {
        summary: "",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: {
          skill: "Code & complexity synthesis",
          title: "Walk through key invariants",
          prompt: "Trace your implementation on a boundary input.",
          rubric: "Covers edge behavior and cost accurately.",
        },
        development: initialDev,
      },
      technicalClaims: [],
    };
  }

  getMutationCount(): number {
    return this.mutationCount;
  }

  isCommitted(): boolean {
    return this.committedDraft !== null;
  }

  getCommittedDraft(): any | null {
    return this.committedDraft ? structuredClone(this.committedDraft) : null;
  }

  snapshotState(): { state: DraftState; committedDraft: any | null; mutatorLocked: boolean } {
    return {
      state: structuredClone(this.state),
      committedDraft: this.committedDraft ? structuredClone(this.committedDraft) : null,
      mutatorLocked: this.mutatorLocked,
    };
  }

  restoreState(snap: { state: DraftState; committedDraft: any | null; mutatorLocked: boolean }): void {
    this.state = structuredClone(snap.state);
    this.committedDraft = snap.committedDraft ? structuredClone(snap.committedDraft) : null;
    this.mutatorLocked = snap.mutatorLocked;
  }

  reopenCommit(): void {
    this.mutatorLocked = false;
    this.committedDraft = null;
  }

  private assertUnlocked(): void {
    if (this.mutatorLocked) {
      throw makePythonError(
        "RuntimeError",
        "Draft already committed; mutators are locked after commit_analysis() succeeds.",
      );
    }
  }

  private resolveLearnerRef(ref: unknown): { id: string; text: string } {
    if (typeof ref === "number" && Number.isInteger(ref)) {
      const idx = ref < 0 ? this.userMessages.length + ref : ref;
      const m = this.userMessages[idx];
      if (!m) {
        throw makePythonError(
          "ValueError",
          `Learner message index ${ref} out of range (have ${this.userMessages.length} user message(s)).`,
        );
      }
      return { id: m.id, text: m.text };
    }
    const raw = String(ref ?? "").trim();
    if (!raw) {
      throw makePythonError("ValueError", "Citation ref cannot be empty.");
    }
    const aliased = this.aliasesMap.get(raw) ?? this.aliasesMap.get(raw.toUpperCase());
    if (aliased && this.learnersMap.has(aliased)) {
      return { id: aliased, text: this.learnersMap.get(aliased)! };
    }
    if (this.learnersMap.has(raw)) {
      return { id: raw, text: this.learnersMap.get(raw)! };
    }
    if (raw.length >= 8) {
      const matches = [...this.learnersMap.keys()].filter((k) => k.startsWith(raw));
      if (matches.length === 1) {
        const id = matches[0]!;
        return { id, text: this.learnersMap.get(id)! };
      }
    }
    const availableAliases = [...this.aliasesMap.keys()].join(", ");
    throw makePythonError(
      "ValueError",
      `Unknown learner message ref "${raw}". Valid aliases: ${availableAliases || "none"}.`,
    );
  }

  cite(ref: unknown, quoteRaw: unknown): { messageId: string; quote: string } {
    const { id, text } = this.resolveLearnerRef(ref);
    const quote = String(quoteRaw ?? "").trim();
    if (!quote) {
      throw makePythonError("ValueError", "Citation quote cannot be empty.");
    }
    const resolved = resolveVerbatimSubstring(text, quote);
    if (!text.includes(resolved)) {
      const preview = text.length > 360 ? text.slice(0, 360) + "..." : text;
      throw makePythonError(
        "ValueError",
        `Quote not found verbatim in ${String(ref)}. Actual message text:\n${preview}`,
      );
    }
    return { messageId: id, quote: resolved };
  }

  makeFocus(args: Record<string, any>) {
    const startRaw = Number(args.start_seq ?? args.startSeq);
    const endRaw =
      args.end_seq !== undefined && args.end_seq !== null
        ? Number(args.end_seq)
        : args.endSeq !== undefined && args.endSeq !== null
          ? Number(args.endSeq)
          : startRaw;
    if (!Number.isInteger(startRaw) || startRaw < 0 || startRaw > this.attempt.lastSeq) {
      throw makePythonError(
        "ValueError",
        `start_seq (${String(args.start_seq)}) must be an integer in 0..${this.attempt.lastSeq}.`,
      );
    }
    if (!Number.isInteger(endRaw) || endRaw < 0 || endRaw > this.attempt.lastSeq) {
      throw makePythonError(
        "ValueError",
        `end_seq (${String(endRaw)}) must be an integer in 0..${this.attempt.lastSeq}.`,
      );
    }
    const startSeq = Math.min(startRaw, endRaw);
    const endSeq = Math.max(startRaw, endRaw);
    const mode =
      startSeq === endSeq
        ? "snapshot"
        : args.mode === "loop"
          ? "loop"
          : "range";
    const label = String(args.label ?? "").trim() || "Recorded snapshot";
    let pauseSeq: number | null =
      args.pause_seq !== undefined && args.pause_seq !== null
        ? Number(args.pause_seq)
        : args.pauseSeq !== undefined && args.pauseSeq !== null
          ? Number(args.pauseSeq)
          : null;
    if (
      pauseSeq !== null &&
      (!Number.isInteger(pauseSeq) || pauseSeq < startSeq || pauseSeq > endSeq)
    ) {
      pauseSeq = null;
    }
    return { startSeq, endSeq, mode: mode as "snapshot" | "range" | "loop", label, pauseSeq };
  }

  private normalizeCheckCitations(evidenceRaw: unknown): Array<{ messageId: string; quote: string }> {
    if (!Array.isArray(evidenceRaw)) return [];
    return evidenceRaw.map((item) => {
      if (typeof item === "number") {
        throw makePythonError(
          "ValueError",
          `evidence expects cite(ref, quote) dicts, NOT integer seq numbers (${item}); pass integer seqs to recording_evidence=[...].`,
        );
      }
      if (Array.isArray(item) && item.length >= 2) {
        return this.cite(item[0], item[1]);
      }
      if (item && typeof item === "object") {
        const rec = item as Record<string, any>;
        return this.cite(rec.messageId ?? rec.ref ?? rec.alias, rec.quote);
      }
      throw makePythonError(
        "ValueError",
        "Each evidence entry must come from cite(ref, quote) or {messageId, quote}.",
      );
    });
  }

  private normalizeSeqList(seqsRaw: unknown): number[] {
    if (!Array.isArray(seqsRaw)) return [];
    const seen = new Set<number>();
    const out: number[] = [];
    for (const raw of seqsRaw) {
      if (raw && typeof raw === "object") {
        throw makePythonError(
          "ValueError",
          "recording_evidence expects integer edit seq numbers (e.g. [last_seq]), NOT cite() dicts; pass cite() dicts to evidence=[...].",
        );
      }
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 0 || n > this.attempt.lastSeq) {
        throw makePythonError(
          "ValueError",
          `Invalid recording seq "${String(raw)}"; valid range is 0..${this.attempt.lastSeq}.`,
        );
      }
      if (!seen.has(n)) {
        seen.add(n);
        out.push(n);
      }
    }
    return out;
  }

  private applyCheckUpdate(args: Record<string, any>, isCorrection: boolean): ReflectionCheck {
    this.assertUnlocked();
    const topic = String(args.topic ?? "").trim() as ReflectionTopicKey;
    if (!["approach", "timeComplexity", "spaceComplexity"].includes(topic)) {
      throw makePythonError(
        "ValueError",
        `Unknown check topic "${topic}"; use "approach", "timeComplexity", or "spaceComplexity".`,
      );
    }
    const status = String(args.status ?? "").trim() as ReflectionCheck["status"];
    if (!["open", "explained", "inferred", "needs-practice"].includes(status)) {
      throw makePythonError(
        "ValueError",
        `Invalid check status "${status}"; use "open", "explained", "inferred", or "needs-practice".`,
      );
    }
    const assessment = String(args.assessment ?? "").trim();
    if (!assessment) {
      throw makePythonError("ValueError", "check assessment cannot be empty.");
    }
    const evidence = this.normalizeCheckCitations(
      args.evidence ?? args.learner_evidence ?? args.learnerEvidence,
    );
    const recordingEvidence = this.normalizeSeqList(
      args.recording_evidence ?? args.recordingEvidence ?? args.seqs ?? [],
    );
    const uncertaintyRaw =
      args.uncertainty === undefined || args.uncertainty === null
        ? null
        : String(args.uncertainty).trim() || null;

    if (status === "explained") {
      if (!evidence.length) {
        throw makePythonError(
          "ValueError",
          `set_check("${topic}", "explained", ...) requires non-empty evidence=[cite(...)].`,
        );
      }
      if (
        !this.isOpeningTurn &&
        !isCorrection &&
        this.priorChecks[topic]?.status !== "explained"
      ) {
        const citesNewTurn = evidence.some((c) => this.newTurnUserIds.has(c.messageId));
        if (!citesNewTurn) {
          throw makePythonError(
            "ValueError",
            `Upgrading "${topic}" to "explained" on a follow-up turn must cite a new learner message after the previous coach reply, OR call correct_prior_assessment(...) if correcting an earlier oversight.`,
          );
        }
      }
    } else if (status === "inferred") {
      if (!recordingEvidence.length) {
        throw makePythonError(
          "ValueError",
          `status="inferred" for "${topic}" requires recording_evidence (e.g. [0] or [last_seq]).`,
        );
      }
    } else if (status === "open" && !uncertaintyRaw) {
      throw makePythonError(
        "ValueError",
        `status="open" for "${topic}" requires a non-empty uncertainty string naming what remains unverified.`,
      );
    }

    const updated: ReflectionCheck = {
      status,
      evidence: status === "inferred" ? [] : evidence,
      recordingEvidence,
      assessment,
      uncertainty:
        status === "explained" || status === "inferred" ? null : uncertaintyRaw,
    };
    this.state.checks[topic] = updated;
    this.mutationCount++;
    if (isCorrection) {
      this.correctionsLogged.push({ topic, status, assessment });
    }
    return structuredClone(updated);
  }

  setCheck(args: Record<string, any>) {
    return this.applyCheckUpdate(args, false);
  }

  correctPriorAssessment(args: Record<string, any>) {
    return this.applyCheckUpdate(args, true);
  }

  setStatus(statusRaw: unknown) {
    this.assertUnlocked();
    const status = String(statusRaw ?? "").trim();
    if (status !== "exploring" && status !== "ready") {
      throw makePythonError(
        "ValueError",
        `Invalid status "${status}"; must be "exploring" or "ready".`,
      );
    }
    this.state.status = status;
    this.mutationCount++;
    return { status };
  }

  setFocus(focusRaw: unknown) {
    this.assertUnlocked();
    if (focusRaw === null || focusRaw === undefined) {
      this.state.focus = null;
      this.mutationCount++;
      return null;
    }
    if (typeof focusRaw !== "object") {
      throw makePythonError("ValueError", "set_focus expects make_focus(...) result or None.");
    }
    const focus = this.makeFocus(focusRaw as Record<string, any>);
    this.state.focus = focus;
    this.mutationCount++;
    return focus;
  }

  setSelection(args: Record<string, any>) {
    this.assertUnlocked();
    const asked = Array.isArray(args.asked) ? args.asked.map(String) : [];
    const surfaced = Array.isArray(args.surfaced) ? args.surfaced.map(String) : [];
    const badAsked = asked.filter((id) => !this.allQuestionIds.has(id));
    if (badAsked.length) {
      throw makePythonError(
        "ValueError",
        `Unknown asked question ID(s): ${badAsked.join(", ")}. Valid IDs: ${this.allQIds.join(", ") || "none"}.`,
      );
    }
    const badSurfaced = surfaced.filter((id) => !this.verifiedQuestionIds.has(id));
    if (badSurfaced.length) {
      throw makePythonError(
        "ValueError",
        `Unverified/unknown surfaced question ID(s): ${badSurfaced.join(", ")}. Verified IDs: ${this.verifiedQIds.join(", ") || "none"}.`,
      );
    }
    const note = String(args.note ?? "").trim();
    this.state.askedQuestionIds = asked.slice(0, 4);
    this.state.surfacedQuestionIds = surfaced.slice(0, 12);
    if (note) this.state.coachingSelectionNote = note;
    this.mutationCount++;
    return {
      askedQuestionIds: this.state.askedQuestionIds,
      surfacedQuestionIds: this.state.surfacedQuestionIds,
    };
  }

  private normalizeSeq(raw: unknown): number {
    const n = Number(raw);
    if (!Number.isFinite(n)) return 0;
    const t = Math.trunc(n);
    return Math.min(this.attempt.lastSeq, Math.max(0, t));
  }

  private normalizeFinding(raw: unknown): DraftFinding {
    if (typeof raw === "string") {
      const obs = raw.trim();
      if (!obs) {
        throw makePythonError("ValueError", "Finding observation string cannot be empty.");
      }
      return {
        skill: "Practice observation",
        observation: obs,
        evidence: this.attempt.lastSeq > 0 ? [this.attempt.lastSeq] : [],
        learnerEvidence: [],
      };
    }
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const rec = raw as Record<string, any>;
      const observation = String(rec.observation ?? rec.text ?? rec.summary ?? "").trim();
      if (!observation) {
        throw makePythonError(
          "ValueError",
          "Finding dict requires a non-empty 'observation' field.",
        );
      }
      const skill = String(rec.skill ?? "").trim() || "Practice observation";
      const evidence = this.normalizeSeqList(
        rec.evidence ?? rec.recording_evidence ?? rec.recordingEvidence ?? [],
      );
      const learnerEvidence = this.normalizeCheckCitations(
        rec.learnerEvidence ?? rec.learner_evidence ?? [],
      );
      if (!evidence.length && !learnerEvidence.length) {
        throw makePythonError(
          "ValueError",
          "Each strength/gap finding requires non-empty evidence=[seq, ...] (e.g. [last_seq]) or learner_evidence=[cite(...)].",
        );
      }
      return { skill, observation, evidence, learnerEvidence };
    }
    throw makePythonError(
      "ValueError",
      "Each strength/gap entry must be a finding dict {'skill', 'observation', 'evidence', 'learnerEvidence'} or a non-empty string.",
    );
  }

  private normalizeFindingList(raw: unknown, maxLen: number): DraftFinding[] {
    if (!Array.isArray(raw)) return [];
    const out: DraftFinding[] = [];
    for (const item of raw) {
      if (typeof item === "string" && !item.trim()) continue;
      out.push(this.normalizeFinding(item));
      if (out.length >= maxLen) break;
    }
    return out;
  }

  setEvaluation(args: Record<string, any>) {
    this.assertUnlocked();
    if (args.summary !== undefined) {
      this.state.evaluation.summary = String(args.summary ?? "").trim();
    }
    if (args.strengths !== undefined) {
      this.state.evaluation.strengths = this.normalizeFindingList(args.strengths, 3);
    }
    if (args.gaps !== undefined) {
      this.state.evaluation.gaps = this.normalizeFindingList(args.gaps, 2);
    }
    if (args.moments !== undefined) {
      this.state.evaluation.moments = Array.isArray(args.moments)
        ? args.moments
            .filter((m): m is Record<string, any> => Boolean(m && typeof m === "object"))
            .slice(0, 5)
            .map((m) => ({
              seq: this.normalizeSeq(m.seq ?? 0),
              endSeq:
                m.endSeq !== undefined && m.endSeq !== null
                  ? this.normalizeSeq(m.endSeq)
                  : m.end_seq !== undefined && m.end_seq !== null
                    ? this.normalizeSeq(m.end_seq)
                    : null,
              label: String(m.label ?? "Moment").trim(),
              observation: String(m.observation ?? "").trim(),
              interpretation: String(m.interpretation ?? "").trim(),
              question: String(m.question ?? "").trim(),
              confidence: ["high", "medium", "low"].includes(String(m.confidence))
                ? (String(m.confidence) as "high" | "medium" | "low")
                : "medium",
            }))
        : [];
    }
    if (args.exercise && typeof args.exercise === "object") {
      const ex = args.exercise as Record<string, any>;
      this.state.evaluation.exercise = {
        skill: String(ex.skill ?? this.state.evaluation.exercise.skill).trim(),
        title: String(ex.title ?? this.state.evaluation.exercise.title).trim(),
        prompt: String(ex.prompt ?? this.state.evaluation.exercise.prompt).trim(),
        rubric: String(ex.rubric ?? this.state.evaluation.exercise.rubric).trim(),
      };
    }
    this.mutationCount++;
    return {
      summary: this.state.evaluation.summary,
      strengths: this.state.evaluation.strengths.length,
      gaps: this.state.evaluation.gaps.length,
      moments: this.state.evaluation.moments.length,
    };
  }

  addStrength(args: Record<string, any>) {
    this.assertUnlocked();
    const finding = this.normalizeFinding(args);
    if (this.state.evaluation.strengths.length >= 3) {
      this.state.evaluation.strengths = [
        ...this.state.evaluation.strengths.slice(1),
        finding,
      ];
    } else {
      this.state.evaluation.strengths.push(finding);
    }
    this.mutationCount++;
    return { count: this.state.evaluation.strengths.length, finding };
  }

  addGap(args: Record<string, any>) {
    this.assertUnlocked();
    const finding = this.normalizeFinding(args);
    if (this.state.evaluation.gaps.length >= 2) {
      this.state.evaluation.gaps = [
        ...this.state.evaluation.gaps.slice(1),
        finding,
      ];
    } else {
      this.state.evaluation.gaps.push(finding);
    }
    this.mutationCount++;
    return { count: this.state.evaluation.gaps.length, finding };
  }

  setDevelopment(devRaw: unknown) {
    this.assertUnlocked();
    if (!devRaw || typeof devRaw !== "object" || Array.isArray(devRaw)) {
      throw makePythonError("ValueError", "set_development expects a dict.");
    }
    const raw = devRaw as Record<string, any>;
    const current = this.state.evaluation.development;
    const merged: ReflectionDevelopment = {
      approaches: Array.isArray(raw.approaches)
        ? structuredClone(raw.approaches)
        : structuredClone(current.approaches ?? []),
      baselineApproachId:
        raw.baselineApproachId !== undefined
          ? raw.baselineApproachId
          : raw.baseline_approach_id !== undefined
            ? raw.baseline_approach_id
            : current.baselineApproachId,
      activeApproachId:
        raw.activeApproachId !== undefined
          ? raw.activeApproachId
          : raw.active_approach_id !== undefined
            ? raw.active_approach_id
            : current.activeApproachId,
      baselineCorrection: Array.isArray(raw.baselineCorrection)
        ? structuredClone(raw.baselineCorrection)
        : structuredClone(current.baselineCorrection ?? []),
      optimization:
        raw.optimization && typeof raw.optimization === "object"
          ? structuredClone(raw.optimization)
          : structuredClone(
              current.optimization ?? { status: "not-discussed", approachId: null },
            ),
      revisits: Array.isArray(raw.revisits)
        ? structuredClone(raw.revisits)
        : structuredClone(current.revisits ?? []),
    };
    const parsed = reflectionDevelopmentOutputSchema.safeParse(merged);
    if (!parsed.success) {
      const msg = parsed.error.issues
        .map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`)
        .join("; ");
      throw makePythonError("ValueError", `Invalid development dict: ${msg}`);
    }
    this.state.evaluation.development = parsed.data;
    this.mutationCount++;
    return {
      approaches: this.state.evaluation.development.approaches.length,
      revisits: this.state.evaluation.development.revisits.length,
    };
  }

  addApproach(args: Record<string, any>) {
    this.assertUnlocked();
    const id = String(args.id ?? args.approach_id ?? args.approachId ?? "").trim();
    if (!id) throw makePythonError("ValueError", "approach id cannot be empty.");
    const observation = String(
      args.observation ?? args.description ?? args.summary ?? "",
    ).trim();
    if (!observation) {
      throw makePythonError(
        "ValueError",
        "add_approach requires a non-empty observation describing the approach.",
      );
    }
    const label = String(args.label ?? args.name ?? args.title ?? id).trim() || id;
    const origin = (["recorded", "learner-proposed", "coach-introduced"].includes(String(args.origin))
      ? String(args.origin)
      : "recorded") as "recorded" | "learner-proposed" | "coach-introduced";

    const rawFocusObj =
      args.focus && typeof args.focus === "object" ? (args.focus as Record<string, any>) : null;
    const explicitStart =
      args.start_seq ?? args.startSeq ?? rawFocusObj?.startSeq ?? rawFocusObj?.start_seq;
    const explicitEnd =
      args.end_seq ?? args.endSeq ?? rawFocusObj?.endSeq ?? rawFocusObj?.end_seq;

    let derivedSeqs: number[] = [];
    if (explicitStart === undefined || explicitStart === null) {
      const seqCand = args.recording_evidence ?? args.recordingEvidence ?? args.evidence;
      if (Array.isArray(seqCand) && seqCand.length > 0 && seqCand.every((v) => typeof v === "number")) {
        derivedSeqs = this.normalizeSeqList(seqCand);
      }
    }
    const startSeqVal =
      explicitStart !== undefined && explicitStart !== null
        ? explicitStart
        : derivedSeqs.length
          ? Math.min(...derivedSeqs)
          : 0;
    const endSeqVal =
      explicitEnd !== undefined && explicitEnd !== null
        ? explicitEnd
        : derivedSeqs.length
          ? Math.max(...derivedSeqs)
          : startSeqVal;

    if (
      origin === "recorded" &&
      this.attempt.lastSeq > 0 &&
      Number(startSeqVal) === 0 &&
      Number(endSeqVal) === 0
    ) {
      throw makePythonError(
        "ValueError",
        "Recorded approach must anchor start_seq/end_seq to a non-zero edit seq where the implementation appears (e.g. start_seq=last_seq, end_seq=last_seq), not 0.",
      );
    }

    const focus = this.makeFocus({
      start_seq: startSeqVal,
      end_seq: endSeqVal,
      label: args.focus_label ?? rawFocusObj?.label ?? label ?? "Approach window",
    });
    const entry = {
      id,
      label,
      origin,
      observation,
      focus,
      assistanceIds: Array.isArray(args.assistance_ids ?? args.assistanceIds)
        ? (args.assistance_ids ?? args.assistanceIds).map(String)
        : [],
      learnerEvidence: this.normalizeCheckCitations(
        args.learner_evidence ?? args.learnerEvidence ?? [],
      ),
      intent: {
        status: (["confirmed", "corrected", "hypothesis", "unknown"].includes(String(args.intent_status))
          ? String(args.intent_status)
          : "hypothesis") as "confirmed" | "corrected" | "hypothesis" | "unknown",
        statement: String(args.intent_statement ?? observation ?? "Recorded approach.").trim(),
        evidence: this.normalizeCheckCitations(args.intent_evidence ?? []),
      },
    };
    const dev = this.state.evaluation.development;
    const idx = dev.approaches.findIndex((a: any) => a.id === id);
    if (idx >= 0) dev.approaches[idx] = entry;
    else dev.approaches.push(entry);
    if (!dev.baselineApproachId) dev.baselineApproachId = id;
    if (!dev.activeApproachId) dev.activeApproachId = id;
    this.mutationCount++;
    return { id, totalApproaches: dev.approaches.length };
  }

  setActiveApproach(baselineId: unknown, activeId: unknown) {
    this.assertUnlocked();
    const dev = this.state.evaluation.development;
    const b = baselineId === undefined || baselineId === null ? dev.baselineApproachId : String(baselineId);
    const a = activeId === undefined || activeId === null ? dev.activeApproachId : String(activeId);
    dev.baselineApproachId = b;
    dev.activeApproachId = a;
    this.mutationCount++;
    return { baselineApproachId: b, activeApproachId: a };
  }

  addRevisit(args: Record<string, any>) {
    this.assertUnlocked();
    const id = String(args.id ?? args.revisit_id ?? "").trim();
    if (!id) throw makePythonError("ValueError", "revisit id cannot be empty.");
    const reason = String(args.reason ?? args.summary ?? args.description ?? "").trim();
    if (!reason) {
      throw makePythonError(
        "ValueError",
        "add_revisit requires a non-empty reason describing the future revisit target.",
      );
    }
    const kindRaw = String(args.kind ?? "optimization");
    const kind = (["correctness", "implementation", "independent-recall", "optimization"].includes(kindRaw)
      ? kindRaw
      : "optimization") as "correctness" | "implementation" | "independent-recall" | "optimization";
    const statusRaw = String(args.status ?? "open");
    const status = (["open", "resolved", "dismissed"].includes(statusRaw)
      ? statusRaw
      : "open") as "open" | "resolved" | "dismissed";
    const entry = {
      id,
      approachId:
        args.approach_id === undefined || args.approach_id === null
          ? args.approachId ?? null
          : String(args.approach_id),
      skill: String(args.skill ?? args.topic ?? "Optimization").trim() || "Optimization",
      reason,
      kind,
      status,
      evidence: this.normalizeSeqList(
        args.evidence ?? args.recording_evidence ?? args.recordingEvidence ?? [],
      ),
      learnerEvidence: this.normalizeCheckCitations(
        args.learner_evidence ?? args.learnerEvidence ?? [],
      ),
    };
    const dev = this.state.evaluation.development;
    const idx = dev.revisits.findIndex((r: any) => r.id === id);
    if (idx >= 0) dev.revisits[idx] = entry;
    else dev.revisits.push(entry);
    this.mutationCount++;
    return { id, totalRevisits: dev.revisits.length };
  }

  resolveRevisit(idRaw: unknown, evidenceRaw: unknown, resolutionNoteRaw: unknown) {
    this.assertUnlocked();
    const id = String(idRaw ?? "").trim();
    const item = this.state.evaluation.development.revisits.find((r: any) => r.id === id);
    if (!item) {
      throw makePythonError("ValueError", `No revisit found with id "${id}".`);
    }
    const cites = this.normalizeCheckCitations(evidenceRaw);
    if (!cites.length) {
      throw makePythonError(
        "ValueError",
        "resolve_revisit requires non-empty learner evidence citations.",
      );
    }
    item.status = "resolved";
    item.learnerEvidence.push(...cites);
    const note = String(resolutionNoteRaw ?? "").trim();
    if (note) item.reason = `${item.reason} — Resolved: ${note}`.slice(0, 400);
    this.mutationCount++;
    return item;
  }

  setOptimization(statusRaw: unknown, approachIdRaw: unknown = null) {
    this.assertUnlocked();
    const rawStr =
      statusRaw === null || statusRaw === undefined ? "" : String(statusRaw).trim().toLowerCase();
    const mapped =
      rawStr === "" || rawStr === "none"
        ? "not-discussed"
        : rawStr === "completed"
          ? "demonstrated"
          : rawStr;
    const allowed = [
      "not-discussed",
      "offered",
      "exploring",
      "deferred",
      "explained",
      "demonstrated",
    ];
    if (!allowed.includes(mapped)) {
      throw makePythonError(
        "ValueError",
        `Invalid optimization status "${String(statusRaw)}"; expected one of ${allowed.join(", ")}.`,
      );
    }
    const status = mapped as ReflectionDevelopment["optimization"]["status"];
    const approachId =
      approachIdRaw === undefined || approachIdRaw === null
        ? null
        : String(approachIdRaw).trim() || null;
    this.state.evaluation.development.optimization = { status, approachId };
    this.mutationCount++;
    return this.state.evaluation.development.optimization;
  }

  addTechClaim(args: Record<string, any>) {
    this.assertUnlocked();
    const claim = String(args.claim ?? "").trim();
    if (!claim) {
      throw makePythonError("ValueError", "technical claim text cannot be empty.");
    }
    const sourceIds = Array.isArray(args.source_ids ?? args.sourceIds)
      ? (args.source_ids ?? args.sourceIds).map(String).filter(Boolean)
      : [];
    if (!sourceIds.length) {
      throw makePythonError(
        "ValueError",
        "technicalClaims requires retrieved source_ids from read_doc()/list_sources(). Leave Big-O algorithm analysis & learner code behavior OUT of technicalClaims.",
      );
    }
    const basis = String(args.basis ?? "documented").trim();
    const use = String(args.use ?? "explanation").trim();
    if (!["documented", "implementation-derived", "unverified"].includes(basis)) {
      throw makePythonError("ValueError", `Invalid basis "${basis}".`);
    }
    if (!["explanation", "assessment"].includes(use)) {
      throw makePythonError("ValueError", `Invalid use "${use}".`);
    }
    const research = this.getResearch();
    if (research) {
      const knownIds = new Set(research.exportVerifiedSources().map((s) => s.id));
      const missing = sourceIds.filter((id: string) => !knownIds.has(id));
      if (missing.length) {
        throw makePythonError(
          "ValueError",
          `Unverified sourceId(s): ${missing.join(", ")}. Call read_doc(...) or list_sources() first.`,
        );
      }
    }
    this.state.technicalClaims.push({
      claim,
      basis: basis as any,
      sourceIds,
      use: use as any,
    });
    this.mutationCount++;
    return { count: this.state.technicalClaims.length };
  }

  clearTechClaims() {
    this.assertUnlocked();
    this.state.technicalClaims = [];
    this.mutationCount++;
    return { count: 0 };
  }

  draftSummary() {
    return {
      committed: this.isCommitted(),
      status: this.state.status,
      checks: Object.fromEntries(
        (["approach", "timeComplexity", "spaceComplexity"] as const).map((k) => [
          k,
          {
            status: this.state.checks[k].status,
            evidenceCount: this.state.checks[k].evidence.length,
            seqCount: this.state.checks[k].recordingEvidence?.length ?? 0,
          },
        ]),
      ),
      summaryLen: this.state.evaluation.summary.length,
      momentsCount: this.state.evaluation.moments.length,
      approachesCount: this.state.evaluation.development.approaches.length,
      revisitsCount: this.state.evaluation.development.revisits.length,
      technicalClaimsCount: this.state.technicalClaims.length,
    };
  }

  assembleCandidate(messageText: string): Record<string, any> {
    const note =
      this.state.coachingSelectionNote ||
      this.state.evaluation.summary ||
      "Selected coaching focus from evaluation.";
    return {
      message: messageText,
      askedQuestionIds: [...this.state.askedQuestionIds],
      surfacedQuestionIds: [...this.state.surfacedQuestionIds],
      coachingSelectionNote: note.slice(0, 400),
      status: this.state.status,
      focus: this.state.focus ? structuredClone(this.state.focus) : null,
      checks: structuredClone(this.state.checks),
      evaluation: {
        development: structuredClone(this.state.evaluation.development),
      },
      technicalClaims: structuredClone(this.state.technicalClaims),
    };
  }

  getWorkingDraft(): Record<string, any> {
    return this.assembleCandidate(
      "PENDING_PROSE_PLACEHOLDER: Natural reply will be generated in Phase 2.",
    );
  }

  validateCandidate(candidateRaw: Record<string, any>): {
    parsed: any;
    bundle?: ResearchBundle;
  } {
    const normalized = normalizeReflectionOutput(this.attempt, candidateRaw);
    const parsed = this.turnOutputSchema.parse(normalized);
    validateReflection(this.attempt, reflectionOutputSchema.parse(parsed));
    const bundle = this.getResearch()?.finish(parsed);
    return { parsed, bundle };
  }

  commitAnalysis(): { ok: true; status: string; checks: Record<string, string> } | { ok: false; errors: string[] } {
    this.assertUnlocked();
    const preCommit = this.snapshotState();
    try {
      const candidate = this.assembleCandidate(
        "PENDING_PROSE_PLACEHOLDER: Natural reply will be generated in Phase 2.",
      );
      const { parsed } = this.validateCandidate(candidate);
      this.committedDraft = parsed;
      this.mutatorLocked = true;
      this.mutationCount++;
      return {
        ok: true,
        status: parsed.status,
        checks: {
          approach: parsed.checks.approach.status,
          timeComplexity: parsed.checks.timeComplexity.status,
          spaceComplexity: parsed.checks.spaceComplexity.status,
        },
      };
    } catch (err) {
      // Atomic restoration so failed validation never leaves partially mutated state.
      this.restoreState(preCommit);
      const msg =
        err instanceof z.ZodError
          ? err.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ")
          : err instanceof Error
            ? err.message
            : String(err);
      return { ok: false, errors: [msg] };
    }
  }
}

const SDK_SIGNATURE_HELP: Record<string, string> = {
  add_approach:
    'add_approach(id="a1", label="...", origin="recorded", observation="...", start_seq=last_seq, end_seq=last_seq, learner_evidence=[], intent_status="hypothesis", intent_statement="...")',
  set_check:
    'set_check(topic="approach"|"timeComplexity"|"spaceComplexity", status="open"|"explained"|"inferred"|"needs-practice", assessment="...", evidence=[cite("U1","...")], recording_evidence=[last_seq], uncertainty="..."|None)',
  add_revisit:
    'add_revisit(id="r1", approach_id="a1", skill="...", reason="...", kind="correctness"|"implementation"|"independent-recall"|"optimization", status="open"|"resolved"|"dismissed", evidence=[last_seq], learner_evidence=[])',
  set_evaluation:
    'set_evaluation(summary="...", strengths=[{"skill":"...","observation":"...","evidence":[last_seq],"learnerEvidence":[]}], gaps=[...], moments=[{"seq":last_seq,"endSeq":None,"label":"...","observation":"...","interpretation":"...","question":"...","confidence":"high"}], exercise={"skill":"...","title":"...","prompt":"...","rubric":"..."})',
  set_development:
    "set_development(dev_dict) -> merges into current development; use add_approach / add_revisit / set_active_approach / set_optimization instead whenever possible.",
  check_draft:
    "check_draft() -> runs deterministic zero-LLM EvidenceHydrator checks on your working draft and returns {'ok', 'blocking', 'advisory_count', 'hydrated_seqs'} before commit_analysis().",
  replay:
    'replay(seq) -> dict {"seq", "eventType", "elapsedMs", "duringPause", "source"}. Use replay(seq)["source"] or code_lines(seq) for text.',
};

function getSdkHelpText(nameRaw: unknown): string {
  const key = String(nameRaw ?? "").trim();
  if (key && SDK_SIGNATURE_HELP[key]) {
    return SDK_SIGNATURE_HELP[key]!;
  }
  return Object.entries(SDK_SIGNATURE_HELP)
    .map(([k, v]) => `- ${k}: ${v}`)
    .join("\n");
}

function buildSdkSystemInstructions(
  lang: LanguageId,
  coachInstructions: string,
  allQuestionIds: string[],
  verifiedQuestionIds: string[],
  isOpeningTurn: boolean,
): string {
  const docHint =
    lang === "cpp"
      ? `read_doc("std::vector")`
      : `read_doc("PriorityQueue")` + " / " + `read_doc("Math.ceilDiv")`;
  return `${coachInstructions}

=== STAGE-C PYTHON SDK EXECUTION MODE ===
Do NOT call external tools (no \`run_notebook\` tool call) and do NOT output raw JSON schemas.
Work in two phases using plain assistant messages:
- **PHASE 1 (Python REPL):** Emit one or more \`\`\`python\`\`\` code blocks calling SDK functions below to inspect the recording, update assessments/development, and finish by calling \`commit_analysis()\`. Any prose outside \`\`\`python\`\`\` blocks in Phase 1 is ignored internal scratch notes.
- **PHASE 2 (Markdown Reply):** ONLY after \`commit_analysis()\` returns \`{'ok': True, ...}\`, write the final 2–5 sentences of natural learner-facing Markdown prose matching your committed checks.

Pre-loaded read-only variables (all dicts/lists/primitives, NOT objects with attributes):
- \`problem\` (dict), \`initial_source\` (str), \`final_source\` (str), \`last_seq\` (int), \`events\` (list[dict]), \`jobs\` (list[dict]), \`pauses\`, \`annotations\`, \`assistance\` (list[dict]), \`intake\` (dict | None)
- \`messages\` (list[dict] with keys \`alias\`, \`id\`, \`role\`, \`text\`), \`question_review\` (dict | None), \`previous_development\` (dict | None), \`previous_checks\` (dict | None), \`conversation_guide\`, \`attempt_completion\`

Inspection & doc helpers:
- \`replay(seq)\` -> returns \`dict\` \`{"seq", "eventType", "elapsedMs", "duringPause", "source"}\` (use \`replay(seq)["source"]\` for text!)
- \`diff(from_seq, to_seq, context_lines=3)\` -> returns unified diff \`str\`
- \`search_edits(pattern, limit=20)\` -> returns list[dict] matching edit events
- \`code_lines(seq, start_line=1, end_line=200)\` -> returns numbered source \`str\`
- \`read_evidence(seq)\`, \`read_assistance(id)\`, \`sdk_help(name=None)\`
- \`read_doc(target, section=None, version=None)\` (e.g. ${docHint}) -> returns doc excerpt + \`sourceId\`
- \`read_stdlib_source(module, path, start_line=1, end_line=120, version=25)\`, \`list_sources()\`

Grounded draft builders & commit (no \`inspect\`, \`dir\`, or \`help\` — use \`sdk_help()\`):
- \`cite(ref, quote)\`: \`ref\` is \`"U1"\`..\`"Un"\`, \`-1\` (latest user msg), \`"H1"\`, or UUID prefix. \`quote\` MUST be a verbatim substring of that learner message!
- \`make_focus(start_seq, end_seq=None, label="...", mode=None, pause_seq=None)\`
- \`set_check(topic, status, assessment, evidence=[], recording_evidence=[], uncertainty=None)\`
  - Topics: \`"approach"\`, \`"timeComplexity"\`, \`"spaceComplexity"\`
  - \`evidence\` takes \`[cite(...)]\` learner quotes ONLY; \`recording_evidence\` takes integer edit \`seq\` numbers ONLY (e.g. \`[last_seq]\`).
  - Unchanged \`explained\`/\`inferred\` checks are ALREADY pre-seeded on follow-up turns!
  - ${isOpeningTurn ? "Opening turn: assign explained/inferred/open/needs-practice from intake/code/messages." : "Follow-up turn: upgrading a check to 'explained' MUST cite a new learner message after the last assistant turn, or call correct_prior_assessment(...) if fixing an earlier oversight."}
  - \`inferred\` requires non-empty \`recording_evidence\` with \`evidence=[]\` and \`uncertainty=None\`.
- \`set_status(status="exploring"|"ready")\`, \`set_focus(focus=make_focus(...) | None)\` (\`status="ready"\` requires at least one baseline approach!)
- \`set_selection(asked=[], surfaced=[], note="...")\` (Asked IDs: ${allQuestionIds.join(", ") || "none"}; Verified Surfaced IDs: ${verifiedQuestionIds.join(", ") || "none"})
  - (Takeaways \`summary\`/\`strengths\`/\`gaps\`/\`moments\`/\`exercise\` are synthesized separately after reflection; you do NOT need to call \`set_evaluation\`, though it remains a harmless no-op compat helper.)
- Development builders (prefer these over raw \`set_development\`):
  - \`add_approach(id="a1", label="...", origin="recorded", observation="...", start_seq=last_seq, end_seq=last_seq, learner_evidence=[], intent_status="hypothesis", intent_statement="...")\` (Recorded approaches MUST pass a non-zero \`start_seq\`/\`end_seq\` where the implementation actually appears!)
  - \`set_active_approach(baseline_id="a1", active_id="a1")\`
  - \`add_revisit(id="r1", approach_id="a1", skill="...", reason="...", kind="correctness"|"implementation"|"independent-recall"|"optimization", status="open", evidence=[last_seq], learner_evidence=[])\`
  - \`resolve_revisit(id, evidence=[cite(...)], resolution_note="...")\`
  - \`set_optimization(status="not-discussed"|"offered"|"exploring"|"deferred"|"explained"|"demonstrated", approach_id=None)\`
- \`add_tech_claim(claim="...", source_ids=[src_id], basis="documented", use="assessment")\`: Call \`list_sources()\` on opening turns; if your assessment or explanation relies on a Java/C++ stdlib API fact (e.g. \`Math.ceilDiv\`, \`PriorityQueue\`, \`HashMap\`, \`Arrays.sort\`) already in \`list_sources()\` or \`read_doc()\`, register it with \`add_tech_claim(claim, [source_id], basis="documented", use="assessment")\`. Leave \`technicalClaims\` empty for algorithm Big-O analysis or learner code behavior.
- \`check_draft()\` -> deterministic pre-flight check (\`0\` LLM cost) returning \`{'ok', 'blocking', 'advisory_count', 'hydrated_seqs'}\` so you can catch bad sequences/quotes before \`commit_analysis()\`.
- \`commit_analysis()\` -> validates & freezes committed draft. Returns \`{'ok': True, ...}\` or \`{'ok': False, 'errors': [...]}\`.

Example Phase 1 commit pattern:
\`\`\`python
add_approach(id="a1", label="Binary search", origin="recorded", observation="Searches k with ceilDiv helper.", start_seq=last_seq, end_seq=last_seq)
set_check("approach", "inferred", "Code implements binary search over eating speed.", recording_evidence=[last_seq])
set_check("timeComplexity", "open", "Intake gives O(n log n) without defining n or log factor.", uncertainty="Define n and the search bound.")
set_check("spaceComplexity", "inferred", "Only scalar loop variables allocated.", recording_evidence=[last_seq])
set_focus(make_focus(last_seq, last_seq, "Final implementation"))
set_selection(asked=[], surfaced=[], note="Probe binary search upper bound and complexity basis.")
set_status("exploring")
print(commit_analysis())
\`\`\`

CRITICAL GROUNDING RULES:
1. Verify exact sequence behavior via \`diff()\` / \`replay(seq)["source"]\` BEFORE writing observations in \`development\` or checks.
2. Keep existing valid \`previous_development\` approaches intact unless correcting an observed error; never cite unknown \`assistanceIds\` or assistant messages in \`cite()\`.`;
}

export function validateProseDelivery(
  prose: string,
  status: "exploring" | "ready",
): string | null {
  const cleaned = prose.trim();
  if (!cleaned || cleaned.length < 8) {
    return "Reply prose is empty or too short (write 2-5 crisp Markdown sentences).";
  }
  if (/```python\b/i.test(cleaned)) {
    return "Phase 2 must contain ONLY your learner-facing reply prose, not Python code blocks.";
  }
  if (cleaned.length > 10_000) {
    return "Reply prose exceeds 10,000 characters.";
  }
  if (/\*\*Question(?::|\*\*)/i.test(cleaned)) {
    return "Remove '**Question:**' worksheet header; write natural conversational Markdown.";
  }
  if (status === "ready" && hasDirectCoachQuestion(cleaned)) {
    return "status is 'ready': acknowledge cleanly without asking a mandatory closing question.";
  }
  return null;
}

export async function runReflectionCoachSdk(params: {
  attempt: Attempt;
  choice: AgentChoice;
  language: LanguageId;
  coachInstructions: string;
  coachInput: Record<string, any>;
  allQuestionIds: string[];
  verifiedQuestionIds: string[];
  questionReview: any;
  inheritedSources: ResearchSource[];
  previousDevelopment: ReflectionDevelopment | undefined;
  turnOutputSchema: z.ZodTypeAny;
  rawOutputJsonSchema: unknown;
  runtime: OpenAiCompatRuntime;
  auditChoice: AgentChoice;
  timeoutMs: number;
  skipEvidenceAudit?: boolean;
  onAuditFailed?: (
    checkpoint: {
      draft: Record<string, unknown>;
      issues: AuditIssue[];
      retrievedEvidence: any;
      sources: ResearchSource[];
      model: string;
      effort: string;
    },
  ) => void;
  auditRunner: (opts: {
    policy: string;
    payload: unknown;
    schema: unknown;
    auditChoice: AgentChoice;
    timeoutMs: number;
    signal?: AbortSignal;
  }) => Promise<{ value: unknown; traceId?: string }>;
  searchTechnicalFn: (
    query: string,
    tier: "official" | "secondary",
    choice: AgentChoice,
    lang: LanguageId,
    remainingMs: number,
  ) => Promise<{ results: Array<{ title: string; url: string }> }>;
  finalAuditAllowanceMs: number;
  trace?: AgentTrace;
}): Promise<{
  value: any;
  model: string;
  effort: string;
  research?: ResearchBundle;
  retrievedEvidence: any;
}> {
  const signal = currentAbortSignal();
  throwIfAborted(signal);
  const deadline = Date.now() + params.timeoutMs;
  const lang = params.language;
  const cfg = languageConfig(lang);

  let verifiedSources: ResearchSource[] = [...params.inheritedSources];
  const createResearchState = (maxCalls = 14) => {
    const ev = new AgentEvidence(params.attempt);
    const res =
      lang === "cpp"
        ? new CppResearch(
            params.attempt,
            (q, t) =>
              params.searchTechnicalFn(
                q,
                t,
                params.choice,
                "cpp",
                Math.max(250, deadline - Date.now()),
              ),
            undefined,
            verifiedSources,
            maxCalls,
          )
        : new JavaResearch(
            params.attempt,
            (q, t) =>
              params.searchTechnicalFn(
                q,
                t,
                params.choice,
                "java",
                Math.max(250, deadline - Date.now()),
              ),
            undefined,
            verifiedSources,
            maxCalls,
          );
    return { retrievedEvidence: ev, research: res };
  };
  const { retrievedEvidence, research } = createResearchState();

  // Augment turn schema identically to reflect() + AgentRuntime.runInternal
  const augmentedTurnSchema =
    params.turnOutputSchema instanceof z.ZodObject
      ? params.turnOutputSchema.extend({ technicalClaims: technicalClaimsSchema })
      : params.turnOutputSchema;
  const augmentedCandidateJsonSchema =
    params.rawOutputJsonSchema &&
    typeof params.rawOutputJsonSchema === "object" &&
    !Array.isArray(params.rawOutputJsonSchema)
      ? {
          ...(params.rawOutputJsonSchema as Record<string, any>),
          properties: {
            ...((params.rawOutputJsonSchema as Record<string, any>).properties ?? {}),
            technicalClaims: z.toJSONSchema(technicalClaimsSchema),
          },
          required: [
            ...((params.rawOutputJsonSchema as Record<string, any>).required ?? []),
            "technicalClaims",
          ],
        }
      : params.rawOutputJsonSchema;

  const builder = new ReflectionDraftBuilder(
    params.attempt,
    params.previousDevelopment,
    params.allQuestionIds,
    params.verifiedQuestionIds,
    augmentedTurnSchema,
    () => research,
  );

  // Build read-only Monty global bindings matching classic notebook projections
  const compactEvents = buildCompactEvents(params.attempt);
  const compactAssistance = buildCompactAssistance(params.attempt);
  const editIndex: IndexedEditEntry[] = buildEditIndex(params.attempt);
  const pauses = pauseMetadata(params.attempt);
  const aliasedMessages = params.coachInput.conversation ?? [];

  const readonlyGlobals: Record<string, unknown> = {
    problem: params.attempt.problem,
    initial_source: params.attempt.initialSource,
    final_source: params.attempt.source,
    last_seq: params.attempt.lastSeq,
    events: compactEvents,
    jobs: compactJobsForPrompt(params.attempt.jobs),
    pauses,
    annotations: params.attempt.annotations,
    assistance: compactAssistance,
    intake: params.attempt.reflection?.intake ?? null,
    messages: aliasedMessages,
    question_review: params.coachInput.questionReview ?? null,
    previous_development: params.previousDevelopment ?? null,
    previous_checks: params.coachInput.previousEvaluation?.checks ?? null,
    conversation_guide: params.coachInput.conversationGuide ?? "",
    attempt_completion: params.coachInput.attemptCompletion ?? null,
  };

  let lastGoodDump: Buffer | undefined;
  let cellCount = 0;

  const hostFunctions: Record<
    string,
    (args: unknown[], kwargs: Record<string, unknown> | undefined) => Promise<unknown> | unknown
  > = {
    replay: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["seq"]);
      const seq = Number(a.seq);
      if (!Number.isInteger(seq) || seq < 0 || seq > params.attempt.lastSeq) {
        throw makePythonError("ValueError", `Invalid seq ${String(a.seq)}.`);
      }
      const ev = params.attempt.events.find((e) => e.seq === seq);
      const src = seq === 0 ? params.attempt.initialSource : replay(params.attempt, seq);
      const data = {
        seq,
        eventType: seq === 0 ? "initial" : ev?.type ?? "state",
        elapsedMs: ev ? solvingTime(params.attempt, ev.at) : 0,
        duringPause: ev ? Boolean(pauseAt(params.attempt, ev.at)) : false,
        source: src,
      };
      retrievedEvidence.capture("replay", { seq }, data);
      return normalizeMontyValue(data);
    },
    diff: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "from_seq",
        "to_seq",
        "context_lines",
      ]);
      const fromSeq = Number(a.from_seq ?? a.fromSeq ?? 0);
      const toSeq = Number(a.to_seq ?? a.toSeq ?? params.attempt.lastSeq);
      const ctx = Number(a.context_lines ?? a.contextLines ?? 3);
      if (
        !Number.isInteger(fromSeq) ||
        !Number.isInteger(toSeq) ||
        fromSeq < 0 ||
        toSeq < 0 ||
        fromSeq > params.attempt.lastSeq ||
        toSeq > params.attempt.lastSeq
      ) {
        throw makePythonError("ValueError", "diff sequences out of range.");
      }
      const before = fromSeq === 0 ? params.attempt.initialSource : replay(params.attempt, fromSeq);
      const after = toSeq === 0 ? params.attempt.initialSource : replay(params.attempt, toSeq);
      const rawDiff = unifiedDiff(before, after, `seq-${fromSeq}`, `seq-${toSeq}`, ctx);
      const sourceDiff = truncateText(rawDiff, 10_000).text;
      retrievedEvidence.capture("diff", { fromSeq, toSeq }, { fromSeq, toSeq, diff: sourceDiff });
      return sourceDiff;
    },
    search_edits: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["pattern", "limit"]);
      const pattern = String(a.pattern ?? "").trim().toLowerCase();
      const limit = Math.max(1, Math.min(50, Number(a.limit ?? 20) || 20));
      const matched = editIndex
        .filter(
          (e) =>
            !pattern ||
            e.insertedText.toLowerCase().includes(pattern) ||
            e.removedText.toLowerCase().includes(pattern) ||
            (e.origin ?? "").toLowerCase().includes(pattern),
        )
        .slice(0, limit);
      retrievedEvidence.capture("search_edits", { pattern, limit }, matched);
      return normalizeMontyValue(matched);
    },
    code_lines: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["seq", "start_line", "end_line"]);
      const seq = Number(a.seq ?? params.attempt.lastSeq);
      const startLine = Math.max(1, Number(a.start_line ?? a.start ?? 1) || 1);
      const endLine = Math.max(startLine, Number(a.end_line ?? a.end ?? 200) || 200);
      const src = seq === 0 ? params.attempt.initialSource : replay(params.attempt, seq);
      const lines = src.split(/\r?\n/).slice(startLine - 1, endLine);
      const formatted = lines.map((l, idx) => `${startLine + idx}: ${l}`).join("\n");
      retrievedEvidence.capture("code_lines", { seq, startLine, endLine }, { seq, lineCount: lines.length });
      return formatted;
    },
    read_evidence: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["seq"]);
      const data = retrievedEvidence.read(Number(a.seq));
      return normalizeMontyValue(data);
    },
    read_assistance: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["id"]);
      const targetId = String(a.id ?? "").trim();
      const found = referenceEvidence(params.attempt).find((h) => h.id === targetId);
      if (!found) {
        throw makePythonError("ValueError", `No assistance entry found with id "${targetId}".`);
      }
      const { research: _r, ...compact } = found;
      retrievedEvidence.capture("read_assistance", { id: targetId }, compact);
      return normalizeMontyValue(compact);
    },
    list_sources: () => {
      const srcs = research.exportVerifiedSources().map((s) => ({
        id: s.id,
        title: s.title,
        kind: s.kind,
        url: s.url,
        version: s.version,
      }));
      return normalizeMontyValue(srcs);
    },
    read_doc: async (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["target", "section", "version"]);
      const target = String(a.target ?? "").trim();
      const section = a.section === undefined || a.section === null ? null : String(a.section);
      if (lang === "cpp") {
        const mapped = resolveCppDocTarget(target, section);
        try {
          const res = await research.handle("read_cpp_reference", {
            ...mapped,
            standard: "c++23",
          });
          return normalizeMontyValue(res);
        } catch (err) {
          if (
            err instanceof AgentInterruptedError ||
            (err instanceof Error && err.name === "ValueError")
          ) {
            throw err;
          }
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
      if (lang === "python" || lang === "javascript" || lang === "typescript" || lang === "rust" || lang === "csharp") {
        try {
          const provider = getReferenceProvider(lang);
          const doc = await provider.readDoc({ path: target });
          return normalizeMontyValue(doc);
        } catch (err) {
          if (
            err instanceof AgentInterruptedError ||
            (err instanceof Error && err.name === "ValueError")
          ) {
            throw err;
          }
          return {
            ok: false,
            error: err instanceof Error ? err.message : String(err),
          };
        }
      }
      const mapped = resolveJavaDocTarget(target, section);
      const versionRaw = a.version === undefined || a.version === null ? 25 : Number(a.version);
      const version = [8, 11, 17, 21, 25].includes(versionRaw) ? versionRaw : 25;
      try {
        const res = await research.handle("read_java_reference", {
          version,
          document: "api",
          path: mapped.path,
          section: mapped.section,
        });
        return normalizeMontyValue(res);
      } catch (err) {
        if (
          err instanceof AgentInterruptedError ||
          (err instanceof Error && err.name === "ValueError")
        ) {
          throw err;
        }
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    read_stdlib_source: async (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "module",
        "path",
        "start_line",
        "end_line",
        "version",
      ]);
      try {
        if (lang === "cpp") {
          const res = await research.handle("read_cpp_source", {
            library: String(a.module ?? "libcxx"),
            path: String(a.path ?? ""),
            startLine: Number(a.start_line ?? 1),
            endLine: Number(a.end_line ?? 120),
          });
          return normalizeMontyValue(res);
        }
        if (lang !== "java") {
          return {
            ok: false,
            error: `Stdlib source inspection is not configured for ${lang}; use read_doc instead.`,
          };
        }
        const versionRaw = Number(a.version ?? 25);
        const version = [8, 11, 17, 21, 25].includes(versionRaw) ? versionRaw : 25;
        const res = await research.handle("read_java_source", {
          version,
          module: String(a.module ?? "java.base"),
          path: String(a.path ?? ""),
          startLine: Number(a.start_line ?? 1),
          endLine: Number(a.end_line ?? 120),
        });
        return normalizeMontyValue(res);
      } catch (err) {
        if (
          err instanceof AgentInterruptedError ||
          (err instanceof Error && err.name === "ValueError")
        ) {
          throw err;
        }
        return {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    },
    sdk_help: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["name"]);
      return getSdkHelpText(a.name);
    },
    search_docs: () => ({ ok: false, reason: "unavailable" }),
    resolve_symbol: () => ({ ok: false, reason: "unavailable" }),
    cite: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["ref", "quote"]);
      return normalizeMontyValue(builder.cite(a.ref, a.quote));
    },
    make_focus: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "start_seq",
        "end_seq",
        "label",
        "mode",
        "pause_seq",
      ]);
      return normalizeMontyValue(builder.makeFocus(a));
    },
    set_check: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "topic",
        "status",
        "assessment",
        "evidence",
        "recording_evidence",
        "uncertainty",
      ]);
      return normalizeMontyValue(builder.setCheck(a));
    },
    correct_prior_assessment: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "topic",
        "status",
        "assessment",
        "evidence",
        "recording_evidence",
        "uncertainty",
        "seqs",
      ]);
      return normalizeMontyValue(builder.correctPriorAssessment(a));
    },
    set_status: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["status"]);
      return normalizeMontyValue(builder.setStatus(a.status));
    },
    set_focus: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["focus"]);
      return normalizeMontyValue(builder.setFocus(a.focus));
    },
    set_selection: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["asked", "surfaced", "note"]);
      return normalizeMontyValue(builder.setSelection(a));
    },
    set_evaluation: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "summary",
        "strengths",
        "gaps",
        "moments",
        "exercise",
      ]);
      return normalizeMontyValue(builder.setEvaluation(a));
    },
    add_strength: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "skill",
        "observation",
        "evidence",
        "learner_evidence",
      ]);
      return normalizeMontyValue(builder.addStrength(a));
    },
    add_gap: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "skill",
        "observation",
        "evidence",
        "learner_evidence",
      ]);
      return normalizeMontyValue(builder.addGap(a));
    },
    set_development: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["dev"]);
      return normalizeMontyValue(builder.setDevelopment(a.dev));
    },
    add_approach: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "id",
        "label",
        "origin",
        "observation",
        "start_seq",
        "end_seq",
        "assistance_ids",
        "learner_evidence",
        "intent_status",
        "intent_statement",
      ]);
      return normalizeMontyValue(builder.addApproach(a));
    },
    set_active_approach: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["baseline_id", "active_id"]);
      return normalizeMontyValue(builder.setActiveApproach(a.baseline_id, a.active_id));
    },
    add_revisit: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, [
        "id",
        "approach_id",
        "skill",
        "reason",
        "kind",
        "status",
        "evidence",
        "learner_evidence",
      ]);
      return normalizeMontyValue(builder.addRevisit(a));
    },
    resolve_revisit: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["id", "evidence", "resolution_note"]);
      return normalizeMontyValue(builder.resolveRevisit(a.id, a.evidence, a.resolution_note));
    },
    set_optimization: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["status", "approach_id"]);
      return normalizeMontyValue(builder.setOptimization(a.status, a.approach_id));
    },
    add_tech_claim: (args, kwargs) => {
      const a = resolveArgsAndKwargs(args, kwargs, ["claim", "source_ids", "basis", "use"]);
      return normalizeMontyValue(builder.addTechClaim(a));
    },
    clear_tech_claims: () => normalizeMontyValue(builder.clearTechClaims()),
    draft_summary: () => normalizeMontyValue(builder.draftSummary()),
    check_draft: () => {
      const report = hydrateAndVerifyCandidate({
        candidate: builder.getWorkingDraft(),
        attempt: params.attempt,
        evidence: retrievedEvidence,
        context: params.coachInput,
      });
      return normalizeMontyValue({
        ok: report.blockingIssues.length === 0,
        blocking: report.blockingIssues.map((i) => ({
          field: i.fieldPath,
          message: i.message,
          hint: i.repairHint,
        })),
        advisory_count: report.advisoryIssues.length,
        hydrated_seqs: report.hydratedSeqs,
      });
    },
    commit_analysis: () => normalizeMontyValue(builder.commitAnalysis()),
  };

  const executeCell = async (
    code: string,
  ): Promise<{
    ok: boolean;
    stdout: string;
    result?: unknown;
    errorText?: string;
    helperCalls: number;
    helperErrors: string[];
    committedNow: boolean;
  }> => {
    throwIfAborted(signal);
    const callIdx = ++cellCount;
    const preCellSnap = builder.snapshotState();
    const mutationsBefore = builder.getMutationCount();
    const collector = new CollectString(256 * 1024);
    let helperCalls = 0;
    const helperErrors: string[] = [];

    params.trace?.event("tool.started", {
      callId: `sdk_cell_${callIdx}`,
      tool: "run_notebook",
      input: { code },
    });
    const t0 = Date.now();
    const pool = await getNotebookPool("native");
    const session = await checkoutNotebookSession(pool);
    try {
      if (lastGoodDump) {
        await session.loadSession(lastGoodDump);
      }
      let snap = await session.feedStart(code, { printCallback: collector });
      while (!(snap instanceof MontyComplete)) {
        throwIfAborted(signal);
        if (snap instanceof NameLookupSnapshot) {
          const vName = snap.variableName;
          if (vName in readonlyGlobals && !snap.objectId) {
            snap = await snap.resumeValue(readonlyGlobals[vName]);
          } else if (vName in hostFunctions && !snap.objectId) {
            snap = await snap.resume(vName);
          } else {
            snap = await snap.resume();
          }
          continue;
        }
        if (snap instanceof FutureSnapshot) {
          snap = await snap.resumeAuto();
          continue;
        }
        if (snap instanceof FunctionSnapshot) {
          const fnSnap = snap;
          const fnName = fnSnap.functionName;
          const fn = hostFunctions[fnName];
          if (!fn) {
            snap = await fnSnap.resumeNotFound();
            continue;
          }
          helperCalls++;
          const remainingMs = Math.max(250, deadline - Date.now());
          const hostTimeoutMs = Math.min(HOST_CALL_TIMEOUT_MS, remainingMs);
          let hostVal: unknown;
          let hostErrObj: Error | null = null;
          try {
            hostVal = await Promise.race([
              Promise.resolve(fn(fnSnap.args, fnSnap.kwargs)),
              new Promise<never>((_, reject) => {
                const timer = setTimeout(
                  () => reject(makePythonError("TimeoutError", `${fnName} timed out after ${hostTimeoutMs}ms`)),
                  hostTimeoutMs,
                );
                timer.unref?.();
              }),
            ]);
          } catch (hostErr) {
            if (
              hostErr instanceof AgentInterruptedError ||
              (hostErr && typeof hostErr === "object" && (hostErr as any).interrupted)
            ) {
              throw hostErr;
            }
            hostErrObj =
              hostErr instanceof Error
                ? hostErr
                : makePythonError("RuntimeError", String(hostErr));
            helperErrors.push(`${fnName}:${hostErrObj.message}`);
          }
          // Resume OUTSIDE the host try/catch so Python exceptions later in the cell
          // propagate to the cell rollback handler instead of re-resuming fnSnap.
          snap = hostErrObj
            ? await fnSnap.resumeError(hostErrObj)
            : await fnSnap.resume(hostVal);
          continue;
        }
        break;
      }
      lastGoodDump = await session.dump();
      const stdout = truncateText(collector.output, SDK_STDOUT_CAP).text;
      const result = snap instanceof MontyComplete ? fromMontyValue(snap.output) : undefined;
      params.trace?.event("tool.completed", {
        callId: `sdk_cell_${callIdx}`,
        tool: "run_notebook",
        ok: true,
        durationMs: Date.now() - t0,
      });
      return {
        ok: true,
        stdout,
        result,
        helperCalls,
        helperErrors,
        committedNow: builder.isCommitted() && builder.getMutationCount() > mutationsBefore,
      };
    } catch (cellErr) {
      if (
        cellErr instanceof AgentInterruptedError ||
        (cellErr && typeof cellErr === "object" && (cellErr as any).interrupted)
      ) {
        throw cellErr;
      }
      // Atomic rollback on uncaught Python error inside a cell.
      builder.restoreState(preCellSnap);
      const stdout = truncateText(collector.output, SDK_STDOUT_CAP).text;
      const errorText =
        cellErr instanceof Error ? `${cellErr.name}: ${cellErr.message}` : String(cellErr);
      params.trace?.event("tool.completed", {
        callId: `sdk_cell_${callIdx}`,
        tool: "run_notebook",
        ok: false,
        durationMs: Date.now() - t0,
      });
      return {
        ok: false,
        stdout,
        errorText,
        helperCalls,
        helperErrors,
        committedNow: false,
      };
    } finally {
      await session.close().catch(() => {});
    }
  };

  const instructions = buildSdkSystemInstructions(
    lang,
    params.coachInstructions,
    params.allQuestionIds,
    params.verifiedQuestionIds,
    builder.isOpeningTurn,
  );
  const repl = await params.runtime.openTextReplSession({
    modelId: params.choice.model,
    effort: params.choice.effort,
    baseInstructions: instructions,
    trace: params.trace,
  });

  const initialPrompt = JSON.stringify({
    task: "PHASE 1: Inspect the recording/messages in Python, update assessments/development, and call commit_analysis() until it returns ok=True.",
    input: params.coachInput,
  });

  const runPhase1Loop = async (firstPrompt: string) => {
    let promptText = firstPrompt;
    let consecutiveNoOps = 0;
    let consecutiveSameErrs = 0;
    let lastCellSig = "";
    let lastErrSig = "";
    let rounds = 0;

    while (!builder.isCommitted()) {
      throwIfAborted(signal);
      rounds++;
      if (cellCount >= MAX_PHASE1_CELLS || rounds > MAX_PHASE1_CELLS) {
        throw new Error(
          `SDK coach exceeded ${MAX_PHASE1_CELLS} Python cells without committing valid analysis.`,
        );
      }
      const remainingMs = deadline - Date.now();
      const reserve = params.timeoutMs >= 60_000 ? PHASE2_RESERVE_MS : 2_000;
      if (rounds > 1 && remainingMs < reserve) {
        throw new Error(
          "Coaching took too long. Your attempt is saved; you can retry.",
        );
      }
      const reply = await repl.sendMessage(promptText, {
        timeoutMs: Math.max(250, remainingMs),
        signal,
      });
      const fences = extractPythonFences(reply.text);
      if (!fences.length) {
        consecutiveNoOps++;
        if (consecutiveNoOps >= 3) {
          throw new Error(
            "SDK coach failed to emit Python code blocks cleanly during Phase 1.",
          );
        }
        promptText =
          "No ```python``` block found and draft is not committed yet. Write a ```python``` block to inspect or call `commit_analysis()`.";
        continue;
      }

      const outputs: string[] = [];
      let roundMadeProgress = false;
      let roundFailedSig: string | null = null;
      for (let i = 0; i < fences.length; i++) {
        const block = fences[i]!;
        const mutBefore = builder.getMutationCount();
        const cellStartedAt = Date.now();
        const res = await executeCell(block);
        const cellDurationMs = Date.now() - cellStartedAt;
        if (builder.getMutationCount() > mutBefore || (res.helperCalls > 0 && !isTrivialCellCode(block) && block !== lastCellSig)) {
          roundMadeProgress = true;
        }
        lastCellSig = block;
        const pContent = params.attempt.problem.content;
        const pExRaw = params.attempt.problem.exampleInputs?.raw;
        params.trace?.event("sdk.cell.receipt", {
          format: "sdk-cell-receipt.v1",
          round: rounds,
          cellIndex: i + 1,
          cellCount: fences.length,
          ok: res.ok,
          durationMs: cellDurationMs,
          ...(res.stdout
            ? { stdout: omitOverlappingProblemOutput(res.stdout, pContent, pExRaw) }
            : {}),
          ...(res.result !== undefined
            ? { result: omitOverlappingProblemOutput(res.result, pContent, pExRaw) }
            : {}),
          ...(res.errorText
            ? { traceback: omitOverlappingProblemOutput(res.errorText, pContent, pExRaw) }
            : {}),
        });
        const header = `[Cell ${i + 1}/${fences.length} ${res.ok ? "OK" : "ERROR"}]`;
        const parts: string[] = [header];
        if (res.stdout) parts.push(`stdout:\n${res.stdout}`);
        if (res.result !== undefined) {
          parts.push(`result:\n${JSON.stringify(res.result)}`);
        }
        if (res.errorText) {
          parts.push(`traceback:\n${res.errorText}`);
          roundFailedSig = res.errorText;
        }
        outputs.push(parts.join("\n"));
        if (!res.ok || builder.isCommitted()) {
          break;
        }
      }

      if (builder.isCommitted()) break;

      if (!roundMadeProgress && fences.every(isTrivialCellCode)) {
        consecutiveNoOps++;
      } else {
        consecutiveNoOps = 0;
      }
      if (roundFailedSig) {
        consecutiveSameErrs =
          roundFailedSig === lastErrSig ? consecutiveSameErrs + 1 : 1;
        lastErrSig = roundFailedSig;
      } else {
        consecutiveSameErrs = 0;
        lastErrSig = "";
      }

      if (consecutiveNoOps >= 2 || consecutiveSameErrs >= 3) {
        const reason =
          consecutiveNoOps >= 2 ? "no-op-loop" : "repeated-python-error";
        params.trace?.event("tool.stall_breaker", { reason, round: rounds });
        if (consecutiveNoOps >= 3 || consecutiveSameErrs >= 4) {
          throw new Error(
            `SDK coach stalled (${reason}) without committing valid analysis.`,
          );
        }
        promptText =
          outputs.join("\n\n") +
          "\n\nStall detected: stop trivial calls and either fix your assessment/citations and call `commit_analysis()` now, or stop.";
      } else {
        promptText =
          outputs.join("\n\n") +
          "\n\nDraft not yet committed. Inspect what is still needed and call `commit_analysis()`.";
      }
    }
  };

  const generateValidProse = async (): Promise<{
    parsed: any;
    bundle?: ResearchBundle;
  }> => {
    const committed = builder.getCommittedDraft();
    if (!committed) {
      throw new Error("Internal SDK error: missing committed draft before Phase 2.");
    }
    const status = committed.status as "exploring" | "ready";
    const checksSummary = (["approach", "timeComplexity", "spaceComplexity"] as const)
      .map((k) => `${k}=${committed.checks[k].status}`)
      .join(", ");
    let phase2Prompt = `PHASE 2: Your analysis is committed (status=${status}, checks: ${checksSummary}, note: ${committed.coachingSelectionNote || "grounded reflection"}).
Write ONLY your learner-facing reply as 2–5 natural ${cfg.shortLabel}/Markdown sentences (no Python code blocks, no '**Question:**' headers${status === "ready" ? ", and NO closing question since status='ready'" : ""}).`;

    let lastProseError = "";
    for (let attemptIdx = 0; attemptIdx < 2; attemptIdx++) {
      throwIfAborted(signal);
      const rem = deadline - Date.now();
      const budget =
        params.finalAuditAllowanceMs > 0
          ? Math.max(rem, Math.min(30_000, params.finalAuditAllowanceMs))
          : Math.max(250, rem);
      const reply = await repl.sendMessage(phase2Prompt, {
        timeoutMs: budget,
        signal,
      });
      const prose = reply.text.trim();
      const err = validateProseDelivery(prose, status);
      if (!err) {
        const finalRaw = { ...builder.getCommittedDraft(), message: prose };
        const validated = builder.validateCandidate(finalRaw);
        return validated;
      }
      lastProseError = err;
      phase2Prompt = `Prose validation failed: ${err}\nRewrite ONLY your 2–5 sentence learner-facing Markdown reply matching committed status=${status}.`;
    }
    throw new Error(`SDK Phase 2 prose check failed: ${lastProseError}`);
  };

  try {
    await runPhase1Loop(initialPrompt);
    const initial = await generateValidProse();
    let currentBundle = initial.bundle;

    const stripSdkDraft = (draft: unknown) => {
      const cleanCandidate =
        draft && typeof draft === "object" && !Array.isArray(draft)
          ? { ...(draft as Record<string, unknown>) }
          : {};
      delete cleanCandidate.askedQuestionIds;
      delete cleanCandidate.surfacedQuestionIds;
      delete cleanCandidate.coachingSelectionNote;
      const cleanSchema =
        augmentedCandidateJsonSchema &&
        typeof augmentedCandidateJsonSchema === "object"
          ? (() => {
              const s = structuredClone(
                augmentedCandidateJsonSchema,
              ) as Record<string, any>;
              if (s.properties) {
                delete s.properties.askedQuestionIds;
                delete s.properties.surfacedQuestionIds;
                delete s.properties.coachingSelectionNote;
              }
              if (Array.isArray(s.required)) {
                s.required = s.required.filter(
                  (k: string) =>
                    ![
                      "askedQuestionIds",
                      "surfacedQuestionIds",
                      "coachingSelectionNote",
                    ].includes(k),
                );
              }
              return s;
            })()
          : augmentedCandidateJsonSchema;
      return { candidate: cleanCandidate, candidateSchema: cleanSchema };
    };

    const loopResult = await runEvidenceAuditRepairLoop({
      initialDraft: initial.parsed,
      attempt: params.attempt,
      retrievedEvidence,
      context: params.coachInput,
      skipEvidenceAudit: params.skipEvidenceAudit,
      hasResearch: Boolean(research),
      deadline,
      totalTimeoutMs: params.timeoutMs,
      finalAuditAllowanceMs: params.finalAuditAllowanceMs,
      signal,
      trace: params.trace,
      modelName: repl.resolvedModel,
      effort: params.choice.effort,
      exportVerifiedSources: () => [
        ...verifiedSources,
        ...(research?.exportVerifiedSources() ?? []),
      ],
      grantRecoveryAllowance: (extra = 4) =>
        research?.grantRecoveryAllowance(extra),
      finishResearch: (draft) => {
        const fin = research?.finish(draft);
        currentBundle = fin ?? currentBundle;
        return fin;
      },
      stripForAudit: stripSdkDraft,
      invokeAuditor: async (auditParams) => {
        const auditOut = await params.auditRunner({
          policy: evidenceAuditPolicyV2,
          payload: compactAuditPayload({
            candidate: auditParams.candidate,
            candidateSchema: auditParams.candidateSchema,
            evidence: auditParams.evidence,
            source: auditParams.source,
            context: auditParams.context,
            retrievedEvidence: auditParams.retrievedEvidence,
            ...(auditParams.priorContext
              ? {
                  priorBlockingIssues:
                    auditParams.priorContext.previousBlockingIssues,
                  changedFields: auditParams.priorContext.changedFields,
                }
              : {}),
          }),
          schema: z.toJSONSchema(evidenceAuditV2ModelSchema),
          auditChoice: params.auditChoice,
          timeoutMs: auditParams.timeoutMs,
          signal,
        });
        return { value: auditOut.value, traceId: auditOut.traceId };
      },
      invokeRepair: async (repairParams) => {
        builder.reopenCommit();
        const repairPrompt = `Evidence audit (${repairParams.stage}) rejected your previous committed draft & reply. Resolve EVERY blocking issue below in a \`\`\`python\`\`\` block (call \`replay(seq)\` / \`read_evidence(seq)\` / \`read_doc(...)\` / \`check_draft()\` if needed, patch checks/evaluation/development/technicalClaims, and call \`commit_analysis()\`), then after commit rewrite your prose in Phase 2.
Blocking issues:
${JSON.stringify(
  repairParams.blockingIssues.map((i) => ({
    field: i.fieldPath,
    kind: i.kind,
    domain: i.domain,
    message: i.message,
    hint: i.repairHint,
    sequences: i.sequences,
  })),
  null,
  2,
)}
Unavailable sequences:
${JSON.stringify(repairParams.unavailableEvidence, null, 2)}`;
        await runPhase1Loop(repairPrompt);
        const repaired = await generateValidProse();
        currentBundle = repaired.bundle ?? currentBundle;
        return repaired.parsed;
      },
      onAuditFailed: params.onAuditFailed as any,
    });

    const value = loopResult.value;
    const finalBundle = loopResult.bundle ?? currentBundle;
    if (finalBundle) {
      finalBundle.audit = {
        passes: loopResult.auditPasses,
        revised: loopResult.revised,
      };
    }
    return {
      value,
      model: repl.resolvedModel,
      effort: params.choice.effort,
      research: finalBundle,
      retrievedEvidence: retrievedEvidence.bundle(),
    };
  } finally {
    repl.dispose();
  }
}
