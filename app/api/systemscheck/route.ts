import { z } from "zod";
import { failure, httpError, json, localRequest } from "@/lib/http";
import { ALL_LANGUAGE_IDS, languageIdSchema } from "@/lib/languages";
import { hasCapability } from "@/lib/platform/capabilities";
import { defaultEntryPath, normalizeProjectPath } from "@/lib/aoc-project";
import { resolveProfileLanguage } from "@/lib/profiles";
import { database } from "@/lib/store";
import { systemsCheckDatabase } from "@/lib/systemscheck-store";
import { SYSTEMSCHECK_MAX_MISSION } from "@/lib/systemscheck-types";
import { probeAocToolchains } from "@/lib/aoc-runner";

export const runtime = "nodejs";

const missionSchema = z.number().int().min(1).max(SYSTEMSCHECK_MAX_MISSION);

const exampleSchema = z.object({
  id: z.string().min(1).max(80),
  label: z.string().min(1).max(120),
  input: z.string().max(200_000),
  expectedPart1: z.string().max(500).optional(),
  expectedPart2: z.string().max(500).optional(),
  source: z.enum(["scraped", "custom"]).optional(),
});

const missionEntrySchema = z.object({
  id: missionSchema,
  title: z.string().min(1).max(300),
  unlocked: z.boolean(),
  solved: z.boolean(),
  complete: z.boolean(),
  score: z.number().nonnegative().optional(),
  maxScore: z.number().nonnegative().optional(),
  statusText: z.string().max(200),
  unlockAt: z.string().max(100).optional(),
});

const manifestSchema = z.object({
  isSignedIn: z.boolean(),
  username: z.string().max(200).optional(),
  missions: z.array(missionEntrySchema).max(SYSTEMSCHECK_MAX_MISSION),
  fetchedAt: z.number().nonnegative().optional(),
});

const partSchema = z.object({
  part: z.number().int().min(1).max(20),
  html: z.string().max(500_000).optional(),
  htmlSha256: z.string().max(128).optional(),
  statText: z.string().max(300).optional(),
  locked: z.boolean(),
  lockedMessage: z.string().max(500).optional(),
  solved: z.boolean(),
  solvedAnswer: z.string().max(500).optional(),
  hasSubmitForm: z.boolean(),
});

const fetchedMissionSchema = z.object({
  mission: missionSchema,
  title: z.string().min(1).max(300),
  publishedDate: z.string().max(100).optional(),
  parts: z.array(partSchema).min(1).max(20),
  hasInputLink: z.boolean().optional(),
  examples: z.array(exampleSchema).max(20).optional(),
  fetchedAt: z.number().nonnegative().optional(),
});

const submissionSchema = z.object({
  id: z.string().min(1).max(120).optional(),
  part: z.number().int().min(1).max(20),
  answer: z.string().min(1).max(500),
  verdict: z.enum([
    "correct",
    "wrong",
    "already-solved",
    "rate-limited",
    "signed-out",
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
    action: z.literal("save-manifest"),
    manifest: manifestSchema,
  }),
  z.object({
    action: z.literal("save-mission"),
    payload: fetchedMissionSchema,
  }),
  z.object({
    action: z.literal("save-input"),
    mission: missionSchema,
    input: z.string().max(2_000_000),
    source: z.enum(["bridge", "manual"]).default("manual"),
  }),
  z.object({
    action: z.literal("save-code"),
    mission: missionSchema,
    language: languageIdSchema,
    source: z.string().max(500_000),
    activePart: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    action: z.literal("reset-code"),
    mission: missionSchema,
    language: languageIdSchema,
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("save-examples"),
    mission: missionSchema,
    examples: z.array(exampleSchema).max(20),
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("clear-runs"),
    mission: missionSchema,
  }),
  z.object({
    action: z.literal("record-submission"),
    mission: missionSchema,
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
    mission: missionSchema.default(1),
    activePart: z.number().int().min(1).max(20).optional(),
  }),
  z.object({
    action: z.literal("fs-create-file"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    content: z.string().max(2_000_000).optional(),
    mission: missionSchema.default(1),
  }),
  z.object({
    action: z.literal("fs-create-folder"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    mission: missionSchema.default(1),
  }),
  z.object({
    action: z.literal("fs-rename"),
    language: languageIdSchema,
    oldPath: z.string().min(1).max(180),
    newPath: z.string().min(1).max(180),
    mission: missionSchema.default(1),
  }),
  z.object({
    action: z.literal("fs-delete"),
    language: languageIdSchema,
    path: z.string().min(1).max(180),
    mission: missionSchema.default(1),
  }),
  z.object({
    action: z.literal("fs-reset-mission"),
    mission: missionSchema,
    language: languageIdSchema,
    sessionId: z.string().min(1).max(120).optional(),
  }),
  z.object({
    action: z.literal("set-entry-file"),
    mission: missionSchema,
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
    const store = await systemsCheckDatabase();
    return json({
      manifest: await store.getManifest(),
      missions: await store.listMissionSummaries(),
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
    const store = await systemsCheckDatabase();

    if (body.action === "save-manifest") {
      const manifest = await store.saveManifest(body.manifest);
      return json({
        manifest,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "save-mission") {
      const mission = await store.saveFetchedMission(
        body.payload,
        await defaultLang(),
      );
      return json({
        mission,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "save-input") {
      const mission = await store.saveInput(body.mission, body.input, body.source);
      return json({
        mission,
        ...(hasCapability("aocWorkspaces")
          ? {
              projects: Object.fromEntries(
                ALL_LANGUAGE_IDS.map((lang) => [
                  lang,
                  store.getProject(body.mission, lang),
                ]),
              ),
            }
          : {}),
      });
    }

    if (body.action === "save-code") {
      const mission = await store.saveCode(
        body.mission,
        body.language,
        body.source,
        body.activePart,
      );
      return json({ mission });
    }

    if (body.action === "reset-code") {
      const mission = await store.resetCode(body.mission, body.language, {
        sessionId: body.sessionId,
      });
      return json({ mission });
    }

    if (body.action === "save-examples") {
      const mission = await store.saveExamples(body.mission, body.examples, {
        sessionId: body.sessionId,
      });
      return json({ mission });
    }

    if (body.action === "clear-runs") {
      const mission = await store.clearRuns(body.mission);
      return json({ mission });
    }

    if (body.action === "record-submission") {
      const mission = await store.recordSubmission(
        body.mission,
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
        {
          language: body.language ?? body.submission.language,
          entryPath: body.entryPath ?? body.submission.entryPath,
          activeFile: body.activeFile,
          sessionId: body.sessionId ?? body.submission.sessionId,
        },
      );
      return json({
        mission,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "fs-write") {
      const normPath = normalizeProjectPath(body.path);
      const project = await store.putProjectFile(
        body.mission,
        body.language,
        normPath,
        body.content,
      );
      const currentMission = await store.getMission(body.mission, body.language);
      const entryPath =
        currentMission.entryFiles?.[body.language] ??
        defaultEntryPath(body.language, body.mission);
      const mission =
        normPath === "input.txt"
          ? currentMission
          : normPath === entryPath
            ? await store.saveCode(
                body.mission,
                body.language,
                body.content,
                body.activePart,
              )
            : await store.touchActiveSelection(
                body.mission,
                body.language,
                body.activePart,
              );
      return json({
        project,
        mission,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "fs-create-file") {
      const project = await store.createProjectFile(
        body.mission,
        body.language,
        body.path,
        body.content,
      );
      return json({
        project,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "fs-create-folder") {
      const project = await store.createProjectFolder(
        body.mission,
        body.language,
        body.path,
      );
      return json({
        project,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "fs-rename") {
      const project = await store.renameProjectPath(
        body.mission,
        body.language,
        body.oldPath,
        body.newPath,
      );
      const mission = await store.getMission(body.mission, await defaultLang());
      return json({
        project,
        mission,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "fs-delete") {
      const project = await store.deleteProjectPath(
        body.mission,
        body.language,
        body.path,
      );
      return json({
        project,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "fs-reset-mission") {
      const project = await store.resetMissionStarter(body.mission, body.language, {
        sessionId: body.sessionId,
      });
      const mission = await store.getMission(body.mission, body.language);
      return json({
        project,
        mission,
        missions: await store.listMissionSummaries(),
      });
    }

    if (body.action === "set-entry-file") {
      const mission = await store.setMissionEntryFile(
        body.mission,
        body.language,
        body.entryPath,
      );
      return json({
        mission,
        missions: await store.listMissionSummaries(),
      });
    }

    throw httpError("Unsupported Systems Check action.", 400);
  } catch (e) {
    return failure(e);
  }
}
