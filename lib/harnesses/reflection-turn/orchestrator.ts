import { z } from "zod";
import { c2cEnv } from "../../env.mjs";
import { throwIfAborted } from "../../agent-abort";
import type { AgentEvidence } from "../../agent-evidence";
import { agent, learnerOptions } from "../../agent-runtime";
import { resolveAgentChoice, type AgentChoice } from "../../agent-settings";
import { baselineAgentModel, readAgentSettings } from "../../agent-settings-store";
import { attemptCompletionSummary } from "../../assessment-completion";
import { pauseMetadata, timedEvidence } from "../../assessment-time";
import {
  compactJobsForPrompt,
  implementationEvidence,
} from "../../implementation-evidence";
import { referenceEvidence } from "../../java-help";
import { attemptLanguage, languageConfig } from "../../languages";
import type { LearnerMemory } from "../../learner-memory";
import {
  questionReviewVersion,
  reviewedQuestions,
  type QuestionReview,
} from "../../question-review";
import { reviewedCoachingPolicy } from "../../question-review-policy";
import {
  latestQuestionReview,
  questionRecordingHash,
  reviewQuestions,
} from "../../question-review-runner";
import { candidateMoments } from "../../recording";
import {
  latestReflection,
  normalizeReflectionOutput,
  openReflectionChecks,
  reflectionOutputSchema,
  reflectionResultSchema,
  revisitCoversTopic,
  validateReflection,
  type ReflectionResult,
} from "../../reflection";
import { latestDevelopment } from "../../reflection-development";
import {
  cacheNotebookCheckpoint,
  compactNotebookContext,
  getCachedNotebookCheckpoint,
  notebookPolicy,
  ReflectionNotebook,
  reflectionNotebookEnabled,
  type NotebookCheckpoint,
  type NotebookStats,
} from "../../reflection-notebook";
import type { ResearchBundle } from "../../research-types";
import type { RevisitHistoryContext } from "../../revisit-chain";
import type {
  Attempt,
  Evaluation,
  PendingReflectionDraft,
} from "../../types";
import {
  createNotebookToolContext,
  makeReviewStageRunner,
  questionReviewNotebookEnabled,
  type ReflectionNotebookOptions,
} from "../question-review";
import { buildReflectionTurnPolicy } from "./policy";
import {
  attachTurnQuestionReview,
  buildReflectionTurnSchema,
} from "./runner";

export function buildReflectionConversationGuide(
  a: Attempt,
  helpLabel: string,
  revisitHistory?: RevisitHistoryContext,
): string {
  const revisitContinuityNote = revisitHistory?.priorRounds.length
    ? `This is Round ${revisitHistory.roundNumber} of a continuous coaching session on this problem (prior rounds are in revisitHistory). Continue directly from the prior coaching arc—evaluate what changed since the previous round's code and discussion without repeating already-settled baseline checks unless the new implementation altered them.`
    : "";
  const withContinuity = (guide: string) =>
    revisitContinuityNote ? `${revisitContinuityNote} ${guide}` : guide;
  const completion = attemptCompletionSummary(a);
  const hasAssistantReply = (a.reflection?.messages ?? []).some(
    (m) => m.role === "assistant",
  );
  if (!hasAssistantReply) {
    const baseOpening = `Opening turn: first decide whether the intake and other learner evidence already suffice. If an unexplained meaningful strategy transition remains, ask about the purpose of the original strategy or intended benefit of the replacement BEFORE debugging the final unfinished loop or checking its complexity. Use the earlier implementation and nearby ${helpLabel} questions to anchor ONE neutral intent question. This priority is conditional: never invent an intent question when the learner already explained enough.`;
    if (completion.incomplete && a.reflection?.intake?.intendedImplementation?.trim()) {
      return withContinuity(
        `${baseOpening} Because this attempt ended without a passing submission, ground your opening reply in both initialReflection.intendedImplementation and the recorded code/verdict—never re-ask what they were trying to build, and invite learner self-diagnosis of the crux strategy flaw (Rung 1) or where the implementation breaks down (Rung 2) before spotlighting a single branch.`,
      );
    }
    return withContinuity(baseOpening);
  }
  const prevChecks = latestReflection(a)?.checks;
  if (!prevChecks) {
    return withContinuity(
      "Follow the learner's latest explanation or question. Clarify the mechanics of a newly proposed approach before evaluating it.",
    );
  }
  const prevSummary = (
    ["approach", "timeComplexity", "spaceComplexity"] as const
  )
    .map((key) => `${key}=${prevChecks[key].status}`)
    .join(", ");
  const openList = openReflectionChecks(prevChecks);
  if (!openList.length) {
    return withContinuity(
      `Follow the learner's latest explanation or question. All three baseline checks are already supported (Previous check states: ${prevSummary}); preserve them unless new learner evidence genuinely contradicts them, answer follow-ups naturally, and do not re-quiz or add mandatory questions.`,
    );
  }
  const openRevisits = (latestDevelopment(a)?.revisits ?? []).filter(
    (r) => r.status === "open",
  );
  const revisitTopics = openList.filter((topic) =>
    openRevisits.some((r) => revisitCoversTopic(r, topic.key)),
  );
  const unansweredTopics = openList.filter(
    (topic) => !openRevisits.some((r) => revisitCoversTopic(r, topic.key)),
  );
  const hasAcceptedSubmit = completion.complete;
  const hasTleSubmit = a.jobs.some(
    (j) =>
      j.kind === "submit" &&
      j.summary?.verdict === "Time Limit Exceeded",
  );
  const latestUserText =
    (a.reflection?.messages ?? []).findLast((m) => m.role === "user")?.text ??
    "";
  const learnerAskedToWrapUp =
    /\b(?:are we done|wrap up|move on|skip this|can i finish|finish here|done here)\b/i.test(
      latestUserText,
    );
  if (!hasAcceptedSubmit && !learnerAskedToWrapUp) {
    return withContinuity(
      [
        "Follow the learner's latest explanation or question. Clarify the mechanics of a newly proposed approach before evaluating it.",
      `Previous check states: ${prevSummary}. Still open: ${openList.map((t) => `${t.key} (${t.status})`).join(", ")}.`,
      "This attempt does not have an Accepted submission yet—while a baseline check still remains open or needs-practice after evaluating the learner's latest message, stay in active guiding mode rather than abandoning the discussion with a premature 'skip and move on' exit (the UI already offers 'Move on anytime'). Guiding is not quizzing: validate what is useful in their intuition, clarify flaws concisely without formal-proof interrogation, and end naturally without a **Question:** label—any relevant insight from questionReview or code detail may be used without requiring disposition=ask-user.",
      ...(hasTleSubmit
        ? [
            "Because a working baseline timed out (Time Limit Exceeded), enter at Rung 1 (constraint-framed strategic question) guiding from their own intuition toward the asymptotic bottleneck and optimal pattern (e.g., what strategy works in better time without extra data structures) rather than micro-pruning an asymptotically slow loop or starting with tiny arithmetic traces.",
          ]
        : [
            "For this non-TLE unsolved attempt, start at Rung 2 (learner-led diagnosis / invariant focus) anchored on the learner's own attempt: when first turning to the implementation bugs, briefly reflect what their code is trying to do and its observed outcome, and invite them to spot where the issue(s) lie before narrowing to a single branch or edge case.",
          ]),
      "Conversational transitions: when closing one topic and shifting to another (such as from initial setup to loop logic, or from loop fixes to their intake complexity estimate), briefly wrap up what was settled, signpost the topic shift naturally, and anchor it to their own code or earlier estimate rather than jumping abruptly to a cold question.",
      "Contingency & anti-loop: drop to a tiny concrete example (Rung 3) ONLY if the learner stalls or misses at Rung 1–2 or asks for a hint; after 1–2 correct micro-steps, fade back up to strategy synthesis (never remain at Rung 3 for more than 2 consecutive turns). On sticky misconceptions, use one concise contrasting-case refutation (Rung 4) instead of repeated guessing.",
      "Clean closure & de-escalation: if the learner's latest message resolves the remaining open check(s) with real learner evidence and transitions status to ready—or states the full strategy or signals impatience—stop micro-probing immediately, acknowledge concisely with at most one brief conceptual refinement if needed, and let them finish cleanly without appending another mandatory question.",
      "Never mark a check explained or inferred from a coach-supplied explanation, worked example, or bare learner agreement. If the learner has not independently demonstrated that bound or reasoning, keep that check open (or needs-practice), keep the revisit saved, and keep status=exploring.",
        "Keep each check's status unchanged from the previous turn unless new learner messages provide confirming or contradicting evidence for that specific topic; do not oscillate a topic between open, needs-practice, and inferred when no new evidence arrived for it.",
      ].join(" "),
    );
  }
  const topicPriorityNote =
    unansweredTopics.length > 0 && revisitTopics.length > 0
      ? `Prioritize unanswered baseline topics (${unansweredTopics.map((t) => t.key).join(", ")}) for your next optional continuation rather than re-quizzing topics already saved as open revisits (${revisitTopics.map((t) => t.key).join(", ")}) unless the learner asks to practice them.`
      : unansweredTopics.length === 0 && revisitTopics.length > 0
        ? `The remaining open baseline topic(s) (${revisitTopics.map((t) => t.key).join(", ")}) are already saved as optional future revisits; confirm clearly that the learner can finish and move on now (without claiming those checks are resolved) and offer that saved revisit strictly as optional practice.`
        : "";
  return withContinuity(
    [
      "Follow the learner's latest explanation or question. Clarify the mechanics of a newly proposed approach before evaluating it.",
    `Previous check states: ${prevSummary}. Still open: ${openList.map((t) => `${t.key} (${t.status})`).join(", ")}.`,
    ...(topicPriorityNote ? [topicPriorityNote] : []),
    "When you finish answering a side question or showing a worked example while a baseline check remains open, end with ONE concrete optional continuation chosen from the learner's latest message and an open baseline check—any relevant question from questionReview or code detail may be used without requiring disposition=ask-user—paired beside an explicit option to skip and move on (for example: 'Next, we can trace the matching loop — or you can skip this and move on to another problem.'). Do not quiz on every turn or present checks as mandatory boxes.",
    "Never mark a check explained or inferred from a coach-supplied explanation, worked example, or bare learner agreement. If the learner has not independently demonstrated that bound or reasoning, keep that check open (or needs-practice), keep the revisit saved, keep status=exploring, and separate permission to move on from completed checks (tell the learner they can move on now without claiming all debrief checks are established).",
      "Keep each check's status unchanged from the previous turn unless new learner messages provide confirming or contradicting evidence for that specific topic; do not oscillate a topic between open, needs-practice, and inferred when no new evidence arrived for it.",
    ].join(" "),
  );
}

const META_REFLECTION_PATTERNS = [
  /^(?:are we done|we done|am i done|done\??|finished\??)[\s?.!]*$/i,
  /^(?:can (?:we|i) (?:finish|move on|stop)|is there anything else)[\s?.!]*$/i,
  /^(?:(?:okay|ok)[,\s]*)?what(?:'s| is) next[\s?.!]*$/i,
  /^(?:give me a hint|i(?:'d| would) like a hint for the optional optimization)[\s.!]*$/i,
  /^(?:show an explanation|please explain the optional optimization.*)$/i,
  /^(?:let's talk through my approach and trade-offs next|let's check the time complexity next|let's check the space complexity next)[\s.!]*$/i,
  /^(?:let's revisit .+ as optional practice)[\s.!]*$/i,
  /^(?:thanks|thank you|got it|sounds good|okay|ok)[\s.!]*$/i,
];

export function isMetaReflectionMessage(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  return META_REFLECTION_PATTERNS.some((re) => re.test(trimmed));
}

export function canReuseFollowUpQuestionReview(
  a: Attempt,
  recordingHash: string,
  choice: { model: string; effort: string },
  stage: "preparation" | "conversation",
): QuestionReview | undefined {
  if (stage !== "conversation") return undefined;
  if (c2cEnv("REFRESH_QUESTION_REVIEW_EVERY_TURN") === "1")
    return undefined;
  if (!(a.reflection?.messages ?? []).some((m) => m.role === "assistant"))
    return undefined;
  const saved = latestQuestionReview(a);
  if (
    !saved ||
    saved.version !== questionReviewVersion ||
    saved.recordingHash !== recordingHash ||
    saved.coverageComplete !== true
  )
    return undefined;
  const savedRequestedModel = saved.requestedModel ?? saved.model;
  const savedRequestedEffort = saved.requestedEffort ?? saved.effort;
  if (
    savedRequestedModel !== choice.model ||
    savedRequestedEffort !== choice.effort
  )
    return undefined;
  // The recording is immutable across follow-up conversation turns and the full
  // conversation is passed directly to the coach, so reuse the complete bank
  // rather than re-running 3-stage question-review (30–92s) on every turn.
  return structuredClone(saved);
}

export async function reflect(
  a: Attempt,
  override?: Partial<AgentChoice>,
  stage: "preparation" | "conversation" = "conversation",
  memory?: LearnerMemory,
  saveReview?: (review: QuestionReview) => void,
  notebookOpts?: ReflectionNotebookOptions,
  onAuditFailed?: (
    checkpoint: Omit<PendingReflectionDraft, "replyTo" | "savedAt">,
  ) => void,
  evalOpts?: {
    precomputedQuestionReview?: QuestionReview;
    skipEvidenceAudit?: boolean;
    auditChoice?: Partial<AgentChoice>;
    harness?: "classic" | "sdk";
    timeoutMs?: number;
    revisitHistory?: RevisitHistoryContext;
  },
): Promise<{
  result: ReflectionResult;
  model: string;
  effort?: string;
  research?: ResearchBundle;
  notebookCheckpoint?: NotebookCheckpoint;
  notebookStats?: NotebookStats;
  notebookIpynb?: ReturnType<ReflectionNotebook["toIpynb"]>;
}> {
  // Resolve once for all stages in this workflow; no silent effort escalation.
  const choice = {
    ...resolveAgentChoice(
      readAgentSettings(),
      "reflection coach",
      baselineAgentModel(),
    ),
    ...override,
  };
  const useTurnNotebook = reflectionNotebookEnabled(notebookOpts?.enabled);
  const useQrNotebook = questionReviewNotebookEnabled(notebookOpts?.enabled);
  const recordingHash = questionRecordingHash(a);
  const seedCheckpoint =
    notebookOpts?.checkpoint ??
    (notebookOpts?.useCache === false
      ? undefined
      : getCachedNotebookCheckpoint(a.id, recordingHash));
  const notebook =
    useTurnNotebook || useQrNotebook
      ? await ReflectionNotebook.create(a, {
          recordingHash,
          backend: notebookOpts?.backend,
          checkpoint: seedCheckpoint,
        })
      : undefined;
  try {
    const questionReview = evalOpts?.precomputedQuestionReview
      ? structuredClone(evalOpts.precomputedQuestionReview)
      : (canReuseFollowUpQuestionReview(a, recordingHash, choice, stage) ??
        (await reviewQuestions(
          a,
          makeReviewStageRunner(a, choice),
          choice,
          (useQrNotebook && notebook) || evalOpts?.revisitHistory
            ? {
                ...(useQrNotebook && notebook ? { notebook } : {}),
                ...(evalOpts?.revisitHistory
                  ? { revisitHistory: evalOpts.revisitHistory }
                  : {}),
              }
            : undefined,
        )));
    throwIfAborted();
    saveReview?.(questionReview);
    const withoutDrafts = (evaluation?: Evaluation) => {
      if (!evaluation) return undefined;
      const {
        questionReview: _qr,
        development: _dev,
        ...compactEvaluation
      } = evaluation;
      return compactEvaluation;
    };
    const reviewed = reviewedQuestions(questionReview);
    const inheritedSources = questionReview.sources ?? [];
    const lang = attemptLanguage(a);
    const cfg = languageConfig(lang);
    let coachEvidence: AgentEvidence | undefined;
    let convUserIdx = 0;
    let convAssistantIdx = 0;
    const aliasedConversation = (a.reflection?.messages ?? []).map((m) => ({
      ...m,
      alias: m.role === "user" ? `U${++convUserIdx}` : `A${++convAssistantIdx}`,
    }));
    const withHelpAliases = <T extends Record<string, any>>(items: T[]) =>
      items.map((item, idx) => ({ ...item, alias: `H${idx + 1}` }));

    const baseInput = {
      stage,
      questionReview: reviewed,
      conversationGuide: buildReflectionConversationGuide(
        a,
        cfg.helpLabel,
        evalOpts?.revisitHistory,
      ),
      implementationEvidence: implementationEvidence(a),
      previousDevelopment:
        latestDevelopment(a) ?? a.reflection?.analysis?.development,
      ...(a.revisitOf ? { revisitOf: a.revisitOf } : {}),
      ...(evalOpts?.revisitHistory
        ? { revisitHistory: evalOpts.revisitHistory }
        : {}),
      problem: a.problem,
      source: a.source,
      lastSeq: a.lastSeq,
      priorFamiliarity: {
        value: a.exposure,
        source: a.exposureSource ?? "default",
      },
      jobs: compactJobsForPrompt(a.jobs),
      attemptCompletion: attemptCompletionSummary(a),
      candidates: candidateMoments(a.events, a),
      timing: {
        basis:
          "Active solving milliseconds; pauses excluded. Paused activity is context, never inactivity or skill evidence.",
        pauses: pauseMetadata(a),
      },
      annotations: a.annotations,
      previousEvaluation: withoutDrafts(a.evaluations.at(-1)),
      preliminaryAnalysis: withoutDrafts(a.reflection?.analysis),
      initialReflection: a.reflection?.intake,
      optimizationDeferredAt: a.reflection?.optimizationDeferredAt,
      conversation: aliasedConversation,
      demonstration: a.demonstration ?? false,
    };
    const notebookContext =
      useTurnNotebook && notebook
        ? compactNotebookContext(a, notebook)
        : undefined;
    const coachInput = notebookContext
      ? {
          ...baseInput,
          ...notebookContext,
          assistanceIndex: withHelpAliases(
            notebookContext.assistanceIndex ?? [],
          ),
        }
      : {
          ...baseInput,
          events: timedEvidence(a).map(({ edits, ...e }) => ({
            ...e,
            removed: edits?.reduce((sum, edit) => sum + edit.length, 0),
            inserted: edits?.reduce((sum, edit) => sum + edit.text.length, 0),
          })),
          javaAssistance: withHelpAliases(referenceEvidence(a)),
        };
    const coachInstructions = buildReflectionTurnPolicy(lang, {
      reviewedCoachingPolicy,
      notebookPolicy,
      useSdk: evalOpts?.harness === "sdk",
      useNotebook: Boolean(useTurnNotebook && notebook),
    });
    const { allQuestionIds, verifiedQuestionIds, turnOutputSchema } =
      buildReflectionTurnSchema(questionReview);
    const rawOutputJsonSchema = z.toJSONSchema(turnOutputSchema);
    const { value, model, effort, research } =
      evalOpts?.harness === "sdk"
        ? await agent().runReflectionCoachSdkTurn({
            attempt: a,
            choice,
            language: lang,
            coachInstructions,
            coachInput,
            allQuestionIds,
            verifiedQuestionIds,
            questionReview,
            inheritedSources,
            previousDevelopment: baseInput.previousDevelopment,
            turnOutputSchema,
            rawOutputJsonSchema,
            timeoutMs: evalOpts.timeoutMs,
            skipEvidenceAudit: evalOpts.skipEvidenceAudit,
            auditChoice: evalOpts.auditChoice,
            onAuditFailed,
          })
        : await agent().run(
            "reflection coach",
            coachInstructions,
            coachInput,
            rawOutputJsonSchema,
            a,
            choice,
            {
              ...(await learnerOptions(a, "reflection coach", memory)),
              inheritedSources,
              ...(evalOpts?.timeoutMs ? { timeoutMs: evalOpts.timeoutMs } : {}),
              ...(a.reflection?.pendingDraft &&
              Date.now() - a.reflection.pendingDraft.savedAt < 15 * 60_000
                ? {
                    resumeFrom: {
                      draft: a.reflection.pendingDraft.draft,
                      issues: a.reflection.pendingDraft.issues,
                      retrievedEvidence:
                        a.reflection.pendingDraft.retrievedEvidence,
                      sources: a.reflection.pendingDraft.sources,
                    },
                  }
                : {}),
              ...(onAuditFailed ? { onAuditFailed } : {}),
              ...(evalOpts?.skipEvidenceAudit
                ? { skipEvidenceAudit: true }
                : {}),
              ...(evalOpts?.auditChoice
                ? { auditChoice: evalOpts.auditChoice }
                : {}),
              ...(useTurnNotebook && notebook
                ? {
                    extraTools: createNotebookToolContext(
                      notebook,
                      "reflection-coach",
                      undefined,
                      () => coachEvidence,
                    ),
                    omitReadEvidence: true,
                    onEvidenceCreated: (ev: AgentEvidence) => {
                      coachEvidence = ev;
                      notebook.setEvidence(ev);
                    },
                  }
                : {}),
              normalizeOutput: (value) => normalizeReflectionOutput(a, value),
              validateOutput: (value) => {
                const out = reflectionOutputSchema.parse(value);
                validateReflection(a, out);
              },
            },
          );
    const result = attachTurnQuestionReview(
      reflectionResultSchema.parse(value),
      questionReview,
    );
    let notebookCheckpoint: NotebookCheckpoint | undefined;
    let notebookStats: NotebookStats | undefined;
    let notebookIpynb: ReturnType<ReflectionNotebook["toIpynb"]> | undefined;
    if (useTurnNotebook && notebook) {
      throwIfAborted();
      notebookCheckpoint = await notebook.checkpoint();
      notebookStats = structuredClone(notebook.stats);
      notebookIpynb = notebook.toIpynb();
      if (notebookOpts?.useCache !== false) {
        cacheNotebookCheckpoint(notebookCheckpoint);
      }
      notebookOpts?.onCheckpoint?.(notebookCheckpoint);
    }
    return {
      result,
      model,
      effort,
      research,
      ...(notebookCheckpoint ? { notebookCheckpoint } : {}),
      ...(notebookStats ? { notebookStats } : {}),
      ...(notebookIpynb ? { notebookIpynb } : {}),
    };
  } finally {
    await notebook?.close();
  }
}
