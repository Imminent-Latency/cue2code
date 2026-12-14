import { throwIfAborted } from "../agent-abort";
import { projectToolTraceArgs } from "../problem-content";
import {
  classifyToolExecutionMode,
  DEFAULT_ROUND_BUDGET,
  type BatchDispatchResult,
  type HarnessTraceSink,
  type ToolCallDispatchEntry,
  type ToolCallRequest,
  type ToolExecutionMode,
  type ToolResult,
} from "./types";

const TRUNCATION_HINT =
  "Output trimmed to fit batch budget; request a narrower line range or fewer sequences.";

async function runWithConcurrency<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<PromiseSettledResult<R>[]> {
  const results = new Array<PromiseSettledResult<R>>(items.length);
  const concurrency = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;

  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      try {
        const value = await worker(items[idx]!, idx);
        results[idx] = { status: "fulfilled", value };
      } catch (reason) {
        results[idx] = { status: "rejected", reason };
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
  return results;
}

function utf8Bytes(text: string): number {
  return Buffer.byteLength(text, "utf8");
}

function truncateSerializedValue(
  rawData: unknown,
  targetMaxBytes: number,
): string {
  const budget = Math.max(256, targetMaxBytes);
  const json = JSON.stringify(rawData);
  if (utf8Bytes(json) <= budget) return json;

  const previewBudget = Math.max(80, budget - 160);
  // Slice safely at ASCII/char boundary
  let preview = json.slice(0, previewBudget);
  while (utf8Bytes(preview) > previewBudget && preview.length > 0) {
    preview = preview.slice(0, Math.floor(preview.length * 0.85));
  }
  return JSON.stringify({
    truncated: true,
    originalBytes: utf8Bytes(json),
    hint: TRUNCATION_HINT,
    preview,
  });
}

function enforceBatchPayloadBudget(
  entries: ToolCallDispatchEntry[],
  maxBatchOutputBytes: number,
): { totalBytes: number; truncatedCount: number } {
  let totalBytes = entries.reduce(
    (sum, e) => sum + utf8Bytes(e.serializedContent),
    0,
  );
  if (totalBytes <= maxBatchOutputBytes || entries.length === 0) {
    return { totalBytes, truncatedCount: 0 };
  }

  // Sort indices from largest payload to smallest and trim largest offenders first
  // down to a fair per-entry share until the batch fits cleanly inside budget.
  const fairShare = Math.max(
    512,
    Math.floor(maxBatchOutputBytes / entries.length),
  );
  const order = entries
    .map((e, idx) => ({ idx, bytes: utf8Bytes(e.serializedContent) }))
    .sort((a, b) => b.bytes - a.bytes);

  let truncatedCount = 0;
  for (const item of order) {
    if (totalBytes <= maxBatchOutputBytes) break;
    if (item.bytes <= fairShare) continue;
    const targetBytes = Math.max(
      512,
      Math.min(
        fairShare,
        item.bytes - (totalBytes - maxBatchOutputBytes),
      ),
    );
    const trimmed = truncateSerializedValue(entries[item.idx]!.data, targetBytes);
    const newBytes = utf8Bytes(trimmed);
    if (newBytes < item.bytes) {
      totalBytes -= item.bytes - newBytes;
      entries[item.idx]!.serializedContent = trimmed;
      entries[item.idx]!.truncated = true;
      truncatedCount++;
    }
  }

  // Second pass if sum still slightly exceeds budget due to many medium payloads
  if (totalBytes > maxBatchOutputBytes) {
    const tightCap = Math.max(
      280,
      Math.floor(maxBatchOutputBytes / entries.length),
    );
    for (const entry of entries) {
      if (totalBytes <= maxBatchOutputBytes) break;
      const curBytes = utf8Bytes(entry.serializedContent);
      if (curBytes <= tightCap) continue;
      const trimmed = truncateSerializedValue(entry.data, tightCap);
      const newBytes = utf8Bytes(trimmed);
      if (newBytes < curBytes) {
        totalBytes -= curBytes - newBytes;
        entry.serializedContent = trimmed;
        if (!entry.truncated) truncatedCount++;
        entry.truncated = true;
      }
    }
  }

  return { totalBytes, truncatedCount };
}

/**
 * Executes a round of model tool calls using the platform parallel read-only rule:
 * contiguous `read-only-parallel` spans run concurrently (up to `maxConcurrentTools`),
 * `stateful-serial` tools act as strict ordered barriers, and results stay in call order
 * within `maxBatchOutputBytes`.
 */
export async function dispatchToolBatch(params: {
  calls: ToolCallRequest[];
  round: number;
  handleTool: (name: string, args: unknown) => Promise<ToolResult>;
  modeOverrides?: Record<string, ToolExecutionMode>;
  maxConcurrentTools?: number;
  maxBatchOutputBytes?: number;
  maxCallsPerRound?: number;
  signal?: AbortSignal;
  trace?: HarnessTraceSink;
}): Promise<BatchDispatchResult> {
  const {
    calls,
    round,
    handleTool,
    modeOverrides,
    maxConcurrentTools = DEFAULT_ROUND_BUDGET.maxConcurrentTools,
    maxBatchOutputBytes = DEFAULT_ROUND_BUDGET.maxBatchOutputBytes,
    maxCallsPerRound = DEFAULT_ROUND_BUDGET.maxCallsPerRound ?? 24,
    signal,
    trace,
  } = params;

  const modes = calls.map((c) => classifyToolExecutionMode(c.name, modeOverrides));
  const parallelCount = modes.filter((m) => m === "read-only-parallel").length;
  const serialCount = modes.length - parallelCount;

  trace?.event("tool.batch.started", {
    round,
    count: calls.length,
    parallelCount,
    serialCount,
  });

  const executeOne = async (
    call: ToolCallRequest,
    mode: ToolExecutionMode,
    idx: number,
  ): Promise<ToolCallDispatchEntry> => {
    throwIfAborted(signal);
    if (idx >= maxCallsPerRound) {
      const errData = {
        error: `Round call limit (${maxCallsPerRound}) exceeded for batch; call fewer tools per turn.`,
      };
      return {
        callId: call.id,
        toolName: call.name,
        parsedArgs: call.rawArguments,
        argError: errData.error,
        mode,
        ok: false,
        data: errData,
        serializedContent: JSON.stringify(errData),
        durationMs: 0,
        truncated: false,
      };
    }

    let parsedArgs: unknown = {};
    let argError: string | undefined;
    if (call.rawArguments?.trim()) {
      try {
        parsedArgs = JSON.parse(call.rawArguments);
      } catch (e) {
        argError = `Invalid JSON arguments for ${call.name}: ${String(e)}`;
      }
    }

    const startedAt = Date.now();
    trace?.event("tool.started", {
      callId: call.id,
      tool: call.name,
      mode,
      input: argError ? call.rawArguments : projectToolTraceArgs(call.name, parsedArgs),
    });

    let result: ToolResult;
    if (argError) {
      result = { ok: false, data: { error: argError } };
    } else {
      try {
        result = await handleTool(call.name, parsedArgs);
      } catch (err) {
        result = {
          ok: false,
          data: { error: err instanceof Error ? err.message : String(err) },
        };
      }
    }

    const durationMs = Date.now() - startedAt;
    trace?.event("tool.completed", {
      callId: call.id,
      tool: call.name,
      ok: result.ok,
      durationMs,
    });

    return {
      callId: call.id,
      toolName: call.name,
      parsedArgs: argError ? call.rawArguments : parsedArgs,
      ...(argError ? { argError } : {}),
      mode,
      ok: result.ok,
      data: result.data,
      serializedContent: JSON.stringify(result.data),
      durationMs,
      truncated: false,
    };
  };

  const entries = new Array<ToolCallDispatchEntry>(calls.length);
  let i = 0;
  while (i < calls.length) {
    throwIfAborted(signal);
    if (modes[i] === "stateful-serial") {
      entries[i] = await executeOne(calls[i]!, "stateful-serial", i);
      i++;
      continue;
    }

    const spanStart = i;
    while (i < calls.length && modes[i] === "read-only-parallel") {
      i++;
    }
    const span = calls.slice(spanStart, i);
    if (span.length === 1) {
      entries[spanStart] = await executeOne(
        span[0]!,
        "read-only-parallel",
        spanStart,
      );
    } else {
      const settled = await runWithConcurrency(
        span,
        maxConcurrentTools,
        (call, offset) => executeOne(call, "read-only-parallel", spanStart + offset),
      );
      for (let offset = 0; offset < settled.length; offset++) {
        const res = settled[offset]!;
        const idx = spanStart + offset;
        if (res.status === "fulfilled") {
          entries[idx] = res.value;
        } else {
          // Propagate user/system aborts immediately rather than masking as a tool error
          if (
            res.reason &&
            typeof res.reason === "object" &&
            (res.reason as { name?: string }).name === "AgentInterruptedError"
          ) {
            throw res.reason;
          }
          const call = calls[idx]!;
          const errData = {
            error:
              res.reason instanceof Error
                ? res.reason.message
                : String(res.reason),
          };
          entries[idx] = {
            callId: call.id,
            toolName: call.name,
            parsedArgs: call.rawArguments,
            mode: "read-only-parallel",
            ok: false,
            data: errData,
            serializedContent: JSON.stringify(errData),
            durationMs: 0,
            truncated: false,
          };
        }
      }
    }
  }

  const { totalBytes, truncatedCount } = enforceBatchPayloadBudget(
    entries,
    maxBatchOutputBytes,
  );

  return {
    entries,
    totalBytes,
    truncatedCount,
    parallelCount,
    serialCount,
  };
}
