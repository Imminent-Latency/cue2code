import { z } from "zod";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { ALL_LANGUAGE_IDS, languageIdSchema } from "@/lib/languages";
import { hasCapability } from "@/lib/platform/capabilities";
import { defaultEntryPath, normalizeProjectPath } from "@/lib/aoc-project";
import { resolveProfileLanguage } from "@/lib/profiles";
import { database } from "@/lib/store";
import { aocDatabase } from "@/lib/aoc-store";
import { probeAocToolchains } from "@/lib/aoc-runner";
import { fetchPublicAocCalendar, fetchPublicAocDay } from "@/lib/aoc-public";
import { AOC_YEAR } from "@/lib/aoc-types";

export const runtime = "nodejs";

const daySchema = z.number().int().min(1).max(25);

const exampleSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(120),
  input: z.string().max(200_000),
  expectedPart1: z.string().max(500).optional(),
  expectedPart2: z.string().max(500).optional(),
});

const calendarSchema = z.object({
  year: z.literal(AOC_YEAR),
  isSignedIn: z.boolean(),
  username: z.string().max(200).optional(),
  totalStars: z.number().int().min(0).max(50),
  totalDays: z.number().int().min(1).max(25),
  days: z
    .array(
      z.object({
        day: daySchema,
        unlocked: z.boolean(),
        stars: z.union([z.literal(0), z.literal(1), z.literal(2)]),
      }),
    )
    .max(25),
  nextUnlockDay: daySchema.optional(),
  nextUnlockEtaSeconds: z.number().int().nonnegative().optional(),
  fetchedAt: z.number().nonnegative(),
});

const fetchedDaySchema = z.object({
  year: z.literal(AOC_YEAR).optional(),
  day: daySchema,
  title: z.string().min(1).max(300),
  part1Html: z.string().max(500_000),
  part2Html: z.string().max(500_000).optional(),
  stars: z.union([z.literal(0), z.literal(1), z.literal(2)]).optional(),
  solvedAnswers: z
    .object({
      part1: z.string().max(500).optional(),
      part2: z.string().max(500).optional(),
    })
    .optional(),
  examples: z.array(exampleSchema).max(20).optional(),
  fetchedAt: z.number().nonnegative().optional(),
});

const submissionSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  part: z.union([z.literal(1), z.literal(2)]),
  answer: z.string().min(1).max(500),
  verdict: z.enum([
    "correct",
    "wrong",
    "too-low",
    "too-high",
    "rate-limited",
    "already-solved",
    "unknown",
  ]),
  message: z.string().max(5000),
  waitSeconds: z.number().int().nonnegative().optional(),
  submittedAt: z.number().nonnegative().optional(),
  language: languageIdSchema.optional(),
  entryPath: z.string().min(1).max(180).optional(),
  sessionId: z.string().min(1).max(120).optional(),
});

const postSchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("save-calendar"),
    calendar: calendarSchema,
  }),
  z.object({
    action: z.literal("fetch-public-calendar"),
    force: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("save-day"),
    payload: fetchedDaySchema,
    sourceMode: z.enum(["bridge", "public"]).default("bridge"),
  }),
  z.object({
    action: z.literal("fetch-public-day"),
    day: daySchema,
    force: z.boolean().optional(),
  }),
  z.object({
    action: z.literal("save-input"),
    day: daySchema,
    input: z.string().max(2_000_000),
    source: z.enum(["bridge", "manual"]).default("manual"),
  }),
  z.object({
    action: z.literal("save-code"),
    day: daySchema,
    language: languageIdSchema,
    source: z.string().max(500_000),
    activePart: z.union([z.literal(1), z.literal(2)]).optional(),
  }),
  z.object({
    action: z.literal("reset-code"),
    day: daySchema,
    language: languageIdSchema,
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("save-examples"),
    day: daySchema,
    examples: z.array(exampleSchema).max(20),
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("record-submission"),
    day: daySchema,
    submission: submissionSchema,
    language: languageIdSchema.optional(),
    entryPath: z.string().min(1).max(180).optional(),
    activeFile: z.string().min(1).max(180).optional(),
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("fs-write"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    content: z.string().max(2_000_000),
    day: daySchema.default(1),
    activePart: z.union([z.literal(1), z.literal(2)]).optional(),
  }),
  z.object({
    action: z.literal("fs-create-file"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    content: z.string().max(2_000_000).optional(),
    day: daySchema.default(1),
  }),
  z.object({
    action: z.literal("fs-create-folder"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    day: daySchema.default(1),
  }),
  z.object({
    action: z.literal("fs-rename"),
    language: languageIdSchema,
    oldPath: z.string().min(1).max(180),
    newPath: z.string().min(1).max(180),
    day: daySchema.default(1),
  }),
  z.object({
    action: z.literal("fs-delete"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    day: daySchema.default(1),
  }),
  z.object({
    action: z.literal("fs-reset-day"),
    day: daySchema,
    language: languageIdSchema,
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("set-entry-file"),
    day: daySchema,
    language: languageIdSchema,
    entryPath: z.string().min(1).max(180),
  }),
]);

async function defaultLang() {
  try {
    return await resolveProfileLanguage(await database());
  } catch {
    return "java" as const;
  }
}

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const store = await aocDatabase();
    return json({
      year: AOC_YEAR,
      calendar: await store.getCalendar(AOC_YEAR),
      days: await store.listDaySummaries(AOC_YEAR),
      toolchain: probeAocToolchains(),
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

    if (body.action === "save-calendar") {
      const calendar = await store.saveCalendar(body.calendar);
      return json({ calendar, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "fetch-public-calendar") {
      const existing = await store.getCalendar(AOC_YEAR);
      if (
        !body.force &&
        existing.fetchedAt > 0 &&
        Date.now() - existing.fetchedAt < 60_000
      ) {
        return json({
          calendar: existing,
          days: await store.listDaySummaries(AOC_YEAR),
          cached: true,
        });
      }
      const fetched = await fetchPublicAocCalendar();
      const calendar = await store.saveCalendar(fetched);
      return json({
        calendar,
        days: await store.listDaySummaries(AOC_YEAR),
        cached: false,
      });
    }

    if (body.action === "save-day") {
      const day = await store.saveFetchedDay(
        body.payload,
        body.sourceMode,
        await defaultLang(),
      );
      return json({ day, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "fetch-public-day") {
      const lang = await defaultLang();
      const existing = await store.getDay(body.day, lang, AOC_YEAR);
      if (
        !body.force &&
        existing.part1Html &&
        existing.fetchedAt &&
        Date.now() - existing.fetchedAt < 60_000
      ) {
        return json({ day: existing, cached: true });
      }
      const fetched = await fetchPublicAocDay(body.day);
      if (!fetched.part1Html) {
        throw httpError("Could not parse puzzle description for this day.", 502);
      }
      const day = await store.saveFetchedDay(fetched, "public", lang);
      return json({
        day: {
          ...day,
          part1Html: fetched.part1Html,
          ...(fetched.part2Html ? { part2Html: fetched.part2Html } : {}),
          ...(fetched.examples?.length
            ? {
                examples: [
                  ...day.examples,
                  ...fetched.examples.filter(
                    (ex) => !day.examples.some((existingEx) => existingEx.input === ex.input),
                  ),
                ],
              }
            : {}),
        },
        cached: false,
      });
    }

    if (body.action === "save-input") {
      const day = await store.saveInput(body.day, body.input, body.source, AOC_YEAR);
      return json({
        day,
        ...(hasCapability("aocWorkspaces")
          ? {
              projects: Object.fromEntries(
                ALL_LANGUAGE_IDS.map((lang) => [
                  lang,
                  store.getProject(body.day, lang, AOC_YEAR),
                ]),
              ),
            }
          : {}),
      });
    }

    if (body.action === "save-code") {
      const day = await store.saveCode(
        body.day,
        body.language,
        body.source,
        body.activePart,
        AOC_YEAR,
      );
      return json({ day });
    }

    if (body.action === "reset-code") {
      const day = await store.resetCode(body.day, body.language, AOC_YEAR, {
        sessionId: body.sessionId,
      });
      return json({ day });
    }

    if (body.action === "save-examples") {
      const day = await store.saveExamples(body.day, body.examples, AOC_YEAR, {
        sessionId: body.sessionId,
      });
      return json({ day });
    }

    if (body.action === "record-submission") {
      const day = await store.recordSubmission(
        body.day,
        {
          id: body.submission.id || crypto.randomUUID(),
          part: body.submission.part,
          answer: body.submission.answer,
          verdict: body.submission.verdict,
          message: body.submission.message,
          waitSeconds: body.submission.waitSeconds,
          submittedAt: body.submission.submittedAt ?? Date.now(),
          language: body.submission.language ?? body.language,
          entryPath: body.submission.entryPath ?? body.entryPath,
          sessionId: body.submission.sessionId ?? body.sessionId,
        },
        AOC_YEAR,
        {
          language: body.language ?? body.submission.language,
          entryPath: body.entryPath ?? body.submission.entryPath,
          activeFile: body.activeFile,
          sessionId: body.sessionId ?? body.submission.sessionId,
        },
      );
      return json({ day, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "fs-write") {
      const normPath = normalizeProjectPath(body.path);
      const project = await store.putProjectFile(
        body.day,
        body.language,
        normPath,
        body.content,
        AOC_YEAR,
      );
      const currentDay = await store.getDay(body.day, body.language, AOC_YEAR);
      const entryPath =
        currentDay.entryFiles?.[body.language] ??
        defaultEntryPath(body.language, body.day);
      const day =
        normPath === "input.txt"
          ? currentDay
          : normPath === entryPath
            ? await store.saveCode(
                body.day,
                body.language,
                body.content,
                body.activePart,
                AOC_YEAR,
              )
            : await store.touchActiveSelection(
                body.day,
                body.language,
                body.activePart,
                AOC_YEAR,
              );
      return json({
        project,
        day,
        days: await store.listDaySummaries(AOC_YEAR),
      });
    }

    if (body.action === "fs-create-file") {
      const project = await store.createProjectFile(
        body.day,
        body.language,
        body.path,
        body.content,
        AOC_YEAR,
      );
      return json({ project, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "fs-create-folder") {
      const project = await store.createProjectFolder(
        body.day,
        body.language,
        body.path,
        AOC_YEAR,
      );
      return json({ project, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "fs-rename") {
      const project = await store.renameProjectPath(
        body.day,
        body.language,
        body.oldPath,
        body.newPath,
        AOC_YEAR,
      );
      const day = await store.getDay(body.day, await defaultLang(), AOC_YEAR);
      return json({
        project,
        day,
        days: await store.listDaySummaries(AOC_YEAR),
      });
    }

    if (body.action === "fs-delete") {
      const project = await store.deleteProjectPath(
        body.day,
        body.language,
        body.path,
        AOC_YEAR,
      );
      return json({ project, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "fs-reset-day") {
      const project = await store.resetDayStarter(body.day, body.language, AOC_YEAR, {
        sessionId: body.sessionId,
      });
      const day = await store.getDay(body.day, body.language, AOC_YEAR);
      return json({ project, day, days: await store.listDaySummaries(AOC_YEAR) });
    }

    if (body.action === "set-entry-file") {
      const day = await store.setDayEntryFile(
        body.day,
        body.language,
        body.entryPath,
        AOC_YEAR,
      );
      return json({ day, days: await store.listDaySummaries(AOC_YEAR) });
    }

    throw httpError("Unsupported AoC action.", 400);
  } catch (e) {
    return failure(e);
  }
}
