import { z } from "zod";
import { failure, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { assertCapability } from "@/lib/platform/capabilities";
import { systemsCheckDatabase } from "@/lib/systemscheck-store";
import { SYSTEMSCHECK_MAX_MISSION } from "@/lib/systemscheck-types";
import { defaultEntryPath } from "@/lib/aoc-project";
import {
  probeAocToolchains,
  runAocBatch,
  runAocTerminal,
  stopAocRun,
} from "@/lib/aoc-runner";

export const runtime = "nodejs";
export const maxDuration = 300;

const targetSchema = z.object({
  kind: z.enum(["example", "puzzle"]),
  id: z.string().max(80).optional(),
  label: z.string().min(1).max(120),
  input: z.string().max(2_000_000),
  expected: z.string().max(500).optional(),
});

const bodySchema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("run"),
    runId: z.string().min(1).max(120),
    mission: z.number().int().min(1).max(SYSTEMSCHECK_MAX_MISSION),
    part: z.number().int().min(1).max(20),
    language: languageIdSchema,
    source: z.string().max(500_000).optional(),
    files: z.record(z.string(), z.string().max(500_000)).optional(),
    entryPath: z.string().max(180).optional(),
    targets: z.array(targetSchema).min(1).max(20),
    timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    optimization: z.enum(["O2", "O0"]).optional(),
    sessionId: z.string().min(1).max(120).optional(),
    activeFile: z.string().min(1).max(180).optional(),
  }),
  z.object({
    action: z.literal("run-terminal"),
    runId: z.string().min(1).max(120),
    mission: z.number().int().min(1).max(SYSTEMSCHECK_MAX_MISSION),
    part: z.number().int().min(1).max(20),
    language: languageIdSchema,
    entryPath: z.string().max(180).optional(),
    args: z.array(z.string().max(500)).max(32).optional(),
    timeoutMs: z.number().int().min(1000).max(300_000).optional(),
    optimization: z.enum(["O2", "O0"]).optional(),
    sessionId: z.string().min(1).max(120).optional(),
    activeFile: z.string().min(1).max(180).optional(),
  }),
  z.object({
    action: z.literal("stop"),
    runId: z.string().min(1).max(120),
  }),
  z.object({
    action: z.literal("toolchain"),
  }),
]);

export async function POST(req: Request) {
  try {
    await localRequest(req);
    assertCapability(
      "localRunners",
      "Local runners are disabled in this runtime.",
    );
    const body = bodySchema.parse(await req.json());
    await localRequest(req);

    if (body.action === "toolchain") {
      return json({ toolchain: probeAocToolchains() });
    }

    if (body.action === "stop") {
      return json({ stopped: stopAocRun(body.runId) });
    }

    const store = await systemsCheckDatabase();

    if (body.action === "run-terminal") {
      assertCapability(
        "aocWorkspaces",
        "Server-side puzzle workspaces are disabled in this runtime.",
      );
      const project = await store.ensureProjectForMission(
        body.mission,
        body.language,
      );
      const missionRecord = await store.getMission(body.mission, body.language);
      const entryPath =
        body.entryPath ??
        missionRecord.entryFiles?.[body.language] ??
        defaultEntryPath(body.language, body.mission);
      await store.setMissionEntryFile(body.mission, body.language, entryPath);

      const encoder = new TextEncoder();
      const stream = new ReadableStream({
        async start(controller) {
          const send = (payload: unknown) => {
            try {
              controller.enqueue(
                encoder.encode(JSON.stringify(payload) + "\n"),
              );
            } catch {
              /* Ignore enqueue after stream closes. */
            }
          };

          try {
            const result = await runAocTerminal({
              runId: body.runId,
              day: body.mission,
              part: body.part,
              language: body.language,
              projectDir: project.rootDir,
              entryPath,
              args: body.args,
              timeoutMs: body.timeoutMs,
              optimization: body.optimization,
              signal: req.signal,
              onEvent: (event) => send(event),
            });
            const updatedMission = await store.appendRuns(body.mission, [result], {
              sessionId: body.sessionId,
              activeFile: body.activeFile,
              language: body.language,
            });
            const enrichedResult = updatedMission.runs.at(-1) ?? result;
            send({ type: "done", result: enrichedResult, mission: updatedMission });
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            send({ type: "error", error: msg });
          } finally {
            try {
              controller.close();
            } catch {
              /* Ignore duplicate closes. */
            }
          }
        },
      });

      return new Response(stream, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
        },
      });
    }

    const resolvedEntry =
      body.entryPath ??
      (body.files ? defaultEntryPath(body.language, body.mission) : undefined);

    if (body.files && resolvedEntry) {
      if (body.files[resolvedEntry] !== undefined) {
        await store.putProjectFile(
          body.mission,
          body.language,
          resolvedEntry,
          body.files[resolvedEntry],
        );
      }
      await store.setMissionEntryFile(body.mission, body.language, resolvedEntry);
    }

    const codeToSave =
      (body.files && resolvedEntry ? body.files[resolvedEntry] : undefined) ??
      body.source ??
      "";
    if (codeToSave || body.source !== undefined) {
      await store.saveCode(body.mission, body.language, codeToSave, body.part);
    }

    const results = await runAocBatch({
      runId: body.runId,
      language: body.language,
      part: body.part,
      day: body.mission,
      source: body.source ?? codeToSave,
      files: body.files,
      entryPath: resolvedEntry,
      targets: body.targets,
      timeoutMs: body.timeoutMs,
      optimization: body.optimization,
      signal: req.signal,
    });

    const mission =
      results.length > 0
        ? await store.appendRuns(body.mission, results, {
            sessionId: body.sessionId,
            activeFile: body.activeFile,
            language: body.language,
          })
        : await store.getMission(body.mission, body.language);

    return json({
      results:
        results.length > 0 ? mission.runs.slice(-results.length) : results,
      mission,
      ...(body.files
        ? { project: await store.getProjectAsync(body.mission, body.language) }
        : {}),
    });
  } catch (e) {
    return failure(e);
  }
}
