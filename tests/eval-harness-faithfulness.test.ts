import assert from "node:assert/strict";
import { test } from "node:test";
import {
  extractTraceUsageTokens,
  hasKnownUsage,
} from "../lib/agent-traces";
import { parseEvalCandidateSpec } from "../lib/coaching-eval";
import { aggregateEvalModelHints } from "../lib/eval-model-hints";

test("extractTraceUsageTokens handles Anthropic-exclusive Claude ACP, Agy thoughtTokens/cache, Codex, and context frames", () => {
  // 1. Claude ACP (Anthropic exclusive inputTokens + cacheRead + cacheWrite)
  const claude = extractTraceUsageTokens({
    inputTokens: 4,
    outputTokens: 172,
    cachedReadTokens: 1429,
    cachedWriteTokens: 1513,
    totalTokens: 3118,
  });
  assert.deepEqual(claude, {
    inputTokens: 2946,
    cachedInputTokens: 1429,
    outputTokens: 172,
    reasoningTokens: 0,
    totalTokens: 3118,
  });
  assert.equal(hasKnownUsage({ inputTokens: 4, totalTokens: 3118 }), true);

  // 2. Agy ACP with thoughtTokens and zero cache
  const agy = extractTraceUsageTokens({
    inputTokens: 3987,
    outputTokens: 82,
    cachedReadTokens: 0,
    cachedWriteTokens: 0,
    thoughtTokens: 74,
    totalTokens: 4069,
  });
  assert.deepEqual(agy, {
    inputTokens: 3987,
    cachedInputTokens: 0,
    outputTokens: 82,
    reasoningTokens: 74,
    totalTokens: 4069,
  });

  // 3. Agy ACP / Gemini-inclusive cache (must NOT double-count cachedReadTokens into inputTokens)
  const agyInclusive = extractTraceUsageTokens({
    inputTokens: 4600,
    outputTokens: 50,
    cachedReadTokens: 3500,
    cachedWriteTokens: 0,
    thoughtTokens: 12,
    totalTokens: 4650,
  });
  assert.deepEqual(agyInclusive, {
    inputTokens: 4600,
    cachedInputTokens: 3500,
    outputTokens: 50,
    reasoningTokens: 12,
    totalTokens: 4650,
  });

  // 4. Codex / OpenAI-compat
  const codex = extractTraceUsageTokens({
    inputTokens: 9574,
    cachedInputTokens: 1856,
    outputTokens: 329,
    reasoningOutputTokens: 40,
    totalTokens: 9903,
  });
  assert.deepEqual(codex, {
    inputTokens: 9574,
    cachedInputTokens: 1856,
    outputTokens: 329,
    reasoningTokens: 40,
    totalTokens: 9903,
  });

  // 5. ACP streaming context-window frame is not token usage
  const ctxFrame = { sessionUpdate: "usage_update", used: 4069, size: 1048576 };
  assert.equal(hasKnownUsage(ctxFrame), false);
  assert.deepEqual(extractTraceUsageTokens(ctxFrame), {
    inputTokens: 0,
    cachedInputTokens: 0,
    outputTokens: 0,
    reasoningTokens: 0,
    totalTokens: 0,
  });
});

test("parseEvalCandidateSpec enforces ACP harnesses for agy/claude candidates and supports @max/@ultra efforts", () => {
  assert.deepEqual(parseEvalCandidateSpec("claude-acp/opus@max", "low"), {
    rawSpec: "claude-acp/opus@max",
    model: "claude-acp/opus",
    effort: "max",
    transport: "acp (claude-acp · strict-mcp)",
  });
  assert.deepEqual(parseEvalCandidateSpec("agy-acp/gemini-4-neon@low", "low"), {
    rawSpec: "agy-acp/gemini-4-neon@low",
    model: "agy-acp/gemini-4-neon",
    effort: "low",
    transport: "acp (agy-acp · cue2code-sandbox)",
  });
  assert.deepEqual(parseEvalCandidateSpec("gpt-6.2-sol@ultra", "low"), {
    rawSpec: "gpt-6.2-sol@ultra",
    model: "gpt-6.2-sol",
    effort: "ultra",
    transport: "codex",
  });
  assert.deepEqual(parseEvalCandidateSpec("ollama/qwen3-coder:480b@low", "low"), {
    rawSpec: "ollama/qwen3-coder:480b@low",
    model: "openai-compat/ollama-cloud/qwen3-coder:480b",
    effort: "low",
    transport: "openai-compat",
  });

  assert.throws(
    () => parseEvalCandidateSpec("agy/gemini-4-neon-low", "low"),
    /agy-acp\//,
  );
  assert.throws(() => parseEvalCandidateSpec("agy", "low"), /agy-acp\//);
  assert.throws(
    () => parseEvalCandidateSpec("claude/sonnet", "low"),
    /claude-acp\//,
  );
});

test("aggregateEvalModelHints maps @effort ACP specs onto bare catalog model IDs", () => {
  const hints = aggregateEvalModelHints(
    [
      {
        id: "run-rating-1",
        label: "run-rating-1",
        mode: "rating",
        harness: "classic",
        auditor: "off",
        suite: "rating-all",
        reviewMode: "n/a",
        judgeSpec: "off",
        createdAt: "2026-12-07T00:00:00Z",
        mtimeMs: 2000,
        hasTracesDb: true,
        totalItems: 14,
        coachOkCount: 13,
        warmTotal: 0,
        warmOk: 0,
        coldTotal: 0,
        coldOk: 0,
        justifiedReadyCount: 0,
        prematureReadyCount: 0,
        deliveredTurns: 0,
        attemptedTurns: 0,
        medianDurationMs: 2400,
        p95DurationMs: 4100,
        totalObservedTokens: 130200,
        tokensPerApproved: null,
        avgJudgeScore: null,
        judgeScoredCount: 0,
        models: ["agy-acp/gemini-4-neon@low", "claude-acp/sonnet@low"],
        modelCount: 2,
      },
    ],
    () =>
      ({
        summary: {} as any,
        meta: {},
        cases: [],
        results: [],
        rolloutResults: [],
        humanLabels: {},
        modelSummaries: [
          {
            modelSpec: "agy-acp/gemini-4-neon@low",
            resolvedModel: "agy-acp/gemini-4-neon",
            effort: "low",
            harness: "classic",
            totalCases: 14,
            coachOkCount: 13,
            warmOk: 0,
            warmTotal: 0,
            coldOk: 0,
            coldTotal: 0,
            auditPass1Rate: null,
            justifiedReadyRate: null,
            avgDeterministicScore: 93,
            avgJudgeOverall: null,
            medianDurationMs: 2400,
            p95DurationMs: 4100,
            meanTotalTokens: 4500,
            totalObservedTokens: 63000,
            tokensPerApproved: null,
            taxonomy: {} as any,
          },
          {
            modelSpec: "claude-acp/sonnet@low",
            resolvedModel: "claude-acp/sonnet",
            effort: "low",
            harness: "classic",
            totalCases: 14,
            coachOkCount: 14,
            warmOk: 0,
            warmTotal: 0,
            coldOk: 0,
            coldTotal: 0,
            auditPass1Rate: null,
            justifiedReadyRate: null,
            avgDeterministicScore: 100,
            avgJudgeOverall: null,
            medianDurationMs: 3100,
            p95DurationMs: 5200,
            meanTotalTokens: 4800,
            totalObservedTokens: 67200,
            tokensPerApproved: null,
            taxonomy: {} as any,
          },
        ],
      }) as any,
  );

  assert.ok(hints["agy-acp/gemini-4-neon"]);
  assert.match(hints["agy-acp/gemini-4-neon"]!.ratingSummaryText ?? "", /Rating 93% \(13\/14\)/);
  assert.ok(hints["agy-acp/gemini-4-neon@low"]);
  assert.ok(hints["claude-acp/sonnet"]);
  assert.match(hints["claude-acp/sonnet"]!.ratingSummaryText ?? "", /Rating 100% \(14\/14\)/);
});
