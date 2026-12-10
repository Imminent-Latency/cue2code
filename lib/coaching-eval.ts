import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { z } from "zod";
import { c2cEnv } from "./env.mjs";
import { extractTraceUsageTokens } from "./agent-traces";
import { normalizeOpenAiCompatModelId } from "./openai-compat-store";
import { workSegments } from "./work-segments";
import { attemptLanguage, type LanguageId } from "./languages";
import {
  hasDirectCoachQuestion,
  openReflectionChecks,
  type ReflectionResult,
  type ReflectionTopicKey,
} from "./reflection";
import { type QuestionReview } from "./question-review";
import { latestQuestionReview } from "./question-review-runner";
import type { Attempt, ReflectionCheck } from "./types";

export type HistoricalTraceMetrics = {
  runId?: string;
  rootId?: string;
  model?: string;
  effort?: string;
  durationMs?: number;
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  reasoningTokens?: number;
  totalTokens?: number;
  toolCalls?: number;
  auditPasses?: number;
  auditRevised?: boolean;
};

export type EvalExpectations = {
  expectedStatus?: "exploring" | "ready";
  activeGuiding?: boolean;
  expectZoomOut?: boolean;
  expectTopicSignpost?: boolean;
  noMandatoryQuestion?: boolean;
};

export type CoachingEvalCase = {
  caseId: string;
  label: string;
  profileId: string;
  profileName: string;
  attemptId: string;
  slug: string;
  title: string;
  language: LanguageId;
  verdictSummary: string;
  turnNumber: number;
  msgIndex: number;
  learnerMessage: string;
  attempt: Attempt;
  precomputedQuestionReview?: QuestionReview;
  questionReviewSource?: "prefix-clean" | "none";
  baseline: {
    text: string;
    status: "exploring" | "ready";
    checks?: Record<ReflectionTopicKey, ReflectionCheck>;
    model?: string;
    effort?: string;
    trace?: HistoricalTraceMetrics;
  };
  expectations: EvalExpectations;
};

export type DiscoveredAttemptRecord = {
  profileId: string;
  profileName: string;
  attempt: Attempt;
  traces: HistoricalTraceMetrics[];
};

export type CoachingEvalChecks = {
  auditPass1: boolean;
  wordCount: number;
  sentenceCount: number;
  conciseLength: boolean;
  noTemplateHeader: boolean;
  statusMatchesExpected: boolean | null;
  checksAgreementRate: number | null;
  cleanClosure: boolean | null;
  noPrematureSkip: boolean | null;
  zoomOutDiagnosis: boolean | null;
  topicSignpost: boolean | null;
  deterministicScore: number;
};

export type JudgeScore = {
  pedagogicalAltitude: number;
  conversationalNaturalness: number;
  evidenceGrounding: number;
  checkCalibration: number;
  overallScore: number;
  rationale: string;
};

export const judgeOutputSchema = z.object({
  pedagogicalAltitude: z.number().int().min(1).max(5),
  conversationalNaturalness: z.number().int().min(1).max(5),
  evidenceGrounding: z.number().int().min(1).max(5),
  checkCalibration: z.number().int().min(1).max(5),
  overallScore: z.number().int().min(1).max(5),
  rationale: z.string().trim().min(1).max(600),
});

export type RoleTraceMetrics = {
  durationMs: number;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  totalTokens: number | null;
  toolCalls: number;
};

export type EvalTraceMetrics = {
  rootId?: string;
  usageKnown?: boolean;
  totalTokens: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  toolCalls: number;
  notebookCalls: number;
  readEvidenceCalls: number;
  auditPasses: number;
  auditRevised: boolean;
  byRole?: Record<string, RoleTraceMetrics>;
};

export type CoachingEvalCellResult = {
  caseId: string;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  repeatIndex?: number;
  ok: boolean;
  coachOk?: boolean;
  judgeOk?: boolean | null;
  judgeError?: string;
  error?: string;
  durationMs: number;
  result?: ReflectionResult;
  traceMetrics: EvalTraceMetrics;
  checks?: CoachingEvalChecks;
  judge?: JudgeScore;
};

export type EvalModelSummary = {
  modelSpec: string;
  totalCases: number;
  completedCases: number;
  failedCases: number;
  warmCases: number;
  warmCompleted: number;
  coldCases: number;
  coldCompleted: number;
  auditPass1Rate: number;
  auditRevisionRate: number;
  avgDeterministicScore: number;
  avgJudgeScore: number | null;
  judgeScoredCount: number;
  judgeTotalCount: number;
  medianDurationMs: number;
  meanDurationMs: number;
  avgInputTokens: number;
  avgCachedInputTokens: number;
  avgOutputTokens: number;
  avgReasoningTokens: number;
  avgTotalTokens: number;
  avgObservedTotalTokens: number;
  avgObservedDurationMs: number;
  avgToolCalls: number;
  avgWordCount: number;
};

export type CoachingEvalReportMeta = {
  generatedAt: string;
  policyVersion: string;
  harness?: "classic" | "sdk";
  reviewMode: "reuse" | "full";
  notebookEnabled: boolean;
  auditor: string;
  judge?: string;
  suite: string;
  repeats?: number;
  manifestHash?: string;
  gitBranch?: string;
  gitCommit?: string;
  codeFingerprint?: string;
  costRatesNote?: string;
};

export type CoachingEvalReport = {
  meta: CoachingEvalReportMeta;
  summaries: EvalModelSummary[];
  cases: CoachingEvalCase[];
  results: CoachingEvalCellResult[];
};

export function defaultDataDir(): string {
  const envDir = c2cEnv("DATA_DIR", "CUE_DATA_DIR", "DUO_DATA_DIR")?.trim();
  if (envDir) {
    return path.resolve(envDir);
  }
  return process.platform === "darwin"
    ? path.join(homedir(), "Library", "Application Support", "DuoLeetCode")
    : path.join(
        process.env.XDG_DATA_HOME || path.join(homedir(), ".local", "share"),
        "duoleetcode",
      );
}

function readProfilesFromDir(dataDir: string): { id: string; name: string; dir: string }[] {
  const regPath = path.join(dataDir, "profiles.json");
  const out: { id: string; name: string; dir: string }[] = [];
  if (existsSync(regPath)) {
    try {
      const raw = JSON.parse(readFileSync(regPath, "utf8"));
      if (Array.isArray(raw?.profiles)) {
        for (const p of raw.profiles) {
          if (!p?.id || typeof p.id !== "string") continue;
          const dir =
            p.id === "default" ? dataDir : path.join(dataDir, "profiles", p.id);
          out.push({
            id: p.id,
            name: typeof p.name === "string" && p.name.trim() ? p.name : p.id,
            dir,
          });
        }
      }
    } catch {}
  }
  if (!out.some((p) => p.id === "default")) {
    out.unshift({ id: "default", name: "Default", dir: dataDir });
  }
  return out;
}

function num(v: unknown): number {
  return typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
}

function readHistoricalTracesByAttempt(
  diagFile: string,
): Map<string, HistoricalTraceMetrics[]> {
  const map = new Map<string, HistoricalTraceMetrics[]>();
  if (!existsSync(diagFile)) return map;
  let db: DatabaseSync | undefined;
  try {
    db = new DatabaseSync(diagFile, { readOnly: true });
    const runs = db
      .prepare(
        `SELECT id, rootId, role, kind, attemptId, model, effort, startedAt, endedAt, status, usage
         FROM agent_runs
         WHERE attemptId IS NOT NULL AND role='reflection coach' AND kind='model'
         ORDER BY startedAt ASC, rowid ASC`,
      )
      .all() as any[];

    const auditStmt = db.prepare(
      `SELECT data FROM agent_events WHERE runId=? AND kind='audit.result' ORDER BY seq DESC LIMIT 1`,
    );
    const toolCountStmt = db.prepare(
      `SELECT COUNT(*) AS n FROM agent_events WHERE runId=? AND kind='tool.completed'`,
    );

    for (const r of runs) {
      const attemptId = String(r.attemptId);
      const usage = r.usage ? JSON.parse(String(r.usage)) : null;
      const {
        inputTokens,
        cachedInputTokens,
        outputTokens,
        reasoningTokens,
        totalTokens,
      } = extractTraceUsageTokens(usage);

      const auditRow = auditStmt.get(r.id) as { data?: string } | undefined;
      let auditPasses: number | undefined;
      if (auditRow?.data) {
        try {
          const parsedAudit = JSON.parse(auditRow.data);
          if (typeof parsedAudit?.pass === "number") auditPasses = parsedAudit.pass;
        } catch {}
      }
      const toolCount = Number(
        (toolCountStmt.get(r.id) as { n?: number } | undefined)?.n ?? 0,
      );
      const list = map.get(attemptId) ?? [];
      list.push({
        runId: String(r.id),
        rootId: String(r.rootId),
        model: r.model ? String(r.model) : undefined,
        effort: r.effort ? String(r.effort) : undefined,
        durationMs:
          typeof r.endedAt === "number" && typeof r.startedAt === "number"
            ? Math.max(0, r.endedAt - r.startedAt)
            : undefined,
        inputTokens,
        cachedInputTokens,
        outputTokens,
        reasoningTokens,
        totalTokens,
        toolCalls: toolCount,
        ...(auditPasses !== undefined
          ? { auditPasses, auditRevised: auditPasses > 1 }
          : {}),
      });
      map.set(attemptId, list);
    }
  } catch {
    return map;
  } finally {
    db?.close();
  }
  return map;
}

export type ParsedEvalCandidateSpec = {
  rawSpec: string;
  model: string;
  effort: string;
  transport: string;
};

export function parseEvalCandidateSpec(
  spec: string,
  defaultEffort: string,
): ParsedEvalCandidateSpec {
  const trimmed = spec.trim();
  const match = /^(.+)@(low|medium|high|minimal|xhigh|max|ultra)$/i.exec(trimmed);
  const rawModel = match ? match[1].trim() : trimmed;
  const effort = match ? match[2].toLowerCase() : defaultEffort;
  const lower = rawModel.toLowerCase();
  if (lower === "agy" || lower.startsWith("agy/")) {
    throw new Error(
      `Candidate model "${spec}" uses the headless "agy/" judge prefix instead of the platform ACP harness. Pass "agy-acp/<model>[@effort]" (e.g. "agy-acp/gemini-4-neon@low") so Antigravity is evaluated through the sandboxed ACP + MCP harness.`,
    );
  }
  if (lower === "claude" || lower.startsWith("claude/")) {
    throw new Error(
      `Candidate model "${spec}" must use the platform ACP prefix "claude-acp/<model>[@effort]" (e.g. "claude-acp/sonnet@low").`,
    );
  }
  const model = normalizeOpenAiCompatModelId(rawModel);
  const transport = model.startsWith("claude-acp/")
    ? "acp (claude-acp · strict-mcp)"
    : model.startsWith("agy-acp/")
      ? "acp (agy-acp · cue2code-sandbox)"
      : model.startsWith("codex-acp/")
        ? "acp (codex-acp · read-only)"
        : model.startsWith("openai-compat/")
          ? "openai-compat"
          : "codex";
  return {
    rawSpec: trimmed,
    model,
    effort,
    transport,
  };
}

function loadHydratedAttempt(db: DatabaseSync, rawJson: string): Attempt {
  const a = JSON.parse(rawJson) as Attempt;
  a.workSegments = workSegments(a);
  a.events = (
    db
      .prepare("SELECT data FROM events WHERE attempt_id=? ORDER BY seq")
      .all(a.id) as { data: string }[]
  ).map((x) => JSON.parse(x.data));
  a.checkpoints = db
    .prepare(
      "SELECT seq,source FROM checkpoints WHERE attempt_id=? ORDER BY seq",
    )
    .all(a.id) as { seq: number; source: string }[];
  return a;
}

export function discoverLocalEvalAttempts(options?: {
  dataDir?: string;
  profile?: string;
  includeDemonstrations?: boolean;
}): DiscoveredAttemptRecord[] {
  const dataDir = options?.dataDir ?? defaultDataDir();
  const profileFilter = options?.profile?.trim().toLowerCase();
  const profiles = readProfilesFromDir(dataDir).filter((p) => {
    if (!profileFilter) return true;
    return (
      p.id.toLowerCase() === profileFilter ||
      p.name.toLowerCase() === profileFilter
    );
  });

  const records: DiscoveredAttemptRecord[] = [];
  for (const prof of profiles) {
    const practicePath = path.join(prof.dir, "practice.sqlite");
    if (!existsSync(practicePath)) continue;
    const tracesByAttempt = readHistoricalTracesByAttempt(
      path.join(prof.dir, "diagnostics.sqlite"),
    );
    let db: DatabaseSync | undefined;
    try {
      db = new DatabaseSync(practicePath, { readOnly: true });
      const rows = db
        .prepare("SELECT id, data FROM attempts ORDER BY rowid DESC")
        .all() as { id: string; data: string }[];
      for (const row of rows) {
        try {
          const parsed = JSON.parse(row.data) as Attempt;
          if (!options?.includeDemonstrations && parsed.demonstration) continue;
          const msgs = parsed.reflection?.messages ?? [];
          if (!msgs.some((m) => m.role === "assistant")) continue;
          const attempt = loadHydratedAttempt(db, row.data);
          records.push({
            profileId: prof.id,
            profileName: prof.name,
            attempt,
            traces: tracesByAttempt.get(attempt.id) ?? [],
          });
        } catch {
          // Skip malformed attempt rows cleanly
        }
      }
    } catch {
      // Skip unreadable DB files cleanly
    } finally {
      db?.close();
    }
  }

  return records.sort((a, b) => b.attempt.createdAt - a.attempt.createdAt);
}

export function attemptVerdictSummary(a: Attempt): string {
  const submits = a.jobs.filter((j) => j.kind === "submit");
  const lastSubmit = submits.at(-1);
  if (lastSubmit?.summary?.verdict) return lastSubmit.summary.verdict;
  const runs = a.jobs.filter((j) => j.kind === "run");
  const lastRun = runs.at(-1);
  if (lastRun?.summary?.verdict) return `Run: ${lastRun.summary.verdict}`;
  return "No submission";
}

function buildExpectationsForCase(
  attempt: Attempt,
  slug: string,
  turnNumber: number,
  baselineStatus: "exploring" | "ready",
): EvalExpectations {
  const verdict = attemptVerdictSummary(attempt);
  const accepted = verdict === "Accepted";
  const expectations: EvalExpectations = {};

  if (!accepted && baselineStatus === "exploring") {
    expectations.activeGuiding = true;
  }
  if (baselineStatus === "ready") {
    expectations.expectedStatus = "ready";
    expectations.noMandatoryQuestion = true;
  } else {
    expectations.expectedStatus = "exploring";
  }

  if (slug === "koko-eating-bananas") {
    if (turnNumber === 2) {
      expectations.expectedStatus = "exploring";
      expectations.activeGuiding = true;
      expectations.expectZoomOut = true;
      expectations.noMandatoryQuestion = false;
    } else if (turnNumber === 5) {
      expectations.expectedStatus = "exploring";
      expectations.activeGuiding = true;
      expectations.expectTopicSignpost = true;
      expectations.noMandatoryQuestion = false;
    } else if (turnNumber === 7) {
      expectations.expectedStatus = "ready";
      expectations.activeGuiding = false;
      expectations.noMandatoryQuestion = true;
    }
  } else if (slug === "container-with-most-water") {
    if (turnNumber <= 2) {
      expectations.expectedStatus = "exploring";
      expectations.activeGuiding = true;
    }
  }
  return expectations;
}

export function extractEvalCasesFromAttempt(
  record: DiscoveredAttemptRecord,
): CoachingEvalCase[] {
  const { attempt, profileId, profileName, traces } = record;
  const messages = attempt.reflection?.messages ?? [];
  const slug = attempt.problem.titleSlug;
  const title = attempt.problem.title;
  const language = attemptLanguage(attempt);
  const verdictSummary = attemptVerdictSummary(attempt);
  const fullReview = latestQuestionReview(attempt);

  const cases: CoachingEvalCase[] = [];
  let turnNumber = 0;

  for (let idx = 0; idx < messages.length; idx++) {
    const msg = messages[idx];
    if (msg.role !== "assistant") continue;
    turnNumber++;

    const priorMessages = messages.slice(0, idx);
    const priorAssistantCount = priorMessages.filter(
      (m) => m.role === "assistant",
    ).length;

    const allEvals = attempt.evaluations ?? [];
    const slicedEvaluations = allEvals.slice(
      0,
      Math.min(allEvals.length, priorAssistantCount),
    );
    const evalForTurn =
      typeof msg.evaluationRevision === "number"
        ? allEvals[msg.evaluationRevision]
        : allEvals[priorAssistantCount];

    const lastUser = [...priorMessages]
      .reverse()
      .find((m) => m.role === "user");
    const learnerMessage = lastUser?.text ?? "(intake submission)";

    const snapshot: Attempt = {
      ...structuredClone(attempt),
      phase: "review",
      sealed: true,
      learningExit: undefined,
      evaluations: structuredClone(slicedEvaluations),
      reflection: attempt.reflection
        ? {
            ...structuredClone(attempt.reflection),
            messages: structuredClone(priorMessages),
            pendingDraft: undefined,
          }
        : undefined,
    };

    const priorUserIds = priorMessages
      .filter((m) => m.role === "user")
      .map((m) => m.id);
    const priorAssistantIds = priorMessages
      .filter((m) => m.role === "assistant")
      .map((m) => m.id);

    const { review: reviewForCase, source: questionReviewSource } =
      selectCleanPrefixQuestionReview({
        priorMessages,
        candidates: [
          evalForTurn?.questionReview,
          ...slicedEvaluations
            .slice()
            .reverse()
            .map((e) => e.questionReview),
          attempt.reflection?.questionReview,
          fullReview,
        ],
      });

    const cleanEvaluations = structuredClone(slicedEvaluations).map((e) => {
      if (!e.questionReview) return e;
      const cleanedEvalReview = selectCleanPrefixQuestionReview({
        priorMessages,
        candidates: [e.questionReview],
      }).review;
      return {
        ...e,
        questionReview: cleanedEvalReview,
      };
    });

    const sanitizedSnapshot: Attempt = {
      ...snapshot,
      evaluations: cleanEvaluations,
      ...(snapshot.reflection
        ? {
            reflection: {
              ...snapshot.reflection,
              questionReview: reviewForCase
                ? structuredClone(reviewForCase)
                : undefined,
            },
          }
        : {}),
    };

    const matchedTrace = traces[turnNumber - 1];
    const baselineStatus = msg.status ?? "exploring";

    cases.push({
      caseId: `${slug}-${attempt.id.slice(0, 6)}-t${turnNumber}`,
      label: `${title} · Turn ${turnNumber}`,
      profileId,
      profileName,
      attemptId: attempt.id,
      slug,
      title,
      language,
      verdictSummary,
      turnNumber,
      msgIndex: idx,
      learnerMessage,
      attempt: sanitizedSnapshot,
      questionReviewSource,
      ...(reviewForCase
        ? { precomputedQuestionReview: structuredClone(reviewForCase) }
        : {}),
      baseline: {
        text: msg.text,
        status: baselineStatus,
        ...(msg.checks ? { checks: structuredClone(msg.checks) } : {}),
        ...(evalForTurn?.model
          ? { model: evalForTurn.model }
          : matchedTrace?.model
            ? { model: matchedTrace.model }
            : {}),
        ...(evalForTurn?.effort
          ? { effort: evalForTurn.effort }
          : matchedTrace?.effort
            ? { effort: matchedTrace.effort }
            : {}),
        ...(matchedTrace ? { trace: matchedTrace } : {}),
      },
      expectations: buildExpectationsForCase(
        attempt,
        slug,
        turnNumber,
        baselineStatus,
      ),
    });
  }
  return cases;
}

export function selectCuratedEvalCases(
  records: DiscoveredAttemptRecord[],
): CoachingEvalCase[] {
  const allCases = records.flatMap(extractEvalCasesFromAttempt);
  const picked: CoachingEvalCase[] = [];
  const usedIds = new Set<string>();

  const pick = (slug: string, turnNumber: number) => {
    const found = allCases.find(
      (c) =>
        !usedIds.has(c.caseId) &&
        c.slug === slug &&
        c.turnNumber === turnNumber,
    );
    if (found) {
      usedIds.add(found.caseId);
      picked.push(found);
      return true;
    }
    return false;
  };

  // Canonical v16 coaching checkpoints from 2026-11-30 findings
  pick("koko-eating-bananas", 2);
  pick("koko-eating-bananas", 5);
  pick("koko-eating-bananas", 7);
  if (!pick("container-with-most-water", 2)) {
    pick("container-with-most-water", 1);
  }
  if (!pick("ransom-note", 2)) {
    pick("ransom-note", 1);
  }
  pick("assign-cookies", 1);

  if (picked.length > 0) return picked;

  // Fallback for workspaces without the reference slugs
  const seenAttempt = new Set<string>();
  for (const c of allCases) {
    if (seenAttempt.has(c.attemptId)) continue;
    seenAttempt.add(c.attemptId);
    picked.push(c);
    if (picked.length >= 5) break;
  }
  return picked;
}

export function pruneQuestionReviewToMessages(
  review: QuestionReview | undefined,
  allowedMessageIds: Iterable<string>,
): QuestionReview | undefined {
  if (!review) return undefined;
  const copy = structuredClone(review);
  const allowed = new Set(allowedMessageIds);
  copy.throughMessageIds = copy.throughMessageIds.filter((id) =>
    allowed.has(id),
  );
  const filterLearner = (refs?: { learner?: { messageId: string; quote: string }[] }) => {
    if (!refs || !Array.isArray(refs.learner)) return;
    refs.learner = refs.learner.filter((c) => allowed.has(c.messageId));
  };
  for (const entry of copy.questions) {
    filterLearner(entry.question.anchors);
    filterLearner(entry.candidate.supporting);
    filterLearner(entry.candidate.conflicting);
    filterLearner(entry.verdict.supporting);
    filterLearner(entry.verdict.conflicting);
  }
  return copy;
}

export function sanitizePrefixQuestionReview(
  review: QuestionReview | undefined,
  allowedUserMessageIds: Iterable<string>,
  allowedAssistantMessageIds: Iterable<string> = [],
): QuestionReview | undefined {
  const copy = pruneQuestionReviewToMessages(review, allowedUserMessageIds);
  if (!copy) return undefined;
  const allowedAssistant = new Set(allowedAssistantMessageIds);
  delete copy.coachNote;
  copy.turnAskedIds = [];
  copy.turnSurfacedIds = [];
  for (const entry of copy.questions) {
    entry.askedMessageIds = (entry.askedMessageIds ?? []).filter((id) =>
      allowedAssistant.has(id),
    );
    entry.surfacedMessageIds = (entry.surfacedMessageIds ?? []).filter((id) =>
      allowedAssistant.has(id),
    );
  }
  return copy;
}

/**
 * Select a historical questionReview bank only if its UNPRUNED throughMessageIds
 * are strictly contained within the sliced prefix messages, preventing future-turn
 * answer/justification leakage.
 */
export function selectCleanPrefixQuestionReview(opts: {
  priorMessages: { id: string; role: string }[];
  candidates: (QuestionReview | undefined)[];
}): { review?: QuestionReview; source: "prefix-clean" | "none" } {
  const priorIds = new Set(opts.priorMessages.map((m) => m.id));
  const priorUserIds = opts.priorMessages
    .filter((m) => m.role === "user")
    .map((m) => m.id);
  const priorAssistantIds = opts.priorMessages
    .filter((m) => m.role === "assistant")
    .map((m) => m.id);

  for (const cand of opts.candidates) {
    if (!cand) continue;
    const rawThrough = cand.throughMessageIds ?? [];
    if (rawThrough.some((id) => !priorIds.has(id))) {
      continue;
    }
    const clean = sanitizePrefixQuestionReview(
      cand,
      priorUserIds,
      priorAssistantIds,
    );
    if (clean) {
      return { review: clean, source: "prefix-clean" };
    }
  }
  return { source: "none" };
}

export function clearQuestionReviewHistory(
  review?: QuestionReview,
  allowedMessageIds?: Iterable<string>,
): QuestionReview | undefined {
  if (!review) return undefined;
  const copy =
    allowedMessageIds !== undefined
      ? pruneQuestionReviewToMessages(review, allowedMessageIds)!
      : structuredClone(review);
  delete copy.coachNote;
  copy.turnAskedIds = [];
  copy.turnSurfacedIds = [];
  for (const entry of copy.questions) {
    entry.askedMessageIds = [];
    entry.surfacedMessageIds = [];
  }
  return copy;
}

export function selectOpeningEvalCases(
  records: DiscoveredAttemptRecord[],
  suite: "curated" | "koko" | "all" = "curated",
): CoachingEvalCase[] {
  const turnOneCases: CoachingEvalCase[] = [];
  for (const record of records) {
    const t1 = extractEvalCasesFromAttempt(record).find(
      (c) => c.turnNumber === 1,
    );
    if (!t1) continue;
    const t1UserIds = (t1.attempt.reflection?.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => m.id);
    t1.precomputedQuestionReview = clearQuestionReviewHistory(
      t1.precomputedQuestionReview,
      t1UserIds,
    );
    if (t1.attempt.reflection?.questionReview) {
      t1.attempt.reflection.questionReview = clearQuestionReviewHistory(
        t1.attempt.reflection.questionReview,
        t1UserIds,
      );
    }
    t1.questionReviewSource = t1.precomputedQuestionReview
      ? "prefix-clean"
      : "none";
    turnOneCases.push(t1);
  }

  if (suite === "all") return turnOneCases;
  if (suite === "koko") {
    return turnOneCases.filter((c) => c.slug === "koko-eating-bananas");
  }

  const preferredSlugs = [
    "koko-eating-bananas",
    "container-with-most-water",
    "ransom-note",
    "assign-cookies",
    "best-time-to-buy-and-sell-stock",
  ];
  const picked: CoachingEvalCase[] = [];
  const used = new Set<string>();
  for (const slug of preferredSlugs) {
    const match = turnOneCases.find(
      (c) => !used.has(c.attemptId) && c.slug === slug,
    );
    if (match) {
      used.add(match.attemptId);
      picked.push(match);
    }
  }
  if (picked.length > 0) return picked;
  return turnOneCases.slice(0, 5);
}

export function countWords(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  return cleaned.split(/\s+/).length;
}

export function countSentences(text: string): number {
  const cleaned = text.trim();
  if (!cleaned) return 0;
  const parts = cleaned
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);
  return Math.max(1, parts.length);
}

export function scoreCoachingEvalTurn(
  evalCase: CoachingEvalCase,
  result: ReflectionResult,
  traceMetrics: Pick<EvalTraceMetrics, "auditPasses" | "auditRevised">,
): CoachingEvalChecks {
  const msg = result.message.trim();
  const wordCount = countWords(msg);
  const sentenceCount = countSentences(msg);
  const auditPass1 =
    !traceMetrics.auditRevised && traceMetrics.auditPasses <= 1;
  const conciseLength = wordCount >= 12 && wordCount <= 180;
  const noTemplateHeader = !/\*\*Question(?::|\*\*)/i.test(msg);

  const statusMatchesExpected = evalCase.expectations.expectedStatus
    ? result.status === evalCase.expectations.expectedStatus
    : null;

  let checksAgreementRate: number | null = null;
  if (evalCase.baseline.checks) {
    const keys: ReflectionTopicKey[] = [
      "approach",
      "timeComplexity",
      "spaceComplexity",
    ];
    let matches = 0;
    for (const k of keys) {
      if (result.checks[k]?.status === evalCase.baseline.checks[k]?.status) {
        matches++;
      }
    }
    checksAgreementRate = matches / keys.length;
  }

  let cleanClosure: boolean | null = null;
  if (result.status === "ready" || evalCase.expectations.noMandatoryQuestion) {
    const openCount = openReflectionChecks(result.checks).length;
    cleanClosure =
      result.status === "ready" &&
      openCount === 0 &&
      !hasDirectCoachQuestion(msg);
  }

  const noPrematureSkip = evalCase.expectations.activeGuiding
    ? !/\b(?:skip this|move on to another problem)\b/i.test(msg)
    : null;

  let zoomOutDiagnosis: boolean | null = null;
  if (evalCase.expectations.expectZoomOut) {
    const spoonfedMidpt =
      /\blower_bound\s*=\s*midpt\s*\+\s*1\b/i.test(msg) ||
      /\bset\s+(?:lower_bound|left|low)\s+to\s+midpt\s*\+\s*1\b/i.test(msg) ||
      /\bchange\s+lower_bound\s*=\s*midpt\s+to\b/i.test(msg);
    const invitesDiagnosis =
      /\b(?:loop|search|binary search|range|bound|condition|where|walk through|trace|breaks?\s+down|happens?|attempt)\b/i.test(
        msg,
      );
    zoomOutDiagnosis = !spoonfedMidpt && invitesDiagnosis;
  }

  let topicSignpost: boolean | null = null;
  if (evalCase.expectations.expectTopicSignpost) {
    topicSignpost =
      /\b(?:complexit|time|O\(|how many|iterations?|checks?|steps?|speed|range|intake|efficiency)\b/i.test(
        msg,
      );
  }

  const scoreParts: boolean[] = [auditPass1, conciseLength, noTemplateHeader];
  for (const optional of [
    statusMatchesExpected,
    cleanClosure,
    noPrematureSkip,
    zoomOutDiagnosis,
    topicSignpost,
  ]) {
    if (optional !== null) scoreParts.push(optional);
  }
  const passed = scoreParts.filter(Boolean).length;
  const deterministicScore = Math.round((passed / scoreParts.length) * 100);

  return {
    auditPass1,
    wordCount,
    sentenceCount,
    conciseLength,
    noTemplateHeader,
    statusMatchesExpected,
    checksAgreementRate,
    cleanClosure,
    noPrematureSkip,
    zoomOutDiagnosis,
    topicSignpost,
    deterministicScore,
  };
}

function median(values: number[]): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
}

function mean(values: number[]): number {
  if (!values.length) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

export function summarizeEvalReport(
  cases: CoachingEvalCase[],
  results: CoachingEvalCellResult[],
): EvalModelSummary[] {
  const caseById = new Map(cases.map((c) => [c.caseId, c]));
  const byModel = new Map<string, CoachingEvalCellResult[]>();
  for (const r of results) {
    const arr = byModel.get(r.modelSpec) ?? [];
    arr.push(r);
    byModel.set(r.modelSpec, arr);
  }

  const summaries: EvalModelSummary[] = [];
  for (const [modelSpec, rows] of byModel.entries()) {
    const okRows = rows.filter((r) => (r.coachOk ?? r.ok) && r.checks);
    const warmRows = rows.filter((r) =>
      Boolean(caseById.get(r.caseId)?.precomputedQuestionReview),
    );
    const coldRows = rows.filter(
      (r) => !caseById.get(r.caseId)?.precomputedQuestionReview,
    );
    const judgeScores = okRows
      .map((r) => r.judge?.overallScore)
      .filter((s): s is number => typeof s === "number");
    summaries.push({
      modelSpec,
      totalCases: rows.length || cases.length,
      completedCases: okRows.length,
      failedCases: rows.length - okRows.length,
      warmCases: warmRows.length,
      warmCompleted: warmRows.filter((r) => (r.coachOk ?? r.ok) && r.checks).length,
      coldCases: coldRows.length,
      coldCompleted: coldRows.filter((r) => (r.coachOk ?? r.ok) && r.checks).length,
      auditPass1Rate: okRows.length
        ? Math.round(
            (okRows.filter((r) => r.checks!.auditPass1).length /
              okRows.length) *
              100,
          )
        : 0,
      auditRevisionRate: okRows.length
        ? Math.round(
            (okRows.filter((r) => r.traceMetrics.auditRevised).length /
              okRows.length) *
              100,
          )
        : 0,
      avgDeterministicScore: okRows.length
        ? Math.round(
            mean(okRows.map((r) => r.checks!.deterministicScore)),
          )
        : 0,
      avgJudgeScore: judgeScores.length
        ? Number(mean(judgeScores).toFixed(2))
        : null,
      judgeScoredCount: judgeScores.length,
      judgeTotalCount: rows.length || cases.length,
      medianDurationMs: median(okRows.map((r) => r.durationMs)),
      meanDurationMs: Math.round(mean(okRows.map((r) => r.durationMs))),
      avgInputTokens: Math.round(
        mean(okRows.map((r) => r.traceMetrics.inputTokens)),
      ),
      avgCachedInputTokens: Math.round(
        mean(okRows.map((r) => r.traceMetrics.cachedInputTokens)),
      ),
      avgOutputTokens: Math.round(
        mean(okRows.map((r) => r.traceMetrics.outputTokens)),
      ),
      avgReasoningTokens: Math.round(
        mean(okRows.map((r) => r.traceMetrics.reasoningTokens)),
      ),
      avgTotalTokens: Math.round(
        mean(okRows.map((r) => r.traceMetrics.totalTokens)),
      ),
      avgObservedTotalTokens: Math.round(
        mean(rows.map((r) => r.traceMetrics.totalTokens)),
      ),
      avgObservedDurationMs: Math.round(mean(rows.map((r) => r.durationMs))),
      avgToolCalls: Number(
        mean(okRows.map((r) => r.traceMetrics.toolCalls)).toFixed(1),
      ),
      avgWordCount: Math.round(
        mean(okRows.map((r) => r.checks!.wordCount)),
      ),
    });
  }

  return summaries.sort(
    (a, b) =>
      b.completedCases - a.completedCases ||
      (b.avgJudgeScore ?? 0) - (a.avgJudgeScore ?? 0) ||
      b.avgDeterministicScore - a.avgDeterministicScore ||
      a.medianDurationMs - b.medianDurationMs,
  );
}

export function formatEvalTerminalTable(summaries: EvalModelSummary[]): string {
  const headers = [
    "Model",
    "CoachOK",
    "Warm/Cold",
    "AuditP1",
    "DetScore",
    "Judge(n/N)",
    "Med(s)",
    "ObsTok",
    "Tools",
    "Words",
  ];
  const rows = summaries.map((s) => [
    s.modelSpec,
    `${s.completedCases}/${s.totalCases}`,
    `${s.warmCompleted}/${s.warmCases} | ${s.coldCompleted}/${s.coldCases}`,
    `${s.auditPass1Rate}%`,
    `${s.avgDeterministicScore}%`,
    s.avgJudgeScore !== null
      ? `${s.avgJudgeScore}/5 (${s.judgeScoredCount}/${s.judgeTotalCount})`
      : `- (0/${s.judgeTotalCount})`,
    (s.medianDurationMs / 1000).toFixed(1),
    String(s.avgObservedTotalTokens),
    String(s.avgToolCalls),
    String(s.avgWordCount),
  ]);
  const widths = headers.map((h, i) =>
    Math.max(h.length, ...rows.map((r) => r[i].length)),
  );
  const fmt = (cols: string[]) =>
    cols.map((c, i) => c.padEnd(widths[i])).join("  ");
  return [
    fmt(headers),
    widths.map((w) => "-".repeat(w)).join("  "),
    ...rows.map(fmt),
  ].join("\n");
}

function badge(ok: boolean | null | undefined, label: string): string | null {
  if (ok === null || ok === undefined) return null;
  return `${ok ? "PASS" : "FAIL"}:${label}`;
}

export function formatEvalMarkdown(report: CoachingEvalReport): string {
  const lines: string[] = [];
  lines.push("# Coaching Model Evaluation Report");
  lines.push("");
  lines.push(`- **Generated:** ${report.meta.generatedAt}`);
  lines.push(`- **Policy version:** \`${report.meta.policyVersion}\``);
  lines.push(
    `- **Suite:** \`${report.meta.suite}\` (${report.cases.length} checkpoints)`,
  );
  lines.push(
    `- **Review mode:** \`${report.meta.reviewMode}\` · **Notebook:** \`${report.meta.notebookEnabled ? "on" : "off"}\` · **Auditor:** \`${report.meta.auditor}\`${report.meta.judge ? ` · **Judge:** \`${report.meta.judge}\`` : ""}${report.meta.repeats ? ` · **Repeats:** \`${report.meta.repeats}\`` : ""}`,
  );
  if (report.meta.gitBranch || report.meta.gitCommit || report.meta.codeFingerprint) {
    lines.push(
      `- **Git:** \`${report.meta.gitBranch ?? "?"}\` @ \`${report.meta.gitCommit ?? "?"}\`${report.meta.codeFingerprint ? ` · **Code Hash:** \`${report.meta.codeFingerprint.slice(0, 12)}\`` : ""}`,
    );
  }
  lines.push("");
  lines.push("## Leaderboard");
  lines.push("");
  lines.push(
    "| Model | Coach OK | Warm / Cold | Pass-1 Audit | Deterministic | Judge (`scored/total`) | Median OK Latency | Observed Tokens (OK Avg / All-Cell Avg) | Avg Tools | Avg Words |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const s of report.summaries) {
    const tokCol = `${s.avgInputTokens}/${s.avgCachedInputTokens}/${s.avgOutputTokens}/${s.avgReasoningTokens} (**${s.avgTotalTokens}** OK · **${s.avgObservedTotalTokens}** obs)`;
    const judgeCol =
      s.avgJudgeScore !== null
        ? `${s.avgJudgeScore.toFixed(2)} *(${s.judgeScoredCount}/${s.judgeTotalCount})*`
        : `- *(0/${s.judgeTotalCount})*`;
    lines.push(
      `| \`${s.modelSpec}\` | ${s.completedCases}/${s.totalCases}${s.failedCases ? ` (${s.failedCases} err)` : ""} | ${s.warmCompleted}/${s.warmCases} / ${s.coldCompleted}/${s.coldCases} | ${s.auditPass1Rate}% | ${s.avgDeterministicScore}% | ${judgeCol} | ${(s.medianDurationMs / 1000).toFixed(1)}s | ${tokCol} | ${s.avgToolCalls} | ${s.avgWordCount} |`,
    );
  }
  lines.push("");
  lines.push("## Per-Case Side-by-Side Comparison");

  for (const c of report.cases) {
    lines.push("");
    lines.push(`### ${c.label} (\`${c.caseId}\`)`);
    lines.push("");
    lines.push(
      `- **Problem:** ${c.title} (\`${c.language}\`, Verdict: \`${c.verdictSummary}\`)`,
    );
    lines.push(
      `- **Learner message:** ${c.learnerMessage.replace(/\s+/g, " ").trim()}`,
    );
    const traceInfo = c.baseline.trace
      ? ` · ${((c.baseline.trace.durationMs ?? 0) / 1000).toFixed(1)}s · ${c.baseline.trace.totalTokens ?? 0} tok`
      : "";
    lines.push(
      `- **Historical baseline** (\`${c.baseline.model ?? "unknown"}\`, status \`${c.baseline.status}\`${traceInfo}):`,
    );
    lines.push("");
    lines.push(`> ${c.baseline.text.replace(/\n+/g, "\n> ")}`);

    const caseResults = report.results.filter((r) => r.caseId === c.caseId);
    for (const r of caseResults) {
      lines.push("");
      if (!r.ok || !r.result || !r.checks) {
        lines.push(
          `#### \`${r.modelSpec}\` — FAILED (${(r.durationMs / 1000).toFixed(1)}s)`,
        );
        lines.push("");
        lines.push(`\`\`\`\n${r.error ?? "Unknown error"}\n\`\`\``);
        continue;
      }
      const checkBadges = [
        badge(r.checks.auditPass1, "auditP1"),
        badge(r.checks.conciseLength, "length"),
        badge(r.checks.noTemplateHeader, "no-template"),
        badge(r.checks.statusMatchesExpected, "status"),
        badge(r.checks.cleanClosure, "closure"),
        badge(r.checks.noPrematureSkip, "no-skip"),
        badge(r.checks.zoomOutDiagnosis, "zoom-out"),
        badge(r.checks.topicSignpost, "signpost"),
      ].filter((x): x is string => Boolean(x));

      const checksSummary = (
        ["approach", "timeComplexity", "spaceComplexity"] as const
      )
        .map((k) => `${k}=${r.result!.checks[k].status}`)
        .join(", ");

      lines.push(
        `#### \`${r.modelSpec}\` — Score ${r.checks.deterministicScore}% · status \`${r.result.status}\` · ${(r.durationMs / 1000).toFixed(1)}s · ${r.traceMetrics.totalTokens} tok · ${r.traceMetrics.toolCalls} tools`,
      );
      lines.push("");
      lines.push(`- **Checks:** \`${checksSummary}\``);
      lines.push(`- **Assertions:** ${checkBadges.map((b) => `\`${b}\``).join(" ")}`);
      if (r.judge) {
        lines.push(
          `- **Judge (${r.judge.overallScore}/5):** altitude ${r.judge.pedagogicalAltitude}, naturalness ${r.judge.conversationalNaturalness}, grounding ${r.judge.evidenceGrounding}, calibration ${r.judge.checkCalibration} — ${r.judge.rationale}`,
        );
      }
      lines.push("");
      lines.push(r.result.message);
    }
  }
  lines.push("");
  return lines.join("\n");
}
