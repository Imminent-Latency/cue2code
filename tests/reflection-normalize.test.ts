import assert from "node:assert/strict";
import { test } from "node:test";
import { z } from "zod";
import {
  evidenceAuditSchema,
  normalizeEvidenceAuditOutput,
} from "../lib/agent-evidence";
import { demoProblem } from "../lib/demo";
import {
  buildAttemptLearnerAliases,
  normalizeReflectionOutput,
  reflectionOutputSchema,
  reflectionResultSchema,
  validateReflection,
} from "../lib/reflection";
import { javaReferenceArgs } from "../lib/java-reference";
import type { Attempt } from "../lib/types";

const USER_MSG_1 = "11111111-aaaa-4bbb-8ccc-1234567890ab";
const USER_MSG_2 = "22222222-aaaa-4bbb-8ccc-1234567890cd";

function makeAttempt(): Attempt {
  return {
    id: "attempt-norm-1",
    language: "java",
    problem: { ...demoProblem },
    createdAt: 1000,
    budgetMs: 600_000,
    deadline: 601_000,
    endedAt: 500_000,
    phase: "review",
    sealed: true,
    initialSource: "class Solution {}",
    source: "class Solution { int f(int[] a) { return a.length; } }",
    version: 1,
    lastSeq: 12,
    pauses: [],
    exposure: "new",
    events: [
      {
        seq: 5,
        at: 2000,
        type: "edit",
        edits: [{ offset: 0, length: 0, text: "// e1" }],
      },
      {
        seq: 10,
        at: 3000,
        type: "edit",
        edits: [{ offset: 0, length: 0, text: "// e2" }],
      },
      {
        seq: 12,
        at: 4000,
        type: "edit",
        edits: [{ offset: 0, length: 0, text: "// e3" }],
      },
    ],
    checkpoints: [
      { seq: 5, source: "class Solution {}" },
      { seq: 10, source: "class Solution {}" },
      { seq: 12, source: "class Solution { int f(int[] a) { return a.length; } }" },
    ],
    jobs: [],
    evaluations: [],
    annotations: [],
    reflection: {
      messages: [
        {
          id: USER_MSG_1,
          role: "user",
          text: "I used binary search over candidate\nspeeds because “bigger speed” takes fewer hours.",
          createdAt: 501_000,
        },
        {
          id: USER_MSG_2,
          role: "user",
          text: "n is the number of piles since we loop through piles every time we test a rate. the log part comes from halving candidate speeds, so it should actually be O(n log k).",
          createdAt: 502_000,
        },
      ],
    },
  };
}

function makeValidPayload() {
  return {
    askedQuestionIds: ["q1"],
    surfacedQuestionIds: ["q1"],
    coachingSelectionNote: "Focus on binary search bounds.",
    message: "What guarantees your lower bound stays valid?",
    status: "exploring",
    focus: {
      startSeq: 12,
      endSeq: 12,
      mode: "snapshot",
      label: "Final draft",
      pauseSeq: null,
    },
    checks: {
      approach: {
        status: "explained",
        evidence: [
          {
            messageId: USER_MSG_1,
            quote: 'takes fewer hours',
          },
        ],
        recordingEvidence: [12],
        assessment: "Understands monotonic hours.",
        uncertainty: null,
      },
      timeComplexity: {
        status: "open",
        evidence: [],
        recordingEvidence: [12],
        assessment: "Need O(n log k) explanation.",
        uncertainty: "Has not explained log factor.",
      },
      spaceComplexity: {
        status: "inferred",
        evidence: [],
        recordingEvidence: [12],
        assessment: "Fixed scalar locals only.",
        uncertainty: null,
      },
    },
    evaluation: {
      summary: "Learner built binary search over speeds.",
      strengths: [
        {
          skill: "Monotonicity",
          observation: "Recognized fewer hours at higher speeds.",
          evidence: [12],
          learnerEvidence: [{ messageId: USER_MSG_1, quote: "takes fewer hours" }],
        },
      ],
      gaps: [
        {
          skill: "Bounds",
          observation: "Average lower bound unverified.",
          evidence: [5, 12],
          learnerEvidence: [],
        },
      ],
      moments: [
        {
          seq: 10,
          endSeq: null,
          label: "Loop edit",
          observation: "Updated loop condition.",
          interpretation: "Refining termination.",
          question: "When does the loop exit?",
          confidence: "high",
        },
      ],
      exercise: {
        skill: "Complexity",
        title: "Speed range",
        prompt: "Count binary search iterations.",
        rubric: "Uses range k.",
      },
      development: {
        approaches: [
          {
            id: "bs-1",
            label: "Binary Search",
            origin: "recorded",
            observation: "Searches candidate speeds.",
            focus: {
              startSeq: 5,
              endSeq: 12,
              mode: "range",
              label: "Draft evolution",
              pauseSeq: null,
            },
            assistanceIds: [],
            learnerEvidence: [],
            intent: {
              status: "hypothesis",
              statement: "Searches monotonic speed domain.",
              evidence: [],
            },
          },
        ],
        baselineApproachId: "bs-1",
        activeApproachId: "bs-1",
        baselineCorrection: [],
        optimization: {
          status: "not-discussed",
          approachId: null,
        },
        revisits: [],
      },
    },
    technicalClaims: [],
  };
}

test("normalizeReflectionOutput fixes common LLM JSON quirks without weakening validation", () => {
  const attempt = makeAttempt();
  const raw: any = makeValidPayload();

  // Introduce real failure modes observed in Ollama Cloud traces
  delete raw.askedQuestionIds;
  delete raw.surfacedQuestionIds;
  delete raw.coachingSelectionNote;
  delete raw.technicalClaims;

  // Hoist top-level summary/exercise instead of keeping cleanly inside evaluation
  raw.summary = raw.evaluation.summary;
  delete raw.evaluation.summary;

  // Swapped & mode-mismatched focus + invalid pauseSeq
  raw.focus = {
    startSeq: 12,
    endSeq: 5,
    mode: "snapshot",
    label: "",
    pauseSeq: 999,
  };
  raw.evaluation.development.approaches[0].focus = {
    startSeq: 10,
    endSeq: 10,
    mode: "range",
    label: "Same point",
  };
  // confirmed with empty evidence -> hypothesis; blank statement -> default
  raw.evaluation.development.approaches[0].intent = {
    status: "confirmed",
    statement: "   ",
    evidence: [],
  };

  // Curly quotes, whitespace collapsing, ellipsis abbreviation, and prefix messageId
  raw.checks.approach.evidence = [
    {
      messageId: USER_MSG_1.slice(0, 8),
      quote: 'candidate speeds because "bigger speed" takes fewer hours.',
    },
  ];
  raw.checks.timeComplexity = {
    status: "explained",
    evidence: [
      {
        messageId: USER_MSG_2,
        quote:
          "n is the number of piles ... so it should actually be O(n log k).",
      },
    ],
    recordingEvidence: [{ seq: 12 }],
    assessment: "Explained O(n log k).",
    uncertainty: "",
  };
  raw.checks.spaceComplexity.uncertainty = "none";

  // Moments with null question, missing endSeq, and null-seq item
  raw.evaluation.moments = [
    {
      seq: 10,
      label: "Loop edit",
      observation: "Edited loop",
      interpretation: "Checking bounds",
      question: null,
      confidence: "high",
    },
    {
      seq: null,
      label: "Null moment",
      observation: "Skip",
      interpretation: "Skip",
      question: null,
      confidence: "low",
    },
  ];
  raw.evaluation.exercise = null;

  // Also test double-encoded JSON string unwrapping
  const normalized = normalizeReflectionOutput(attempt, JSON.stringify(raw));
  const parsed = reflectionOutputSchema.parse(normalized);
  validateReflection(attempt, parsed);
  const fullLegacyParsed = reflectionResultSchema.parse(normalized);
  validateReflection(attempt, fullLegacyParsed);

  assert.deepEqual(parsed.focus, {
    startSeq: 5,
    endSeq: 12,
    mode: "range",
    label: "Recorded snapshot",
    pauseSeq: null,
  });
  assert.deepEqual(parsed.evaluation.development.approaches[0].focus, {
    startSeq: 10,
    endSeq: 10,
    mode: "snapshot",
    label: "Same point",
    pauseSeq: null,
  });
  assert.equal(parsed.evaluation.development.approaches[0].intent.status, "hypothesis");
  assert.ok(parsed.evaluation.development.approaches[0].intent.statement.length > 0);
  assert.equal(parsed.checks.approach.evidence[0].messageId, USER_MSG_1);
  assert.ok(
    makeAttempt().reflection!.messages[0].text.includes(
      parsed.checks.approach.evidence[0].quote,
    ),
  );
  assert.equal(parsed.checks.timeComplexity.uncertainty, null);
  assert.deepEqual(parsed.checks.timeComplexity.recordingEvidence, [12]);
  assert.equal(fullLegacyParsed.evaluation.moments.length, 1);
  assert.equal(fullLegacyParsed.evaluation.moments[0].question, "");
  assert.equal(fullLegacyParsed.evaluation.moments[0].endSeq, null);
  assert.deepEqual(fullLegacyParsed.evaluation.exercise, {
    skill: "",
    title: "",
    prompt: "",
    rubric: "",
  });
});

test("normalizeReflectionOutput preserves strict rejection of fabricated quotes, fake sequences, and real uncertainty", () => {
  const attempt = makeAttempt();

  const fakeQuote = makeValidPayload();
  fakeQuote.checks.approach.evidence = [
    { messageId: USER_MSG_1, quote: "I proved two pointers works in linear time." },
  ];
  const n1 = reflectionOutputSchema.parse(normalizeReflectionOutput(attempt, fakeQuote));
  assert.throws(() => validateReflection(attempt, n1), /missing learner evidence/i);

  const fakeSeq = makeValidPayload();
  fakeSeq.checks.spaceComplexity.recordingEvidence = [999];
  const n2 = reflectionOutputSchema.parse(normalizeReflectionOutput(attempt, fakeSeq));
  assert.throws(() => validateReflection(attempt, n2), /unknown recording event/i);

  const realUncertainty: any = makeValidPayload();
  realUncertainty.checks.spaceComplexity.uncertainty = "Unclear whether recursion allocates stack space.";
  const normU = normalizeReflectionOutput(attempt, realUncertainty);
  assert.throws(() => reflectionOutputSchema.parse(normU));
  const permissiveU = reflectionResultSchema.parse(normU);
  assert.throws(() => validateReflection(attempt, permissiveU), /set uncertainty to null/i);
});

test("normalizeEvidenceAuditOutput fills missing sequences arrays", () => {
  const raw = {
    ok: false,
    issues: [
      {
        kind: "missing-evidence",
        domain: "recording",
        message: "Inspect final edit.",
      },
    ],
  };
  const parsed = evidenceAuditSchema.parse(normalizeEvidenceAuditOutput(raw));
  assert.deepEqual(parsed.issues[0].sequences, []);

  // Issues present with ok: true -> coerced to ok: false
  const coerced = evidenceAuditSchema.parse(
    normalizeEvidenceAuditOutput({
      ok: true,
      issues: [
        {
          kind: "unsupported-interpretation",
          domain: "learner",
          message: "Claim lacks quote.",
        },
      ],
    }),
  );
  assert.equal(coerced.ok, false);
});

test("Stage B aliases (U1/H1), edge ellipses, unique-message garbled UUID recovery, and Java version coercion", () => {
  const attempt = makeAttempt();
  attempt.javaHelp = [
    {
      id: "33333333-aaaa-4bbb-8ccc-1234567890ef",
      question: "Does Arrays.sort use Dual-Pivot Quicksort here?",
      kind: "reference",
      answer: "Yes for primitives.",
      requestSeq: 1,
      askedAt: 4000,
      state: "ready",
    },
  ];
  const aliases = buildAttemptLearnerAliases(attempt);
  assert.equal(aliases.get("U1"), USER_MSG_1);
  assert.equal(aliases.get("U2"), USER_MSG_2);
  assert.equal(aliases.get("H1"), "33333333-aaaa-4bbb-8ccc-1234567890ef");

  const payload: any = makeValidPayload();
  // U1 lowercase alias + leading & trailing ellipses
  payload.checks.approach.evidence = [
    {
      messageId: "u1",
      quote: "...candidate speeds because \u201cbigger speed\u201d takes fewer...",
    },
  ];
  // Garbled UUID that matches UNIQUE USER_MSG_2 text
  payload.checks.timeComplexity.evidence = [
    {
      messageId: "99999999-garbled-uuid",
      quote: "O(n log k)",
    },
  ];
  // H1 alias for javaHelp question
  payload.checks.spaceComplexity.evidence = [
    {
      messageId: "H1",
      quote: "Dual-Pivot Quicksort",
    },
  ];

  const normalized = normalizeReflectionOutput(attempt, payload);
  const parsed = reflectionOutputSchema.parse(normalized);
  validateReflection(attempt, parsed);
  assert.equal(parsed.checks.approach.evidence[0].messageId, USER_MSG_1);
  assert.equal(parsed.checks.timeComplexity.evidence[0].messageId, USER_MSG_2);
  assert.equal(
    parsed.checks.spaceComplexity.evidence[0].messageId,
    "33333333-aaaa-4bbb-8ccc-1234567890ef",
  );

  // Ambiguous short garbled quote (< 8 chars) or multi-match must NOT recover UUID
  const badGarbled = makeValidPayload();
  badGarbled.checks.approach.evidence = [
    { messageId: "bad-uuid-1234", quote: "O(n)" },
  ];
  const badNorm = reflectionOutputSchema.parse(
    normalizeReflectionOutput(attempt, badGarbled),
  );
  assert.throws(
    () => validateReflection(attempt, badNorm),
    /missing learner evidence/i,
  );

  // String version coercion in javaReferenceArgs
  const refParsed = javaReferenceArgs.parse({
    version: "21",
    document: "api",
    path: "java/util/Arrays.html",
    section: null,
  });
  assert.equal(refParsed.version, 21);

  // Slim Phase-4 reflectionOutputSchema JSON schema strips deferred debrief fields
  const slimJson = z.toJSONSchema(reflectionOutputSchema) as any;
  assert.deepEqual(Object.keys(slimJson.properties.evaluation.properties), ["development"]);
});
