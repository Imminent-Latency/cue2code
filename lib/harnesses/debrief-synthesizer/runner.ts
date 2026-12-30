import { z } from "zod";
import { pauseMetadata } from "../../assessment-time";
import { compactJobsForPrompt } from "../../implementation-evidence";
import { referenceEvidence } from "../../java-help";
import { attemptLanguage } from "../../languages";
import { reviewedQuestions } from "../../question-review";
import { candidateMoments } from "../../recording";
import { latestReflection } from "../../reflection";
import { latestDevelopment } from "../../reflection-development";
import type { Attempt, Evaluation } from "../../types";
import { buildRecordingIndex } from "../question-review/recording-indexer";
import { buildDebriefPolicy } from "./policy";
import { debriefOutputSchema } from "./schema";
import type { DebriefTurnExecutor } from "./types";
import { normalizeDebriefOutput, validateDebriefOutput } from "./validator";

export function buildDebriefContext(a: Attempt): Record<string, unknown> {
  const lastTurn = latestReflection(a);
  const previousEval = a.evaluations.at(-1);
  let uIdx = 0;
  let aIdx = 0;
  const conversation = (a.reflection?.messages ?? []).map((m) => ({
    alias: m.role === "user" ? `U${++uIdx}` : `A${++aIdx}`,
    id: m.id,
    role: m.role,
    text: m.text,
    ...(m.role === "assistant" && m.status ? { status: m.status } : {}),
  }));
  const recordingIndex = buildRecordingIndex(a);

  return {
    problem: a.problem,
    source: a.source,
    lastSeq: a.lastSeq,
    budgetMs: a.budgetMs,
    ...(a.overtimeMs ? { overtimeMs: a.overtimeMs } : {}),
    exposure: a.exposure,
    exposureSource: a.exposureSource ?? "legacy-unspecified",
    exposureMeaning:
      "new is a working default, not proof of no previous exposure. Only reported or remembered familiarity establishes prior exposure; neither establishes mastery.",
    recordingIndex: {
      summary: recordingIndex.summary,
      jobMilestones: recordingIndex.jobMilestones.slice(0, 12),
      structuralMilestones: recordingIndex.structuralMilestones.slice(0, 12),
      timelinePhases: recordingIndex.timelinePhases.slice(0, 8),
      assistanceMilestones: recordingIndex.assistanceMilestones.slice(0, 8),
    },
    jobs: compactJobsForPrompt(a.jobs),
    annotations: a.annotations,
    javaAssistance: referenceEvidence(a),
    development: latestDevelopment(a) ?? previousEval?.development,
    checks: lastTurn?.checks,
    reflectionStatus: lastTurn?.status,
    questionReview: reviewedQuestions(
      a.reflection?.questionReview ?? previousEval?.questionReview,
    ),
    intake: a.reflection?.intake,
    conversation,
    candidates: candidateMoments(a.events, a),
    timing: {
      basis:
        "Active solving milliseconds; pauses excluded. Paused activity is context, never inactivity or skill evidence.",
      pauses: pauseMetadata(a),
    },
  };
}

export async function synthesizeDebrief(
  a: Attempt,
  deps: { executeTurn: DebriefTurnExecutor },
  opts?: { timeoutMs?: number },
): Promise<Evaluation> {
  const lang = attemptLanguage(a);
  const instructions = buildDebriefPolicy(lang);
  const context = buildDebriefContext(a);
  const outputSchema = z.toJSONSchema(debriefOutputSchema) as Record<
    string,
    unknown
  >;

  const { value, model, effort, research } = await deps.executeTurn({
    instructions,
    context,
    outputSchema,
    attempt: a,
    timeoutMs: opts?.timeoutMs,
    normalizeOutput: (raw) => normalizeDebriefOutput(a, raw),
    validateOutput: (val) => {
      const parsed = debriefOutputSchema.parse(val);
      validateDebriefOutput(a, parsed);
    },
  });

  const normalized = normalizeDebriefOutput(a, value);
  const parsed = debriefOutputSchema.parse(normalized);
  validateDebriefOutput(a, parsed);

  const priorEval = a.evaluations.at(-1);
  const now = Date.now();
  return {
    ...(priorEval?.questionReview
      ? { questionReview: structuredClone(priorEval.questionReview) }
      : a.reflection?.questionReview
        ? { questionReview: structuredClone(a.reflection.questionReview) }
        : {}),
    ...(latestDevelopment(a)
      ? { development: structuredClone(latestDevelopment(a)!) }
      : {}),
    summary: parsed.summary,
    strengths: parsed.strengths,
    gaps: parsed.gaps,
    moments: parsed.moments,
    exercise: parsed.exercise,
    research: research ?? priorEval?.research,
    model: priorEval?.model ?? model,
    effort: priorEval?.effort ?? effort,
    version: "debrief-synthesizer-1",
    createdAt: priorEval?.createdAt ?? now,
    evidenceThrough: a.lastSeq,
    exposureRevision: a.exposureUpdatedAt ?? 0,
    debriefStatus: "ready",
    debriefSynthesizedAt: now,
    debriefModel: model,
    debriefEffort: effort,
  };
}
