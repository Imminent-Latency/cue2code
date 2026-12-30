import { database, hasSandboxDatabase } from "@/lib/store";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { getCapabilities, getPlatformContext } from "@/lib/platform";
import { problemSchema } from "@/lib/validation";
import { recommend } from "@/lib/recommendation";
import { latestCoaching } from "@/lib/coaching";
import { latestReflection } from "@/lib/reflection";
import { sandboxMode } from "@/lib/practice-storage.mjs";
import { demoProblem } from "@/lib/demo";
import { canonicalDemoProblem } from "@/lib/problem-content";
import { languageIdSchema } from "@/lib/languages";
import { listProfiles, resolveProfileLanguage } from "@/lib/profiles";
import { buildRatingProfile } from "@/lib/rating-profile";
import { buildPracticeInsights } from "@/lib/practice-metrics";
import {
  listSavedPrescriptionsById,
  prescriptionContextKeyForIntent,
} from "@/lib/prescription";
import { calibrationOvertimeMs } from "@/lib/assessment-time";
import {
  isManualTimeboxRated,
  isRatingRevealed,
  nextAssessmentGate,
  resolveLaunchPrescription,
} from "@/lib/skill-ratings";
import { z } from "zod";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const practice = await database();
    const history = await practice.history();
    const sandbox = sandboxMode() || !await hasSandboxDatabase() ? [] : await (await database("sandbox")).list();
    const attempts = [...(await practice.list()), ...sandbox].sort(
      (a, b) => b.createdAt - a.createdAt,
    );
    const defaultLanguage = await resolveProfileLanguage(practice);
    const { evalSuite, localSnapshots } = getCapabilities();
    return json({
      attempts,
      sandboxMode: sandboxMode(),
      aiConfiguration: getPlatformContext()?.aiConfiguration,
      capabilities: { evalSuite, localSnapshots },
      defaultLanguage,
      profiles: await listProfiles(),
      importedHistory: await practice.imported(),
      recommendation: recommend(history),
      ratings: await buildRatingProfile(practice, Date.now(), history),
      insights: buildPracticeInsights(history),
      skills: history.flatMap(
        (a) =>
          (
            a.evaluations.findLast((ev) => Boolean(ev.strengths?.length)) ??
            a.evaluations.at(-1)
          )?.strengths.map((s) => ({
            ...s,
            attemptId: a.id,
            date: a.createdAt,
            kind: s.learnerEvidence?.length
              ? "explained in reflection"
              : "observed",
          })) ?? [],
      ),
      followups: history
        .filter((a) => a.followup?.outcome || a.learningExit)
        .map((a) => ({
          skill:
            (
              (a.followup?.evaluationRevision !== undefined
                ? a.evaluations[a.followup.evaluationRevision]
                : a.evaluations.findLast((ev) => Boolean(ev.exercise?.skill?.trim()))) ??
              a.evaluations.at(-1)
            )?.exercise?.skill || a.problem.title,
          outcome: a.followup?.outcome,
          hasResponse: Boolean(a.followup),
          hasReflectionResponse: Boolean(
            a.reflection?.messages?.some((m) => m.role === "user"),
          ),
          understanding: latestCoaching(a)?.understanding,
          reflectionStatus: latestReflection(a)?.status,
          reflectionCoveredChecks: latestReflection(a)?.checks
            ? Object.values(latestReflection(a)!.checks!).filter((c) =>
                ["explained", "inferred"].includes(c.status),
              ).length
            : undefined,
          reflectionExplainedChecks: latestReflection(a)?.checks
            ? Object.values(latestReflection(a)!.checks!).filter(
                (c) => c.status === "explained",
              ).length
            : undefined,
          learningExit: a.learningExit,
          date: a.followup?.answeredAt ?? a.learningExit?.at,
          attemptId: a.id,
        })),
      serverTime: Date.now(),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = z
      .object({
        problem: problemSchema,
        budgetMs: z.number().int().min(60000).max(5400000),
        demonstration: z.boolean().default(false),
        language: languageIdSchema.optional(),
        prescriptionId: z.string().uuid().optional(),
        selectionSpoilerRevealed: z.boolean().optional(),
        /** Whether the start dialog said work can continue past the target. */
        overtimeShown: z.boolean().optional(),
        isPremium: z.boolean().default(false),
      })
      .parse(await req.json());
    await localRequest(req);
    const demonstration =
      sandboxMode() ||
      body.demonstration ||
      body.problem.titleSlug === demoProblem.titleSlug;
    const target = await database(demonstration ? "sandbox" : "practice");
    const effectiveLanguage =
      body.language ?? (await resolveProfileLanguage(target));
    if (!demonstration) {
      const gate = nextAssessmentGate(await target.history());
      if (!gate.allowed) {
        throw new Error(
          gate.message ??
            "Finish your current session before starting another.",
        );
      }
    } else if (
      (await target.list()).some((a) => a.phase === "active" || a.phase === "paused")
    ) {
      throw new Error(
        "Resume or finish your existing assessment before starting another.",
      );
    }
    if (body.problem.locked)
      throw new Error("This problem is unavailable to your connected account.");

    const isDemoLaunch = body.problem.titleSlug === demoProblem.titleSlug;
    let problemToCreate = isDemoLaunch
      ? canonicalDemoProblem()
      : (() => {
          // Strip unverified client supportCode unless supplied by a saved prescription.
          const { supportCode: _ignoredSupport, ...rest } = body.problem;
          return rest;
        })();
    let launchMeta: Parameters<typeof target.create>[5] | undefined;
    if (body.prescriptionId && !demonstration && !isDemoLaunch) {
      const savedById = await listSavedPrescriptionsById(target);
      const existingRec = savedById.get(body.prescriptionId);
      const currentKey = existingRec
        ? await prescriptionContextKeyForIntent(
            target,
            existingRec.intent,
            effectiveLanguage,
            body.isPremium,
            existingRec.skippedSlugs,
          )
        : "";
      const resolution = resolveLaunchPrescription({
        suppliedId: body.prescriptionId,
        savedById,
        currentContextKey: currentKey,
        slug: body.problem.titleSlug,
        language: effectiveLanguage,
        now: Date.now(),
      });
      if (resolution.mode === "conflict") {
        throw httpError(resolution.error, 409);
      }
      if (
        resolution.mode === "prescribed" ||
        resolution.mode === "prescribed-stale-honored"
      ) {
        const prescribedSupport = savedById.get(resolution.record.id)?.raw
          .supportCode;
        if (prescribedSupport) {
          problemToCreate = {
            ...problemToCreate,
            supportCode: prescribedSupport,
          };
        }
        const chosenMinutes = Math.round(body.budgetMs / 60_000);
        const prescribedMinutes = resolution.record.minutes ?? chosenMinutes;
        const rated = isManualTimeboxRated(prescribedMinutes, chosenMinutes);
        const overtimeMs = rated
          ? calibrationOvertimeMs({
              rated,
              revealed: isRatingRevealed(await target.ratings.replayState()),
              targetMs: body.budgetMs,
              maxMinutes: (await target.ratings.getPreferences()).maxMinutes,
            })
          : 0;
        // A grade or a preference saved since the dialog opened can change this.
        if (
          body.overtimeShown !== undefined &&
          body.overtimeShown !== overtimeMs > 0
        ) {
          throw httpError(
            "The time limit for this session changed. Check it, then start again.",
            409,
          );
        }
        launchMeta = {
          prescriptionId: resolution.record.id,
          intent: resolution.intent,
          difficultyScore: resolution.record.difficultyScore,
          difficultyModifier: resolution.record.difficultyModifier,
          standardMinutes: resolution.record.standardMinutes,
          prescribedMinutes,
          selectionSpoilerRevealed: Boolean(
            body.selectionSpoilerRevealed ||
              resolution.record.selectionSpoilerRevealed,
          ),
          rated,
          ...(overtimeMs > 0 ? { overtimeMs } : {}),
        };
      }
    }

    return json({
      attempt: await target.create(
        problemToCreate,
        body.budgetMs,
        demonstration,
        undefined,
        effectiveLanguage,
        launchMeta,
      ),
      serverTime: Date.now(),
    });
  } catch (e) {
    return failure(e);
  }
}
