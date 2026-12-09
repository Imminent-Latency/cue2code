import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_TOAST_DURATION_MS,
  OverlayToast,
  TOAST_RING_CIRCUMFERENCE,
  ToastDeck,
  ToastStack,
  toastRingDashOffset,
  type ToastDeckItem,
} from "../components/overlay-toast";
import {
  getAocConnectionAlert,
  getAocConnectionPendingStatus,
  getConnectionAlert,
  getConnectionPendingStatus,
  getResumeAttemptBlocker,
  getStartProblemBlocker,
  readCachedAgentStatus,
  readCachedBridgeConnection,
  SESSION_CACHE_TTL_MS,
  writeCachedAgentStatus,
  writeCachedBridgeConnection,
} from "../lib/connection-alerts";
import {
  resolveToastPriority,
  sortToastQueue,
  stepToastIndex,
  visibleCollapsedSlice,
  type ToastQueueItem,
} from "../lib/toast-queue";
import { initialBridgeState, type BridgeConnection } from "../lib/leetcode-bridge";
import { initialAocConnection, type AocConnection } from "../lib/aoc-bridge";

test("toastRingDashOffset depletes smoothly from 0 to circumference with 15s default duration", () => {
  assert.equal(DEFAULT_TOAST_DURATION_MS, 15_000);
  assert.equal(toastRingDashOffset(1), 0);
  assert.equal(
    toastRingDashOffset(0.5),
    Number((TOAST_RING_CIRCUMFERENCE * 0.5).toFixed(2)),
  );
  assert.equal(toastRingDashOffset(0), Number(TOAST_RING_CIRCUMFERENCE.toFixed(2)));
  assert.equal(toastRingDashOffset(1.5), 0);
  assert.equal(
    toastRingDashOffset(-0.2),
    Number(TOAST_RING_CIRCUMFERENCE.toFixed(2)),
  );
});

test("OverlayToast renders floating status/alert variants with circular progress ring", () => {
  const successHtml = renderToStaticMarkup(
    createElement(ToastStack, {
      children: createElement(OverlayToast, {
        variant: "success",
        dismissLabel: "Dismiss notification",
        onDismiss: () => {},
        children: "Accepted. Attempt saved.",
      }),
    }),
  );
  assert.match(successHtml, /class="toast-stack"/);
  assert.match(successHtml, /class="overlay-toast is-success"/);
  assert.match(successHtml, /role="status"/);
  assert.match(successHtml, /aria-label="Dismiss notification"/);
  assert.match(successHtml, /class="overlay-toast-ring-progress"/);
  assert.match(
    successHtml,
    new RegExp(`stroke-dasharray="${TOAST_RING_CIRCUMFERENCE}"`),
  );
  assert.match(successHtml, /stroke-dashoffset="0"/);
  assert.match(successHtml, /Accepted\. Attempt saved\./);

  const errorHtml = renderToStaticMarkup(
    createElement(OverlayToast, {
      variant: "error",
      dismissLabel: "Dismiss error",
      onDismiss: () => {},
      children: "Request failed.",
    }),
  );
  assert.match(errorHtml, /class="overlay-toast is-error"/);
  assert.match(errorHtml, /role="alert"/);
  assert.match(errorHtml, /aria-label="Dismiss error"/);
  assert.match(errorHtml, /Request failed\./);
});

test("workspace wires unified ToastProvider and replaces all inline banners with persistent managed toasts", () => {
  const pageSource = readFileSync("app/page.tsx", "utf8");
  assert.match(pageSource, /<ToastProvider>/);

  const wsSource = readFileSync("components/workspace.tsx", "utf8");
  assert.match(wsSource, /useManagedToast\(\s*"workspace-error"/);
  assert.match(
    wsSource,
    /useManagedToast\(\s*"workspace-connection"[\s\S]*variant:\s*"error"[\s\S]*durationMs:\s*null/,
  );
  assert.match(
    wsSource,
    /useManagedToast\(\s*"aoc-connection-alert"[\s\S]*variant:\s*"error"[\s\S]*durationMs:\s*null/,
  );
  assert.match(
    wsSource,
    /useManagedToast\(\s*"workspace-cpp-bridge"[\s\S]*variant:\s*"error"[\s\S]*durationMs:\s*null/,
  );
  assert.match(
    wsSource,
    /useManagedToast\(\s*"workspace-other-tab"[\s\S]*variant:\s*"warning"[\s\S]*durationMs:\s*null/,
  );
  assert.match(
    wsSource,
    /useManagedToast\(\s*"workspace-sandbox"[\s\S]*variant:\s*"warning"[\s\S]*durationMs:\s*null/,
  );
  assert.match(
    wsSource,
    /useManagedToast\(\s*"workspace-connection-pending"[\s\S]*variant:\s*"info"[\s\S]*durationMs:\s*null/,
  );
  assert.match(
    wsSource,
    /useManagedToast\(\s*"aoc-connection-pending"[\s\S]*variant:\s*"info"[\s\S]*durationMs:\s*null/,
  );
  assert.match(wsSource, /useManagedToast\(\s*"workspace-notice"[\s\S]*variant:\s*"success"/);
  assert.doesNotMatch(
    wsSource,
    /className="status-dot|className="nav-dot|className="pulse"/,
  );
  assert.doesNotMatch(wsSource, /className="banner/);

  // Ensure inline connection/error/status banners are removed across migrated components.
  for (const file of [
    "components/aoc-workbench.tsx",
    "components/aoc-view.tsx",
    "components/problem-catalog.tsx",
    "components/welcome-onboarding.tsx",
    "components/usage-diagnostics.tsx",
    "components/agent-diagnostics.tsx",
    "components/review-flags.tsx",
    "components/evals-view.tsx",
    "components/evals-trace-viewer.tsx",
    "components/skill-profile.tsx",
  ]) {
    const src = readFileSync(file, "utf8");
    assert.doesNotMatch(
      src,
      /className="(?:banner(?:\s+[^"]*)?|aoc-bridge-callout|aoc-status-strip|aoc-workbench-alerts|eval-error-banner|rating-retry-banner|onboarding-feedback)"/,
      `Expected no inline banner element in ${file}`,
    );
  }
});

test("OverlayToast renders persistent warning and undismissible startup info variants without auto-dismiss ring", () => {
  const persistentHtml = renderToStaticMarkup(
    createElement(OverlayToast, {
      variant: "warning",
      durationMs: null,
      dismissLabel: "Dismiss connection notice",
      onDismiss: () => {},
      children: [
        createElement("span", { key: "msg" }, "LeetCode is signed out. "),
        createElement(
          "button",
          { key: "link", type: "button", className: "overlay-toast-link" },
          "Fix in Settings → Connections",
        ),
      ],
    }),
  );
  assert.match(persistentHtml, /class="overlay-toast is-warning"/);
  assert.match(persistentHtml, /role="alert"/);
  assert.match(persistentHtml, /class="overlay-toast-dismiss is-static"/);
  assert.doesNotMatch(persistentHtml, /overlay-toast-ring/);
  assert.match(persistentHtml, /class="overlay-toast-link"/);
  assert.match(persistentHtml, /Fix in Settings → Connections/);

  const startupHtml = renderToStaticMarkup(
    createElement(OverlayToast, {
      variant: "info",
      durationMs: null,
      children: "Loading Java runtime…",
    }),
  );
  assert.match(startupHtml, /class="overlay-toast is-info is-undismissible"/);
  assert.match(startupHtml, /role="status"/);
  assert.doesNotMatch(startupHtml, /overlay-toast-dismiss/);
  assert.doesNotMatch(startupHtml, /overlay-toast-ring/);
  assert.match(startupHtml, /Loading Java runtime…/);
});

test("getConnectionAlert suppresses checking/loading states and summarizes broken connections", () => {
  const makeBridge = (
    overrides: Partial<BridgeConnection>,
  ): BridgeConnection => ({
    ...initialBridgeState(1000),
    ...overrides,
  });

  // Checking/loading states should not emit an alert yet.
  assert.equal(
    getConnectionAlert({
      connection: makeBridge({ kind: "checking" }),
      agentStatus: undefined,
      language: "java",
      javaStatus: "Warming Java…",
      cppStatus: "Not loaded",
    }),
    null,
  );

  // Ready state returns null.
  assert.equal(
    getConnectionAlert({
      connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
      agentStatus: { signedIn: true },
      language: "java",
      javaStatus: "Java ready",
      cppStatus: "C++23 ready",
    }),
    null,
  );

  // Single bridge issues map clearly.
  for (const kind of ["signed-out", "extension-missing", "permissions-missing"] as const) {
    const alert = getConnectionAlert({
      connection: makeBridge({ kind }),
      agentStatus: { signedIn: true },
      language: "java",
      javaStatus: "Java ready",
      cppStatus: "Not loaded",
    });
    assert.ok(alert);
    assert.equal(alert.target, "connections");
    assert.equal(alert.linkLabel, "Fix in Settings → Connections");
    assert.equal(alert.issues.length, 1);
  }

  // Outdated bridge on C++23 triggers upgrade alert.
  const cppBridgeAlert = getConnectionAlert({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.6" }),
    agentStatus: { signedIn: true },
    language: "cpp",
    javaStatus: "Not loaded",
    cppStatus: "C++23 ready",
  });
  assert.match(cppBridgeAlert?.message ?? "", /C\+\+23/);

  // Multi-issue aggregation (missing AI + failed Java + signed-out LeetCode).
  const multi = getConnectionAlert({
    connection: makeBridge({ kind: "signed-out" }),
    agentStatus: { signedIn: false },
    language: "java",
    javaStatus: "Java unavailable",
    cppStatus: "Not loaded",
  });
  assert.ok(multi);
  assert.equal(multi.issues.length, 3);
  assert.match(multi.message, /Connection issues:/);
  assert.match(multi.message, /LeetCode is signed out/);
  assert.match(multi.message, /No AI runtime is connected/);
  assert.match(multi.message, /Java engine failed to load/);

  // C++ toolchain failure only fires when C++23 is active language.
  const cppFailWhileJava = getConnectionAlert({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "java",
    javaStatus: "Java ready",
    cppStatus: "C++23 unavailable",
  });
  assert.equal(cppFailWhileJava, null);

  const cppFailWhileCpp = getConnectionAlert({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "cpp",
    javaStatus: "Not loaded",
    cppStatus: "C++23 unavailable",
  });
  assert.match(cppFailWhileCpp?.message ?? "", /clangd/);
});

test("getConnectionPendingStatus tracks establishing and warming states until ready or failed", () => {
  const makeBridge = (
    overrides: Partial<BridgeConnection>,
  ): BridgeConnection => ({
    ...initialBridgeState(1000),
    ...overrides,
  });

  // Initial startup combines bridge, AI runtime, and Java warmup.
  const allPending = getConnectionPendingStatus({
    connection: makeBridge({ kind: "checking" }),
    agentStatus: undefined,
    language: "java",
    javaStatus: "Warming Java…",
    cppStatus: "Not loaded",
  });
  assert.ok(allPending);
  assert.equal(allPending.items.length, 3);
  assert.equal(
    allPending.message,
    "Connecting to LeetCode… · Checking AI runtime… · Warming Java…",
  );

  // Partial completion keeps only remaining Java status.
  const javaLoadingOnly = getConnectionPendingStatus({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true }),
    agentStatus: { signedIn: true },
    language: "java",
    javaStatus: "Loading Java runtime…",
    cppStatus: "Not loaded",
  });
  assert.ok(javaLoadingOnly);
  assert.deepEqual(javaLoadingOnly.items, ["Loading Java runtime…"]);

  // Once ready, both pending and alert return null.
  const readyInput = {
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "java" as const,
    javaStatus: "Java ready",
    cppStatus: "Not loaded",
  };
  assert.equal(getConnectionPendingStatus(readyInput), null);
  assert.equal(getConnectionAlert(readyInput), null);

  // On Java failure/timeout, pending clears and alert surfaces.
  const failedJava = {
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "java" as const,
    javaStatus: "Java request timed out",
    cppStatus: "Not loaded",
  };
  assert.equal(getConnectionPendingStatus(failedJava), null);
  assert.match(getConnectionAlert(failedJava)?.message ?? "", /Java engine/);

  // C++23 startup transitions cleanly from warming to failed alert.
  const cppWarming = {
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "cpp" as const,
    javaStatus: "Not loaded",
    cppStatus: "Warming C++23…",
  };
  assert.equal(getConnectionPendingStatus(cppWarming)?.message, "Warming C++23…");
  assert.equal(getConnectionAlert(cppWarming), null);

  const cppFailed = { ...cppWarming, cppStatus: "C++23 unavailable" };
  assert.equal(getConnectionPendingStatus(cppFailed), null);
  assert.match(getConnectionAlert(cppFailed)?.message ?? "", /clangd/);
});

test("sessionStorage stale-while-revalidate helpers cache non-checking status with TTL", () => {
  const map = new Map<string, string>();
  const storage = {
    getItem: (k: string) => map.get(k) ?? null,
    setItem: (k: string, v: string) => {
      map.set(k, v);
    },
  };
  const t0 = 1_000_000;

  // "checking" must never be cached.
  writeCachedBridgeConnection(initialBridgeState(t0), storage, t0);
  assert.equal(readCachedBridgeConnection(storage, t0), null);

  const readyBridge: BridgeConnection = {
    ...initialBridgeState(t0),
    kind: "ready",
    bridgeReachable: true,
    isSignedIn: true,
    username: "ldev",
    label: "Signed in as ldev",
    detail: "Connected",
  };
  writeCachedBridgeConnection(readyBridge, storage, t0);
  assert.equal(readCachedBridgeConnection(storage, t0 + 1000)?.username, "ldev");
  assert.equal(
    readCachedBridgeConnection(storage, t0 + SESSION_CACHE_TTL_MS + 1),
    null,
  );

  // Agent status caching.
  writeCachedAgentStatus(undefined, storage, t0);
  assert.equal(readCachedAgentStatus(storage, t0), undefined);
  writeCachedAgentStatus({ signedIn: true, provider: "Codex" }, storage, t0);
  assert.equal(readCachedAgentStatus(storage, t0 + 1000)?.signedIn, true);
  assert.equal(
    readCachedAgentStatus(storage, t0 + SESSION_CACHE_TTL_MS + 1),
    undefined,
  );

  // Corrupt JSON returns null/undefined cleanly.
  map.set("cue2code-session-bridge", "{not-json");
  map.set("cue2code-session-agent", "{not-json");
  assert.equal(readCachedBridgeConnection(storage, t0), null);
  assert.equal(readCachedAgentStatus(storage, t0), undefined);
});

test("getStartProblemBlocker blocks until connections and active language engine finish loading", () => {
  const readyConn: BridgeConnection = {
    ...initialBridgeState(1000),
    kind: "ready",
    bridgeReachable: true,
    isSignedIn: true,
    version: "0.1.8",
  };
  const base = {
    sessionLanguage: "java" as const,
    isDemo: false,
    connection: readyConn,
    agentStatus: { signedIn: true },
    javaStatus: "Java ready",
    cppStatus: "Not loaded",
    busy: false,
    hasValidMinutes: true,
  };

  assert.deepEqual(getStartProblemBlocker(base), {
    blocked: false,
    pending: false,
    reason: "",
  });

  // Java loading / not loaded / sleeping / checking states block starting.
  for (const state of [
    "Not loaded",
    "Java sleeping",
    "Checking Java…",
    "Warming Java…",
    "Loading Java runtime…",
  ]) {
    const b = getStartProblemBlocker({ ...base, javaStatus: state });
    assert.equal(b.blocked, true);
    assert.equal(b.pending, true);
  }
  const javaErr = getStartProblemBlocker({
    ...base,
    javaStatus: "Java unavailable",
  });
  assert.equal(javaErr.blocked, true);
  assert.equal(javaErr.pending, false);
  assert.equal(javaErr.canRetryEngine, true);
  assert.equal(
    javaErr.reason,
    "Java unavailable. Retry loading Java before starting.",
  );

  // Non-default error details are surfaced; default description is omitted.
  const javaErrWithDetail = getStartProblemBlocker({
    ...base,
    javaStatus: "Java unavailable",
    javaDetail: "Network error (stage: runtime)",
  });
  assert.equal(
    javaErrWithDetail.reason,
    "Java unavailable (Network error (stage: runtime)). Retry loading Java before starting.",
  );
  const javaErrDefaultDetail = getStartProblemBlocker({
    ...base,
    javaStatus: "Java unavailable",
    javaDetail: "Java 25 preview API profile · runtime downloaded on demand",
  });
  assert.equal(
    javaErrDefaultDetail.reason,
    "Java unavailable. Retry loading Java before starting.",
  );

  // C++23 loading blocks; C++23 ready or optional clangd unavailable allows.
  for (const state of [
    "Not loaded",
    "C++23 sleeping",
    "Checking C++23…",
    "Warming C++23…",
  ]) {
    const b = getStartProblemBlocker({
      ...base,
      sessionLanguage: "cpp",
      cppStatus: state,
    });
    assert.equal(b.blocked, true);
    assert.equal(b.pending, true);
  }
  assert.equal(
    getStartProblemBlocker({
      ...base,
      sessionLanguage: "cpp",
      cppStatus: "C++23 ready",
    }).blocked,
    false,
  );
  assert.equal(
    getStartProblemBlocker({
      ...base,
      sessionLanguage: "cpp",
      cppStatus: "C++23 unavailable",
    }).blocked,
    false,
  );

  // Pending / broken connections block non-demo problems; demo allows once Java is ready.
  assert.equal(
    getStartProblemBlocker({
      ...base,
      connection: { ...readyConn, kind: "checking", isSignedIn: false },
    }).blocked,
    true,
  );
  assert.equal(
    getStartProblemBlocker({
      ...base,
      agentStatus: undefined,
    }).blocked,
    true,
  );
  assert.equal(
    getStartProblemBlocker({
      ...base,
      connection: { ...readyConn, kind: "signed-out", isSignedIn: false, label: "Signed out" },
    }).pending,
    false,
  );
  assert.equal(
    getStartProblemBlocker({
      ...base,
      isDemo: true,
      connection: { ...readyConn, kind: "signed-out", isSignedIn: false },
    }).blocked,
    false,
  );

  // Workspace initializes Java lazily ("Not loaded") and does not warm inside reload().
  const wsSource = readFileSync("components/workspace.tsx", "utf8");
  assert.match(wsSource, /useState\("Not loaded"\)/);
  assert.doesNotMatch(wsSource, /setPreferredLanguage\(serverLang\);\s*warmLanguage/);

  // Sleeping and health-check states are excluded from global pending toast banners.
  for (const idleJava of ["Java sleeping", "Checking Java…"]) {
    assert.equal(
      getConnectionPendingStatus({
        connection: readyConn,
        agentStatus: { signedIn: true },
        language: "java",
        javaStatus: idleJava,
        cppStatus: "Not loaded",
      }),
      null,
    );
  }
  for (const idleCpp of ["C++23 sleeping", "Checking C++23…"]) {
    assert.equal(
      getConnectionPendingStatus({
        connection: readyConn,
        agentStatus: { signedIn: true },
        language: "cpp",
        javaStatus: "Not loaded",
        cppStatus: idleCpp,
      }),
      null,
    );
  }

  // getResumeAttemptBlocker gates unpausing on verified/ready engine state.
  assert.deepEqual(
    getResumeAttemptBlocker({
      language: "java",
      javaStatus: "Java ready",
      cppStatus: "Not loaded",
      busy: false,
    }),
    { blocked: false, pending: false, reason: "" },
  );
  for (const pendingState of ["Not loaded", "Java sleeping", "Checking Java…", "Warming Java…"]) {
    const res = getResumeAttemptBlocker({
      language: "java",
      javaStatus: pendingState,
      cppStatus: "Not loaded",
      busy: false,
    });
    assert.equal(res.blocked, true);
    assert.equal(res.pending, true);
  }
  const resumeErr = getResumeAttemptBlocker({
    language: "java",
    javaStatus: "Java unavailable",
    javaDetail: "Health check failed",
    cppStatus: "Not loaded",
    busy: false,
  });
  assert.equal(resumeErr.blocked, true);
  assert.equal(resumeErr.pending, false);
  assert.equal(resumeErr.canRetryEngine, true);
  assert.equal(
    resumeErr.reason,
    "Java unavailable (Health check failed). Retry loading Java before resuming.",
  );
  assert.equal(
    getResumeAttemptBlocker({
      language: "cpp",
      javaStatus: "Not loaded",
      cppStatus: "C++23 sleeping",
      busy: false,
    }).blocked,
    true,
  );
  assert.equal(
    getResumeAttemptBlocker({
      language: "cpp",
      javaStatus: "Not loaded",
      cppStatus: "C++23 unavailable",
      busy: false,
    }).blocked,
    false,
  );
});

test("sortToastQueue orders by highest priority first, then most recent first", () => {
  const mk = (
    id: string,
    variant: ToastQueueItem["variant"],
    updatedAt: number,
    seq: number,
  ): ToastQueueItem => ({
    id,
    variant,
    priority: resolveToastPriority(variant),
    contentKey: id,
    updatedAt,
    seq,
    dismissible: true,
    durationMs: null,
  });

  const sorted = sortToastQueue([
    mk("ok-new", "success", 5000, 10),
    mk("err-old", "error", 1000, 1),
    mk("warn-mid", "warning", 3000, 3),
    mk("err-new", "error", 4000, 5),
    mk("info-1", "info", 6000, 12),
    mk("work-1", "working", 2000, 2),
  ]);

  assert.deepEqual(
    sorted.map((i) => i.id),
    ["err-new", "err-old", "warn-mid", "work-1", "info-1", "ok-new"],
  );

  // Equal priority + equal timestamp resolves newest seq first.
  const tied = sortToastQueue([
    mk("a", "warning", 2000, 4),
    mk("b", "warning", 2000, 9),
  ]);
  assert.deepEqual(
    tied.map((i) => i.id),
    ["b", "a"],
  );
});

test("stepToastIndex and visibleCollapsedSlice clamp bounds and slice stacked deck depth", () => {
  assert.equal(stepToastIndex(0, -1, 4), 0);
  assert.equal(stepToastIndex(0, 1, 4), 1);
  assert.equal(stepToastIndex(3, 1, 4), 3);
  assert.equal(stepToastIndex(2, -1, 1), 0);

  const items = ["t0", "t1", "t2", "t3"];
  assert.deepEqual(visibleCollapsedSlice(items, 0, 3), [
    { item: "t0", index: 0, depth: 0 },
    { item: "t1", index: 1, depth: 1 },
    { item: "t2", index: 2, depth: 2 },
  ]);
  assert.deepEqual(visibleCollapsedSlice(items, 2, 3), [
    { item: "t2", index: 2, depth: 0 },
    { item: "t3", index: 3, depth: 1 },
  ]);
});

test("ToastDeck renders single, collapsed scrollable stack, and expanded notification list modes", () => {
  const mkItem = (
    id: string,
    variant: ToastDeckItem["variant"],
    updatedAt: number,
    seq: number,
    text: string,
  ): ToastDeckItem => ({
    id,
    variant,
    priority: resolveToastPriority(variant),
    contentKey: text,
    updatedAt,
    seq,
    dismissible: true,
    durationMs: null,
    content: text,
  });

  const three = [
    mkItem("ok", "success", 3000, 3, "Saved progress"),
    mkItem("err1", "error", 1000, 1, "Older error"),
    mkItem("err2", "error", 2000, 2, "Newest error"),
  ];

  const singleHtml = renderToStaticMarkup(
    createElement(ToastDeck, {
      items: [three[2]],
      expanded: false,
      activeIndex: 0,
      onExpandedChange: () => {},
      onActiveIndexChange: () => {},
      onDismissItem: () => {},
    }),
  );
  assert.doesNotMatch(singleHtml, /toast-deck-bar/);
  assert.match(singleHtml, /Newest error/);

  const collapsedHtml = renderToStaticMarkup(
    createElement(ToastDeck, {
      items: three,
      expanded: false,
      activeIndex: 0,
      onExpandedChange: () => {},
      onActiveIndexChange: () => {},
      onDismissItem: () => {},
      onDismissAll: () => {},
    }),
  );
  assert.match(collapsedHtml, /toast-deck is-collapsed/);
  assert.match(collapsedHtml, /data-depth="0"[\s\S]*Newest error/);
  assert.match(collapsedHtml, /data-depth="1"[\s\S]*Older error/);
  assert.match(collapsedHtml, /data-depth="2"[\s\S]*Saved progress/);
  assert.match(collapsedHtml, /1 \/ 3/);
  assert.match(collapsedHtml, /Expand all \(3\)/);

  const expandedHtml = renderToStaticMarkup(
    createElement(ToastDeck, {
      items: three,
      expanded: true,
      activeIndex: 0,
      onExpandedChange: () => {},
      onActiveIndexChange: () => {},
      onDismissItem: () => {},
      onDismissAll: () => {},
    }),
  );
  assert.match(expandedHtml, /toast-deck is-expanded/);
  assert.match(expandedHtml, /toast-expanded-list/);
  assert.match(expandedHtml, /3 notifications/);
  assert.match(expandedHtml, /Dismiss all/);
  assert.match(expandedHtml, /Collapse/);
  const posErr2 = expandedHtml.indexOf("Newest error");
  const posErr1 = expandedHtml.indexOf("Older error");
  const posOk = expandedHtml.indexOf("Saved progress");
  assert.ok(posErr2 >= 0 && posErr1 > posErr2 && posOk > posErr1);
});

test("getAocConnectionAlert and getAocConnectionPendingStatus map AoC bridge states cleanly", () => {
  const base = initialAocConnection(1000);
  assert.equal(getAocConnectionAlert(base), null);
  assert.match(getAocConnectionPendingStatus(base)?.message ?? "", /Advent of Code/);

  const ready: AocConnection = {
    ...base,
    kind: "ready",
    bridgeReachable: true,
    isSignedIn: true,
    username: "elf",
  };
  assert.equal(getAocConnectionAlert(ready), null);
  assert.equal(getAocConnectionPendingStatus(ready), null);

  const outdated: AocConnection = {
    ...base,
    kind: "extension-outdated",
    bridgeReachable: true,
    version: "0.1.9",
    label: "Reload extension for AoC (v0.1.9 loaded)",
    detail: "Advent of Code requires Cue2Code Local Bridge v0.1.10+.",
  };
  const alert = getAocConnectionAlert(outdated);
  assert.ok(alert);
  assert.match(alert.message, /Reload extension for AoC/);
  assert.equal(alert.linkLabel, "Fix in Settings → Connections");
});
