import { z } from "zod";
import { AiFeedbackStore } from "@/lib/ai-feedback";
import {
  feedbackInteractionKinds,
  feedbackSentiments,
} from "@/lib/ai-feedback-types";
import { failure, json, localRequest } from "@/lib/http";

export const runtime = "nodejs";

export async function GET(req: Request) {
  try {
    await localRequest(req);
    const params = Object.fromEntries(new URL(req.url).searchParams);
    const q = z
      .object({
        id: z.string().uuid().optional(),
        attemptId: z.string().uuid().optional(),
        subjectKeys: z.string().max(8000).optional(),
        kind: z.enum(feedbackInteractionKinds).optional(),
        sentiment: z.enum(feedbackSentiments).optional(),
        format: z.enum(["json", "jsonl"]).optional(),
        offset: z.coerce.number().int().min(0).max(1_000_000).default(0),
      })
      .parse(params);

    const feedback = await AiFeedbackStore.open();

    if (q.id) {
      return json(await feedback.get(q.id));
    }

    if (q.format === "jsonl") {
      const body = await feedback.exportJsonl({
        kind: q.kind,
        sentiment: q.sentiment,
      });
      return new Response(body, {
        status: 200,
        headers: {
          "Content-Type": "application/x-ndjson; charset=utf-8",
          "Content-Disposition":
            'attachment; filename="cue2code-ai-feedback.jsonl"',
          "Cache-Control": "no-store",
        },
      });
    }

    if (q.subjectKeys) {
      const keys = q.subjectKeys
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
      return json({ bySubjectKey: await feedback.forSubjectKeys(keys) });
    }

    if (q.attemptId && !q.kind && !q.sentiment) {
      return json({ items: await feedback.forAttempt(q.attemptId) });
    }

    return json(
      await feedback.list({
        kind: q.kind,
        sentiment: q.sentiment,
        attemptId: q.attemptId,
        offset: q.offset,
      }),
    );
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = await req.json();
    if (body?.action !== "upsert") {
      throw new Error("Choose a supported feedback action.");
    }
    const feedback = await AiFeedbackStore.open();
    return json({ item: await feedback.upsert(body.feedback) });
  } catch (e) {
    return failure(e);
  }
}
