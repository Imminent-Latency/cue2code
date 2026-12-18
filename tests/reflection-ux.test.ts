import { test } from "node:test";
import assert from "node:assert/strict";
import { evidenceText } from "../components/progress-view";
import { computeComposerHeight } from "../components/chat/composer-sizing";
import { closeLearning } from "../lib/coaching";
import { minimalTextChange } from "../lib/editor-context";
import { evidenceAuditPolicy } from "../lib/agent-evidence";
import { shouldAutoRetryReflectError } from "../lib/agent-retry";
import {
  buildReflectionConversationGuide,
  sanitizeQuestionTrackingIds,
} from "../lib/agents";
import type { QuestionReview } from "../lib/question-review";
import { reviewedCoachingPolicy } from "../lib/question-review-policy";
import { developmentPolicy } from "../lib/reflection-development";
import {
  reflectionPolicyFor,
  reflectionPolicyVersion,
} from "../lib/reflection-policy";
import {
  intakeMessage,
  isRevisitAttempt,
  reflectionIntakeSchemaForAttempt,
} from "../lib/reflection-intake";
import {
  buildReflectionControlsState,
  hasDirectCoachQuestion,
  openReflectionChecks,
  type ReflectionResult,
} from "../lib/reflection";
import { reflectionFixture, developmentFixture } from "../tools/reflection-fixture";

process.env.C2C_DATABASE = ":memory:";

function sampleChecks(
  statuses: Record<"approach" | "timeComplexity" | "spaceComplexity", "open" | "explained" | "inferred" | "needs-practice">,
): ReflectionResult["checks"] {
  return {
    approach: {
      status: statuses.approach,
      evidence:
        statuses.approach === "open"
          ? []
          : [{ messageId: "u1", quote: "Tracks counts in a map." }],
      recordingEvidence: [0],
      assessment: "Approach check.",
      uncertainty: statuses.approach === "open" ? "Still open." : null,
    },
    timeComplexity: {
      status: statuses.timeComplexity,
      evidence:
        statuses.timeComplexity === "open"
          ? []
          : [{ messageId: "u1", quote: "O(n + m)" }],
      recordingEvidence: [0],
      assessment: "Time check.",
      uncertainty: statuses.timeComplexity === "open" ? "Still open." : null,
    },
    spaceComplexity: {
      status: statuses.spaceComplexity,
      evidence:
        statuses.spaceComplexity === "open"
          ? []
          : [{ messageId: "u1", quote: "O(1)" }],
      recordingEvidence: [0],
      assessment: "Space check.",
      uncertainty: statuses.spaceComplexity === "open" ? "Still open." : null,
    },
  };
}

test("openReflectionChecks includes both open and needs-practice topics", () => {
  const topics = openReflectionChecks(
    sampleChecks({
      approach: "open",
      timeComplexity: "explained",
      spaceComplexity: "needs-practice",
    }),
  );
  assert.deepEqual(
    topics.map((t) => ({ key: t.key, status: t.status, label: t.label })),
    [
      {
        key: "approach",
        status: "open",
        label: "Approach and trade-offs",
      },
      {
        key: "spaceComplexity",
        status: "needs-practice",
        label: "Space complexity",
      },
    ],
  );
});

test("closeLearning resolves manual and defers offered optimization while exploring", () => {
  const a = reflectionFixture();
  a.reflection = {
    messages: [
      { id: "u1", role: "user", text: "O(n + m) time", createdAt: 1000 },
      {
        id: "a1",
        role: "assistant",
        text: "Can you walk through space?",
        createdAt: 2000,
        status: "exploring",
        checks: sampleChecks({
          approach: "explained",
          timeComplexity: "explained",
          spaceComplexity: "open",
        }),
        evaluationRevision: 0,
      },
    ],
  };
  const dev = developmentFixture();
  dev.optimization = {
    status: "offered",
    approachId: "solution",
  };
  a.evaluations.push({
    summary: "Partial explanation.",
    strengths: [],
    gaps: [],
    moments: [],
    exercise: {
      skill: "Space analysis",
      title: "Space analysis",
      prompt: "Compare peak allocations.",
      rubric: "Explain why indexed scan stays O(1).",
    },
    development: dev,
    model: "test-model",
    version: "test",
    createdAt: 2000,
    evidenceThrough: a.lastSeq,
  });

  // Never pass reason="sufficient" when !ready; omitting reason resolves "manual" cleanly.
  assert.throws(() => closeLearning(a, "sufficient", 5000));
  closeLearning(a, undefined, 5000);
  assert.equal(a.phase, "complete");
  assert.equal(a.learningExit?.reason, "manual");
  assert.equal(a.reflection.optimizationDeferredAt, 5000);
});

test("closeLearning resolves sufficient when all three checks are ready", () => {
  const a = reflectionFixture();
  a.reflection = {
    messages: [
      { id: "u1", role: "user", text: "Explained everything", createdAt: 1000 },
      {
        id: "a1",
        role: "assistant",
        text: "All set.",
        createdAt: 2000,
        status: "ready",
        checks: sampleChecks({
          approach: "explained",
          timeComplexity: "explained",
          spaceComplexity: "inferred",
        }),
      },
    ],
  };
  closeLearning(a, undefined, 6000);
  assert.equal(a.learningExit?.reason, "sufficient");
});

test("evidenceText distinguishes partial reflection manual exits from unfinished ones", () => {
  assert.equal(
    evidenceText({
      hasResponse: false,
      reflectionStatus: "ready",
      learningExit: { reason: "sufficient", at: 1 },
    }),
    "Understanding explained during reflection",
  );
  assert.equal(
    evidenceText({
      hasResponse: false,
      reflectionStatus: "exploring",
      reflectionCoveredChecks: 2,
      learningExit: { reason: "manual", at: 1 },
    }),
    "Finished reflection early; 2 of 3 topics covered",
  );
  assert.equal(
    evidenceText({
      hasResponse: false,
      reflectionStatus: "exploring",
      reflectionCoveredChecks: 0,
      learningExit: { reason: "manual", at: 1 },
    }),
    "Moved on manually; understanding check unfinished",
  );
  assert.equal(
    evidenceText({
      hasResponse: true,
      understanding: { status: "needs-evidence", summary: "", criteria: [] },
      learningExit: { reason: "manual", at: 1 },
    }),
    "Moved on manually; understanding check unfinished",
  );
});

test("buildReflectionControlsState gives 'are we done?' a clear primary ending and omits already-discussed space obligation", () => {
  const dev = developmentFixture();
  dev.optimization = { status: "explained", approachId: "solution" };
  dev.revisits = [
    {
      id: "count-traversal-storage",
      approachId: "solution",
      skill: "Compare storage for copied and indexed traversal",
      reason: "Recreate the indexed loop from memory without copying magazine characters.",
      kind: "independent-recall",
      status: "open",
      evidence: [4],
      learnerEvidence: [{ messageId: "u1", quote: "SO toCharArray() allocates a new array." }],
    },
  ];
  const evaluation = {
    summary: "Summary.",
    strengths: [],
    gaps: [],
    moments: [],
    exercise: { skill: "Space", title: "One letter, many copies", prompt: "Compare.", rubric: "O(1)" },
    development: dev,
    model: "m",
    version: "v",
    createdAt: 1000,
    evidenceThrough: 4,
  };

  // 1. Coach answers "are we done?" with spaceComplexity open + saved storage revisit
  const doneState = buildReflectionControlsState({
    last: {
      id: "a-done",
      role: "assistant",
      text: "Yes—you can finish here and move on to the next problem. Comparing the two magazine loops is optional; there’s nothing else you need to answer.",
      createdAt: 2000,
      status: "exploring",
      checks: sampleChecks({
        approach: "explained",
        timeComplexity: "explained",
        spaceComplexity: "open",
      }),
    },
    evaluation,
    ready: false,
    closed: false,
    busy: false,
    pending: false,
  });
  assert.equal(doneState.showContinuationCard, true);
  assert.equal(doneState.finishPrimary, true);
  assert.equal(doneState.showFinishButton, true);
  assert.deepEqual(doneState.takeawaysStillToDiscuss, []);
  assert.deepEqual(doneState.unansweredChecks, []);
  assert.equal(doneState.optionalRevisitActions[0].label, "Revisit the array-copy example");

  // 2. Direct question active -> hide preset buttons beneath the coach's question
  const questionState = buildReflectionControlsState({
    last: {
      id: "a-q",
      role: "assistant",
      text: "Take magazine `ab` and note `aa`.\n\n**Question:** Why does your code reject the second `a`?",
      createdAt: 2000,
      status: "exploring",
      checks: sampleChecks({
        approach: "open",
        timeComplexity: "explained",
        spaceComplexity: "open",
      }),
    },
    evaluation,
    ready: false,
    closed: false,
    busy: false,
    pending: false,
  });
  assert.equal(questionState.directQuestionActive, true);
  assert.equal(questionState.showContinuationCard, false);

  // 3. Genuine unanswered approach check beside offered optimization -> suppress duplicate exit button
  const offeredDev = developmentFixture();
  offeredDev.optimization = { status: "offered", approachId: "solution" };
  offeredDev.revisits = [];
  const offeredState = buildReflectionControlsState({
    last: {
      id: "a-off",
      role: "assistant",
      text: "You can explore the indexed scan when you're ready.",
      createdAt: 2000,
      status: "exploring",
      checks: sampleChecks({
        approach: "open",
        timeComplexity: "explained",
        spaceComplexity: "needs-practice",
      }),
    },
    evaluation: { ...evaluation, development: offeredDev },
    ready: false,
    closed: false,
    busy: false,
    pending: false,
    optimizationDeferredAt: 0,
  });
  assert.equal(offeredState.showOptimizationCard, true);
  assert.equal(offeredState.showFinishButton, false);
  assert.equal(offeredState.unansweredChecks.length, 2);

  // 4. Mid-conversation with no unanswered checks or revisits -> hide continuation card and Finish reflection button
  const quietDev = developmentFixture();
  quietDev.optimization = { status: "not-discussed", approachId: "solution" };
  quietDev.revisits = [];
  const quietState = buildReflectionControlsState({
    last: {
      id: "a-quiet",
      role: "assistant",
      text: "Here is what stood out in that pass.",
      createdAt: 2000,
      status: "exploring",
      checks: sampleChecks({
        approach: "explained",
        timeComplexity: "explained",
        spaceComplexity: "inferred",
      }),
    },
    evaluation: { ...evaluation, development: quietDev },
    ready: false,
    closed: false,
    busy: false,
    pending: false,
  });
  assert.equal(quietState.showFinishButton, false);
  assert.equal(quietState.showContinuationCard, false);

  // 5. Mid-conversation with unanswered checks and no optimization offered -> show topic chips only (no Finish reflection button)
  const topicsState = buildReflectionControlsState({
    last: {
      id: "a-topics",
      role: "assistant",
      text: "Let's look at the complexity assumptions next.",
      createdAt: 2000,
      status: "exploring",
      checks: sampleChecks({
        approach: "open",
        timeComplexity: "explained",
        spaceComplexity: "explained",
      }),
    },
    evaluation: { ...evaluation, development: quietDev },
    ready: false,
    closed: false,
    busy: false,
    pending: false,
  });
  assert.equal(topicsState.showContinuationCard, true);
  assert.equal(topicsState.showFinishButton, false);
  assert.equal(topicsState.unansweredChecks.length, 1);
});

test("buildReflectionConversationGuide directs handoff and preserves taught open checks", () => {
  const opening = reflectionFixture();
  opening.reflection = { messages: [] };
  const openGuide = buildReflectionConversationGuide(opening, "Java reference");
  assert.match(openGuide, /^Opening turn:/);

  const exploring = reflectionFixture();
  exploring.reflection = {
    messages: [
      { id: "u1", role: "user", text: "O(n)", createdAt: 1 },
      {
        id: "a1",
        role: "assistant",
        text: "Use charAt(i).",
        createdAt: 2,
        status: "exploring",
        checks: sampleChecks({
          approach: "open",
          timeComplexity: "explained",
          spaceComplexity: "needs-practice",
        }),
      },
    ],
  };
  const exploringGuide = buildReflectionConversationGuide(
    exploring,
    "Java reference",
  );
  assert.match(exploringGuide, /approach \(open\), spaceComplexity \(needs-practice\)/);
  assert.match(exploringGuide, /ONE concrete optional continuation/);
  assert.match(exploringGuide, /without requiring disposition=ask-user/);
  assert.match(exploringGuide, /Never mark a check explained or inferred from a coach-supplied explanation/);
  assert.match(exploringGuide, /Keep each check's status unchanged/);

  const revisitDev = developmentFixture();
  revisitDev.optimization = { status: "explained", approachId: "solution" };
  revisitDev.revisits = [
    {
      id: "count-traversal-storage",
      approachId: "solution",
      skill: "Compare storage for copied and indexed traversal",
      reason: "Compare peak storage.",
      kind: "independent-recall",
      status: "open",
      evidence: [4],
      learnerEvidence: [],
    },
  ];
  exploring.evaluations.push({
    summary: "Summary.",
    strengths: [],
    gaps: [],
    moments: [],
    exercise: { skill: "Space", title: "Space", prompt: "P", rubric: "R" },
    development: revisitDev,
    model: "m",
    version: "v",
    createdAt: 3,
    evidenceThrough: 4,
  });
  const prioritizeApproachGuide = buildReflectionConversationGuide(
    exploring,
    "Java reference",
  );
  assert.match(
    prioritizeApproachGuide,
    /Prioritize unanswered baseline topics \(approach\).*already saved as open revisits \(spaceComplexity\)/,
  );
  exploring.reflection.messages[1].checks!.approach.status = "explained";
  const onlyRevisitLeftGuide = buildReflectionConversationGuide(
    exploring,
    "Java reference",
  );
  assert.match(
    onlyRevisitLeftGuide,
    /remaining open baseline topic\(s\) \(spaceComplexity\) are already saved as optional future revisits/,
  );

  const readyAttempt = reflectionFixture();
  readyAttempt.reflection = {
    messages: [
      { id: "u1", role: "user", text: "All clear", createdAt: 1 },
      {
        id: "a1",
        role: "assistant",
        text: "All set.",
        createdAt: 2,
        status: "ready",
        checks: sampleChecks({
          approach: "explained",
          timeComplexity: "explained",
          spaceComplexity: "inferred",
        }),
      },
    ],
  };
  const readyGuide = buildReflectionConversationGuide(
    readyAttempt,
    "Java reference",
  );
  assert.match(readyGuide, /All three baseline checks are already supported/);
  assert.doesNotMatch(readyGuide, /ONE concrete optional continuation/);
});

test("sanitizeQuestionTrackingIds filters invalid, duplicate, and unverified IDs cleanly", () => {
  const makeEntry = (
    id: string,
    topic: "intent" | "complexity",
    decision: "accept" | "reject",
  ): QuestionReview["questions"][number] => ({
    question: {
      id,
      topic,
      kind: "behavior",
      question: "Why?",
      purpose: "Check.",
      priority: "high",
      anchors: {
        sequences: [0],
        learner: [],
        assistanceIds: [],
        sourceUrls: [],
      },
    },
    candidate: {
      questionId: id,
      classification: "observed",
      answer: "Observed.",
      justification: "Observed.",
      supporting: {
        sequences: [0],
        learner: [],
        assistanceIds: [],
        sourceUrls: [],
      },
      conflicting: {
        sequences: [],
        learner: [],
        assistanceIds: [],
        sourceUrls: [],
      },
      alternatives: [],
      uncertainty: null,
    },
    verdict: {
      questionId: id,
      decision,
      disposition: decision === "accept" ? "resolved-internally" : "deferred",
      coachingRole: decision === "accept" ? "worth-sharing" : "background",
      classification: decision === "accept" ? "observed" : "unresolved",
      answer: decision === "accept" ? "Observed." : "Unsupported.",
      justification: decision === "accept" ? "Observed." : "Unsupported.",
      supporting: {
        sequences: [0],
        learner: [],
        assistanceIds: [],
        sourceUrls: [],
      },
      conflicting: {
        sequences: [],
        learner: [],
        assistanceIds: [],
        sourceUrls: [],
      },
      alternatives: [],
      uncertainty: null,
      missingEvidence: decision === "accept" ? "none" : "learner",
    },
    updatedRevision: 1,
    askedMessageIds: [],
    surfacedMessageIds: [],
  });
  const review: QuestionReview = {
    version: "question-evidence-1",
    revision: 1,
    inputHash: "h",
    recordingHash: "h",
    throughMessageIds: [],
    createdAt: 1000,
    model: "m",
    effort: "low",
    coverage: [],
    coverageComplete: true,
    limitations: [],
    sources: [],
    questions: [
      makeEntry("q-accept", "intent", "accept"),
      makeEntry("q-reject", "complexity", "reject"),
    ],
  };

  const sanitized = sanitizeQuestionTrackingIds(
    {
      askedQuestionIds: ["q-accept", "q-accept", "non-existent"],
      surfacedQuestionIds: ["q-accept", "q-reject", "q-accept", "bogus"],
    },
    review,
  );
  assert.deepEqual(sanitized.askedQuestionIds, ["q-accept"]);
  assert.deepEqual(sanitized.surfacedQuestionIds, ["q-accept"]);
  assert.deepEqual(sanitized.droppedAsked, ["q-accept", "non-existent"]);
  assert.deepEqual(sanitized.droppedSurfaced, ["q-reject", "q-accept", "bogus"]);
});

test("shouldAutoRetryReflectError retries timeouts and transient failures but skips user/auth errors", () => {
  assert.equal(shouldAutoRetryReflectError("Request took too long. Retry."), true);
  assert.equal(
    shouldAutoRetryReflectError(
      "The coach returned an inconsistent response and could not repair it.",
    ),
    true,
  );
  assert.equal(
    shouldAutoRetryReflectError(
      "The coach could not verify its conclusions about your understanding.",
    ),
    true,
  );
  assert.equal(shouldAutoRetryReflectError("Request did not finish"), true);
  assert.equal(
    shouldAutoRetryReflectError("Answer the three reflection questions first."),
    false,
  );
  assert.equal(
    shouldAutoRetryReflectError("A review is already running for this attempt."),
    false,
  );
  assert.equal(
    shouldAutoRetryReflectError("Sign in with ChatGPT before asking the coach."),
    false,
  );
  assert.equal(shouldAutoRetryReflectError("AbortError: The user aborted."), false);
});

test("buildReflectionConversationGuide stays in active guiding mode on TLE/WA attempts unless learner asks to wrap up", () => {
  const tleAttempt = reflectionFixture();
  tleAttempt.jobs = [
    {
      id: "tle-submit",
      kind: "submit",
      state: "complete",
      source: tleAttempt.source,
      seq: 5,
      createdAt: 1000,
      summary: { verdict: "Time Limit Exceeded" },
      result: { total_testcases: 65, total_correct: 59 },
    },
    {
      id: "wa-submit",
      kind: "submit",
      state: "complete",
      source: tleAttempt.source,
      seq: 6,
      createdAt: 2000,
      summary: { verdict: "Wrong Answer" },
      result: { total_testcases: 65, total_correct: 22 },
    },
  ];
  tleAttempt.reflection = {
    messages: [
      { id: "u0", role: "user", kind: "intake", text: "O(n^2)", createdAt: 1 },
      {
        id: "a1",
        role: "assistant",
        text: "What led you to add the width cutoff?",
        createdAt: 2,
        status: "exploring",
        checks: sampleChecks({
          approach: "needs-practice",
          timeComplexity: "explained",
          spaceComplexity: "explained",
        }),
      },
      {
        id: "u2",
        role: "user",
        text: "I tried an early stopping condition since my first submission timed out.",
        createdAt: 3,
      },
    ],
  };

  const guiding = buildReflectionConversationGuide(tleAttempt, "Java reference");
  assert.match(guiding, /active guiding mode/);
  assert.match(guiding, /Rung 1/i);
  assert.match(guiding, /asymptotic bottleneck and optimal pattern/);
  assert.match(guiding, /fade back up to strategy synthesis/i);
  assert.match(guiding, /transitions status to ready/);
  assert.match(guiding, /without appending another mandatory question/);
  assert.doesNotMatch(guiding, /skip this and move on/);
  assert.doesNotMatch(guiding, /end with ONE concrete leading question on a tiny example/);

  // Non-TLE Wrong Answer attempt starts at Rung 2 learner-led diagnosis before branch narrowing + signposting
  const waOnlyAttempt = structuredClone(tleAttempt);
  waOnlyAttempt.jobs = waOnlyAttempt.jobs.filter((j) => j.id === "wa-submit");
  const waGuiding = buildReflectionConversationGuide(waOnlyAttempt, "Java reference");
  assert.match(waGuiding, /start at Rung 2/i);
  assert.match(waGuiding, /before narrowing to a single branch/i);
  assert.match(waGuiding, /signpost the topic shift/i);
  assert.doesNotMatch(waGuiding, /micro-pruning an asymptotically slow loop/);

  // Explicit wrap-up on an unsolved Wrong Answer attempt restores move-on handoff
  tleAttempt.jobs = tleAttempt.jobs.filter((j) => j.id === "wa-submit");
  tleAttempt.reflection.messages.push({
    id: "u3",
    role: "user",
    text: "Actually, are we done?",
    createdAt: 4,
  });
  const wrapUpGuide = buildReflectionConversationGuide(tleAttempt, "Java reference");
  assert.doesNotMatch(wrapUpGuide, /active guiding mode/);
  assert.match(wrapUpGuide, /ONE concrete optional continuation/);

  // Policy text carries the Phase 1 4-rung ladder, zoom-out diagnosis, signposting, factual-only audit, and natural prose style
  assert.equal(reflectionPolicyVersion, "conversational-reflection-16");
  const policy = reflectionPolicyFor("java");
  assert.match(policy, /Distinguish quizzing .* from guiding/);
  assert.match(policy, /4-RUNG CONTINGENT ALTITUDE LADDER/i);
  assert.match(policy, /zoom-out learner-led diagnosis/i);
  assert.match(policy, /Signpost topic shifts naturally/i);
  assert.match(policy, /2 consecutive turns/);
  assert.match(policy, /Contrasting-Case Refutation/i);
  assert.match(policy, /Do NOT use a \*\*Question:\*\* label/i);
  assert.match(policy, /status=ready.*without forcing another mandatory question/i);
  assert.ok(policy.length < 11000, `Expected compressed reflectionPolicyFor < 11000 chars, got ${policy.length}`);
  assert.match(reviewedCoachingPolicy, /private investigative findings/i);
  assert.match(reviewedCoachingPolicy, /never .* granular script/i);
  assert.match(evidenceAuditPolicy, /Never reject a status="ready" response/i);
  assert.match(evidenceAuditPolicy, /conversationGuide is computed from prior checks/i);
  assert.match(evidenceAuditPolicy, /Never fail or reject over conversational style/i);
  assert.match(developmentPolicy, /Time Limit Exceeded/);
  assert.match(developmentPolicy, /optimal asymptotic pattern/);
  assert.match(developmentPolicy, /Outer-Loop revisits/);

  // Question detection still recognizes natural closing questions without **Question:** labels
  assert.equal(
    hasDirectCoachQuestion("Without extra data structures, is there an O(n) strategy?"),
    true,
  );
  assert.equal(hasDirectCoachQuestion("You can finish here."), false);
});

test("buildReflectionConversationGuide incorporates intendedImplementation on incomplete opening turns", () => {
  const acceptedOpening = reflectionFixture();
  acceptedOpening.reflection = {
    intake: {
      id: "intake-accepted",
      familiarity: "new",
      intendedImplementation: "Use a HashSet.",
      timeComplexity: "O(n)",
      spaceComplexity: "O(n)",
      submittedAt: 100,
    },
    messages: [],
  };
  const acceptedGuide = buildReflectionConversationGuide(
    acceptedOpening,
    "Java reference",
  );
  assert.match(acceptedGuide, /^Opening turn:/);
  assert.doesNotMatch(acceptedGuide, /ended without a passing submission/);

  const incompleteOpening = reflectionFixture();
  incompleteOpening.jobs = [
    {
      id: "wa-1",
      kind: "submit",
      state: "complete",
      source: incompleteOpening.source,
      seq: 5,
      createdAt: 1000,
      summary: { verdict: "Wrong Answer" },
      result: { total_testcases: 80, total_correct: 12 },
    },
  ];
  incompleteOpening.reflection = {
    intake: {
      id: "intake-incomplete",
      familiarity: "new",
      intendedImplementation:
        "I wanted to use a HashSet and return early when seen.contains(num).",
      timeComplexity: "O(n)",
      spaceComplexity: "O(n)",
      submittedAt: 100,
    },
    messages: [],
  };
  const incompleteGuide = buildReflectionConversationGuide(
    incompleteOpening,
    "Java reference",
  );
  assert.match(incompleteGuide, /^Opening turn:/);
  assert.match(incompleteGuide, /ended without a passing submission/);
  assert.match(incompleteGuide, /initialReflection\.intendedImplementation/);
});

test("minimalTextChange computes exact minimal UTF-16 replacement spans", () => {
  assert.equal(minimalTextChange("abc", "abc"), null);
  const cases: Array<[string, string]> = [
    ["int x = 1;", "int xy = 1;"],
    ["int xy = 1;", "int x = 1;"],
    ["hello world!", "hello brave world!"],
    ["", "inserted"],
    ["deleted", ""],
    ["prefix middle suffix", "prefix replaced suffix"],
    ["abc", "xyz"],
  ];
  for (const [prev, next] of cases) {
    const change = minimalTextChange(prev, next);
    assert.ok(change, `expected diff for ${JSON.stringify(prev)} -> ${JSON.stringify(next)}`);
    const rebuilt =
      prev.slice(0, change.startOffset) +
      change.text +
      prev.slice(change.endOffset);
    assert.equal(rebuilt, next);
  }
});

test("computeComposerHeight auto-expands up to half the chat window and protects messages under zoom", () => {
  // Short draft stays at minimum height without internal scrolling
  assert.deepEqual(
    computeComposerHeight({
      scrollHeight: 48,
      borderY: 2,
      minHeight: 76,
      containerHeight: 800,
      chromeHeight: 88,
    }),
    { height: 76, maxHeight: 400, overflowY: "hidden" },
  );

  // Medium draft grows smoothly to fit text + border
  assert.deepEqual(
    computeComposerHeight({
      scrollHeight: 190,
      borderY: 2,
      minHeight: 76,
      containerHeight: 800,
      chromeHeight: 88,
    }),
    { height: 192, maxHeight: 400, overflowY: "hidden" },
  );

  // Very long draft caps at 50% of 800px container (400px) and scrolls internally
  assert.deepEqual(
    computeComposerHeight({
      scrollHeight: 620,
      borderY: 2,
      minHeight: 76,
      containerHeight: 800,
      chromeHeight: 88,
    }),
    { height: 400, maxHeight: 400, overflowY: "auto" },
  );

  // High zoom / short chat window reserves >=35% (133px) for messages and subtracts chrome (96px) -> 380 - 96 - 133 = 151px
  assert.deepEqual(
    computeComposerHeight({
      scrollHeight: 300,
      borderY: 2,
      minHeight: 76,
      containerHeight: 380,
      chromeHeight: 96,
    }),
    { height: 151, maxHeight: 151, overflowY: "auto" },
  );

  // Extreme zoom never collapses below minHeight
  assert.deepEqual(
    computeComposerHeight({
      scrollHeight: 140,
      borderY: 2,
      minHeight: 76,
      containerHeight: 220,
      chromeHeight: 96,
    }),
    { height: 76, maxHeight: 76, overflowY: "auto" },
  );
});

test("buildReflectionControlsState gates suggestInlineRevisit cleanly and streamline helpers handle revisits", () => {
  const baseDev = developmentFixture();
  baseDev.optimization = { status: "not-discussed", approachId: "solution" };
  baseDev.revisits = [
    {
      id: "rev-ind",
      approachId: "solution",
      skill: "Independent recall",
      reason: "Practice recalling it.",
      kind: "independent-recall",
      status: "open",
      evidence: [],
      learnerEvidence: [],
    },
  ];
  const baseEval: NonNullable<ReturnType<typeof reflectionFixture>["evaluations"]>[number] = {
    createdAt: 1000,
    verdict: "Accepted",
    strengths: [],
    gaps: [],
    development: baseDev,
  } as never;
  const solidLast = {
    id: "a-solid",
    role: "assistant" as const,
    text: "Everything looks solid.",
    createdAt: 2000,
    status: "ready" as const,
    checks: sampleChecks({
      approach: "explained",
      timeComplexity: "explained",
      spaceComplexity: "explained",
    }),
  };

  // Accepted + solid + no optimization + only independent-recall revisit -> suppress prominent inline CTA
  const suppressed = buildReflectionControlsState({
    last: solidLast,
    evaluation: baseEval,
    ready: true,
    closed: false,
    busy: false,
    pending: false,
    incomplete: false,
  });
  assert.equal(suppressed.suggestInlineRevisit, false);

  // Incomplete solution -> suggest inline revisit
  assert.equal(
    buildReflectionControlsState({
      last: solidLast,
      evaluation: baseEval,
      ready: true,
      closed: false,
      busy: false,
      pending: false,
      incomplete: true,
    }).suggestInlineRevisit,
    true,
  );

  // Offered optimization -> suggest inline revisit
  const optDev = developmentFixture();
  optDev.optimization = { status: "offered", approachId: "solution" };
  optDev.revisits = [];
  assert.equal(
    buildReflectionControlsState({
      last: solidLast,
      evaluation: { ...baseEval, development: optDev },
      ready: true,
      closed: false,
      busy: false,
      pending: false,
      incomplete: false,
    }).suggestInlineRevisit,
    true,
  );

  // Open implementation/correctness revisit -> suggest inline revisit
  const implDev = developmentFixture();
  implDev.optimization = { status: "not-discussed", approachId: "solution" };
  implDev.revisits = [
    {
      id: "rev-impl",
      approachId: "solution",
      skill: "Tighten boundary check",
      reason: "off-by-one",
      kind: "implementation",
      status: "open",
      evidence: [],
      learnerEvidence: [],
    },
  ];
  assert.equal(
    buildReflectionControlsState({
      last: solidLast,
      evaluation: { ...baseEval, development: implDev },
      ready: false,
      closed: false,
      busy: false,
      pending: false,
      incomplete: false,
    }).suggestInlineRevisit,
    true,
  );

  // Streamlined revisit intake helpers
  const baseAttempt = reflectionFixture();
  assert.equal(isRevisitAttempt(baseAttempt), false);
  const revisitAttempt = {
    ...baseAttempt,
    revisitOf: {
      attemptId: baseAttempt.id,
      rootAttemptId: baseAttempt.id,
      clockSource: "remaining" as const,
      remainingMs: 600_000,
    },
  };
  assert.equal(isRevisitAttempt(revisitAttempt), true);
  const parsedRevisit = reflectionIntakeSchemaForAttempt(revisitAttempt).parse({
    id: crypto.randomUUID(),
    timeComplexity: "O(n)",
    spaceComplexity: "O(n)",
  });
  assert.equal(parsedRevisit.familiarity, "revisit");
  assert.doesNotMatch(
    intakeMessage(parsedRevisit, { isRevisit: true }),
    /Familiarity:/,
  );
});
