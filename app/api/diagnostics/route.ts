import { z } from "zod";
import { traces } from "@/lib/agent-traces";
import { presentTraceDetail } from "@/lib/agent-trace-presentation";
import { localRequest, json, failure } from "@/lib/http";
import { activeProfileRecord } from "@/lib/practice-storage.mjs";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const q = z
      .object({
        id: z.string().uuid().optional(),
        raw: z.literal("1").optional(),
        export: z.literal("1").optional(),
        usage: z.literal("1").optional(),
        role: z.string().max(100).optional(),
        roles: z.string().max(400).optional(),
        kind: z.string().max(100).optional(),
        roots: z.literal("1").optional(),
        status: z
          .enum(["running", "succeeded", "failed", "interrupted", "timed-out"])
          .optional(),
        mode: z.enum(["practice", "test", "all"]).optional(),
        attemptId: z.string().uuid().optional(),
        offset: z.coerce.number().int().min(0).max(1000000).optional(),
      })
      .parse(Object.fromEntries(new URL(req.url).searchParams));
    const db = await traces();
    if (q.usage) return json(await db.usageSummary(q.mode ?? "practice"));
    if (q.export) {
      const profile = activeProfileRecord();
      return json(await db.export(q.id, { id: profile.id, name: profile.name }));
    }
    if (q.id) {
      const detail = await db.detail(q.id);
      return json(
        q.raw
          ? { ...detail, rawEventCount: detail.events.length, view: "raw" }
          : presentTraceDetail(detail),
      );
    }
    const parsedRoles = q.roles
      ? q.roles
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean)
          .slice(0, 20)
      : undefined;
    return json(
      await db.list({
        ...q,
        mode: q.mode === "all" ? undefined : q.mode,
        rootsOnly: q.roots === "1",
        roles: parsedRoles,
      }),
    );
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  try {
    await localRequest(req);
    const data = z
      .discriminatedUnion("action", [
        z.object({
          action: z.literal("retention"),
          days: z.number().nullable(),
        }),
        z.object({
          action: z.literal("clear"),
          id: z.string().uuid().optional(),
          confirmed: z.literal(true),
        }),
      ])
      .parse(await req.json());
    await localRequest(req);
    const db = await traces();
    return json({
      removed:
        data.action === "clear"
          ? await db.clear(data.id)
          : await db.setRetention(data.days),
      ...(await db.settings()),
    });
  } catch (e) {
    return failure(e);
  }
}
