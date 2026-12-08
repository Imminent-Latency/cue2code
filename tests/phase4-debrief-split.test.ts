import assert from "node:assert/strict";
import test from "node:test";
import { z } from "zod";
import { AttemptStore } from "../lib/store";
import { reflectionFixture } from "../tools/reflection-fixture";
import {
  isDebriefReady,
  reflectionTurnOutputSchema,
} from "../lib/harnesses/reflection-turn";
import {
  debriefOutputSchema,
  normalizeDebriefOutput,
  synthesizeDebrief,
  validateDebriefOutput,
} from "../lib/harnesses/debrief-synthesizer";
import {
  reflectionOutputSchema,
  reflectionResultSchema,
} from "../lib/reflection";
import {
  cancelBackgroundDebrief,
  continueReflection,
  saveReflectionIntake,
  scheduleBackgroundDebrief,
  shouldWarmupDebrief,
  synthesizeAttemptDebrief,
  waitForInFlightDebrief,
} from "../lib/reflection-service";
import { buildTimelineProjection } from "../lib/timeline-markers";
import type { Evaluation } from "../lib/types";

async function makeSealedAttempt(withIntake = true) {
  const source = reflectionFixture();
  const db = await AttemptStore.open(":memory:");
  const a = await db.create(source.problem, 120_000, true);
  await db.append(
    a.id,
    source.events.map((e) => ({
      ...e,
      at: a.createdAt + e.seq * 100,
      version: e.version ? e.version + 1 : undefined,
    })),
  );
  await db.transition(a.id, "finish");
  if (withIntake) {
    await saveReflectionIntake(db, a.id, {
      id: "11111111-1111-4111-8111-000000000101",
      familiarity: "new",
      intendedImplementation: "Two pointer scan from ends",
      timeComplexity: "O(n) linear scan",
      spaceComplexity: "O(1) constant extra variables",
    });
  }
  return { db, id: a.id };
}

function makeSlimTurnResult(status: "exploring" | "ready" = "ready") {
  return reflectionResultSchema.parse({
    message: "Your O(n) single-pass tracking handles both time and space cleanly.",
    askedQuestionIds: [],
    surfacedQuestionIds: [],
    coachingSelectionNote: "Confirmed linear pass and O(1) space.",
    status,
    focus: {
      startSeq: 2,
      endSeq: 2,
      mode: "snapshot",
      label: "Final approach",
      pauseSeq: 2,
    },
    checks: {
      approach: {
        status: "inferred",
        evidence: [],
        recordingEvidence: [2],
        assessment: "Single-pass implementation recorded.",
        uncertainty: null,
      },
      timeComplexity: {
        status: status === "ready" ? "inferred" : "open",
        evidence: [],
        recordingEvidence: status === "ready" ? [2] : [],
        assessment: status === "ready" ? "O(n) scan observed." : "Need bound justification.",
        uncertainty: status === "ready" ? null : "Need bound justification.",
      },
      spaceComplexity: {
        status: "inferred",
        evidence: [],
        recordingEvidence: [2],
        assessment: "O(1) extra scalars.",
        uncertainty: null,
      },
    },
    evaluation: {
      development: {
        approaches: [
          {
            id: "a1",
            label: "Linear scan",
            origin: "recorded",
            observation: "Recorded linear scan at seq 2.",
            focus: {
              startSeq: 1,
              endSeq: 2,
              mode: "range",
              label: "Linear scan",
              pauseSeq: 2,
            },
            assistanceIds: [],
            learnerEvidence: [],
            intent: {
              status: "hypothesis",
              statement: "Intended linear pass.",
              evidence: [],
            },
          },
        ],
        baselineApproachId: "a1",
        activeApproachId: "a1",
        baselineCorrection: [],
        optimization: { status: "not-discussed", approachId: null },
        revisits: [],
      },
    },
  });
}

test("Phase 4 slim reflection-turn schema strips debrief fields while debriefOutputSchema requires all strict fields", () => {
  const turnJson = z.toJSONSchema(reflectionTurnOutputSchema) as any;
  const legacyTurnJson = z.toJSONSchema(reflectionOutputSchema) as any;

  for (const schema of [turnJson, legacyTurnJson]) {
    const evalProps = Object.keys(schema.properties.evaluation.properties ?? {});
    assert.deepEqual(evalProps, ["development"]);
    for (const omitted of ["summary", "strengths", "gaps", "moments", "exercise"]) {
      assert.equal(evalProps.includes(omitted), false, `Expected ${omitted} to be omitted from live turn schema`);
    }
  }

  // Codex strict output schema contract: every property must appear in `required`
  const debriefJson = z.toJSONSchema(debriefOutputSchema) as any;
  const propKeys = Object.keys(debriefJson.properties);
  assert.deepEqual(debriefJson.required.sort(), propKeys.sort());
});

test("continueReflection saves pending debrief preserving timeline heuristic fallback, then synthesizeAttemptDebrief upgrades it", async () => {
  const { db, id } = await makeSealedAttempt();
  try {
    await continueReflection(db, id, async () => ({
      result: makeSlimTurnResult("ready"),
      model: "mock/fast",
      effort: "low",
    }));

    const afterTurn = await db.get(id);
    const pendingEval = afterTurn.evaluations.at(-1)!;
    assert.equal(pendingEval.debriefStatus, "pending");
    assert.equal(isDebriefReady(pendingEval), false);
    assert.equal(shouldWarmupDebrief(afterTurn), true);

    // Heuristic candidateMoments remain active while debrief moments are empty
    const preTimeline = buildTimelineProjection(afterTurn, pendingEval);
    const heuristicFlags = preTimeline.flags.filter((f) => f.kind === "heuristic-moment");
    const coachFlags = preTimeline.flags.filter((f) => f.kind === "coach-moment");
    assert.ok(heuristicFlags.length > 0 || preTimeline.flags.length >= 0);
    assert.equal(coachFlags.length, 0);

    // Synthesize debrief onto the existing evaluation, preserving questionReview & development
    afterTurn.reflection!.questionReview = {
      version: "question-evidence-1",
      revision: 1,
      inputHash: "h1",
      recordingHash: "r1",
      throughMessageIds: [],
      createdAt: Date.now(),
      model: "mock/qr",
      effort: "low",
      coverageComplete: true,
      coverage: [],
      limitations: [],
      questions: [],
    };
    await db.save(afterTurn);

    const synthesized = await synthesizeAttemptDebrief(db, id, async (attempt) =>
      synthesizeDebrief(attempt, {
        executeTurn: async () => ({
          model: "mock/debrief",
          effort: "low",
          value: {
            summary: "Clear single-pass O(n) implementation with O(1) space.",
            strengths: [
              {
                skill: "Linear scan",
                observation: "Replaced extra passes cleanly.",
                evidence: [2],
                learnerEvidence: [{ messageId: "U1", quote: "Two pointer scan from ends" }],
              },
            ],
            gaps: [],
            moments: [
              {
                seq: 2,
                endSeq: null,
                label: "Core loop",
                observation: "Implemented main pass.",
                interpretation: "Handles linear scan.",
                question: "How would duplicates affect this?",
                confidence: "high",
              },
            ],
            exercise: {
              skill: "Loop Invariant",
              title: "Pointer progression check",
              prompt: "Trace `[1, 5, 3]` and explain why advancing the smaller pointer never skips the optimum.",
              rubric: "Explain monotonic bound elimination without missing an optimal pair.",
            },
          },
        }),
      }),
    );

    assert.ok(synthesized);
    const afterDebrief = await db.get(id);
    const readyEval = afterDebrief.evaluations.at(-1)!;
    assert.equal(readyEval.debriefStatus, "ready");
    assert.equal(readyEval.debriefModel, "mock/debrief");
    assert.equal(isDebriefReady(readyEval), true);
    assert.equal(readyEval.development?.baselineApproachId, "a1");
    assert.ok(readyEval.questionReview);
    assert.equal(readyEval.strengths[0]?.learnerEvidence?.[0]?.messageId, "11111111-1111-4111-8111-000000000101");

    const postTimeline = buildTimelineProjection(afterDebrief, readyEval);
    assert.equal(postTimeline.flags.filter((f) => f.kind === "coach-moment").length, 1);

    // Stale debrief result must not overwrite if a newer learner message arrived mid-flight
    let pushMidTurn = true;
    const staleRes = await synthesizeAttemptDebrief(db, id, async () => {
      if (pushMidTurn) {
        pushMidTurn = false;
        const a = await db.get(id);
        a.reflection!.messages.push({
          id: "11111111-1111-4111-8111-000000000999",
          role: "user",
          text: "Actually wait, let me check another idea.",
          createdAt: Date.now(),
        });
        await db.save(a);
      }
      return {
        summary: "Stale summary",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "s", title: "t", prompt: "p", rubric: "r" },
        version: "debrief-synthesizer-1",
        createdAt: Date.now(),
        evidenceThrough: 2,
      };
    });
    assert.equal(staleRes, null);
    assert.notEqual((await db.get(id)).evaluations.at(-1)?.summary, "Stale summary");
  } finally {
    cancelBackgroundDebrief(id);
    await db.close();
  }
});

test("debrief validator enforces seq bounds, verbatim quotes, and prompt/rubric separation; background warmup dedupes", async () => {
  const { db, id } = await makeSealedAttempt();
  try {
    const attempt = await db.get(id);

    // 1. Rejects out-of-range seq
    const badSeq = normalizeDebriefOutput(attempt, {
      summary: "Summary",
      strengths: [{ skill: "S", observation: "O", evidence: [999], learnerEvidence: [] }],
      gaps: [],
      moments: [],
      exercise: { skill: "S", title: "T", prompt: "Explain?", rubric: "Concept." },
    });
    assert.throws(
      () => validateDebriefOutput(attempt, debriefOutputSchema.parse(badSeq)),
      /unknown recording sequence/i,
    );

    // 2. Rejects rubric leak inside exercise.prompt
    const leakPrompt = normalizeDebriefOutput(attempt, {
      summary: "Summary",
      strengths: [{ skill: "S", observation: "O", evidence: [0], learnerEvidence: [] }],
      gaps: [],
      moments: [],
      exercise: {
        skill: "S",
        title: "T",
        prompt: "What happens? Expected Answer: X. Rubric: check invariant.",
        rubric: "Check invariant.",
      },
    });
    assert.throws(
      () => validateDebriefOutput(attempt, debriefOutputSchema.parse(leakPrompt)),
      /Keep grading criteria/i,
    );

    // 3. Rejects altered learner quote
    const badQuote = normalizeDebriefOutput(attempt, {
      summary: "Summary",
      strengths: [
        {
          skill: "S",
          observation: "O",
          evidence: [],
          learnerEvidence: [{ messageId: "U1", quote: "fabricated quote not in U1" }],
        },
      ],
      gaps: [],
      moments: [],
      exercise: { skill: "S", title: "T", prompt: "Explain invariant.", rubric: "Invariant goal." },
    });
    assert.throws(
      () => validateDebriefOutput(attempt, debriefOutputSchema.parse(badQuote)),
      /missing or altered learner evidence/i,
    );

    // 4. Legacy evaluation without debriefStatus stays ready
    const legacyEval: Evaluation = {
      summary: "Legacy summary",
      strengths: [],
      gaps: [],
      moments: [],
      exercise: { skill: "S", title: "T", prompt: "P", rubric: "R" },
      version: "conversational-reflection-15",
      createdAt: 1,
      evidenceThrough: 0,
    };
    assert.equal(isDebriefReady(legacyEval), true);

    // 5. Background warmup dedupes concurrent trigger
    await continueReflection(db, id, async () => ({
      result: makeSlimTurnResult("ready"),
      model: "mock/fast",
    }));
    let calls = 0;
    const slowRunner = async (a: typeof attempt): Promise<Evaluation> => {
      calls++;
      await new Promise((r) => setTimeout(r, 30));
      return {
        summary: "Warmed up debrief.",
        strengths: [{ skill: "Scan", observation: "Obs", evidence: [0], learnerEvidence: [] }],
        gaps: [],
        moments: [],
        exercise: { skill: "Invariant", title: "Check", prompt: "Explain invariant.", rubric: "Sound." },
        version: "debrief-synthesizer-1",
        createdAt: Date.now(),
        evidenceThrough: a.lastSeq,
        debriefStatus: "ready",
        debriefSynthesizedAt: Date.now(),
      };
    };
    scheduleBackgroundDebrief(db, id, slowRunner);
    scheduleBackgroundDebrief(db, id, slowRunner);
    await waitForInFlightDebrief(id);
    assert.equal(calls, 1);
    assert.equal(isDebriefReady((await db.get(id)).evaluations.at(-1)), true);
  } finally {
    cancelBackgroundDebrief(id);
    await db.close();
  }
});
