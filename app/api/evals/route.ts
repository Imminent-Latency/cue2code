import { z } from "zod";
import {
  compareEvalRuns,
  compareStageBVsStageC,
  getEvalLeaderboard,
  getEvalRunDetail,
  getRecommendation,
  listEvalRuns,
  listRecommendations,
} from "@/lib/eval-suite-store";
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
        run: z.string().min(1).max(120).optional(),
        baseline: z.string().min(1).max(120).optional(),
        candidate: z.string().min(1).max(120).optional(),
        leaderboard: z
          .enum([
            "auditor",
            "question-review",
            "reference-help",
            "debrief",
            "rating",
            "opening",
            "checkpoint",
            "rollout",
          ])
          .optional(),
        preset: z.string().min(1).max(60).optional(),
        exclude: z.string().max(400).optional(),
        doc: z.string().min(1).max(120).optional(),
      })
      .parse(Object.fromEntries(new URL(req.url).searchParams));

    const excludeModels = q.exclude
      ? q.exclude
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 20)
      : undefined;

    if (q.doc) {
      return json({
        doc: getRecommendation(q.doc),
        docs: listRecommendations(),
      });
    }
    if (q.leaderboard) {
      return json({
        leaderboard: getEvalLeaderboard(q.leaderboard, q.preset),
      });
    }
    if (q.preset === "stage-b-vs-c") {
      return json({
        comparison: compareStageBVsStageC({ excludeModels }),
      });
    }
    if (q.baseline && q.candidate) {
      return json({
        comparison: compareEvalRuns(q.baseline, q.candidate, { excludeModels }),
      });
    }
    if (q.run) {
      return json({
        detail: getEvalRunDetail(q.run),
      });
    }

    return json({
      runs: listEvalRuns(),
      docs: listRecommendations(),
    });
  } catch (e) {
    return failure(e);
  }
}
