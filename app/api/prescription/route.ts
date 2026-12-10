import { z } from "zod";
import { database } from "@/lib/store";
import { localRequest, json, failure } from "@/lib/http";
import {
  answerCatalogRequest,
  coachPrescription,
  prescriptionStatus,
  revealPrescriptionSpoiler,
  startPrescription,
} from "@/lib/prescription";
import { activeProfileId, sandboxMode } from "@/lib/practice-storage.mjs";
import { resolveProfileLanguage } from "@/lib/profiles";
import { languageIdSchema, normalizeLanguage } from "@/lib/languages";
import { domainIdSchema } from "@/lib/prescription-types";
import {
  cancelAndWait,
  PRESCRIPTION_COACH_RUN_KEY,
  registerActiveRun,
  withAbortSignal,
} from "@/lib/agent-abort";
export const runtime = "nodejs";
const overrideSchema = z
  .object({
    domainOverride: domainIdSchema.optional(),
    domainPoolOverride: z.array(domainIdSchema).min(2).max(5).optional(),
    slotOverride: z
      .enum(["easy-reinforcement", "growth", "consolidation", "breadth", "stretch"])
      .optional(),
    maxMinutes: z.number().int().min(10).max(45).optional(),
    excludeSlug: z.string().regex(/^[a-z0-9-]+$/).optional(),
  })
  .strict();
const bodySchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("start"),
      another: z.boolean().default(false),
      language: languageIdSchema.optional(),
      isPremium: z.boolean().default(false),
      override: overrideSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("catalog-result"),
      jobId: z.string().uuid(),
      requestId: z.string().uuid(),
      data: z.unknown().optional(),
      error: z.string().max(2000).optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("coach"),
      message: z.string().trim().min(1).max(2000),
      language: languageIdSchema.optional(),
      isPremium: z.boolean().default(false),
    })
    .strict(),
  z
    .object({
      action: z.literal("stop-coach"),
    })
    .strict(),
  z
    .object({
      action: z.literal("reveal-spoiler"),
      prescriptionId: z.string().uuid(),
    })
    .strict(),
]);
export async function GET(req: Request) {
  try {
    await localRequest(req);
    const url = new URL(req.url);
    const db = await database();
    const rawLang = url.searchParams.get("language");
    const lang = rawLang
      ? normalizeLanguage(rawLang)
      : await resolveProfileLanguage(db, activeProfileId());
    const isPremium = url.searchParams.get("isPremium") === "true";
    return json(await prescriptionStatus(db, undefined, lang, isPremium));
  } catch (e) {
    return failure(e);
  }
}
export async function POST(req: Request) {
  try {
    await localRequest(req);
    if (sandboxMode())
      throw new Error(
        "Open the practice app to get a personalized problem. Test sessions do not guide prescriptions.",
      );
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 400000)
      throw new Error("Catalog response is too large.");
    const body = bodySchema.parse(JSON.parse(raw));
    await localRequest(req);
    const db = await database();
    if (body.action === "start")
      return json(
        await startPrescription(
          db,
          body.another,
          { isPremium: body.isPremium, override: body.override },
          body.language ?? (await resolveProfileLanguage(db, activeProfileId())),
        ),
      );
    if (body.action === "stop-coach") {
      const stopped = await cancelAndWait(PRESCRIPTION_COACH_RUN_KEY, 5000);
      return json({ ok: true, stopped });
    }
    if (body.action === "coach") {
      const activeRun = registerActiveRun(PRESCRIPTION_COACH_RUN_KEY);
      try {
        const lang =
          body.language ?? (await resolveProfileLanguage(db, activeProfileId()));
        return json(
          await withAbortSignal(activeRun.controller.signal, () =>
            coachPrescription(
              db,
              body.message,
              lang,
              body.isPremium,
            ),
          ),
        );
      } finally {
        activeRun.release();
      }
    }
    if (body.action === "reveal-spoiler") {
      await revealPrescriptionSpoiler(db, body.prescriptionId);
      return json({ ok: true });
    }
    answerCatalogRequest(db, body.jobId, body.requestId, body.data, body.error);
    return json({ ok: true });
  } catch (e) {
    return failure(e);
  }
}
