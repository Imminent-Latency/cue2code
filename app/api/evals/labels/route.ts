import { z } from "zod";
import { deleteHumanLabel, saveHumanLabel } from "@/lib/eval-suite-store";
import { failure, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform";

export const runtime = "nodejs";

export async function POST(req: Request) {
  try {
    await localRequest(req);
    assertCapability(
      "evalSuite",
      "The eval suite module is disabled. Start locally with C2C_ENABLE_EVAL_SUITE=1 (or npm run dev:evals) to enable it.",
    );
    const body = z
      .object({
        runId: z.string().min(1).max(120),
        key: z.string().min(1).max(240),
        verdict: z.enum(["pass", "fail"]),
        note: z.string().max(600).optional(),
      })
      .parse(await req.json());

    return json(
      saveHumanLabel(body.runId, {
        key: body.key,
        verdict: body.verdict,
        note: body.note,
      }),
    );
  } catch (e) {
    return failure(e);
  }
}

export async function DELETE(req: Request) {
  try {
    await localRequest(req);
    assertCapability(
      "evalSuite",
      "The eval suite module is disabled. Start locally with C2C_ENABLE_EVAL_SUITE=1 (or npm run dev:evals) to enable it.",
    );
    const body = z
      .object({
        runId: z.string().min(1).max(120),
        key: z.string().min(1).max(240),
      })
      .parse(await req.json());

    return json(deleteHumanLabel(body.runId, body.key));
  } catch (e) {
    return failure(e);
  }
}
