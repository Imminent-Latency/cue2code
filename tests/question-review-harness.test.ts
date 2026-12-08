import assert from "node:assert/strict";
import { test } from "node:test";
import { extractStructuredJson } from "../lib/acp-runtime";
import { AgentEvidence } from "../lib/agent-evidence";
import { makeReviewStageRunner } from "../lib/agents";
import { demoProblem } from "../lib/demo";
import { classifyToolExecutionMode } from "../lib/harness/types";
import {
  buildRecordingIndex,
  collectVerifiedReviewSources,
  createQuestionReviewTools,
  normalizeAnswerInPlace,
  normalizeCoverageQuestionIds,
  normalizeJudgmentVerdictInPlace,
  questionReviewNotebookEnabled,
  resolveAssistanceId,
  resolveLearnerQuoteMatch,
  sanitizeStageAnswers,
  sanitizeStageJudgment,
  sanitizeTechnicalClaimsForReview,
} from "../lib/harnesses/question-review";
import { technicalClaimsSchema } from "../lib/java-research";
import {
  reviewTopics,
  questionJudgmentOutputSchema,
  type QuestionAnswer,
  type ReviewQuestion,
} from "../lib/question-review";
import { reviewQuestions, type ReviewStageRunner } from "../lib/question-review-runner";
import { AttemptStore } from "../lib/store";
import type { Attempt } from "../lib/types";
import type { z } from "zod";

async function makeBaseAttempt(): Promise<Attempt> {
  const db = await AttemptStore.open(":memory:");
  const base = await db.create(demoProblem, 1_500_000, true, 1000);
  await db.close();
  const initialSource = "class Solution {\n  int solve(int[] a) {\n    return 0;\n  }\n}";
  const midSource =
    "import java.util.*;\nclass Solution {\n  int solve(int[] a) {\n    Arrays.sort(a);\n    Map<Integer,Integer> m = new HashMap<>();\n    return a.length;\n  }\n}";
  const finalSource =
    "class Solution {\n  int solve(int[] a) {\n    int best = Integer.MIN_VALUE;\n    for (int x : a) best = Math.max(best, x);\n    return best;\n  }\n}";

  return {
    ...base,
    id: "qr-harness-attempt",
    lastSeq: 3,
    initialSource,
    source: finalSource,
    events: [
      {
        seq: 1,
        at: 5_000,
        type: "edit",
        edits: [{ offset: 0, length: initialSource.length, text: midSource }],
      } as any,
      {
        seq: 2,
        at: 18_000,
        type: "run",
        jobId: "job-run-1",
      } as any,
      {
        seq: 3,
        at: 40_000,
        type: "edit",
        edits: [{ offset: 0, length: midSource.length, text: finalSource }],
      } as any,
    ],
    checkpoints: [{ seq: 0, source: initialSource }],
    jobs: [
      {
        id: "job-run-1",
        kind: "run",
        state: "completed",
        seq: 2,
        createdAt: 18_000,
        source: midSource,
        summary: { verdict: "Wrong Answer" },
        result: { status_msg: "Wrong Answer", total_correct: 1, total_testcases: 3 },
      } as any,
    ],
    javaHelp: [
      {
        id: "help-1",
        question: "How does PriorityQueue order ties?",
        answer: "By natural order or Comparator.",
        askedAt: 25_000,
        deliveredAt: 26_000,
        requestSeq: 2,
        responseSeq: 2,
        sources: [
          "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/PriorityQueue.html",
        ],
        research: {
          query: "PriorityQueue natural order",
          lookups: [],
          sources: [
            {
              id: "src-pq",
              title: "PriorityQueue (Java SE 25)",
              url: "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/PriorityQueue.html",
              kind: "official-docs",
              version: "Java 25",
              retrievedAt: 26_000,
              excerpt: "Orders elements according to their natural ordering or Comparator.",
              digest: "pq-digest",
            },
          ],
        },
      } as any,
    ],
    reflection: {
      messages: [
        {
          id: "u-msg-1",
          role: "user",
          kind: "intake",
          text: "I used single pass linear scan with “Math.max” tracking.",
          createdAt: 50_000,
        },
        {
          id: "a-msg-1",
          role: "assistant",
          text: "Good pivot away from sorting.",
          createdAt: 55_000,
        },
      ],
    },
  } as Attempt;
}

test("buildRecordingIndex detects detours, jobs, javaHelp sources, and stays <50ms on 1200+ events", async () => {
  const attempt = await makeBaseAttempt();
  const idx = buildRecordingIndex(attempt);

  assert.equal(idx.summary.lastSeq, 3);
  assert.equal(idx.summary.jobCount, 1);
  assert.equal(idx.summary.assistanceCount, 1);
  assert.equal(idx.summary.hasAcceptedSubmit, false);
  assert.equal(idx.jobMilestones[0]?.verdict, "Wrong Answer");
  assert.equal(idx.verifiedCatalog.availableSources.length, 1);
  assert.equal(
    idx.verifiedCatalog.availableSources[0]?.url,
    "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/PriorityQueue.html",
  );
  assert.ok(
    idx.structuralMilestones.some(
      (m) =>
        m.kind === "detour" &&
        m.removedConstructs.includes("Arrays.sort") &&
        m.removedConstructs.includes("HashMap"),
    ),
    "Expected detour milestone detecting abandoned Arrays.sort / HashMap",
  );
  assert.ok(idx.timelinePhases.length >= 1);

  // Latency budget check on synthetic 1,200-event attempt
  const big = await makeBaseAttempt();
  const events: any[] = [];
  let seq = 1;
  const src0 = "class Solution { int x = 0; }";
  big.initialSource = src0;
  big.source = "class Solution { int x = 1; }";
  big.checkpoints = [{ seq: 0, source: src0 }];
  events.push({
    seq: seq++,
    at: 2_000,
    type: "edit",
    edits: [{ offset: 25, length: 1, text: "1" }],
  });
  for (let i = 0; i < 1200; i++) {
    events.push({
      seq: seq++,
      at: 3_000 + i * 20,
      type: "edit",
      edits: [{ offset: 25, length: 1, text: "1" }],
    });
  }
  big.events = events;
  big.lastSeq = events.length;

  const t0 = performance.now();
  const bigIdx = buildRecordingIndex(big);
  const elapsed = performance.now() - t0;
  assert.equal(bigIdx.summary.lastSeq, 1201);
  assert.ok(elapsed < 50, `Expected buildRecordingIndex <50ms, got ${elapsed.toFixed(1)}ms`);
});

test("createQuestionReviewTools provides parallel read-only tools and captures receipts", async () => {
  const attempt = await makeBaseAttempt();
  const ev = new AgentEvidence(attempt);
  const tools = createQuestionReviewTools(attempt, ev);

  for (const spec of tools.definitions) {
    assert.equal(classifyToolExecutionMode(spec.name), "read-only-parallel");
  }

  const replayed = (await tools.handle("replay_seq", { seqs: [1, 3] })) as any;
  assert.equal(replayed.snapshots.length, 2);
  assert.ok(replayed.snapshots[0].code.includes("Arrays.sort"));

  const diffed = (await tools.handle("diff_seqs", {
    pairs: [{ from: 1, to: 3 }],
  })) as any;
  assert.equal(diffed.diffs.length, 1);
  assert.ok(diffed.diffs[0].diff.includes("Arrays.sort(a);"));
  assert.ok(diffed.diffs[0].diff.includes("Integer.MIN_VALUE"));

  const searched = (await tools.handle("search_edits", { query: "HashMap" })) as any;
  assert.equal(searched.matches.length, 1);
  assert.equal(searched.matches[0].seq, 1);

  const jobs = (await tools.handle("read_jobs", { kind: "all" })) as any;
  assert.equal(jobs.jobs.length, 1);
  assert.equal(jobs.jobs[0].summary.verdict, "Wrong Answer");

  const single = (await tools.handle("read_evidence", { seq: 0 })) as any;
  assert.equal(single.seq, 0);
  assert.ok(ev.bundle().receipts.length >= 4);
});

test("receipt-validator handles aliases, smart quotes, technicalClaims, and unverified URLs safely", async () => {
  const attempt = await makeBaseAttempt();
  const sources = collectVerifiedReviewSources(attempt);
  assert.equal(sources.length, 1);

  // Learner quotes: U1, H1, smart quotes & whitespace normalization allowed; assistant/answer rejected
  assert.deepEqual(
    resolveLearnerQuoteMatch(attempt, "U1", 'with "Math.max" tracking'),
    { matched: true, canonicalId: "u-msg-1", canonicalQuote: 'with "Math.max" tracking' },
  );
  assert.deepEqual(
    resolveLearnerQuoteMatch(attempt, "H1", "order ties"),
    { matched: true, canonicalId: "help-1", canonicalQuote: "order ties" },
  );
  assert.equal(
    resolveLearnerQuoteMatch(attempt, "help-1", "By natural order").matched,
    false,
  );
  assert.equal(
    resolveLearnerQuoteMatch(attempt, "A1", "Good pivot").matched,
    false,
  );
  assert.equal(resolveAssistanceId(attempt, "H1"), "help-1");
  assert.equal(resolveAssistanceId(attempt, "help-1"), "help-1");
  assert.equal(resolveAssistanceId(attempt, "H99"), undefined);

  // sanitizeTechnicalClaimsForReview: resolves URL-as-ID, strips unknown, demotes unverified
  const pqUrl = sources[0]!.url;
  const claimsSan = sanitizeTechnicalClaimsForReview(
    {
      technicalClaims: [
        { claim: "PQ order", basis: "documented", sourceIds: [pqUrl], use: "assessment" },
        { claim: "Unknown API", basis: "documented", sourceIds: ["invented-id"], use: "assessment" },
      ],
    },
    sources,
  );
  const claimsOut = (claimsSan.value as any).technicalClaims;
  assert.doesNotThrow(() => technicalClaimsSchema.parse(claimsOut));
  assert.deepEqual(claimsOut[0].sourceIds, ["src-pq"]);
  assert.equal(claimsOut[0].basis, "documented");
  assert.equal(claimsOut[1].basis, "unverified");
  assert.equal(claimsOut[1].use, "explanation");

  // sanitizeStageAnswers & sanitizeStageJudgment
  const verifiedUrls = new Set([pqUrl]);
  const ansIn: QuestionAnswer[] = [
    {
      questionId: "q-doc",
      classification: "observed",
      answer: "Uses PriorityQueue.",
      justification: "Cite docs.",
      supporting: {
        sequences: [],
        learner: [{ messageId: "U1", quote: '"Math.max" tracking' }],
        assistanceIds: [],
        sourceUrls: [pqUrl, "https://docs.oracle.com/invented"],
      },
      conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
      alternatives: [],
      uncertainty: null,
    },
    {
      questionId: "q-only-bad",
      classification: "observed",
      answer: "Hallucinated source.",
      justification: "Invented.",
      supporting: {
        sequences: [],
        learner: [],
        assistanceIds: [],
        sourceUrls: ["https://docs.oracle.com/invented"],
      },
      conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
      alternatives: [],
      uncertainty: null,
    },
  ];
  const ansSan = sanitizeStageAnswers(attempt, ansIn, verifiedUrls);
  assert.deepEqual(ansSan.answers[0]!.supporting.sourceUrls, [pqUrl]);
  assert.equal(ansSan.answers[0]!.supporting.learner[0]!.messageId, "u-msg-1");
  assert.equal(ansSan.answers[1]!.classification, "unresolved");
  assert.ok(ansSan.answers[1]!.uncertainty);

  const judgIn: z.infer<typeof questionJudgmentOutputSchema> = {
    refreshIds: [],
    verdicts: [
      {
        ...ansIn[1]!,
        decision: "accept",
        missingEvidence: "none",
        coachingRole: "worth-sharing",
        disposition: "resolved-internally",
      },
    ],
    coverage: reviewTopics.map((topic) => ({
      topic,
      questionIds: ["q-only-bad"],
      rationale: "Covered.",
    })),
    missingQuestions: [],
    coverageComplete: true,
    limitations: [],
  };
  const judgSan = sanitizeStageJudgment(attempt, judgIn, verifiedUrls);
  assert.equal(judgSan.judgment.verdicts[0]!.decision, "needs-evidence");
  assert.equal(judgSan.judgment.verdicts[0]!.coachingRole, "background");
  assert.equal(judgSan.judgment.verdicts[0]!.disposition, "deferred");
});

test("reviewQuestions preserves javaHelp sources and survives an unretrieved citation in Stage 2/3", async () => {
  const attempt = await makeBaseAttempt();
  const pqUrl = attempt.javaHelp![0]!.research!.sources[0]!.url;

  const q1: ReviewQuestion = {
    id: "q-pq",
    topic: "assistance",
    kind: "technical",
    question: "How does PriorityQueue order ties?",
    purpose: "Check tie-breaking behavior.",
    priority: "high",
    anchors: { sequences: [2], learner: [], assistanceIds: ["help-1"], sourceUrls: [] },
  };
  const q2: ReviewQuestion = {
    id: "q-inv",
    topic: "complexity",
    kind: "technical",
    question: "Does Integer.max guarantee branchless execution?",
    purpose: "Avoid citing unretrieved secondary claims.",
    priority: "low",
    anchors: { sequences: [3], learner: [], assistanceIds: [], sourceUrls: [] },
  };
  const coverage = reviewTopics.map((topic) => ({
    topic,
    questionIds: ["q-pq", "q-inv"],
    rationale: "Covered all topics.",
  }));

  let sawRecordingIndex = false;
  let stage1CompactedAssistance = false;
  let stage3EvidenceDeduped = false;
  const runner: ReviewStageRunner = async (stage, _policy, input: any) => {
    if (stage === "question-generation") {
      sawRecordingIndex = Boolean(input.inventory?.recordingIndex);
      const j0 = input.inventory?.javaAssistance?.[0];
      stage1CompactedAssistance = Boolean(
        j0 &&
          Array.isArray(j0.sources) &&
          typeof j0.answer === "string" &&
          j0.research === undefined,
      );
      return {
        model: "test",
        research: {
          query: "pq",
          lookups: [],
          sources: attempt.javaHelp![0]!.research!.sources,
          claims: [],
          symbols: [],
          runtime: { editorJava: 25, executionJava: null },
        },
        value: { questions: [q1, q2], refreshIds: [], coverage },
      };
    }
    if (stage === "question-analysis") {
      return {
        model: "test",
        research: {
          query: "pq-dup",
          lookups: [],
          sources: attempt.javaHelp![0]!.research!.sources,
          claims: [],
          symbols: [],
          runtime: { editorJava: 25, executionJava: null },
        },
        value: {
          answers: [
            {
              questionId: "q-pq",
              classification: "observed",
              answer: "Uses PriorityQueue natural order or Comparator.",
              justification: "From javaHelp source.",
              supporting: {
                sequences: [2],
                learner: [],
                assistanceIds: ["help-1"],
                sourceUrls: [pqUrl, "https://docs.oracle.com/invented-extra"],
              },
              conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
              alternatives: [],
              uncertainty: null,
            },
            {
              questionId: "q-inv",
              classification: "observed",
              answer: "Claims branchless max.",
              justification: "Invented source.",
              supporting: {
                sequences: [],
                learner: [],
                assistanceIds: [],
                sourceUrls: ["https://docs.oracle.com/invented-only"],
              },
              conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
              alternatives: [],
              uncertainty: null,
            },
          ],
        },
      };
    }
    const verifiedSources = input.evidence?.verifiedSources ?? [];
    const uniqueUrls = new Set(verifiedSources.map((s: any) => s.url));
    stage3EvidenceDeduped =
      Array.isArray(input.evidence?.stages) &&
      verifiedSources.length === 1 &&
      uniqueUrls.size === 1 &&
      uniqueUrls.has(pqUrl);
    return {
      model: "test",
      value: {
        refreshIds: [],
        verdicts: [
          {
            questionId: "q-pq",
            classification: "observed",
            answer: "Uses PriorityQueue natural order or Comparator.",
            justification: "Verified by javaHelp official docs.",
            supporting: {
              sequences: [2],
              learner: [],
              assistanceIds: ["help-1"],
              sourceUrls: [pqUrl],
            },
            conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
            alternatives: [],
            uncertainty: null,
            decision: "accept",
            missingEvidence: "none",
            coachingRole: "worth-sharing",
            disposition: "resolved-internally",
          },
          {
            questionId: "q-inv",
            classification: "observed",
            answer: "Claims branchless max.",
            justification: "Unretrieved URL only.",
            supporting: {
              sequences: [],
              learner: [],
              assistanceIds: [],
              sourceUrls: ["https://docs.oracle.com/invented-only"],
            },
            conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
            alternatives: [],
            uncertainty: null,
            decision: "accept",
            missingEvidence: "none",
            coachingRole: "worth-sharing",
            disposition: "resolved-internally",
          },
        ],
        coverage,
        missingQuestions: [],
        coverageComplete: true,
        limitations: [],
      },
    };
  };

  const review = await reviewQuestions(attempt, runner);
  assert.equal(sawRecordingIndex, true);
  assert.equal(stage1CompactedAssistance, true);
  assert.equal(stage3EvidenceDeduped, true);
  assert.ok((review.sources ?? []).some((s) => s.url === pqUrl));
  const pqEntry = review.questions.find((e) => e.question.id === "q-pq")!;
  assert.equal(pqEntry.verdict.decision, "accept");
  assert.deepEqual(pqEntry.candidate.supporting.sourceUrls, [pqUrl]);
  const invEntry = review.questions.find((e) => e.question.id === "q-inv")!;
  assert.equal(invEntry.verdict.decision, "needs-evidence");
  assert.equal(invEntry.verdict.coachingRole, "background");
  assert.equal(invEntry.verdict.disposition, "deferred");
});

test("makeReviewStageRunner wires parallel question-review tools and normalizes technicalClaims", async () => {
  const attempt = await makeBaseAttempt();
  const capturedOptions: any[] = [];
  const fakeRuntime = {
    run: async (
      _role: any,
      _policy: any,
      _input: any,
      _schema: any,
      _attempt: any,
      _choice: any,
      options: any,
    ) => {
      capturedOptions.push(options);
      const raw = {
        answers: [
          {
            questionId: "q-pq",
            classification: "unresolved",
            answer: "Needs check.",
            justification: "Missing uncertainty normalized automatically.",
            supporting: {
              sequences: [2],
              learner: [{ messageId: "U1", quote: 'with "Math.max" tracking' }],
              assistanceIds: [],
              sourceUrls: [],
            },
            conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
            alternatives: ["Check PriorityQueue Comparator overload."],
            uncertainty: null,
          },
        ],
        technicalClaims: [
          {
            claim: "Unretrieved",
            basis: "documented",
            sourceIds: ["missing-id"],
            use: "assessment",
          },
        ],
      };
      const normalized = options.normalizeOutput(raw, []);
      return { value: normalized, threadId: "t1", model: "test" };
    },
  };

  const runner = makeReviewStageRunner(
    attempt,
    { model: "test", effort: "low" },
    fakeRuntime as any,
  );
  const res = await runner(
    "question-analysis",
    "policy",
    {},
    {},
    () => {},
  );
  const opt = capturedOptions[0];
  assert.equal(opt.maxToolRounds, 10);
  assert.equal(opt.omitReadEvidence, true);
  assert.ok(opt.extraTools.definitions.some((d: any) => d.name === "replay_seq"));
  assert.ok(opt.extraTools.definitions.some((d: any) => d.name === "diff_seqs"));
  assert.ok(opt.extraTools.definitions.some((d: any) => d.name === "search_edits"));
  assert.ok(opt.extraTools.definitions.some((d: any) => d.name === "read_jobs"));
  const out = res.value as any;
  assert.equal(out.answers[0].supporting.learner[0].messageId, "u-msg-1");
  assert.equal(
    out.answers[0].uncertainty,
    "Check PriorityQueue Comparator overload.",
  );
  assert.equal(out.technicalClaims[0].basis, "unverified");
  assert.equal(out.technicalClaims[0].use, "explanation");
});

test("makeReviewStageRunner normalizes Stage-1 anchors and Stage-3 missingQuestions anchors", async () => {
  const attempt = await makeBaseAttempt();
  const genRuntime = {
    run: async (
      _role: any,
      _policy: any,
      _input: any,
      _schema: any,
      _attempt: any,
      _choice: any,
      options: any,
    ) => {
      const raw = {
        questions: [
          {
            id: "q-gen-1",
            topic: "assistance",
            kind: "technical",
            question: "Did PriorityQueue ordering matter?",
            purpose: "Check help anchor.",
            priority: "high",
            anchors: {
              sequences: [2],
              learner: [
                { messageId: "U1", quote: 'with "Math.max" tracking' },
                { messageId: "H1", quote: "order ties" },
              ],
              assistanceIds: ["H1", "H1"],
              sourceUrls: ["https://docs.oracle.com/should-be-cleared"],
            },
          },
        ],
        refreshIds: [],
        coverage: [],
      };
      return { value: options.normalizeOutput(raw, []), threadId: "t-gen", model: "test" };
    },
  };
  const genRunner = makeReviewStageRunner(attempt, { model: "test", effort: "low" }, genRuntime as any);
  const genOut = (await genRunner("question-generation", "policy", {}, {}, () => {})).value as any;
  assert.equal(genOut.questions[0].anchors.learner[0].messageId, "u-msg-1");
  assert.equal(genOut.questions[0].anchors.learner[1].messageId, "help-1");
  assert.deepEqual(genOut.questions[0].anchors.assistanceIds, ["help-1"]);
  assert.deepEqual(genOut.questions[0].anchors.sourceUrls, []);

  // Typo snapping on near-verbatim help question + rejecting fabricated quotes/answers
  const typoAttempt = await makeBaseAttempt();
  typoAttempt.javaHelp!.push({
    id: "help-typo",
    question: "why are my java checks unabailable?",
    answer: "Please share the exact unavailable error message.",
  } as any);
  const typoSnap = resolveLearnerQuoteMatch(
    typoAttempt,
    "help-typo",
    "why are my java checks unavailable?",
  );
  assert.equal(typoSnap.matched, true);
  assert.equal(typoSnap.canonicalId, "help-typo");
  assert.equal(typoSnap.canonicalQuote, "why are my java checks unabailable?");
  assert.equal(
    resolveLearnerQuoteMatch(
      typoAttempt,
      "help-typo",
      "Please share the exact unavailable error message.",
    ).matched,
    false,
  );
  assert.equal(
    resolveLearnerQuoteMatch(
      typoAttempt,
      "help-typo",
      "something completely fabricated about sorting arrays",
    ).matched,
    false,
  );

  // Stage-3 verdict & Stage-2 intent normalization helpers
  const vAcceptMissingLearner: Record<string, any> = {
    questionId: "q6",
    classification: "supported-inference",
    supporting: { sequences: [1185], learner: [], assistanceIds: [], sourceUrls: [] },
    decision: "accept",
    missingEvidence: "learner",
    disposition: "resolved-internally",
    coachingRole: "background",
  };
  normalizeJudgmentVerdictInPlace(vAcceptMissingLearner, "understanding");
  assert.equal(vAcceptMissingLearner.decision, "qualify");

  const vAskUserTech: Record<string, any> = {
    questionId: "q2",
    classification: "unresolved",
    decision: "needs-evidence",
    missingEvidence: "technical",
    disposition: "ask-user",
    coachingRole: "blocking-question",
  };
  normalizeJudgmentVerdictInPlace(vAskUserTech, "technical");
  assert.equal(vAskUserTech.disposition, "deferred");
  assert.equal(vAskUserTech.coachingRole, "background");

  const aIntentNoQuote: Record<string, any> = {
    questionId: "q3",
    classification: "observed",
    supporting: { sequences: [1], learner: [], assistanceIds: [], sourceUrls: [] },
    alternatives: ["Learner may have reconsidered heap complexity."],
    uncertainty: null,
  };
  normalizeAnswerInPlace(aIntentNoQuote, "intent");
  assert.equal(aIntentNoQuote.classification, "plausible");
  assert.ok(aIntentNoQuote.uncertainty);

  // Coverage questionId prefix alias resolution & dangling ID removal
  const cov = [
    { topic: "correctness", questionIds: ["q7", "q8", "q-does-not-exist", "q7"], rationale: "Covered." },
    { topic: "complexity", questionIds: ["q8-complexity-final"], rationale: "Covered." },
  ];
  normalizeCoverageQuestionIds(
    cov,
    new Set(["q7-correctness-final", "q8-complexity-final"]),
  );
  assert.deepEqual(cov[0]!.questionIds, ["q7-correctness-final", "q8-complexity-final"]);
  assert.deepEqual(cov[1]!.questionIds, ["q8-complexity-final"]);

  // Invalid backslash escape repair (e.g. LaTeX math in JSON)
  const parsedLatex = extractStructuredJson(
    '{"answer":"Costs \\(O(n \\log n)\\) time\\nwith \\"quotes\\""}',
  );
  assert.equal(parsedLatex.answer, 'Costs \\(O(n \\log n)\\) time\nwith "quotes"');

  // 1-char UUID typo recovery on >=20-char learner/help IDs while strictly blocking assistant/answer quotes
  const uuidAttempt = await makeBaseAttempt();
  const realUserId = "12962fe4-6bbb-4fe8-8407-72890165ba22";
  const typoUserId = "12962fe4-6bbb-4fe7-8407-72890165ba22";
  const realHelpUuid = "5b236ed9-b3bb-490d-8b44-6f39a25d0c29";
  const typoHelpUuid = "5b236ed9-b3bb-490c-8b44-6f39a25d0c29";
  uuidAttempt.reflection = {
    messages: [
      {
        id: realUserId,
        role: "user",
        kind: "intake",
        text: "Prior familiarity: New to me\n\nAuxiliary space complexity:\nO(nlogn)\n\nRuntime complexity:\nO(n)",
        createdAt: 1000,
      },
      {
        id: "a1b2c3d4-e5f6-4789-abcd-ef0123456789",
        role: "assistant",
        text: "Let us trace that complexity carefully together.",
        createdAt: 2000,
      },
    ],
  };
  uuidAttempt.javaHelp = [
    {
      id: realHelpUuid,
      question: "what is the runtime of heapify?",
      answer: "Building a heap bottom-up runs in linear time.",
    } as any,
  ];
  assert.deepEqual(
    resolveLearnerQuoteMatch(
      uuidAttempt,
      typoUserId,
      "Auxiliary space complexity:\nO(nlogn)",
    ),
    {
      matched: true,
      canonicalId: realUserId,
      canonicalQuote: "Auxiliary space complexity:\nO(nlogn)",
    },
  );
  assert.equal(
    resolveLearnerQuoteMatch(
      uuidAttempt,
      typoHelpUuid,
      "Building a heap bottom-up runs in linear time.",
    ).matched,
    false,
  );
  assert.equal(
    resolveLearnerQuoteMatch(
      uuidAttempt,
      "a1b2c3d4-e5f6-4788-abcd-ef0123456789",
      "Let us trace that complexity carefully together.",
    ).matched,
    false,
  );
  assert.equal(resolveAssistanceId(uuidAttempt, typoHelpUuid), realHelpUuid);

  // Ordered ellipsis learner quote snapping & fabricated segment rejection
  assert.deepEqual(
    resolveLearnerQuoteMatch(
      uuidAttempt,
      realUserId,
      "Prior familiarity: New to me … Runtime complexity: O(n)",
    ),
    {
      matched: true,
      canonicalId: realUserId,
      canonicalQuote:
        "Prior familiarity: New to me Auxiliary space complexity: O(nlogn) Runtime complexity: O(n)",
    },
  );
  assert.equal(
    resolveLearnerQuoteMatch(
      uuidAttempt,
      realUserId,
      "Prior familiarity: New to me … invented claim",
    ).matched,
    false,
  );

  // normalizeReviewStageOutput defaults undefined technicalClaims to []
  const missingClaimsRuntime = {
    run: async (
      _role: any,
      _policy: any,
      _input: any,
      _schema: any,
      _attempt: any,
      _choice: any,
      options: any,
    ) => {
      const raw = {
        answers: [
          {
            questionId: "q-pq",
            classification: "observed",
            answer: "The final source uses `magMap.put(c, 1)`.",
            justification: "Observed in the final source.",
            supporting: { sequences: [0], learner: [], assistanceIds: [], sourceUrls: [] },
            conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
            alternatives: [],
            uncertainty: null,
          },
        ],
      };
      return { value: options.normalizeOutput(raw, []), threadId: "t-mc", model: "test" };
    },
  };
  const missingClaimsRunner = makeReviewStageRunner(
    attempt,
    { model: "test", effort: "low" },
    missingClaimsRuntime as any,
  );
  const missingClaimsOut = (
    await missingClaimsRunner("question-analysis", "policy", {}, {}, () => {})
  ).value as any;
  assert.doesNotThrow(() => technicalClaimsSchema.parse(missingClaimsOut.technicalClaims));
  assert.deepEqual(missingClaimsOut.technicalClaims, []);

  // normalizeAnswerInPlace anchors final-source code observations to seq 0, and demotes ungrounded non-code claims
  const finalCodeAns: Record<string, any> = {
    questionId: "q-code-seq0",
    classification: "observed",
    answer: "Checks character counts using `magMap.put(currRansomChar, count)`.",
    justification: "The final source decrements character frequencies in the second loop.",
    supporting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
    conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
    alternatives: [],
    uncertainty: null,
  };
  normalizeAnswerInPlace(finalCodeAns, "understanding");
  assert.equal(finalCodeAns.classification, "observed");
  assert.deepEqual(finalCodeAns.supporting.sequences, [0]);

  const emptyNonCodeAns: Record<string, any> = {
    questionId: "q-noncode-empty",
    classification: "supported-inference",
    answer: "Learner wanted faster runtime.",
    justification: "Inferred without explicit citation.",
    supporting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
    conflicting: { sequences: [], learner: [], assistanceIds: [], sourceUrls: [] },
    alternatives: [],
    uncertainty: null,
  };
  normalizeAnswerInPlace(emptyNonCodeAns, "intent");
  assert.equal(emptyNonCodeAns.classification, "unresolved");
  assert.ok(emptyNonCodeAns.uncertainty);

  const judgeRuntime = {
    run: async (
      _role: any,
      _policy: any,
      _input: any,
      _schema: any,
      _attempt: any,
      _choice: any,
      options: any,
    ) => {
      const raw = {
        refreshIds: [],
        verdicts: [],
        coverage: [],
        missingQuestions: [
          {
            id: "q-miss-1",
            topic: "assistance",
            kind: "learner",
            question: "Why ask H1?",
            purpose: "Resolve alias.",
            priority: "low",
            anchors: {
              sequences: [],
              learner: [{ messageId: "H1", quote: "order ties" }],
              assistanceIds: ["H1"],
              sourceUrls: ["https://docs.oracle.com/cleared"],
            },
          },
        ],
        coverageComplete: true,
        limitations: [],
      };
      return { value: options.normalizeOutput(raw, []), threadId: "t-j", model: "test" };
    },
  };
  const judgeRunner = makeReviewStageRunner(attempt, { model: "test", effort: "low" }, judgeRuntime as any);
  const judgeOut = (await judgeRunner("question-judgment", "policy", {}, {}, () => {})).value as any;
  assert.equal(judgeOut.missingQuestions[0].anchors.learner[0].messageId, "help-1");
  assert.deepEqual(judgeOut.missingQuestions[0].anchors.assistanceIds, ["help-1"]);
  assert.deepEqual(judgeOut.missingQuestions[0].anchors.sourceUrls, []);
  assert.equal(judgeOut.coverageComplete, false);

  // Omitted Stage-1 anchor/refreshIds arrays default cleanly; bare string learner refs & bogus assistanceIds sanitize cleanly
  const omittedGenRuntime = {
    run: async (
      _role: any,
      _policy: any,
      _input: any,
      _schema: any,
      _attempt: any,
      _choice: any,
      options: any,
    ) => {
      const raw = {
        questions: [
          {
            id: "q-omitted",
            topic: "correctness",
            kind: "technical",
            question: "Does it check bounds?",
            purpose: "Confirm bounds.",
            priority: "high",
            anchors: { sequences: [3], learner: [] },
          },
        ],
        coverage: [],
      };
      return { value: options.normalizeOutput(raw, []), threadId: "t-om", model: "test" };
    },
  };
  const omittedGenOut = (
    await makeReviewStageRunner(attempt, { model: "test", effort: "low" }, omittedGenRuntime as any)(
      "question-generation",
      "policy",
      {},
      {},
      () => {},
    )
  ).value as any;
  assert.deepEqual(omittedGenOut.refreshIds, []);
  assert.deepEqual(omittedGenOut.questions[0].anchors.assistanceIds, []);
  assert.deepEqual(omittedGenOut.questions[0].anchors.sourceUrls, []);

  const bareAndBadHelpRuntime = {
    run: async (
      _role: any,
      _policy: any,
      _input: any,
      _schema: any,
      _attempt: any,
      _choice: any,
      options: any,
    ) => {
      const raw = {
        answers: [
          {
            questionId: "q-pq",
            classification: "observed",
            answer: "Used PriorityQueue and single pass scan.",
            justification: "Confirmed by learner quote and H1.",
            supporting: {
              sequences: [2],
              learner: [
                'I used single pass linear scan with "Math.max" tracking.',
                "not a real quote anywhere in the session",
              ],
              assistanceIds: ["H1", "rb3bf5cd3"],
              sourceUrls: [],
            },
            conflicting: {},
          },
        ],
      };
      return { value: options.normalizeOutput(raw, []), threadId: "t-bh", model: "test" };
    },
  };
  const bareOut = (
    await makeReviewStageRunner(attempt, { model: "test", effort: "low" }, bareAndBadHelpRuntime as any)(
      "question-analysis",
      "policy",
      {},
      {},
      () => {},
    )
  ).value as any;
  assert.deepEqual(bareOut.answers[0].supporting.learner, [
    {
      messageId: "u-msg-1",
      quote: 'I used single pass linear scan with "Math.max" tracking.',
    },
  ]);
  assert.deepEqual(bareOut.answers[0].supporting.assistanceIds, ["help-1"]);
  assert.deepEqual(bareOut.answers[0].conflicting, {
    sequences: [],
    learner: [],
    assistanceIds: [],
    sourceUrls: [],
  });
});

test("questionReviewNotebookEnabled defaults off so Question Review uses parallel tools", () => {
  const prev = process.env.DUO_QR_NOTEBOOK;
  try {
    delete process.env.DUO_QR_NOTEBOOK;
    assert.equal(questionReviewNotebookEnabled(), false);
    assert.equal(questionReviewNotebookEnabled(true), true);
    assert.equal(questionReviewNotebookEnabled(false), false);

    process.env.DUO_QR_NOTEBOOK = "1";
    assert.equal(questionReviewNotebookEnabled(), true);
    assert.equal(questionReviewNotebookEnabled(false), false);
  } finally {
    if (prev === undefined) delete process.env.DUO_QR_NOTEBOOK;
    else process.env.DUO_QR_NOTEBOOK = prev;
  }
});
