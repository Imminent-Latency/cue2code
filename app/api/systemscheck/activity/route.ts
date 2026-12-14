import { z } from "zod";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { hasCapability } from "@/lib/platform/capabilities";
import { defaultEntryPath } from "@/lib/aoc-project";
import type { AocActivityEventKind } from "@/lib/aoc-types";
import { systemsCheckDatabase } from "@/lib/systemscheck-store";
import { SYSTEMSCHECK_MAX_MISSION } from "@/lib/systemscheck-types";

export const runtime = "nodejs";

const EVENT_KIND_VALUES = [
  "problem-opened",
  "problem-left",
  "run",
  "test-run",
  "examples-saved",
  "help-asked",
  "help-answered",
  "help-failed",
  "help-cleared",
  "submission",
  "solution-captured",
  "workspace-reset",
] as const;

const eventKindSchema = z.enum(EVENT_KIND_VALUES);
const missionSchema = z.number().int().min(1).max(SYSTEMSCHECK_MAX_MISSION);

const unsavedFileSchema = z.object({
  path: z.string().min(1).max(180),
  content: z.string().max(2_000_000),
});

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("session-open"),
    visitId: z.string().min(1).max(120),
    mission: missionSchema,
    language: languageIdSchema,
    part: z.number().int().min(1).max(20),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    openedAt: z.number().nonnegative().optional(),
  }),
  z.object({
    action: z.literal("session-pause"),
    visitId: z.string().min(1).max(120),
    mission: missionSchema,
    language: languageIdSchema,
    part: z.number().int().min(1).max(20),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    activeMs: z.number().nonnegative(),
    diagnosticErrors: z.number().int().nonnegative().optional(),
    at: z.number().nonnegative().optional(),
    unsavedFile: unsavedFileSchema.optional(),
  }),
  z.object({
    action: z.literal("session-leave"),
    visitId: z.string().min(1).max(120),
    mission: missionSchema,
    language: languageIdSchema,
    part: z.number().int().min(1).max(20),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    elapsedMs: z.number().nonnegative().optional(),
    activeMs: z.number().nonnegative().optional(),
    reason: z.enum(["navigate-back", "switch-mission", "unmount", "pagehide"]),
    diagnosticErrors: z.number().int().nonnegative().optional(),
    leftAt: z.number().nonnegative().optional(),
    unsavedFile: unsavedFileSchema.optional(),
  }),
]);

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const params = Object.fromEntries(new URL(req.url).searchParams);
    const q = z
      .object({
        mission: z.coerce
          .number()
          .int()
          .min(1)
          .max(SYSTEMSCHECK_MAX_MISSION)
          .optional(),
        kind: z.string().max(400).optional(),
        sessionId: z.string().min(1).max(120).optional(),
        limit: z.coerce.number().int().min(1).max(2000).optional(),
        snapshot: z.string().min(1).max(120).optional(),
      })
      .parse(params);

    const store = await systemsCheckDatabase();

    if (q.snapshot) {
      const snapshot = await store.getSnapshot(q.snapshot);
      if (!snapshot) {
        throw httpError(`Snapshot "${q.snapshot}" was not found.`, 404);
      }
      return json({ snapshot });
    }

    const kinds = q.kind
      ? (q.kind
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((k) => eventKindSchema.parse(k)) as AocActivityEventKind[])
      : undefined;

    return json({
      summary: await store.getActivitySummary({ mission: q.mission }),
      sessions: await store.listSessions({ mission: q.mission, limit: q.limit }),
      solutions: await store.listSolutions({ mission: q.mission, limit: q.limit }),
      events: await store.listActivityEvents({
        mission: q.mission,
        kinds,
        sessionId: q.sessionId,
        limit: q.limit,
      }),
    });
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = postSchema.parse(await req.json());
    await localRequest(req);
    const store = await systemsCheckDatabase();

    if (
      "unsavedFile" in body &&
      body.unsavedFile &&
      hasCapability("aocWorkspaces")
    ) {
      await store
        .putProjectFile(
          body.mission,
          body.language,
          body.unsavedFile.path,
          body.unsavedFile.content,
        )
        .catch(() => {});
    }

    const entryPath =
      body.entryPath ?? defaultEntryPath(body.language, body.mission);

    if (body.action === "session-open") {
      const session = await store.openSession({
        visitId: body.visitId,
        mission: body.mission,
        language: body.language,
        part: body.part,
        activeFile: body.activeFile,
        entryPath,
        openedAt: body.openedAt,
      });
      return json({ session });
    }

    if (body.action === "session-pause") {
      const session = await store.pauseSession({
        visitId: body.visitId,
        mission: body.mission,
        language: body.language,
        part: body.part,
        activeMs: body.activeMs,
        at: body.at,
      });
      return json({ session: session ?? null });
    }

    const session = await store.leaveSession({
      visitId: body.visitId,
      mission: body.mission,
      language: body.language,
      part: body.part,
      activeFile: body.activeFile,
      entryPath,
      elapsedMs: body.elapsedMs,
      activeMs: body.activeMs,
      reason: body.reason,
      diagnosticErrors: body.diagnosticErrors,
      leftAt: body.leftAt,
    });
    return json({ session });
  } catch (e) {
    return failure(e);
  }
}
