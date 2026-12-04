import { DEFAULT_ROUND_BUDGET, type RoundBudget } from "./types";

/** Enforces LLM tool-calling round caps and wall-clock deadline across harnesses. */
export class RoundBudgetGuard {
  private roundsUsed = 0;
  readonly budget: RoundBudget;

  constructor(options: Partial<RoundBudget> & { deadlineMs: number }) {
    this.budget = {
      maxRounds: options.maxRounds ?? DEFAULT_ROUND_BUDGET.maxRounds,
      maxConcurrentTools:
        options.maxConcurrentTools ?? DEFAULT_ROUND_BUDGET.maxConcurrentTools,
      maxBatchOutputBytes:
        options.maxBatchOutputBytes ?? DEFAULT_ROUND_BUDGET.maxBatchOutputBytes,
      ...(options.maxCallsPerRound !== undefined
        ? { maxCallsPerRound: options.maxCallsPerRound }
        : DEFAULT_ROUND_BUDGET.maxCallsPerRound !== undefined
          ? { maxCallsPerRound: DEFAULT_ROUND_BUDGET.maxCallsPerRound }
          : {}),
      deadlineMs: options.deadlineMs,
    };
  }

  get currentRound(): number {
    return this.roundsUsed;
  }

  remainingMs(now = Date.now()): number {
    return this.budget.deadlineMs - now;
  }

  hasRemainingRound(): boolean {
    return this.roundsUsed < this.budget.maxRounds;
  }

  /** Consumes one round slot and validates both round cap and deadline. */
  startNextRound(label = "Harness"): number {
    if (this.remainingMs() <= 0) {
      throw new Error(`${label} exceeded its wall-clock deadline.`);
    }
    this.roundsUsed++;
    if (this.roundsUsed > this.budget.maxRounds) {
      throw new Error(
        `${label} exceeded ${this.budget.maxRounds} tool rounds without returning a final response.`,
      );
    }
    return this.roundsUsed;
  }
}
