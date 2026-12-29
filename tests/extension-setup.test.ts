import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import ExtensionSetupWizard, {
  ExtensionInstallInstructions,
  ExtensionSetupStage,
} from "../components/extension-setup";
import AocView from "../components/aoc-view";
import PuzzlesView from "../components/puzzles-view";
import SystemsCheckView from "../components/systemscheck-view";
import {
  DEV_EXTENSION_ID,
  getStoreExtensionId,
  resetActiveExtensionId,
} from "../lib/browser";
import {
  initialAocConnection,
  probeAocBridge,
  type AocConnection,
} from "../lib/aoc-bridge";
import {
  chromeWebStoreUrl,
  deriveExtensionSetup,
  detectExtensionInstallBrowser,
  type ExtensionInstallBrowser,
  EXTENSION_RELEASES_URL,
  EXTENSION_SETUP_STAGES,
  furthestOpenStage,
  sitesAwaitingAccess,
} from "../lib/extension-setup";
import {
  initialBridgeState,
  probeLeetCodeBridge,
  type BridgeConnection,
  type BridgeSender,
} from "../lib/leetcode-bridge";
import {
  probeLocalOllamaBridge,
  type LocalOllamaConnection,
} from "../lib/local-ollama-bridge";
import {
  probeLocalAcpBridge,
  type LocalAcpConnection,
} from "../lib/local-acp-bridge";
import {
  probeSystemsCheckBridge,
  type SystemsCheckConnection,
} from "../lib/systemscheck-bridge";

const NOW = 1_700_000_000_000;

// A fake extension: answers each op from a table, or fails the way the real
// transport does when nothing is installed.
function extension(
  replies: Record<string, unknown | (() => unknown)>,
): BridgeSender {
  return async (op) => {
    if (!(op in replies)) {
      throw new Error("Could not establish connection. Receiving end does not exist.");
    }
    const reply = replies[op];
    return typeof reply === "function" ? (reply as () => unknown)() : reply;
  };
}

async function probe(
  replies: Record<string, unknown | (() => unknown)>,
): Promise<[BridgeConnection, AocConnection]> {
  const send = extension(replies);
  return [await probeLeetCodeBridge(send, NOW), await probeAocBridge(send, NOW)];
}

const PING = {
  version: "0.4.0",
  leetcodePermission: true,
  judgeHeaderPermission: true,
  aocPermission: true,
};

test("the stages are install, site access, sign in", () => {
  assert.deepEqual(
    EXTENSION_SETUP_STAGES.map((s) => s.id),
    ["install", "access", "signin"],
  );
});

test("before either probe answers the setup is checking and nothing is open", () => {
  const setup = deriveExtensionSetup(initialBridgeState(NOW), initialAocConnection(NOW));
  assert.equal(setup.presence, "checking");
  assert.equal(setup.stage, "install");
  assert.deepEqual(setup.done, { install: false, access: false, signin: false });
  assert.equal(setup.installLine.tone, "pending");
  assert.equal(setup.summary, "Checking");
  assert.equal(furthestOpenStage(setup), 0);
});

test("no extension: install is the stage and both sites wait for it", async () => {
  const setup = deriveExtensionSetup(...(await probe({})));
  assert.equal(setup.presence, "missing");
  assert.equal(setup.stage, "install");
  assert.equal(setup.complete, false);
  assert.equal(setup.installLine.label, "Cue2Code Bridge not detected");
  assert.deepEqual(
    setup.sites.map((s) => [s.id, s.access, s.session, s.signInLabel]),
    [
      ["leetcode", "unknown", "unknown", undefined],
      ["aoc", "unknown", "unknown", undefined],
    ],
  );
  assert.equal(setup.summary, "Not set up");
  assert.equal(furthestOpenStage(setup), 0);
  // Both are polled: a missing extension fails at the first message.
  assert.deepEqual(sitesAwaitingAccess(setup), ["leetcode", "aoc"]);
});

test("an unsupported browser and a blocked tab are told apart from a missing extension", () => {
  const unsupported: BridgeConnection = {
    ...initialBridgeState(NOW),
    kind: "unsupported-browser",
    label: "Unsupported browser for extension bridge",
    detail: "Open Cue2Code in a desktop Chromium browser such as Dia or Chrome to use the bridge.",
  };
  const a = deriveExtensionSetup(unsupported, initialAocConnection(NOW));
  assert.equal(a.presence, "unsupported");
  assert.equal(a.installLine.tone, "warn");
  // Nothing changes without another browser, so nothing is polled.
  assert.deepEqual(sitesAwaitingAccess(a), []);

  const blocked: BridgeConnection = {
    ...initialBridgeState(NOW),
    kind: "untrusted-origin",
    label: "Bridge blocked in this tab or origin",
    detail: "Open http://127.0.0.1:4318/ directly in a normal, non-incognito top-level tab.",
  };
  const b = deriveExtensionSetup(blocked, initialAocConnection(NOW));
  assert.equal(b.presence, "blocked");
  assert.equal(b.installLine.detail, blocked.detail);
  assert.equal(b.stage, "install");
});

test("installed without site access: the access stage, and no sign-in is offered", async () => {
  const setup = deriveExtensionSetup(
    ...(await probe({
      ping: { ...PING, leetcodePermission: false, aocPermission: false },
    })),
  );
  assert.equal(setup.presence, "detected");
  assert.equal(setup.version, "0.4.0");
  assert.equal(setup.installLine.tone, "ok");
  assert.deepEqual(setup.done, { install: true, access: false, signin: false });
  assert.equal(setup.stage, "access");
  assert.deepEqual(
    setup.sites.map((s) => [s.access, s.accessLine.tone, s.signInLabel]),
    [
      ["needed", "off", undefined],
      ["needed", "off", undefined],
    ],
  );
  assert.equal(setup.summary, "Installed · site access needed");
  assert.equal(furthestOpenStage(setup), 1);
  assert.deepEqual(sitesAwaitingAccess(setup), ["leetcode", "aoc"]);
});

test("one allowed site opens the sign-in stage; the other keeps saying how to allow it", async () => {
  const setup = deriveExtensionSetup(
    ...(await probe({
      ping: { ...PING, aocPermission: false },
      status: { isSignedIn: false },
    })),
  );
  assert.deepEqual(setup.done, { install: true, access: true, signin: false });
  assert.equal(setup.stage, "signin");
  const [leetcode, aoc] = setup.sites;
  assert.equal(leetcode.access, "granted");
  assert.equal(leetcode.session, "signed-out");
  assert.equal(leetcode.signInLabel, "Sign in to LeetCode");
  assert.equal(aoc.access, "needed");
  assert.equal(aoc.sessionLine.label, "Allow Advent of Code access first");
  assert.match(aoc.sessionLine.detail, /Cue2Code Bridge options/);
  assert.equal(aoc.signInLabel, undefined);
  assert.equal(setup.summary, "Installed · not signed in");
  // Only the site without access is polled; polling LeetCode would query leetcode.com.
  assert.deepEqual(sitesAwaitingAccess(setup), ["aoc"]);
});

test("signed out of both: both sign-ins are offered", async () => {
  const setup = deriveExtensionSetup(
    ...(await probe({
      ping: PING,
      status: { isSignedIn: false },
      aocStatus: { isSignedIn: false },
    })),
  );
  assert.equal(setup.stage, "signin");
  assert.equal(setup.complete, false);
  assert.deepEqual(
    setup.sites.map((s) => s.signInLabel),
    ["Sign in to LeetCode", "Sign in to Advent of Code"],
  );
  assert.deepEqual(sitesAwaitingAccess(setup), []);
  assert.equal(furthestOpenStage(setup), 2);
});

test("signed in to one of two allowed sites is not complete, and the summary names it", async () => {
  const setup = deriveExtensionSetup(
    ...(await probe({
      ping: PING,
      status: { isSignedIn: true, username: "ada", isPremium: true },
      aocStatus: { isSignedIn: false },
    })),
  );
  assert.equal(setup.complete, false);
  assert.equal(setup.sites[0].sessionLine.label, "Signed in to LeetCode as ada · Premium");
  assert.equal(setup.sites[0].signInLabel, undefined);
  assert.equal(setup.sites[1].signInLabel, "Sign in to Advent of Code");
  assert.equal(setup.summary, "Signed in to LeetCode");
});

test("signed in to every allowed site completes the setup", async () => {
  const both = deriveExtensionSetup(
    ...(await probe({
      ping: PING,
      status: { isSignedIn: true, username: "ada" },
      aocStatus: { isSignedIn: true, username: "ada-l", stars: 1 },
    })),
  );
  assert.equal(both.complete, true);
  assert.deepEqual(both.done, { install: true, access: true, signin: true });
  assert.equal(both.sites[1].sessionLine.label, "Signed in to Advent of Code as ada-l · 1 star");
  assert.equal(both.summary, "Signed in to LeetCode and Advent of Code");

  // A site that was never allowed does not hold the setup open.
  const one = deriveExtensionSetup(
    ...(await probe({
      ping: { ...PING, aocPermission: false },
      status: { isSignedIn: true, username: "ada" },
    })),
  );
  assert.equal(one.complete, true);
  assert.equal(one.summary, "Signed in to LeetCode");
});

test("a LeetCode verification page offers to open LeetCode; a rate limit offers nothing", async () => {
  const verify = deriveExtensionSetup(
    ...(await probe({
      ping: PING,
      status: () => {
        throw Object.assign(new Error("verification page"), { code: "VERIFICATION_REQUIRED" });
      },
      aocStatus: { isSignedIn: false },
    })),
  );
  assert.equal(verify.sites[0].session, "attention");
  assert.equal(verify.sites[0].signInLabel, "Open LeetCode");

  const limited = deriveExtensionSetup(
    ...(await probe({
      ping: PING,
      status: () => {
        throw Object.assign(new Error("429"), { code: "RATE_LIMITED" });
      },
      aocStatus: { isSignedIn: false },
    })),
  );
  assert.equal(limited.sites[0].access, "granted");
  assert.equal(limited.sites[0].session, "attention");
  assert.equal(limited.sites[0].signInLabel, undefined);
  assert.equal(limited.complete, false);
});

test("an extension too old for Advent of Code says so instead of asking for access", async () => {
  const setup = deriveExtensionSetup(
    ...(await probe({
      ping: { ...PING, version: "0.1.8" },
      status: { isSignedIn: true, username: "ada" },
    })),
  );
  const aoc = setup.sites[1];
  assert.equal(aoc.access, "outdated");
  assert.match(aoc.accessLine.detail, /0\.1\.10 or newer\. Version 0\.1\.8 is installed/);
  assert.equal(setup.complete, true);
  assert.deepEqual(sitesAwaitingAccess(setup), ["aoc"]);
});

test("either probe finishing first is enough to know the extension is there", async () => {
  const [, aoc] = await probe({ ping: PING, aocStatus: { isSignedIn: false } });
  const setup = deriveExtensionSetup(initialBridgeState(NOW), aoc);
  assert.equal(setup.presence, "detected");
  assert.equal(setup.sites[0].access, "unknown");
  assert.equal(setup.sites[0].accessLine.label, "Checking LeetCode access");
  assert.equal(setup.sites[1].access, "granted");
  assert.equal(setup.stage, "signin");
});

test("the newer of the two answers decides whether the extension is there", async () => {
  const [leetcode, aoc] = await probe({
    ping: PING,
    status: { isSignedIn: true, username: "ada" },
    aocStatus: { isSignedIn: false },
  });
  const [gone] = await probe({});

  // Removed: only LeetCode was checked again. The older Advent of Code answer
  // must not keep the screen on "connected".
  const removed = deriveExtensionSetup({ ...gone, checkedAt: NOW + 20_000 }, aoc);
  assert.equal(removed.presence, "missing");
  assert.equal(removed.stage, "install");
  assert.equal(removed.version, undefined);
  assert.deepEqual(removed.sites.map((s) => s.access), ["unknown", "unknown"]);
  assert.deepEqual(sitesAwaitingAccess(removed), ["leetcode", "aoc"]);

  // Installed: LeetCode answered again, Advent of Code still holds the old miss.
  const [, aocGone] = await probe({});
  const installed = deriveExtensionSetup({ ...leetcode, checkedAt: NOW + 20_000 }, aocGone);
  assert.equal(installed.presence, "detected");
  assert.equal(installed.version, "0.4.0");
  assert.equal(installed.sites[0].session, "signed-in");
  assert.equal(installed.sites[1].accessLine.label, "Checking Advent of Code access");
  assert.deepEqual(sitesAwaitingAccess(installed), ["aoc"]);
});

test("an extension removed while a request is open reads as a missing extension", async () => {
  const prevWindow = (globalThis as any).window;
  const prevEnv = process.env.NEXT_PUBLIC_C2C_EXTENSION_ID;
  // Two candidates: the second must not trip over the missing runtime either.
  process.env.NEXT_PUBLIC_C2C_EXTENSION_ID = "c".repeat(32);
  resetActiveExtensionId();
  const chrome: any = {
    runtime: {
      lastError: null,
      sendMessage(_id: string, _msg: unknown, cb: (res: unknown) => void) {
        // The browser drops the runtime object together with the extension.
        chrome.runtime = undefined;
        cb(undefined);
      },
    },
  };
  (globalThis as any).window = { chrome };
  try {
    const connection = await probeLeetCodeBridge(undefined, NOW);
    assert.equal(connection.kind, "extension-missing");
    assert.equal(connection.label, "Cue2Code Bridge not detected");
    const setup = deriveExtensionSetup(connection);
    assert.equal(setup.presence, "missing");
    assert.equal(setup.stage, "install");
  } finally {
    resetActiveExtensionId();
    if (prevWindow === undefined) Reflect.deleteProperty(globalThis, "window");
    else (globalThis as any).window = prevWindow;
    if (prevEnv === undefined) delete process.env.NEXT_PUBLIC_C2C_EXTENSION_ID;
    else process.env.NEXT_PUBLIC_C2C_EXTENSION_ID = prevEnv;
  }
});

test("the install step offers a desktop browser selector without guessing during server rendering", async () => {
  const [leetcode, aoc] = await probe({});
  const setup = deriveExtensionSetup(leetcode, aoc);
  const markup = renderToStaticMarkup(createElement(
    MantineProvider,
    null,
    createElement(ExtensionSetupStage, {
      stage: "install",
      setup,
      onSignIn: () => {},
    }),
  ));
  assert.match(markup, /Browser for installation/);
  assert.match(markup, /Choose a desktop browser/);
  assert.match(markup, /Microsoft Edge/);
  assert.match(markup, /Firefox/);
  assert.doesNotMatch(markup, /Load unpacked/);
});

test("install instructions include the matching store action and a manual fallback", () => {
  const install = (browser: ExtensionInstallBrowser, storeUrl?: string) =>
    renderToStaticMarkup(createElement(
      MantineProvider,
      null,
      createElement(ExtensionInstallInstructions, { browser, storeUrl }),
    ));
  for (const [browser, extensionsUrl, button] of [
    ["chrome", "chrome://extensions", "Add to Chrome"],
    ["edge", "edge://extensions", "Get extension"],
    ["brave", "brave://extensions", "Add to Brave"],
  ] as const) {
    const sideload = install(browser);
    assert.ok(sideload.includes(`href="${EXTENSION_RELEASES_URL}"`));
    assert.ok(sideload.includes(extensionsUrl));
    assert.match(sideload, /Load unpacked/);
    assert.doesNotMatch(sideload, /Open Chrome Web Store/);
    const storeUrl = chromeWebStoreUrl("c".repeat(32));
    const store = install(browser, storeUrl);
    assert.ok(store.includes(`href="${storeUrl}"`));
    assert.ok(store.includes(button));
    assert.match(store, /<summary>Install manually<\/summary>/);
    assert.ok(store.includes(extensionsUrl));
  }

  const firefox = install("firefox", "https://addons.mozilla.org/firefox/addon/cue2code-bridge/");
  assert.match(firefox, /Add to Firefox/);
  assert.match(firefox, /about:debugging/);
  assert.match(firefox, /Load Temporary Add-on/);
  assert.doesNotMatch(firefox, /Chrome Web Store|Load unpacked/);
  assert.match(install("chromium"), /Open your browser’s extensions page/);
});

test("browser detection prefers specific desktop browser signals over Chromium tokens", () => {
  const chromium = "Mozilla/5.0 (Macintosh) AppleWebKit/537.36 Chrome/145.0.0.0 Safari/537.36";
  assert.equal(detectExtensionInstallBrowser({ userAgent: chromium }), "chrome");
  assert.equal(detectExtensionInstallBrowser({ userAgent: chromium + " Edg/145.0" }), "edge");
  assert.equal(detectExtensionInstallBrowser({ userAgent: chromium, brave: {} }), "brave");
  assert.equal(detectExtensionInstallBrowser({ userAgent: chromium + " Dia/1.0" }), "chromium");
  assert.equal(detectExtensionInstallBrowser({ userAgent: "Mozilla/5.0 Gecko/20100101 Firefox/145.0" }), "firefox");
  assert.equal(detectExtensionInstallBrowser({ userAgent: "Mozilla/5.0 (Macintosh) Version/18.0 Safari/605.1.15" }), undefined);
  assert.equal(detectExtensionInstallBrowser({ userAgent: chromium, userAgentData: { mobile: true } }), undefined);
});

test("the store link is built only from a published extension ID", () => {
  const storeId = "abcdefghijklmnopabcdefghijklmnop";
  assert.equal(getStoreExtensionId(""), null);
  assert.equal(getStoreExtensionId(DEV_EXTENSION_ID), null);
  assert.equal(getStoreExtensionId("not-an-id"), null);
  assert.equal(getStoreExtensionId(`${DEV_EXTENSION_ID}, ${storeId}`), storeId);
  assert.equal(
    chromeWebStoreUrl(storeId),
    `https://chromewebstore.google.com/detail/${storeId}`,
  );
});

test("4-arg deriveExtensionSetup tracks Systems Check and Local Ollama (no sign-in required) alongside LeetCode and AoC", async () => {
  const send = extension({
    ping: {
      version: "0.5.0",
      leetcodePermission: true,
      aocPermission: true,
      systemsCheckPermission: true,
      localOllamaPermission: true,
    },
    status: { isSignedIn: true, username: "ada" },
    aocStatus: { isSignedIn: true, username: "ada-aoc", stars: 2 },
    scStatus: { isSignedIn: true, username: "cadet@orion.ship" },
  });
  const [lc, aoc, sc, ollama]: [
    BridgeConnection,
    AocConnection,
    SystemsCheckConnection,
    LocalOllamaConnection,
  ] = [
    await probeLeetCodeBridge(send, NOW),
    await probeAocBridge(send, NOW),
    await probeSystemsCheckBridge(send, NOW),
    await probeLocalOllamaBridge(send, NOW),
  ];
  const ready = deriveExtensionSetup(lc, aoc, sc, ollama);
  assert.equal(ready.complete, true);
  assert.deepEqual(ready.sites.map((s) => s.id), ["leetcode", "aoc", "systemscheck", "ollama"]);
  assert.equal(ready.sites[2].session, "signed-in");
  assert.equal(ready.sites[2].sessionLine.label, "Signed in to Systems Check as cadet@orion.ship");
  assert.equal(ready.sites[3].requiresSignIn, false);
  assert.equal(ready.sites[3].access, "granted");
  assert.equal(ready.sites[3].sessionLine.label, "Local Ollama ready via Cue2Code Bridge");

  // Bridge < 0.5.0 marks Systems Check and Local Ollama as outdated while newer sites await access.
  const oldSend = extension({
    ping: { version: "0.4.1", leetcodePermission: true, aocPermission: true },
    status: { isSignedIn: true, username: "ada" },
    aocStatus: { isSignedIn: true, username: "ada-aoc", stars: 0 },
  });
  const outdated = deriveExtensionSetup(
    await probeLeetCodeBridge(oldSend, NOW),
    await probeAocBridge(oldSend, NOW),
    await probeSystemsCheckBridge(oldSend, NOW),
    await probeLocalOllamaBridge(oldSend, NOW),
  );
  assert.equal(outdated.sites[2].access, "outdated");
  assert.equal(outdated.sites[3].access, "outdated");
  assert.deepEqual(sitesAwaitingAccess(outdated), ["systemscheck", "ollama"]);
});

test("Sign in stage shows only validated allowed sites and offers Add more when others are unallowed", async () => {
  const send = extension({
    ping: {
      version: "0.5.0",
      leetcodePermission: true,
      aocPermission: false,
      systemsCheckPermission: false,
      localOllamaPermission: false,
    },
    status: { isSignedIn: false },
  });
  const [lc, aoc, sc, ollama] = [
    await probeLeetCodeBridge(send, NOW),
    await probeAocBridge(send, NOW),
    await probeSystemsCheckBridge(send, NOW),
    await probeLocalOllamaBridge(send, NOW),
  ];
  const partial = deriveExtensionSetup(lc, aoc, sc, ollama);
  const partialHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupStage, {
        stage: "signin",
        setup: partial,
        onSignIn: () => {},
        onAddMore: () => {},
      }),
    ),
  );
  assert.match(partialHtml, /Not signed in to LeetCode/);
  assert.doesNotMatch(partialHtml, /Allow Advent of Code access first/);
  assert.doesNotMatch(partialHtml, /Allow Systems Check access first/);
  assert.match(partialHtml, /Add more/);

  // When every site is granted, Add more is omitted.
  const allSend = extension({
    ping: {
      version: "0.5.0",
      leetcodePermission: true,
      aocPermission: true,
      systemsCheckPermission: true,
      localOllamaPermission: true,
    },
    status: { isSignedIn: false },
    aocStatus: { isSignedIn: false },
    scStatus: { isSignedIn: false },
  });
  const allGranted = deriveExtensionSetup(
    await probeLeetCodeBridge(allSend, NOW),
    await probeAocBridge(allSend, NOW),
    await probeSystemsCheckBridge(allSend, NOW),
    await probeLocalOllamaBridge(allSend, NOW),
  );
  const fullHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupStage, {
        stage: "signin",
        setup: allGranted,
        onSignIn: () => {},
        onAddMore: () => {},
      }),
    ),
  );
  assert.match(fullHtml, /Not signed in to LeetCode/);
  assert.match(fullHtml, /Not signed in to Advent of Code/);
  assert.match(fullHtml, /Not signed in to Systems Check/);
  assert.doesNotMatch(fullHtml, /Add more/);

  // When only Local Ollama (no sign-in required) is granted, show its ready row.
  const ollamaOnlySend = extension({
    ping: {
      version: "0.5.0",
      leetcodePermission: false,
      aocPermission: false,
      systemsCheckPermission: false,
      localOllamaPermission: true,
    },
  });
  const ollamaOnly = deriveExtensionSetup(
    await probeLeetCodeBridge(ollamaOnlySend, NOW),
    await probeAocBridge(ollamaOnlySend, NOW),
    await probeSystemsCheckBridge(ollamaOnlySend, NOW),
    await probeLocalOllamaBridge(ollamaOnlySend, NOW),
  );
  const ollamaHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupStage, {
        stage: "signin",
        setup: ollamaOnly,
        onSignIn: () => {},
        onAddMore: () => {},
      }),
    ),
  );
  assert.match(ollamaHtml, /Local Ollama ready via Cue2Code Bridge/);
  assert.match(ollamaHtml, /Add more/);

  // Wizard with initialStage="access" lands directly on Site access even when signin is open.
  const wizardHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupWizard, {
        setup: partial,
        initialStage: "access",
        onCheck: () => {},
        onBackgroundCheck: () => {},
        onSignIn: () => {},
        onClose: () => {},
      }),
    ),
  );
  assert.match(wizardHtml, /Choose what to connect/);
  assert.match(wizardHtml, /Allow access/);
});

test("optional AoC and Systems Check sites appear in Stage 2 access until granted, and signing into allowed LeetCode completes setup", async () => {
  const noneGranted = extension({
    ping: {
      version: "0.5.2",
      leetcodePermission: false,
      aocPermission: false,
      systemsCheckPermission: false,
      localOllamaPermission: false,
    },
  });
  const ungrantedSetup = deriveExtensionSetup(
    await probeLeetCodeBridge(noneGranted, NOW),
    await probeAocBridge(noneGranted, NOW),
    await probeSystemsCheckBridge(noneGranted, NOW),
    await probeLocalOllamaBridge(noneGranted, NOW),
  );
  assert.equal(ungrantedSetup.stage, "access");
  assert.equal(ungrantedSetup.complete, false);

  const accessHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupStage, {
        stage: "access",
        setup: ungrantedSetup,
        onSignIn: () => {},
      }),
    ),
  );
  // LeetCode is the main path. Everything after the first "Optional" tag can be skipped.
  const [main, ...optional] = accessHtml.split(">Optional<");
  assert.match(main, /LeetCode is not added/);
  assert.doesNotMatch(main, /Advent of Code is not added|Systems Check is not added|Local Ollama is not added/);
  assert.equal(optional.length, 2);
  assert.match(optional[0], /Advent of Code is not added[\s\S]*Systems Check is not added/);
  assert.match(optional[1], /Local Ollama is not added/);
  // A site nobody chose is not a problem to fix.
  assert.doesNotMatch(accessHtml, /connection-check warn/);

  const lcOnlySend = extension({
    ping: {
      version: "0.5.2",
      leetcodePermission: true,
      aocPermission: false,
      systemsCheckPermission: false,
      localOllamaPermission: false,
    },
    status: { isSignedIn: true, username: "ada" },
  });
  const lcOnlySetup = deriveExtensionSetup(
    await probeLeetCodeBridge(lcOnlySend, NOW),
    await probeAocBridge(lcOnlySend, NOW),
    await probeSystemsCheckBridge(lcOnlySend, NOW),
    await probeLocalOllamaBridge(lcOnlySend, NOW),
  );
  assert.equal(lcOnlySetup.complete, true);

  const signInHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupStage, {
        stage: "signin",
        setup: lcOnlySetup,
        onSignIn: () => {},
        onAddMore: () => {},
      }),
    ),
  );
  assert.match(signInHtml, /Add more/);
  assert.doesNotMatch(signInHtml, /Sign in to Advent of Code/);
  assert.doesNotMatch(signInHtml, /Sign in to Systems Check/);
});

test("Puzzle headers show author credits and omit untimed or language-count copy", async () => {
  const sendSignedIn = extension({
    ping: {
      version: "0.5.2",
      leetcodePermission: true,
      aocPermission: true,
      systemsCheckPermission: true,
    },
    aocStatus: { isSignedIn: true, username: "elf", stars: 4 },
    scStatus: { isSignedIn: true, username: "cadet" },
  });
  const sendSignedOut = extension({
    ping: {
      version: "0.5.2",
      leetcodePermission: true,
      aocPermission: true,
      systemsCheckPermission: true,
    },
    aocStatus: { isSignedIn: false },
    scStatus: { isSignedIn: false },
  });
  const [aocIn, scIn, aocOut, scOut] = [
    await probeAocBridge(sendSignedIn, NOW),
    await probeSystemsCheckBridge(sendSignedIn, NOW),
    await probeAocBridge(sendSignedOut, NOW),
    await probeSystemsCheckBridge(sendSignedOut, NOW),
  ];

  const puzzlesHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(PuzzlesView, {
        collection: "aoc",
        aocConnection: aocIn,
        systemsCheckConnection: scIn,
        onCollectionChange: () => {},
        onAocBridgeAction: () => {},
        onRecheckAocBridge: () => {},
        onSystemsCheckBridgeAction: () => {},
        onRecheckSystemsCheckBridge: () => {},
        onOpenExtensionSetup: () => {},
        onActiveAocDayChange: () => {},
        onActiveSystemsCheckMissionChange: () => {},
      }),
    ),
  );
  assert.doesNotMatch(puzzlesHtml, /Untimed/i);
  assert.doesNotMatch(puzzlesHtml, /six languages/i);
  assert.match(puzzlesHtml, /Eric Wastl/);
  assert.match(puzzlesHtml, /adventofcode\.com\/2026/);

  const aocOutHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(AocView, {
        connection: aocOut,
        onBridgeAction: () => {},
        onRecheckBridge: () => {},
        onOpenExtensionSetup: () => {},
        onActiveDayChange: () => {},
      }),
    ),
  );
  assert.match(aocOutHtml, /Eric Wastl/);
  assert.match(aocOutHtml, /Sign in for your personal input/);

  const scInHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(SystemsCheckView, {
        connection: scIn,
        onBridgeAction: () => {},
        onRecheckBridge: () => {},
        onOpenExtensionSetup: () => {},
        onActiveMissionChange: () => {},
      }),
    ),
  );
  assert.match(scInHtml, /Ian Carey/);
  assert.match(scInHtml, /systemscheck\.dev/);

  const scOutHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(SystemsCheckView, {
        connection: scOut,
        onBridgeAction: () => {},
        onRecheckBridge: () => {},
        onOpenExtensionSetup: () => {},
        onActiveMissionChange: () => {},
      }),
    ),
  );
  assert.match(scOutHtml, /Ian Carey/);
  assert.match(scOutHtml, /Sign in for personal inputs/);
});

test("5-arg deriveExtensionSetup separates Connected sites vs Local AI & agents and skips ACP on Firefox", async () => {
  const firefoxSend = extension({
    ping: {
      version: "0.5.3",
      transport: "firefox-extension",
      acpRelay: false,
      leetcodePermission: true,
      aocPermission: false,
      systemsCheckPermission: false,
      localOllamaPermission: true,
      nativeMessagingPermission: false,
    },
    status: { isSignedIn: false },
  });
  const [lc, aoc, sc, ollama, acp]: [
    BridgeConnection,
    AocConnection,
    SystemsCheckConnection,
    LocalOllamaConnection,
    LocalAcpConnection,
  ] = [
    await probeLeetCodeBridge(firefoxSend, NOW),
    await probeAocBridge(firefoxSend, NOW),
    await probeSystemsCheckBridge(firefoxSend, NOW),
    await probeLocalOllamaBridge(firefoxSend, NOW),
    await probeLocalAcpBridge(firefoxSend, NOW),
  ];
  const firefoxSetup = deriveExtensionSetup(lc, aoc, sc, ollama, acp);
  assert.deepEqual(
    firefoxSetup.sites.map((s) => [s.id, s.category, s.access]),
    [
      ["leetcode", "practice", "granted"],
      ["aoc", "puzzle", "needed"],
      ["systemscheck", "puzzle", "needed"],
      ["ollama", "local-ai", "granted"],
      ["acp", "local-ai", "unsupported"],
    ],
  );
  assert.deepEqual(sitesAwaitingAccess(firefoxSetup), ["aoc", "systemscheck"]);

  const stageHtml = renderToStaticMarkup(
    createElement(
      MantineProvider,
      null,
      createElement(ExtensionSetupStage, {
        stage: "access",
        setup: firefoxSetup,
        onSignIn: () => {},
      }),
    ),
  );
  assert.match(stageHtml, /Coding practice[\s\S]*Puzzle sites/);
  assert.match(stageHtml, /Local AI &amp; agents/);
  assert.match(stageHtml, /Local coding agents require Chromium/);
  assert.match(stageHtml, /Open extension options/);
});
