import { attemptCompletionSummary } from "./assessment-completion";
import { latestDevelopment, type ReflectionDevelopment } from "./reflection-development";
import type { Attempt, AttemptSummary } from "./types";

export interface RevisitHistoryRound {
  roundNumber: number;
  attemptId: string;
  createdAt: number;
  endedAt?: number;
  direction?: string;
  completion: ReturnType<typeof attemptCompletionSummary>;
  finalSource: string;
  sourceTruncated?: boolean;
  intake?: {
    intendedImplementation?: string;
    timeComplexity: string;
    spaceComplexity: string;
  };
  development?: {
    activeApproachId: string | null;
    baselineApproachId: string | null;
    optimization: ReflectionDevelopment["optimization"];
    openRevisits: Array<{
      id: string;
      kind: string;
      skill: string;
      reason: string;
    }>;
  };
  coachingMessages: Array<{
    id: string;
    role: "user" | "assistant";
    text: string;
    createdAt: number;
  }>;
}

export interface RevisitHistoryContext {
  roundNumber: number;
  rootAttemptId: string;
  revisitGoal?: string;
  priorRounds: RevisitHistoryRound[];
}

export interface GroupedAttemptChain {
  rootId: string;
  root: AttemptSummary;
  latest: AttemptSummary;
  rounds: AttemptSummary[];
  roundCount: number;
  acceptedInChain: boolean;
  displayVerdict: string;
  continuationDates: string[];
}

/**
 * Walks backward along `revisitOf.attemptId` (cycle-safe, bounded) to return the
 * chronological ancestor chain `[root, ..., immediateParent]` for a revisit.
 */
export async function loadRevisitAncestors(
  reader: { get(id: string): Promise<Attempt> },
  attempt: Attempt,
  maxDepth = 6,
): Promise<Attempt[]> {
  if (!attempt.revisitOf?.attemptId) return [];
  const ancestorsReversed: Attempt[] = [];
  const visited = new Set<string>([attempt.id]);
  let nextId: string | undefined = attempt.revisitOf.attemptId;

  while (nextId && !visited.has(nextId) && ancestorsReversed.length < maxDepth) {
    visited.add(nextId);
    let parent: Attempt;
    try {
      parent = await reader.get(nextId);
    } catch {
      break;
    }
    ancestorsReversed.push(parent);
    nextId = parent.revisitOf?.attemptId;
  }

  return ancestorsReversed.reverse();
}

const MAX_ANCESTOR_SOURCE_CHARS = 12_000;
const MAX_IMMEDIATE_PARENT_MSG_CHARS = 2_000;
const MAX_OLDER_ROUND_MSG_CHARS = 800;
const MAX_OLDER_ROUND_MESSAGES = 4;

/**
 * Builds a compact, zero-verbatim-safe summary of prior rounds in a revisit chain
 * for Question Review and the reflection coach (never includes problem text).
 */
export function buildRevisitHistoryForAgent(
  ancestors: readonly Attempt[],
  current: Attempt,
): RevisitHistoryContext | undefined {
  if (!ancestors.length) return undefined;
  const rootAttemptId =
    current.revisitOf?.rootAttemptId ?? ancestors[0]!.id;

  const priorRounds: RevisitHistoryRound[] = ancestors.map((anc, idx) => {
    const isImmediateParent = idx === ancestors.length - 1;
    const rawSource = anc.source ?? "";
    const truncated = rawSource.length > MAX_ANCESTOR_SOURCE_CHARS;
    const dev = latestDevelopment(anc) ?? anc.reflection?.analysis?.development;
    const nonIntakeMsgs = (anc.reflection?.messages ?? []).filter(
      (m) => m.kind !== "intake",
    );
    const selectedMsgs = isImmediateParent
      ? nonIntakeMsgs
      : nonIntakeMsgs.slice(-MAX_OLDER_ROUND_MESSAGES);
    const maxMsgChars = isImmediateParent
      ? MAX_IMMEDIATE_PARENT_MSG_CHARS
      : MAX_OLDER_ROUND_MSG_CHARS;

    return {
      roundNumber: idx + 1,
      attemptId: anc.id,
      createdAt: anc.createdAt,
      ...(anc.endedAt !== undefined ? { endedAt: anc.endedAt } : {}),
      ...(anc.revisitOf?.direction ? { direction: anc.revisitOf.direction } : {}),
      completion: attemptCompletionSummary(anc),
      finalSource: truncated
        ? rawSource.slice(0, MAX_ANCESTOR_SOURCE_CHARS)
        : rawSource,
      ...(truncated ? { sourceTruncated: true } : {}),
      ...(anc.reflection?.intake
        ? {
            intake: {
              ...(anc.reflection.intake.intendedImplementation
                ? {
                    intendedImplementation:
                      anc.reflection.intake.intendedImplementation,
                  }
                : {}),
              timeComplexity: anc.reflection.intake.timeComplexity,
              spaceComplexity: anc.reflection.intake.spaceComplexity,
            },
          }
        : {}),
      ...(dev
        ? {
            development: {
              activeApproachId: dev.activeApproachId,
              baselineApproachId: dev.baselineApproachId,
              optimization: dev.optimization,
              openRevisits: (dev.revisits ?? [])
                .filter((r) => r.status === "open")
                .map((r) => ({
                  id: r.id,
                  kind: r.kind,
                  skill: r.skill,
                  reason: r.reason,
                })),
            },
          }
        : {}),
      coachingMessages: selectedMsgs.map((m) => ({
        id: m.id,
        role: m.role,
        text: m.text.length > maxMsgChars ? m.text.slice(0, maxMsgChars) : m.text,
        createdAt: m.createdAt,
      })),
    };
  });

  return {
    roundNumber: ancestors.length + 1,
    rootAttemptId,
    ...(current.revisitOf?.direction
      ? { revisitGoal: current.revisitOf.direction }
      : {}),
    priorRounds,
  };
}

/**
 * Resolves the root attempt ID for an `AttemptSummary`, supporting both explicit
 * `revisitOf.rootAttemptId` and legacy `revisitOf.attemptId` chains.
 */
export function resolveAttemptChainRootId(
  item: Pick<AttemptSummary, "id" | "revisitOf">,
  byId: ReadonlyMap<string, Pick<AttemptSummary, "id" | "revisitOf">>,
): string {
  if (!item.revisitOf) return item.id;
  if (item.revisitOf.rootAttemptId) return item.revisitOf.rootAttemptId;
  const visited = new Set<string>([item.id]);
  let cur: Pick<AttemptSummary, "id" | "revisitOf"> = item;
  while (cur.revisitOf?.attemptId && !visited.has(cur.revisitOf.attemptId)) {
    visited.add(cur.revisitOf.attemptId);
    const parent = byId.get(cur.revisitOf.attemptId);
    if (!parent) return cur.revisitOf.attemptId;
    if (parent.revisitOf?.rootAttemptId) return parent.revisitOf.rootAttemptId;
    cur = parent;
  }
  return cur.id;
}

/**
 * Groups revisit chains into single session entries ordered by latest activity,
 * preserving each chain's chronological round progression.
 */
export function groupAttemptChains(
  attempts: readonly AttemptSummary[],
): GroupedAttemptChain[] {
  const byId = new Map(attempts.map((a) => [a.id, a]));
  const buckets = new Map<string, AttemptSummary[]>();

  for (const a of attempts) {
    const rootId = resolveAttemptChainRootId(a, byId);
    let bucket = buckets.get(rootId);
    if (!bucket) {
      bucket = [];
      buckets.set(rootId, bucket);
    }
    bucket.push(a);
  }

  const groups: GroupedAttemptChain[] = [];
  for (const [rootId, rawRounds] of buckets) {
    const rounds = [...rawRounds].sort((x, y) => x.createdAt - y.createdAt);
    const root = rounds[0]!;
    const latest = rounds[rounds.length - 1]!;
    const acceptedInChain = rounds.some((r) => r.verdict === "Accepted");
    const displayVerdict =
      acceptedInChain && latest.verdict === "Not submitted"
        ? "Accepted"
        : latest.verdict;
    const continuationDates = Array.from(
      new Set(rounds.flatMap((r) => r.continuationDates ?? [])),
    );
    groups.push({
      rootId,
      root,
      latest,
      rounds,
      roundCount: rounds.length,
      acceptedInChain,
      displayVerdict,
      continuationDates,
    });
  }

  return groups.sort((a, b) => b.latest.createdAt - a.latest.createdAt);
}

/**
 * Counts unique revisit chains that have an answered reflection or coaching followup,
 * so multi-round revisits of one session count as one completed reflection.
 */
export function countAnsweredReflectionChains(
  followups: ReadonlyArray<{
    attemptId?: string;
    hasResponse?: boolean;
    hasReflectionResponse?: boolean;
  }>,
  attempts: readonly Pick<AttemptSummary, "id" | "revisitOf">[],
): number {
  const byId = new Map(attempts.map((a) => [a.id, a]));
  const roots = new Set<string>();
  followups.forEach((entry, index) => {
    if (!entry.hasResponse && !entry.hasReflectionResponse) return;
    if (!entry.attemptId) {
      roots.add(`followup:${index}`);
      return;
    }
    const item = byId.get(entry.attemptId) ?? { id: entry.attemptId };
    roots.add(resolveAttemptChainRootId(item, byId));
  });
  return roots.size;
}
