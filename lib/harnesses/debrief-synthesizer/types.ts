import type { ResearchBundle } from "../../research-types";
import type { Attempt, Evaluation } from "../../types";

export type DebriefExecutorArgs = {
  instructions: string;
  context: Record<string, unknown>;
  outputSchema: Record<string, unknown>;
  attempt: Attempt;
  timeoutMs?: number;
  normalizeOutput: (raw: unknown) => unknown;
  validateOutput: (value: unknown) => void;
};

export type DebriefExecutorResult = {
  value: unknown;
  model: string;
  effort?: string;
  research?: ResearchBundle;
};

export type DebriefTurnExecutor = (
  args: DebriefExecutorArgs,
) => Promise<DebriefExecutorResult>;

export type SynthesizeDebriefResult = Evaluation;
