import { z } from "zod";
import type { QuestionReview } from "../../question-review";
import { reflectionTurnOutputSchema } from "./schema";

export function sanitizeQuestionTrackingIds(
  ids: { askedQuestionIds?: string[]; surfacedQuestionIds?: string[] },
  questionReview: QuestionReview,
) {
  const byId = new Map(
    questionReview.questions.map((q) => [q.question.id, q]),
  );
  const cleanAsked: string[] = [];
  const droppedAsked: string[] = [];
  const seenAsked = new Set<string>();
  for (const id of ids.askedQuestionIds ?? []) {
    if (!byId.has(id) || seenAsked.has(id)) {
      droppedAsked.push(id);
      continue;
    }
    seenAsked.add(id);
    if (cleanAsked.length < 4) cleanAsked.push(id);
    else droppedAsked.push(id);
  }
  const cleanSurfaced: string[] = [];
  const droppedSurfaced: string[] = [];
  const seenSurfaced = new Set<string>();
  for (const id of ids.surfacedQuestionIds ?? []) {
    const entry = byId.get(id);
    if (
      !entry ||
      seenSurfaced.has(id) ||
      !["accept", "qualify"].includes(entry.verdict.decision)
    ) {
      droppedSurfaced.push(id);
      continue;
    }
    seenSurfaced.add(id);
    if (cleanSurfaced.length < 12) cleanSurfaced.push(id);
    else droppedSurfaced.push(id);
  }
  return {
    askedQuestionIds: cleanAsked,
    surfacedQuestionIds: cleanSurfaced,
    droppedAsked,
    droppedSurfaced,
  };
}

export function buildReflectionTurnSchema(questionReview: QuestionReview) {
  const allQuestionIds = questionReview.questions.map((q) => q.question.id);
  const verifiedQuestionIds = questionReview.questions
    .filter((q) => ["accept", "qualify"].includes(q.verdict.decision))
    .map((q) => q.question.id);
  return {
    allQuestionIds,
    verifiedQuestionIds,
    turnOutputSchema: reflectionTurnOutputSchema.extend({
      askedQuestionIds: allQuestionIds.length
        ? z
            .array(z.enum(allQuestionIds as [string, ...string[]]))
            .max(Math.min(4, allQuestionIds.length))
        : z.array(z.string()).max(0),
      surfacedQuestionIds: verifiedQuestionIds.length
        ? z
            .array(z.enum(verifiedQuestionIds as [string, ...string[]]))
            .max(Math.min(12, verifiedQuestionIds.length))
        : z.array(z.string()).max(0),
    }),
  };
}

export function attachTurnQuestionReview<
  T extends {
    askedQuestionIds?: string[];
    surfacedQuestionIds?: string[];
    coachingSelectionNote?: string;
    evaluation: { questionReview?: QuestionReview };
  },
>(result: T, questionReview: QuestionReview): T {
  const tracked = sanitizeQuestionTrackingIds(result, questionReview);
  result.askedQuestionIds = tracked.askedQuestionIds;
  result.surfacedQuestionIds = tracked.surfacedQuestionIds;
  result.evaluation.questionReview = {
    ...structuredClone(questionReview),
    coachNote: result.coachingSelectionNote,
    turnAskedIds: tracked.askedQuestionIds,
    turnSurfacedIds: tracked.surfacedQuestionIds.slice(0, 6),
  };
  return result;
}
