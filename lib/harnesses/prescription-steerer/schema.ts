import { z } from "zod";
import { domainIdSchema } from "../../prescription-types";

export const steeringSlotOverrideSchema = z.enum([
  "easy-reinforcement",
  "growth",
  "consolidation",
  "breadth",
  "stretch",
]);

/**
 * Strict OpenAI/Codex-compatible JSON schema for structured steering turns:
 * every property in `properties` is present in `required` (nullable instead of optional).
 */
export const prescriptionSteererModelSchema = z
  .object({
    reply: z.string().trim().min(1).max(2000),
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
        focusDomains: z.array(domainIdSchema).max(3).nullable(),
        mutedDomains: z.array(domainIdSchema).nullable(),
        maxMinutes: z.number().int().min(10).max(45).nullable(),
        freeTextPreference: z.string().trim().min(1).max(400).nullable(),
      })
      .strict()
      .nullable(),
  })
  .strict();

export type PrescriptionSteererModelOutput = z.infer<
  typeof prescriptionSteererModelSchema
>;

/** Normalized consumer schema preserving optional override/preference semantics. */
export const coachSteeringSchema = z
  .object({
    reply: z.string().trim().min(1).max(2000),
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
        focusDomains: z.array(domainIdSchema).max(3).optional(),
        mutedDomains: z.array(domainIdSchema).optional(),
        maxMinutes: z.number().int().min(10).max(45).optional(),
        freeTextPreference: z.string().trim().min(1).max(400).optional(),
      })
      .strict()
      .optional(),
  })
  .strict();

export type PrescriptionSteererOutput = z.infer<typeof coachSteeringSchema>;

function stripNullFields<T extends Record<string, unknown>>(
  obj: T | null | undefined,
): Record<string, unknown> | undefined {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return undefined;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== null && v !== undefined) out[k] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/**
 * Accepts either strict nullable model JSON or legacy optional JSON, converts nulls
 * to undefined, drops empty override/proposedPreference containers, and validates.
 */
export function normalizePrescriptionSteererOutput(
  raw: unknown,
): PrescriptionSteererOutput {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return coachSteeringSchema.parse(raw);
  }
  const src = raw as Record<string, unknown>;
  const normalized: Record<string, unknown> = {
    reply: src.reply,
  };
  const override = stripNullFields(
    src.override as Record<string, unknown> | null | undefined,
  );
  if (override) normalized.override = override;
  const proposedPreference = stripNullFields(
    src.proposedPreference as Record<string, unknown> | null | undefined,
  );
  if (proposedPreference) normalized.proposedPreference = proposedPreference;
  return coachSteeringSchema.parse(normalized);
}
