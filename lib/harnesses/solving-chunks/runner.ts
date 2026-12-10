import { z } from "zod";
import { agent, type AgentRuntime } from "../../agent-runtime";
import { resolveAgentChoice, type AgentChoice } from "../../agent-settings";
import { baselineAgentModel, readAgentSettings } from "../../agent-settings-store";
import { traced } from "../../agent-traces";
import { timedEvidence } from "../../assessment-time";
import {
  compactJobsForPrompt,
  implementationEvidence,
} from "../../implementation-evidence";
import { referenceEvidence } from "../../java-help";
import { attemptLanguage } from "../../languages";
import { hasCapability } from "../../platform/capabilities";
import { getPlatformContext, withLlmPriority } from "../../platform";
import {
  buildSolvingChunkNote,
  detectSolvingMilestone,
  solvingChunkOutputSchema,
  solvingChunkPolicyFor,
  validateSolvingChunkOutput,
  type SolvingChunkNote,
  type SolvingMilestone,
} from "../../solving-chunks";
import type { AttemptStore } from "../../store";
import type { Attempt } from "../../types";

export const SOLVING_CHUNKS_MAX_ROUNDS = 4;

export function buildSolvingChunkContext(
  a: Attempt,
  milestone: SolvingMilestone,
) {
  const bounded: Attempt = {
    ...a,
    lastSeq: milestone.endSeq,
    events: a.events.filter((e) => e.seq <= milestone.endSeq),
    jobs: a.jobs.filter((j) => j.seq <= milestone.endSeq),
    javaHelp: (a.javaHelp ?? []).filter((h) => h.requestSeq <= milestone.endSeq),
  };
  const context = {
    problem: bounded.problem,
    milestone,
    currentSource: bounded.source,
    previousChunks: (a.solvingChunks ?? []).map(
      ({ id, startSeq, endSeq, signal, summary, observations }) => ({
        id,
        startSeq,
        endSeq,
        signal,
        summary,
        observations,
      }),
    ),
    eventsInStretch: timedEvidence(bounded)
      .filter((e) => e.seq > milestone.startSeq && e.seq <= milestone.endSeq)
      .map(({ edits, ...e }) => ({
        ...e,
        removed: edits?.reduce((s, c) => s + c.length, 0),
        inserted: edits?.reduce((s, c) => s + c.text.length, 0),
      })),
    checkpoints: implementationEvidence(bounded).checkpoints.filter(
      (c) => c.seq > milestone.startSeq && c.seq <= milestone.endSeq,
    ),
    jobsInStretch: compactJobsForPrompt(
      bounded.jobs.filter((j) => j.seq > milestone.startSeq),
    ),
    javaAssistance: referenceEvidence(bounded).filter(
      (h) => h.requestSeq > milestone.startSeq,
    ),
  };
  return { bounded, context };
}

export async function analyzeAttemptSolvingChunk(
  a: Attempt,
  milestone: SolvingMilestone,
  override?: Partial<AgentChoice>,
  runtime: Pick<AgentRuntime, "run"> = agent(),
): Promise<SolvingChunkNote> {
  const choice = {
    ...resolveAgentChoice(
      readAgentSettings(),
      "reflection coach",
      baselineAgentModel(),
    ),
    ...override,
  };
  const { bounded, context } = buildSolvingChunkContext(a, milestone);
  const result = await runtime.run(
    "reflection coach",
    solvingChunkPolicyFor(attemptLanguage(a)),
    context,
    z.toJSONSchema(solvingChunkOutputSchema),
    bounded,
    choice,
    {
      traceKind: "solving-analysis",
      skipEvidenceAudit: true,
      disableBrowserSymbols: true,
      backgroundAttemptId: a.id,
      maxToolRounds: SOLVING_CHUNKS_MAX_ROUNDS,
      timeoutMs: 120000,
      validateOutput: (value) => {
        validateSolvingChunkOutput(bounded, milestone.endSeq, value);
      },
    },
  );
  const urls = new Set(result.research?.sources.map((s) => s.url) ?? []);
  const output = validateSolvingChunkOutput(
    bounded,
    milestone.endSeq,
    result.value,
    urls,
  );
  return buildSolvingChunkNote(milestone, output, {
    model: result.model,
    effort: result.effort ?? choice.effort,
    traceId: result.traceId,
    research: result.research,
  });
}

const backgroundSolvingState = globalThis as typeof globalThis & {
  duoSolvingChunkLocks?: Set<string>;
  duoSolvingChunkLastCheck?: Map<string, number>;
};
const solvingLocks = (backgroundSolvingState.duoSolvingChunkLocks ??=
  new Set<string>());
const solvingLastCheck = (backgroundSolvingState.duoSolvingChunkLastCheck ??=
  new Map<string, number>());

export async function runBackgroundSolvingCheck(
  db: AttemptStore,
  id: string,
  runner: (
    a: Attempt,
    milestone: SolvingMilestone,
  ) => Promise<SolvingChunkNote> = analyzeAttemptSolvingChunk,
  now = Date.now(),
  settingsOverride?: import("../../agent-settings").AgentSettings,
): Promise<SolvingChunkNote | null> {
  if (solvingLocks.has(id)) return null;
  let a: Attempt;
  try {
    a = await db.get(id);
  } catch {
    return null;
  }
  const settings = settingsOverride ?? readAgentSettings();
  const milestone = detectSolvingMilestone(a, now, settings);
  if (!milestone) return null;
  const coord = getPlatformContext()?.runCoordinator;
  const lock = coord
    ? await coord.acquireLock(`solving-chunk:${id}`, 120_000)
    : undefined;
  if (coord && !lock) return null;
  solvingLocks.add(id);
  try {
    return await withLlmPriority("background", () =>
      traced(
        {
          role: "solving analysis",
          kind: "workflow",
          attemptId: a.id,
          mode: a.demonstration || db.memory.sandbox ? "test" : "practice",
        },
        async (trace) => {
          trace.event("chunk.milestone", milestone);
          const note = await runner(a, milestone);
          let savedNote: SolvingChunkNote | null = null;
          await db.transaction(async () => {
            const latest = await db.get(id);
            if (
              latest.sealed ||
              !["active", "paused"].includes(latest.phase) ||
              (latest.solvingChunks ?? []).some(
                (c) => c.endSeq >= milestone.endSeq,
              )
            )
              return;
            latest.solvingChunks = [...(latest.solvingChunks ?? []), note];
            await db.save(latest);
            savedNote = note;
          });
          if (savedNote) trace.event("chunk.saved", savedNote);
          return savedNote;
        },
      ),
    );
  } catch {
    // Silent failure: background solving analysis never disrupts active solving.
    return null;
  } finally {
    solvingLocks.delete(id);
    await lock?.release().catch(() => {});
  }
}

export function scheduleBackgroundSolvingCheck(db: AttemptStore, id: string) {
  if (!hasCapability("backgroundWarmups")) return;
  const dispatcher = getPlatformContext()?.jobDispatcher;
  if (dispatcher) {
    const now = Date.now();
    if (now - (solvingLastCheck.get(id) ?? 0) < 3000) return;
    solvingLastCheck.set(id, now);
    void dispatcher
      .dispatch("solving-chunk", { attemptId: id }, async () => {
        await runBackgroundSolvingCheck(db, id);
      })
      .catch(() => {});
    return;
  }
  if (process.env.NODE_TEST_CONTEXT) return;
  const now = Date.now();
  if (now - (solvingLastCheck.get(id) ?? 0) < 3000) return;
  solvingLastCheck.set(id, now);
  void runBackgroundSolvingCheck(db, id).catch(() => {});
}
