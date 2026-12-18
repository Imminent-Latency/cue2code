import { getPlatformContext } from "@/lib/platform/context";
import { traced, tracedRoot } from "@/lib/agent-traces";
import {
  agent,
  coach,
  evaluate,
  prepareQuestionReview,
  reflect,
} from "@/lib/agents";
import {
  cancelBackgroundDebrief,
  continueReflection,
  discardPendingReflectionMessage,
  prepareReflectionReview,
  scheduleBackgroundDebrief,
  shouldWarmupDebrief,
  synthesizeAttemptDebrief,
  waitForInFlightDebrief,
} from "@/lib/reflection-service";
import { resolveBackgroundSettings, summarizeProviderExpectation } from "@/lib/agent-settings";
import { readAgentSettings } from "@/lib/agent-settings-store";
import { collectEvalModelHints } from "@/lib/eval-model-hints";
import { needsReflectionIntake } from "@/lib/reflection-intake";
import { isDebriefReady, replayFocusSchema } from "@/lib/reflection";
import {
  buildRevisitHistoryForAgent,
  loadRevisitAncestors,
} from "@/lib/revisit-chain";
import {
  continueCoaching,
  discardPendingCoachingMessage,
} from "@/lib/coaching-service";
import {
  agentRunKey,
  cancelAndWait,
  registerActiveRun,
  throwIfAborted,
  withAbortSignal,
} from "@/lib/agent-abort";
import { store } from "@/lib/store";
import { localRequest, json, failure } from "@/lib/http";
import { z } from "zod";
import { editorContextSchema } from "@/lib/editor-context";
import { hasProblemTextOverlap, hydrateTransientProblem } from "@/lib/problem-content";
import { problemSchema } from "@/lib/validation";
import type { Attempt } from "@/lib/types";
export const runtime = "nodejs";
export const maxDuration = 900;
const globalLocks = globalThis as typeof globalThis & {
  duoAgentLocks?: Set<string>;
};
const locks = (globalLocks.duoAgentLocks ??= new Set<string>());
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const policy = getPlatformContext()?.aiConfiguration;
    if (policy?.mode === "managed") return json({ signedIn: policy.available, provider: policy.label });
    const status = await agent().status();
    if (Array.isArray(status.providers) && status.providers.length > 0) {
      const hints = collectEvalModelHints();
      return json({
        ...status,
        providers: status.providers.map((p) => {
          const exp = summarizeProviderExpectation(p.id, p.name, hints);
          return exp ? { ...p, expectedSummary: exp.compactText } : p;
        }),
      });
    }
    return json(status);
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  let key = "";
  let owned = false;
  let activeRun: ReturnType<typeof registerActiveRun> | undefined;
  try {
    await localRequest(req);
    const body = z
      .object({
        action: z.enum(["login", "evaluate", "debrief", "coach", "reflect", "prepare", "stop"]),
        id: z.string().uuid().optional(),
        problemSnapshot: problemSchema.optional(),
        discardPending: z.boolean().optional(),
        messageId: z.string().uuid().optional(),
        scope: z.enum(["reflection", "coaching"]).optional(),
        message:
          z
            .object({
              id: z.string().uuid(),
              text: z.string().trim().min(1).max(20000),
              focus: replayFocusSchema.optional(),
              editor: editorContextSchema.optional(),
            })
            .optional(),
      })
      .parse(await req.json());
    await localRequest(req);
    if (body.action === "login") return json(await agent().login());
    if (!body.id) throw new Error("Choose an attempt first.");
    if (body.action === "stop") {
      const stopped = await cancelAndWait(agentRunKey(body.id), 5000);
      cancelBackgroundDebrief(body.id);
      agent().interruptAttemptBackground(body.id);
      let discarded: unknown = null;
      if (body.discardPending !== false && !locks.has(body.id)) {
        const db = await store(body.id);
        const a = await db.get(body.id);
        const scope =
          body.scope ?? (a.phase === "learn" ? "coaching" : "reflection");
        discarded =
          scope === "coaching"
            ? await discardPendingCoachingMessage(
                db,
                body.id,
                body.messageId,
              )
            : await discardPendingReflectionMessage(
                db,
                body.id,
                body.messageId,
              );
      }
      return json({ ok: true, stopped, discarded });
    }
    key = body.id;
    if (locks.has(key))
      throw new Error("A review is already running for this attempt.");
    locks.add(key);
    owned = true;
    activeRun = registerActiveRun(agentRunKey(key));
    const db = await store(body.id!);
    let a = await db.get(body.id!);
    if (!["review", "learn", "complete"].includes(a.phase) || !a.sealed)
      throw new Error("Finish and save the independent assessment first.");
    const withSnapshot = (attempt: Attempt): Attempt =>
      body.problemSnapshot
        ? {
            ...attempt,
            problem: hydrateTransientProblem(
              attempt.problem,
              body.problemSnapshot,
            ),
          }
        : attempt;
    await withAbortSignal(activeRun.controller.signal, () =>
      traced(
        {
          role: body.action,
          kind: "workflow",
          attemptId: a.id,
          mode:
            a.demonstration || db.memory.sandbox
              ? "test"
              : "practice",
        },
        async (trace) => {
          trace.event("workflow.input", {
            action: body.action,
            id: body.id,
            hasProblemSnapshot: Boolean(body.problemSnapshot),
            hasMessage: Boolean(body.message),
            ...(body.message?.focus ? { focus: body.message.focus } : {}),
            ...(body.scope ? { scope: body.scope } : {}),
          });
          if (body.action === "reflect" || body.action === "prepare") {
            if (a.jobs.some((j) => ["judging", "sending"].includes(j.state)))
              throw new Error(
                "Waiting for the pending judge result before reflection.",
              );
            if (body.action === "prepare") {
              const bg = resolveBackgroundSettings(readAgentSettings());
              if (bg.preIntakeReview) {
                await prepareReflectionReview(
                  db,
                  body.id!,
                  async (a, saveReview) => {
                    const revisitHistory = a.revisitOf
                      ? buildRevisitHistoryForAgent(
                          await loadRevisitAncestors(db, a),
                          a,
                        )
                      : undefined;
                    return prepareQuestionReview(
                      withSnapshot(a),
                      undefined,
                      saveReview,
                      undefined,
                      revisitHistory,
                    );
                  },
                );
              }
            } else {
              if (needsReflectionIntake(a))
                throw new Error(
                  "Answer the three reflection questions before starting the conversation.",
                );
              const bg = resolveBackgroundSettings(readAgentSettings());
              if (
                a.reflection?.intake &&
                bg.preIntakeReview &&
                !a.reflection.analysis &&
                !a.reflection.preparedReviewAt
              )
                throw new Error(
                  "Cue is still preparing your recording. Your answers are saved.",
                );
              cancelBackgroundDebrief(body.id!);
              await continueReflection(
                db,
                body.id!,
                async (a, saveReview, onAuditFailed) => {
                  const revisitHistory = a.revisitOf
                    ? buildRevisitHistoryForAgent(
                        await loadRevisitAncestors(db, a),
                        a,
                      )
                    : undefined;
                  return reflect(
                    withSnapshot(a),
                    undefined,
                    "conversation",
                    db.memory,
                    saveReview,
                    undefined,
                    onAuditFailed,
                    revisitHistory ? { revisitHistory } : undefined,
                  );
                },
                body.message,
              );
              const updatedAttempt = await db.get(body.id!);
              if (shouldWarmupDebrief(updatedAttempt)) {
                scheduleBackgroundDebrief(
                  db,
                  body.id!,
                  (attempt) =>
                    tracedRoot(
                      {
                        role: "debrief",
                        kind: "workflow",
                        attemptId: updatedAttempt.id,
                        mode:
                          updatedAttempt.demonstration ||
                          db.memory.sandbox
                            ? "test"
                            : "practice",
                      },
                      async (bgTrace) => {
                        bgTrace.event("workflow.input", {
                          action: "debrief",
                          id: body.id!,
                          trigger: "background-warmup",
                        });
                        const res = await evaluate(
                          withSnapshot(attempt),
                          db.memory,
                        );
                        bgTrace.event("workflow.saved", {
                          attemptId: attempt.id,
                          action: "debrief",
                        });
                        return res;
                      },
                    ),
                );
              }
            }
          } else if (body.action === "evaluate" || body.action === "debrief") {
            if (
              a.jobs.some((j) => j.state === "judging" || j.state === "sending")
            )
              throw new Error(
                "Wait for the pending judge result before generating feedback.",
              );
            await waitForInFlightDebrief(body.id!);
            throwIfAborted();
            const current = await db.get(body.id!);
            if (!isDebriefReady(current.evaluations.at(-1))) {
              await synthesizeAttemptDebrief(
                db,
                body.id!,
                (attempt) => evaluate(withSnapshot(attempt), db.memory),
              );
            }
          } else {
            await continueCoaching(
              db,
              body.id!,
              {
                coach: (a) => coach(withSnapshot(a), db.memory),
              },
              body.message,
            );
          }
          trace.event("workflow.saved", { attemptId: a.id, action: body.action });
          const metricHook = getPlatformContext()?.observeSanitizationMetric;
          if (metricHook && body.problemSnapshot?.content) {
            const finalAttempt = await db.get(a.id).catch(() => undefined);
            const texts: string[] = [];
            for (const msg of finalAttempt?.reflection?.messages ?? []) {
              if (msg.role === "assistant" && msg.text) texts.push(msg.text);
            }
            const latestEval = finalAttempt?.evaluations?.at(-1);
            if (latestEval?.summary) texts.push(latestEval.summary);
            const hit = texts.some((t) =>
              hasProblemTextOverlap(
                t,
                body.problemSnapshot!.content,
                body.problemSnapshot!.exampleInputs?.raw,
              ),
            );
            metricHook({ kind: "model.echo.overlap", hit });
          }
        },
      ),
    );
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  } finally {
    if (owned) locks.delete(key);
    activeRun?.release();
  }
}
