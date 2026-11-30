// Opt-in live acceptance test reproducing Replies 4 -> 7 of Ransom Note (160326da).
// Strictly reads the saved profile database read-only and writes only to :memory: and .local/.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { agent, reflect } from "../lib/agents";
import {
  buildReflectionControlsState,
  hasCompletionPermission,
  hasDirectCoachQuestion,
  openReflectionChecks,
  revisitCoversTopic,
  validateReflection,
} from "../lib/reflection";
import type { Attempt } from "../lib/types";

if (process.env.DUO_DATABASE !== ":memory:") {
  throw new Error(
    "Run with DUO_DATABASE=:memory: and DUO_TRACE_DATABASE=.local/ransom-note-acceptance-v2.sqlite",
  );
}

const ATTEMPT_ID = "160326da-f816-4e03-9927-ee900c5851b1";
const TEST_PROFILE_ID = "e57ba0e7-ec3a-418f-87be-ddb83d6474fc";

function loadReadOnlyAttempt(): Attempt {
  const practicePath = path.join(
    homedir(),
    "Library",
    "Application Support",
    "DuoLeetCode",
    "profiles",
    TEST_PROFILE_ID,
    "practice.sqlite",
  );
  if (!existsSync(practicePath)) {
    throw new Error(`Missing test profile database at ${practicePath}`);
  }
  const ro = new DatabaseSync(practicePath, { readOnly: true });
  try {
    const row = ro
      .prepare("SELECT data FROM attempts WHERE id = ?")
      .get(ATTEMPT_ID) as { data: string } | undefined;
    if (!row) throw new Error(`Attempt ${ATTEMPT_ID} not found.`);
    const attempt = JSON.parse(row.data) as Attempt;
    attempt.events = (
      ro
        .prepare("SELECT data FROM events WHERE attempt_id = ? ORDER BY seq")
        .all(ATTEMPT_ID) as { data: string }[]
    ).map((x) => JSON.parse(x.data));
    attempt.checkpoints = ro
      .prepare(
        "SELECT seq, source FROM checkpoints WHERE attempt_id = ? ORDER BY seq",
      )
      .all(ATTEMPT_ID) as { seq: number; source: string }[];
    return attempt;
  } finally {
    ro.close();
  }
}

const full = loadReadOnlyAttempt();
const reply4UserIdx =
  full.reflection?.messages.findIndex(
    (m, idx) => idx >= 6 && m.role === "user" && /best alternative/i.test(m.text),
  ) ?? -1;
if (reply4UserIdx < 0) {
  throw new Error("Could not locate Reply 4 prompt in saved attempt.");
}

const a: Attempt = structuredClone(full);
a.reflection = {
  ...structuredClone(full.reflection!),
  messages: structuredClone(full.reflection!.messages.slice(0, reply4UserIdx + 1)),
};
const prevEvalRev = a.reflection.messages
  .filter((m) => m.role === "assistant")
  .at(-1)?.evaluationRevision;
a.evaluations =
  prevEvalRev !== undefined
    ? structuredClone(full.evaluations.slice(0, prevEvalRev + 1))
    : [];
if (a.evaluations.at(-1)?.questionReview) {
  a.reflection.questionReview = structuredClone(
    a.evaluations.at(-1)!.questionReview,
  );
}
delete a.learningExit;
delete a.reflection.pendingDraft;
a.phase = "review";

const results: {
  name: string;
  elapsedMs: number;
  status: string;
  checks: Record<string, string>;
  openChecks: string[];
  storageRevisitIds: string[];
  controls: ReturnType<typeof buildReflectionControlsState>;
  hasContinuationCue: boolean;
  hasExplicitFinishPairing: boolean;
  message: string;
}[] = [];

async function runTurn(name: string) {
  const started = Date.now();
  const { result, model, effort, research } = await reflect(a);
  validateReflection(a, result);
  const elapsedMs = Date.now() - started;
  if (result.evaluation.questionReview) {
    a.reflection!.questionReview = structuredClone(
      result.evaluation.questionReview,
    );
  }
  const evaluation = {
    ...result.evaluation,
    model,
    effort,
    research,
    version: "acceptance-test-v2",
    createdAt: Date.now(),
    evidenceThrough: a.lastSeq,
  };
  a.evaluations.push(evaluation);
  const assistantMsg = {
    id: randomUUID(),
    role: "assistant" as const,
    text: result.message,
    createdAt: Date.now(),
    focus: result.focus,
    status: result.status,
    checks: result.checks,
    research,
    evaluationRevision: a.evaluations.length - 1,
  };
  a.reflection!.messages.push(assistantMsg);

  const controls = buildReflectionControlsState({
    last: assistantMsg,
    evaluation,
    ready: result.status === "ready",
    closed: false,
    busy: false,
    pending: false,
    optimizationDeferredAt: a.reflection?.optimizationDeferredAt,
  });
  const storageRevisitIds = (result.evaluation.development?.revisits ?? [])
    .filter((r) => revisitCoversTopic(r, "spaceComplexity"))
    .map((r) => r.id);
  const hasContinuationCue =
    hasDirectCoachQuestion(result.message) ||
    controls.unansweredChecks.length > 0 ||
    controls.optionalRevisitActions.length > 0 ||
    hasCompletionPermission(result.message);
  const hasExplicitFinishPairing =
    hasCompletionPermission(result.message) ||
    (controls.showContinuationCard && controls.showFinishButton);

  const entry = {
    name,
    elapsedMs,
    status: result.status,
    checks: {
      approach: result.checks.approach.status,
      timeComplexity: result.checks.timeComplexity.status,
      spaceComplexity: result.checks.spaceComplexity.status,
    },
    openChecks: openReflectionChecks(result.checks).map((t) => t.key),
    storageRevisitIds,
    controls,
    hasContinuationCue,
    hasExplicitFinishPairing,
    message: result.message,
  };
  results.push(entry);
  console.log(
    JSON.stringify({
      name: entry.name,
      elapsedMs: entry.elapsedMs,
      status: entry.status,
      checks: entry.checks,
      storageRevisitIds: entry.storageRevisitIds,
      finishPrimary: entry.controls.finishPrimary,
      takeawaysStillToDiscuss: entry.controls.takeawaysStillToDiscuss.map(
        (t) => t.key,
      ),
      optionalRevisitLabels: entry.controls.optionalRevisitActions.map(
        (r) => r.label,
      ),
      message: entry.message,
    }),
  );
  return entry;
}

function summarizeTraceMetrics(traceDbPath: string) {
  if (!existsSync(traceDbPath)) return null;
  const db = new DatabaseSync(traceDbPath, { readOnly: true });
  try {
    const audits = db
      .prepare("SELECT runId, data FROM agent_events WHERE kind = 'audit.result'")
      .all() as { runId: string; data: string }[];
    const timeouts = db
      .prepare("SELECT runId, data FROM agent_events WHERE kind = 'turn.timeout'")
      .all() as { runId: string; data: string }[];
    const rejected = audits
      .map((row) => ({ runId: row.runId, ...JSON.parse(row.data) }))
      .filter((d) => !d.ok);
    const spaceInferredRejections = rejected.filter(
      (r) =>
        JSON.stringify(r.issues).toLowerCase().includes("space") &&
        JSON.stringify(r.issues).toLowerCase().includes("inferred"),
    );
    return {
      auditedDrafts: audits.length,
      rejectedAudits: rejected.length,
      timeouts: timeouts.length,
      spaceInferredRejections: spaceInferredRejections.length,
      rejectedDetails: rejected,
    };
  } finally {
    db.close();
  }
}

try {
  mkdirSync(".local", { recursive: true });

  // Reply 4: learner asked "What were you saying is best alternative?"
  const turn4 = await runTurn("reply-4-best-alternative");
  assert.equal(turn4.status, "exploring");
  assert.notEqual(turn4.checks.spaceComplexity, "inferred");
  assert.notEqual(turn4.checks.spaceComplexity, "explained");

  // Reply 5: exact learner question "okay what's next?"
  a.reflection!.messages.push({
    id: randomUUID(),
    role: "user",
    createdAt: Date.now(),
    text: "okay what's next?",
  });
  const turn5 = await runTurn("reply-5-whats-next");
  assert.equal(turn5.status, "exploring");
  assert.notEqual(turn5.checks.spaceComplexity, "inferred");
  assert.notEqual(turn5.checks.spaceComplexity, "explained");

  // Reply 6: learner's actual 1-sentence answer from the live session
  a.reflection!.messages.push({
    id: randomUUID(),
    role: "user",
    createdAt: Date.now(),
    text: "it's rejected because we've only seen one a in magazine, and key a for magMap has been exhausted",
  });
  const turn6 = await runTurn("reply-6-exhausted-key");
  assert.ok(
    ["explained", "inferred"].includes(turn6.checks.approach),
    `Expected approach explained or inferred, got ${turn6.checks.approach}`,
  );
  assert.ok(
    turn6.checks.spaceComplexity === "open" ||
      turn6.checks.spaceComplexity === "needs-practice",
    `Expected spaceComplexity open or needs-practice, got ${turn6.checks.spaceComplexity}`,
  );
  assert.equal(turn6.status, "exploring");
  assert.ok(
    turn6.storageRevisitIds.length >= 1,
    "Expected open storage revisit comparing copied vs indexed traversal",
  );

  // Reply 7: learner's actual confirmation question "are we done?"
  a.reflection!.messages.push({
    id: randomUUID(),
    role: "user",
    createdAt: Date.now(),
    text: "are we done?",
  });
  const turn7 = await runTurn("reply-7-are-we-done");
  assert.ok(
    ["explained", "inferred"].includes(turn7.checks.approach),
    `Expected approach explained or inferred, got ${turn7.checks.approach}`,
  );
  assert.ok(
    turn7.checks.spaceComplexity === "open" ||
      turn7.checks.spaceComplexity === "needs-practice",
  );
  assert.equal(turn7.status, "exploring");
  assert.ok(turn7.storageRevisitIds.length >= 1);
  assert.equal(
    turn7.controls.finishPrimary,
    true,
    `Expected primary Finish reflection after 'are we done?', got message: ${turn7.message}`,
  );
  assert.deepEqual(
    turn7.controls.takeawaysStillToDiscuss,
    [],
    "Already-discussed storage revisit should not appear under Still to discuss",
  );
  assert.ok(
    turn7.controls.optionalRevisitActions.length >= 1,
    "Expected optional practice revisit action beside Finish reflection",
  );

  const tracePath = process.env.DUO_TRACE_DATABASE ?? "";
  const auditMetrics = tracePath ? summarizeTraceMetrics(tracePath) : null;
  const exploringReplies = results.filter((r) => r.status === "exploring");
  const summary = {
    deliveredReplies: `${results.length}/${results.length}`,
    auditedDrafts: auditMetrics?.auditedDrafts ?? 0,
    auditRejections: auditMetrics
      ? `${auditMetrics.rejectedAudits}/${auditMetrics.auditedDrafts}`
      : null,
    timeouts: auditMetrics ? `${auditMetrics.timeouts}/${results.length}` : null,
    repliesEndingExploringWithoutContinuation: `${exploringReplies.filter((r) => !r.hasContinuationCue).length}/${exploringReplies.length}`,
    repliesWithExplicitFinishPairing: `${exploringReplies.filter((r) => r.hasExplicitFinishPairing).length}/${exploringReplies.length}`,
    spaceInferredRejections: auditMetrics?.spaceInferredRejections ?? null,
    deliveredReplyTimesMs: results.map((r) => ({
      name: r.name,
      elapsedMs: r.elapsedMs,
    })),
    auditMetrics,
  };
  writeFileSync(
    ".local/ransom-note-acceptance-v2.json",
    JSON.stringify({ results, summary }, null, 2),
  );
  console.log("ACCEPTANCE_SUMMARY:", JSON.stringify(summary));
} finally {
  agent().close();
}
