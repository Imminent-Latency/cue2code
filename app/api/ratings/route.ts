import { z } from "zod";
import { database } from "@/lib/store";
import { failure, json, localRequest } from "@/lib/http";
import { buildRatingProfile } from "@/lib/rating-profile";
import { drainPendingRatingJobs } from "@/lib/rating-worker";
import { domainIdSchema } from "@/lib/prescription-types";
import { languageIdSchema } from "@/lib/languages";
import { setActiveProfileLanguage } from "@/lib/profiles";

export const runtime = "nodejs";

const preferencesSchema = z
  .object({
    focusDomains: z.array(domainIdSchema).max(3),
    mutedDomains: z.array(domainIdSchema),
    maxMinutes: z.number().int().min(10).max(45).optional(),
  })
  .strict();

const postSchema = z.discriminatedUnion("action", [
  z
    .object({
      action: z.literal("set-onboarding"),
      startingTier: z.enum(["foundations", "interview-prep", "experienced"]).optional(),
      welcomeDismissed: z.boolean().optional(),
      language: languageIdSchema.optional(),
      preferences: preferencesSchema.optional(),
    })
    .strict(),
  z
    .object({
      action: z.literal("set-preferences"),
      preferences: preferencesSchema,
    })
    .strict(),
  z
    .object({
      action: z.literal("retry-drain"),
    })
    .strict(),
]);

export async function GET(req: Request) {
  try {
    await localRequest(req);
    return json(await buildRatingProfile(await database()));
  } catch (e) {
    return failure(e);
  }
}

export async function POST(req: Request) {
  try {
    await localRequest(req);
    const body = postSchema.parse(await req.json());
    await localRequest(req);
    const db = await database();
    if (body.action === "set-onboarding") {
      if (body.language !== undefined) {
        await setActiveProfileLanguage(body.language);
      }
      if (body.preferences !== undefined) {
        await db.ratings.setPreferences(body.preferences);
      }
      await db.ratings.setOnboarding({
        ...(body.startingTier !== undefined ? { startingTier: body.startingTier } : {}),
        ...(body.welcomeDismissed !== undefined ? { welcomeDismissed: body.welcomeDismissed } : {}),
      });
    } else if (body.action === "set-preferences") {
      await db.ratings.setPreferences(body.preferences);
    } else {
      await drainPendingRatingJobs(db, { forceRetryFailed: true });
    }
    return json(await buildRatingProfile(db));
  } catch (e) {
    return failure(e);
  }
}
