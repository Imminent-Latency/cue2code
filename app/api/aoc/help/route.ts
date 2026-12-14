import { z } from "zod";
import { traced } from "@/lib/agent-traces";
import { answerJavaReference } from "@/lib/agents";
import {
  aocHelpRunKey,
  cancelAndWait,
  hasActiveRun,
  isAgentInterruptedError,
  registerActiveRun,
  throwIfAborted,
  withAbortSignal,
} from "@/lib/agent-abort";
import { workspaceEditorContextSchema } from "@/lib/editor-context";
import { failure, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { normalizePromptbookThreadId } from "@/lib/promptbook";
import { aocDatabase } from "@/lib/aoc-store";
import { AOC_YEAR, type AocHelpEntry } from "@/lib/aoc-types";
import { normalizeSafeError } from "@/lib/secret-redaction";

export const runtime = "nodejs";
export const maxDuration = 300;

const shared = globalThis as typeof globalThis & {
  duoAocHelpLocks?: Set<number>;
};
const locks = (shared.duoAocHelpLocks ??= new Set<number>());

async function reconcileOrphanedPending(
  store: Awaited<ReturnType<typeof aocDatabase>>,
  day: number,
): Promise<AocHelpEntry[]> {
  const help = await store.getHelp(day, AOC_YEAR);
  if (
    !locks.has(day) &&
    !hasActiveRun(aocHelpRunKey(day)) &&
    help.some((h) => h.state === "pending")
  ) {
    return store.markPendingHelpStopped(
      day,
      AOC_YEAR,
      "Lookup interrupted before it finished.",
    );
  }
  return help;
}

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ask"),
    day: z.number().int().min(1).max(25),
    id: z.string().uuid(),
    threadId: z.string().min(1).max(120).optional(),
    language: languageIdSchema,
    question: z.string().trim().min(1).max(5000),
    editor: workspaceEditorContextSchema.optional(),
    part: z.union([z.literal(1), z.literal(2)]).optional(),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    sessionId: z.string().min(1).max(120).optional(),
    aocProblemSnapshot: z
      .object({
        title: z.string().max(300).optional(),
        part1Html: z.string().max(500_000).optional(),
        part2Html: z.string().max(500_000).optional(),
        examples: z.array(z.unknown()).max(20).optional(),
      })
      .optional(),
  }),
  z.object({
    action: z.literal("stop"),
    day: z.number().int().min(1).max(25),
  }),
  z.object({
    action: z.literal("clear"),
    day: z.number().int().min(1).max(25),
    threadId: z.string().min(1).max(120).optional(),
    sessionId: z.string().min(1).max(120).optional(),
  }),
]);

function isProtectedAocPath(filePath?: string): boolean {
  if (!filePath) return false;
  const norm = filePath.trim().replace(/\\/g, "/").toLowerCase();
  const base = norm.split("/").pop() ?? norm;
  return base === "input.txt" || base === ".aoc-input";
}

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const rawDay = new URL(req.url).searchParams.get("day");
    const day = z.coerce.number().int().min(1).max(25).parse(rawDay);
    return json({ help: await reconcileOrphanedPending(await aocDatabase(), day) });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  let lockedDay: number | undefined;
  let activeRun: ReturnType<typeof registerActiveRun> | undefined;
  try {
    await localRequest(req);
    const body = postSchema.parse(await req.json());
    await localRequest(req);
    const store = await aocDatabase();

    if (body.action === "stop") {
      const stopped = await cancelAndWait(aocHelpRunKey(body.day), 5000);
      if (!locks.has(body.day)) {
        await store.markPendingHelpStopped(body.day, AOC_YEAR);
      }
      return json({
        ok: true,
        stopped,
        help: await store.getHelp(body.day, AOC_YEAR),
      });
    }

    if (body.action === "clear") {
      await cancelAndWait(aocHelpRunKey(body.day), 3000);
      return json({
        help: await store.clearHelp(body.day, AOC_YEAR, {
          sessionId: body.sessionId,
          threadId: body.threadId,
        }),
      });
    }

    if (locks.has(body.day)) {
      throw new Error("A Promptbook reply is already running for this day.");
    }

    locks.add(body.day);
    lockedDay = body.day;
    activeRun = registerActiveRun(aocHelpRunKey(body.day));

    const existingBeforeAsk = await store.getHelp(body.day, AOC_YEAR);
    const existingHelp = existingBeforeAsk.some((h) => h.state === "pending")
      ? await store.markPendingHelpStopped(
          body.day,
          AOC_YEAR,
          "Lookup interrupted before it finished.",
        )
      : existingBeforeAsk;
    const protectedSelection =
      isProtectedAocPath(body.activeFile) ||
      isProtectedAocPath(body.editor?.file) ||
      isProtectedAocPath(body.entryPath);
    const safeEditor = protectedSelection ? undefined : body.editor;
    const safeActiveFile = isProtectedAocPath(body.activeFile)
      ? undefined
      : body.activeFile;
    const safeEntryPath = isProtectedAocPath(body.entryPath)
      ? undefined
      : body.entryPath;

    const pendingEntry: AocHelpEntry = {
      id: body.id,
      ...(body.threadId ? { threadId: body.threadId } : {}),
      language: body.language,
      question: body.question,
      askedAt: Date.now(),
      state: "pending",
      ...(safeEditor ? { editor: safeEditor } : {}),
      ...(body.part ? { part: body.part } : {}),
      ...(safeActiveFile ? { activeFile: safeActiveFile } : {}),
      ...(safeEntryPath ? { entryPath: safeEntryPath } : {}),
      ...(body.sessionId ? { sessionId: body.sessionId } : {}),
    };
    await store.upsertHelp(body.day, pendingEntry, AOC_YEAR);

    try {
      await withAbortSignal(activeRun.controller.signal, () =>
        traced(
          {
            role: "java help",
            subjectId: body.id,
            kind: "workflow",
            mode: "test",
          },
          async (trace) => {
            trace.event("workflow.input", {
              aocDay: body.day,
              language: body.language,
              questionLength: body.question.length,
              ...(body.threadId ? { threadId: body.threadId } : {}),
              protectedContextOmitted: protectedSelection,
            });
            throwIfAborted();
            const activeThread = normalizePromptbookThreadId(body.threadId);
            const priorHistory = existingHelp
              .filter(
                (h) =>
                  h.id !== body.id &&
                  h.state === "ready" &&
                  h.language === body.language &&
                  normalizePromptbookThreadId(h.threadId) === activeThread,
              )
              .map((h) => ({
                question: h.question,
                answer: h.answer,
                editor:
                  isProtectedAocPath(h.activeFile) ||
                  isProtectedAocPath(h.entryPath) ||
                  isProtectedAocPath(h.editor?.file)
                    ? undefined
                    : h.editor,
              }));
            const result = await answerJavaReference(
              body.question,
              priorHistory,
              safeEditor,
              undefined,
              body.language,
            );
            throwIfAborted();
            await store.upsertHelp(
              body.day,
              {
                ...pendingEntry,
                state: "ready",
                answer: result.answer,
                ...(result.chatTitle ? { chatTitle: result.chatTitle } : {}),
                kind: result.kind,
                topics: result.topics,
                sources: result.sources,
                research: result.research,
                model: result.model,
                effort: result.effort,
                generatedAt: Date.now(),
              },
              AOC_YEAR,
            );
            trace.event("workflow.saved", { aocDay: body.day, id: body.id });
          },
        ),
      );
    } catch (err) {
      await store.upsertHelp(
        body.day,
        {
          ...pendingEntry,
          state: "failed",
          error: isAgentInterruptedError(err)
            ? "Stopped by user."
            : normalizeSafeError(err, {
                fallback: "Reference lookup failed.",
                maxLength: 500,
              }).message,
        },
        AOC_YEAR,
      );
      throw err;
    }

    return json({ help: await store.getHelp(body.day, AOC_YEAR) });
  } catch (e) {
    return failure(e);
  } finally {
    activeRun?.release();
    if (lockedDay !== undefined) locks.delete(lockedDay);
  }
}
