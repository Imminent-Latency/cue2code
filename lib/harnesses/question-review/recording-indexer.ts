import { pauseAt, solvingTime } from "../../assessment-time";
import { compactJobsForPrompt } from "../../implementation-evidence";
import { candidateMoments, replay } from "../../recording";
import {
  buildAttemptLearnerAliases,
  buildAttemptLearnersMap,
} from "../../reflection";
import type { Attempt } from "../../types";

export type RecordingJobMilestone = {
  seq: number;
  kind: "run" | "submit";
  verdict: string;
  passedTests?: number;
  totalTests?: number;
  errorSummary?: string;
  activeElapsedMs: number;
};

export type StructuralMilestone = {
  seq: number;
  endSeq?: number;
  kind: "rewrite" | "deletion" | "detour" | "job" | "assistance" | "final";
  elapsedMs: number;
  label: string;
  addedConstructs: string[];
  removedConstructs: string[];
  removedChars: number;
  insertedChars: number;
};

export type TimelinePhase = {
  phase: number;
  startSeq: number;
  endSeq: number;
  elapsedMs: number;
  editCount: number;
  removedChars: number;
  insertedChars: number;
  constructsPresent: string[];
  summary: string;
};

export type AssistanceMilestone = {
  id: string;
  alias: string;
  requestSeq: number;
  responseSeq: number | null;
  delivered: boolean;
  question: string;
  answerPreview: string | null;
  sourceUrls: string[];
};

export type RecordingIndex = {
  summary: {
    totalEvents: number;
    lastSeq: number;
    activeDurationMs: number;
    jobCount: number;
    assistanceCount: number;
    hasAcceptedSubmit: boolean;
    finalVerdict: string | null;
  };
  jobMilestones: RecordingJobMilestone[];
  structuralMilestones: StructuralMilestone[];
  timelinePhases: TimelinePhase[];
  assistanceMilestones: AssistanceMilestone[];
  candidateMoments: Array<{
    seq: number;
    endSeq: number | null;
    label: string;
    observation: string;
  }>;
  verifiedCatalog: {
    validSeqRange: [number, number];
    learnerMessages: Array<{
      id: string;
      alias: string;
      kind: string;
      textPreview: string;
    }>;
    assistanceIds: string[];
    availableSources: Array<{
      id: string;
      url: string;
      title: string;
      kind: string;
    }>;
  };
};

const CONSTRUCT_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: "PriorityQueue", regex: /\bPriorityQueue\b/ },
  { label: "HashMap", regex: /\bHashMap\b/ },
  { label: "HashSet", regex: /\bHashSet\b/ },
  { label: "TreeMap", regex: /\bTreeMap\b/ },
  { label: "TreeSet", regex: /\bTreeSet\b/ },
  { label: "ArrayDeque", regex: /\bArrayDeque\b/ },
  { label: "Stack", regex: /\bStack\b/ },
  { label: "LinkedList", regex: /\bLinkedList\b/ },
  { label: "Arrays.sort", regex: /\bArrays\.sort\b/ },
  { label: "Collections.sort", regex: /\bCollections\.sort\b/ },
  { label: "Comparator", regex: /\bComparator\b/ },
  { label: "Math.max", regex: /\bMath\.max\b/ },
  { label: "Math.min", regex: /\bMath\.min\b/ },
  { label: "Math.ceilDiv", regex: /\bMath\.ceilDiv\b/ },
  { label: "Integer.MIN_VALUE", regex: /\bInteger\.MIN_VALUE\b/ },
  { label: "Integer.MAX_VALUE", regex: /\bInteger\.MAX_VALUE\b/ },
  { label: "StringBuilder", regex: /\bStringBuilder\b/ },
  { label: "toCharArray", regex: /\.toCharArray\s*\(/ },
  { label: "std::unordered_map", regex: /\bstd::unordered_map\b/ },
  { label: "std::priority_queue", regex: /\bstd::priority_queue\b/ },
  { label: "std::sort", regex: /\bstd::sort\b/ },
  { label: "std::vector", regex: /\bstd::vector\b/ },
  { label: "while", regex: /\bwhile\s*\(/ },
  { label: "record", regex: /\brecord\s+\w+/ },
];

function extractConstructs(source: string): string[] {
  if (!source) return [];
  const found: string[] = [];
  for (const { label, regex } of CONSTRUCT_PATTERNS) {
    if (regex.test(source)) found.push(label);
  }
  return found;
}

function countLinesDelta(removedText: number, addedText: string): number {
  let addedLines = 0;
  for (let i = 0; i < addedText.length; i++) {
    if (addedText.charCodeAt(i) === 10) addedLines++;
  }
  const approxRemovedLines = Math.floor(removedText / 45);
  return addedLines - approxRemovedLines;
}

function extractJobVerdict(job: Attempt["jobs"][number]): {
  verdict: string;
  passedTests?: number;
  totalTests?: number;
  errorSummary?: string;
} {
  const res = (job.result ?? {}) as Record<string, unknown>;
  const verdict = String(
    job.summary?.verdict ?? res.status_msg ?? job.state ?? "unknown",
  ).trim();
  const totalTests =
    typeof res.total_testcases === "number" ? res.total_testcases : undefined;
  const passedTests =
    typeof res.total_correct === "number" ? res.total_correct : undefined;
  const rawErr =
    res.compile_error ??
    res.runtime_error ??
    res.status_runtime ??
    res.expected_output ??
    job.error;
  const errorSummary =
    typeof rawErr === "string" && rawErr.trim()
      ? rawErr.trim().slice(0, 180)
      : undefined;
  return { verdict, passedTests, totalTests, errorSummary };
}

/**
 * Deterministically scans an attempt's events, jobs, help lookups, and key buffer
 * checkpoints (<10ms) to build a compact structural index for Question Review stages.
 */
export function buildRecordingIndex(attempt: Attempt): RecordingIndex {
  const compactedJobs = compactJobsForPrompt(attempt.jobs ?? []);
  const eventAtBySeq = new Map<number, number>();
  for (const e of attempt.events) {
    eventAtBySeq.set(e.seq, e.at);
  }
  const elapsedForSeq = (seq: number, fallbackAt?: number): number => {
    const at = eventAtBySeq.get(seq) ?? fallbackAt;
    return at !== undefined ? solvingTime(attempt, at) : 0;
  };

  const lastEv = attempt.events.at(-1);
  const activeDurationMs = lastEv
    ? solvingTime(attempt, lastEv.at)
    : 0;

  const jobMilestones: RecordingJobMilestone[] = compactedJobs.map((job) => {
    const meta = extractJobVerdict(job);
    return {
      seq: job.seq,
      kind: job.kind,
      ...meta,
      activeElapsedMs: solvingTime(attempt, job.createdAt),
    };
  });

  const hasAcceptedSubmit = jobMilestones.some(
    (j) => j.kind === "submit" && j.verdict.toLowerCase() === "accepted",
  );
  const finalVerdict = jobMilestones.at(-1)?.verdict ?? null;

  // Group active edit events into contiguous bursts separated by <= 10s active gaps.
  type EditBurst = {
    startSeq: number;
    endSeq: number;
    startAt: number;
    endAt: number;
    editCount: number;
    removedChars: number;
    insertedChars: number;
    netLines: number;
  };
  const bursts: EditBurst[] = [];
  let currentBurst: EditBurst | null = null;
  for (const e of attempt.events) {
    if (e.type !== "edit" || pauseAt(attempt, e.at)) continue;
    const rem = e.edits?.reduce((n, c) => n + c.length, 0) ?? 0;
    const insText = e.edits?.map((c) => c.text).join("") ?? "";
    const ins = insText.length;
    const netL = countLinesDelta(rem, insText);
    const activeAt = solvingTime(attempt, e.at);
    const prevActiveAt = currentBurst
      ? solvingTime(attempt, currentBurst.endAt)
      : 0;

    if (currentBurst && activeAt - prevActiveAt <= 10_000) {
      currentBurst.endSeq = e.seq;
      currentBurst.endAt = e.at;
      currentBurst.editCount++;
      currentBurst.removedChars += rem;
      currentBurst.insertedChars += ins;
      currentBurst.netLines += netL;
    } else {
      if (currentBurst) bursts.push(currentBurst);
      currentBurst = {
        startSeq: e.seq,
        endSeq: e.seq,
        startAt: e.at,
        endAt: e.at,
        editCount: 1,
        removedChars: rem,
        insertedChars: ins,
        netLines: netL,
      };
    }
  }
  if (currentBurst) bursts.push(currentBurst);

  const flaggedBursts = bursts.filter(
    (b) =>
      b.removedChars >= 80 ||
      b.insertedChars >= 120 ||
      Math.abs(b.netLines) >= 5,
  );

  // Sample <= 24 anchor sequences across the session to detect construct transitions & detours cleanly.
  const helpItems = attempt.javaHelp ?? [];
  const sampleSeqSet = new Set<number>([0]);
  for (const b of flaggedBursts.slice(0, 8)) sampleSeqSet.add(b.endSeq);
  for (const j of jobMilestones.slice(0, 6)) {
    if (j.seq >= 0 && j.seq <= attempt.lastSeq) sampleSeqSet.add(j.seq);
  }
  for (const h of helpItems.slice(0, 6)) {
    if (h.requestSeq >= 0 && h.requestSeq <= attempt.lastSeq) {
      sampleSeqSet.add(h.requestSeq);
    }
    if (
      h.deliveredAt &&
      typeof h.responseSeq === "number" &&
      h.responseSeq >= 0 &&
      h.responseSeq <= attempt.lastSeq
    ) {
      sampleSeqSet.add(h.responseSeq);
    }
  }
  if (attempt.lastSeq > 0) {
    sampleSeqSet.add(attempt.lastSeq);
    if (sampleSeqSet.size < 12) {
      const steps = 8;
      for (let i = 1; i < steps; i++) {
        sampleSeqSet.add(Math.round((attempt.lastSeq * i) / steps));
      }
    }
  }

  const sampleSeqs = [...sampleSeqSet]
    .filter((s) => Number.isInteger(s) && s >= 0 && s <= attempt.lastSeq)
    .sort((a, b) => a - b)
    .slice(0, 24);
  if (attempt.lastSeq > 0 && !sampleSeqs.includes(attempt.lastSeq)) {
    sampleSeqs[sampleSeqs.length - 1] = attempt.lastSeq;
  }

  const snapshotConstructs = new Map<number, string[]>();
  const finalConstructs = new Set(extractConstructs(attempt.source));
  for (const seq of sampleSeqs) {
    const code = seq === attempt.lastSeq ? attempt.source : replay(attempt, seq);
    snapshotConstructs.set(seq, extractConstructs(code));
  }

  const structuralMilestones: StructuralMilestone[] = [];
  let prevConstructs = new Set(snapshotConstructs.get(0) ?? []);
  const burstByEndSeq = new Map(flaggedBursts.map((b) => [b.endSeq, b]));
  const jobBySeq = new Map(jobMilestones.map((j) => [j.seq, j]));

  for (const seq of sampleSeqs) {
    if (seq === 0) continue;
    const curArr = snapshotConstructs.get(seq) ?? [];
    const curSet = new Set(curArr);
    const added = curArr.filter((c) => !prevConstructs.has(c));
    const removed = [...prevConstructs].filter((c) => !curSet.has(c));
    const burst = burstByEndSeq.get(seq);
    const job = jobBySeq.get(seq);

    let kind: StructuralMilestone["kind"] | null = null;
    let label = "";
    if (removed.length > 0 && (!burst || burst.removedChars >= 40)) {
      kind = "detour";
      label = `Replaced ${removed.join(", ")}${added.length ? ` with ${added.join(", ")}` : ""}`;
    } else if (burst && burst.removedChars >= 80) {
      kind = "deletion";
      label = `Deleted ${burst.removedChars} chars (+${burst.insertedChars} inserted)`;
    } else if (burst && (added.length > 0 || burst.insertedChars >= 120)) {
      kind = "rewrite";
      label = added.length
        ? `Introduced ${added.join(", ")}`
        : `Major edit (+${burst.insertedChars} chars)`;
    } else if (job) {
      kind = "job";
      label = `${job.kind} -> ${job.verdict}`;
    } else if (seq === attempt.lastSeq) {
      kind = "final";
      label = `Final code state (lastSeq=${attempt.lastSeq})`;
    }

    if (kind) {
      structuralMilestones.push({
        seq,
        ...(burst ? { endSeq: burst.endSeq } : {}),
        kind,
        elapsedMs: elapsedForSeq(seq),
        label,
        addedConstructs: added,
        removedConstructs: removed,
        removedChars: burst?.removedChars ?? 0,
        insertedChars: burst?.insertedChars ?? 0,
      });
    }
    prevConstructs = curSet;
  }

  // Flag any construct that appeared mid-session but was completely abandoned before final source.
  const abandonedMidSession = new Set<string>();
  for (const [, list] of snapshotConstructs.entries()) {
    for (const c of list) {
      if (!finalConstructs.has(c)) abandonedMidSession.add(c);
    }
  }
  if (
    abandonedMidSession.size > 0 &&
    !structuralMilestones.some((m) => m.kind === "detour")
  ) {
    const firstAbandoned = [...abandonedMidSession];
    const firstSeq =
      sampleSeqs.find((s) =>
        (snapshotConstructs.get(s) ?? []).some((c) =>
          abandonedMidSession.has(c),
        ),
      ) ?? attempt.lastSeq;
    structuralMilestones.unshift({
      seq: firstSeq,
      kind: "detour",
      elapsedMs: elapsedForSeq(firstSeq),
      label: `Mid-session constructs not in final code: ${firstAbandoned.join(", ")}`,
      addedConstructs: [],
      removedConstructs: firstAbandoned,
      removedChars: 0,
      insertedChars: 0,
    });
  }

  // Partition 1..lastSeq into up to 8 chronological phases.
  const timelinePhases: TimelinePhase[] = [];
  if (attempt.lastSeq > 0) {
    const phaseCount = Math.min(8, Math.max(1, Math.ceil(attempt.lastSeq / 120)));
    for (let i = 0; i < phaseCount; i++) {
      const startSeq = Math.floor((attempt.lastSeq * i) / phaseCount) + 1;
      const endSeq = Math.floor((attempt.lastSeq * (i + 1)) / phaseCount);
      if (endSeq < startSeq) continue;
      let editCount = 0;
      let removedChars = 0;
      let insertedChars = 0;
      let lastAt: number | undefined;
      for (const e of attempt.events) {
        if (e.seq < startSeq || e.seq > endSeq || pauseAt(attempt, e.at)) continue;
        lastAt = e.at;
        if (e.type === "edit") {
          editCount++;
          removedChars += e.edits?.reduce((n, c) => n + c.length, 0) ?? 0;
          insertedChars += e.edits?.reduce((n, c) => n + c.text.length, 0) ?? 0;
        }
      }
      const nearestSample =
        sampleSeqs.findLast((s) => s <= endSeq) ?? attempt.lastSeq;
      const constructsPresent = snapshotConstructs.get(nearestSample) ?? [];
      timelinePhases.push({
        phase: i + 1,
        startSeq,
        endSeq,
        elapsedMs: elapsedForSeq(endSeq, lastAt),
        editCount,
        removedChars,
        insertedChars,
        constructsPresent,
        summary: `Seq ${startSeq}–${endSeq}: ${editCount} edits (+${insertedChars}/-${removedChars} chars)${constructsPresent.length ? ` · uses ${constructsPresent.slice(0, 5).join(", ")}` : ""}`,
      });
    }
  }

  const assistanceMilestones: AssistanceMilestone[] = helpItems.map((h, idx) => ({
    id: h.id,
    alias: `H${idx + 1}`,
    requestSeq: h.requestSeq,
    responseSeq: h.deliveredAt && typeof h.responseSeq === "number" ? h.responseSeq : null,
    delivered: Boolean(h.deliveredAt),
    question: h.question,
    answerPreview: h.deliveredAt ? String(h.answer ?? "").slice(0, 220) : null,
    sourceUrls: h.deliveredAt
      ? [
          ...new Set([
            ...(h.sources ?? []).filter(Boolean),
            ...(h.research?.sources ?? []).map((s) => s.url).filter(Boolean),
          ]),
        ]
      : [],
  }));

  const rawMoments = candidateMoments(attempt.events, attempt)
    .slice(0, 8)
    .map((m) => ({
      seq: m.seq,
      endSeq: m.endSeq ?? null,
      label: m.label,
      observation: m.observation,
    }));

  // Build verifiedCatalog of valid learner message IDs/aliases and pre-retrieved source receipts.
  const learnersMap = buildAttemptLearnersMap(attempt);
  const aliasesMap = buildAttemptLearnerAliases(attempt);
  const aliasById = new Map<string, string>();
  for (const [alias, id] of aliasesMap.entries()) {
    if (/^U\d+$/.test(alias) && !aliasById.has(id)) {
      aliasById.set(id, alias);
    }
  }
  const learnerMessages: RecordingIndex["verifiedCatalog"]["learnerMessages"] = [];
  const seenMsgs = new Set<string>();
  for (const m of attempt.reflection?.messages ?? []) {
    if (m.role !== "user" || seenMsgs.has(m.id)) continue;
    seenMsgs.add(m.id);
    learnerMessages.push({
      id: m.id,
      alias: aliasById.get(m.id) ?? m.id,
      kind: m.kind ?? "reply",
      textPreview: m.text.slice(0, 200),
    });
  }
  for (const [id, text] of learnersMap.entries()) {
    if (seenMsgs.has(id)) continue;
    seenMsgs.add(id);
    learnerMessages.push({
      id,
      alias: aliasById.get(id) ?? id,
      kind: "intake",
      textPreview: text.slice(0, 200),
    });
  }
  for (const hm of assistanceMilestones) {
    learnerMessages.push({
      id: hm.id,
      alias: hm.alias,
      kind: "assistance-question",
      textPreview: hm.question.slice(0, 200),
    });
  }

  const availableSourcesMap = new Map<
    string,
    { id: string; url: string; title: string; kind: string }
  >();
  const pushSource = (s: {
    id?: string;
    url?: string;
    title?: string;
    kind?: string;
  }) => {
    if (!s?.url) return;
    if (!availableSourcesMap.has(s.url)) {
      availableSourcesMap.set(s.url, {
        id: s.id ?? s.url,
        url: s.url,
        title: s.title ?? s.url,
        kind: s.kind ?? "official-docs",
      });
    }
  };
  for (const h of helpItems) {
    if (!h.deliveredAt) continue;
    for (const s of h.research?.sources ?? []) pushSource(s);
    for (const url of h.sources ?? []) pushSource({ url });
  }
  for (const chunk of attempt.solvingChunks ?? []) {
    for (const s of chunk.sources ?? []) pushSource(s);
  }
  for (const s of attempt.reflection?.questionReview?.sources ?? []) {
    pushSource(s);
  }

  return {
    summary: {
      totalEvents: attempt.events.length,
      lastSeq: attempt.lastSeq,
      activeDurationMs,
      jobCount: jobMilestones.length,
      assistanceCount: assistanceMilestones.length,
      hasAcceptedSubmit,
      finalVerdict,
    },
    jobMilestones,
    structuralMilestones: structuralMilestones
      .sort((a, b) => a.seq - b.seq)
      .slice(0, 16),
    timelinePhases,
    assistanceMilestones,
    candidateMoments: rawMoments,
    verifiedCatalog: {
      validSeqRange: [0, attempt.lastSeq],
      learnerMessages,
      assistanceIds: assistanceMilestones.map((h) => h.id),
      availableSources: [...availableSourcesMap.values()],
    },
  };
}
