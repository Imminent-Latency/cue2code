import { z } from "zod";
import { AOC_YEAR } from "./aoc-types";
import { SYSTEMSCHECK_MAX_MISSION } from "./systemscheck-types";
import { languageIdSchema } from "./languages";

export const feedbackSentiments = ["great", "good", "mixed", "poor"] as const;
export type FeedbackSentiment = (typeof feedbackSentiments)[number];

export const FEEDBACK_SENTIMENT_META: Record<
  FeedbackSentiment,
  {
    label: string;
    shortLabel: string;
    score: 1 | 2 | 3 | 4;
    polarity: "positive" | "negative";
  }
> = {
  great: {
    label: "Very helpful",
    shortLabel: "Very helpful",
    score: 4,
    polarity: "positive",
  },
  good: {
    label: "Mostly helpful",
    shortLabel: "Helpful",
    score: 3,
    polarity: "positive",
  },
  mixed: {
    label: "Needs work",
    shortLabel: "Needs work",
    score: 2,
    polarity: "negative",
  },
  poor: {
    label: "Not helpful",
    shortLabel: "Not helpful",
    score: 1,
    polarity: "negative",
  },
};

export const feedbackInteractionKinds = [
  "coaching-session",
  "coaching-message",
  "reflection-session",
  "reflection-message",
  "question-review",
  "question-review-item",
  "debrief-evaluation",
  "reference-help",
  "aoc-reference-help",
  "systemscheck-reference-help",
  "prescription",
  "prescription-coach",
] as const;
export type FeedbackInteractionKind = (typeof feedbackInteractionKinds)[number];

export const FEEDBACK_KIND_LABELS: Record<FeedbackInteractionKind, string> = {
  "coaching-session": "Coaching session",
  "coaching-message": "Coaching reply",
  "reflection-session": "Reflection session",
  "reflection-message": "Reflection reply",
  "question-review": "Question & evidence review",
  "question-review-item": "Question review item",
  "debrief-evaluation": "Takeaways & evaluation",
  "reference-help": "Promptbook lookup",
  "aoc-reference-help": "AoC Promptbook lookup",
  "systemscheck-reference-help": "Systems Check Promptbook lookup",
  prescription: "Problem recommendation",
  "prescription-coach": "Recommendation coach",
};

export const aiFeedbackTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("coaching-session"),
    attemptId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal("coaching-message"),
    attemptId: z.string().uuid(),
    messageId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal("reflection-session"),
    attemptId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal("reflection-message"),
    attemptId: z.string().uuid(),
    messageId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal("question-review"),
    attemptId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal("question-review-item"),
    attemptId: z.string().uuid(),
    questionId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal("debrief-evaluation"),
    attemptId: z.string().uuid(),
    createdAt: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal("reference-help"),
    attemptId: z.string().uuid(),
    messageId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal("aoc-reference-help"),
    day: z.number().int().min(1).max(25),
    year: z.number().int().min(2015).max(2100).optional(),
    messageId: z.string().min(1).max(200),
    language: languageIdSchema.optional(),
  }),
  z.object({
    kind: z.literal("systemscheck-reference-help"),
    mission: z.number().int().min(1).max(SYSTEMSCHECK_MAX_MISSION),
    messageId: z.string().min(1).max(200),
    language: languageIdSchema.optional(),
  }),
  z.object({
    kind: z.literal("prescription"),
    prescriptionId: z.string().uuid(),
  }),
  z.object({
    kind: z.literal("prescription-coach"),
    interactionId: z.string().min(1).max(200),
    message: z.string().max(4000),
    reply: z.string().max(8000),
    slug: z.string().max(200).optional(),
    language: languageIdSchema.optional(),
  }),
]);

export type AiFeedbackTarget = z.infer<typeof aiFeedbackTargetSchema>;

export function feedbackSubjectKey(target: AiFeedbackTarget): string {
  switch (target.kind) {
    case "coaching-session":
      return `coaching-session:${target.attemptId}`;
    case "coaching-message":
      return `coaching-message:${target.attemptId}:${target.messageId}`;
    case "reflection-session":
      return `reflection-session:${target.attemptId}`;
    case "reflection-message":
      return `reflection-message:${target.attemptId}:${target.messageId}`;
    case "question-review":
      return `question-review:${target.attemptId}`;
    case "question-review-item":
      return `question-review-item:${target.attemptId}:${target.questionId}`;
    case "debrief-evaluation":
      return `debrief-evaluation:${target.attemptId}:${target.createdAt}`;
    case "reference-help":
      return `reference-help:${target.attemptId}:${target.messageId}`;
    case "aoc-reference-help":
      return `aoc-reference-help:${target.year ?? AOC_YEAR}:${target.day}:${target.messageId}`;
    case "systemscheck-reference-help":
      return `systemscheck-reference-help:${target.mission}:${target.messageId}`;
    case "prescription":
      return `prescription:${target.prescriptionId}`;
    case "prescription-coach":
      return `prescription-coach:${target.interactionId}`;
  }
}

export const aiFeedbackInputSchema = z.object({
  id: z.string().uuid().optional(),
  sentiment: z.enum(feedbackSentiments),
  note: z.string().trim().max(4000).optional(),
  target: aiFeedbackTargetSchema,
});

export type AiFeedbackInput = z.infer<typeof aiFeedbackInputSchema>;

export type AiFeedbackSummary = {
  id: string;
  subjectKey: string;
  createdAt: number;
  updatedAt: number;
  kind: FeedbackInteractionKind;
  sentiment: FeedbackSentiment;
  score: 1 | 2 | 3 | 4;
  polarity: "positive" | "negative";
  note: string;
  title: string;
  mode: "practice" | "test";
  attemptId?: string;
  model?: string;
  effort?: string;
  traceId?: string;
  traceState: "captured" | "unavailable" | "none";
  traceCount: number;
};

export type AiFeedbackRecord = AiFeedbackSummary & {
  bundle: {
    format: "cue2code-ai-feedback";
    version: 1;
    capturedAt: number;
    updatedAt: number;
    target: AiFeedbackTarget;
    context: unknown;
    settingsAtCapture: unknown;
    traces: unknown;
    traceNote: string;
  };
};
