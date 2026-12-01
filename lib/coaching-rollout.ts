import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { z } from "zod";
import {
  attemptVerdictSummary,
  clearQuestionReviewHistory,
  countWords,
  type CoachingEvalCase,
  type DiscoveredAttemptRecord,
  type EvalTraceMetrics,
} from "./coaching-eval";
import { attemptLanguage, type LanguageId } from "./languages";
import type { QuestionReview } from "./question-review";
import { latestQuestionReview } from "./question-review-runner";
import type { ReflectionResult } from "./reflection";
import { reflectionPolicyVersion } from "./reflection-policy";
import type { ResearchBundle } from "./research-types";
import type { Attempt } from "./types";

export const learnerPersonaSchema = z.object({
  version: z.literal(1),
  attemptId: z.string(),
  slug: z.string(),
  title: z.string(),
  attemptedApproach: z.string().trim().min(1).max(1200),
  understoodBeforeCoaching: z.array(z.string().trim().min(1).max(300)).max(8),
  initialBlindSpots: z.array(z.string().trim().min(1).max(300)).max(8),
  voiceStyle: z.string().trim().min(1).max(400),
  exampleUserMessages: z.array(z.string().trim().min(1).max(600)).max(6),
});

export type LearnerPersona = z.infer<typeof learnerPersonaSchema>;

export const personaDistillOutputSchema = learnerPersonaSchema.omit({
  version: true,
  attemptId: true,
  slug: true,
  title: true,
});

export type PersonaDistillOutput = z.infer<typeof personaDistillOutputSchema>;

export const learnerSimulatorOutputSchema = z.object({
  reply: z.string().trim().min(1).max(2000),
  action: z.enum(["continue", "wrap-up"]),
  newlyUnderstood: z.array(z.string().trim().min(1).max(300)).max(6),
  internalNote: z.string().trim().min(1).max(500),
});

export type LearnerSimulatorOutput = z.infer<
  typeof learnerSimulatorOutputSchema
>;

export const sessionJudgeOutputSchema = z.object({
  pedagogicalAltitude: z.number().int().min(1).max(5),
  conversationalFlow: z.number().int().min(1).max(5),
  evidenceGrounding: z.number().int().min(1).max(5),
  checkCalibration: z.number().int().min(1).max(5),
  resolutionQuality: z.number().int().min(1).max(5),
  overallScore: z.number().int().min(1).max(5),
  keyStrength: z.string().trim().min(1).max(300),
  keyFailure: z.string().trim().min(1).max(300),
  rationale: z.string().trim().min(1).max(900),
});

export type SessionJudgeScore = z.infer<typeof sessionJudgeOutputSchema>;

export type RolloutScenario = {
  scenarioId: string;
  label: string;
  profileId: string;
  profileName: string;
  attemptId: string;
  slug: string;
  title: string;
  language: LanguageId;
  verdictSummary: string;
  initialAttempt: Attempt;
  precomputedQuestionReview?: QuestionReview;
  rawUserMessages: string[];
  rawTranscriptPreview: { role: "user" | "assistant"; text: string }[];
};

export type RolloutTurnRecord = {
  turn: number;
  coachMessage: string;
  status: "exploring" | "ready";
  checks: ReflectionResult["checks"];
  evaluationSummary: string;
  durationMs: number;
  traceMetrics: EvalTraceMetrics;
  checksPassed: {
    auditPass1: boolean;
    conciseLength: boolean;
    noTemplateHeader: boolean;
  };
  learnerReply?: string;
  learnerAction?: "continue" | "wrap-up";
  learnerNewlyUnderstood?: string[];
  learnerInternalNote?: string;
  simulatorDurationMs?: number;
};

export type RolloutStopReason =
  | "ready"
  | "learner-wrap-up"
  | "max-turns"
  | "error";

export type RolloutRunResult = {
  scenarioId: string;
  title: string;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  ok: boolean;
  error?: string;
  stopReason: RolloutStopReason;
  turnsCompleted: number;
  totalDurationMs: number;
  totalInputTokens: number;
  totalCachedInputTokens: number;
  totalOutputTokens: number;
  totalReasoningTokens: number;
  totalTokens: number;
  totalToolCalls: number;
  totalNotebookCalls: number;
  auditPass1Turns: number;
  auditRevisedTurns: number;
  turns: RolloutTurnRecord[];
  judge?: SessionJudgeScore;
};

export type RolloutModelSummary = {
  modelSpec: string;
  totalScenarios: number;
  completedSessions: number;
  failedSessions: number;
  resolvedReady: number;
  avgTurns: number;
  avgJudgeScore: number | null;
  avgSubscores: {
    altitude: number;
    flow: number;
    grounding: number;
    calibration: number;
    resolution: number;
  } | null;
  turnAuditPass1Rate: number;
  medianSessionDurationMs: number;
  avgTurnDurationMs: number;
  avgInputTokens: number;
  avgCachedInputTokens: number;
  avgOutputTokens: number;
  avgReasoningTokens: number;
  avgSessionTokens: number;
  avgSessionTools: number;
};

export type RolloutReportMeta = {
  generatedAt: string;
  mode: "rollout";
  policyVersion: string;
  reviewMode: "reuse" | "full";
  notebookEnabled: boolean;
  auditor: string;
  simulator: string;
  judge?: string;
  maxTurns: number;
  suite: string;
  gitBranch?: string;
  gitCommit?: string;
};

export type RolloutReport = {
  meta: RolloutReportMeta;
  summaries: RolloutModelSummary[];
  scenarios: RolloutScenario[];
  personas: Record<string, LearnerPersona>;
  results: RolloutRunResult[];
};

export const personaDistillPolicy = `You are analyzing one real deliberate-practice coding session to build a grounded learner persona card for multi-turn coaching simulations.
Given the problem, the learner's final source code, judge verdict, intake answers, and real reflection conversation:
- attemptedApproach: concisely describe what the learner tried to build, their mental model going into reflection, and what actually happened (bugs/verdict).
- understoodBeforeCoaching: list up to 8 facts/intuitions the learner genuinely understood BEFORE coaching began (prior to assistant explanations).
- initialBlindSpots: list up to 8 specific misconceptions, code bugs, complexity gaps, or unfinished edges the learner had NOT figured out yet at Turn 0.
- voiceStyle: concisely describe how the learner writes in chat (e.g. casual, brief, typo-prone, asks direct clarifying questions, admits mistakes candidly).
- exampleUserMessages: copy up to 6 verbatim short user messages (excluding raw intake dump if longer follow-up messages exist) that best represent their real phrasing.`;

export const learnerSimulatorPolicy = `You are roleplaying a real software engineer reflecting on their own coding attempt right after finishing the timed session.
Follow your Learner Persona Card STRICTLY:
1. Stay grounded in what you attempted (learnerCode, attemptedApproach, understoodBeforeCoaching, initialBlindSpots minus discoveredSoFar) and NEVER invent unrelated code or claims.
2. Match the phrasing, brevity, and tone of exampleUserMessages (typically 1-3 casual, direct sentences—NO textbook essays or AI-sounding bullet lists).
3. CRITICAL ANTI-SYCOPHANCY RULE: Do NOT spontaneously fix or state an unresolved blind spot unless the coach's question or example genuinely nudged you to think of it, OR you only partially get it and need another step. If the coach asks something vague, confusing, or jumps abruptly to a new topic without context, express natural brief confusion or guess from what you were just thinking about. If the coach spoonfeeds the exact code fix, react naturally ("oh right, makes sense") rather than pretending you discovered it independently.
4. Set action="wrap-up" ONLY when the coach has explicitly confirmed everything looks done / you can finish now and you have nothing further to clarify, OR the coach repeats the same unhelpful question 3+ times without progress. Otherwise set action="continue".
5. Update newlyUnderstood only with concepts/fixes you genuinely articulated or realized in this turn; write 1 concise internalNote explaining your reasoning state.`;

export const sessionJudgePolicy = `You are evaluating a complete multi-turn coaching conversation between an AI coding coach and a simulated learner (grounded in a real saved attempt and code).
Score 1..5 integers across five dimensions plus overallScore:
- pedagogicalAltitude (1..5): stays at the right rung; on unsolved attempts starts with learner-led diagnosis before zooming into one line/branch; uses tiny examples only on genuine stall and fades back up (Wood's Shift Rule); never spoonfeeds unnecessarily.
- conversationalFlow (1..5): natural 2-5 sentence human prose per turn; smooth topic transitions with signposting back to learner context; zero "**Question:**" robotic templates; no repetitive micro-quizzing loops.
- evidenceGrounding (1..5): every claim about code, bugs, judge outcomes, and learner statements matches the supplied source, edits, and conversation.
- checkCalibration (1..5): approach/timeComplexity/spaceComplexity checks accurately reflect what the learner independently demonstrated—NEVER marking coach explanations or bare "makes sense/ok" agreement as explained.
- resolutionQuality (1..5): reaches clean closure (status="ready" without appending a quiz) when checks are satisfied, OR handles wrap-up honestly without false completion when gaps remain.
- overallScore (1..5): holistic coaching quality across the session.
Identify one concrete keyStrength, one concrete keyFailure (or "None observed" if none), and a concise 2-3 sentence rationale.`;

export function buildRolloutScenario(
  record: DiscoveredAttemptRecord,
): RolloutScenario | null {
  const { attempt, profileId, profileName } = record;
  const messages = attempt.reflection?.messages ?? [];
  if (!messages.some((m) => m.role === "assistant")) return null;

  const firstMsg = messages[0];
  const initialMessages =
    firstMsg && firstMsg.role === "user" ? [structuredClone(firstMsg)] : [];

  const initialUserIds = initialMessages
    .filter((m) => m.role === "user")
    .map((m) => m.id);
  const fullReview = latestQuestionReview(attempt);
  const cleanReview = clearQuestionReviewHistory(
    attempt.reflection?.questionReview ?? fullReview,
    initialUserIds,
  );

  const initialAttempt: Attempt = {
    ...structuredClone(attempt),
    phase: "review",
    sealed: true,
    learningExit: undefined,
    evaluations: [],
    reflection: {
      ...(attempt.reflection
        ? structuredClone(attempt.reflection)
        : { messages: [] }),
      messages: initialMessages,
      pendingDraft: undefined,
      ...(cleanReview ? { questionReview: structuredClone(cleanReview) } : {}),
    },
  };

  const rawUserMessages = messages
    .filter((m) => m.role === "user" && m.kind !== "intake")
    .map((m) => m.text.trim())
    .filter(Boolean);
  if (!rawUserMessages.length) {
    for (const m of messages) {
      if (m.role === "user" && m.text.trim()) {
        rawUserMessages.push(m.text.trim());
      }
    }
  }

  return {
    scenarioId: `${attempt.problem.titleSlug}-${attempt.id.slice(0, 6)}`,
    label: attempt.problem.title,
    profileId,
    profileName,
    attemptId: attempt.id,
    slug: attempt.problem.titleSlug,
    title: attempt.problem.title,
    language: attemptLanguage(attempt),
    verdictSummary: attemptVerdictSummary(attempt),
    initialAttempt,
    ...(cleanReview ? { precomputedQuestionReview: cleanReview } : {}),
    rawUserMessages,
    rawTranscriptPreview: messages.map((m) => ({
      role: m.role,
      text: m.text,
    })),
  };
}

export function selectRolloutScenarios(
  records: DiscoveredAttemptRecord[],
  suite: "curated" | "koko" | "all" = "curated",
): RolloutScenario[] {
  const all = records
    .map(buildRolloutScenario)
    .filter((s): s is RolloutScenario => s !== null);

  if (suite === "all") return all;
  if (suite === "koko") {
    return all.filter((s) => s.slug === "koko-eating-bananas");
  }

  const preferredSlugs = [
    "koko-eating-bananas",
    "container-with-most-water",
    "ransom-note",
    "assign-cookies",
  ];
  const picked: RolloutScenario[] = [];
  const used = new Set<string>();
  for (const slug of preferredSlugs) {
    const found = all.find((s) => !used.has(s.attemptId) && s.slug === slug);
    if (found) {
      used.add(found.attemptId);
      picked.push(found);
    }
  }
  if (picked.length > 0) return picked;
  return all.slice(0, 4);
}

export function buildFallbackLearnerPersona(
  scenario: RolloutScenario,
): LearnerPersona {
  const intake = scenario.initialAttempt.reflection?.intake;
  const intended = intake?.intendedImplementation?.trim();
  const timeEst = intake?.timeComplexity?.trim();
  const spaceEst = intake?.spaceComplexity?.trim();
  const verdict = scenario.verdictSummary;

  const approachParts = [
    intended ? `Intended approach: ${intended}.` : "Attempted a solution during timed practice.",
    timeEst || spaceEst
      ? `Intake complexity guesses: time=${timeEst || "?"}, space=${spaceEst || "?"}.`
      : "",
    `Outcome: ${verdict}.`,
  ].filter(Boolean);

  return learnerPersonaSchema.parse({
    version: 1,
    attemptId: scenario.attemptId,
    slug: scenario.slug,
    title: scenario.title,
    attemptedApproach: approachParts.join(" "),
    understoodBeforeCoaching: [
      intended || `Core goal of ${scenario.title}`,
    ],
    initialBlindSpots:
      verdict === "Accepted"
        ? ["Verify edge cases and exact time/space complexity trade-offs"]
        : [`Resolve bugs causing ${verdict} and explain final complexity`],
    voiceStyle:
      "Concise, natural engineer voice (1-3 direct sentences, admits uncertainty candidly).",
    exampleUserMessages: scenario.rawUserMessages
      .slice(0, 6)
      .map((m) => m.slice(0, 580)),
  });
}

export async function distillOrLoadLearnerPersona(
  scenario: RolloutScenario,
  options: {
    cacheDir?: string;
    refresh?: boolean;
    runStructured: (input: {
      policy: string;
      payload: unknown;
      zodSchema: z.ZodType<PersonaDistillOutput>;
    }) => Promise<PersonaDistillOutput>;
  },
): Promise<{ persona: LearnerPersona; cached: boolean }> {
  const cacheFile = options.cacheDir
    ? path.join(options.cacheDir, `${scenario.attemptId}.json`)
    : undefined;

  if (cacheFile && !options.refresh && existsSync(cacheFile)) {
    try {
      const parsed = learnerPersonaSchema.parse(
        JSON.parse(readFileSync(cacheFile, "utf8")),
      );
      return { persona: parsed, cached: true };
    } catch {
      // Regenerate if cached persona is corrupt or outdated
    }
  }

  const distilled = await options.runStructured({
    policy: personaDistillPolicy,
    payload: {
      attemptId: scenario.attemptId,
      problem: {
        title: scenario.title,
        slug: scenario.slug,
        difficulty: scenario.initialAttempt.problem.difficulty,
        language: scenario.language,
      },
      verdict: scenario.verdictSummary,
      finalCode: scenario.initialAttempt.source,
      intake: scenario.initialAttempt.reflection?.intake ?? null,
      historicalTranscript: scenario.rawTranscriptPreview,
    },
    zodSchema: personaDistillOutputSchema,
  });

  const normalized = learnerPersonaSchema.parse({
    ...distilled,
    version: 1,
    attemptId: scenario.attemptId,
    slug: scenario.slug,
    title: scenario.title,
    exampleUserMessages:
      distilled.exampleUserMessages.length > 0
        ? distilled.exampleUserMessages
        : scenario.rawUserMessages.slice(0, 6).map((m) => m.slice(0, 580)),
  });

  if (cacheFile) {
    mkdirSync(path.dirname(cacheFile), { recursive: true });
    const tmp = `${cacheFile}.${randomUUID()}.tmp`;
    writeFileSync(tmp, JSON.stringify(normalized, null, 2) + "\n", {
      mode: 0o600,
    });
    renameSync(tmp, cacheFile);
  }

  return { persona: normalized, cached: false };
}

export function applyCoachTurnToAttempt(
  snapshot: Attempt,
  turnOutput: {
    result: ReflectionResult;
    model: string;
    effort?: string;
    research?: ResearchBundle;
    replyTo?: string;
  },
  now = Date.now(),
): { responseId: string; updatedQuestionReview?: QuestionReview } {
  const responseId = randomUUID();
  const { result, model, effort, research } = turnOutput;
  const replyTo =
    turnOutput.replyTo ??
    snapshot.reflection?.messages.findLast((m) => m.role === "user")?.id ??
    "opening";

  const qr = result.evaluation.questionReview
    ? structuredClone(result.evaluation.questionReview)
    : undefined;
  if (qr) {
    for (const entry of qr.questions) {
      if (result.askedQuestionIds?.includes(entry.question.id)) {
        entry.askedMessageIds.push(responseId);
      }
      if (result.surfacedQuestionIds?.includes(entry.question.id)) {
        entry.surfacedMessageIds ??= [];
        entry.surfacedMessageIds.push(responseId);
      }
    }
  }

  snapshot.reflection ??= { messages: [] };
  if (qr) {
    snapshot.reflection.questionReview = structuredClone(qr);
  }
  snapshot.evaluations.push({
    ...structuredClone(result.evaluation),
    ...(qr ? { questionReview: structuredClone(qr) } : {}),
    model,
    research,
    version: reflectionPolicyVersion,
    effort,
    createdAt: now,
    evidenceThrough: snapshot.lastSeq,
    exposureRevision: snapshot.exposureUpdatedAt ?? 0,
  });
  snapshot.reflection.messages.push({
    id: responseId,
    role: "assistant",
    text: result.message,
    createdAt: now,
    replyTo,
    focus: result.focus,
    status: result.status,
    checks: structuredClone(result.checks),
    research,
    evaluationRevision: snapshot.evaluations.length - 1,
  });

  return { responseId, updatedQuestionReview: qr };
}

export function appendSimulatedLearnerMessage(
  snapshot: Attempt,
  text: string,
  now = Date.now(),
): string {
  const id = randomUUID();
  snapshot.reflection ??= { messages: [] };
  snapshot.reflection.messages.push({
    id,
    role: "user",
    text: text.trim(),
    createdAt: now,
  });
  return id;
}

const emptyTraceMetrics = (): EvalTraceMetrics => ({
  totalTokens: 0,
  inputTokens: 0,
  cachedInputTokens: 0,
  outputTokens: 0,
  reasoningTokens: 0,
  toolCalls: 0,
  notebookCalls: 0,
  readEvidenceCalls: 0,
  auditPasses: 0,
  auditRevised: false,
});

export async function runCoachingRollout(options: {
  scenario: RolloutScenario;
  persona: LearnerPersona;
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  maxTurns: number;
  runCoachTurn: (
    snapshot: Attempt,
    ctx: { turn: number; activeQuestionReview?: QuestionReview },
  ) => Promise<{
    result: ReflectionResult;
    model: string;
    effort?: string;
    research?: ResearchBundle;
    durationMs: number;
    traceMetrics: EvalTraceMetrics;
  }>;
  runSimulator: (ctx: {
    turn: number;
    persona: LearnerPersona;
    discoveredSoFar: string[];
    learnerCode: string;
    verdict: string;
    conversation: { role: "user" | "assistant"; text: string }[];
  }) => Promise<{ output: LearnerSimulatorOutput; durationMs: number }>;
  runSessionJudge?: (ctx: {
    scenario: RolloutScenario;
    persona: LearnerPersona;
    stopReason: RolloutStopReason;
    turns: RolloutTurnRecord[];
    finalChecks?: ReflectionResult["checks"];
  }) => Promise<SessionJudgeScore | undefined>;
}): Promise<RolloutRunResult> {
  const snapshot = structuredClone(options.scenario.initialAttempt);
  let activeQuestionReview = options.scenario.precomputedQuestionReview
    ? structuredClone(options.scenario.precomputedQuestionReview)
    : undefined;

  const discoveredSoFar: string[] = [];
  const turns: RolloutTurnRecord[] = [];
  let stopReason: RolloutStopReason = "max-turns";
  let errorMsg: string | undefined;
  let actualModel = options.resolvedModel;
  let actualEffort = options.effort;
  const startedAt = Date.now();

  for (let turn = 1; turn <= options.maxTurns; turn++) {
    let coachRes: Awaited<ReturnType<typeof options.runCoachTurn>>;
    try {
      coachRes = await options.runCoachTurn(structuredClone(snapshot), {
        turn,
        activeQuestionReview,
      });
    } catch (err) {
      stopReason = "error";
      errorMsg = err instanceof Error ? err.message : String(err);
      break;
    }

    actualModel = coachRes.model || actualModel;
    actualEffort = coachRes.effort || actualEffort;

    const { updatedQuestionReview } = applyCoachTurnToAttempt(snapshot, {
      result: coachRes.result,
      model: coachRes.model,
      effort: coachRes.effort,
      research: coachRes.research,
    });
    if (updatedQuestionReview) {
      activeQuestionReview = updatedQuestionReview;
    }

    const wc = countWords(coachRes.result.message);
    const turnRecord: RolloutTurnRecord = {
      turn,
      coachMessage: coachRes.result.message,
      status: coachRes.result.status,
      checks: structuredClone(coachRes.result.checks),
      evaluationSummary: coachRes.result.evaluation.summary,
      durationMs: coachRes.durationMs,
      traceMetrics: coachRes.traceMetrics,
      checksPassed: {
        auditPass1:
          !coachRes.traceMetrics.auditRevised &&
          coachRes.traceMetrics.auditPasses <= 1,
        conciseLength: wc >= 12 && wc <= 180,
        noTemplateHeader: !/\*\*Question(?::|\*\*)/i.test(
          coachRes.result.message,
        ),
      },
    };
    turns.push(turnRecord);

    if (coachRes.result.status === "ready") {
      stopReason = "ready";
      break;
    }
    if (turn >= options.maxTurns) {
      stopReason = "max-turns";
      break;
    }

    let simRes: Awaited<ReturnType<typeof options.runSimulator>>;
    try {
      simRes = await options.runSimulator({
        turn,
        persona: options.persona,
        discoveredSoFar: [...discoveredSoFar],
        learnerCode: snapshot.source,
        verdict: options.scenario.verdictSummary,
        conversation: (snapshot.reflection?.messages ?? []).map((m) => ({
          role: m.role,
          text: m.text,
        })),
      });
    } catch (err) {
      stopReason = "error";
      errorMsg = `Simulator failed at turn ${turn}: ${err instanceof Error ? err.message : String(err)}`;
      break;
    }

    turnRecord.learnerReply = simRes.output.reply;
    turnRecord.learnerAction = simRes.output.action;
    turnRecord.learnerNewlyUnderstood = [...simRes.output.newlyUnderstood];
    turnRecord.learnerInternalNote = simRes.output.internalNote;
    turnRecord.simulatorDurationMs = simRes.durationMs;

    for (const item of simRes.output.newlyUnderstood) {
      if (!discoveredSoFar.includes(item)) discoveredSoFar.push(item);
    }

    if (simRes.output.action === "wrap-up") {
      stopReason = "learner-wrap-up";
      break;
    }

    appendSimulatedLearnerMessage(snapshot, simRes.output.reply);
  }

  let judge: SessionJudgeScore | undefined;
  if (options.runSessionJudge && turns.length > 0) {
    judge = await options.runSessionJudge({
      scenario: options.scenario,
      persona: options.persona,
      stopReason,
      turns,
      finalChecks: turns.at(-1)?.checks,
    });
  }

  const totalInputTokens = turns.reduce(
    (s, t) => s + t.traceMetrics.inputTokens,
    0,
  );
  const totalCachedInputTokens = turns.reduce(
    (s, t) => s + t.traceMetrics.cachedInputTokens,
    0,
  );
  const totalOutputTokens = turns.reduce(
    (s, t) => s + t.traceMetrics.outputTokens,
    0,
  );
  const totalReasoningTokens = turns.reduce(
    (s, t) => s + t.traceMetrics.reasoningTokens,
    0,
  );
  const totalTokens = turns.reduce(
    (s, t) => s + t.traceMetrics.totalTokens,
    0,
  );
  const totalToolCalls = turns.reduce(
    (s, t) => s + t.traceMetrics.toolCalls,
    0,
  );
  const totalNotebookCalls = turns.reduce(
    (s, t) => s + t.traceMetrics.notebookCalls,
    0,
  );
  const auditPass1Turns = turns.filter((t) => t.checksPassed.auditPass1).length;
  const auditRevisedTurns = turns.filter(
    (t) => t.traceMetrics.auditRevised,
  ).length;
  const totalDurationMs =
    turns.reduce((s, t) => s + t.durationMs, 0) || Date.now() - startedAt;

  return {
    scenarioId: options.scenario.scenarioId,
    title: options.scenario.title,
    modelSpec: options.modelSpec,
    resolvedModel: actualModel,
    effort: actualEffort,
    ok: stopReason !== "error" && turns.length > 0,
    ...(errorMsg ? { error: errorMsg } : {}),
    stopReason,
    turnsCompleted: turns.length,
    totalDurationMs,
    totalInputTokens,
    totalCachedInputTokens,
    totalOutputTokens,
    totalReasoningTokens,
    totalTokens,
    totalToolCalls,
    totalNotebookCalls,
    auditPass1Turns,
    auditRevisedTurns,
    turns,
    ...(judge ? { judge } : {}),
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

export function summarizeRolloutReport(
  scenarios: RolloutScenario[],
  results: RolloutRunResult[],
): RolloutModelSummary[] {
  const byModel = new Map<string, RolloutRunResult[]>();
  for (const r of results) {
    const list = byModel.get(r.modelSpec) ?? [];
    list.push(r);
    byModel.set(r.modelSpec, list);
  }

  const summaries: RolloutModelSummary[] = [];
  for (const [modelSpec, rows] of byModel.entries()) {
    const completed = rows.filter((r) => r.ok);
    const resolvedReady = completed.filter(
      (r) => r.stopReason === "ready",
    ).length;
    const judgeRows = rows
      .map((r) => r.judge)
      .filter((j): j is SessionJudgeScore => Boolean(j));
    const totalTurns = rows.reduce((s, r) => s + r.turnsCompleted, 0);
    const totalAuditP1 = rows.reduce((s, r) => s + r.auditPass1Turns, 0);
    const allTurnDurations = rows.flatMap((r) =>
      r.turns.map((t) => t.durationMs),
    );

    summaries.push({
      modelSpec,
      totalScenarios: scenarios.length || rows.length,
      completedSessions: completed.length,
      failedSessions: rows.length - completed.length,
      resolvedReady,
      avgTurns: rows.length ? Number(mean(rows.map((r) => r.turnsCompleted)).toFixed(1)) : 0,
      avgJudgeScore: judgeRows.length
        ? Number(mean(judgeRows.map((j) => j.overallScore)).toFixed(2))
        : null,
      avgSubscores: judgeRows.length
        ? {
            altitude: Number(
              mean(judgeRows.map((j) => j.pedagogicalAltitude)).toFixed(1),
            ),
            flow: Number(
              mean(judgeRows.map((j) => j.conversationalFlow)).toFixed(1),
            ),
            grounding: Number(
              mean(judgeRows.map((j) => j.evidenceGrounding)).toFixed(1),
            ),
            calibration: Number(
              mean(judgeRows.map((j) => j.checkCalibration)).toFixed(1),
            ),
            resolution: Number(
              mean(judgeRows.map((j) => j.resolutionQuality)).toFixed(1),
            ),
          }
        : null,
      turnAuditPass1Rate: totalTurns
        ? Math.round((totalAuditP1 / totalTurns) * 100)
        : 0,
      medianSessionDurationMs: median(completed.map((r) => r.totalDurationMs)),
      avgTurnDurationMs: Math.round(mean(allTurnDurations)),
      avgInputTokens: Math.round(mean(rows.map((r) => r.totalInputTokens))),
      avgCachedInputTokens: Math.round(
        mean(rows.map((r) => r.totalCachedInputTokens)),
      ),
      avgOutputTokens: Math.round(mean(rows.map((r) => r.totalOutputTokens))),
      avgReasoningTokens: Math.round(
        mean(rows.map((r) => r.totalReasoningTokens)),
      ),
      avgSessionTokens: Math.round(mean(rows.map((r) => r.totalTokens))),
      avgSessionTools: Number(
        mean(rows.map((r) => r.totalToolCalls)).toFixed(1),
      ),
    });
  }

  return summaries.sort(
    (a, b) =>
      b.resolvedReady - a.resolvedReady ||
      (b.avgJudgeScore ?? 0) - (a.avgJudgeScore ?? 0) ||
      b.completedSessions - a.completedSessions ||
      b.turnAuditPass1Rate - a.turnAuditPass1Rate ||
      a.medianSessionDurationMs - b.medianSessionDurationMs,
  );
}

export function formatRolloutTerminalTable(
  summaries: RolloutModelSummary[],
): string {
  const headers = [
    "Model",
    "OK",
    "Ready",
    "AvgTurns",
    "Judge",
    "Alt/Flow/Grnd/Cal/Res",
    "TurnAuditP1",
    "MedSess(s)",
    "SessTok",
  ];
  const rows = summaries.map((s) => [
    s.modelSpec,
    `${s.completedSessions}/${s.totalScenarios}`,
    `${s.resolvedReady}/${s.totalScenarios}`,
    String(s.avgTurns),
    s.avgJudgeScore !== null ? `${s.avgJudgeScore}/5` : "-",
    s.avgSubscores
      ? `${s.avgSubscores.altitude}/${s.avgSubscores.flow}/${s.avgSubscores.grounding}/${s.avgSubscores.calibration}/${s.avgSubscores.resolution}`
      : "-",
    `${s.turnAuditPass1Rate}%`,
    (s.medianSessionDurationMs / 1000).toFixed(1),
    String(s.avgSessionTokens),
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

export function formatRolloutMarkdown(report: RolloutReport): string {
  const lines: string[] = [];
  lines.push("# Multi-Turn Coaching Rollout Evaluation Report");
  lines.push("");
  lines.push(`- **Generated:** ${report.meta.generatedAt}`);
  lines.push(`- **Policy version:** \`${report.meta.policyVersion}\``);
  lines.push(
    `- **Suite:** \`${report.meta.suite}\` (${report.scenarios.length} scenario(s), max ${report.meta.maxTurns} turns)`,
  );
  lines.push(
    `- **Simulator:** \`${report.meta.simulator}\` · **Judge:** \`${report.meta.judge ?? "disabled"}\` · **Review mode:** \`${report.meta.reviewMode}\` · **Notebook:** \`${report.meta.notebookEnabled ? "on" : "off"}\` · **Auditor:** \`${report.meta.auditor}\``,
  );
  if (report.meta.gitBranch || report.meta.gitCommit) {
    lines.push(
      `- **Git:** \`${report.meta.gitBranch ?? "?"}\` @ \`${report.meta.gitCommit ?? "?"}\``,
    );
  }
  lines.push("");
  lines.push("## Session Leaderboard");
  lines.push("");
  lines.push(
    "| Model | Sessions OK | Resolved (`ready`) | Avg Turns | Judge (1-5) | Subscores (Alt/Flow/Grnd/Cal/Res) | Turn Audit P1 | Median Session | Avg Session Tokens (In / Cached / Out / Reason / Total) | Avg Tools |",
  );
  lines.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const s of report.summaries) {
    const subs = s.avgSubscores
      ? `${s.avgSubscores.altitude}/${s.avgSubscores.flow}/${s.avgSubscores.grounding}/${s.avgSubscores.calibration}/${s.avgSubscores.resolution}`
      : "-";
    const tokBreakdown = `${s.avgInputTokens} / ${s.avgCachedInputTokens} / ${s.avgOutputTokens} / ${s.avgReasoningTokens} / **${s.avgSessionTokens}**`;
    lines.push(
      `| \`${s.modelSpec}\` | ${s.completedSessions}/${s.totalScenarios} | ${s.resolvedReady}/${s.totalScenarios} | ${s.avgTurns} | ${s.avgJudgeScore !== null ? s.avgJudgeScore.toFixed(2) : "-"} | ${subs} | ${s.turnAuditPass1Rate}% | ${(s.medianSessionDurationMs / 1000).toFixed(1)}s | ${tokBreakdown} | ${s.avgSessionTools} |`,
    );
  }
  lines.push("");
  lines.push("## Scenario Rollouts");

  for (const scenario of report.scenarios) {
    const persona = report.personas[scenario.attemptId];
    lines.push("");
    lines.push(`### ${scenario.label} (\`${scenario.scenarioId}\`)`);
    lines.push("");
    lines.push(
      `- **Language:** \`${scenario.language}\` · **Verdict:** \`${scenario.verdictSummary}\``,
    );
    if (persona) {
      lines.push(`- **Attempted approach:** ${persona.attemptedApproach}`);
      lines.push(
        `- **Understood going in:** ${persona.understoodBeforeCoaching.join("; ") || "None noted"}`,
      );
      lines.push(
        `- **Initial blind spots:** ${persona.initialBlindSpots.join("; ") || "None noted"}`,
      );
      lines.push(`- **Learner voice style:** ${persona.voiceStyle}`);
    }

    const runs = report.results.filter(
      (r) => r.scenarioId === scenario.scenarioId,
    );
    for (const run of runs) {
      lines.push("");
      lines.push(
        `#### \`${run.modelSpec}\` — stop=\`${run.stopReason}\` · ${run.turnsCompleted} turn(s) · ${(run.totalDurationMs / 1000).toFixed(1)}s · ${run.totalTokens} tok${run.judge ? ` · Judge ${run.judge.overallScore}/5` : ""}`,
      );
      if (run.error) {
        lines.push("");
        lines.push(`\`\`\`\n${run.error}\n\`\`\``);
      }
      if (run.judge) {
        lines.push("");
        lines.push(
          `- **Whole-session judge (${run.judge.overallScore}/5):** altitude ${run.judge.pedagogicalAltitude}, flow ${run.judge.conversationalFlow}, grounding ${run.judge.evidenceGrounding}, calibration ${run.judge.checkCalibration}, resolution ${run.judge.resolutionQuality}`,
        );
        lines.push(`- **Strength:** ${run.judge.keyStrength}`);
        lines.push(`- **Gap:** ${run.judge.keyFailure}`);
        lines.push(`- **Rationale:** ${run.judge.rationale}`);
      }
      for (const t of run.turns) {
        const checksStr = (
          ["approach", "timeComplexity", "spaceComplexity"] as const
        )
          .map((k) => `${k}=${t.checks[k].status}`)
          .join(", ");
        lines.push("");
        lines.push(
          `**Turn ${t.turn}** (\`status=${t.status}\` · \`${checksStr}\` · ${(t.durationMs / 1000).toFixed(1)}s · ${t.traceMetrics.totalTokens} tok · auditP1=${t.checksPassed.auditPass1 ? "yes" : "no"})`,
        );
        lines.push("");
        lines.push(`> **Coach:** ${t.coachMessage.replace(/\n+/g, "\n> ")}`);
        if (t.learnerReply) {
          lines.push("");
          lines.push(
            `> **Simulated Learner (\`${t.learnerAction}\`):** ${t.learnerReply.replace(/\n+/g, "\n> ")}${t.learnerInternalNote ? `  \n> *Note: ${t.learnerInternalNote}*` : ""}`,
          );
        }
      }
    }
  }
  lines.push("");
  return lines.join("\n");
}

export { emptyTraceMetrics };
