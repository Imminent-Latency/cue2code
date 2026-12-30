import { test } from "node:test";
import assert from "node:assert/strict";
import { demoProblem } from "../lib/demo";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import {
  buildPracticeHeatmap,
  buildPracticeInsights,
  buildRecallQueue,
  buildTrajectoryChartGeometry,
  buildTridecagonGeometry,
  computeTridecagonScale,
  toLocalDateKey,
  type RadarDomainPoint,
  type RatingTrajectoryPoint,
} from "../lib/practice-metrics";
import {
  DOMAINS,
  DOMAIN_LABELS,
  replayRatingLedger,
  type PracticeLaunchRow,
  type SkillRatingEventRow,
} from "../lib/skill-ratings";
import { AttemptStore } from "../lib/store";
import type { Attempt, AttemptSummary } from "../lib/types";
import { DomainTridecagonChart } from "../components/domain-tridecagon";
import PracticeHeatmap from "../components/practice-heatmap";
import {
  RatingTrajectoryCard,
  RecallAttentionSection,
} from "../components/rating-trajectory";
import { SessionInsightsGrid } from "../components/session-insights";
import type { RatingsProfileDto } from "../components/skill-profile";

function sampleDomains(): RadarDomainPoint[] {
  const implRatings = [
    1050, 1053, 1046, 1043, 1055, 1037, 1043, 1043, 1043, 1043, 1043, 1036,
    1043,
  ];
  return DOMAINS.map((id, idx) => ({
    id,
    label: DOMAIN_LABELS[id],
    implDisplay: implRatings[idx],
    implLatent: implRatings[idx],
    implSigma: idx < 6 ? 108 : 110,
    implProvisional: true,
    selDisplay: id === "binary-search" ? 1048 : 1043,
    selLatent: id === "binary-search" ? 1048 : 1043,
    selSigma: 110,
    selProvisional: true,
    rusty: id === "greedy",
    implAttempts: idx === 0 || idx === 2 || idx === 5 ? 2 : 0,
    lastDay: null,
  }));
}

function makeSummary(
  id: string,
  createdAt: number,
  overrides: Partial<AttemptSummary> = {},
): AttemptSummary {
  return {
    id,
    title: `Problem ${id}`,
    slug: `problem-${id}`,
    difficulty: "Medium",
    createdAt,
    phase: "complete",
    budgetMs: 25 * 60_000,
    endedAt: createdAt + 600_000,
    exposure: "new",
    verdict: "Accepted",
    events: 12,
    ...overrides,
  };
}

test("buildTridecagonGeometry emits 13 spokes, tight auto bounds, and 600-1800+ full bounds", () => {
  const domains = sampleDomains();
  const autoGeom = buildTridecagonGeometry(domains, 1043, {
    cx: 300,
    cy: 220,
    radius: 148,
    labelRadius: 166,
    scaleMode: "auto",
    seriesMode: "both",
  });

  assert.equal(autoGeom.spokes.length, 13);
  assert.equal(autoGeom.implPoints.length, 13);
  assert.equal(autoGeom.selPoints.length, 13);
  for (const spoke of autoGeom.spokes) {
    assert.ok(Number.isFinite(spoke.x2) && Number.isFinite(spoke.y2));
    assert.ok(spoke.x2 >= 0 && spoke.x2 <= 600);
    assert.ok(spoke.y2 >= 0 && spoke.y2 <= 440);
  }

  // Tight spread (1036..1055) around 1043 must yield meaningfully distinct radii in auto mode
  const stacksPt = autoGeom.implPoints.find(
    (p) => p.id === "stacks-queues-linked",
  )!;
  const greedyPt = autoGeom.implPoints.find((p) => p.id === "greedy")!;
  const distFromCenter = (pt: { x: number; y: number }) =>
    Math.hypot(pt.x - 300, pt.y - 220);
  assert.ok(distFromCenter(stacksPt) > distFromCenter(greedyPt) + 12);

  // Full scale uses 600..1800+ bounds
  const fullScale = computeTridecagonScale(domains, 1043, "full", "both");
  assert.equal(fullScale.min, 600);
  assert.ok(fullScale.max >= 1800);
  assert.equal(fullScale.ticks.length, 4);
});

test("buildPracticeHeatmap buckets local days + continuations, excludes demos, and computes streaks & levels", () => {
  const dayNoon = (y: number, m: number, d: number, hour = 12) =>
    new Date(y, m - 1, d, hour, 30, 0, 0).getTime();

  const now = dayNoon(2026, 11, 30, 11);
  // Late-night attempt on Nov 29 at 23:30 local time must stay on Nov 29
  const nov29Late = dayNoon(2026, 11, 29, 23);
  const nov28 = dayNoon(2026, 11, 28, 14);
  const nov20 = dayNoon(2026, 11, 20, 10);
  const nov21 = dayNoon(2026, 11, 21, 10);
  const nov22 = dayNoon(2026, 11, 22, 10);
  const nov23 = dayNoon(2026, 11, 23, 10);

  const attempts: AttemptSummary[] = [
    // Demonstration should be completely excluded
    makeSummary("demo", now, { demonstration: true }),
    // Nov 29 has 2 assessments + 2 continuations? Put 1 assessment + 1 continuation on Nov 29 (=2)
    makeSummary("a1", nov29Late, { verdict: "Accepted" }),
    makeSummary("a2", nov28, {
      verdict: "Wrong Answer",
      continuationDates: ["2026-11-29"],
    }),
    // Nov 20..23: 4-day longest streak; Nov 21 gets 4 sessions (=level 4)
    makeSummary("b1", nov20),
    makeSummary("b2", nov21),
    makeSummary("b3", nov21),
    makeSummary("b4", nov21),
    makeSummary("b5", nov21),
    makeSummary("b6", nov22),
    makeSummary("b7", nov23),
  ];

  // Yesterday (Nov 29) active -> currentStreak = 2 (Nov 28, Nov 29)
  const hm = buildPracticeHeatmap(attempts, now, 53);
  assert.equal(hm.weeks.length, 53);
  assert.equal(hm.currentStreak, 2);
  assert.equal(hm.longestStreak, 4);
  assert.equal(hm.totalActiveDays, 6);

  const flatDays = hm.weeks.flatMap((w) => w.days);
  const cellNov29 = flatDays.find((d) => d.dateKey === "2026-11-29")!;
  const cellNov28 = flatDays.find((d) => d.dateKey === "2026-11-28")!;
  const cellNov21 = flatDays.find((d) => d.dateKey === "2026-11-21")!;
  const cellNov25 = flatDays.find((d) => d.dateKey === "2026-11-25")!;

  assert.equal(toLocalDateKey(nov29Late), "2026-11-29");
  assert.equal(cellNov29.count, 2);
  assert.equal(cellNov29.acceptedCount, 1);
  assert.equal(cellNov29.level, 2);
  assert.equal(cellNov28.level, 1);
  assert.equal(cellNov21.count, 4);
  assert.equal(cellNov21.level, 4);
  assert.equal(cellNov25.level, 0);

  // Gap of 2 days (now = Dec 1 with no Nov 30 or Dec 1 activity) resets currentStreak to 0
  const dec1 = dayNoon(2026, 12, 1, 10);
  const hmGap = buildPracticeHeatmap(attempts, dec1, 53);
  assert.equal(hmGap.currentStreak, 0);
  assert.equal(hmGap.longestStreak, 4);
});

test("DomainTridecagonChart and PracticeHeatmap SSR render cleanly and hide unrevealed ratings", () => {
  const baseRatings: RatingsProfileDto = {
    revealed: true,
    prescribedCount: 5,
    prescribedGradedCount: 5,
    calibrationTarget: 4,
    revealText: "1043 ± 137",
    globalMu: 1043,
    globalSigma: 137,
    consecutiveMisses: 0,
    complexityCalibration: {
      time: { accurate: 2, inaccurate: 1, unsure: 0, formatted: "2 / 3" },
      space: { accurate: 3, inaccurate: 0, unsure: 0, formatted: "3 / 3" },
    },
    domains: sampleDomains(),
    concepts: [],
    preferences: { focusDomains: [], mutedDomains: [] },
    onboarding: {
      startingTier: "interview-prep",
      welcomeDismissed: true,
      showWelcomePicker: false,
    },
    pendingJobCount: 0,
    failedJobCount: 0,
    failedJobs: [],
    gate: { allowed: true },
    deferredReflections: [],
    catalogSync: {
      catalogCount: 100,
      totalNum: 100,
      nextSkip: 0,
      lastCompletedAt: 1000,
      needsRefresh: false,
      consecutiveErrors: 0,
      backoffUntil: null,
    },
  };

  const revealedHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DomainTridecagonChart, {
        ratings: baseRatings,
        activeDomainId: "arrays-strings",
        onActiveDomainChange: () => {},
      }),
    ),
  );
  assert.match(revealedHtml, /13-domain tridecagon profile/);
  assert.match(revealedHtml, /Arrays &amp; Strings/);
  assert.match(revealedHtml, /1050/);

  const unrevealedHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(DomainTridecagonChart, {
        ratings: {
          ...baseRatings,
          revealed: false,
          prescribedGradedCount: 2,
        },
        activeDomainId: null,
        onActiveDomainChange: () => {},
      }),
    ),
  );
  assert.match(unrevealedHtml, /Complete 2 more graded sessions to see/);
  assert.doesNotMatch(unrevealedHtml, /1055/);
  assert.doesNotMatch(unrevealedHtml, /1037/);

  const heatmapHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(PracticeHeatmap, {
        attempts: [makeSummary("x", Date.now())],
      }),
    ),
  );
  assert.match(heatmapHtml, /Practice activity/);
  assert.match(heatmapHtml, /Current streak: 1d/);
});

test("replayRatingLedger emits trajectory steps with narrowing sigma and buildTrajectoryChartGeometry builds valid SVG paths", () => {
  const launches: PracticeLaunchRow[] = [
    {
      attemptId: "att-1",
      launchSeq: 1,
      day: 1,
      startedAt: 1000,
      prescribed: true,
      rated: true,
      provisionalDomain: "arrays-strings",
    },
    {
      attemptId: "att-2",
      launchSeq: 2,
      day: 2,
      startedAt: 2000,
      prescribed: true,
      rated: true,
      provisionalDomain: "binary-search",
    },
  ];
  const events: SkillRatingEventRow[] = [
    {
      id: "ev-1",
      attemptId: "att-1",
      launchSeq: 1,
      kind: "attempt-graded",
      idempotencyKey: "g:att-1",
      occurredDay: 1,
      createdAt: 1500,
      payload: {
        updates: [
          {
            domain: "arrays-strings",
            facet: "implementation",
            weight: 1,
            difficulty: 1050,
            score: 1.0,
          },
        ],
        familiarity: "new",
        primaryDomain: "arrays-strings",
      },
    },
    {
      id: "ev-2",
      attemptId: "att-2",
      launchSeq: 2,
      kind: "attempt-graded",
      idempotencyKey: "g:att-2",
      occurredDay: 2,
      createdAt: 2500,
      payload: {
        updates: [
          {
            domain: "binary-search",
            facet: "implementation",
            weight: 1,
            difficulty: 1120,
            score: 1.0,
          },
        ],
        familiarity: "new",
        primaryDomain: "binary-search",
      },
    },
  ];

  const steps: any[] = [];
  const state = replayRatingLedger(launches, events, (s) => steps.push(s));
  assert.equal(steps.length, 2);
  assert.ok(steps[0].globalSigma < 220);
  assert.ok(steps[1].globalSigma < steps[0].globalSigma);
  assert.equal(Math.round(steps[1].globalMu), Math.round(state.globalMu));

  const points: RatingTrajectoryPoint[] = [
    {
      index: 0,
      attemptId: null,
      label: "Start",
      title: "Initial prior",
      difficulty: null,
      verdict: null,
      domain: null,
      domainLabel: null,
      createdAt: null,
      globalMu: 1000,
      globalSigma: 220,
      deltaMu: 0,
    },
    ...steps.map((s, idx) => ({
      index: idx + 1,
      attemptId: s.attemptId,
      label: `#${idx + 1}`,
      title: `Session ${idx + 1}`,
      difficulty: "Medium",
      verdict: "Accepted",
      domain: s.primaryDomain,
      domainLabel: DOMAIN_LABELS[s.primaryDomain as keyof typeof DOMAIN_LABELS],
      createdAt: s.startedAt,
      globalMu: Math.round(s.globalMu),
      globalSigma: Math.round(s.globalSigma),
      deltaMu: Math.round(s.globalMu) - (idx === 0 ? 1000 : Math.round(steps[idx - 1].globalMu)),
    })),
  ];

  const geom = buildTrajectoryChartGeometry(points, {
    width: 640,
    height: 170,
    padLeft: 44,
    padRight: 18,
    padTop: 14,
    padBottom: 24,
  });
  assert.equal(geom.points.length, 3);
  assert.match(geom.linePath, /^M/);
  assert.match(geom.bandPath, /Z$/);
  for (const pt of geom.points) {
    assert.ok(Number.isFinite(pt.x) && Number.isFinite(pt.y));
    assert.ok(pt.x >= 44 && pt.x <= 622);
    assert.ok(pt.y >= 14 && pt.y <= 146);
  }
});

test("buildRecallQueue prioritizes lapsed > probed > coached > fading > fresh and surfaces rusty domains", () => {
  const domains = sampleDomains(); // greedy is marked rusty
  const concepts = [
    {
      order: 1,
      slug: "fresh-one",
      label: "Fresh Concept",
      domain: "arrays-strings" as const,
      domainLabel: DOMAIN_LABELS["arrays-strings"],
      state: "applied" as const,
      stabilityDays: 20,
      retrievability: 0.96,
      reps: 2,
      lapses: 0,
      probeCount: 0,
    },
    {
      order: 2,
      slug: "fading-one",
      label: "Fading Concept",
      domain: "hashing-prefix" as const,
      domainLabel: DOMAIN_LABELS["hashing-prefix"],
      state: "applied" as const,
      stabilityDays: 6,
      retrievability: 0.72,
      reps: 1,
      lapses: 0,
      probeCount: 0,
    },
    {
      order: 3,
      slug: "coached-one",
      label: "Coached Concept",
      domain: "two-pointers-window" as const,
      domainLabel: DOMAIN_LABELS["two-pointers-window"],
      state: "coached" as const,
      stabilityDays: 4,
      retrievability: 0.9,
      reps: 1,
      lapses: 0,
      probeCount: 1,
    },
    {
      order: 4,
      slug: "probed-one",
      label: "Probed Concept",
      domain: "binary-search" as const,
      domainLabel: DOMAIN_LABELS["binary-search"],
      state: "probed" as const,
      stabilityDays: 0,
      retrievability: 0,
      reps: 0,
      lapses: 0,
      probeCount: 1,
    },
    {
      order: 5,
      slug: "lapsed-one",
      label: "Lapsed Concept",
      domain: "greedy" as const,
      domainLabel: DOMAIN_LABELS.greedy,
      state: "applied" as const,
      stabilityDays: 3,
      retrievability: 0.65,
      reps: 2,
      lapses: 1,
      probeCount: 1,
    },
    {
      order: 6,
      slug: "unseen-one",
      label: "Unseen Concept",
      domain: "math-bitwise" as const,
      domainLabel: DOMAIN_LABELS["math-bitwise"],
      state: "unseen" as const,
      stabilityDays: 0,
      retrievability: null,
      reps: 0,
      lapses: 0,
      probeCount: 0,
    },
  ];

  const queue = buildRecallQueue(concepts, domains);
  assert.deepEqual(
    queue.attentionItems.map((i) => i.slug),
    ["lapsed-one", "probed-one", "coached-one", "fading-one", "fresh-one"],
  );
  assert.equal(queue.rustyDomains.map((d) => d.id).join(","), "greedy");
  assert.deepEqual(
    queue.attentionItems.filter((item) => item.tone === "warn").map((item) => item.urgencyLabel),
    ["Lapsed", "Needs coaching", "Ready to apply", "Fading recall"],
  );
  assert.equal(queue.needsAttentionCount, 5); // 4 flagged concepts and 1 rusty domain
  const additionalLapses = Array.from({ length: 4 }, (_, index) => ({
    ...concepts[4],
    slug: `lapse-${index}`,
  }));
  const longerQueue = buildRecallQueue([...concepts, ...additionalLapses], domains);
  assert.equal(longerQueue.attentionItems.length, 8);
  assert.ok(longerQueue.attentionItems.every((item) => item.tone === "warn"));
  assert.equal(longerQueue.needsAttentionCount, 9);
  assert.deepEqual(queue.counts, { applied: 3, coached: 1, probed: 1, unseen: 1 });
});

test("buildPracticeInsights computes active solve time, independence, and reflection alignment across all 4 buckets", () => {
  const mkCheck = (status: "explained" | "inferred" | "needs-practice" | "open") => ({
    status,
    evidence: [],
  });
  const mkAttempt = (
    id: string,
    opts: {
      difficulty?: string;
      createdAt?: number;
      budgetMs?: number;
      pausedMs?: number;
      elapsedMs?: number;
      timedOut?: boolean;
      javaHelpCount?: number;
      jobs?: Array<{ kind: "run" | "submit"; verdict: string; compileError?: boolean }>;
      checks?: {
        approach: "explained" | "inferred" | "needs-practice" | "open";
        timeComplexity: "explained" | "inferred" | "needs-practice" | "open";
        spaceComplexity: "explained" | "inferred" | "needs-practice" | "open";
      };
      demonstration?: boolean;
      unfinished?: boolean;
    },
  ): Attempt => {
    const createdAt = opts.createdAt ?? 1_000_000;
    const budgetMs = opts.budgetMs ?? 20 * 60_000;
    const pausedMs = opts.pausedMs ?? 0;
    const elapsedMs = opts.elapsedMs ?? 10 * 60_000;
    const deadline = createdAt + budgetMs + pausedMs;
    const endedAt = opts.unfinished
      ? undefined
      : opts.timedOut
        ? deadline
        : createdAt + elapsedMs + pausedMs;
    return {
      id,
      problem: {
        questionId: id,
        questionFrontendId: id,
        title: `Prob ${id}`,
        titleSlug: `prob-${id}`,
        difficulty: opts.difficulty ?? "Medium",
        content: "",
        javaStarter: "",
        exampleInputs: { raw: "" },
      },
      createdAt,
      budgetMs,
      deadline,
      phase: opts.unfinished ? "active" : "complete",
      initialSource: "",
      source: "",
      version: 1,
      lastSeq: 1,
      pauses: pausedMs > 0 ? [{ start: createdAt + 1000, end: createdAt + 1000 + pausedMs }] : [],
      ...(endedAt !== undefined ? { endedAt } : {}),
      exposure: "new",
      events: [],
      checkpoints: [],
      jobs: (opts.jobs ?? []).map((j, idx) => ({
        id: `${id}-j${idx}`,
        kind: j.kind,
        state: "complete",
        source: "",
        seq: idx + 1,
        createdAt:
          j.kind === "submit" && j.verdict === "Accepted"
            ? createdAt + elapsedMs + pausedMs
            : createdAt + 2000,
        summary: { verdict: j.verdict },
        ...(j.compileError ? { result: { compile_error: "err" } } : {}),
      })),
      evaluations: [],
      annotations: [],
      ...(opts.javaHelpCount
        ? {
            javaHelp: Array.from({ length: opts.javaHelpCount }, (_, k) => ({
              id: `${id}-h${k}`,
              question: "help",
              requestSeq: 1,
              askedAt: createdAt + 3000,
              state: "ready" as const,
            })),
          }
        : {}),
      ...(opts.checks
        ? {
            reflection: {
              messages: [
                {
                  id: `${id}-m1`,
                  role: "assistant" as const,
                  text: "debrief",
                  createdAt: createdAt + 5000,
                  checks: {
                    approach: mkCheck(opts.checks.approach),
                    timeComplexity: mkCheck(opts.checks.timeComplexity),
                    spaceComplexity: mkCheck(opts.checks.spaceComplexity),
                  },
                },
              ],
            },
          }
        : {}),
      ...(opts.demonstration ? { demonstration: true } : {}),
    };
  };

  const insights = buildPracticeInsights([
    // Excluded: demo & unfinished
    mkAttempt("demo", { demonstration: true, elapsedMs: 1000 }),
    mkAttempt("active", { unfinished: true }),
    // 1. Solid (accepted first try, 10m active + 30m pause excluded!, 0 help, clean compile)
    mkAttempt("1", {
      difficulty: "Easy",
      budgetMs: 15 * 60_000,
      pausedMs: 30 * 60_000,
      elapsedMs: 10 * 60_000,
      jobs: [
        { kind: "run", verdict: "Accepted" },
        { kind: "submit", verdict: "Accepted" },
      ],
      checks: {
        approach: "explained",
        timeComplexity: "inferred",
        spaceComplexity: "explained",
      },
    }),
    // 2. Code ahead of concept (accepted on 2nd submit after WA + CE, 1 javaHelp)
    mkAttempt("2", {
      difficulty: "Medium",
      budgetMs: 20 * 60_000,
      elapsedMs: 12 * 60_000,
      javaHelpCount: 1,
      jobs: [
        { kind: "run", verdict: "Compile Error", compileError: true },
        { kind: "submit", verdict: "Wrong Answer" },
        { kind: "submit", verdict: "Accepted" },
      ],
      checks: {
        approach: "explained",
        timeComplexity: "explained",
        spaceComplexity: "open",
      },
    }),
    // 3. Concept clarified after struggle (timed out WA, all covered)
    mkAttempt("3", {
      difficulty: "Medium",
      budgetMs: 20 * 60_000,
      timedOut: true,
      jobs: [
        { kind: "run", verdict: "Wrong Answer" },
        { kind: "run", verdict: "Wrong Answer" },
        { kind: "submit", verdict: "Wrong Answer" },
      ],
      checks: {
        approach: "explained",
        timeComplexity: "explained",
        spaceComplexity: "inferred",
      },
    }),
    // 4. Still building (no submit, 2 lookups, open checks)
    mkAttempt("4", {
      difficulty: "Hard",
      budgetMs: 30 * 60_000,
      timedOut: true,
      javaHelpCount: 2,
      jobs: [{ kind: "run", verdict: "Wrong Answer" }],
      checks: {
        approach: "needs-practice",
        timeComplexity: "open",
        spaceComplexity: "open",
      },
    }),
  ]);

  assert.equal(insights.pacing.finishedCount, 4);
  assert.equal(insights.pacing.solvedCount, 2);
  assert.equal(insights.pacing.solvedInTargetCount, 2);
  assert.equal(insights.pacing.solvedInOvertimeCount, 0);
  assert.equal(insights.pacing.stoppedEarlyCount, 0);
  assert.equal(insights.pacing.timedOutCount, 2);
  assert.deepEqual(insights.pacing.timedOutAttemptIds, ["3", "4"]);
  // Only solved attempts enter to-accepted metrics (10m, 12m); active covers all 4 (10m, 12m, 20m, 30m)
  assert.equal(insights.pacing.avgToAcceptedMs, 11 * 60_000);
  assert.equal(insights.pacing.medianToAcceptedMs, 11 * 60_000);
  assert.equal(insights.pacing.avgActiveMs, 18 * 60_000);
  assert.deepEqual(insights.pacing.redos, { count: 0, solvedCount: 0 });
  const easyDiff = insights.pacing.byDifficulty.find((d) => d.difficulty === "Easy")!;
  assert.deepEqual(easyDiff, {
    difficulty: "Easy",
    total: 1,
    accepted: 1,
    timedOut: 0,
    avgToAcceptedMs: 10 * 60_000,
    avgActiveMs: 10 * 60_000,
    avgTargetMs: 15 * 60_000,
  });
  const mediumDiff = insights.pacing.byDifficulty.find((d) => d.difficulty === "Medium")!;
  assert.deepEqual(mediumDiff, {
    difficulty: "Medium",
    total: 2,
    accepted: 1,
    timedOut: 1,
    avgToAcceptedMs: 12 * 60_000,
    avgActiveMs: 16 * 60_000,
    avgTargetMs: 20 * 60_000,
  });

  assert.equal(insights.independence.totalAttempts, 4);
  assert.equal(insights.independence.referenceFreeCount, 2);
  assert.equal(insights.independence.totalLookups, 3);
  assert.equal(insights.independence.cleanCompileCount, 3);
  assert.equal(insights.independence.submittedCount, 3);
  assert.equal(insights.independence.firstSubmitAcceptedCount, 1);
  assert.equal(insights.independence.avgRunsPerAttempt, 1.3);

  assert.equal(insights.reflectionAlignment.reflectedCount, 4);
  assert.equal(insights.reflectionAlignment.allCoveredCount, 2);
  assert.deepEqual(insights.reflectionAlignment.buckets, {
    solid: 1,
    codeAheadOfConcept: 1,
    conceptClarifiedAfterStruggle: 1,
    stillBuilding: 1,
  });
});

test("RatingTrajectoryCard, RecallAttentionSection, and SessionInsightsGrid SSR render cleanly and redact before reveal", () => {
  const sampleTrajectory: RatingTrajectoryPoint[] = [
    {
      index: 0,
      attemptId: null,
      label: "Start",
      title: "Initial prior",
      difficulty: null,
      verdict: null,
      domain: null,
      domainLabel: null,
      createdAt: null,
      globalMu: 1000,
      globalSigma: 220,
      deltaMu: 0,
    },
    {
      index: 1,
      attemptId: "a1",
      label: "#1",
      title: "Reverse String",
      difficulty: "Easy",
      verdict: "Accepted",
      domain: "arrays-strings",
      domainLabel: DOMAIN_LABELS["arrays-strings"],
      createdAt: 1000,
      globalMu: 1047,
      globalSigma: 137,
      deltaMu: 47,
    },
  ];
  const baseRatings: RatingsProfileDto = {
    revealed: true,
    prescribedCount: 5,
    prescribedGradedCount: 5,
    calibrationTarget: 4,
    revealText: "1047 ± 137",
    globalMu: 1047,
    globalSigma: 137,
    consecutiveMisses: 0,
    complexityCalibration: {
      time: { accurate: 2, inaccurate: 1, unsure: 0, formatted: "2 / 3" },
      space: { accurate: 3, inaccurate: 0, unsure: 0, formatted: "3 / 3" },
    },
    domains: sampleDomains(),
    concepts: [
      {
        order: 1,
        slug: "binary-search-answer",
        label: "Binary Search on Monotonic Answer Space",
        domain: "binary-search",
        domainLabel: DOMAIN_LABELS["binary-search"],
        minGlobalMu: 1020,
        state: "probed",
        stabilityDays: 0,
        retrievability: 0,
        reps: 0,
        lapses: 0,
        probeCount: 1,
      },
    ],
    trajectory: sampleTrajectory,
    preferences: { focusDomains: [], mutedDomains: [] },
    onboarding: {
      startingTier: "interview-prep",
      welcomeDismissed: true,
      showWelcomePicker: false,
    },
    pendingJobCount: 0,
    failedJobCount: 0,
    failedJobs: [],
    gate: { allowed: true },
    deferredReflections: [],
    catalogSync: {
      catalogCount: 100,
      totalNum: 100,
      nextSkip: 0,
      lastCompletedAt: 1000,
      needsRefresh: false,
      consecutiveErrors: 0,
      backoffUntil: null,
    },
  };

  const trajectoryRevealed = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(RatingTrajectoryCard, { ratings: baseRatings }),
    ),
  );
  assert.match(trajectoryRevealed, /Rating &amp; σ trajectory/);
  assert.match(trajectoryRevealed, /Reverse String/);
  assert.match(trajectoryRevealed, /1047/);

  const trajectoryLocked = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(RatingTrajectoryCard, {
        ratings: {
          ...baseRatings,
          revealed: false,
          prescribedGradedCount: 1,
        },
      }),
    ),
  );
  assert.match(trajectoryLocked, /Trajectory unlocks after 3 more graded sessions/);
  assert.doesNotMatch(trajectoryLocked, /1047/);
  assert.doesNotMatch(trajectoryLocked, /Reverse String/);

  const recallHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(RecallAttentionSection, { ratings: baseRatings }),
    ),
  );
  assert.match(recallHtml, /Recall &amp; refresh queue/);
  assert.match(recallHtml, /Binary Search on Monotonic Answer Space/);
  assert.match(recallHtml, /Needs coaching/);

  const insightsHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(SessionInsightsGrid, {
        insights: buildPracticeInsights([]),
      }),
    ),
  );
  assert.match(insightsHtml, /Solve time/);
  assert.match(insightsHtml, /Finish a timed session to see how long your solutions take\./);
  assert.match(insightsHtml, /Independence &amp; hygiene/);
  assert.match(insightsHtml, /Reflection vs\. code/);
});

test("buildPracticeHeatmap and buildPracticeInsights collapse revisit chains (both rootAttemptId and legacy attemptId)", () => {
  const dayNoon = (y: number, m: number, d: number, hour = 12) =>
    new Date(y, m - 1, d, hour, 30, 0, 0).getTime();

  const nov10 = dayNoon(2026, 11, 10, 10);
  const nov10Later = dayNoon(2026, 11, 10, 15);
  const nov12 = dayNoon(2026, 11, 12, 11);

  const summaries: AttemptSummary[] = [
    // Chain 1 (new style with rootAttemptId): same-day revisit on Nov 10 + cross-day revisit on Nov 12
    makeSummary("c1-r1", nov10, { verdict: "Wrong Answer" }),
    makeSummary("c1-r2", nov10Later, {
      verdict: "Accepted",
      revisitOf: { attemptId: "c1-r1", rootAttemptId: "c1-r1" },
    }),
    makeSummary("c1-r3", nov12, {
      verdict: "Not submitted",
      revisitOf: { attemptId: "c1-r2", rootAttemptId: "c1-r1" },
    }),
    // Chain 2 (legacy attemptId only): same-day revisit on Nov 10
    makeSummary("c2-r1", nov10, { verdict: "Not submitted" }),
    makeSummary("c2-r2", nov10Later, {
      verdict: "Wrong Answer",
      revisitOf: { attemptId: "c2-r1" },
    }),
  ];

  const hm = buildPracticeHeatmap(summaries, nov12, 53);
  const days = hm.weeks.flatMap((w) => w.days);
  const cellNov10 = days.find((d) => d.dateKey === "2026-11-10")!;
  const cellNov12 = days.find((d) => d.dateKey === "2026-11-12")!;
  // 2 distinct chains started on Nov 10 (1 accepted), plus 1 continued revisit day on Nov 12
  assert.equal(cellNov10.count, 2);
  assert.equal(cellNov10.acceptedCount, 1);
  assert.equal(cellNov12.count, 1);
  assert.equal(cellNov12.acceptedCount, 0);
  assert.equal(cellNov12.sessions[0]?.continued, true);
  assert.equal(hm.totalSessionsInWindow, 3);

  const mkRound = (
    id: string,
    createdAt: number,
    opts: {
      revisitOf?: Attempt["revisitOf"];
      accepted?: boolean;
      elapsedMs: number;
      budgetMs?: number;
      approach?: "open" | "explained" | "needs-practice";
    },
  ): Attempt => ({
    id,
    language: "java",
    problem: {
      ...demoProblem,
      difficulty: "Medium",
    },
    budgetMs: opts.budgetMs ?? 20 * 60_000,
    createdAt,
    endedAt: createdAt + opts.elapsedMs,
    deadline: createdAt + (opts.budgetMs ?? 20 * 60_000),
    phase: "complete",
    initialSource: "class Solution {}",
    source: "class Solution {}",
    version: 1,
    lastSeq: 1,
    pauses: [],
    exposure: opts.revisitOf ? "revisit" : "new",
    events: [],
    checkpoints: [],
    jobs: [
      {
        id: `${id}-sub`,
        kind: "submit",
        state: "complete",
        source: "class Solution {}",
        seq: 1,
        createdAt: createdAt + 1000,
        summary: { verdict: opts.accepted ? "Accepted" : "Wrong Answer" },
      } as never,
    ],
    evaluations: [],
    annotations: [],
    sealed: true,
    ...(opts.revisitOf ? { revisitOf: opts.revisitOf } : {}),
    reflection: {
      messages: [
        {
          id: `${id}-m`,
          role: "assistant",
          text: "check",
          createdAt: createdAt + opts.elapsedMs + 100,
          checks: {
            approach: {
              status: opts.approach ?? "explained",
              evidence: [],
              recordingEvidence: [],
              assessment: "ok",
              uncertainty: null,
            },
            timeComplexity: {
              status: "explained",
              evidence: [],
              recordingEvidence: [],
              assessment: "ok",
              uncertainty: null,
            },
            spaceComplexity: {
              status: "explained",
              evidence: [],
              recordingEvidence: [],
              assessment: "ok",
              uncertainty: null,
            },
          },
        },
      ],
    },
  });

  const insights = buildPracticeInsights([
    mkRound("a-1", nov10, { elapsedMs: 6 * 60_000, accepted: false, approach: "needs-practice" }),
    mkRound("a-2", nov12, {
      revisitOf: {
        attemptId: "a-1",
        rootAttemptId: "a-1",
        clockSource: "remaining",
        remainingMs: 600_000,
      },
      elapsedMs: 4 * 60_000,
      accepted: true,
      approach: "explained",
    }),
  ]);
  // One grouped session instead of two; pacing tracks only the root round (6m stopped early)
  assert.equal(insights.pacing.finishedCount, 1);
  assert.equal(insights.pacing.solvedCount, 0);
  assert.equal(insights.pacing.avgToAcceptedMs, 0);
  assert.equal(insights.pacing.medianToAcceptedMs, 0);
  assert.equal(insights.pacing.avgActiveMs, 6 * 60_000);
  assert.equal(insights.pacing.stoppedEarlyCount, 1);
  assert.equal(insights.pacing.solvedInTargetCount, 0);
  assert.equal(insights.pacing.timedOutCount, 0);
  assert.deepEqual(insights.pacing.redos, { count: 0, solvedCount: 0 });
  assert.equal(insights.independence.totalAttempts, 1);
  assert.equal(insights.independence.firstSubmitAcceptedCount, 0);
  assert.equal(insights.reflectionAlignment.reflectedCount, 1);
  assert.equal(insights.reflectionAlignment.buckets.solid, 1);
});

test("buildPracticeInsights separates stopped early, overtime solves, and starter redos from first-attempt pacing", () => {
  const t0 = 1_000_000;
  const makePacingAttempt = (
    id: string,
    opts: {
      createdAt?: number;
      budgetMs?: number;
      overtimeMs?: number;
      elapsedMs: number;
      accepted?: boolean;
      revisitOf?: Attempt["revisitOf"];
      unfinished?: boolean;
    },
  ): Attempt => {
    const createdAt = opts.createdAt ?? t0;
    const budgetMs = opts.budgetMs ?? 20 * 60_000;
    const overtimeMs = opts.overtimeMs;
    const deadline = createdAt + budgetMs + (overtimeMs ?? 0);
    return {
      id,
      language: "java",
      problem: { ...demoProblem, difficulty: "Medium" },
      createdAt,
      budgetMs,
      ...(overtimeMs !== undefined ? { overtimeMs } : {}),
      deadline,
      phase: opts.unfinished ? "active" : "complete",
      initialSource: "",
      source: "",
      version: 1,
      lastSeq: 1,
      pauses: [],
      ...(opts.unfinished ? {} : { endedAt: createdAt + opts.elapsedMs }),
      exposure: opts.revisitOf ? "revisit" : "new",
      events: [],
      checkpoints: [],
      jobs: opts.accepted
        ? [
            {
              id: `${id}-sub`,
              kind: "submit",
              state: "complete",
              source: "",
              seq: 1,
              createdAt: createdAt + opts.elapsedMs,
              summary: { verdict: "Accepted" },
            },
          ]
        : [],
      evaluations: [],
      annotations: [],
      ...(opts.revisitOf ? { revisitOf: opts.revisitOf } : {}),
    };
  };

  const insights = buildPracticeInsights([
    // Root stopped early before deadline -> stoppedEarly, not within target
    makePacingAttempt("r1", { elapsedMs: 8 * 60_000, accepted: false }),
    // Fast solved starter redo of r1 -> must not change r1 pacing, counted in redos
    makePacingAttempt("r1-redo", {
      createdAt: t0 + 1000,
      elapsedMs: 3 * 60_000,
      accepted: true,
      revisitOf: {
        attemptId: "r1",
        rootAttemptId: "r1",
        startFrom: "starter",
        clockSource: "full",
        remainingMs: 20 * 60_000,
      },
    }),
    // Unfinished starter redo -> not counted in redos
    makePacingAttempt("r1-redo-open", {
      createdAt: t0 + 2000,
      elapsedMs: 1 * 60_000,
      unfinished: true,
      revisitOf: {
        attemptId: "r1",
        rootAttemptId: "r1",
        startFrom: "starter",
        clockSource: "full",
        remainingMs: 20 * 60_000,
      },
    }),
    // Solved in overtime (25m > 20m target, within 20m overtime) -> solvedInOvertime, not timed out
    makePacingAttempt("r2", {
      createdAt: t0 + 5000,
      budgetMs: 20 * 60_000,
      overtimeMs: 20 * 60_000,
      elapsedMs: 25 * 60_000,
      accepted: true,
    }),
  ]);

  assert.equal(insights.pacing.finishedCount, 2);
  assert.equal(insights.pacing.solvedCount, 1);
  assert.equal(insights.pacing.avgToAcceptedMs, 25 * 60_000);
  assert.equal(insights.pacing.medianToAcceptedMs, 25 * 60_000);
  assert.equal(insights.pacing.avgActiveMs, Math.round((8 + 25) * 60_000 / 2));
  assert.equal(insights.pacing.solvedInTargetCount, 0);
  assert.equal(insights.pacing.solvedInOvertimeCount, 1);
  assert.equal(insights.pacing.stoppedEarlyCount, 1);
  assert.equal(insights.pacing.timedOutCount, 0);
  assert.deepEqual(insights.pacing.timedOutAttemptIds, []);
  assert.deepEqual(insights.pacing.redos, { count: 1, solvedCount: 1 });
});

test("buildPracticeInsights reads store history, which has no events", async () => {
  const db = await AttemptStore.open(":memory:");
  try {
    const start = 1_700_000_000_000;
    const minute = 60_000;
    const created = await db.create(demoProblem, 20 * minute, false, start);
    await db.append(
      created.id,
      [{ seq: 1, at: start + 6 * minute, type: "submit", jobId: "accepted" }],
      start + 6 * minute,
    );
    const attempt = await db.get(created.id, start + 6 * minute);
    attempt.jobs.push({
      id: "accepted",
      kind: "submit",
      state: "complete",
      source: attempt.source,
      seq: 1,
      createdAt: start + 6 * minute,
      summary: { verdict: "Accepted" },
    });
    attempt.endedAt = start + 7 * minute;
    attempt.phase = "complete";
    await db.save(attempt);

    const { pacing } = buildPracticeInsights(await db.history());
    assert.equal(pacing.avgToAcceptedMs, 6 * minute);
    assert.equal(pacing.avgActiveMs, 7 * minute);
    assert.equal(pacing.solvedInTargetCount, 1);
  } finally {
    await db.close();
  }
});
