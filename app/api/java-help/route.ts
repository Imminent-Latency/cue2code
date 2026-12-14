import { traced } from "@/lib/agent-traces";
import { z } from "zod";
import { store } from "@/lib/store";
import { answerJavaReference } from "@/lib/agents";
import {
  askJavaHelp,
  deliverJavaHelp,
  markPendingJavaHelpStopped,
} from "@/lib/java-help-service";
import { publicJavaHelp } from "@/lib/java-help";
import { failure, json, localRequest } from "@/lib/http";
import { editorContextSchema } from "@/lib/editor-context";
import { attemptLanguage } from "@/lib/languages";
import { problemSchema } from "@/lib/validation";
import {
  cancelAndWait,
  javaHelpRunKey,
  registerActiveRun,
  withAbortSignal,
} from "@/lib/agent-abort";
export const runtime = "nodejs";
export const maxDuration = 300;
const shared = globalThis as typeof globalThis & {
  duoReferenceLocks?: Set<string>;
};
const locks = (shared.duoReferenceLocks ??= new Set<string>());
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const id = z.string().uuid().parse(new URL(req.url).searchParams.get("id"));
    return json({ help: publicJavaHelp(await (await store(id)).get(id)) });
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  let locked = "";
  let activeRun: ReturnType<typeof registerActiveRun> | undefined;
  try {
    await localRequest(req);
    const body = z
      .discriminatedUnion("action", [
        z.object({
          action: z.enum(["ask", "deliver"]),
          attemptId: z.string().uuid(),
          id: z.string().uuid(),
          threadId: z.string().min(1).max(120).optional(),
          seq: z.number().int().positive(),
          question: z.string().trim().min(1).max(5000).optional(),
          editor: editorContextSchema.optional(),
          problemSnapshot: problemSchema.optional(),
        }),
        z.object({
          action: z.literal("stop"),
          attemptId: z.string().uuid(),
        }),
      ])
      .parse(await req.json());
    await localRequest(req);
    const db = await store(body.attemptId);
    if (body.action === "stop") {
      const stopped = await cancelAndWait(javaHelpRunKey(body.attemptId), 5000);
      if (!locks.has(body.attemptId)) {
        await markPendingJavaHelpStopped(db, body.attemptId);
      }
      return json({
        ok: true,
        stopped,
        help: publicJavaHelp(await db.get(body.attemptId)),
      });
    }
    if (body.action === "deliver")
      await deliverJavaHelp(db, body.attemptId, body.id, body.seq);
    else {
      if (!body.question) throw new Error("Enter a question for Promptbook.");
      if (locks.has(body.attemptId))
        throw new Error(
          "A Promptbook reply is already running. Your question is saved.",
        );
      locks.add(body.attemptId);
      locked = body.attemptId;
      activeRun = registerActiveRun(javaHelpRunKey(body.attemptId));
      const initialAttempt = await db.get(body.attemptId);
      await withAbortSignal(activeRun.controller.signal, () =>
        traced(
          {
            role: "java help",
            subjectId: body.id,
            kind: "workflow",
            attemptId: body.attemptId,
            mode:
              db.memory.sandbox || initialAttempt.demonstration
                ? "test"
                : "practice",
          },
          async (trace) => {
            trace.event("workflow.input", {
              action: body.action,
              attemptId: body.attemptId,
              id: body.id,
              seq: body.seq,
              ...(body.threadId ? { threadId: body.threadId } : {}),
              questionLength: body.question?.length ?? 0,
              hasProblemSnapshot: Boolean(body.problemSnapshot),
            });
            const attempt = await db.get(body.attemptId);
            const lang = attemptLanguage(attempt);
            await askJavaHelp(
              db,
              body.attemptId,
              {
                id: body.id,
                threadId: body.threadId,
                seq: body.seq,
                question: body.question!,
                editor: body.editor,
              },
              (question, history, editor) =>
                answerJavaReference(question, history, editor, undefined, lang),
            );
            trace.event("workflow.saved", {
              attemptId: body.attemptId,
              messageId: body.id,
            });
          },
        ),
      );
    }
    return json({
      help: publicJavaHelp(await db.get(body.attemptId)),
    });
  } catch (e) {
    return failure(e);
  } finally {
    if (locked) locks.delete(locked);
    activeRun?.release();
  }
}
