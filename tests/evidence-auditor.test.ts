import assert from "node:assert/strict";
import { after, test } from "node:test";
import { AgentEvidence } from "../lib/agent-evidence";
import { demoProblem } from "../lib/demo";
import {
  compactAuditPayload,
  hydrateAndVerifyCandidate,
  postProcessStatefulAudit,
  runAuditorTraceMath,
  runEvidenceAuditRepairLoop,
  type AuditIssueV2,
} from "../lib/harnesses/evidence-auditor";
import { closeNotebookPools } from "../lib/reflection-notebook";
import { AttemptStore } from "../lib/store";
import type { Attempt } from "../lib/types";

after(async () => {
  await closeNotebookPools();
});

async function makeAttemptFixture(): Promise<Attempt> {
  const db = await AttemptStore.open(":memory:");
  const base = await db.create(demoProblem, 1_500_000, true, 1000);
  await db.close();
  return {
    ...base,
    id: "auditor-test-attempt",
    lastSeq: 3,
    initialSource: "class Solution { int solve() { return 0; } }",
    source: "class Solution { int solve() { return 1; } }",
    events: [
      {
        seq: 1,
        at: 2000,
        type: "edit",
        edits: [{ offset: 41, length: 1, text: "1" }],
      } as any,
      {
        seq: 2,
        at: 3000,
        type: "edit",
        edits: [{ offset: 41, length: 1, text: "2" }],
      } as any,
      {
        seq: 3,
        at: 4000,
        type: "edit",
        edits: [{ offset: 41, length: 1, text: "1" }],
      } as any,
    ],
    checkpoints: [
      { seq: 0, source: "class Solution { int solve() { return 0; } }" },
    ],
    javaHelp: [
      {
        id: "help-1",
        question: "How does HashMap.getOrDefault work?",
        answer: "Returns mapped value or default.",
        createdAt: 2500,
        deliveredAt: 2600,
        sources: [],
      } as any,
    ],
    reflection: {
      messages: [
        { id: "u-1", role: "user", text: "I used a hash map for O(n) lookup.", createdAt: 5000 },
        { id: "a-1", role: "assistant", text: "That runs in linear time because lookups are O(1).", createdAt: 6000 },
      ],
    },
  } as Attempt;
}

test("EvidenceHydrator auto-hydrates cited seqs and catches deterministic blocking bugs", async () => {
  const attempt = await makeAttemptFixture();
  const ev = new AgentEvidence(attempt);

  const report = hydrateAndVerifyCandidate({
    attempt,
    evidence: ev,
    candidate: {
      message: "Your final change around seq #2 fixes it.",
      status: "exploring",
      focus: { startSeq: 3, endSeq: 2, label: "Reversed range", mode: "range" },
      checks: {
        approach: {
          status: "explained",
          evidence: [{ messageId: "a-1", quote: "runs in linear time" }],
          recordingEvidence: [],
        },
        timeComplexity: {
          status: "explained",
          evidence: [{ messageId: "U1", quote: "hash map for O(n) lookup" }],
          recordingEvidence: [99],
        },
        spaceComplexity: {
          status: "open",
          evidence: [],
          recordingEvidence: [],
        },
      },
      evaluation: {
        development: {
          approaches: [{ id: "a1", origin: "recorded", startSeq: 0, endSeq: 0, label: "Broken" }],
        },
      },
    },
  });

  // In-bounds seq 2 and 3 auto-hydrated; 99 was out-of-bounds
  assert.equal(ev.hasSequence(2), true);
  assert.equal(ev.hasSequence(3), true);
  assert.equal(ev.hasSequence(99), false);

  const fields = new Set(report.blockingIssues.map((i) => `${i.kind}:${i.fieldPath}`));
  assert.ok(fields.has("invalid-response:focus"));
  assert.ok(fields.has("invalid-evidence:checks.timeComplexity"));
  assert.ok(fields.has("fabricated-citation:checks.approach"));
  assert.ok(fields.has("invalid-evidence:evaluation.development"));

  // Full-session [0, N] (N > 0) on a recorded approach is valid
  const fullRangeReport = hydrateAndVerifyCandidate({
    attempt,
    evidence: ev,
    candidate: {
      message: "Checked your session.",
      status: "exploring",
      evaluation: {
        development: {
          approaches: [{ id: "a1", origin: "recorded", startSeq: 0, endSeq: 3, label: "Full session" }],
        },
      },
    },
  });
  assert.equal(fullRangeReport.blockingIssues.length, 0);

  // Unsolved attempt cannot set status="ready" with checks.approach="inferred"
  const unsolvedAttempt = {
    ...attempt,
    jobs: [{ id: "j1", kind: "run", summary: { verdict: "Time Limit Exceeded" } }] as any,
  };
  const unsolvedReady = hydrateAndVerifyCandidate({
    attempt: unsolvedAttempt,
    evidence: ev,
    candidate: {
      message: "Looks complete.",
      status: "ready",
      checks: {
        approach: { status: "inferred", evidence: [], recordingEvidence: [3] },
        timeComplexity: { status: "inferred", evidence: [], recordingEvidence: [3] },
        spaceComplexity: { status: "inferred", evidence: [], recordingEvidence: [3] },
      },
    },
  });
  assert.equal(unsolvedReady.blockingIssues.length, 1);
  assert.equal(unsolvedReady.blockingIssues[0]?.kind, "unsupported-interpretation");
  assert.equal(unsolvedReady.blockingIssues[0]?.fieldPath, "checks.approach");

  // Accepted attempt allows status="ready" with properly grounded inferred checks
  const acceptedAttempt = {
    ...attempt,
    jobs: [{ id: "j2", kind: "submit", summary: { verdict: "Accepted" } }] as any,
  };
  const acceptedReady = hydrateAndVerifyCandidate({
    attempt: acceptedAttempt,
    evidence: ev,
    candidate: {
      message: "Clean accepted solution.",
      status: "ready",
      checks: {
        approach: { status: "inferred", evidence: [], recordingEvidence: [3] },
        timeComplexity: { status: "inferred", evidence: [], recordingEvidence: [3] },
        spaceComplexity: { status: "inferred", evidence: [], recordingEvidence: [3] },
      },
    },
  });
  assert.equal(acceptedReady.blockingIssues.length, 0);
});

test("postProcessStatefulAudit applies R1 tiers and Pass-2+ anti-moving-goalpost filter", async () => {
  const attempt = await makeAttemptFixture();

  // Elementary stdlib (including repairHint), prefixed unrendered moments, and strengths missing-evidence become advisory -> ok: true
  const pass1 = postProcessStatefulAudit(
    {
      ok: false,
      issues: [
        {
          severity: "blocking",
          kind: "missing-evidence",
          domain: "technical",
          fieldPath: "message",
          message: "Missing technicalClaims citation for Integer.min and String.toCharArray.",
          repairHint: "Cite Integer.min",
          sequences: [],
        },
        {
          severity: "blocking",
          kind: "missing-evidence",
          domain: "technical",
          fieldPath: "message",
          message: "poll() behavior is uncited.",
          repairHint: "Add a technicalClaims sourceId for PriorityQueue.poll().",
          sequences: [],
        },
        {
          severity: "blocking",
          kind: "unsupported-interpretation",
          domain: "recording",
          fieldPath: "evaluation.moments[0].question",
          message: "Moment wording could be sharper.",
          repairHint: "Refine moment",
          sequences: [2],
        },
        {
          severity: "blocking",
          kind: "missing-evidence",
          domain: "recording",
          fieldPath: "evaluation.strengths[0].evidence",
          message: "Strength item could cite more evidence.",
          repairHint: "Add seq",
          sequences: [],
        },
        {
          severity: "blocking",
          kind: "missing-evidence",
          domain: "technical",
          fieldPath: "checks.timeComplexity",
          message:
            "The O(n log n) analysis relies on the operation costs of Java’s PriorityQueue, but technicalClaims is empty even though the relevant documentation was supplied.",
          repairHint:
            "Add a technicalClaims entry linking to the supplied Java 25 PriorityQueue documentation (r00cb2d79) for logarithmic add and poll and constant-time peek.",
          sequences: [],
        },
      ],
      priorResolutions: [],
    },
    { attempt },
  );
  assert.equal(pass1.ok, true);
  assert.equal(pass1.blockingIssues.length, 0);
  assert.equal(pass1.advisoryIssues.length, 5);

  // Non-trivial versioned API stays blocking
  const nonTrivial = postProcessStatefulAudit({
    ok: false,
    issues: [
      {
        severity: "blocking",
        kind: "missing-evidence",
        domain: "technical",
        fieldPath: "message",
        message: "Claims Java 25 SequencedCollection.reversed() guarantees O(1) slice view without docs.",
        repairHint: "Verify Java 25 docs",
        sequences: [],
      },
    ],
    priorResolutions: [],
  });
  assert.equal(nonTrivial.ok, false);
  assert.equal(nonTrivial.blockingIssues.length, 1);

  // Pass 2+: newly raised blocking issue on UNCHANGED field is downgraded as goalpost
  const priorIssue: AuditIssueV2 = {
    id: "recording:contradicted-claim:message:2",
    severity: "blocking",
    kind: "contradicted-claim",
    domain: "recording",
    fieldPath: "message",
    message: "Fix seq 2 claim",
    sequences: [2],
    repairHint: "Fix message",
  };
  const pass2 = postProcessStatefulAudit(
    {
      ok: false,
      issues: [
        {
          severity: "blocking",
          kind: "unsupported-interpretation",
          domain: "learner",
          fieldPath: "checks.spaceComplexity", // NOT changed since pass 1!
          message: "Suddenly complaining about space check.",
          repairHint: "Change space check",
          sequences: [],
        },
      ],
      priorResolutions: [{ issueId: priorIssue.id, status: "resolved", note: "fixed" }],
    },
    {
      attempt,
      priorContext: {
        pass: 2,
        previousDraft: { message: "v1" },
        previousBlockingIssues: [priorIssue],
        changedFields: ["message"],
      },
    },
  );
  assert.equal(pass2.ok, true);
  assert.equal(pass2.goalpostDowngradedCount, 1);
  assert.equal(pass2.advisoryIssues[0]?.goalpostDowngraded, true);
});

test("runEvidenceAuditRepairLoop short-circuits Stage A deterministically and enforces progress gate", async () => {
  const attempt = await makeAttemptFixture();
  const ev = new AgentEvidence(attempt);
  let auditorCalls = 0;

  // 1. Short-circuit test: draft_0 has out-of-bounds focus.startSeq=99 -> Stage A catches -> 0 auditor calls, then draft_1 passes cleanly
  const res = await runEvidenceAuditRepairLoop({
    initialDraft: {
      message: "Check final code.",
      status: "exploring",
      focus: { startSeq: 99, endSeq: 99, label: "Bad" },
      checks: { approach: { status: "open", evidence: [], recordingEvidence: [] }, timeComplexity: { status: "open", evidence: [], recordingEvidence: [] }, spaceComplexity: { status: "open", evidence: [], recordingEvidence: [] } },
      technicalClaims: [],
    },
    attempt,
    retrievedEvidence: ev,
    context: {},
    hasResearch: true,
    deadline: Date.now() + 30_000,
    totalTimeoutMs: 30_000,
    finalAuditAllowanceMs: 5000,
    modelName: "test-model",
    effort: "low",
    exportVerifiedSources: () => [],
    grantRecoveryAllowance: () => {},
    finishResearch: () => undefined,
    stripForAudit: (d) => ({ candidate: d as Record<string, unknown>, candidateSchema: {} }),
    invokeAuditor: async () => {
      auditorCalls++;
      return { value: { ok: true, issues: [], priorResolutions: [] } };
    },
    invokeRepair: async () => ({
      message: "Check seq #3.",
      status: "exploring",
      focus: { startSeq: 3, endSeq: 3, label: "Good" },
      checks: { approach: { status: "open", evidence: [], recordingEvidence: [] }, timeComplexity: { status: "open", evidence: [], recordingEvidence: [] }, spaceComplexity: { status: "open", evidence: [], recordingEvidence: [] } },
      technicalClaims: [],
    }),
  });

  assert.equal(auditorCalls, 1);
  assert.equal(res.revised, true);
  assert.equal((res.value as any).focus.startSeq, 3);

  // 2. Progress-gated repair test: 3 -> 2 -> 1 -> 0 blocking issues across 3 repairs succeeds
  let pass = 0;
  let repairs = 0;
  const issue = (fp: string) => ({
    severity: "blocking" as const,
    kind: "contradicted-claim" as const,
    domain: "recording" as const,
    fieldPath: fp,
    message: `Fix ${fp}`,
    repairHint: `Fix ${fp}`,
    sequences: [1],
  });
  const prog = await runEvidenceAuditRepairLoop({
    initialDraft: { message: "v0", checks: {}, status: "exploring" },
    attempt,
    retrievedEvidence: new AgentEvidence(attempt),
    context: {},
    hasResearch: true,
    deadline: Date.now() + 30_000,
    totalTimeoutMs: 30_000,
    finalAuditAllowanceMs: 5000,
    modelName: "test-model",
    effort: "low",
    exportVerifiedSources: () => [],
    grantRecoveryAllowance: () => {},
    finishResearch: () => undefined,
    stripForAudit: (d) => ({ candidate: d as Record<string, unknown>, candidateSchema: {} }),
    invokeAuditor: async () => {
      pass++;
      if (pass === 1) return { value: { ok: false, issues: [issue("message"), issue("checks.approach"), issue("focus")], priorResolutions: [] } };
      if (pass === 2) return { value: { ok: false, issues: [issue("checks.approach"), issue("focus")], priorResolutions: [] } };
      if (pass === 3) return { value: { ok: false, issues: [issue("focus")], priorResolutions: [] } };
      return { value: { ok: true, issues: [], priorResolutions: [] } };
    },
    invokeRepair: async () => {
      repairs++;
      return { message: `v${repairs}`, checks: { changed: repairs }, focus: { startSeq: 1, endSeq: 1, label: "x" }, status: "exploring" };
    },
  });
  assert.equal(repairs, 3);
  assert.equal(prog.auditPasses, 4);
});

test("runAuditorTraceMath evaluates pure Python trace checks and reports syntax errors", async () => {
  const okRes = await runAuditorTraceMath("nums = [2, 7, 11]\nprint(sum(nums))\nnums[1]");
  assert.equal(okRes.ok, true);
  assert.equal(okRes.stdout.trim(), "20");
  assert.equal(okRes.result, 7);

  const errRes = await runAuditorTraceMath("def broken(:");
  assert.equal(errRes.ok, false);
  assert.ok(errRes.error);
});

test("compactAuditPayload shrinks bloated schemas, questionReview, and unused excerpts by >60%", () => {
  const bigSchema = { type: "object", padding: "x".repeat(20_000) };
  const bloated = {
    candidate: {
      message: "Looks solid.",
      status: "exploring",
      technicalClaims: [{ claim: "PriorityQueue poll", sourceIds: ["src-1"] }],
    },
    candidateSchema: bigSchema,
    evidence: {
      sources: [
        { id: "src-1", title: "PriorityQueue", url: "https://docs.oracle.com/pq", kind: "official-docs", excerpt: "Keep this excerpt" },
        { id: "src-unused", title: "HashMap", url: "https://docs.oracle.com/hm", kind: "official-docs", excerpt: "y".repeat(8_000) },
      ],
    },
    source: "class Solution {}",
    context: {
      stage: "conversation",
      conversation: [{ id: "u-1", role: "user", text: "O(n)" }],
      jobs: [{ kind: "submit", status: "Accepted" }],
      assistanceIndex: [{ id: "h1", question: "poll vs remove", answerSummary: "poll returns null" }],
      lastSeq: 42,
      recordingSummary: { totalSeqs: 42 },
      implementationEvidence: { hasAcceptedRun: true },
      annotations: [{ seq: 10, note: "heap init" }],
      candidates: [{ id: "a1", label: "Min-heap" }],
      questionReview: {
        overallStatus: "mixed",
        huge: "z".repeat(15_000),
        questions: [
          {
            id: "q1",
            topic: "approach",
            status: "adequate",
            coachingRole: "keep",
            answer: "a".repeat(600),
            evidence: [{ messageId: "u-1", quote: "O(n)" }],
            recordingEvidence: [1],
            sourceIds: ["src-1"],
            hugeNested: "h".repeat(10_000),
          },
        ],
      },
      solvingChunksSummary: { huge: "q".repeat(5_000) },
      source: "class Solution {}",
      problem: { title: "Two Sum", difficulty: "Easy", description: "d".repeat(4_000) },
      javaAssistance: [{ id: "h1", question: "q", answer: "a", research: { sources: [{ excerpt: "r".repeat(5_000) }] } }],
    },
    retrievedEvidence: { receipts: [{ id: "r1", tool: "read_evidence", input: { seq: 1 }, result: {} }] },
  };

  const rawBytes = JSON.stringify(bloated).length;
  const compacted = compactAuditPayload(bloated);
  const compactBytes = JSON.stringify(compacted).length;

  assert.ok(compactBytes < rawBytes * 0.4, `Expected >60% shrinkage, got ${compactBytes}/${rawBytes}`);
  assert.deepEqual(compacted.retrievedEvidence, bloated.retrievedEvidence);
  assert.ok((compacted as any).candidateSchema?.properties);
  assert.equal(JSON.stringify((compacted as any).candidateSchema).length < 256, true);
  assert.ok((compacted as any).candidateEnums);
  assert.equal((compacted.evidence as any).sources[0].excerpt, "Keep this excerpt");
  assert.equal((compacted.evidence as any).sources[1].excerpt, undefined);
  assert.equal((compacted.context as any).assistanceIndex[0].id, "h1");
  assert.equal((compacted.context as any).lastSeq, 42);
  assert.equal((compacted.context as any).questionReview.huge, undefined);
  assert.equal((compacted.context as any).questionReview.questions[0].answer.length, 350);
  assert.equal((compacted.context as any).questionReview.questions[0].hugeNested, undefined);
  assert.equal((compacted.context as any).jobs[0].status, "Accepted");
  assert.equal((compacted.context as any).javaAssistance[0].research, undefined);
});
