import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import {
  DEFAULT_TOAST_DURATION_MS,
  OverlayToast,
  TOAST_RING_CIRCUMFERENCE,
  ToastStack,
  toastRingDashOffset,
} from "../components/overlay-toast";
import {
  getConnectionAlert,
  getConnectionPendingStatus,
  getStartProblemBlocker,
  readCachedAgentStatus,
  readCachedBridgeConnection,
  SESSION_CACHE_TTL_MS,
  writeCachedAgentStatus,
  writeCachedBridgeConnection,
} from "../lib/connection-alerts";
import { initialBridgeState, type BridgeConnection } from "../lib/leetcode-bridge";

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

test("workspace wires error, notice, startup, and persistent connection error into floating ToastStack overlays", () => {
  const wsSource = readFileSync("components/workspace.tsx", "utf8");
  assert.match(wsSource, /<ToastStack>/);
  assert.match(wsSource, /<OverlayToast[\s\S]*variant="error"/);
  assert.match(wsSource, /<OverlayToast[\s\S]*variant="success"/);
  assert.match(
    wsSource,
    /showConnectionToast && connectionAlert[\s\S]*variant="error"[\s\S]*durationMs=\{null\}/,
  );
  assert.match(
    wsSource,
    /showConnectionPendingToast && connectionPending[\s\S]*variant="info"[\s\S]*durationMs=\{null\}/,
  );
  assert.doesNotMatch(
    wsSource,
    /className="status-dot|className="nav-dot|className="pulse"/,
  );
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
      cppStatus: "C++26 ready",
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

  // Outdated bridge on C++26 triggers upgrade alert.
  const cppBridgeAlert = getConnectionAlert({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.6" }),
    agentStatus: { signedIn: true },
    language: "cpp",
    javaStatus: "Not loaded",
    cppStatus: "C++26 ready",
  });
  assert.match(cppBridgeAlert?.message ?? "", /C\+\+26/);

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

  // C++ toolchain failure only fires when C++26 is active language.
  const cppFailWhileJava = getConnectionAlert({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "java",
    javaStatus: "Java ready",
    cppStatus: "C++26 unavailable",
  });
  assert.equal(cppFailWhileJava, null);

  const cppFailWhileCpp = getConnectionAlert({
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "cpp",
    javaStatus: "Not loaded",
    cppStatus: "C++26 unavailable",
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

  // C++26 startup transitions cleanly from warming to failed alert.
  const cppWarming = {
    connection: makeBridge({ kind: "ready", bridgeReachable: true, isSignedIn: true, version: "0.1.8" }),
    agentStatus: { signedIn: true },
    language: "cpp" as const,
    javaStatus: "Not loaded",
    cppStatus: "Warming C++26…",
  };
  assert.equal(getConnectionPendingStatus(cppWarming)?.message, "Warming C++26…");
  assert.equal(getConnectionAlert(cppWarming), null);

  const cppFailed = { ...cppWarming, cppStatus: "C++26 unavailable" };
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

  // Java loading / not loaded / failed states block starting.
  for (const state of ["Not loaded", "Warming Java…", "Loading Java runtime…"]) {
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

  // C++26 loading blocks; C++26 ready or optional clangd unavailable allows.
  for (const state of ["Not loaded", "Warming C++26…"]) {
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
      cppStatus: "C++26 ready",
    }).blocked,
    false,
  );
  assert.equal(
    getStartProblemBlocker({
      ...base,
      sessionLanguage: "cpp",
      cppStatus: "C++26 unavailable",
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
});
