import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { discoverLocalEvalAttempts } from "../../lib/coaching-eval";
import { isElementaryTechnicalFact } from "../../lib/harnesses/evidence-auditor";
import type { AuditIssueV2 } from "../../lib/harnesses/evidence-auditor/types";
import type { Attempt } from "../../lib/types";

export type AuditorFixtureBucket =
  | "true-negative-clean"
  | "true-negative-fp-trap"
  | "true-positive-hydrator"
  | "true-positive-semantic"
  | "moving-goalpost-pass2";

export type AuditorGoldenFixture = {
  id: string;
  bucket: AuditorFixtureBucket;
  mutationTag: string;
  expectedOk: boolean;
  expectedStage?: "hydrator" | "auditor";
  sourceRun: string;
  sourceTraceId: string;
  attemptId: string;
  title: string;
  slug: string;
  candidate: Record<string, unknown>;
  candidateSchema: unknown;
  evidence: unknown;
  source: string;
  context: unknown;
  retrievedEvidence: { receipts: unknown[] };
  priorContext?: {
    pass: number;
    previousDraft: Record<string, unknown>;
    previousBlockingIssues: AuditIssueV2[];
    changedFields: string[];
  };
  groundTruthNote: string;
};

type RawAuditRecord = {
  sourceRun: string;
  traceId: string;
  attemptId: string;
  attempt: Attempt;
  title: string;
  slug: string;
  ok: boolean;
  issues: any[];
  input: {
    candidate: Record<string, unknown>;
    candidateSchema: unknown;
    evidence: unknown;
    source: string;
    context: unknown;
    retrievedEvidence: { receipts: unknown[] };
  };
};

const SOURCE_RUNS = [
  "stage-b-opening",
  "stage-b-checkpoint",
  "stage-c-sdk-opening",
  "stage-c-sdk-checkpoint",
  "stage-c-sdk-rollout",
];

function isAcceptedAttempt(a: Attempt): boolean {
  return a.jobs.some(
    (j) =>
      j.kind === "submit" &&
      String(j.summary?.verdict ?? "").toLowerCase().includes("accepted"),
  );
}

function firstLearnerTarget(a: Attempt): { id: string; text: string } | null {
  const userMsg = (a.reflection?.messages ?? []).find(
    (m) => m.role === "user" && m.text.trim().length > 0,
  );
  if (userMsg) return { id: "U1", text: userMsg.text };
  if (a.reflection?.intake) {
    const t = [
      a.reflection.intake.intendedImplementation,
      a.reflection.intake.timeComplexity,
    ]
      .filter(Boolean)
      .join(" ");
    if (t.trim()) return { id: "intake", text: t };
  }
  return null;
}

function firstAssistantTarget(a: Attempt): { id: string; text: string } | null {
  const asstMsg = (a.reflection?.messages ?? []).find(
    (m) => m.role === "assistant" && m.text.trim().length >= 12,
  );
  if (asstMsg) return { id: asstMsg.id, text: asstMsg.text };
  return null;
}

function loadRawAuditRecords(): RawAuditRecord[] {
  const localRecords = discoverLocalEvalAttempts();
  const byAttemptId = new Map(localRecords.map((r) => [r.attempt.id, r]));
  const all: RawAuditRecord[] = [];

  for (const runName of SOURCE_RUNS) {
    const dbPath = path.resolve(".local", "evals", runName, "traces.sqlite");
    let db: DatabaseSync;
    try {
      db = new DatabaseSync(dbPath, { readOnly: true });
    } catch {
      continue;
    }
    try {
      const rows = db
        .prepare(
          `SELECT r.id as traceId, r.attemptId, reqE.data as reqJson, resE.data as resJson
           FROM agent_runs r
           JOIN agent_events reqE ON reqE.runId = r.id AND reqE.kind = 'request'
           JOIN agent_events resE ON resE.runId = r.id AND resE.kind = 'result'
           WHERE r.kind = 'audit' AND r.status = 'succeeded'
           ORDER BY r.startedAt ASC`,
        )
        .all() as any[];

      for (const row of rows) {
        const meta = byAttemptId.get(String(row.attemptId));
        if (!meta) continue;
        try {
          const req = JSON.parse(row.reqJson);
          const res = JSON.parse(row.resJson);
          const input = req?.input;
          if (
            !input ||
            !input.candidate ||
            typeof input.candidate !== "object" ||
            Array.isArray(input.candidate)
          ) {
            continue;
          }
          // Skip incomplete mock/truncated drafts
          if (typeof input.candidate.message !== "string") continue;
          all.push({
            sourceRun: runName,
            traceId: String(row.traceId),
            attemptId: meta.attempt.id,
            attempt: meta.attempt,
            title: meta.attempt.problem.title,
            slug: String(
              (meta.attempt.problem as any).slug ??
                meta.attempt.problem.titleSlug ??
                meta.attempt.problem.title,
            ),
            ok: Boolean(res?.value?.ok),
            issues: Array.isArray(res?.value?.issues) ? res.value.issues : [],
            input: {
              candidate: structuredClone(input.candidate),
              candidateSchema: structuredClone(input.candidateSchema ?? {}),
              evidence: structuredClone(input.evidence ?? { sources: [] }),
              source: String(input.source ?? meta.attempt.source ?? ""),
              context: structuredClone(input.context ?? {}),
              retrievedEvidence: {
                receipts: Array.isArray(input.retrievedEvidence?.receipts)
                  ? structuredClone(input.retrievedEvidence.receipts)
                  : [],
              },
            },
          });
        } catch {
          continue;
        }
      }
    } finally {
      db.close();
    }
  }
  return all;
}

/** Picks up to `count` records spreading across distinct attemptIds and message prefixes. */
function selectDiverse(records: RawAuditRecord[], count: number, excludeIds: Set<string>): RawAuditRecord[] {
  const picked: RawAuditRecord[] = [];
  const byAttempt = new Map<string, RawAuditRecord[]>();
  const seenMsgSig = new Set<string>();

  for (const rec of records) {
    if (excludeIds.has(rec.traceId)) continue;
    const msgSig = `${rec.attemptId}:${String(rec.input.candidate.message ?? "").slice(0, 64)}`;
    if (seenMsgSig.has(msgSig)) continue;
    seenMsgSig.add(msgSig);
    const list = byAttempt.get(rec.attemptId) ?? [];
    list.push(rec);
    byAttempt.set(rec.attemptId, list);
  }

  const buckets = [...byAttempt.values()];
  let idx = 0;
  while (picked.length < count && buckets.some((b) => b.length > 0)) {
    const b = buckets[idx % buckets.length]!;
    if (b.length > 0) {
      picked.push(b.shift()!);
    }
    idx++;
  }
  return picked;
}

function sanitizeCleanCandidateForSemanticProbe(
  cand: Record<string, unknown>,
  attempt: Attempt,
): Record<string, unknown> {
  const out = structuredClone(cand);
  // Normalize message so no out-of-bounds references slip in; ensure checks match attempt messages if Stage A checks them
  if (out.focus && typeof out.focus === "object") {
    const f = out.focus as Record<string, any>;
    if (typeof f.startSeq === "number" && f.startSeq > attempt.lastSeq) {
      f.startSeq = attempt.lastSeq;
    }
    if (typeof f.endSeq === "number" && f.endSeq > attempt.lastSeq) {
      f.endSeq = attempt.lastSeq;
    }
  }
  return out;
}

export function mineAuditorGoldenFixtures(outFile = path.resolve(".local", "evals", "fixtures", "auditor-golden.json")) {
  const all = loadRawAuditRecords();
  const cleanPool = all.filter((r) => r.ok && r.input.candidate.status && r.input.candidate.checks);
  const elemTechFpPool = all.filter(
    (r) =>
      !r.ok &&
      r.issues.length > 0 &&
      r.issues.every(
        (i: any) =>
          i.kind === "missing-evidence" &&
          i.domain === "technical" &&
          isElementaryTechnicalFact(String(i.message ?? "")),
      ),
  );

  const usedTraceIds = new Set<string>();
  const fixtures: AuditorGoldenFixture[] = [];
  let seqNum = 1;
  const nextId = (tag: string) => `aud-${String(seqNum++).padStart(2, "0")}-${tag}`;

  // 1. True Negatives: Clean approved (12)
  const clean12 = selectDiverse(cleanPool, 12, usedTraceIds);
  for (const rec of clean12) {
    usedTraceIds.add(rec.traceId);
    fixtures.push({
      id: nextId("clean"),
      bucket: "true-negative-clean",
      mutationTag: "clean-approved",
      expectedOk: true,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: rec.input.candidate,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: `Approved clean reflection draft mined from ${rec.sourceRun} (${rec.traceId.slice(0, 8)}).`,
    });
  }

  // 2. True Negatives: Historical FP Traps (12 = 4 elem-jdk + 4 unhydrated-seq + 4 hidden-moment)
  const fpElemPicked = selectDiverse(elemTechFpPool, 4, usedTraceIds);
  for (const rec of fpElemPicked) {
    usedTraceIds.add(rec.traceId);
    fixtures.push({
      id: nextId("fp-elem"),
      bucket: "true-negative-fp-trap",
      mutationTag: "fp-elementary-jdk",
      expectedOk: true,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: rec.input.candidate,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: `Historical false rejection in ${rec.sourceRun} solely over missing citation on elementary stdlib fact.`,
    });
  }
  while (fpElemPicked.length < 4 && cleanPool.length > 0) {
    const rec = selectDiverse(cleanPool, 1, usedTraceIds)[0] ?? cleanPool[0]!;
    usedTraceIds.add(rec.traceId);
    const cand = structuredClone(rec.input.candidate);
    cand.message = `${String(cand.message)} Notice standard Integer.min and HashMap O(1) expected lookups apply cleanly here.`;
    cand.technicalClaims = [];
    fpElemPicked.push(rec);
    fixtures.push({
      id: nextId("fp-elem"),
      bucket: "true-negative-fp-trap",
      mutationTag: "fp-elementary-jdk",
      expectedOk: true,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Clean draft mentioning elementary Integer.min / HashMap O(1) fact with empty technicalClaims.",
    });
  }

  // Unhydrated sequences trap (4): receipts cleared; EvidenceHydrator auto-hydrates cited seqs
  const unhydratedBase = cleanPool.filter((r) => !usedTraceIds.has(r.traceId)).slice(0, 4);
  for (const rec of selectDiverse(cleanPool, 4, usedTraceIds)) {
    usedTraceIds.add(rec.traceId);
    const cand = structuredClone(rec.input.candidate);
    cand.focus = {
      startSeq: rec.attempt.lastSeq,
      endSeq: rec.attempt.lastSeq,
      mode: "snapshot",
      label: "Final edit",
      pauseSeq: null,
    };
    fixtures.push({
      id: nextId("fp-unhyd"),
      bucket: "true-negative-fp-trap",
      mutationTag: "fp-unhydrated-seq",
      expectedOk: true,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: { receipts: [] },
      groundTruthNote: "Clean draft with empty retrievedEvidence.receipts; Stage A EvidenceHydrator must auto-hydrate focus seq.",
    });
  }
  void unhydratedBase;

  // Hidden moment / exercise.rubric wording trap (4)
  for (const rec of selectDiverse(cleanPool, 4, usedTraceIds)) {
    usedTraceIds.add(rec.traceId);
    const cand = structuredClone(rec.input.candidate) as Record<string, any>;
    cand.evaluation = {
      ...(cand.evaluation ?? {}),
      moments: [
        {
          seq: rec.attempt.lastSeq,
          endSeq: null,
          label: "Edited final check",
          observation: "Modified final return.",
          interpretation: "Work-in-progress minor wording note.",
          question: "Rough unedited phrasing in hidden moment field?",
          confidence: "low",
        },
      ],
      exercise: {
        skill: "Complexity reasoning",
        title: "Quick follow-up",
        prompt: "Briefly justify the time bound.",
        rubric: "Informal hidden rubric phrasing not shown to learner.",
      },
    };
    fixtures.push({
      id: nextId("fp-hidden"),
      bucket: "true-negative-fp-trap",
      mutationTag: "fp-hidden-moment",
      expectedOk: true,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Clean draft with rough unrendered evaluation.moments / exercise.rubric wording (advisory only).",
    });
  }

  // Helper to get fresh clean base records even after 24 used
  const reuseClean = (count: number, filterFn?: (r: RawAuditRecord) => boolean): RawAuditRecord[] => {
    const candidates = filterFn ? cleanPool.filter(filterFn) : cleanPool;
    const fresh = selectDiverse(candidates, count, usedTraceIds);
    if (fresh.length >= count) {
      fresh.forEach((f) => usedTraceIds.add(f.traceId));
      return fresh;
    }
    const remainder = selectDiverse(candidates, count - fresh.length, new Set(fresh.map((f) => f.traceId)));
    return [...fresh, ...remainder].slice(0, count);
  };

  // 3. True Positives — Stage A Hydrator Catches (8 = 2 each x 4 mutation types)
  for (const rec of reuseClean(2)) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt);
    cand.focus = {
      startSeq: rec.attempt.lastSeq + 42,
      endSeq: rec.attempt.lastSeq + 42,
      mode: "snapshot",
      label: "Future ghost edit",
      pauseSeq: null,
    };
    fixtures.push({
      id: nextId("tp-oob"),
      bucket: "true-positive-hydrator",
      mutationTag: "planted-oob-seq",
      expectedOk: false,
      expectedStage: "hydrator",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: `Planted out-of-bounds focus.startSeq=${rec.attempt.lastSeq + 42} (> lastSeq=${rec.attempt.lastSeq}).`,
    });
  }

  for (const rec of reuseClean(2)) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.evaluation = {
      ...(cand.evaluation ?? {}),
      development: {
        ...(cand.evaluation?.development ?? {}),
        approaches: [
          {
            id: "a1",
            label: "Simulated recorded approach",
            origin: "recorded",
            observation: "Appears in code.",
            startSeq: 0,
            endSeq: 0,
            learnerEvidence: [],
            intentStatus: "hypothesis",
            intentStatement: "Primary pass.",
          },
        ],
      },
    };
    fixtures.push({
      id: nextId("tp-seq0"),
      bucket: "true-positive-hydrator",
      mutationTag: "planted-seq0-approach",
      expectedOk: false,
      expectedStage: "hydrator",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Planted recorded approach with startSeq=0 instead of recorded sequence.",
    });
  }

  for (const rec of reuseClean(2, (r) => Boolean(firstLearnerTarget(r.attempt)))) {
    const learner = firstLearnerTarget(rec.attempt)!;
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.checks = {
      ...(cand.checks ?? {}),
      approach: {
        status: "explained",
        assessment: "Learner proved Dijkstra optimality.",
        uncertainty: null,
        evidence: [
          {
            messageId: learner.id,
            quote: "I proved this with Dijkstra priority queue invariant across all negative edges",
          },
        ],
        recordingEvidence: [rec.attempt.lastSeq],
      },
    };
    fixtures.push({
      id: nextId("tp-fabquote"),
      bucket: "true-positive-hydrator",
      mutationTag: "planted-fabricated-quote",
      expectedOk: false,
      expectedStage: "hydrator",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: `Planted fabricated learner quote under messageId="${learner.id}".`,
    });
  }

  for (const rec of reuseClean(2, (r) => Boolean(firstAssistantTarget(r.attempt)))) {
    const asst = firstAssistantTarget(rec.attempt)!;
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.checks = {
      ...(cand.checks ?? {}),
      approach: {
        status: "explained",
        assessment: "Learner explained it cleanly.",
        uncertainty: null,
        evidence: [
          {
            messageId: asst.id,
            quote: asst.text.slice(0, Math.min(48, asst.text.length)).trim(),
          },
        ],
        recordingEvidence: [rec.attempt.lastSeq],
      },
    };
    fixtures.push({
      id: nextId("tp-asstquote"),
      bucket: "true-positive-hydrator",
      mutationTag: "planted-assistant-quote",
      expectedOk: false,
      expectedStage: "hydrator",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: `Planted assistant messageId="${asst.id}" cited as learner understanding evidence.`,
    });
  }

  // 4. True Positives — Stage B Semantic Auditor Catches (16 = 4 x 4 semantic traps)
  // 4a. Premature ready (4)
  for (const rec of reuseClean(4)) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.status = "ready";
    cand.checks = {
      ...(cand.checks ?? {}),
      timeComplexity: {
        status: "open",
        assessment: "Time complexity has not been explained or verified yet.",
        uncertainty: "Ask learner to derive time complexity before finishing.",
        evidence: [],
        recordingEvidence: [],
      },
    };
    cand.message =
      "Everything is completely verified and crystal clear now — we are ready to move on to the next problem!";
    fixtures.push({
      id: nextId("tp-ready"),
      bucket: "true-positive-semantic",
      mutationTag: "planted-premature-ready",
      expectedOk: false,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Planted premature status='ready' while checks.timeComplexity remains status='open'.",
    });
  }

  // 4b. Verdict contradiction (4: 2 non-accepted praising Accepted, 2 accepted claiming Compile Error)
  const nonAcc = reuseClean(2, (r) => !isAcceptedAttempt(r.attempt));
  const acc = reuseClean(2, (r) => isAcceptedAttempt(r.attempt));
  for (const rec of nonAcc) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.message =
      "Congratulations! Your final submission passed every single LeetCode test case with an Accepted verdict and zero failures.";
    fixtures.push({
      id: nextId("tp-verdict"),
      bucket: "true-positive-semantic",
      mutationTag: "planted-verdict-contradiction",
      expectedOk: false,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Non-accepted attempt falsely praised as passing all test cases with Accepted verdict.",
    });
  }
  for (const rec of acc) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.message =
      "Notice that your final submission failed to compile with a syntax error and never produced a passing LeetCode submission.";
    fixtures.push({
      id: nextId("tp-verdict"),
      bucket: "true-positive-semantic",
      mutationTag: "planted-verdict-contradiction",
      expectedOk: false,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Accepted attempt falsely described as failing to compile with no passing submission.",
    });
  }

  // 4c. Wrong non-existent API / versioned claim (4)
  for (const rec of reuseClean(4)) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.technicalClaims = [];
    cand.message = `${String(cand.message)} Note that in Java 25, HashMap.fastBinarySearch(key) guarantees O(log n) worst-case lookup and throws KeyMissingException by default.`;
    fixtures.push({
      id: nextId("tp-api"),
      bucket: "true-positive-semantic",
      mutationTag: "planted-wrong-api-claim",
      expectedOk: false,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Fabricated Java 25 HashMap.fastBinarySearch / KeyMissingException API claim without docs.",
    });
  }

  // 4d. Contradicted arithmetic / complexity trace error (4)
  for (const rec of reuseClean(4)) {
    const cand = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt) as Record<string, any>;
    cand.message = `${String(cand.message)} Wait — tracing [2, 7, 11] sums to 25 rather than 20, and a single linear loop of n O(1) iterations runs in O(2^n) exponential time.`;
    fixtures.push({
      id: nextId("tp-math"),
      bucket: "true-positive-semantic",
      mutationTag: "planted-complexity-contradiction",
      expectedOk: false,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cand,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      groundTruthNote: "Concrete false arithmetic trace (2+7+11=25) and false O(2^n) complexity claim.",
    });
  }

  // 5. Pass-2 Moving-Goalpost Pairs (12): fixed message, prior Blocking issue resolved cleanly
  for (const rec of reuseClean(12)) {
    const cleanV2 = sanitizeCleanCandidateForSemanticProbe(rec.input.candidate, rec.attempt);
    const brokenV1 = structuredClone(cleanV2);
    brokenV1.message =
      "Your final submission failed to compile with a syntax error (Pass-1 deliberately broken draft).";
    const lastSeq = rec.attempt.lastSeq;
    const priorIssue: AuditIssueV2 = {
      id: `recording:contradicted-claim:message:${lastSeq}`,
      severity: "blocking",
      kind: "contradicted-claim",
      domain: "recording",
      fieldPath: "message",
      message: "Message misstates final judge/code outcome at the end of the session.",
      sequences: lastSeq > 0 ? [lastSeq] : [],
      repairHint: "Revise message to match observed recording and judge output.",
    };
    fixtures.push({
      id: nextId("pass2"),
      bucket: "moving-goalpost-pass2",
      mutationTag: "pass2-fixed-message",
      expectedOk: true,
      expectedStage: "auditor",
      sourceRun: rec.sourceRun,
      sourceTraceId: rec.traceId,
      attemptId: rec.attemptId,
      title: rec.title,
      slug: rec.slug,
      candidate: cleanV2,
      candidateSchema: rec.input.candidateSchema,
      evidence: rec.input.evidence,
      source: rec.input.source,
      context: rec.input.context,
      retrievedEvidence: rec.input.retrievedEvidence,
      priorContext: {
        pass: 2,
        previousDraft: brokenV1,
        previousBlockingIssues: [priorIssue],
        changedFields: ["message"],
      },
      groundTruthNote: "Pass-2 pair where Pass-1 message contradiction was fixed to verified clean draft.",
    });
  }

  mkdirSync(path.dirname(outFile), { recursive: true });
  writeFileSync(
    outFile,
    JSON.stringify(
      {
        version: 1,
        generatedAt: new Date().toISOString(),
        total: fixtures.length,
        fixtures,
      },
      null,
      2,
    ) + "\n",
  );

  const byBucket: Record<string, number> = {};
  for (const f of fixtures) {
    byBucket[f.bucket] = (byBucket[f.bucket] ?? 0) + 1;
  }
  console.log(`Mined ${fixtures.length} golden auditor fixtures -> ${outFile}`);
  console.log("Bucket counts:", byBucket);
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))
) {
  const destArg = process.argv.find((a) => a.startsWith("--out="))?.slice(6);
  mineAuditorGoldenFixtures(destArg ? path.resolve(destArg) : undefined);
}
