import {
  agent,
  AgentRuntime,
  codexAppServerArgs,
  codexModelProvider,
  learnerOptions,
  stripInternalAuditFields,
  type RuntimeToolContext,
} from "./agent-runtime";
import type { AgentChoice } from "./agent-settings";
import { synthesizeDebrief } from "./harnesses/debrief-synthesizer";
import { coach } from "./harnesses/focused-coach";
import {
  makeReviewStageRunner,
  prepareQuestionReview,
  type ReflectionNotebookOptions,
} from "./harnesses/question-review";
import { answerReferenceHelp } from "./harnesses/reference-help";
import {
  buildReflectionConversationGuide,
  canReuseFollowUpQuestionReview,
  isMetaReflectionMessage,
  reflect,
  sanitizeQuestionTrackingIds,
} from "./harnesses/reflection-turn";
import {
  analyzeAttemptSolvingChunk,
  runBackgroundSolvingCheck,
  scheduleBackgroundSolvingCheck,
} from "./harnesses/solving-chunks";
import type { LanguageId } from "./languages";
import type { LearnerMemory } from "./learner-memory";
import type { Attempt, EditorChatContext, Evaluation } from "./types";

export {
  agent,
  AgentRuntime,
  analyzeAttemptSolvingChunk,
  buildReflectionConversationGuide,
  canReuseFollowUpQuestionReview,
  coach,
  codexAppServerArgs,
  codexModelProvider,
  isMetaReflectionMessage,
  makeReviewStageRunner,
  prepareQuestionReview,
  reflect,
  runBackgroundSolvingCheck,
  sanitizeQuestionTrackingIds,
  scheduleBackgroundSolvingCheck,
  stripInternalAuditFields,
  type ReflectionNotebookOptions,
  type RuntimeToolContext,
};

/**
 * Legacy-compatible post-reflection evaluation entry point, backed by the
 * standalone debrief-synthesizer harness.
 */
export async function evaluate(
  a: Attempt,
  memory?: LearnerMemory,
  override?: Partial<AgentChoice>,
): Promise<Evaluation> {
  return synthesizeDebrief(a, {
    executeTurn: async ({
      instructions,
      context,
      outputSchema,
      attempt,
      timeoutMs,
      normalizeOutput,
      validateOutput,
    }) => {
      const res = await agent().run(
        "evaluator",
        instructions,
        context,
        outputSchema,
        attempt,
        override,
        {
          ...(await learnerOptions(attempt, "evaluator", memory)),
          disableResearch: true,
          skipEvidenceAudit: true,
          maxToolRounds: 2,
          ...(timeoutMs ? { timeoutMs } : {}),
          normalizeOutput,
          validateOutput,
          traceKind: "evaluation-reply",
        },
      );
      return {
        value: res.value,
        model: res.model,
        effort: res.effort,
        research: res.research,
      };
    },
  });
}

/**
 * Legacy-compatible IDE reference help entry point, backed by the
 * language-agnostic reference-help harness.
 */
export async function answerJavaReference(
  question: string,
  history: {
    question: string;
    answer?: string;
    editor?: EditorChatContext;
  }[],
  editor?: EditorChatContext,
  override?: Partial<AgentChoice>,
  language: LanguageId | string = "java",
) {
  return answerReferenceHelp(
    {
      question,
      history,
      editor,
      override,
      language,
    },
    {
      executeTurn: async ({
        instructions,
        payload,
        outputSchema,
        override: turnOverride,
        language: turnLanguage,
        tools,
        maxToolRounds,
        timeoutMs,
        signal,
      }) => {
        const runtimeTools: RuntimeToolContext = {
          definitions: tools.definitions.map((t) => ({
            type: "function",
            name: t.name,
            description: t.description,
            inputSchema: t.inputSchema,
          })),
          handle: async (name, toolInput) => {
            const res = await tools.handle(name, toolInput);
            if (!res.ok) {
              const msg =
                typeof (res.data as any)?.error === "string"
                  ? (res.data as any).error
                  : "Reference tool error";
              throw new Error(msg);
            }
            return res.data;
          },
        };
        const result = await agent().run(
          "java reference",
          instructions,
          payload,
          outputSchema,
          undefined,
          turnOverride,
          {
            language: turnLanguage,
            tools: runtimeTools,
            disableResearch: true,
            skipEvidenceAudit: true,
            maxToolRounds,
            timeoutMs,
            signal,
            traceKind: "reference-help",
          },
        );
        return {
          value: result.value,
          model: result.model,
          effort: result.effort,
          sources: result.sources,
        };
      },
    },
  );
}
