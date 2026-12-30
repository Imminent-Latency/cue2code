import { z } from "zod";
import { domainIdSchema } from "../../prescription-types";
import { steeringSlotOverrideSchema } from "../prescription-steerer/schema";
import {
  todayActionOverrideSchema,
  todayQuickActionSchema,
  todayRatingSnapshotFocusSchema,
  type TodayQuickAction,
} from "../../today-chat-types";

const actionOverrideModelSchema = z
  .object({
    domainOverride: domainIdSchema.nullable(),
    domainPoolOverride: z.array(domainIdSchema).min(2).max(5).nullable(),
    slotOverride: steeringSlotOverrideSchema.nullable(),
    maxMinutes: z.number().int().min(10).max(45).nullable(),
  })
  .strict();

const quickActionModelSchema = z
  .object({
    kind: z.enum(["override", "another-problem", "prompt", "navigate"]),
    label: z.string().trim().min(1).max(60),
    prompt: z.string().trim().min(1).max(500).nullable(),
    target: z.enum(["progress", "puzzles", "connections", "demo"]).nullable(),
    override: actionOverrideModelSchema.nullable(),
  })
  .strict();

/**
 * Strict OpenAI/Codex-compatible JSON schema for Today Cue turns:
 * every property in `properties` is present in `required` (nullable instead
 * of optional) and avoids discriminated unions in the raw model contract.
 */
export const todayCueModelSchema = z
  .object({
    reply: z.string().trim().min(1).max(2500),
    override: z
      .object({
        domainOverride: domainIdSchema.nullable(),
        domainPoolOverride: z.array(domainIdSchema).min(2).max(5).nullable(),
        slotOverride: steeringSlotOverrideSchema.nullable(),
        maxMinutes: z.number().int().min(10).max(45).nullable(),
        excludeSlug: z.string().regex(/^[a-z0-9-]+$/).nullable(),
      })
      .strict()
      .nullable(),
    proposedPreference: z
      .object({
        summary: z.string().trim().min(1).max(300),
        focusDomains: z.array(domainIdSchema).max(3).nullable(),
        mutedDomains: z.array(domainIdSchema).max(13).nullable(),
        maxMinutes: z.number().int().min(10).max(45).nullable(),
        freeTextPreference: z.string().trim().min(1).max(400).nullable(),
      })
      .strict()
      .nullable(),
    surfaces: z
      .object({
        showChallenge: z.boolean(),
        showRatingSnapshot: todayRatingSnapshotFocusSchema.nullable(),
        highlightDomains: z.array(domainIdSchema).max(4).nullable(),
        quickActions: z.array(quickActionModelSchema).max(4).nullable(),
      })
      .strict(),
  })
  .strict();

export type TodayCueModelOutput = z.infer<typeof todayCueModelSchema>;

export const todayCueOutputSchema = z
  .object({
    reply: z.string().trim().min(1).max(2500),
    override: z
      .object({
        domainOverride: domainIdSchema.optional(),
        domainPoolOverride: z.array(domainIdSchema).min(2).max(5).optional(),
        slotOverride: steeringSlotOverrideSchema.optional(),
        maxMinutes: z.number().int().min(10).max(45).optional(),
        excludeSlug: z.string().regex(/^[a-z0-9-]+$/).optional(),
      })
      .strict()
      .optional(),
    proposedPreference: z
      .object({
        summary: z.string().trim().min(1).max(300),
        focusDomains: z.array(domainIdSchema).max(3).optional(),
        mutedDomains: z.array(domainIdSchema).max(13).optional(),
        maxMinutes: z.number().int().min(10).max(45).optional(),
        freeTextPreference: z.string().trim().min(1).max(400).optional(),
      })
      .strict()
      .optional(),
    surfaces: z
      .object({
        showChallenge: z.boolean(),
        showRatingSnapshot: todayRatingSnapshotFocusSchema.optional(),
        highlightDomains: z.array(domainIdSchema).max(4).optional(),
        quickActions: z.array(todayQuickActionSchema).max(4),
      })
      .strict(),
  })
  .strict();

export type TodayCueOutput = z.infer<typeof todayCueOutputSchema>;

function stripNullFields(
  obj: Record<string, unknown> | null | undefined,
): Record<string, unknown> | undefined {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeQuickActions(rawActions: unknown): TodayQuickAction[] {
  if (!Array.isArray(rawActions)) return [];
  const out: TodayQuickAction[] = [];
  for (const entry of rawActions) {
    if (!entry || typeof entry !== "object" || Array.isArray(entry)) continue;
    const item = entry as Record<string, unknown>;
    const label = typeof item.label === "string" ? item.label.trim() : "";
    if (!label) continue;
    if (item.kind === "another-problem") {
      const parsed = todayQuickActionSchema.safeParse({ kind: "another-problem", label });
      if (parsed.success) out.push(parsed.data);
    } else if (item.kind === "prompt") {
      const prompt = typeof item.prompt === "string" ? item.prompt.trim() : "";
      if (!prompt) continue;
      const parsed = todayQuickActionSchema.safeParse({ kind: "prompt", label, prompt });
      if (parsed.success) out.push(parsed.data);
    } else if (item.kind === "navigate") {
      const parsed = todayQuickActionSchema.safeParse({
        kind: "navigate",
        label,
        target: item.target,
      });
      if (parsed.success) out.push(parsed.data);
    } else if (item.kind === "override") {
      const cleaned = stripNullFields(
        item.override as Record<string, unknown> | null | undefined,
      );
      if (!cleaned) continue;
      const parsedOverride = todayActionOverrideSchema.safeParse(cleaned);
      if (!parsedOverride.success) continue;
      const parsed = todayQuickActionSchema.safeParse({
        kind: "override",
        label,
        override: parsedOverride.data,
      });
      if (parsed.success) out.push(parsed.data);
    }
    if (out.length >= 4) break;
  }
  return out;
}

export function normalizeTodayCueOutput(raw: unknown): TodayCueOutput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return todayCueOutputSchema.parse(raw);
  }
  const src = raw as Record<string, unknown>;
  const override = stripNullFields(
    src.override as Record<string, unknown> | null | undefined,
  );
  const rawProp =
    src.proposedPreference &&
    typeof src.proposedPreference === "object" &&
    !Array.isArray(src.proposedPreference)
      ? stripNullFields(src.proposedPreference as Record<string, unknown>)
      : undefined;
  const proposedPreference =
    rawProp && typeof rawProp.summary === "string" && rawProp.summary.trim()
      ? rawProp
      : undefined;
  const rawSurfaces =
    src.surfaces && typeof src.surfaces === "object" && !Array.isArray(src.surfaces)
      ? (src.surfaces as Record<string, unknown>)
      : {};
  const surfaces: Record<string, unknown> = {
    showChallenge: Boolean(rawSurfaces.showChallenge),
    quickActions: normalizeQuickActions(rawSurfaces.quickActions),
  };
  if (rawSurfaces.showRatingSnapshot != null) {
    surfaces.showRatingSnapshot = rawSurfaces.showRatingSnapshot;
  }
  if (Array.isArray(rawSurfaces.highlightDomains) && rawSurfaces.highlightDomains.length > 0) {
    surfaces.highlightDomains = rawSurfaces.highlightDomains;
  }

  return todayCueOutputSchema.parse({
    reply: src.reply,
    ...(override ? { override } : {}),
    ...(proposedPreference ? { proposedPreference } : {}),
    surfaces,
  });
}
