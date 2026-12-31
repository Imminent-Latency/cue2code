import { z } from "zod";
import { domainIdSchema, type PrescriptionStatus } from "./prescription-types";

export const TODAY_VIEW_MODES = ["cue", "classic"] as const;
export type TodayViewMode = (typeof TODAY_VIEW_MODES)[number];

export const TODAY_MODE_STORAGE_KEY = "c2c:today-mode";

/**
 * Runs before first paint. The server always renders the chat, so a page that will
 * switch to the classic view hides it until then (`data-today-mode` in globals.css).
 */
export const TODAY_MODE_BOOTSTRAP_SCRIPT = `;(()=>{try{if(localStorage.getItem("${TODAY_MODE_STORAGE_KEY}")==="classic")document.documentElement.dataset.todayMode="classic"}catch{}})();`;

export function readStoredTodayMode(
  fallback: TodayViewMode = "cue",
): TodayViewMode {
  if (typeof window === "undefined") return fallback;
  try {
    const raw = window.localStorage.getItem(TODAY_MODE_STORAGE_KEY);
    return TODAY_VIEW_MODES.includes(raw as TodayViewMode)
      ? (raw as TodayViewMode)
      : fallback;
  } catch {
    return fallback;
  }
}

export function writeStoredTodayMode(mode: TodayViewMode): void {
  if (typeof window === "undefined") return;
  document.documentElement.dataset.todayMode = mode;
  try {
    window.localStorage.setItem(TODAY_MODE_STORAGE_KEY, mode);
  } catch {
    /* Ignore storage quota or private browsing errors. */
  }
}

export const dayKeySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
export const timeOfDaySchema = z.enum(["morning", "afternoon", "evening"]);
export type TimeOfDay = z.infer<typeof timeOfDaySchema>;

export function localDayKey(now = Date.now()): string {
  const d = new Date(now);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export const todayActionOverrideSchema = z
  .object({
    domainOverride: domainIdSchema.optional(),
    domainPoolOverride: z.array(domainIdSchema).min(2).max(5).optional(),
    slotOverride: z
      .enum(["easy-reinforcement", "growth", "consolidation", "breadth", "stretch"])
      .optional(),
    maxMinutes: z.number().int().min(10).max(45).optional(),
  })
  .strict();

export const todayQuickActionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("override"),
      label: z.string().trim().min(1).max(60),
      override: todayActionOverrideSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("another-problem"),
      label: z.string().trim().min(1).max(60),
    })
    .strict(),
  z
    .object({
      kind: z.literal("prompt"),
      label: z.string().trim().min(1).max(60),
      prompt: z.string().trim().min(1).max(500),
    })
    .strict(),
  z
    .object({
      kind: z.literal("navigate"),
      label: z.string().trim().min(1).max(60),
      target: z.enum(["progress", "puzzles", "connections", "demo"]),
    })
    .strict(),
]);

export type TodayQuickAction = z.infer<typeof todayQuickActionSchema>;

export const todayChallengeSnapshotSchema = z
  .object({
    id: z.string().optional(),
    title: z.string(),
    slug: z.string(),
    difficulty: z.string(),
    minutes: z.number().int().min(1).max(120),
    kind: z.enum(["new-challenge", "revisit"]).optional(),
  })
  .strict();

export type TodayChallengeSnapshot = z.infer<typeof todayChallengeSnapshotSchema>;

export const todayRatingSnapshotFocusSchema = z.enum([
  "overview",
  "weakest",
  "recall",
  "recent",
]);

export type TodayRatingSnapshotFocus = z.infer<typeof todayRatingSnapshotFocusSchema>;

export const todayChatBlockSchema = z.discriminatedUnion("type", [
  z
    .object({
      type: z.literal("challenge"),
      mode: z.enum(["current", "updated"]),
      snapshot: todayChallengeSnapshotSchema.optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("action-row"),
      actions: z.array(todayQuickActionSchema).min(1).max(5),
    })
    .strict(),
  z
    .object({
      type: z.literal("preference-proposal"),
      proposalId: z.string().min(1),
      summary: z.string().trim().min(1).max(300),
      status: z.enum(["pending", "applied", "dismissed"]),
      focusDomains: z.array(domainIdSchema).max(3).optional(),
      mutedDomains: z.array(domainIdSchema).max(13).optional(),
      maxMinutes: z.number().int().min(10).max(45).optional(),
      freeTextPreference: z.string().trim().min(1).max(400).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("rating-snapshot"),
      focus: todayRatingSnapshotFocusSchema,
      highlightDomains: z.array(domainIdSchema).max(4).optional(),
    })
    .strict(),
  z
    .object({
      type: z.literal("setup-blocker"),
    })
    .strict(),
]);

export type TodayChatBlock = z.infer<typeof todayChatBlockSchema>;

export const todayChatMessageMetaSchema = z
  .object({
    opening: z.boolean().optional(),
    spoilerLeaked: z.boolean().optional(),
    rewritten: z.boolean().optional(),
    overrideApplied: z.boolean().optional(),
  })
  .strict();

export const todayChatMessageSchema = z
  .object({
    id: z.string(),
    dayKey: dayKeySchema,
    seq: z.number().int().min(1),
    role: z.enum(["user", "assistant"]),
    text: z.string(),
    blocks: z.array(todayChatBlockSchema),
    createdAt: z.number(),
    meta: todayChatMessageMetaSchema.optional(),
  })
  .strict();

export type TodayChatMessage = z.infer<typeof todayChatMessageSchema>;

export type TodayChatResponse = {
  dayKey: string;
  messages: TodayChatMessage[];
  sandbox?: boolean;
  userMessage?: TodayChatMessage;
  assistantMessage?: TodayChatMessage;
  prescriptionStatus?: PrescriptionStatus;
};
