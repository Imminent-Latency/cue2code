import { z } from "zod";
import { c2cEnv } from "../../env.mjs";
import { throwIfAborted } from "../../agent-abort";
import { AgentEvidence } from "../../agent-evidence";
import { agent, type AgentRuntime, type RuntimeToolContext } from "../../agent-runtime";
import type { AgentChoice } from "../../agent-settings";
import { baselineAgentModel, readAgentSettings } from "../../agent-settings-store";
import type { QuestionReview } from "../../question-review";
import {
  questionRecordingHash,
  reviewQuestions,
  type ReviewStageRunner,
} from "../../question-review-runner";
import {
  cacheNotebookCheckpoint,
  getCachedNotebookCheckpoint,
  notebookPolicy,
  notebookToolDefinition,
  ReflectionNotebook,
  reflectionNotebookEnabled,
  type NotebookBackend,
  type NotebookCheckpoint,
} from "../../reflection-notebook";
import type { ResearchSource } from "../../research-types";
import type { RevisitHistoryContext } from "../../revisit-chain";
import type { Attempt } from "../../types";
import {
  collectVerifiedReviewSources,
  normalizeAnswerInPlace,
  normalizeCoverageQuestionIds,
  normalizeJudgmentVerdictInPlace,
  resolveAssistanceId,
  resolveLearnerQuoteMatch,
  sanitizeTechnicalClaimsForReview,
} from "./receipt-validator";
import {
  QUESTION_GEN_MAX_ROUNDS,
  QUESTION_STAGE_MAX_ROUNDS,
  createQuestionReviewTools,
} from "./tools";

export type ReflectionNotebookOptions = {
  enabled?: boolean;
  backend?: NotebookBackend;
  checkpoint?: NotebookCheckpoint;
  useCache?: boolean;
  onCheckpoint?: (cp: NotebookCheckpoint) => void;
};

export function createNotebookToolContext(
  notebook: ReflectionNotebook,
  stage: string,
  branchId: string | undefined,
  getEvidence: () => AgentEvidence | undefined,
): RuntimeToolContext {
  const argsSchema = z.object({
    code: z.string().min(1),
    purpose: z.string().optional(),
  });
  return {
    definitions: [notebookToolDefinition],
    handle: async (name: string, input: unknown) => {
      if (name !== notebookToolDefinition.name)
        throw new Error(`Unsupported notebook tool: ${name}`);
      const parsed = argsSchema.parse(input);
      return notebook.executeCell(parsed.code, {
        stage,
        branchId,
        purpose: parsed.purpose,
        evidence: getEvidence(),
      });
    },
  };
}

export function makeReviewStageRunner(
  a: Attempt,
  choice: AgentChoice,
  runtime: Pick<AgentRuntime, "run"> = agent(),
): ReviewStageRunner {
  const inheritedById = new Map<string, ResearchSource>();
  const mergeStageSources = (sources?: ResearchSource[]) => {
    for (const s of sources ?? []) {
      if (s?.id && !inheritedById.has(s.id)) {
        inheritedById.set(s.id, { ...s });
      }
    }
  };
  mergeStageSources(a.reflection?.questionReview?.sources);
  mergeStageSources((a.solvingChunks ?? []).flatMap((c) => c.sources ?? []));
  mergeStageSources(
    (a.javaHelp ?? []).flatMap((h) =>
      h.deliveredAt ? (h.research?.sources ?? []) : [],
    ),
  );

  return async (traceKind, policy, input, schema, validateOutput, stageOpts) => {
    const nb = stageOpts?.notebook;
    const stageInherited =
      traceKind === "question-generation"
        ? undefined
        : [...inheritedById.values()];
    const maxToolRounds =
      traceKind === "question-generation"
        ? QUESTION_GEN_MAX_ROUNDS
        : QUESTION_STAGE_MAX_ROUNDS;
    let activeEvidence = new AgentEvidence(a);

    const questionKinds = new Map<string, string>();
    const prevIds = new Set<string>();
    const rawQuestions = (input as Record<string, any> | null | undefined)?.questions;
    if (Array.isArray(rawQuestions)) {
      for (const q of rawQuestions) {
        if (q && typeof q === "object" && typeof q.id === "string") {
          prevIds.add(q.id);
          if (typeof q.kind === "string") {
            questionKinds.set(q.id, q.kind);
          }
        }
      }
    }
    const rawPrevQuestions =
      (input as Record<string, any> | null | undefined)?.previous?.questions ??
      (input as Record<string, any> | null | undefined)?.previousReviewed?.questions;
    if (Array.isArray(rawPrevQuestions)) {
      for (const q of rawPrevQuestions) {
        if (q && typeof q === "object" && typeof q.id === "string") {
          prevIds.add(q.id);
        }
      }
    }

    const normalizeReviewStageOutput = (
      val: unknown,
      verifiedSources?: ResearchSource[],
    ) => {
      const fixRefs = (refs: any, clearSourceUrls = false) => {
        if (!refs || typeof refs !== "object") return;
        refs.sequences = Array.isArray(refs.sequences) ? refs.sequences : [];
        if (!Array.isArray(refs.learner)) {
          refs.learner = [];
        } else {
          const normalizedLearner: any[] = [];
          for (const c of refs.learner) {
            if (typeof c === "string") {
              const res = resolveLearnerQuoteMatch(a, "__bare__", c);
              if (
                res.matched &&
                res.canonicalId &&
                res.canonicalQuote !== undefined
              ) {
                normalizedLearner.push({
                  messageId: res.canonicalId,
                  quote: res.canonicalQuote,
                });
              }
              continue;
            }
            if (!c || typeof c !== "object") continue;
            const res = resolveLearnerQuoteMatch(
              a,
              String(c.messageId ?? ""),
              String(c.quote ?? ""),
            );
            normalizedLearner.push(
              res.matched
                ? {
                    ...c,
                    ...(res.canonicalId ? { messageId: res.canonicalId } : {}),
                    ...(res.canonicalQuote !== undefined
                      ? { quote: res.canonicalQuote }
                      : {}),
                  }
                : c,
            );
          }
          refs.learner = normalizedLearner;
        }
        if (!Array.isArray(refs.assistanceIds)) {
          refs.assistanceIds = [];
        } else {
          refs.assistanceIds = [
            ...new Set(
              refs.assistanceIds
                .map((id: unknown) => resolveAssistanceId(a, String(id ?? "")))
                .filter((id: string | undefined): id is string => Boolean(id)),
            ),
          ];
        }
        refs.sourceUrls = clearSourceUrls
          ? []
          : Array.isArray(refs.sourceUrls)
            ? refs.sourceUrls
            : [];
      };

      if (traceKind === "question-generation") {
        if (!val || typeof val !== "object" || Array.isArray(val)) return val;
        const cloned = structuredClone(val) as Record<string, any>;
        if (!Array.isArray(cloned.refreshIds)) cloned.refreshIds = [];
        const knownIds = new Set<string>(prevIds);
        if (Array.isArray(cloned.questions)) {
          for (const q of cloned.questions) {
            if (q && typeof q === "object") {
              if (typeof q.id === "string" && q.id.trim()) {
                knownIds.add(q.id.trim());
              }
              if (!q.anchors || typeof q.anchors !== "object") q.anchors = {};
              fixRefs(q.anchors, true);
            }
          }
        }
        normalizeCoverageQuestionIds(cloned.coverage, knownIds);
        return cloned;
      }

      const merged = collectVerifiedReviewSources(a, undefined, [
        ...inheritedById.values(),
        ...(verifiedSources ?? []),
      ]);
      const valWithClaims =
        val &&
        typeof val === "object" &&
        !Array.isArray(val) &&
        !Array.isArray((val as Record<string, unknown>).technicalClaims)
          ? { ...(val as Record<string, unknown>), technicalClaims: [] }
          : val;
      const { value: sanitized } = sanitizeTechnicalClaimsForReview(
        valWithClaims,
        merged,
      );
      if (
        !sanitized ||
        typeof sanitized !== "object" ||
        Array.isArray(sanitized)
      ) {
        return sanitized;
      }
      const obj = sanitized as Record<string, any>;
      const items = Array.isArray(obj.answers)
        ? obj.answers
        : Array.isArray(obj.verdicts)
          ? obj.verdicts
          : null;
      if (items) {
        for (const item of items) {
          if (!item || typeof item !== "object") continue;
          if (!item.supporting || typeof item.supporting !== "object") {
            item.supporting = {};
          }
          if (!item.conflicting || typeof item.conflicting !== "object") {
            item.conflicting = {};
          }
          if (!Array.isArray(item.alternatives)) item.alternatives = [];
          if (item.uncertainty === undefined) item.uncertainty = null;
          fixRefs(item.supporting);
          fixRefs(item.conflicting);
          const qKind =
            typeof item.questionId === "string"
              ? questionKinds.get(item.questionId)
              : undefined;
          if (traceKind === "question-judgment") {
            normalizeJudgmentVerdictInPlace(item, qKind);
          } else {
            normalizeAnswerInPlace(item, qKind);
          }
        }
      }
      if (traceKind === "question-judgment") {
        if (!Array.isArray(obj.refreshIds)) obj.refreshIds = [];
        if (!Array.isArray(obj.missingQuestions)) obj.missingQuestions = [];
        if (!Array.isArray(obj.limitations)) obj.limitations = [];
        const knownIds = new Set<string>(prevIds);
        for (const q of obj.missingQuestions) {
          if (q && typeof q === "object") {
            if (typeof q.id === "string" && q.id.trim()) {
              knownIds.add(q.id.trim());
            }
            if (!q.anchors || typeof q.anchors !== "object") q.anchors = {};
            fixRefs(q.anchors, true);
          }
        }
        normalizeCoverageQuestionIds(obj.coverage, knownIds);
        if (
          obj.coverageComplete === true &&
          ((Array.isArray(obj.missingQuestions) && obj.missingQuestions.length > 0) ||
            (Array.isArray(obj.refreshIds) && obj.refreshIds.length > 0))
        ) {
          obj.coverageComplete = false;
        }
      }
      return obj;
    };

    if (nb) {
      const nbTools = createNotebookToolContext(
        nb,
        traceKind,
        stageOpts?.branchId,
        () => activeEvidence,
      );
      const result = await runtime.run(
        "reflection coach",
        `${policy}\n\n${notebookPolicy}`,
        input,
        schema,
        a,
        choice,
        {
          traceKind,
          skipEvidenceAudit: true,
          timeoutMs: 300000,
          maxToolRounds,
          inheritedSources: stageInherited,
          normalizeOutput: normalizeReviewStageOutput,
          validateOutput,
          onEvidenceCreated: (ev) => {
            activeEvidence = ev;
            nb.setEvidence(ev);
          },
          ...(traceKind === "question-generation"
            ? { tools: nbTools }
            : { extraTools: nbTools, omitReadEvidence: true }),
        },
      );
      mergeStageSources(result.research?.sources);
      return { ...result, retrievedEvidence: activeEvidence.bundle() };
    }

    const qrTools = createQuestionReviewTools(a, () => activeEvidence);
    const result = await runtime.run(
      "reflection coach",
      policy,
      input,
      schema,
      a,
      choice,
      {
        traceKind,
        skipEvidenceAudit: true,
        timeoutMs: 300000,
        maxToolRounds,
        inheritedSources: stageInherited,
        normalizeOutput: normalizeReviewStageOutput,
        validateOutput,
        onEvidenceCreated: (ev) => {
          activeEvidence = ev;
        },
        ...(traceKind === "question-generation"
          ? { tools: qrTools }
          : { extraTools: qrTools, omitReadEvidence: true }),
      },
    );
    mergeStageSources(result.research?.sources);
    return { ...result, retrievedEvidence: activeEvidence.bundle() };
  };
}

export function questionReviewNotebookEnabled(override?: boolean): boolean {
  return override ?? c2cEnv("QR_NOTEBOOK") === "1";
}

export async function prepareQuestionReview(
  a: Attempt,
  override?: Partial<AgentChoice>,
  saveReview?: (review: QuestionReview) => void,
  notebookOpts?: ReflectionNotebookOptions,
  revisitHistory?: RevisitHistoryContext,
) {
  const { resolveAgentChoice } = await import("../../agent-settings");
  const choice = {
    ...resolveAgentChoice(
      readAgentSettings(),
      "reflection coach",
      baselineAgentModel(),
    ),
    ...override,
  };
  const useNotebook = questionReviewNotebookEnabled(notebookOpts?.enabled);
  const recordingHash = questionRecordingHash(a);
  const seedCheckpoint =
    notebookOpts?.checkpoint ??
    (notebookOpts?.useCache === false
      ? undefined
      : getCachedNotebookCheckpoint(a.id, recordingHash));
  const notebook = useNotebook
    ? await ReflectionNotebook.create(a, {
        recordingHash,
        backend: notebookOpts?.backend,
        checkpoint: seedCheckpoint,
      })
    : undefined;
  try {
    const reviewOpts =
      notebook || revisitHistory
        ? {
            ...(notebook ? { notebook } : {}),
            ...(revisitHistory ? { revisitHistory } : {}),
          }
        : undefined;
    const review = await reviewQuestions(
      a,
      makeReviewStageRunner(a, choice),
      choice,
      reviewOpts,
    );
    throwIfAborted();
    saveReview?.(review);
    if (notebook) {
      throwIfAborted();
      const cp = await notebook.checkpoint();
      if (notebookOpts?.useCache !== false) {
        cacheNotebookCheckpoint(cp);
      }
      notebookOpts?.onCheckpoint?.(cp);
    }
    return { review, model: review.model, effort: review.effort };
  } finally {
    await notebook?.close();
  }
}
