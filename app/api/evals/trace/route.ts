import { z } from "zod";
import { getEvalTraceDetail, listEvalTraces } from "@/lib/eval-suite-store";
import { failure, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertCapability(
      "evalSuite",
      "The eval suite module is disabled. Start locally with C2C_ENABLE_EVAL_SUITE=1 (or npm run dev:evals) to enable it.",
    );
    const q = z
      .object({
        run: z.string().min(1).max(120),
        list: z.literal("1").optional(),
        id: z.string().uuid().optional(),
        raw: z.literal("1").optional(),
        model: z.string().max(120).optional(),
        status: z.string().max(40).optional(),
        search: z.string().max(120).optional(),
      })
      .parse(Object.fromEntries(new URL(req.url).searchParams));

    if (q.list === "1" || !q.id) {
      return json({
        runId: q.run,
        traces: listEvalTraces(q.run, {
          model: q.model,
          status: q.status,
          search: q.search,
        }),
      });
    }

    return json(getEvalTraceDetail(q.run, q.id, q.raw === "1"));
  } catch (e) {
    return failure(e);
  }
}
