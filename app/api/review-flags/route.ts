import { z } from "zod";
import { ReviewFlags } from "@/lib/review-flags";
import { localRequest, json, failure } from "@/lib/http";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const q = z
      .object({
        id: z.string().uuid().optional(),
        screenshot: z.string().uuid().optional(),
        attemptId: z.string().uuid().optional(),
        status: z.enum(["open", "resolved"]).optional(),
        offset: z.coerce.number().int().min(0).max(1000000).default(0),
      })
      .parse(Object.fromEntries(new URL(req.url).searchParams));
    const flags = await ReviewFlags.open();
    if (q.screenshot) {
      const img = await flags.getScreenshot(q.screenshot);
      if (!img) {
        return json({ error: "Screenshot not found." }, 404);
      }
      return new Response(new Uint8Array(img.bytes), {
        status: 200,
        headers: {
          "Content-Type": img.mime,
          "Cache-Control": "private, max-age=3600",
        },
      });
    }
    return json(
      q.id
        ? await flags.get(q.id)
        : q.attemptId
          ? { flags: await flags.forAttempt(q.attemptId) }
          : await flags.list(q.status, q.offset),
    );
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = await req.json();
    const flags = await ReviewFlags.open();
    if (body.action === "status") {
      const d = z
        .object({ id: z.string().uuid(), status: z.enum(["open", "resolved"]) })
        .parse(body);
      return json(await flags.setStatus(d.id, d.status));
    }
    if (body.action !== "create")
      throw new Error("Choose a supported review action.");
    return json(await flags.create(body.flag));
  } catch (e) {
    return failure(e);
  }
}
