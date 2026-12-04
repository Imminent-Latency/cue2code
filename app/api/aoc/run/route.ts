import { z } from "zod";
import { failure, json, localRequest } from "@/lib/http";
import { languageIdSchema } from "@/lib/languages";
import { aocDatabase } from "@/lib/aoc-store";
import {
  probeAocToolchains,
  runAocBatch,
  stopAocRun,
} from "@/lib/aoc-runner";
import { AOC_YEAR } from "@/lib/aoc-types";

export const runtime = "nodejs";
export const maxDuration = 120;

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
    day: z.number().int().min(1).max(25),
    part: z.union([z.literal(1), z.literal(2)]),
    language: languageIdSchema,
    source: z.string().max(500_000),
    targets: z.array(targetSchema).min(1).max(20),
    timeoutMs: z.number().int().min(1000).max(60_000).optional(),
    optimization: z.enum(["O2", "O0"]).optional(),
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
    localRequest(req);
    const body = bodySchema.parse(await req.json());
    localRequest(req);

    if (body.action === "toolchain") {
      return json({ toolchain: probeAocToolchains() });
    }

    if (body.action === "stop") {
      return json({ stopped: stopAocRun(body.runId) });
    }

    const store = aocDatabase();
    store.saveCode(body.day, body.language, body.source, body.part, AOC_YEAR);

    const results = await runAocBatch({
      runId: body.runId,
      language: body.language,
      part: body.part,
      source: body.source,
      targets: body.targets,
      timeoutMs: body.timeoutMs,
      optimization: body.optimization,
      signal: req.signal,
    });

    const day =
      results.length > 0
        ? store.appendRuns(body.day, results, AOC_YEAR)
        : store.getDay(body.day, body.language, AOC_YEAR);

    return json({ results, day });
  } catch (e) {
    return failure(e);
  }
}
