import { z } from "zod";
import { traced } from "@/lib/agent-traces";
import { answerJavaReference } from "@/lib/agents";
import {
  cancelAndWait,
  hasActiveRun,
  isAgentInterruptedError,
  registerActiveRun,
  systemsCheckHelpRunKey,
  throwIfAborted,
  withAbortSignal,
} from "@/lib/agent-abort";
import { workspaceEditorContextSchema } from "@/lib/editor-context";
import { failure, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { normalizePromptbookThreadId } from "@/lib/promptbook";
import { systemsCheckDatabase } from "@/lib/systemscheck-store";
import { SYSTEMSCHECK_MAX_MISSION } from "@/lib/systemscheck-types";
import type { AocHelpEntry } from "@/lib/aoc-types";
import { normalizeSafeError } from "@/lib/secret-redaction";

export const runtime = "nodejs";
export const maxDuration = 300;

const shared = globalThis as typeof globalThis & {
  duoScHelpLocks?: Set<number>;
};
const locks = (shared.duoScHelpLocks ??= new Set<number>());

async function reconcileOrphanedPending(
  store: Awaited<ReturnType<typeof systemsCheckDatabase>>,
  mission: number,
): Promise<AocHelpEntry[]> {
  const help = await store.getHelp(mission);
  if (
    !locks.has(mission) &&
    !hasActiveRun(systemsCheckHelpRunKey(mission)) &&
    help.some((h) => h.state === "pending")
  ) {
    return store.markPendingHelpStopped(
      mission,
      "Lookup interrupted before it finished.",
    );
  }
  return help;
}

const missionSchema = z.number().int().min(1).max(SYSTEMSCHECK_MAX_MISSION);

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("ask"),
    mission: missionSchema,
    id: z.string().uuid(),
    threadId: z.string().min(1).max(120).optional(),
    language: languageIdSchema,
    question: z.string().trim().min(1).max(5000),
    editor: workspaceEditorContextSchema.optional(),
    part: z.number().int().min(1).max(20).optional(),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    sessionId: z.string().min(1).max(120).optional(),
    missionSnapshot: z
      .object({
        title: z.string().max(300).optional(),
        parts: z.array(z.unknown()).max(20).optional(),
        examples: z.array(z.unknown()).max(20).optional(),
      })
      .optional(),
  }),
  z.object({
    action: z.literal("stop"),
    mission: missionSchema,
  }),
  z.object({
    action: z.literal("clear"),
    mission: missionSchema,
    threadId: z.string().min(1).max(120).optional(),
    sessionId: z.string().min(1).max(120).optional(),
  }),
]);

function isProtectedScPath(filePath?: string): boolean {
  if (!filePath) return false;
  const norm = filePath.trim().replace(/\\/g, "/").toLowerCase();
  const base = norm.split("/").pop() ?? norm;
  return base === "input.txt" || base === ".sc-input";
}

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const rawMission = new URL(req.url).searchParams.get("mission");
    const mission = z.coerce
      .number()
      .int()
      .min(1)
      .max(SYSTEMSCHECK_MAX_MISSION)
      .parse(rawMission);
    return json({
      help: await reconcileOrphanedPending(await systemsCheckDatabase(), mission),
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  let lockedMission: number | undefined;
  let activeRun: ReturnType<typeof registerActiveRun> | undefined;
  try {
    await localRequest(req);
    const body = postSchema.parse(await req.json());
    await localRequest(req);
    const store = await systemsCheckDatabase();

    if (body.action === "stop") {
      const stopped = await cancelAndWait(
        systemsCheckHelpRunKey(body.mission),
        5000,
      );
      if (!locks.has(body.mission)) {
        await store.markPendingHelpStopped(body.mission);
      }
      return json({
        ok: true,
        stopped,
        help: await store.getHelp(body.mission),
      });
    }

    if (body.action === "clear") {
      await cancelAndWait(systemsCheckHelpRunKey(body.mission), 3000);
      return json({
        help: await store.clearHelp(body.mission, {
          sessionId: body.sessionId,
          threadId: body.threadId,
        }),
      });
    }

    if (locks.has(body.mission)) {
      throw new Error("A Promptbook reply is already running for this mission.");
    }

    locks.add(body.mission);
    lockedMission = body.mission;
    activeRun = registerActiveRun(systemsCheckHelpRunKey(body.mission));

    const existingBeforeAsk = await store.getHelp(body.mission);
    const existingHelp = existingBeforeAsk.some((h) => h.state === "pending")
      ? await store.markPendingHelpStopped(
          body.mission,
          "Lookup interrupted before it finished.",
        )
      : existingBeforeAsk;

    const protectedSelection =
      isProtectedScPath(body.activeFile) ||
      isProtectedScPath(body.editor?.file) ||
      isProtectedScPath(body.entryPath);
    const safeEditor = protectedSelection ? undefined : body.editor;
    const safeActiveFile = isProtectedScPath(body.activeFile)
      ? undefined
      : body.activeFile;
    const safeEntryPath = isProtectedScPath(body.entryPath)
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
    await store.upsertHelp(body.mission, pendingEntry);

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
              scMission: body.mission,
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
                  isProtectedScPath(h.activeFile) ||
                  isProtectedScPath(h.entryPath) ||
                  isProtectedScPath(h.editor?.file)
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
            await store.upsertHelp(body.mission, {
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
            });
            trace.event("workflow.saved", { scMission: body.mission, id: body.id });
          },
        ),
      );
    } catch (err) {
      await store.upsertHelp(body.mission, {
        ...pendingEntry,
        state: "failed",
        error: isAgentInterruptedError(err)
          ? "Stopped by user."
          : normalizeSafeError(err, {
              fallback: "Reference lookup failed.",
              maxLength: 500,
            }).message,
      });
      throw err;
    }

    return json({ help: await store.getHelp(body.mission) });
  } catch (e) {
    return failure(e);
  } finally {
    activeRun?.release();
    if (lockedMission !== undefined) locks.delete(lockedMission);
  }
}
