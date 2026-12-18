import { reflectionPolicyVersion } from "./reflection-policy";
import { randomUUID } from "node:crypto";
import { currentAbortSignal, isAgentInterruptedError, throwIfAborted, withAbortSignal } from "./agent-abort";
import { traceScope } from "./agent-traces";
import { normalizeSafeError } from "./secret-redaction";
import { hasCapability } from "./platform/capabilities";
import { getPlatformContext, withLlmPriority } from "./platform";
import {
  sameEditorContext,
  validateEditorContext,
  editorContextSchema,
} from "./editor-context";
import type { AttemptStore } from "./store";
import type { Attempt, Evaluation, PendingReflectionDraft, ReplayFocus } from "./types";
import type { QuestionReview } from "./question-review";
import {
  isRevisitAttempt,
  reflectionIntakeSchemaForAttempt,
  intakeMessage,
} from "./reflection-intake";
import { kickoffBackgroundRatingDrain } from "./rating-worker";
import { isCheckInSettled } from "./skill-ratings";
import {
  isDebriefReady,
  latestReflection,
  pendingReflection,
  validateReflection,
  validateReplayFocus,
  type ReflectionResult,
} from "./reflection";

export type PendingDraftCallback = (
  checkpoint: Omit<PendingReflectionDraft, "replyTo" | "savedAt">,
) => void;

type ReflectionRunner = (
  a: Attempt,
  saveReview?: (review: QuestionReview) => void,
  onAuditFailed?: PendingDraftCallback,
) => Promise<{
  result: ReflectionResult;
  model: string;
  effort?: string;
  research?: import("./research-types").ResearchBundle;
}>;

function checkpointReview(db: AttemptStore, a: Attempt) {
  const session = a.previousLearningExits?.length ?? 0;
  let pending = Promise.resolve();
  const save = (review: QuestionReview) => {
    pending = pending
      .then(async () => {
        if (currentAbortSignal()?.aborted) return;
        const latest = await db.get(a.id);
        if (
          latest.phase !== a.phase ||
          (latest.previousLearningExits?.length ?? 0) !== session
        )
          return;
        latest.reflection ??= { messages: [] };
        latest.reflection.questionReview = structuredClone(review);
        await db.save(latest);
      })
      .catch(() => {});
  };
  return { save, flush: () => pending };
}

function checkpointPendingDraft(
  db: AttemptStore,
  a: Attempt,
  replyTo: string,
) {
  const session = a.previousLearningExits?.length ?? 0;
  let pending = Promise.resolve();
  const save: PendingDraftCallback = (checkpoint) => {
    pending = pending
      .then(async () => {
        if (currentAbortSignal()?.aborted) return;
        const latest = await db.get(a.id);
        if (
          latest.phase !== a.phase ||
          (latest.previousLearningExits?.length ?? 0) !== session
        )
          return;
        latest.reflection ??= { messages: [] };
        latest.reflection.pendingDraft = {
          ...structuredClone(checkpoint),
          replyTo,
          savedAt: Date.now(),
        };
        await db.save(latest);
      })
      .catch(() => {});
  };
  return { save, flush: () => pending };
}

async function clearPendingDraft(db: AttemptStore, id: string, replyTo: string) {
  try {
    const latest = await db.get(id);
    if (latest.reflection?.pendingDraft?.replyTo === replyTo) {
      delete latest.reflection.pendingDraft;
      await db.save(latest);
    }
  } catch {
    /* Ignore if attempt no longer exists. */
  }
}

export type CheckInMode = "continue" | "defer" | "skip-coaching";

export async function saveReflectionIntake(
  db: AttemptStore,
  id: string,
  input: unknown,
  now = Date.now(),
  mode: CheckInMode = "continue",
) {
  const updated = await db.transaction(async () => {
    const a = await db.get(id);
    if (a.phase !== "review" || !a.sealed)
      throw new Error(
        "Finish and save the assessment before answering reflection questions.",
      );
    const answer = reflectionIntakeSchemaForAttempt(a).parse(input);
    a.reflection ??= { messages: [] };
    const previous = a.reflection.intake;
    if (previous) {
      if (
        previous.id === answer.id &&
        previous.familiarity === answer.familiarity &&
        previous.intendedImplementation === answer.intendedImplementation &&
        previous.spaceComplexity === answer.spaceComplexity &&
        previous.timeComplexity === answer.timeComplexity
      ) {
        if (mode === "defer") a.reflection.coachingDeferred = true;
        else if (mode === "skip-coaching") {
          a.reflection.coachingDeferred = false;
          a.phase = "complete";
          a.learningExit = { reason: "skipped", at: now };
        } else {
          a.reflection.coachingDeferred = false;
        }
        await db.save(a);
        return a;
      }
      throw new Error(
        "Your initial reflection is already saved. Add corrections in the conversation.",
      );
    }
    if (a.reflection.messages.length)
      throw new Error(
        "This conversation has already started. Add your context in the chat.",
      );
    const revisit = isRevisitAttempt(a);
    a.reflection.intake = { ...answer, submittedAt: now };
    a.reflection.coachingDeferred = mode === "defer";
    if (revisit) {
      a.exposure = "revisit";
      a.exposureSource = "remembered";
      a.exposureUpdatedAt = a.exposureUpdatedAt ?? now;
    } else {
      a.exposure = answer.familiarity;
      a.exposureSource = "reported";
      a.exposureUpdatedAt = now;
    }
    a.reflection.messages.push({
      id: answer.id,
      role: "user",
      kind: "intake",
      text: intakeMessage(answer, { isRevisit: revisit }),
      createdAt: now,
    });
    if (mode === "skip-coaching") {
      a.phase = "complete";
      a.learningExit = { reason: "skipped", at: now };
    }
    await db.save(a);
    if (!a.demonstration && !revisit) {
      await db.ratings.enqueueRatingJob(a.id, now);
    }
    return a;
  });
  kickoffBackgroundRatingDrain(db);
  return updated;
}

export async function skipReflectionCheckIn(
  db: AttemptStore,
  id: string,
  familiarity?: "new" | "revisit" | "solved",
  now = Date.now(),
) {
  if (
    familiarity !== undefined &&
    !["new", "revisit", "solved"].includes(familiarity)
  ) {
    throw new Error("Choose your prior familiarity before skipping check-in.");
  }
  const updated = await db.transaction(async () => {
    const a = await db.get(id);
    if (a.phase !== "review" || !a.sealed) {
      throw new Error("Finish and save the assessment before settling check-in.");
    }
    const revisit = isRevisitAttempt(a);
    if (!revisit && !familiarity) {
      throw new Error("Choose your prior familiarity before skipping check-in.");
    }
    a.reflection ??= { messages: [] };
    if (a.reflection.intake) {
      a.reflection.coachingDeferred = false;
      a.phase = "complete";
      a.learningExit = { reason: "skipped", at: now };
      await db.save(a);
      if (!a.demonstration && !revisit) {
        await db.ratings.enqueueRatingJob(a.id, now);
      }
      return a;
    }
    a.reflection.checkInSkippedAt = now;
    a.reflection.coachingDeferred = false;
    if (revisit) {
      a.exposure = familiarity ?? "revisit";
      a.exposureSource = "remembered";
      a.exposureUpdatedAt = a.exposureUpdatedAt ?? now;
    } else {
      a.exposure = familiarity!;
      a.exposureSource = "reported";
      a.exposureUpdatedAt = now;
    }
    a.phase = "complete";
    a.learningExit = { reason: "skipped", at: now };
    await db.save(a);
    if (!a.demonstration && !revisit) {
      await db.ratings.enqueueRatingJob(a.id, now);
    }
    return a;
  });
  kickoffBackgroundRatingDrain(db);
  return updated;
}

export async function deferReflection(db: AttemptStore, id: string) {
  return db.transaction(async () => {
    const a = await db.get(id);
    if (a.phase === "complete") return a;
    if (!["review", "learn"].includes(a.phase) || !a.sealed) {
      throw new Error("Open reflection after finishing the assessment.");
    }
    if (!isCheckInSettled(a)) {
      throw new Error(
        "Complete or skip the quick check-in before deferring reflection.",
      );
    }
    a.reflection ??= { messages: [] };
    a.reflection.coachingDeferred = true;
    await db.save(a);
    return a;
  });
}

export async function prepareReflection(
  db: AttemptStore,
  id: string,
  run: ReflectionRunner,
) {
  let a = await db.get(id);
  if (a.phase !== "review" || !a.sealed)
    throw new Error("Finish and save the assessment first.");
  if (
    a.reflection?.analysis ||
    a.reflection?.messages.some((m) => m.role === "assistant")
  )
    return;
  const session = a.previousLearningExits?.length ?? 0;
  // Preparation is independent of answers that may arrive while it runs.
  const observed = {
    ...a,
    reflection: { messages: [], questionReview: a.reflection?.questionReview },
  };
  throwIfAborted();
  let raw: ReflectionResult,
    model: string,
    effort: string | undefined,
    research: import("./research-types").ResearchBundle | undefined;
  const reviewCheckpoint = checkpointReview(db, a);
  try {
    ({
      result: raw,
      model,
      effort,
      research,
    } = await run(observed, reviewCheckpoint.save));
  } finally {
    await reviewCheckpoint.flush();
  }
  throwIfAborted();
  const result = validateReflection(observed, raw);
  a = await db.get(id);
  if (
    a.phase !== "review" ||
    (a.previousLearningExits?.length ?? 0) !== session
  )
    return;
  a.reflection ??= { messages: [] };
  a.reflection.analysis ??= {
    ...result.evaluation,
    model,
    effort,
    research,
    version: `${reflectionPolicyVersion}-preparation`,
    createdAt: Date.now(),
    evidenceThrough: a.lastSeq,
    exposureRevision: observed.exposureUpdatedAt ?? 0,
  };
  throwIfAborted();
  // Merge into the latest record so concurrent intake submissions are preserved.
  await db.save(a);
}

export async function prepareReflectionReview(
  db: AttemptStore,
  id: string,
  runReview: (
    a: Attempt,
    saveReview?: (review: QuestionReview) => void,
  ) => Promise<{ review: QuestionReview; model: string; effort?: string }>,
) {
  let a = await db.get(id);
  if (a.phase !== "review" || !a.sealed)
    throw new Error("Finish and save the assessment first.");
  if (
    a.reflection?.analysis ||
    a.reflection?.preparedReviewAt ||
    a.reflection?.messages.some((m) => m.role === "assistant")
  )
    return;
  const session = a.previousLearningExits?.length ?? 0;
  // Reusable evidence & question review runs while the learner fills out the intake form,
  // without generating a throwaway Coach reply before their answers exist.
  const observed = {
    ...a,
    reflection: { messages: [], questionReview: a.reflection?.questionReview },
  };
  throwIfAborted();
  let review: QuestionReview;
  const reviewCheckpoint = checkpointReview(db, a);
  try {
    ({ review } = await runReview(observed, reviewCheckpoint.save));
  } finally {
    await reviewCheckpoint.flush();
  }
  throwIfAborted();
  a = await db.get(id);
  if (
    a.phase !== "review" ||
    (a.previousLearningExits?.length ?? 0) !== session
  )
    return;
  a.reflection ??= { messages: [] };
  a.reflection.questionReview = structuredClone(review);
  a.reflection.preparedReviewAt = Date.now();
  throwIfAborted();
  await db.save(a);
}

export async function continueReflection(
  db: AttemptStore,
  id: string,
  reflect: ReflectionRunner,
  message?: {
    id: string;
    text: string;
    focus?: ReplayFocus;
    editor?: import("./types").EditorChatContext;
  },
) {
  let a = await db.get(id);
  if (!["review", "learn"].includes(a.phase) || !a.sealed)
    throw new Error("Open reflection after finishing the assessment.");
  a.reflection ??= { messages: [] };
  a.reflection.coachingDeferred = false;
  const phase = a.phase;
  const session = a.previousLearningExits?.length ?? 0;
  throwIfAborted();
  if (message) {
    message = {
      ...message,
      editor: message.editor
        ? editorContextSchema.parse(message.editor)
        : undefined,
    };
    if (message.focus) validateReplayFocus(a, message.focus);
    const existing = a.reflection.messages.find((m) => m.id === message!.id);
    if (existing) {
      if (
        existing.role !== "user" ||
        existing.text !== message.text ||
        !sameEditorContext(existing.editor, message.editor)
      )
        throw new Error("A saved message cannot be replaced.");
    } else {
      validateEditorContext(a, message.editor);
      if (pendingReflection(a))
        throw new Error(
          "Retry the pending reflection before sending another message.",
        );
      a.reflection.messages.push({
        ...message,
        role: "user",
        createdAt: Date.now(),
      });
    }
  }
  await db.save(a);
  const replyTo = message?.id ?? pendingReflection(a)?.id ?? "opening";
  if (a.reflection.pendingDraft && a.reflection.pendingDraft.replyTo !== replyTo) {
    delete a.reflection.pendingDraft;
    await db.save(a);
  }
  if (
    a.reflection.messages.some(
      (m) => m.role === "assistant" && m.replyTo === replyTo,
    )
  )
    return;
  const startedWithResume = Boolean(
    a.reflection.pendingDraft?.replyTo === replyTo &&
      Date.now() - a.reflection.pendingDraft.savedAt < 15 * 60_000,
  );
  if (
    a.reflection.pendingDraft?.replyTo === replyTo &&
    !startedWithResume
  ) {
    delete a.reflection.pendingDraft;
    await db.save(a);
  }
  let raw: ReflectionResult, model: string, effort: string | undefined, research: import("./research-types").ResearchBundle | undefined;
  const reviewCheckpoint = checkpointReview(db, a);
  const draftCheckpoint = checkpointPendingDraft(db, a, replyTo);
  try {
    ({
      result: raw,
      model,
      effort,
      research,
    } = await reflect(
      a,
      reviewCheckpoint.save,
      draftCheckpoint.save,
    ));
  } catch (err) {
    await reviewCheckpoint.flush();
    await draftCheckpoint.flush();
    if (startedWithResume) await clearPendingDraft(db, id, replyTo);
    throw err;
  }
  await reviewCheckpoint.flush();
  await draftCheckpoint.flush();
  throwIfAborted();
  const result = validateReflection(a, raw);
  const responseId = randomUUID();
  for (const entry of result.evaluation.questionReview?.questions ?? []) {
    if (result.askedQuestionIds?.includes(entry.question.id))
      entry.askedMessageIds.push(responseId);
    if (result.surfacedQuestionIds?.includes(entry.question.id)) {
      entry.surfacedMessageIds ??= [];
      entry.surfacedMessageIds.push(responseId);
    }
  }
  const exposureRevision = a.exposureUpdatedAt ?? 0;
  a = await db.get(id);
  if (a.phase !== phase || (a.previousLearningExits?.length ?? 0) !== session)
    return;
  throwIfAborted();
  delete a.reflection?.pendingDraft;
  if (result.evaluation.questionReview)
    a.reflection!.questionReview = structuredClone(
      result.evaluation.questionReview,
    );
  const hasInlineDebrief = Boolean(
    result.evaluation.summary?.trim() || result.evaluation.exercise?.prompt?.trim(),
  );
  a.evaluations.push({
    ...result.evaluation,
    model,
    research,
    version: reflectionPolicyVersion,
    effort,
    createdAt: Date.now(),
    evidenceThrough: a.lastSeq,
    exposureRevision,
    debriefStatus: hasInlineDebrief ? "ready" : "pending",
    ...(hasInlineDebrief ? { debriefSynthesizedAt: Date.now() } : {}),
  });
  a.reflection!.messages.push({
    id: responseId,
    role: "assistant",
    text: result.message,
    createdAt: Date.now(),
    replyTo,
    focus: result.focus,
    status: result.status,
    checks: result.checks,
    research,
    evaluationRevision: a.evaluations.length - 1,
  });
  await db.save(a);
}

/** Remove an unanswered user reflection turn so the learner can edit and resend it cleanly. */
export async function discardPendingReflectionMessage(
  db: AttemptStore,
  id: string,
  messageId?: string,
): Promise<{
  id: string;
  text: string;
  editor?: import("./types").EditorChatContext;
  focus?: ReplayFocus | null;
} | null> {
  return db.transaction(async () => {
    const a = await db.get(id);
    if (!["review", "learn"].includes(a.phase) || !a.reflection?.messages.length)
      return null;
    const last = a.reflection.messages.at(-1);
    if (
      !last ||
      last.role !== "user" ||
      last.kind === "intake" ||
      (messageId && last.id !== messageId) ||
      a.reflection.messages.some(
        (m) => m.role === "assistant" && m.replyTo === last.id,
      )
    ) {
      return null;
    }
    a.reflection.messages.pop();
    if (a.reflection.pendingDraft?.replyTo === last.id) {
      delete a.reflection.pendingDraft;
    }
    if (a.reflection.questionReview?.throughMessageIds?.includes(last.id)) {
      const priorReview = a.evaluations.findLast(
        (e) =>
          e.questionReview &&
          !e.questionReview.throughMessageIds.includes(last.id),
      )?.questionReview;
      if (priorReview) {
        a.reflection.questionReview = structuredClone(priorReview);
      } else {
        delete a.reflection.questionReview;
      }
    }
    await db.save(a);
    return {
      id: last.id,
      text: last.text,
      editor: last.editor,
      focus: last.focus,
    };
  });
}

export type DebriefRunner = (a: Attempt) => Promise<Evaluation>;

type BackgroundDebriefEntry = {
  controller: AbortController;
  promise: Promise<Evaluation | null>;
};

const globalDebrief = globalThis as typeof globalThis & {
  duoBackgroundDebriefs?: Map<string, BackgroundDebriefEntry>;
};
const backgroundDebriefs = (globalDebrief.duoBackgroundDebriefs ??= new Map());

export function shouldWarmupDebrief(a: Attempt): boolean {
  if (!hasCapability("backgroundWarmups")) return false;
  const lastEval = a.evaluations.at(-1);
  if (!lastEval) return false;
  if (isDebriefReady(lastEval)) return false;
  if (lastEval.debriefStatus === "failed") return false;
  const lastTurn = latestReflection(a);
  if (!lastTurn) return false;
  if (lastTurn.status === "ready") return true;
  if (!lastTurn.checks) return false;
  const coveredCount = Object.values(lastTurn.checks).filter((c) =>
    ["explained", "inferred"].includes(c.status),
  ).length;
  return coveredCount >= 2;
}

export function cancelBackgroundDebrief(id: string): boolean {
  const entry = backgroundDebriefs.get(id);
  if (!entry) return false;
  entry.controller.abort();
  backgroundDebriefs.delete(id);
  return true;
}

export async function waitForInFlightDebrief(id: string): Promise<void> {
  const entry = backgroundDebriefs.get(id);
  if (!entry) return;
  try {
    await entry.promise;
  } catch {
    // Callers inspect attempt evaluation status / rerun explicitly if failed.
  }
}

export function scheduleBackgroundDebrief(
  db: AttemptStore,
  id: string,
  runDebrief: DebriefRunner,
): void {
  if (!hasCapability("backgroundWarmups")) return;
  if (backgroundDebriefs.has(id)) return;
  const controller = new AbortController();
  const dispatcher = getPlatformContext()?.jobDispatcher;
  if (dispatcher) {
    void dispatcher
      .dispatch("debrief-warmup", { attemptId: id }, async () => {
        await withAbortSignal(controller.signal, () =>
          withLlmPriority("background", () =>
            synthesizeAttemptDebrief(db, id, runDebrief),
          ),
        );
      })
      .catch(() => {});
    return;
  }
  const promise = traceScope.exit(() =>
    withAbortSignal(controller.signal, () =>
      withLlmPriority("background", () =>
        synthesizeAttemptDebrief(db, id, runDebrief),
      ),
    ),
  )
    .catch((err) => {
      if (isAgentInterruptedError(err)) return null;
      return null;
    })
    .finally(() => {
      const active = backgroundDebriefs.get(id);
      if (active?.controller === controller) {
        backgroundDebriefs.delete(id);
      }
    });
  backgroundDebriefs.set(id, { controller, promise });
}

export async function synthesizeAttemptDebrief(
  db: AttemptStore,
  id: string,
  runDebrief: DebriefRunner,
): Promise<Evaluation | null> {
  let a = await db.get(id);
  if (!["review", "learn", "complete"].includes(a.phase) || !a.sealed) {
    throw new Error("Finish and save the assessment before synthesizing debrief.");
  }
  const session = a.previousLearningExits?.length ?? 0;
  const messageCount = a.reflection?.messages.length ?? 0;

  if (a.evaluations.length > 0) {
    const lastIdx = a.evaluations.length - 1;
    a.evaluations[lastIdx] = {
      ...a.evaluations[lastIdx]!,
      debriefStatus: "pending",
      debriefError: undefined,
    };
    await db.save(a);
  }

  throwIfAborted();
  let synthesized: Evaluation;
  try {
    synthesized = await runDebrief(a);
  } catch (err) {
    if (!isAgentInterruptedError(err)) {
      try {
        const latest = await db.get(id);
        if (
          latest.evaluations.length > 0 &&
          (latest.previousLearningExits?.length ?? 0) === session &&
          (latest.reflection?.messages.length ?? 0) === messageCount
        ) {
          const lastIdx = latest.evaluations.length - 1;
          latest.evaluations[lastIdx] = {
            ...latest.evaluations[lastIdx]!,
            debriefStatus: "failed",
            debriefError: normalizeSafeError(err, {
              fallback: "Feedback generation failed",
              maxLength: 500,
            }).message,
          };
          await db.save(latest);
        }
      } catch {
        // Ignore secondary persistence failure when reporting primary error.
      }
    }
    throw err;
  }

  throwIfAborted();
  a = await db.get(id);
  if (
    (a.previousLearningExits?.length ?? 0) !== session ||
    (a.reflection?.messages.length ?? 0) !== messageCount
  ) {
    return null;
  }

  const now = synthesized.debriefSynthesizedAt ?? Date.now();
  if (a.evaluations.length > 0) {
    const lastIdx = a.evaluations.length - 1;
    const prev = a.evaluations[lastIdx]!;
    const merged: Evaluation = {
      ...prev,
      summary: synthesized.summary,
      strengths: synthesized.strengths,
      gaps: synthesized.gaps,
      moments: synthesized.moments,
      exercise: synthesized.exercise,
      debriefStatus: "ready",
      debriefError: undefined,
      debriefSynthesizedAt: now,
      debriefModel: synthesized.debriefModel ?? synthesized.model,
      debriefEffort: synthesized.debriefEffort ?? synthesized.effort,
      ...(synthesized.research && !prev.research
        ? { research: synthesized.research }
        : {}),
      ...(synthesized.questionReview && !prev.questionReview
        ? { questionReview: synthesized.questionReview }
        : {}),
    };
    a.evaluations[lastIdx] = merged;
    await db.save(a);
    return merged;
  }

  const created: Evaluation = {
    ...synthesized,
    debriefStatus: "ready",
    debriefSynthesizedAt: now,
    debriefModel: synthesized.debriefModel ?? synthesized.model,
    debriefEffort: synthesized.debriefEffort ?? synthesized.effort,
  };
  a.evaluations.push(created);
  await db.save(a);
  return created;
}
