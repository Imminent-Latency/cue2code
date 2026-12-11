import { z } from "zod";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { hasCapability } from "@/lib/platform/capabilities";
import { defaultEntryPath } from "@/lib/aoc-project";
import { aocDatabase } from "@/lib/aoc-store";
import {
  AOC_YEAR,
  type AocActivityEventKind,
} from "@/lib/aoc-types";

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

const unsavedFileSchema = z.object({
  path: z.string().min(1).max(180),
  content: z.string().max(2_000_000),
});

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("session-open"),
    visitId: z.string().min(1).max(120),
    day: z.number().int().min(1).max(25),
    language: languageIdSchema,
    part: z.union([z.literal(1), z.literal(2)]),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    openedAt: z.number().nonnegative().optional(),
  }),
  z.object({
    action: z.literal("session-pause"),
    visitId: z.string().min(1).max(120),
    day: z.number().int().min(1).max(25),
    language: languageIdSchema,
    part: z.union([z.literal(1), z.literal(2)]),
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
    day: z.number().int().min(1).max(25),
    language: languageIdSchema,
    part: z.union([z.literal(1), z.literal(2)]),
    activeFile: z.string().min(1).max(180).optional(),
    entryPath: z.string().min(1).max(180).optional(),
    elapsedMs: z.number().nonnegative().optional(),
    activeMs: z.number().nonnegative().optional(),
    reason: z.enum(["navigate-back", "switch-day", "unmount", "pagehide"]),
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
        year: z.coerce.number().int().min(2015).max(2100).optional(),
        day: z.coerce.number().int().min(1).max(25).optional(),
        kind: z.string().max(400).optional(),
        sessionId: z.string().min(1).max(120).optional(),
        limit: z.coerce.number().int().min(1).max(2000).optional(),
        snapshot: z.string().min(1).max(120).optional(),
      })
      .parse(params);

    const store = await aocDatabase();

    if (q.snapshot) {
      const snapshot = await store.getSnapshot(q.snapshot);
      if (!snapshot) {
        throw httpError(`Snapshot "${q.snapshot}" was not found.`, 404);
      }
      return json({ snapshot });
    }

    const year = q.year ?? AOC_YEAR;
    const kinds = q.kind
      ? (q.kind
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .map((k) => eventKindSchema.parse(k)) as AocActivityEventKind[])
      : undefined;

    const summary = await store.getActivitySummary({ year, day: q.day });
    const sessions = await store.listSessions({ year, day: q.day, limit: q.limit });
    const solutions = await store.listSolutions({ year, day: q.day, limit: q.limit });
    const events = await store.listActivityEvents({
      year,
      day: q.day,
      kinds,
      sessionId: q.sessionId,
      limit: q.limit,
    });

    return json({
      year,
      ...(q.day !== undefined ? { day: q.day } : {}),
      summary,
      sessions,
      solutions,
      events,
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
    const store = await aocDatabase();

    if (body.action === "session-open") {
      const session = await store.openSession({
        visitId: body.visitId,
        day: body.day,
        year: AOC_YEAR,
        language: body.language,
        part: body.part,
        activeFile: body.activeFile,
        entryPath: body.entryPath,
        openedAt: body.openedAt,
      });
      return json({ ok: true, session });
    }

    if (body.unsavedFile) {
      const { path, content } = body.unsavedFile;
      if (hasCapability("aocWorkspaces")) {
        await store.putProjectFile(body.day, body.language, path, content, AOC_YEAR);
      } else if (path === defaultEntryPath(body.language, body.day)) {
        await store.saveCode(body.day, body.language, content, body.part, AOC_YEAR);
      } else {
        throw httpError("Unknown solution file.", 400);
      }
    }

    if (body.action === "session-pause") {
      const session = await store.pauseSession({
        visitId: body.visitId,
        day: body.day,
        year: AOC_YEAR,
        language: body.language,
        part: body.part,
        activeFile: body.activeFile,
        entryPath: body.entryPath,
        activeMs: body.activeMs,
        diagnosticErrors: body.diagnosticErrors,
        at: body.at,
      });
      return json({ ok: true, ...(session ? { session } : {}) });
    }

    const session = await store.leaveSession({
      visitId: body.visitId,
      day: body.day,
      year: AOC_YEAR,
      language: body.language,
      part: body.part,
      activeFile: body.activeFile,
      entryPath: body.entryPath,
      elapsedMs: body.elapsedMs,
      activeMs: body.activeMs,
      reason: body.reason,
      diagnosticErrors: body.diagnosticErrors,
      leftAt: body.leftAt,
    });
    return json({ ok: true, session });
  } catch (e) {
    return failure(e);
  }
}
