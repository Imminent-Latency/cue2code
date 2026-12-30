import { randomUUID } from "node:crypto";
import { baselineAgentModel, readAgentSettings } from "./agent-settings-store";
import { resolveAgentChoice } from "./agent-settings";
import {
  runTodayCue,
  type TodayCueDeps,
  type TodayCueRatingsSummary,
} from "./harnesses/today-cue";
import type { LanguageId } from "./languages";
import { buildRecallQueue, type RecallConceptInput } from "./practice-metrics";
import { savedPrescription, startPrescription } from "./prescription";
import { recommend } from "./recommendation";
import { buildRatingProfile } from "./rating-profile";
import { dayFromTimestamp } from "./rating-store";
import {
  selectNextIntent,
  validateDirectorPreferences,
  type DirectorPreferences,
} from "./skill-ratings";
import type { AttemptStore } from "./store";
import {
  dayKeySchema,
  type TimeOfDay,
  type TodayChallengeSnapshot,
  type TodayChatBlock,
  type TodayChatResponse,
  type TodayQuickAction,
} from "./today-chat-types";

const inFlightOpenings = new WeakMap<
  AttemptStore,
  Map<string, Promise<TodayChatResponse>>
>();

const todayPlanningChoice = () =>
  resolveAgentChoice(readAgentSettings(), "planner", baselineAgentModel());

export async function buildLearnerTodayContext(
  db: AttemptStore,
  language: LanguageId = "java",
  isPremium = false,
) {
  const choice = todayPlanningChoice();
  const [state, prefs, profile, prev, memories, attemptList, historyAttempts] = await Promise.all([
    db.ratings.replayState(),
    db.ratings.getPreferences(),
    buildRatingProfile(db),
    savedPrescription(db, choice, language, isPremium),
    db.memory.list(),
    db.list(),
    db.history(),
  ]);

  const onboarding = await db.ratings.getOnboarding();
  const currentIntent =
    prev?.intent ??
    selectNextIntent(state, dayFromTimestamp(Date.now()), {
      startingTier: onboarding.startingTier,
      preferences: prefs,
      disguisableCounts: await db.ratings.getDisguisableCounts(isPremium),
    });

  const sortedByScore = [...profile.domains].sort(
    (a, b) => b.implDisplay - a.implDisplay,
  );
  const strongestDomains = sortedByScore.slice(0, 3).map((d) => ({
    id: d.id,
    label: d.label,
    score: d.implDisplay,
  }));
  const weakestDomains = [...sortedByScore]
    .reverse()
    .slice(0, 4)
    .map((d) => ({
      id: d.id,
      label: d.label,
      score: d.implDisplay,
      rusty: d.rusty,
    }));

  const recallQueue = buildRecallQueue(
    profile.concepts as unknown as RecallConceptInput[],
    profile.domains,
  );
  const dueConcepts = recallQueue.attentionItems
    .filter((item) => item.tone === "warn")
    .slice(0, 5)
    .map((item) => ({
      slug: item.slug,
      label: item.label,
      domain: item.domain,
      retrievability: item.retrievability,
    }));

  const ratingsSummary: TodayCueRatingsSummary = {
    revealed: profile.revealed,
    prescribedGradedCount: profile.prescribedGradedCount,
    calibrationTarget: profile.calibrationTarget,
    globalMu: profile.globalMu,
    strongestDomains,
    weakestDomains,
    dueConcepts,
    timeCalibration: profile.complexityCalibration.time.formatted,
    spaceCalibration: profile.complexityCalibration.space.formatted,
  };

  const activeMemories = memories
    .filter((m) => m.status === "active")
    .slice(0, 12)
    .map((m) => ({ id: m.id, text: m.text }));

  const recentAttempts = attemptList
    .filter((a) => !a.demonstration && a.phase === "review")
    .slice(0, 5)
    .map((a) => ({
      id: a.id,
      title: a.title,
      slug: a.slug,
      difficulty: a.difficulty,
      language: a.language ?? "java",
      verdict: a.verdict ?? null,
      createdAt: a.createdAt,
    }));

  const continuation = recommend(historyAttempts);

  return {
    choice,
    prefs,
    prev,
    continuation,
    currentIntent,
    ratingsSummary,
    activeMemories,
    recentAttempts,
  };
}

export async function getTodayChat(
  db: AttemptStore,
  dayKey: string,
): Promise<TodayChatResponse> {
  const validDay = dayKeySchema.parse(dayKey);
  return {
    dayKey: validDay,
    messages: await db.todayChat.listByDay(validDay),
  };
}

/** An unfinished session blocks a new problem, so buttons that ask for one would only fail. */
function usableActions(actions: TodayQuickAction[], unfinished: boolean) {
  return unfinished
    ? actions.filter((a) => a.kind !== "override" && a.kind !== "another-problem")
    : actions;
}

function buildCurrentChallengeSnapshot(
  prev: Awaited<ReturnType<typeof savedPrescription>>,
): TodayChallengeSnapshot | undefined {
  return prev
    ? {
        id: prev.id,
        title: prev.title,
        slug: prev.slug,
        difficulty: prev.difficulty,
        minutes: prev.minutes,
        kind: prev.kind,
      }
    : undefined;
}

export async function openTodayChat(
  db: AttemptStore,
  input: {
    dayKey: string;
    language?: LanguageId;
    isPremium?: boolean;
    timeOfDay?: TimeOfDay;
  },
  deps?: TodayCueDeps,
): Promise<TodayChatResponse> {
  const validDay = dayKeySchema.parse(input.dayKey);
  const existing = await db.todayChat.listByDay(validDay);
  if (existing.length > 0) {
    return { dayKey: validDay, messages: existing };
  }

  let byDay = inFlightOpenings.get(db);
  if (!byDay) {
    byDay = new Map();
    inFlightOpenings.set(db, byDay);
  }
  const active = byDay.get(validDay);
  if (active) {
    return active;
  }

  const language: LanguageId = input.language ?? "java";
  const isPremium = Boolean(input.isPremium);
  const task = (async (): Promise<TodayChatResponse> => {
    const rechecked = await db.todayChat.listByDay(validDay);
    if (rechecked.length > 0) {
      return { dayKey: validDay, messages: rechecked };
    }

    const context = await buildLearnerTodayContext(db, language, isPremium);
    const result = await runTodayCue(
      {
        mode: "opening",
        timeOfDay: input.timeOfDay,
        continuation: context.continuation
          ? {
              title: context.continuation.title,
              slug: context.continuation.slug,
              reason: context.continuation.reason,
              gateReason: context.continuation.gateReason ?? "active-coaching",
            }
          : null,
        message: "",
        language,
        choice: context.choice,
        currentIntent: context.currentIntent,
        currentPreferences: context.prefs,
        currentProblemSlug: context.prev?.slug,
        currentPrescription: context.prev
          ? {
              title: context.prev.title,
              slug: context.prev.slug,
              difficulty: context.prev.difficulty,
              minutes: context.prev.minutes,
              kind: context.prev.kind,
              targetFacet: context.prev.intent?.targetFacet,
              targetDomain: context.prev.intent?.targetDomain,
              spoilerRevealed: Boolean(context.prev.selectionSpoilerRevealed),
            }
          : undefined,
        ratingsSummary: context.ratingsSummary,
        activeMemories: context.activeMemories,
        recentAttempts: context.recentAttempts,
        history: [],
      },
      deps,
    );

    const blocks: TodayChatBlock[] = [];
    const hasRatingSnapshot = Boolean(result.surfaces.showRatingSnapshot);
    if (
      result.surfaces.showChallenge ||
      Boolean(context.continuation) ||
      !hasRatingSnapshot
    ) {
      const snapshot = buildCurrentChallengeSnapshot(context.prev);
      blocks.push({
        type: "challenge",
        mode: "current",
        ...(snapshot ? { snapshot } : {}),
      });
    }

    if (result.surfaces.showRatingSnapshot) {
      blocks.push({
        type: "rating-snapshot",
        focus: result.surfaces.showRatingSnapshot,
        ...(result.surfaces.highlightDomains?.length
          ? { highlightDomains: result.surfaces.highlightDomains }
          : {}),
      });
    }

    const actions = usableActions(
      result.surfaces.quickActions,
      Boolean(context.continuation),
    );
    if (actions.length > 0) {
      blocks.push({ type: "action-row", actions });
    }

    const finalCheck = await db.todayChat.listByDay(validDay);
    if (finalCheck.length > 0) {
      return { dayKey: validDay, messages: finalCheck };
    }

    const assistantMessage = await db.todayChat.append({
      dayKey: validDay,
      role: "assistant",
      text: result.reply,
      blocks,
      meta: {
        opening: true,
        ...(result.spoilerLeaked ? { spoilerLeaked: true } : {}),
        ...(result.rewritten ? { rewritten: true } : {}),
      },
    });

    return {
      dayKey: validDay,
      assistantMessage,
      messages: await db.todayChat.listByDay(validDay),
    };
  })().finally(() => {
    byDay?.delete(validDay);
  });

  byDay.set(validDay, task);
  return task;
}

export async function sendTodayChatMessage(
  db: AttemptStore,
  input: {
    dayKey: string;
    message: string;
    language?: LanguageId;
    isPremium?: boolean;
  },
  deps?: TodayCueDeps & {
    skipPrescriptionSearch?: boolean;
  },
): Promise<TodayChatResponse> {
  const validDay = dayKeySchema.parse(input.dayKey);
  const language: LanguageId = input.language ?? "java";
  const isPremium = Boolean(input.isPremium);

  const priorMessages = await db.todayChat.listByDay(validDay);
  const history = priorMessages.slice(-10).map((m) => ({
    role: m.role,
    text: m.text,
  }));

  const context = await buildLearnerTodayContext(db, language, isPremium);
  const result = await runTodayCue(
    {
      mode: "reply",
      continuation: context.continuation
        ? {
            title: context.continuation.title,
            slug: context.continuation.slug,
            reason: context.continuation.reason,
            gateReason: context.continuation.gateReason ?? "active-coaching",
          }
        : null,
      message: input.message.trim(),
      language,
      choice: context.choice,
      currentIntent: context.currentIntent,
      currentPreferences: context.prefs,
      currentProblemSlug: context.prev?.slug,
      currentPrescription: context.prev
        ? {
            title: context.prev.title,
            slug: context.prev.slug,
            difficulty: context.prev.difficulty,
            minutes: context.prev.minutes,
            kind: context.prev.kind,
            targetFacet: context.prev.intent?.targetFacet,
            targetDomain: context.prev.intent?.targetDomain,
            spoilerRevealed: Boolean(context.prev.selectionSpoilerRevealed),
          }
        : undefined,
      ratingsSummary: context.ratingsSummary,
      activeMemories: context.activeMemories,
      recentAttempts: context.recentAttempts,
      history,
    },
    deps,
  );

  const blocks: TodayChatBlock[] = [];
  let prescriptionStatus: TodayChatResponse["prescriptionStatus"];
  // The reply may promise a change that an unfinished session does not allow.
  const refused = Boolean(context.continuation && result.override);

  if (result.override && !refused) {
    if (!deps?.skipPrescriptionSearch) {
      prescriptionStatus = await startPrescription(
        db,
        false,
        { isPremium, override: result.override },
        language,
      );
    }
    blocks.push({
      type: "challenge",
      mode: "updated",
    });
  } else if (refused || result.surfaces.showChallenge) {
    const snapshot = buildCurrentChallengeSnapshot(context.prev);
    blocks.push({
      type: "challenge",
      mode: "current",
      ...(snapshot ? { snapshot } : {}),
    });
  }

  if (result.surfaces.showRatingSnapshot) {
    blocks.push({
      type: "rating-snapshot",
      focus: result.surfaces.showRatingSnapshot,
      ...(result.surfaces.highlightDomains?.length
        ? { highlightDomains: result.surfaces.highlightDomains }
        : {}),
    });
  }

  if (result.proposedPreference) {
    const mergedPrefs: DirectorPreferences = {
      focusDomains: result.proposedPreference.focusDomains ?? context.prefs.focusDomains,
      mutedDomains: result.proposedPreference.mutedDomains ?? context.prefs.mutedDomains,
      maxMinutes: result.proposedPreference.maxMinutes ?? context.prefs.maxMinutes,
    };
    validateDirectorPreferences(mergedPrefs);
    blocks.push({
      type: "preference-proposal",
      proposalId: randomUUID(),
      summary: result.proposedPreference.summary,
      status: "pending",
      ...(result.proposedPreference.focusDomains
        ? { focusDomains: result.proposedPreference.focusDomains }
        : {}),
      ...(result.proposedPreference.mutedDomains
        ? { mutedDomains: result.proposedPreference.mutedDomains }
        : {}),
      ...(result.proposedPreference.maxMinutes !== undefined
        ? { maxMinutes: result.proposedPreference.maxMinutes }
        : {}),
      ...(result.proposedPreference.freeTextPreference
        ? { freeTextPreference: result.proposedPreference.freeTextPreference }
        : {}),
    });
  }

  const actions = usableActions(
    result.surfaces.quickActions,
    Boolean(context.continuation),
  );
  if (actions.length > 0) {
    blocks.push({ type: "action-row", actions });
  }

  // Both are saved or neither is, so a failed turn can be sent again without a duplicate.
  const { userMessage, assistantMessage } = await db.transaction(async () => ({
    userMessage: await db.todayChat.append({
      dayKey: validDay,
      role: "user",
      text: input.message.trim(),
      blocks: [],
    }),
    assistantMessage: await db.todayChat.append({
      dayKey: validDay,
      role: "assistant",
      text: refused
        ? "You still have an unfinished session. Finish it from the card below, and then I can find you a different problem."
        : result.reply,
      blocks,
      meta: {
        ...(result.spoilerLeaked ? { spoilerLeaked: true } : {}),
        ...(result.rewritten ? { rewritten: true } : {}),
        ...(result.override && !refused ? { overrideApplied: true } : {}),
      },
    }),
  }));

  return {
    dayKey: validDay,
    userMessage,
    assistantMessage,
    messages: await db.todayChat.listByDay(validDay),
    ...(prescriptionStatus ? { prescriptionStatus } : {}),
  };
}

export async function resolveTodayChatPreference(
  db: AttemptStore,
  input: {
    dayKey: string;
    messageId: string;
    proposalId: string;
    decision: "apply" | "dismiss";
  },
): Promise<TodayChatResponse & { ratings?: Awaited<ReturnType<typeof buildRatingProfile>> }> {
  const validDay = dayKeySchema.parse(input.dayKey);
  const messages = await db.todayChat.listByDay(validDay);
  const targetMessage = messages.find((m) => m.id === input.messageId);
  if (!targetMessage) {
    return { dayKey: validDay, messages };
  }

  const targetBlock = targetMessage.blocks.find(
    (b): b is Extract<TodayChatBlock, { type: "preference-proposal" }> =>
      b.type === "preference-proposal" && b.proposalId === input.proposalId,
  );
  if (!targetBlock || targetBlock.status !== "pending") {
    return { dayKey: validDay, messages };
  }

  if (input.decision === "apply") {
    const hasDirectorUpdate =
      targetBlock.focusDomains !== undefined ||
      targetBlock.mutedDomains !== undefined ||
      targetBlock.maxMinutes !== undefined;
    if (hasDirectorUpdate) {
      const currentPrefs = await db.ratings.getPreferences();
      await db.ratings.setPreferences({
        focusDomains: targetBlock.focusDomains ?? currentPrefs.focusDomains,
        mutedDomains: targetBlock.mutedDomains ?? currentPrefs.mutedDomains,
        maxMinutes: targetBlock.maxMinutes ?? currentPrefs.maxMinutes,
      });
    }
    if (targetBlock.freeTextPreference) {
      await db.memory.add({
        text: targetBlock.freeTextPreference,
        scope: "planning",
      });
    }
  }

  const updatedBlocks: TodayChatBlock[] = targetMessage.blocks.map((block) =>
    block.type === "preference-proposal" && block.proposalId === input.proposalId
      ? {
          ...block,
          status: input.decision === "apply" ? "applied" : "dismissed",
        }
      : block,
  );

  await db.todayChat.updateBlocks(validDay, targetMessage.id, updatedBlocks);

  return {
    dayKey: validDay,
    messages: await db.todayChat.listByDay(validDay),
    ...(input.decision === "apply" ? { ratings: await buildRatingProfile(db) } : {}),
  };
}

export async function resetTodayChat(
  db: AttemptStore,
  dayKey: string,
): Promise<TodayChatResponse> {
  const validDay = dayKeySchema.parse(dayKey);
  await db.todayChat.clearDay(validDay);
  return { dayKey: validDay, messages: [] };
}
