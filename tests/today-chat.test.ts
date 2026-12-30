import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { ToastProvider } from "../components/overlay-toast";
import ProfileSettings from "../components/profile-settings";
import TodayView from "../components/today-view";
import {
  TodayActionRowBlock,
  TodayChallengeBlock,
  TodayPreferenceProposalBlock,
  TodayRatingSnapshotBlock,
  TodaySetupBlockerBlock,
} from "../components/today-chat-blocks";
import { AttemptStore } from "../lib/store";
import { demoProblem } from "../lib/demo";
import { initialBridgeState } from "../lib/leetcode-bridge";
import { NO_UNPROMPTED_EMOJIS_RULE } from "../lib/chat-style";
import { buildDebriefPolicy } from "../lib/harnesses/debrief-synthesizer";
import { buildFocusedCoachPolicy } from "../lib/harnesses/focused-coach";
import { buildPrescriptionSteererPolicy } from "../lib/harnesses/prescription-steerer";
import {
  buildReferencePolicy,
  getReferenceProvider,
} from "../lib/harnesses/reference-help";
import {
  buildTodayCuePolicy,
  normalizeTodayCueOutput,
  runTodayCue,
  type TodayCueRatingsSummary,
} from "../lib/harnesses/today-cue";
import { cppReferencePolicy } from "../lib/cpp-reference";
import { javaReferencePolicy } from "../lib/java-reference";
import { prescriptionPolicyFor } from "../lib/prescription";
import { reflectionPolicyFor } from "../lib/reflection-policy";
import {
  openTodayChat,
  resolveTodayChatPreference,
  sendTodayChatMessage,
} from "../lib/today-chat";
import { localDayKey } from "../lib/today-chat-types";
import type { RatingsProfileDto } from "../components/skill-profile";
import type { PrescriptionStatus } from "../lib/prescription-types";
import { DOMAINS, DOMAIN_LABELS } from "../lib/skill-ratings";

function openTempStore(t: test.TestContext): AttemptStore {
  const dir = mkdtempSync(path.join(tmpdir(), "cue2code-today-chat-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return new AttemptStore(path.join(dir, "practice.sqlite"), false, {
    seedHistory: false,
    includeBundledLearnerData: false,
  });
}

function sampleRatingsSummary(): TodayCueRatingsSummary {
  return {
    revealed: true,
    prescribedGradedCount: 6,
    calibrationTarget: 5,
    globalMu: 1180,
    strongestDomains: [
      { id: "hashing-prefix", label: "Hashing & Prefix", score: 1320 },
    ],
    weakestDomains: [
      { id: "dynamic-programming", label: "Dynamic Programming", score: 980, rusty: true },
    ],
    dueConcepts: [
      { slug: "memoization", label: "Top-down memoization", domain: "dynamic-programming", retrievability: 0.62 },
    ],
    timeCalibration: "2 accurate · 0 inaccurate",
    spaceCalibration: "2 accurate · 0 inaccurate",
  };
}

function sampleRatingsDto(): RatingsProfileDto {
  return {
    revealed: true,
    prescribedCount: 6,
    prescribedGradedCount: 6,
    calibrationTarget: 5,
    revealText: "6 of 5 calibration sessions complete",
    globalMu: 1180,
    globalSigma: 120,
    consecutiveMisses: 0,
    complexityCalibration: {
      time: { accurate: 2, inaccurate: 0, unsure: 0, formatted: "2 accurate" },
      space: { accurate: 2, inaccurate: 0, unsure: 0, formatted: "2 accurate" },
    },
    domains: DOMAINS.map((id, i) => ({
      id,
      label: DOMAIN_LABELS[id],
      implDisplay: 1100 + i * 20,
      implLatent: 1100 + i * 20,
      implSigma: 140,
      implProvisional: false,
      selDisplay: 1120 + i * 15,
      selLatent: 1120 + i * 15,
      selSigma: 150,
      selProvisional: false,
      rusty: id === "dynamic-programming",
      implAttempts: i + 1,
      lastDay: 20400,
    })),
    concepts: [
      {
        order: 1,
        slug: "bfs-grid",
        label: "Grid BFS",
        domain: "graphs-search",
        domainLabel: "Graphs & Search",
        minGlobalMu: 1000,
        state: "coached",
        stabilityDays: 3,
        retrievability: 0.71,
        reps: 1,
        lapses: 0,
        probeCount: 1,
      },
    ],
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
      lastCompletedAt: Date.now(),
      needsRefresh: false,
      consecutiveErrors: 0,
      backoffUntil: null,
    },
  };
}

test("TodayChatStore persists per-day messages in order, updates blocks, and clears by day", async (t) => {
  const store = openTempStore(t);
  await store.ready();

  const u1 = await store.todayChat.append({
    dayKey: "2026-12-19",
    role: "user",
    text: "Give me something shorter today",
  });
  const a1 = await store.todayChat.append({
    dayKey: "2026-12-19",
    role: "assistant",
    text: "Swapping to a 15-minute challenge.",
    blocks: [
      {
        type: "challenge",
        mode: "updated",
      },
      {
        type: "action-row",
        actions: [{ kind: "another-problem", label: "Try another" }],
      },
    ],
  });
  await store.todayChat.append({
    dayKey: "2026-12-18",
    role: "user",
    text: "Yesterday turn",
  });

  const dec19 = await store.todayChat.listByDay("2026-12-19");
  assert.equal(dec19.length, 2);
  assert.equal(dec19[0].id, u1.id);
  assert.equal(dec19[0].seq, 1);
  assert.equal(dec19[1].id, a1.id);
  assert.equal(dec19[1].seq, 2);
  assert.equal(dec19[1].blocks[0].type, "challenge");

  const dec18 = await store.todayChat.listByDay("2026-12-18");
  assert.equal(dec18.length, 1);
  assert.equal(dec18[0].text, "Yesterday turn");

  await store.todayChat.updateBlocks("2026-12-19", a1.id, [
    {
      type: "preference-proposal",
      proposalId: "p1",
      summary: "Cap sessions at 20 minutes",
      status: "applied",
      maxMinutes: 20,
    },
  ]);
  const updated = await store.todayChat.listByDay("2026-12-19");
  assert.equal(updated[1].blocks[0].type, "preference-proposal");
  if (updated[1].blocks[0].type === "preference-proposal") {
    assert.equal(updated[1].blocks[0].status, "applied");
  }

  await store.todayChat.clearDay("2026-12-19");
  assert.equal((await store.todayChat.listByDay("2026-12-19")).length, 0);
  assert.equal((await store.todayChat.listByDay("2026-12-18")).length, 1);
});

test("normalizeTodayCueOutput strips nulls and drops malformed quickActions", () => {
  const normalized = normalizeTodayCueOutput({
    reply: "Here is a recap of your ratings.",
    override: {
      domainOverride: "graphs-search",
      domainPoolOverride: null,
      slotOverride: null,
      maxMinutes: 20,
      excludeSlug: null,
    },
    proposedPreference: null,
    surfaces: {
      showChallenge: true,
      showRatingSnapshot: "weakest",
      highlightDomains: ["graphs-search", "dynamic-programming"],
      quickActions: [
        {
          kind: "override",
          label: "Practice Graphs",
          prompt: null,
          target: null,
          override: {
            domainOverride: "graphs-search",
            domainPoolOverride: null,
            slotOverride: null,
            maxMinutes: null,
          },
        },
        {
          // Empty prompt should be dropped instead of failing validation
          kind: "prompt",
          label: "Broken prompt",
          prompt: null,
          target: null,
          override: null,
        },
        {
          kind: "navigate",
          label: "Open Progress",
          prompt: null,
          target: "progress",
          override: null,
        },
      ],
    },
  });

  assert.equal(normalized.override?.domainOverride, "graphs-search");
  assert.equal(normalized.override?.maxMinutes, 20);
  assert.equal(normalized.surfaces.showChallenge, true);
  assert.equal(normalized.surfaces.showRatingSnapshot, "weakest");
  assert.equal(normalized.surfaces.quickActions.length, 2);
  assert.equal(normalized.surfaces.quickActions[0].kind, "override");
  assert.equal(normalized.surfaces.quickActions[1].kind, "navigate");
});

test("runTodayCue detects selection spoiler leak and rewrites cleanly", async () => {
  let calls = 0;
  const fakeRuntime = {
    async run(_agent: any, _policy: string, payload: any) {
      calls += 1;
      if (calls === 1) {
        assert.equal(payload.message, "Give me a hint on today's challenge");
        return {
          value: {
            reply: "Try thinking about Dynamic Programming state transitions here.",
            override: null,
            proposedPreference: null,
            surfaces: {
              showChallenge: false,
              showRatingSnapshot: null,
              highlightDomains: null,
              quickActions: null,
            },
          },
        } as any;
      }
      assert.ok(payload.previousDraft);
      return {
        value: {
          reply: "Look closely at the subproblem structure and constraints first.",
          override: null,
          proposedPreference: null,
          surfaces: {
            showChallenge: true,
            showRatingSnapshot: null,
            highlightDomains: null,
            quickActions: null,
          },
        },
      } as any;
    },
  };

  const res = await runTodayCue(
    {
      message: "Give me a hint on today's challenge",
      language: "java",
      choice: { model: "gpt-5.2", effort: "medium" },
      currentIntent: {
        slotIndex: 4,
        slotKind: "growth",
        targetDomain: "dynamic-programming",
        targetFacet: "selection",
        targetDifficultyBand: [1000, 1250],
      },
      currentPreferences: { focusDomains: [], mutedDomains: [] },
      currentProblemSlug: "coin-change",
      ratingsSummary: sampleRatingsSummary(),
      activeMemories: [],
      recentAttempts: [],
      history: [],
    },
    { runtime: fakeRuntime },
  );

  assert.equal(calls, 2);
  assert.equal(res.rewritten, true);
  assert.equal(res.spoilerLeaked, false);
  assert.match(res.reply, /subproblem structure/);
  assert.equal(res.surfaces.showChallenge, true);
});

test("sendTodayChatMessage + resolveTodayChatPreference enforces consent-first preference updates", async (t) => {
  const store = openTempStore(t);
  await store.ready();
  const dayKey = localDayKey(Date.now());

  const fakeRuntime = {
    async run() {
      return {
        value: {
          reply: "I can keep sessions to 20 minutes and focus on Graphs. Apply this below if you want it saved.",
          override: null,
          proposedPreference: {
            summary: "Focus on Graphs & Search and keep sessions <= 20 min",
            focusDomains: ["graphs-search"],
            mutedDomains: null,
            maxMinutes: 20,
            freeTextPreference: "Prefer 20 minute sessions focused on graphs",
          },
          surfaces: {
            showChallenge: false,
            showRatingSnapshot: "weakest",
            highlightDomains: ["graphs-search"],
            quickActions: [
              {
                kind: "navigate",
                label: "Open Progress",
                prompt: null,
                target: "progress",
                override: null,
              },
            ],
          },
        },
      } as any;
    },
  };

  const sent = await sendTodayChatMessage(
    store,
    { dayKey, message: "Keep future sessions under 20 min on graphs", language: "java" },
    { runtime: fakeRuntime, skipPrescriptionSearch: true },
  );

  assert.equal(sent.messages.length, 2);
  const assistant = sent.assistantMessage!;
  const proposal = assistant.blocks.find((b) => b.type === "preference-proposal");
  assert.ok(proposal && proposal.type === "preference-proposal");
  assert.equal(proposal.status, "pending");

  // Preferences must NOT be applied before explicit consent
  const prefsBefore = await store.ratings.getPreferences();
  assert.deepEqual(prefsBefore.focusDomains, []);
  assert.equal(prefsBefore.maxMinutes, undefined);

  const applied = await resolveTodayChatPreference(store, {
    dayKey,
    messageId: assistant.id,
    proposalId: proposal.proposalId,
    decision: "apply",
  });
  const prefsAfter = await store.ratings.getPreferences();
  assert.deepEqual(prefsAfter.focusDomains, ["graphs-search"]);
  assert.equal(prefsAfter.maxMinutes, 20);
  const mems = await store.memory.list();
  assert.ok(mems.some((m) => m.text.includes("Prefer 20 minute sessions focused on graphs")));

  const updatedProposal = applied.messages[1].blocks.find(
    (b) => b.type === "preference-proposal",
  );
  assert.ok(updatedProposal && updatedProposal.type === "preference-proposal");
  assert.equal(updatedProposal.status, "applied");
});

test("an unfinished session keeps its problem, and a failed turn saves nothing", async (t) => {
  const store = openTempStore(t);
  await store.ready();
  const dayKey = localDayKey(Date.now());
  await store.create(
    demoProblem,
    15 * 60_000,
    false,
    Date.now(),
    "java",
  );
  const override = {
    domainOverride: "graphs-search",
    domainPoolOverride: null,
    slotOverride: null,
    maxMinutes: 20,
  };
  const runtime = {
    async run() {
      return {
        value: {
          reply: "I've updated your plan.",
          override: { ...override, excludeSlug: null },
          proposedPreference: null,
          surfaces: {
            showChallenge: true,
            showRatingSnapshot: null,
            highlightDomains: null,
            quickActions: [
              { kind: "override", label: "Graphs", prompt: null, target: null, override },
              { kind: "another-problem", label: "Another", prompt: null, target: null, override: null },
              { kind: "navigate", label: "Progress", prompt: null, target: "progress", override: null },
            ],
          },
        },
      } as any;
    },
  };
  const send = (run: typeof runtime.run) =>
    sendTodayChatMessage(
      store,
      { dayKey, message: "Give me a graph problem", language: "java" },
      { runtime: { run } },
    );

  await assert.rejects(
    send(async () => {
      throw new Error("provider unavailable");
    }),
  );
  assert.deepEqual(await store.todayChat.listByDay(dayKey), []);

  // The learner's message must not survive when saving the reply fails.
  const append = store.todayChat.append.bind(store.todayChat);
  const failing = t.mock.method(
    store.todayChat,
    "append",
    async (input: Parameters<typeof append>[0]) => {
      if (input.role === "assistant") throw new Error("disk full");
      return append(input);
    },
  );
  await assert.rejects(send(runtime.run), /disk full/);
  assert.equal(failing.mock.callCount(), 2);
  failing.mock.restore();
  assert.deepEqual(await store.todayChat.listByDay(dayKey), []);

  const sent = await send(runtime.run);
  assert.deepEqual(sent.messages.map((m) => m.role), ["user", "assistant"]);
  const reply = sent.assistantMessage!;
  assert.match(reply.text, /unfinished session/);
  assert.equal(reply.meta?.overrideApplied, undefined);
  assert.equal(sent.prescriptionStatus, undefined);
  const challenge = reply.blocks.find((b) => b.type === "challenge");
  assert.ok(challenge?.type === "challenge" && challenge.mode === "current");
  const row = reply.blocks.find((b) => b.type === "action-row");
  assert.ok(row?.type === "action-row");
  assert.deepEqual(row.actions.map((a) => a.kind), ["navigate"]);
});

test("openTodayChat generates an idempotent opening turn, strips override/preference, and enforces anti-spoiler", async (t) => {
  const store = openTempStore(t);
  await store.ready();
  const dayKey = localDayKey(Date.now());

  let calls = 0;
  const fakeRuntime = {
    async run(_agent: any, policy: string, payload: any) {
      calls += 1;
      assert.equal(payload.mode, "opening");
      assert.equal(payload.timeOfDay, "morning");
      assert.match(policy, /OPENING TURN RULES/);
      return {
        value: {
          reply: "Good morning! Let's calibrate your skills with a quick timed session today.",
          override: {
            domainOverride: "graphs-search",
            domainPoolOverride: null,
            slotOverride: null,
            maxMinutes: 20,
            excludeSlug: null,
          },
          proposedPreference: {
            summary: "Should be stripped on opening",
            focusDomains: ["graphs-search"],
            mutedDomains: null,
            maxMinutes: 20,
            freeTextPreference: null,
          },
          surfaces: {
            showChallenge: true,
            showRatingSnapshot: "overview",
            highlightDomains: ["graphs-search"],
            quickActions: [
              {
                kind: "override",
                label: "15 min or less",
                prompt: null,
                target: null,
                override: {
                  domainOverride: null,
                  domainPoolOverride: null,
                  slotOverride: null,
                  maxMinutes: 15,
                },
              },
            ],
          },
        },
      } as any;
    },
  };

  // Concurrent calls must deduplicate to a single runtime invocation and one persisted row.
  const [first, second] = await Promise.all([
    openTodayChat(store, { dayKey, language: "java", timeOfDay: "morning" }, { runtime: fakeRuntime }),
    openTodayChat(store, { dayKey, language: "java", timeOfDay: "morning" }, { runtime: fakeRuntime }),
  ]);
  assert.equal(calls, 1);
  assert.equal(first.messages.length, 1);
  assert.equal(second.messages.length, 1);
  const openingMsg = first.messages[0];
  assert.equal(openingMsg.role, "assistant");
  assert.equal(openingMsg.meta?.opening, true);
  assert.match(openingMsg.text, /Good morning/);
  assert.equal(openingMsg.blocks.some((b) => b.type === "challenge"), true);
  assert.equal(openingMsg.blocks.some((b) => b.type === "rating-snapshot"), true);
  assert.equal(openingMsg.blocks.some((b) => b.type === "action-row"), true);
  assert.equal(openingMsg.blocks.some((b) => b.type === "preference-proposal"), false);

  // Subsequent call on the same day returns persisted opening without calling runtime again.
  const third = await openTodayChat(store, { dayKey, language: "java" }, { runtime: fakeRuntime });
  assert.equal(calls, 1);
  assert.equal(third.messages.length, 1);
});

test("TodayView renders Cue chat mode and Classic mode with section toggle", () => {
  const rxStatus: PrescriptionStatus = {
    prescription: {
      id: "11111111-1111-4111-8111-111111111111",
      language: "java",
      title: "Clone Graph",
      slug: "clone-graph",
      difficulty: "Medium",
      minutes: 25,
      kind: "new-challenge",
      intent: {
        slotIndex: 0,
        slotKind: "growth",
        targetDomain: "graphs-search",
        targetFacet: "implementation",
        targetDifficultyBand: [1000, 1250],
      },
      reason: "Great fit for graph traversal practice.",
      evidence: [],
      model: "gpt-5.2",
      effort: "medium",
      createdAt: 1797600000000,
      contextKey: "ctx",
      skippedSlugs: [],
    },
  };
  const controller = {
    status: rxStatus,
    setStatus: () => {},
    error: "",
    busy: false,
    start: async () => {},
  };
  const ratings = sampleRatingsDto();
  const baseProps = {
    now: 1797600000000,
    state: { ratings, followups: [], attempts: [] },
    language: "java" as const,
    prescription: controller,
    connection: {
      ...initialBridgeState(),
      kind: "ready" as const,
      isSignedIn: true,
      bridgeReachable: true,
    },
    agentStatus: { signedIn: true },
    busy: false,
    completedCount: 3,
    onOpen: () => {},
    onChoosePrescribed: () => {},
    onOpenDemo: () => {},
    onManageConnections: () => {},
    onBridgeAction: () => {},
    onViewProgress: () => {},
    onRetryDrain: async () => {},
  };

  const openingMessages = [
    {
      id: "open-1",
      dayKey: "2026-12-22",
      seq: 1,
      role: "assistant" as const,
      text: "Good morning — ready to sharpen your graph traversal intuition today?",
      blocks: [
        {
          type: "challenge" as const,
          mode: "current" as const,
          snapshot: {
            id: "11111111-1111-4111-8111-111111111111",
            title: "Clone Graph",
            slug: "clone-graph",
            difficulty: "Medium",
            minutes: 25,
            kind: "new-challenge" as const,
          },
        },
        {
          type: "action-row" as const,
          actions: [
            { kind: "override" as const, label: "15 min or less", override: { maxMinutes: 15 } },
            { kind: "prompt" as const, label: "How am I doing?", prompt: "How am I doing?" },
          ],
        },
      ],
      createdAt: 1797600000000,
      meta: { opening: true },
    },
  ];

  // Signed-in fresh chat (no messages yet) shows the calm opening loader without duplicating a static card.
  const loadingCueHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        ToastProvider,
        null,
        createElement(TodayView, { ...baseProps, initialMode: "cue" }),
      ),
    ),
  );
  assert.match(loadingCueHtml, /Cue view mode/);
  assert.match(loadingCueHtml, /Putting together your plan for today/);
  assert.doesNotMatch(loadingCueHtml, /today-chat-speaker/);

  // Persisted opening turn renders Cue's greeting and inline blocks once.
  const cueHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        ToastProvider,
        null,
        createElement(TodayView, {
          ...baseProps,
          initialMode: "cue",
          initialMessages: openingMessages,
        }),
      ),
    ),
  );
  assert.match(cueHtml, /Cue view mode/);
  assert.match(cueHtml, /Good morning — ready to sharpen/);
  assert.match(cueHtml, /today-chat-page/);
  assert.match(cueHtml, /today-chat-shell/);
  assert.match(cueHtml, /data-tour="today-challenge"/);
  assert.match(cueHtml, /Clone Graph/);
  assert.match(cueHtml, /Prepare session/);
  assert.match(cueHtml, /15 min or less/);
  assert.match(cueHtml, /How am I doing\?/);
  assert.match(cueHtml, /Chat with Cue/);
  assert.doesNotMatch(cueHtml, /today-chat-speaker/);
  assert.doesNotMatch(cueHtml, /aria-label="Send message"/);

  // Unsigned-in state renders the time-of-day fallback greeting and setup card.
  const unsignedHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        ToastProvider,
        null,
        createElement(TodayView, {
          ...baseProps,
          initialMode: "cue",
          agentStatus: { signedIn: false },
          prescription: {
            ...controller,
            status: { prescription: undefined },
          },
        }),
      ),
    ),
  );
  assert.match(unsignedHtml, /Configure an AI provider|configure an AI provider/i);

  const classicHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        ToastProvider,
        null,
        createElement(TodayView, { ...baseProps, mode: "classic" }),
      ),
    ),
  );
  assert.doesNotMatch(classicHtml, /today-chat-page/);
  assert.match(classicHtml, /today-grid/);
  assert.match(classicHtml, /Clone Graph/);
  assert.match(classicHtml, /assessments finished/);

  const settingsHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ProfileSettings, {
        language: "java",
        profileName: "Default",
        todayMode: "cue",
        onTodayModeChange: () => {},
        onLanguageChange: async () => {},
      }),
    ),
  );
  assert.match(settingsHtml, /Cue page/);
  assert.match(settingsHtml, /Cue page layout/);
  assert.match(settingsHtml, /Cue chat/);
  assert.match(settingsHtml, /Classic dashboard/);
});

test("Today chat inline blocks render rating snapshots, preference proposals, setup blocker, and action row", () => {
  const ratings = sampleRatingsDto();
  const blocksHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(
        "div",
        null,
        createElement(TodayRatingSnapshotBlock, {
          focus: "weakest",
          highlightDomains: ["dynamic-programming"],
          ratings,
          completedCount: 6,
          answeredReflections: 4,
          recentAttempts: [],
          disabled: false,
          onOverride: async () => {},
          onOpen: () => {},
          onViewProgress: () => {},
          onRetryDrain: async () => {},
        }),
        createElement(TodayRatingSnapshotBlock, {
          focus: "recall",
          ratings,
          completedCount: 6,
          answeredReflections: 4,
          recentAttempts: [],
          disabled: false,
          onOverride: async () => {},
          onOpen: () => {},
          onViewProgress: () => {},
          onRetryDrain: async () => {},
        }),
        createElement(TodayPreferenceProposalBlock, {
          block: {
            type: "preference-proposal",
            proposalId: "prop-1",
            summary: "Focus on Dynamic Programming",
            status: "pending",
            focusDomains: ["dynamic-programming"],
            maxMinutes: 25,
          },
          busy: false,
          onResolve: async () => {},
        }),
        createElement(TodayActionRowBlock, {
          actions: [
            { kind: "another-problem", label: "Another problem" },
            { kind: "navigate", label: "View Progress", target: "progress" },
          ],
          disabled: false,
          onAction: () => {},
        }),
        createElement(TodaySetupBlockerBlock, {
          bridgeConnection: initialBridgeState(),
          agentSignedIn: false,
          disabled: false,
          onOpenDemo: () => {},
          onConnect: () => {},
        }),
      ),
    ),
  );

  assert.match(blocksHtml, /Dynamic Programming/);
  assert.match(blocksHtml, /Rusty/);
  assert.match(blocksHtml, /Grid BFS/);
  assert.match(blocksHtml, /Apply preference/);
  assert.match(blocksHtml, /Dismiss/);
  assert.match(blocksHtml, /Another problem/);
  assert.match(blocksHtml, /Try demo exercise/);
});

test("AI chat policies forbid unprompted emojis", () => {
  const policies: Array<[string, string]> = [
    ["today-cue opening", buildTodayCuePolicy({ mode: "opening" })],
    ["today-cue reply", buildTodayCuePolicy({ mode: "reply" })],
    ["reflection java", reflectionPolicyFor("java")],
    ["reflection python", reflectionPolicyFor("python")],
    ["focused-coach", buildFocusedCoachPolicy("java")],
    ["prescription-steerer", buildPrescriptionSteererPolicy()],
    ["reference-help java", buildReferencePolicy(getReferenceProvider("java"))],
    ["javaReferencePolicy", javaReferencePolicy],
    ["cppReferencePolicy", cppReferencePolicy],
    ["prescription planner", prescriptionPolicyFor("java")],
    ["debrief synthesizer", buildDebriefPolicy("java")],
  ];
  for (const [name, policy] of policies) {
    assert.ok(
      policy.includes(NO_UNPROMPTED_EMOJIS_RULE),
      `${name} should include NO_UNPROMPTED_EMOJIS_RULE`,
    );
  }
});

test("TodayChallengeBlock renders CueThinkingActivity while prescriber is running", () => {
  const startedAt = Date.now() - 3500;
  const html = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(TodayChallengeBlock, {
        isLive: true,
        controller: {
          status: {
            job: {
              id: "job-1",
              state: "running",
              stage: "Checking LeetCode access and Java starter",
              startedAt,
              steps: [
                {
                  id: "s1",
                  kind: "stage",
                  label: "Checking your skill profile",
                  state: "complete",
                  startedAt,
                  endedAt: startedAt + 600,
                },
                {
                  id: "s2",
                  kind: "tool",
                  label: "Checking LeetCode access and Java starter",
                  state: "running",
                  startedAt: startedAt + 600,
                },
              ],
              requests: [],
            },
          },
          setStatus: () => {},
          error: "",
          busy: true,
          start: async () => {},
        },
        language: "java",
        ready: true,
        disabled: false,
        tourTarget: true,
        onOpen: () => {},
        onChoose: () => {},
        onOpenDemo: () => {},
        onConnect: () => {},
      }),
    ),
  );
  assert.match(html, /cue-thinking/);
  assert.match(html, /Checking LeetCode access and Java starter/);
  assert.match(html, /2 steps/);
  assert.match(html, /data-tour="today-challenge"/);
  assert.doesNotMatch(html, /today-chat-challenge-card/);
  assert.doesNotMatch(html, /Choosing your next challenge/);
  assert.doesNotMatch(html, /Matching your skill profile/);
});
