import { z } from "zod";
import { createHash, randomUUID } from "node:crypto";
import { store } from "@/lib/store";
import { json, failure, localRequest } from "@/lib/http";
import { eventSchema, jobSchema } from "@/lib/validation";
import { candidateMoments, replay } from "@/lib/recording";
import type { Attempt } from "@/lib/types";
import {
  cancelBackgroundDebrief,
  deferReflection,
  saveReflectionIntake,
  skipReflectionCheckIn,
} from "@/lib/reflection-service";
import { publicJavaHelp } from "@/lib/java-help";
import { submitVerdictWaitMs } from "@/lib/assessment-completion";
import { kickoffBackgroundRatingDrain } from "@/lib/rating-worker";
import { reflectionReady } from "@/lib/reflection";
import { computeRedoPlan, computeRevisitPlan } from "@/lib/revisit-clock";
import {
  loadRevisitAncestors,
  resolveAttemptChainRootId,
} from "@/lib/revisit-chain";
import { nextAssessmentGate } from "@/lib/skill-ratings";
import { resolveBackgroundSettings } from "@/lib/agent-settings";
import { readAgentSettings } from "@/lib/agent-settings-store";
import { agent, scheduleBackgroundSolvingCheck } from "@/lib/agents";
import { agentRunKey, cancelActiveRun } from "@/lib/agent-abort";

function publicAttempt(a: Attempt) {
  const bg = resolveBackgroundSettings(readAgentSettings());
  const ready = Boolean(
    a.reflection?.analysis ||
      a.reflection?.preparedReviewAt ||
      !bg.preIntakeReview,
  );
  return {
    ...a,
    solvingChunks: ["active", "paused"].includes(a.phase)
      ? undefined
      : a.solvingChunks,
    javaHelp: publicJavaHelp(a),
    reflection:
      a.reflection || (a.phase === "review" && !bg.preIntakeReview)
        ? {
            messages: [],
            ...a.reflection,
            analysis: undefined,
            questionReview: undefined,
            preparedReviewAt: undefined,
            analysisReady: ready,
          }
        : undefined,
    evaluations: a.evaluations.map((e) => ({
      ...e,
      exercise: { ...e.exercise, rubric: undefined },
    })),
  };
}
export const runtime = "nodejs";
type Context = { params: Promise<{ id: string }> };
export async function GET(req: Request, ctx: Context) {
  try {
    await localRequest(req);
    const { id } = await ctx.params;
    const db = await store(id);
    const attempt = await db.get(id);
    const revisitChain = attempt.revisitOf
      ? (await loadRevisitAncestors(db, attempt)).map(publicAttempt)
      : [];
    return json({
      attempt: publicAttempt(attempt),
      ...(revisitChain.length ? { revisitChain } : {}),
      serverTime: Date.now(),
    });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request, ctx: Context) {
  try {
    await localRequest(req);
    const { id } = await ctx.params;
    const raw = await req.json();
    await localRequest(req);
    const { action } = z.object({ action: z.string() }).parse(raw);
    let a: Attempt;
    const db = await store(id);
    if (action === "events") {
      const body = z
        .object({ events: z.array(eventSchema).max(2000) })
        .parse(raw);
      a = await db.append(id, body.events);
      scheduleBackgroundSolvingCheck(db, id);
    } else if (action === "defer-reflection") {
      cancelActiveRun(agentRunKey(id));
      cancelBackgroundDebrief(id);
      agent().interruptAttemptBackground(id);
      a = await deferReflection(db, id);
    } else if (action === "complete") {
      cancelActiveRun(agentRunKey(id));
      cancelBackgroundDebrief(id);
      agent().interruptAttemptBackground(id);
      a = await db.transition(
        id,
        "complete",
        Date.now(),
        z
          .enum(["sufficient", "skipped", "manual"])
          .optional()
          .parse(raw.reason),
      );
    } else if (
      ["pause", "resume", "finish", "seal", "learn", "reflect"].includes(action)
    ) {
      if (action === "finish" || action === "seal")
        agent().interruptAttemptBackground(id);
      a = await db.transition(id, action as "pause");
      if (action === "pause") scheduleBackgroundSolvingCheck(db, id);
    } else if (action === "job") {
      const job = jobSchema.parse(raw.job);
      const sha = createHash("sha256").update(job.source).digest("hex");
      a = await db.update(id, (a) => {
        const existing = a.jobs.find((j) => j.id === job.id);
        if (!existing) {
          if (a.phase !== "active")
            throw new Error("Judge requests must start during the assessment.");
          if (job.seq > a.lastSeq || job.source !== replay(a, job.seq))
            throw new Error("The judge snapshot does not match its recording.");
        } else if (
          existing.source !== job.source ||
          existing.seq !== job.seq ||
          existing.kind !== job.kind ||
          existing.input !== job.input
        )
          throw new Error("A judge request cannot change its original source.");
        if (job.sourceSha256 && job.sourceSha256 !== sha)
          throw new Error(
            "The judge source fingerprint does not match the saved snapshot.",
          );
        const merged = { ...existing, ...job, sourceSha256: sha };
        a.jobs = existing
          ? a.jobs.map((j) => (j.id === job.id ? merged : j))
          : [...a.jobs, merged];
      });
      scheduleBackgroundSolvingCheck(db, id);
      // Check-in may already be done, with the grade waiting for this verdict.
      if (a.sealed && submitVerdictWaitMs(a, Date.now()) === 0)
        kickoffBackgroundRatingDrain(db);
    } else if (action === "record-continuation") {
      const report = z
        .object({
          id: z.string().uuid(),
          date: z.iso.date(),
          minutes: z.number().int().min(1).max(1440).optional(),
          note: z.string().trim().min(1).max(1000).optional(),
        })
        .parse(raw.segment);
      a = await db.recordContinuation(id, report);
    } else if (action === "reflection-intake") {
      const mode = z
        .enum(["continue", "defer", "skip-coaching"])
        .default("continue")
        .parse(raw.mode);
      a = await saveReflectionIntake(db, id, raw.answers, undefined, mode);
    } else if (action === "skip-checkin") {
      const familiarity = z
        .enum(["new", "revisit", "solved"])
        .optional()
        .parse(raw.familiarity);
      a = await skipReflectionCheckIn(db, id, familiarity);
    } else if (action === "exposure") {
      a = await db.setExposure(
        id,
        z.enum(["new", "revisit", "solved"]).parse(raw.exposure),
      );
    } else if (action === "annotate") {
      const note = z
        .object({
          seq: z.number().int().nonnegative(),
          judgement: z.enum(["agree", "correct", "unsure"]),
          comment: z.string().max(3000),
          interpretationVisible: z.boolean(),
        })
        .parse(raw);
      a = await db.update(id, (a) => {
        if (!["review", "learn", "complete"].includes(a.phase))
          throw new Error("Review becomes available after the assessment.");
        if (note.seq > a.lastSeq) throw new Error("Unknown moment");
        a.annotations.push({
          ...note,
          interpretation: (
            a.evaluations.at(-1)?.moments?.length
              ? a.evaluations.at(-1)!.moments
              : candidateMoments(a.events, a)
          ).find((m) => m.seq === note.seq)?.interpretation,
          evaluationRevision: a.evaluations.length - 1,
          id: randomUUID(),
          createdAt: Date.now(),
        });
      });
    } else if (action === "answer") {
      a = await db.update(id, (a) => {
        const evalRevision = a.evaluations.findLastIndex((e) =>
          Boolean(e.exercise?.prompt?.trim()),
        );
        if (a.phase !== "learn" || evalRevision < 0)
          throw new Error("Open the follow-up exercise first.");
        if (a.followup)
          throw new Error("Your first response has already been preserved.");
        const answer = z.string().trim().min(1).max(20000).parse(raw.answer);
        a.followup = {
          answer,
          evaluationRevision: evalRevision,
          answeredAt: Date.now(),
        };
      });
    } else if (action === "coached-code") {
      a = await db.update(id, (a) => {
        if (!a.followup?.feedback)
          throw new Error(
            "Complete the first response before editing with coaching.",
          );
        a.followup.coachedCode = z.string().max(200000).parse(raw.code);
      });
    } else if (action === "start-revisit") {
      const body = z
        .object({
          budgetMs: z.number().int().min(60000).max(5400000).optional(),
          startFrom: z.enum(["last", "starter"]).default("last"),
        })
        .parse(raw);
      const sourceAttempt = await db.get(id);
      if (
        !["review", "learn", "complete"].includes(sourceAttempt.phase) ||
        !sourceAttempt.sealed
      ) {
        throw new Error("Finish the timed assessment before starting a revisit.");
      }
      if (!sourceAttempt.demonstration) {
        const otherHistory = (await db.history()).filter(
          (h) => h.id !== sourceAttempt.id,
        );
        const gate = nextAssessmentGate(otherHistory);
        if (!gate.allowed) {
          throw new Error(
            gate.message ?? "Finish your current session before starting another.",
          );
        }
      } else if (
        (await db.list()).some(
          (x) =>
            x.id !== sourceAttempt.id &&
            (x.phase === "active" || x.phase === "paused"),
        )
      ) {
        throw new Error("Finish your current session before starting another.");
      }
      // Older revisits link only to their parent, so follow the chain to the first attempt.
      const rootAttemptId = resolveAttemptChainRootId(
        sourceAttempt,
        new Map((await db.list()).map((x) => [x.id, x])),
      );
      let redoRoot: Attempt | undefined;
      if (body.startFrom === "starter") {
        redoRoot =
          rootAttemptId === sourceAttempt.id
            ? sourceAttempt
            : await db.get(rootAttemptId).catch(() => undefined);
        // Only the first attempt keeps the starter code. Check before closing the parent.
        if (!redoRoot)
          throw new Error(
            "The first attempt at this problem is no longer saved, so its starter code is unavailable.",
          );
      }
      cancelActiveRun(agentRunKey(id));
      cancelBackgroundDebrief(id);
      agent().interruptAttemptBackground(id);
      const now = Date.now();
      let parent = sourceAttempt;
      if (parent.phase !== "complete") {
        parent = await db.transition(
          id,
          "complete",
          now,
          reflectionReady(parent) ? "sufficient" : "manual",
        );
      }
      let revisit: Attempt;
      if (redoRoot) {
        const redoBudgetMs =
          body.budgetMs ?? computeRedoPlan(redoRoot).budgetMs;
        revisit = await db.create(
          parent.problem,
          redoBudgetMs,
          Boolean(parent.demonstration),
          now,
          parent.language ?? "java",
          {
            rated: false,
            initialSourceOverride: redoRoot.initialSource,
            revisitOf: {
              attemptId: parent.id,
              rootAttemptId,
              startFrom: "starter",
              clockSource: "full",
              remainingMs: redoBudgetMs,
            },
          },
        );
      } else {
        const plan = computeRevisitPlan(parent, now);
        const finalBudgetMs = body.budgetMs ?? plan.budgetMs;
        const priorComplexity = parent.reflection?.intake
          ? {
              timeComplexity: parent.reflection.intake.timeComplexity,
              spaceComplexity: parent.reflection.intake.spaceComplexity,
            }
          : parent.revisitOf?.priorComplexity;
        revisit = await db.create(
          parent.problem,
          finalBudgetMs,
          Boolean(parent.demonstration),
          now,
          parent.language ?? "java",
          {
            rated: false,
            initialSourceOverride: parent.source,
            revisitOf: {
              attemptId: parent.id,
              rootAttemptId,
              startFrom: "last",
              clockSource: plan.clockSource,
              remainingMs: plan.remainingMs,
              ...(plan.direction ? { direction: plan.direction } : {}),
              ...(priorComplexity ? { priorComplexity } : {}),
            },
          },
        );
      }
      return json({
        attempt: publicAttempt(revisit),
        parentAttempt: publicAttempt(parent),
        serverTime: Date.now(),
      });
    } else throw new Error("Unknown action");
    return json({ attempt: publicAttempt(a), serverTime: Date.now() });
  } catch (e) {
    return failure(e);
  }
}
