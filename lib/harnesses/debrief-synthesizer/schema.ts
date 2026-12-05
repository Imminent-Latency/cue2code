import { z } from "zod";

export const debriefCitationSchema = z.object({
  messageId: z.string().trim().min(1),
  quote: z.string().trim().min(1).max(3000),
});

export const debriefFindingSchema = z.object({
  skill: z.string().trim().min(1).max(160),
  observation: z.string().trim().min(1).max(1200),
  evidence: z.array(z.number().int().nonnegative()).max(8),
  learnerEvidence: z.array(debriefCitationSchema).max(6),
});

export const debriefMomentSchema = z.object({
  seq: z.number().int().nonnegative(),
  endSeq: z.number().int().nonnegative().nullable(),
  label: z.string().trim().min(1).max(160),
  observation: z.string().trim().min(1).max(900),
  interpretation: z.string().trim().min(1).max(900),
  question: z.string().max(500),
  confidence: z.enum(["low", "medium", "high"]),
});

export const debriefExerciseSchema = z.object({
  skill: z.string().trim().min(1).max(160),
  title: z.string().trim().min(1).max(160),
  prompt: z.string().trim().min(1).max(6000),
  rubric: z.string().trim().min(1).max(3000),
});

/**
 * Strict schema with all keys required (no `.optional()`) so both
 * OpenAI-compatible and Codex structured outputs enforce every field cleanly.
 */
export const debriefOutputSchema = z.object({
  summary: z.string().trim().min(1).max(3000),
  strengths: z.array(debriefFindingSchema).max(3),
  gaps: z.array(debriefFindingSchema).max(2),
  moments: z.array(debriefMomentSchema).max(5),
  exercise: debriefExerciseSchema,
});

export type DebriefOutput = z.infer<typeof debriefOutputSchema>;
