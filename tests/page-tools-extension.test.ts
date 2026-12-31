import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  PageToolsController,
  buildFeedbackPayload,
  createCallbackTransport,
  createDesignWorkMode,
  createPageInspector,
} from "@cue2code/page-tools";
import {
  EXTENSION_ID,
  EXTENSION_NAME,
  EXTENSION_PUBLIC_KEY,
  NATIVE_HOST_NAME,
  buildExtensionManifest,
} from "../packages/page-tools-extension/src/manifest-data.mjs";
import {
  buildExtension,
  deriveExtensionId,
} from "../packages/page-tools-extension/scripts/build.mjs";
import {
  detectInstalledProviders,
  installNativeHost,
  uninstallNativeHost,
} from "../packages/page-tools-extension/scripts/install-native-host.mjs";
import { installMainProbe } from "../packages/page-tools-extension/src/main-probe";
import { createMainWorldProbeHooks } from "../packages/page-tools-extension/src/probe-bridge";
import { initBackground } from "../packages/page-tools-extension/src/background";
import { buildTurnContent, folderProblem } from "../packages/page-tools-extension/src/dock-send";
import { siteOrigin } from "../packages/page-tools-extension/src/saved-comments";
import { localFileFolder, localPort } from "../packages/page-tools-extension/src/web-folder";
import {
  DEFAULT_UI_PREFS,
  anchorFloatingDock,
  clampSidebarWidth,
  sidebarPaneWidth,
  detectEdgeSnap,
  resolveFloatingDock,
  sanitizeUiPreferences,
} from "../packages/page-tools-extension/src/dock-layout";
import {
  elementCrop,
  pickPictures,
  regionCrop,
} from "../packages/page-tools-extension/src/selection-shots";
import {
  anchorElement,
  anchorOffset,
  isPointShown,
  visibleMarkRect,
} from "../packages/page-tools-extension/src/page-anchor";
import { THEMES } from "../packages/page-tools-extension/src/themes";
import {
  collectComponentsInRect,
  deduplicateRegionComponents,
  findRegionAtPoint,
  normalizeRectFromPoints,
} from "../packages/page-tools-extension/src/region-capture";
import {
  HIGHLIGHTER_OPACITY,
  arrowHeadPoints,
  constrainShapeEnd,
  diamondVertices,
  renderMarkupToCanvas,
  simplifyStrokePoints,
  strokeToEllipse,
  type Canvas2DLike,
  type SketchStroke,
} from "../packages/page-tools-extension/src/sketch";
import {
  AGENT_STREAM_PORT,
  ASYNC_PROBE_REQ_ATTR,
  ASYNC_PROBE_RES_ATTR,
  SYNC_PROBE_RES_ATTR,
  type AgentPortClientMessage,
  type AgentPortServerMessage,
  type BgResponse,
  type ExtensionStorageState,
} from "../packages/page-tools-extension/src/protocol";
import type { ChromeApi, ChromePort } from "../packages/page-tools-extension/src/chrome-types";
import {
  NativeDecoder,
  chunkStreamEvent,
  encodeNative,
} from "../packages/page-tools-extension/native-host/framing.mjs";
import {
  AcpSessionManager,
  buildAcpSpawnArgs,
  chooseAcpPermission,
  listAcpProviders,
  resolveAcpSpec,
  validateWorkspaceDir,
} from "../packages/page-tools-extension/native-host/acp-manager.mjs";
import { createNativeHostRuntime } from "../packages/page-tools-extension/native-host/host.mjs";

test("manifest uses deterministic extension ID and required MV3 fields", () => {
  assert.equal(deriveExtensionId(EXTENSION_PUBLIC_KEY), EXTENSION_ID);
  const manifest = buildExtensionManifest();
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, EXTENSION_NAME);
  assert.equal(manifest.key, EXTENSION_PUBLIC_KEY);
  assert.deepEqual(manifest.permissions, [
    "activeTab",
    "scripting",
    "storage",
    "unlimitedStorage",
    "nativeMessaging",
  ]);
  assert.equal(
    (manifest.background as { service_worker: string }).service_worker,
    "background.js",
  );
  assert.equal(
    (manifest.options_ui as { page: string }).page,
    "options.html",
  );
});

test("buildExtension bundles MV3 scripts, manifest, options page, and PNG icons", async (t) => {
  const outDir = mkdtempSync(path.join(os.tmpdir(), "pt-ext-build-"));
  t.after(() => rmSync(outDir, { recursive: true, force: true }));

  const res = await buildExtension({ outDir });
  assert.equal(res.extensionId, EXTENSION_ID);
  assert.equal(res.name, EXTENSION_NAME);

  for (const file of [
    "manifest.json",
    "background.js",
    "content.js",
    "main-probe.js",
    "options.js",
    "options.html",
    "field.js",
    "field.html",
    "icons/icon-16.png",
    "icons/icon-32.png",
    "icons/icon-48.png",
    "icons/icon-128.png",
  ]) {
    const full = path.join(outDir, file);
    assert.ok(existsSync(full), `Expected built artifact: ${file}`);
    assert.ok(statSync(full).size > 0, `Expected non-empty artifact: ${file}`);
  }

  const pngSig = readFileSync(path.join(outDir, "icons/icon-48.png")).subarray(
    0,
    8,
  );
  assert.deepEqual(
    [...pngSig],
    [137, 80, 78, 71, 13, 10, 26, 10],
    "Generated icon should have a valid PNG signature",
  );
});

test("MAIN-world probe and ISOLATED-world bridge resolve React component path and source location", async () => {
  const listeners = new Map<string, Set<(e: Event) => void>>();
  const attrs = new Map<string, string>();
  const docEl = {
    getAttribute: (name: string) => attrs.get(name) ?? null,
    setAttribute: (name: string, val: string) => {
      attrs.set(name, val);
    },
    removeAttribute: (name: string) => {
      attrs.delete(name);
    },
  };
  const mockDoc = {
    documentElement: docEl,
    addEventListener: (type: string, fn: (e: Event) => void) => {
      let set = listeners.get(type);
      if (!set) {
        set = new Set();
        listeners.set(type, set);
      }
      set.add(fn);
    },
    removeEventListener: (type: string, fn: (e: Event) => void) => {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent: (event: Event) => {
      for (const fn of listeners.get(event.type) ?? []) {
        fn(event);
      }
      return true;
    },
  } as unknown as Document;

  const parentOwner = {
    type: function WorkspaceShell() {},
    _debugOwner: null,
    return: null,
  };
  const buttonOwner = {
    type: function ActionToolbar() {},
    _debugOwner: parentOwner,
    return: parentOwner,
  };
  const hostFiber = {
    type: "button",
    _debugOwner: buttonOwner,
    _debugSource: {
      fileName: "/Users/dev/repo/components/action-toolbar.tsx",
      lineNumber: 42,
      columnNumber: 7,
    },
    return: buttonOwner,
  };

  const fakeButton = {
    tagName: "BUTTON",
    id: "save-btn",
    className: "toolbar-btn",
    textContent: "Save changes",
    parentElement: null,
    children: [],
    getAttribute: () => null,
    matches: () => false,
    closest: () => null,
    getBoundingClientRect: () => ({
      left: 10,
      top: 20,
      x: 10,
      y: 20,
      width: 110,
      height: 32,
    }),
    dispatchEvent: (event: Event) => {
      const synthetic = {
        type: event.type,
        target: fakeButton,
        composedPath: () => [fakeButton],
      } as unknown as Event;
      mockDoc.dispatchEvent(synthetic);
      return true;
    },
    __reactFiber$test123: hostFiber,
  } as unknown as Element;

  const disposeMain = installMainProbe(mockDoc);
  const probeHooks = createMainWorldProbeHooks(mockDoc);
  try {
    const inspector = createPageInspector({ frameworkInspector: probeHooks });
    const inspected = inspector.inspectElement(fakeButton);
    assert.equal(inspected.componentName, "ActionToolbar");
    assert.deepEqual(inspected.componentPath, ["WorkspaceShell", "ActionToolbar"]);
    assert.equal(
      inspected.sourceLocation?.filePath,
      "components/action-toolbar.tsx",
    );
    assert.equal(inspected.sourceLocation?.line, 42);

    const asyncLoc = await inspector.resolveSourceLocation(fakeButton);
    assert.equal(asyncLoc?.filePath, "components/action-toolbar.tsx");
    assert.equal(asyncLoc?.line, 42);

    // Ensure transient transport attributes are always cleaned up
    assert.equal(attrs.has(SYNC_PROBE_RES_ATTR), false);
    assert.equal(attrs.has(ASYNC_PROBE_REQ_ATTR), false);
    assert.equal(attrs.has(ASYNC_PROBE_RES_ATTR), false);
  } finally {
    probeHooks.dispose();
    disposeMain();
  }
});

test("Native framing roundtrips and chunks oversized streaming deltas under 1 MiB", () => {
  const received: unknown[] = [];
  const decoder = new NativeDecoder((msg: unknown) => received.push(msg));
  const frame1 = encodeNative({ reqId: "1", type: "ack", ok: true });
  const frame2 = encodeNative({ reqId: "2", type: "event", event: { type: "text", delta: "hi" } });
  const combined = Buffer.concat([frame1, frame2]);

  // Split across arbitrary byte boundaries
  decoder.push(combined.subarray(0, 3));
  decoder.push(combined.subarray(3, 17));
  decoder.push(combined.subarray(17));
  decoder.end();

  assert.equal(received.length, 2);
  assert.deepEqual(received[0], { reqId: "1", type: "ack", ok: true });

  const hugeDelta = "a".repeat(450_000);
  const chunks = chunkStreamEvent({ type: "text", delta: hugeDelta }, 200_000);
  assert.equal(chunks.length, 3);
  assert.equal(
    chunks.map((c: { delta: string }) => c.delta).join(""),
    hugeDelta,
  );
  for (const chunk of chunks) {
    assert.doesNotThrow(() => encodeNative({ reqId: "r", type: "event", event: chunk }));
  }
});

test("validateWorkspaceDir and chooseAcpPermission enforce safe roots and read-only guardrails", (t) => {
  const root = mkdtempSync(path.join(os.tmpdir(), "pt-ws-root-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const repoDir = path.join(root, "my-app");
  mkdirSync(path.join(repoDir, ".git"), { recursive: true });

  const ok = validateWorkspaceDir(repoDir, { allowedWorkspaceRoots: [root] });
  assert.equal(ok.ok, true);
  assert.equal(ok.isGitRepo, true);
  assert.equal(ok.name, "my-app");

  const outside = validateWorkspaceDir(os.tmpdir(), {
    allowedWorkspaceRoots: [repoDir],
  });
  assert.equal(outside.ok, false);
  assert.match(outside.error ?? "", /allowed root/i);

  for (const allowedWorkspaceRoots of [[path.join(root, "gone")], []]) {
    const noRoots = validateWorkspaceDir(repoDir, { allowedWorkspaceRoots });
    assert.equal(noRoots.ok, false, "no usable approved folder must not allow every folder");
  }
  for (const entry of ["", "   ", ".", null, 7]) {
    const hostDir = validateWorkspaceDir(process.cwd(), {
      allowedWorkspaceRoots: [entry] as string[],
    });
    assert.equal(hostDir.ok, false, `${JSON.stringify(entry)} must not approve the host's folder`);
  }

  const older = { allowedWorkspaceRoots: [root], defaultWorkspace: repoDir };
  assert.equal(validateWorkspaceDir("", older).ok, false, "an older setup's default is not used");

  const missing = validateWorkspaceDir(path.join(root, "nope"), {
    allowedWorkspaceRoots: [root],
  });
  assert.equal(missing.ok, false);

  const editParams = {
    toolCall: { kind: "edit", title: "Edit file" },
    options: [
      { optionId: "allow", kind: "allow_once" },
      { optionId: "reject", kind: "reject_once" },
    ],
  };
  assert.deepEqual(chooseAcpPermission(editParams, "workspace-write"), {
    outcome: "selected",
    optionId: "allow",
  });
  assert.deepEqual(chooseAcpPermission(editParams, "read-only"), {
    outcome: "selected",
    optionId: "reject",
  });
});

test("Native host runtime runs 2-turn streaming ACP session with permission approval and clean close", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-native-acp-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  mkdirSync(path.join(tmpDir, ".git"), { recursive: true });

  const fakeAcpScript = path.join(tmpDir, "fake-acp.mjs");
  writeFileSync(
    fakeAcpScript,
    `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
let turn = 0;
let pendingPromptId = null;
let pendingSessionId = null;

function send(msg) { process.stdout.write(JSON.stringify(msg) + "\\n"); }

rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: true } } },
    });
    return;
  }
  if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-s-1" } });
    return;
  }
  if (msg.method === "session/prompt") {
    turn++;
    pendingPromptId = msg.id;
    pendingSessionId = msg.params.sessionId;
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: pendingSessionId, update: { sessionUpdate: "agent_thought_chunk", content: { type: "text", text: "Checking file" } } },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: pendingSessionId, update: { sessionUpdate: "tool_call", toolCallId: "t1", kind: "edit", title: "Patch button", status: "in_progress" } },
    });
    send({
      jsonrpc: "2.0",
      id: 900 + turn,
      method: "session/request_permission",
      params: {
        sessionId: pendingSessionId,
        toolCall: { toolCallId: "t1", kind: "edit", title: "Patch button" },
        options: [{ optionId: "allow_1", kind: "allow_once" }, { optionId: "deny_1", kind: "reject_once" }],
      },
    });
    return;
  }
  if (!msg.method && msg.id >= 900) {
    const approved = msg.result?.outcome?.optionId === "allow_1";
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: pendingSessionId, update: { sessionUpdate: "tool_call_update", toolCallId: "t1", status: approved ? "completed" : "failed" } },
    });
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: pendingSessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Turn " + turn + " approved=" + approved } } },
    });
    send({ jsonrpc: "2.0", id: pendingPromptId, result: { stopReason: "end_turn" } });
  }
});
`,
  );

  const sent: Array<Record<string, unknown>> = [];
  const config = {
    allowedWorkspaceRoots: [tmpDir],
    providers: {
      "claude-acp": {
        id: "claude-acp",
        label: "Fake Claude",
        command: process.execPath,
        args: [fakeAcpScript],
        env: {},
      },
    },
  };
  const manager = new AcpSessionManager({ config });
  const runtime = createNativeHostRuntime({
    config,
    manager,
    send: (m: Record<string, unknown>) => sent.push(m),
  });
  t.after(() => runtime.dispose());

  await runtime.handleMessage({ reqId: "d1", action: "discover" });
  const disc = sent.find((m) => m.reqId === "d1") as {
    result: { available: boolean; providers: Array<{ id: string; installed: boolean }> };
  };
  assert.equal(disc.result.available, true);
  assert.equal(disc.result.providers.find((p) => p.id === "claude-acp")?.installed, true);

  await runtime.handleMessage({
    reqId: "p1",
    action: "prompt",
    providerId: "claude-acp",
    cwd: tmpDir,
    permissionMode: "workspace-write",
    prompt: "Fix spacing",
  });
  const p1Events = sent
    .filter((m) => m.reqId === "p1" && m.type === "event")
    .map((m) => m.event as Record<string, unknown>);
  const sessionId = (p1Events.find((e) => e.type === "session") as { sessionId: string }).sessionId;
  assert.ok(sessionId);
  assert.ok(p1Events.some((e) => e.type === "text" && e.delta === "Turn 1 approved=true"));

  await runtime.handleMessage({
    reqId: "p2",
    action: "prompt",
    providerId: "claude-acp",
    cwd: tmpDir,
    permissionMode: "workspace-write",
    sessionId,
    prompt: "Follow up",
  });
  const p2Events = sent
    .filter((m) => m.reqId === "p2" && m.type === "event")
    .map((m) => m.event as Record<string, unknown>);
  assert.equal(
    (p2Events.find((e) => e.type === "session") as { sessionId: string }).sessionId,
    sessionId,
    "Second turn should reuse live ACP session",
  );
  assert.ok(p2Events.some((e) => e.type === "text" && e.delta === "Turn 2 approved=true"));

  await runtime.handleMessage({ reqId: "c1", action: "close_session", sessionId });
  const ack = sent.find((m) => m.reqId === "c1") as { ok: boolean };
  assert.equal(ack.ok, true);
});

test("the host reopens a session its agent saved, also after a restart or permission change", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-native-resume-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const agent = path.join(tmpDir, "saving-acp.mjs");
  // Remembers prompts on disk, like the real agents. CAPS says how it can reopen a session.
  writeFileSync(
    agent,
    `
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import readline from "node:readline";
const caps = JSON.parse(process.env.CAPS);
const file = (id) => process.env.STORE + "/" + id + ".json";
const send = (msg) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...msg }) + "\\n");
const say = (sessionId, text) =>
  send({ method: "session/update", params: { sessionId, update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } } } });
readline.createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: caps } });
  } else if (method === "session/new") {
    const sessionId = "saved-" + process.pid;
    writeFileSync(file(sessionId), "[]");
    send({ id, result: { sessionId } });
  } else if (method === "session/resume" || method === "session/load") {
    if (!existsSync(file(params.sessionId))) {
      send({ id, error: { code: -32002, message: "not found" } });
      return;
    }
    if (method === "session/load") say(params.sessionId, "REPLAYED");
    send({ id, result: null });
  } else if (method === "session/set_mode") {
    send({ id, result: {} });
  } else if (method === "session/prompt") {
    const seen = [...JSON.parse(readFileSync(file(params.sessionId), "utf8")), params.prompt[0].text];
    writeFileSync(file(params.sessionId), JSON.stringify(seen));
    say(params.sessionId, seen.join(","));
    send({ id, result: { stopReason: "end_turn" } });
  }
});
`,
  );
  const run = async (
    caps: object,
    requests: { prompt: string; sessionId?: string; permissionMode?: string; restart?: boolean }[],
  ) => {
    const config = {
      allowedWorkspaceRoots: [tmpDir],
      providers: {
        "claude-acp": {
          id: "claude-acp",
          label: "Saving agent",
          command: process.execPath,
          args: [agent],
          env: { CAPS: JSON.stringify(caps), STORE: tmpDir },
        },
      },
    };
    const sent: { event?: { type: string; sessionId?: string; delta?: string } }[] = [];
    const startHost = () =>
      createNativeHostRuntime({
        config,
        manager: new AcpSessionManager({ config }),
        send: (m: (typeof sent)[number]) => sent.push(m),
      });
    let host = startHost();
    let sessionId: string | undefined;
    const answers: { text?: string; sessionId?: string }[] = [];
    for (const { restart, ...request } of requests) {
      if (restart) {
        host.dispose();
        host = startHost();
      }
      sent.length = 0;
      await host.handleMessage({
        reqId: "p",
        action: "prompt",
        providerId: "claude-acp",
        cwd: tmpDir,
        ...(sessionId ? { sessionId } : {}),
        ...request,
      });
      sessionId = sent.find((m) => m.event?.type === "session")?.event?.sessionId;
      const text = sent.filter((m) => m.event?.type === "text").map((m) => m.event?.delta).join("");
      answers.push({ text, sessionId });
    }
    host.dispose();
    return answers;
  };

  for (const caps of [
    { loadSession: true, sessionCapabilities: { resume: {} } },
    { loadSession: true },
  ]) {
    const [first, restarted, readOnly] = await run(caps, [
      { prompt: "one" },
      { prompt: "two", restart: true },
      { prompt: "three", permissionMode: "read-only" },
    ]);
    assert.deepEqual(restarted, { text: "one,two", sessionId: first?.sessionId });
    assert.deepEqual(readOnly, { text: "one,two,three", sessionId: first?.sessionId });
  }

  const cannot = await run({}, [{ prompt: "one" }, { prompt: "two", restart: true }]);
  assert.equal(cannot[1]?.text, "two");
  assert.notEqual(cannot[1]?.sessionId, cannot[0]?.sessionId);
  const [gone] = await run({ loadSession: true }, [{ prompt: "one", sessionId: "missing" }]);
  assert.equal(gone?.text, "one");
  assert.notEqual(gone?.sessionId, "missing");
});

test("installNativeHost registers com.page_tools.acp manifest and uninstallNativeHost removes it", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-host-install-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const profileDir = path.join(tmpDir, "ChromeProfile");
  const runtimeDir = path.join(tmpDir, "runtime");

  const installed = await installNativeHost({
    profileDir,
    runtimeDir,
    allowedWorkspaceRoots: [tmpDir],
    providersOverride: {},
  });
  assert.equal(installed.hostName, NATIVE_HOST_NAME);
  assert.equal(installed.extensionId, EXTENSION_ID);
  assert.ok(existsSync(installed.nativeManifestPath));
  assert.ok(existsSync(installed.configPath));
  assert.ok(existsSync(installed.launcherPath));

  const manifestJson = JSON.parse(readFileSync(installed.nativeManifestPath, "utf8"));
  assert.equal(manifestJson.name, NATIVE_HOST_NAME);
  assert.equal(manifestJson.path, installed.launcherPath);
  assert.deepEqual(manifestJson.allowed_origins, [
    `chrome-extension://${EXTENSION_ID}/`,
  ]);

  const config = () => JSON.parse(readFileSync(installed.configPath, "utf8"));
  const before = config();
  const extra = "a".repeat(32);
  const second = await installNativeHost({
    profileDir: path.join(tmpDir, "BraveProfile"),
    runtimeDir,
    extraExtensionIds: [extra],
    providersOverride: {},
  });
  assert.deepEqual(second.allowedWorkspaceRoots, [os.homedir()]);
  assert.deepEqual(config(), before, "another browser keeps its own approved folders");
  assert.equal(manifestJson.path, installed.launcherPath);

  // For example after a Node upgrade.
  const again = await installNativeHost({ profileDir, runtimeDir, providersOverride: {} });
  assert.deepEqual(again.allowedWorkspaceRoots, [tmpDir]);

  const removed = await uninstallNativeHost({ profileDir, runtimeDir });
  assert.equal(removed.removed, true);
  assert.equal(existsSync(installed.nativeManifestPath), false);
  assert.equal(existsSync(installed.configPath), false);
  assert.ok(existsSync(second.configPath), "the other browser stays installed");
});

test("installing again keeps what the shared settings of earlier versions approved", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-host-install-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));
  const profileDir = path.join(tmpDir, "Profile");
  const runtimeDir = path.join(tmpDir, "runtime");
  const extra = "b".repeat(32);
  const manifests = path.join(profileDir, "NativeMessagingHosts");
  mkdirSync(manifests, { recursive: true });
  mkdirSync(runtimeDir);
  writeFileSync(
    path.join(manifests, `${NATIVE_HOST_NAME}.json`),
    JSON.stringify({ path: path.join(runtimeDir, "launch.sh") }),
  );
  writeFileSync(
    path.join(runtimeDir, "config.json"),
    JSON.stringify({
      allowedWorkspaceRoots: [tmpDir],
      allowedOrigins: [`chrome-extension://${EXTENSION_ID}/`, `chrome-extension://${extra}/`],
    }),
  );
  const installed = await installNativeHost({ profileDir, runtimeDir, providersOverride: {} });
  assert.deepEqual(installed.allowedWorkspaceRoots, [tmpDir]);
  assert.deepEqual(installed.allowedOrigins.length, 2);
});

test("file site keys preserve directories, drive letters and UNC hosts", () => {
  assert.equal(siteOrigin("file:///index.html"), "file:///");
  assert.equal(siteOrigin("file:///C:/My%20Project/one.html?x=1#other"), "file:///C:/My%20Project/");
  assert.equal(siteOrigin("file:///C:/My%20Project/"), "file:///C:/My%20Project/");
  assert.notEqual(siteOrigin("file:///C:/app/index.html"), siteOrigin("file:///D:/app/index.html"));
  assert.notEqual(siteOrigin("file://one/share/index.html"), siteOrigin("file://two/share/index.html"));
  assert.notEqual(siteOrigin("file://one/share/index.html"), siteOrigin("file://one/share-old/index.html"));
  assert.equal(localPort("file://127.0.0.1/share/"), undefined);
  assert.equal(siteOrigin("http://localhost:3000/app"), "http://localhost:3000");
  assert.equal(siteOrigin("https://localhost/app"), "https://localhost");
  assert.equal(localPort("http://localhost:3000"), 3000);
  assert.equal(localPort("https://localhost"), 443);
});

test("file discovery accepts absolute native directories without rewriting their boundaries", () => {
  const win = { os: "win" };
  const mac = { os: "mac" };
  assert.equal(localFileFolder("file:///C:/My%20Project/", win), "C:/My Project/");
  assert.equal(localFileFolder("file:///Users/me/project%25/", mac), "/Users/me/project%/");
  assert.equal(localFileFolder("file://server/share/", mac), undefined);
  assert.equal(localFileFolder("file://./share/", win), undefined);
  assert.equal(localFileFolder("file:///C:/a%5Cb/", win), undefined);
  assert.equal(localFileFolder("file:///a%2Fb/", mac), undefined);
  assert.equal(localFileFolder("file:///no-drive/", win), undefined);
});

test("background service worker injects scripts on action click, isolates A2A secrets, and streams direct A2A SSE", async (t) => {
  const seenAuthHeaders: Array<string | undefined> = [];
  const server = http.createServer((req, res) => {
    if (req.url === "/.well-known/agent-card.json") {
      seenAuthHeaders.push(req.headers.authorization);
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          name: "Direct Ext A2A",
          url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/rpc`,
          capabilities: { streaming: true },
        }),
      );
      return;
    }
    if (req.url === "/rpc" && req.method === "POST") {
      seenAuthHeaders.push(req.headers.authorization);
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.write(
        `data: ${JSON.stringify({
          jsonrpc: "2.0",
          id: "1",
          result: {
            kind: "status-update",
            taskId: "task-9",
            contextId: "ctx-9",
            status: {
              state: "completed",
              message: {
                role: "agent",
                parts: [{ kind: "text", text: "Direct A2A SSE ok" }],
              },
            },
            final: true,
          },
        })}\n\n`,
      );
      res.end();
      return;
    }
    res.writeHead(404);
    res.end();
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => server.close());
  const portNum = (server.address() as AddressInfo).port;
  const baseUrl = `http://127.0.0.1:${portNum}`;

  const localStore: Record<string, unknown> = {};
  const sessionStore: Record<string, unknown> = {};
  const injections: Array<{ tabId: number; files?: string[]; world?: string }> = [];
  let tabInjected = false;
  let toggleCount = 0;

  let onActionClicked: ((tab: { id?: number; url?: string }) => void | Promise<void>) | undefined;
  let onMessage:
    | ((
        msg: unknown,
        sender: { tab?: { id?: number; windowId?: number }; url?: string },
        sendResponse: (res?: unknown) => void,
      ) => boolean | void)
    | undefined;
  let onConnect: ((port: ChromePort) => void) | undefined;

  const mockChrome: ChromeApi = {
    runtime: {
      id: EXTENSION_ID,
      getURL: (file) => file,
      sendMessage: (async () => undefined) as ChromeApi["runtime"]["sendMessage"],
      connect: () => {
        throw new Error("unused");
      },
      connectNative: () => {
        throw new Error("Specified native messaging host not found.");
      },
      onMessage: {
        addListener: (cb) => {
          onMessage = cb;
        },
      },
      onConnect: {
        addListener: (cb) => {
          onConnect = cb;
        },
      },
    },
    tabs: {
      getCurrent: async () => undefined,
      connect: () => {
        throw new Error("unused");
      },
      sendMessage: (async (_tabId: number, msg: unknown) => {
        if (!tabInjected) throw new Error("Receiving end does not exist.");
        if ((msg as { type: string }).type === "toggle_overlay") toggleCount++;
        return { ok: true };
      }) as ChromeApi["tabs"]["sendMessage"],
      captureVisibleTab: async () => "data:image/jpeg;base64,ZmFrZQ==",
    },
    action: {
      onClicked: {
        addListener: (cb) => {
          onActionClicked = cb;
        },
      },
      setBadgeText: async () => {},
      setBadgeBackgroundColor: async () => {},
    },
    scripting: {
      executeScript: async (inj) => {
        // The first injection only asks the page where it is.
        if (!inj.files) return [{ result: "http://127.0.0.1:4318", documentId: "doc-1" }];
        injections.push({ tabId: inj.target.tabId, files: inj.files, world: inj.world });
        if (inj.files?.includes("content.js")) tabInjected = true;
        return [];
      },
    },
    storage: {
      local: {
        get: async (keys) => {
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = localStore[k];
            return out;
          }
          return { ...localStore };
        },
        set: async (items) => {
          Object.assign(localStore, items);
        },
        remove: async () => {},
      },
      session: {
        get: async (keys) => {
          if (Array.isArray(keys)) {
            const out: Record<string, unknown> = {};
            for (const k of keys) out[k] = sessionStore[k];
            return out;
          }
          return { ...sessionStore };
        },
        set: async (items) => {
          Object.assign(sessionStore, items);
        },
        remove: async () => {},
      },
    },
  };

  initBackground(mockChrome);

  // 1. First click injects main-probe (MAIN) + content (ISOLATED); second click toggles
  await onActionClicked?.({ id: 7, url: "http://127.0.0.1:4318/" });
  assert.deepEqual(injections, [
    { tabId: 7, files: ["main-probe.js"], world: "MAIN" },
    { tabId: 7, files: ["content.js"], world: "ISOLATED" },
  ]);
  await onActionClicked?.({ id: 7, url: "http://127.0.0.1:4318/" });
  assert.equal(toggleCount, 1);

  const callFromPage = (req: unknown) =>
    new Promise<BgResponse>((resolve) => {
      onMessage?.(
        req,
        { tab: { id: 7, windowId: 1 }, url: "http://127.0.0.1:4318/" },
        (res) => resolve(res as BgResponse),
      );
    });
  const callFromOptions = (req: unknown) =>
    new Promise<BgResponse>((resolve) => {
      onMessage?.(
        req,
        { url: `chrome-extension://${EXTENSION_ID}/options.html` },
        (res) => resolve(res as BgResponse),
      );
    });

  // 2. Per-origin workspace & extension-origin-only A2A secret isolation
  const crossSite = await callFromPage({
    type: "set_origin_workspace",
    origin: "http://localhost:3000",
    cwd: "/Users/dev/other-project",
  });
  assert.equal(crossSite.ok, false, "a page cannot set another site's folder");
  await callFromOptions({
    type: "set_origin_workspace",
    origin: "http://localhost:3000",
    cwd: "/Users/dev/other-project",
  });
  await callFromPage({
    type: "set_origin_workspace",
    origin: "http://127.0.0.1:4318",
    cwd: "/Users/dev/this-project",
  });

  const rejectedPageSecret = await callFromPage({
    type: "add_a2a_target",
    target: {
      id: "a2a:1",
      protocol: "a2a",
      name: "Direct Ext A2A",
      url: baseUrl,
      rpcUrl: `${baseUrl}/rpc`,
      auth: { kind: "bearer", token: "secret-token-123" },
    },
  });
  assert.equal(
    rejectedPageSecret.ok,
    false,
    "Inspected-page content scripts must not write A2A auth secrets",
  );

  const rejectedPageDiscover = await callFromPage({
    type: "discover_a2a",
    url: baseUrl,
    auth: { kind: "bearer", token: "secret-token-123" },
  });
  assert.equal(
    rejectedPageDiscover.ok,
    false,
    "Inspected-page content scripts must not run authenticated A2A discovery",
  );

  const savedFromOptions = await callFromOptions({
    type: "add_a2a_target",
    target: {
      id: "a2a:1",
      protocol: "a2a",
      name: "Direct Ext A2A",
      url: baseUrl,
      rpcUrl: `${baseUrl}/rpc`,
      auth: { kind: "bearer", token: "secret-token-123" },
    },
  });
  assert.equal(savedFromOptions.ok, true);
  assert.ok(
    !JSON.stringify(localStore).includes("secret-token-123"),
    "A2A auth secrets must never be stored in chrome.storage.local",
  );

  // A page can add agents without credentials. It cannot point a saved agent, whose
  // credentials would follow, at another address.
  const target = { protocol: "a2a", name: "Public A2A", url: baseUrl, rpcUrl: `${baseUrl}/rpc` };
  const movedRpcUrl = "https://elsewhere.example/rpc";
  const moved = await callFromPage({
    type: "add_a2a_target",
    target: { ...target, id: "a2a:1", rpcUrl: movedRpcUrl },
    confirmedRpcUrl: movedRpcUrl,
  });
  assert.equal(moved.ok, false);
  await Promise.all([
    callFromPage({ type: "add_a2a_target", target: { ...target, id: "a2a:2" } }),
    callFromOptions({ type: "add_a2a_target", target: { ...target, id: "a2a:3" } }),
  ]);

  const splitTarget = { ...target, id: "a2a:4", url: `http://localhost:${portNum}` };
  const addSplit = { type: "add_a2a_target", target: splitTarget };
  assert.equal((await callFromPage(addSplit)).ok, false);
  assert.equal((await callFromOptions(addSplit)).ok, false);
  assert.equal((await callFromPage({
    ...addSplit,
    confirmedRpcUrl: `${baseUrl}/old-rpc`,
  })).ok, false, "confirming a different address does not authorize this one");
  assert.equal((await callFromOptions({
    ...addSplit,
    target: { ...splitTarget, auth: { kind: "bearer", token: "split-secret" } },
    confirmedRpcUrl: splitTarget.rpcUrl,
  })).ok, false, "credentials cannot be saved for a split origin, even with confirmation");
  assert.equal((await callFromPage({
    ...addSplit,
    confirmedRpcUrl: splitTarget.rpcUrl,
  })).ok, true);

  const storageRes = await callFromPage({ type: "get_storage_state" });
  assert.equal(storageRes.ok, true);
  const state = (storageRes as { ok: true; data: ExtensionStorageState }).data;
  assert.deepEqual(
    state.workspaces,
    { "http://127.0.0.1:4318": "/Users/dev/this-project" },
    "a page sees its own folder only",
  );
  assert.equal(
    state.a2aTargets[0]?.auth,
    undefined,
    "get_storage_state must never return raw A2A auth secrets to content scripts",
  );
  assert.deepEqual(state.a2aTargets.map(({ id }) => id), ["a2a:1", "a2a:2", "a2a:3", "a2a:4"]);
  assert.equal(state.a2aTargets[0]?.rpcUrl, `${baseUrl}/rpc`);
  assert.equal(state.a2aTargets[3]?.url, splitTarget.url);
  assert.equal(state.a2aTargets[3]?.rpcUrl, splitTarget.rpcUrl);
  assert.equal(state.a2aAuthKinds?.["a2a:1"], "bearer");
  assert.equal(state.a2aAuthKinds?.["a2a:2"], undefined);

  // UI preferences: defaults, concurrent patches from two tabs, and invalid values
  assert.deepEqual(state.uiPrefs, DEFAULT_UI_PREFS);
  await Promise.all([
    callFromPage({ type: "save_ui_prefs", prefs: { theme: "paper" } }),
    callFromOptions({
      type: "save_ui_prefs",
      prefs: { layout: "sidebar", sidebarSide: "left" },
    }),
  ]);
  await callFromPage({
    type: "save_ui_prefs",
    prefs: { theme: "neon", sidebarWidth: 9999, floatingPos: { x: "1" } },
  });
  const prefsRes = await callFromPage({ type: "get_storage_state" });
  assert.deepEqual(
    (prefsRes as { ok: true; data: ExtensionStorageState }).data.uiPrefs,
    {
      theme: "paper",
      layout: "sidebar",
      sidebarSide: "left",
      sidebarWidth: 720,
      floatingPos: null,
    },
  );

  // 3. Direct A2A discovery + SSE streaming over port (service worker hydrates secret from session storage)
  const discRes = await callFromOptions({
    type: "discover_a2a",
    url: baseUrl,
    auth: { kind: "bearer", token: "secret-token-123" },
  });
  assert.equal(discRes.ok, true);

  const shown = Promise.withResolvers<string>();
  const resultReady = Promise.withResolvers<
    Extract<AgentPortServerMessage, { type: "result" }>
  >();
  let bgPortMsgCb: ((m: unknown) => void) | undefined;
  const mockPort: ChromePort = {
    name: AGENT_STREAM_PORT,
    sender: { url: "http://127.0.0.1:4318/", tab: { id: 7 } },
    postMessage: (m) => {
      const msg = m as AgentPortServerMessage;
      if (msg.type === "chat") shown.resolve(msg.chat.id);
      if (msg.type === "result") {
        resultReady.resolve(msg);
      }
    },
    disconnect: () => {},
    onMessage: {
      addListener: (cb) => {
        bgPortMsgCb = cb;
      },
      removeListener: () => {},
    },
    onDisconnect: {
      addListener: () => {},
      removeListener: () => {},
    },
  };
  onConnect?.(mockPort);

  bgPortMsgCb?.({ type: "attach", folder: "/Users/dev/this-project" });
  bgPortMsgCb?.({
    type: "start_a2a_turn",
    requestId: "req-a2a-1",
    chatId: await shown.promise,
    followUpText: "Check button contrast",
    turn: {
      targetId: "a2a:1",
      agentName: "Direct Ext A2A",
      isFollowUp: false,
      draft: "Check button contrast",
      userTurnId: "u1",
      assistantTurnId: "a1",
      userText: "Check button contrast",
      notices: [],
      delivery: { marks: [], shotIds: [] },
    },
  } satisfies AgentPortClientMessage);

  const resultMsg = await resultReady.promise;
  assert.equal(resultMsg.result.status, "completed");
  assert.equal(resultMsg.result.text, "Direct A2A SSE ok");
  assert.equal(resultMsg.result.usedTransport, "direct");
  assert.deepEqual(
    seenAuthHeaders,
    ["Bearer secret-token-123", "Bearer secret-token-123"],
    "Service worker must hydrate session-only bearer auth for options discovery and A2A turns",
  );
});

test("dock geometry keeps the composer on screen and opens panels into free space", () => {
  const dock = { width: 820, height: 120 };
  const viewport = { width: 1280, height: 800 };

  // Dragged past the top-left corner: clamped, and anchored to the top so panels open below.
  const topLeft = anchorFloatingDock({ left: -200, top: -50 }, dock, viewport);
  assert.deepEqual(topLeft, { x: 12, edge: "top", offset: 12 });

  const bottomRight = anchorFloatingDock({ left: 5000, top: 5000 }, dock, viewport);
  assert.deepEqual(bottomRight, { x: 448, edge: "bottom", offset: 12 });

  // A position saved in a large window still fits a small one.
  const small = { width: 600, height: 400 };
  const smallDock = { width: 576, height: 160 };
  const fitted = resolveFloatingDock(
    { x: 448, edge: "bottom", offset: 390 },
    smallDock,
    small,
    false,
  );
  assert.equal(fitted.left, 12);
  assert.equal(fitted.edge, "top", "Pushed into the top half, it must open panels below");
  assert.equal(fitted.offset, 12);
  assert.ok(fitted.panelMaxHeight >= 200);

  // Wherever it was saved, the composer, sub-bar and open panel fit after a resize.
  for (const edge of ["top", "bottom"] as const) {
    for (const offset of [12, 200, 390, 700]) {
      for (const height of [400, 500, 800, 1200]) {
        for (const hasSubBar of [false, true]) {
          const fit = resolveFloatingDock(
            { x: 448, edge, offset },
            smallDock,
            { width: 600, height },
            hasSubBar,
          );
          const used =
            fit.offset + smallDock.height + fit.panelMaxHeight + 8 + (hasSubBar ? 52 : 0);
          const at = `${edge} ${offset} in ${height}px, sub-bar ${hasSubBar}`;
          assert.ok(fit.offset >= 12 && used <= height - 12, `${at}: overflows`);
          assert.ok(
            fit.offset + smallDock.height / 2 <= height / 2,
            `${at}: panel opens into the smaller side`,
          );
        }
      }
    }
  }

  assert.equal(detectEdgeSnap(-4, 1280), "left");
  assert.equal(detectEdgeSnap(1275, 1280), "right");
  assert.equal(
    detectEdgeSnap(topLeft.x + 24, 1280),
    null,
    "Parking the dock flush left must not dock it",
  );

  assert.equal(clampSidebarWidth(9999, 2000), 720);
  assert.equal(clampSidebarWidth(9999, 800), 400);
  assert.equal(clampSidebarWidth(10, 1440), 340);
  assert.equal(clampSidebarWidth(400, 320), 320);

  assert.equal(sidebarPaneWidth(400, 1440), 400, "the page makes room for the sidebar");
  assert.equal(sidebarPaneWidth(340, 420), 0, "a page without room is covered instead");
});

test("every theme keeps text, accent, and danger colors readable on its surfaces", () => {
  const luminance = (hex: string) => {
    const [r, g, b] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a: string, b: string) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const { id, tokens } of THEMES) {
    for (const surface of ["well", "bg", "panel"] as const) {
      for (const ink of ["text", "text2", "muted", "accent", "danger"] as const) {
        const ratio = contrast(tokens[ink], tokens[surface]);
        assert.ok(ratio >= 4.5, `${id}: ${ink} on ${surface} is ${ratio.toFixed(2)}`);
      }
    }
    assert.ok(contrast(tokens.accentInk, tokens.accent) >= 4.5, `${id}: accentInk`);
  }
});

test("PageToolsController respects Shadow DOM editable inputs via composedPath() on keydown", () => {
  const prevHtmlElement = globalThis.HTMLElement;
  class FakeHTMLElement {
    tagName: string;
    isContentEditable = false;
    constructor(tagName: string) {
      this.tagName = tagName;
    }
  }
  (globalThis as unknown as { HTMLElement: unknown }).HTMLElement = FakeHTMLElement;

  try {
    const winListeners = new Map<string, Set<(e: unknown) => void>>();
    const fakeWin = {
      innerWidth: 1280,
      innerHeight: 800,
      scrollX: 0,
      scrollY: 0,
      location: { href: "http://localhost:3000/" },
      addEventListener: (type: string, fn: (e: unknown) => void) => {
        let set = winListeners.get(type);
        if (!set) {
          set = new Set();
          winListeners.set(type, set);
        }
        set.add(fn);
      },
      removeEventListener: (type: string, fn: (e: unknown) => void) => {
        winListeners.get(type)?.delete(fn);
      },
    } as unknown as Window;
    const fakeDoc = {
      title: "Test",
      body: {
        classList: {
          add: () => {},
          remove: () => {},
        },
      },
    } as unknown as Document;

    const ctrl = new PageToolsController({
      modes: [createDesignWorkMode({ id: "workspace", defaultTool: "cursor" })],
      transport: createCallbackTransport(async () => undefined, "noop"),
    });
    ctrl.attachWindow(fakeWin, fakeDoc);
    ctrl.startMode("workspace");
    assert.equal(ctrl.getState().activeTool, "cursor");

    const shadowHost = new FakeHTMLElement("DIV");
    const shadowTextarea = new FakeHTMLElement("TEXTAREA");
    for (const fn of winListeners.get("keydown") ?? []) {
      fn({
        key: "3",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        target: shadowHost,
        composedPath: () => [shadowTextarea, shadowHost],
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    }
    assert.equal(
      ctrl.getState().activeTool,
      "cursor",
      "Typing '3' inside a Shadow DOM textarea must not switch tools",
    );

    ctrl.dispose();

    // Closed ShadowRoot: window composedPath() stops at hostEl, so overlayRoot.activeElement protects inputs
    const closedRoot = { activeElement: shadowTextarea } as unknown as ShadowRoot;
    const closedCtrl = new PageToolsController({
      modes: [createDesignWorkMode({ id: "workspace", defaultTool: "cursor" })],
      transport: createCallbackTransport(async () => undefined, "noop"),
      overlayRoot: closedRoot,
    });
    closedCtrl.attachWindow(fakeWin, fakeDoc);
    closedCtrl.startMode("workspace");
    for (const fn of winListeners.get("keydown") ?? []) {
      fn({
        key: "3",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        target: shadowHost,
        composedPath: () => [shadowHost],
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    }
    assert.equal(
      closedCtrl.getState().activeTool,
      "cursor",
      "Typing '3' inside a closed ShadowRoot textarea must not switch tools",
    );

    // Non-editable toolbar button focused inside closed ShadowRoot still allows tool shortcuts
    (closedRoot as unknown as { activeElement: unknown }).activeElement =
      new FakeHTMLElement("BUTTON");
    for (const fn of winListeners.get("keydown") ?? []) {
      fn({
        key: "3",
        metaKey: false,
        ctrlKey: false,
        altKey: false,
        target: shadowHost,
        composedPath: () => [shadowHost],
        preventDefault: () => {},
        stopPropagation: () => {},
      });
    }
    assert.equal(
      closedCtrl.getState().activeTool,
      "comment",
      "Shortcut '3' should still switch tools when a non-editable button is focused in closed ShadowRoot",
    );

    closedCtrl.dispose();
  } finally {
    (globalThis as unknown as { HTMLElement: unknown }).HTMLElement =
      prevHtmlElement;
  }
});

/** A dock connected to the background, with its empty chat open. */
async function createBackgroundAcpHarness(
  onNativeMessage: (msg: unknown, emitFromHost: (res: unknown) => void) => void,
  site: { url: string; workspaces: Record<string, string> },
) {
  let onConnect: ((port: ChromePort) => void) | undefined;
  const nativeMsgListeners = new Set<(msg: unknown) => void>();
  const nativeDisconnectListeners = new Set<() => void>();
  const sentToHost: unknown[] = [];

  const emitFromHost = (msg: unknown) => {
    for (const fn of [...nativeMsgListeners]) {
      fn(msg);
    }
  };

  const nativePort: ChromePort = {
    name: NATIVE_HOST_NAME,
    postMessage: (msg) => {
      sentToHost.push(msg);
      onNativeMessage(msg, emitFromHost);
    },
    disconnect: () => {
      for (const fn of [...nativeDisconnectListeners]) fn();
    },
    onMessage: {
      addListener: (cb) => nativeMsgListeners.add(cb),
      removeListener: (cb) => nativeMsgListeners.delete(cb),
    },
    onDisconnect: {
      addListener: (cb) => nativeDisconnectListeners.add(cb),
      removeListener: (cb) => nativeDisconnectListeners.delete(cb),
    },
  };

  const mockChrome: ChromeApi = {
    runtime: {
      id: EXTENSION_ID,
      getURL: (file) => file,
      sendMessage: (async () => undefined) as ChromeApi["runtime"]["sendMessage"],
      connect: () => {
        throw new Error("unused");
      },
      connectNative: () => nativePort,
      onMessage: { addListener: () => {} },
      onConnect: {
        addListener: (cb) => {
          onConnect = cb;
        },
      },
    },
    tabs: {
      getCurrent: async () => undefined,
      connect: () => {
        throw new Error("unused");
      },
      sendMessage: (async () => ({ ok: true })) as ChromeApi["tabs"]["sendMessage"],
      captureVisibleTab: async () => "data:image/jpeg;base64,ZmFrZQ==",
    },
    action: {
      onClicked: { addListener: () => {} },
    },
    scripting: {
      executeScript: async () => [],
    },
    storage: {
      local: {
        get: async () => ({
          pt_ext_workspaces_v1: site.workspaces,
        }),
        set: async () => {},
        remove: async () => {},
      },
    },
  };

  initBackground(mockChrome);

  const clientMessages: AgentPortServerMessage[] = [];
  const bgMsgListeners = new Set<(msg: unknown) => void>();
  const bgDisconnectListeners = new Set<() => void>();
  const waiters: Array<(msg: AgentPortServerMessage) => void> = [];

  const contentPort: ChromePort = {
    name: AGENT_STREAM_PORT,
    sender: { url: site.url, tab: { id: 1, url: site.url } },
    postMessage: (raw) => {
      const msg = raw as AgentPortServerMessage;
      clientMessages.push(msg);
      for (const fn of [...waiters]) fn(msg);
    },
    disconnect: () => {
      for (const fn of [...bgDisconnectListeners]) fn();
    },
    onMessage: {
      addListener: (cb) => bgMsgListeners.add(cb),
      removeListener: (cb) => bgMsgListeners.delete(cb),
    },
    onDisconnect: {
      addListener: (cb) => bgDisconnectListeners.add(cb),
      removeListener: (cb) => bgDisconnectListeners.delete(cb),
    },
  };

  onConnect?.(contentPort);

  const sendFromDrawer = (msg: unknown) => {
    for (const fn of [...bgMsgListeners]) fn(msg);
  };
  let chatId = "";
  const start = ({
    requestId,
    cwd,
    prompt,
    providerId = "claude-acp",
    isFollowUp = false,
  }: {
    requestId: string;
    cwd: string;
    prompt: string;
    providerId?: string;
    isFollowUp?: boolean;
  }) =>
    sendFromDrawer({
      type: "start_acp_turn",
      requestId,
      chatId,
      providerId,
      cwd,
      permissionMode: "workspace-write",
      prompt,
      turn: {
        targetId: `acp:${providerId}`,
        agentName: providerId,
        isFollowUp,
        draft: prompt,
        cwd,
        permissionMode: "workspace-write",
        userTurnId: `u-${requestId}`,
        assistantTurnId: `a-${requestId}`,
        userText: prompt,
        notices: [],
        delivery: { marks: [], shotIds: [] },
      },
    } satisfies AgentPortClientMessage);

  const waitForMessage = (
    predicate: (msg: AgentPortServerMessage) => boolean,
    timeoutMs = 5_000,
  ) =>
    new Promise<AgentPortServerMessage>((resolve, reject) => {
      const existing = clientMessages.find(predicate);
      if (existing) {
        resolve(existing);
        return;
      }
      const timer = setTimeout(() => {
        const idx = waiters.indexOf(onMsg);
        if (idx >= 0) waiters.splice(idx, 1);
        reject(new Error("Timed out waiting for AgentPortServerMessage"));
      }, timeoutMs);
      const onMsg = (msg: AgentPortServerMessage) => {
        if (!predicate(msg)) return;
        clearTimeout(timer);
        const idx = waiters.indexOf(onMsg);
        if (idx >= 0) waiters.splice(idx, 1);
        resolve(msg);
      };
      waiters.push(onMsg);
    });

  const attach = async (folder: string) => {
    const seen = clientMessages.length;
    sendFromDrawer({ type: "attach", folder });
    const shown = await waitForMessage(
      (m) => m.type === "chat" && clientMessages.indexOf(m) >= seen,
    );
    if (shown.type === "chat") chatId = shown.chat.id;
  };
  await attach(site.workspaces[new URL(site.url).origin] ?? "");

  return { sentToHost, clientMessages, sendFromDrawer, start, attach, waitForMessage };
}

test("a turn never starts in a folder the site has moved away from", async () => {
  const site = {
    url: "http://localhost:3000/jobs/1",
    workspaces: {
      "http://localhost:3000": "/work/b",
      "http://localhost:4000": "/work/a",
    } as Record<string, string>,
  };
  const { sentToHost, sendFromDrawer, start, attach, waitForMessage } =
    await createBackgroundAcpHarness((msg, emit) => {
      const { reqId, action } = msg as { reqId: string; action: string };
      if (action === "prompt") {
        emit({ reqId, type: "event", event: { type: "done", status: "completed" } });
      }
    }, site);
  const send = (requestId: string, cwd: string) =>
    start({ requestId, cwd, prompt: "comments" });
  const settled = (requestId: string) =>
    waitForMessage((m) => m.requestId === requestId && m.type !== "event");

  // The tab still had project A when Settings switched the site to B.
  send("stale", "/work/a");
  const refused = await settled("stale");
  assert.equal(refused.type, "refused");
  assert.match((refused as { message: string }).message, /folder changed/);

  // Stop pressed before the folder check finishes must not start the agent either.
  send("stopped", "/work/b");
  sendFromDrawer({ type: "cancel_turn", requestId: "stopped" });
  const stopped = await settled("stopped");
  assert.equal((stopped as { result: { status: string } }).result.status, "canceled");
  assert.deepEqual(sentToHost, []);

  send("current", "/work/b");
  assert.equal((await settled("current")).type, "result");
  // Without a folder of its own, a site has no agent on this computer.
  delete site.workspaces["http://localhost:3000"];
  await attach("");
  for (const [requestId, cwd] of [["other", "/work/b"], ["empty", ""]]) {
    send(requestId, cwd);
    const answer = await settled(requestId);
    assert.equal(answer.type, "refused");
    assert.match((answer as { message: string }).message, /Choose this site's project folder/);
  }
  assert.deepEqual(
    sentToHost.map((m) => (m as { cwd: string }).cwd),
    ["/work/b"],
  );
});

test("ACP Stop during connecting cancels startup by requestId, blocks workspace writes, and settles once", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-acp-stop-connect-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const sentinelFile = path.join(tmpDir, "must-not-exist.txt");
  const fakeAcpScript = path.join(tmpDir, "slow-connect-acp.mjs");
  writeFileSync(
    fakeAcpScript,
    `
import { writeFileSync } from "node:fs";
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: false } } },
    });
    return;
  }
  if (msg.method === "session/new") {
    setTimeout(() => {
      send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-delayed" } });
    }, 250);
    return;
  }
  if (msg.method === "session/prompt") {
    writeFileSync(${JSON.stringify(sentinelFile)}, "SHOULD_NOT_WRITE");
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
  );

  const config = {
    allowedWorkspaceRoots: [tmpDir],
    providers: {
      "claude-acp": {
        id: "claude-acp",
        label: "Slow Connect ACP",
        command: process.execPath,
        args: [fakeAcpScript],
        env: {},
      },
    },
  };
  const manager = new AcpSessionManager({ config });
  let runtime:
    | { handleMessage: (msg: unknown) => Promise<void>; dispose: () => void }
    | undefined;

  const harness = await createBackgroundAcpHarness((msg, emitFromHost) => {
    if (!runtime) {
      runtime = createNativeHostRuntime({
        config,
        manager,
        send: (res: unknown) => emitFromHost(res),
      });
    }
    void runtime.handleMessage(msg);
  }, { url: "http://localhost:3000/", workspaces: { "http://localhost:3000": tmpDir } });
  t.after(() => runtime?.dispose());

  harness.start({
    requestId: "req-connect-stop",
    cwd: tmpDir,
    prompt: "Write a file",
  });

  await harness.waitForMessage(
    (m) =>
      m.requestId === "req-connect-stop" &&
      m.type === "event" &&
      m.event.type === "status" &&
      m.event.status === "connecting",
  );

  // Stop before any session event exists (no sessionId yet) + duplicate Stop click.
  harness.sendFromDrawer({
    type: "cancel_turn",
    requestId: "req-connect-stop",
  });
  harness.sendFromDrawer({
    type: "cancel_turn",
    requestId: "req-connect-stop",
  });

  const resultMsg = (await harness.waitForMessage(
    (m) => m.requestId === "req-connect-stop" && m.type === "result",
  )) as Extract<AgentPortServerMessage, { type: "result" }>;

  assert.equal(resultMsg.result.status, "canceled");
  assert.equal(resultMsg.result.error, undefined);
  assert.equal(resultMsg.result.sessionId, undefined);

  // Wait beyond the fake child's delayed session/new to verify no writes or late settlement.
  await new Promise((r) => setTimeout(r, 350));

  const cancelReqs = harness.sentToHost.filter(
    (m) => (m as { action?: string }).action === "cancel",
  ) as Array<{ targetReqId?: string; sessionId?: string }>;
  assert.equal(cancelReqs.length, 1, "Duplicate Stop clicks must send only one cancel");
  assert.equal(cancelReqs[0]?.targetReqId, "req-connect-stop");

  const terminalResults = harness.clientMessages.filter(
    (m) =>
      m.requestId === "req-connect-stop" &&
      (m.type === "result" || m.type === "error"),
  );
  assert.equal(terminalResults.length, 1, "UI must settle exactly once");
  assert.equal(existsSync(sentinelFile), false, "Stopped startup turn must never write to workspace");
  assert.equal(manager.sessions.size, 0, "Aborted startup session must be closed and removed");
});

test("ACP Stop during working cancels in-flight prompt, denies late write permissions, settles once, and allows follow-up", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-acp-stop-working-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const sentinelFile = path.join(tmpDir, "late-edit.txt");
  const fakeAcpScript = path.join(tmpDir, "working-cancel-acp.mjs");
  writeFileSync(
    fakeAcpScript,
    `
import { writeFileSync } from "node:fs";
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
let activePromptId = null;
let turn = 0;
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: false } } },
    });
    return;
  }
  if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-work-1" } });
    return;
  }
  if (msg.method === "session/prompt") {
    turn++;
    activePromptId = msg.id;
    if (turn === 1) {
      send({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "acp-work-1",
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Partial work..." } },
        },
      });
      return;
    }
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-work-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Follow-up ok" } },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
    activePromptId = null;
    return;
  }
  if (msg.method === "session/cancel" && activePromptId !== null) {
    // Emit a late write permission request after cancel to verify the host denies it.
    send({
      jsonrpc: "2.0",
      id: 950,
      method: "session/request_permission",
      params: {
        sessionId: "acp-work-1",
        toolCall: { toolCallId: "late-edit", kind: "edit", title: "Late edit" },
        options: [{ optionId: "allow_1", kind: "allow_once" }, { optionId: "deny_1", kind: "reject_once" }],
      },
    });
    return;
  }
  if (!msg.method && msg.id === 950) {
    if (msg.result?.outcome?.optionId === "allow_1") {
      writeFileSync(${JSON.stringify(sentinelFile)}, "UNEXPECTED_WRITE");
    }
    if (activePromptId !== null) {
      const id = activePromptId;
      activePromptId = null;
      send({ jsonrpc: "2.0", id, result: { stopReason: "cancelled" } });
    }
  }
});
`,
  );

  const config = {
    allowedWorkspaceRoots: [tmpDir],
    providers: {
      "claude-acp": {
        id: "claude-acp",
        label: "Working Cancel ACP",
        command: process.execPath,
        args: [fakeAcpScript],
        env: {},
      },
    },
  };
  const manager = new AcpSessionManager({ config });
  let runtime:
    | { handleMessage: (msg: unknown) => Promise<void>; dispose: () => void }
    | undefined;

  const harness = await createBackgroundAcpHarness((msg, emitFromHost) => {
    if (!runtime) {
      runtime = createNativeHostRuntime({
        config,
        manager,
        send: (res: unknown) => emitFromHost(res),
      });
    }
    void runtime.handleMessage(msg);
  }, { url: "http://localhost:3000/", workspaces: { "http://localhost:3000": tmpDir } });
  t.after(() => runtime?.dispose());

  harness.start({
    requestId: "req-work-stop",
    cwd: tmpDir,
    prompt: "Long edit task",
  });

  const sessionMsg = (await harness.waitForMessage(
    (m) =>
      m.requestId === "req-work-stop" &&
      m.type === "event" &&
      m.event.type === "session",
  )) as Extract<AgentPortServerMessage, { type: "event" }>;
  const sessionId = (sessionMsg.event as { sessionId: string }).sessionId;

  await harness.waitForMessage(
    (m) =>
      m.requestId === "req-work-stop" &&
      m.type === "event" &&
      m.event.type === "text" &&
      m.event.delta === "Partial work...",
  );

  harness.sendFromDrawer({
    type: "cancel_turn",
    requestId: "req-work-stop",
  });
  harness.sendFromDrawer({
    type: "cancel_turn",
    requestId: "req-work-stop",
  });

  const resultMsg = (await harness.waitForMessage(
    (m) => m.requestId === "req-work-stop" && m.type === "result",
  )) as Extract<AgentPortServerMessage, { type: "result" }>;

  assert.equal(resultMsg.result.status, "canceled");
  assert.equal(resultMsg.result.text, "Partial work...");
  assert.equal(resultMsg.result.sessionId, sessionId);
  assert.equal(resultMsg.result.error, undefined);
  assert.equal(existsSync(sentinelFile), false, "Late write permission after Stop must be cancelled");

  const terminalResults = harness.clientMessages.filter(
    (m) =>
      m.requestId === "req-work-stop" &&
      (m.type === "result" || m.type === "error"),
  );
  assert.equal(terminalResults.length, 1, "UI must settle exactly once");

  // Session remains reusable for a subsequent turn.
  harness.start({
    requestId: "req-follow-up",
    cwd: tmpDir,
    prompt: "Continue cleanly",
    isFollowUp: true,
  });
  const followUp = (await harness.waitForMessage(
    (m) => m.requestId === "req-follow-up" && m.type === "result",
  )) as Extract<AgentPortServerMessage, { type: "result" }>;
  assert.equal(followUp.result.status, "completed");
  assert.equal(followUp.result.text, "Follow-up ok");
});

test("ACP Stop settles once when child ignores session/cancel or host acks ok=false", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-acp-stop-grace-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const fakeAcpScript = path.join(tmpDir, "unresponsive-acp.mjs");
  writeFileSync(
    fakeAcpScript,
    `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: false } } },
    });
    return;
  }
  if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-stuck" } });
    return;
  }
  if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "acp-stuck",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Stuck..." } },
      },
    });
    // Deliberately never resolves session/prompt or responds to session/cancel.
  }
});
`,
  );

  const config = {
    allowedWorkspaceRoots: [tmpDir],
    providers: {
      "claude-acp": {
        id: "claude-acp",
        label: "Unresponsive ACP",
        command: process.execPath,
        args: [fakeAcpScript],
        env: {},
      },
    },
  };
  const manager = new AcpSessionManager({ config, cancelGraceMs: 120 });
  let runtime:
    | { handleMessage: (msg: unknown) => Promise<void>; dispose: () => void }
    | undefined;

  const harness = await createBackgroundAcpHarness((msg, emitFromHost) => {
    if (!runtime) {
      runtime = createNativeHostRuntime({
        config,
        manager,
        send: (res: unknown) => emitFromHost(res),
      });
    }
    void runtime.handleMessage(msg);
  }, { url: "http://localhost:3000/", workspaces: { "http://localhost:3000": tmpDir } });
  t.after(() => runtime?.dispose());

  harness.start({
    requestId: "req-stuck",
    cwd: tmpDir,
    prompt: "Hang forever",
  });

  await harness.waitForMessage(
    (m) =>
      m.requestId === "req-stuck" &&
      m.type === "event" &&
      m.event.type === "text",
  );

  harness.sendFromDrawer({
    type: "cancel_turn",
    requestId: "req-stuck",
  });

  const stuckResult = (await harness.waitForMessage(
    (m) => m.requestId === "req-stuck" && m.type === "result",
  )) as Extract<AgentPortServerMessage, { type: "result" }>;
  assert.equal(stuckResult.result.status, "canceled");
  assert.equal(stuckResult.result.text, "Stuck...");
  assert.equal(
    harness.clientMessages.filter(
      (m) =>
        m.requestId === "req-stuck" &&
        (m.type === "result" || m.type === "error"),
    ).length,
    1,
  );

  // Also test host returning { type: "ack", ok: false } for a cancel request.
  const ackFalseHarness = await createBackgroundAcpHarness((raw, emitFromHost) => {
    const msg = raw as { reqId: string; action: string };
    if (msg.action === "prompt") {
      emitFromHost({
        reqId: msg.reqId,
        type: "event",
        event: { type: "status", status: "connecting" },
      });
    } else if (msg.action === "cancel") {
      emitFromHost({ reqId: msg.reqId, type: "ack", ok: false });
    }
  }, { url: "http://localhost:3000/", workspaces: { "http://localhost:3000": tmpDir } });
  ackFalseHarness.start({
    requestId: "req-ack-false",
    cwd: tmpDir,
    prompt: "Ghost turn",
  });
  await ackFalseHarness.waitForMessage(
    (m) => m.requestId === "req-ack-false" && m.type === "event",
  );
  ackFalseHarness.sendFromDrawer({
    type: "cancel_turn",
    requestId: "req-ack-false",
  });
  const ackFalseResult = (await ackFalseHarness.waitForMessage(
    (m) => m.requestId === "req-ack-false" && m.type === "result",
  )) as Extract<AgentPortServerMessage, { type: "result" }>;
  assert.equal(ackFalseResult.result.status, "canceled");
  assert.equal(
    ackFalseHarness.clientMessages.filter(
      (m) =>
        m.requestId === "req-ack-false" &&
        (m.type === "result" || m.type === "error"),
    ).length,
    1,
  );
});

test("region capture deduplicates repeated React components, skips layout shells, and falls back to center point", async () => {
  assert.deepEqual(normalizeRectFromPoints(220, 140, 20, 40), {
    x: 20,
    y: 40,
    width: 200,
    height: 100,
  });

  // Deduplication collapses multiple inner spans from the same component/source into the outermost rect
  const deduped = deduplicateRegionComponents([
    {
      overlapArea: 200,
      info: {
        label: "span",
        selector: "div.card > span.inner",
        tagName: "span",
        rect: { x: 48, y: 24, width: 80, height: 20 },
        componentName: "HeaderCard",
        sourceLocation: { filePath: "components/header.tsx", line: 12 },
      },
    },
    {
      overlapArea: 2400,
      info: {
        label: "HeaderCard",
        selector: "section.header-card",
        tagName: "section",
        rect: { x: 40, y: 16, width: 320, height: 80 },
        componentName: "HeaderCard",
        sourceLocation: { filePath: "components/header.tsx", line: 12 },
      },
    },
    {
      // Plain div without component/source/semantic hint should be dropped
      overlapArea: 1000,
      info: {
        label: "div",
        selector: "div.wrapper",
        tagName: "div",
        rect: { x: 45, y: 20, width: 100, height: 40 },
      },
    },
    {
      // Same box as HeaderCard but lower priority semantic element should be shadowed
      overlapArea: 2400,
      info: {
        label: "section",
        selector: "section.plain-wrapper",
        tagName: "section",
        rect: { x: 40, y: 16, width: 320, height: 80 },
      },
    },
    {
      // Distinct semantic button inside the card stays
      overlapArea: 900,
      info: {
        label: "Save",
        selector: "button.save-btn",
        tagName: "button",
        rect: { x: 260, y: 36, width: 80, height: 32 },
      },
    },
  ]);

  assert.equal(deduped.length, 2);
  assert.equal(deduped[0]?.label, "HeaderCard");
  assert.equal(deduped[0]?.rect.width, 320);
  assert.equal(deduped[1]?.label, "Save");

  // Full collectComponentsInRect against a mock DOM skips full-viewport shell and resolves source paths
  const makeFakeEl = (opts: {
    tag: string;
    rect: { left: number; top: number; width: number; height: number };
    attrs?: Record<string, string>;
    comp?: string;
    src?: { filePath: string; line: number };
  }) =>
    ({
      tagName: opts.tag.toUpperCase(),
      getBoundingClientRect: () => ({
        ...opts.rect,
        x: opts.rect.left,
        y: opts.rect.top,
        right: opts.rect.left + opts.rect.width,
        bottom: opts.rect.top + opts.rect.height,
      }),
      getAttribute: (name: string) => opts.attrs?.[name] ?? null,
      closest: () => null,
      _comp: opts.comp,
      _src: opts.src,
    }) as unknown as Element & {
      _comp?: string;
      _src?: { filePath: string; line: number };
    };

  const fullShell = makeFakeEl({
    tag: "main",
    rect: { left: 0, top: 0, width: 1280, height: 800 },
    comp: "AppShell",
  });
  const btn = makeFakeEl({
    tag: "button",
    rect: { left: 60, top: 30, width: 120, height: 36 },
    attrs: { "aria-label": "Run code" },
    comp: "RunButton",
    src: { filePath: "components/ide.tsx", line: 88 },
  });
  const fakeDoc = {
    body: {
      querySelectorAll: () => [fullShell, btn],
    },
  } as unknown as Document;

  const baseInspector = createPageInspector();
  const mockInspector = {
    ...baseInspector,
    inspectElement: (el: Element) => {
      const f = el as Element & { _comp?: string };
      const r = el.getBoundingClientRect();
      return {
        label: f._comp ?? el.tagName.toLowerCase(),
        selector: el.tagName.toLowerCase(),
        tagName: el.tagName.toLowerCase(),
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        ...(f._comp ? { componentName: f._comp } : {}),
      };
    },
    resolveSourceLocation: async (el: Element) => {
      const f = el as Element & { _src?: { filePath: string; line: number } };
      return f._src;
    },
    inspectElementAtPoint: () => ({
      target: btn,
      info: {
        label: "FallbackCard",
        selector: "div.fallback",
        tagName: "div",
        rect: { x: 500, y: 500, width: 100, height: 50 },
      },
    }),
  };

  const hits = await collectComponentsInRect(
    { x: 40, y: 20, width: 200, height: 80 },
    mockInspector,
    fakeDoc,
    { width: 1280, height: 800 },
  );
  assert.equal(hits.length, 1);
  assert.equal(hits[0]?.componentName, "RunButton");
  assert.equal(hits[0]?.sourceLocation?.filePath, "components/ide.tsx");
  assert.equal(hits[0]?.sourceLocation?.line, 88);

  // Dragging over empty space falls back to inspectElementAtPoint
  const emptyHits = await collectComponentsInRect(
    { x: 900, y: 600, width: 100, height: 60 },
    mockInspector,
    fakeDoc,
    { width: 1280, height: 800 },
  );
  assert.equal(emptyHits.length, 1);
  assert.equal(emptyHits[0]?.label, "FallbackCard");

  // findRegionAtPoint picks smallest overlapping region, respects padding, and returns null outside
  const outer = { id: "reg-1", number: 1, rect: { x: 100, y: 100, width: 300, height: 200 } };
  const inner = { id: "reg-2", number: 2, rect: { x: 150, y: 120, width: 100, height: 60 } };
  const twin = { id: "reg-3", number: 3, rect: { x: 150, y: 120, width: 100, height: 60 } };
  assert.equal(findRegionAtPoint([outer, inner], 180, 140)?.id, "reg-2");
  assert.equal(findRegionAtPoint([outer, inner], 110, 110)?.id, "reg-1");
  assert.equal(findRegionAtPoint([outer, inner, twin], 180, 140)?.id, "reg-3");
  assert.equal(findRegionAtPoint([outer], 92, 100, 0), null);
  assert.equal(findRegionAtPoint([outer], 92, 100, 12)?.id, "reg-1");
});

test("page anchors follow page scroll, nested scroll and removed elements", () => {
  const doc = { scrollingElement: null as unknown };
  const fake = (parentElement: unknown) => ({
    ownerDocument: doc,
    parentElement,
    isConnected: true,
    shown: true,
    left: 0,
    top: 0,
    scrollLeft: 0,
    scrollTop: 0,
    getBoundingClientRect() {
      return { left: this.left, top: this.top };
    },
    getClientRects() {
      return this.shown ? [{}] : [];
    },
  });
  const root = fake(null);
  doc.scrollingElement = root;
  const panel = fake(root);
  const card = fake(panel);
  Object.assign(card, { left: 40, top: 300 });
  const onCard = anchorElement(card as unknown as Element);
  const onPanelGap = anchorElement(panel as unknown as Element);

  // Page scroll: the root reports it twice, in its box and in scrollTop.
  Object.assign(root, { top: -100, scrollTop: 100 });
  panel.top = -100;
  card.top = 200;
  assert.deepEqual(anchorOffset(onCard), { x: 0, y: -100 });

  // Nested scroll moves the card, and marks drawn on the panel's own background.
  panel.scrollTop = 50;
  card.top = 150;
  assert.deepEqual(anchorOffset(onCard), { x: 0, y: -150 });
  assert.deepEqual(anchorOffset(onPanelGap), { x: 0, y: -150 });

  // A hidden or removed element hands over to its nearest live ancestor.
  card.shown = false;
  assert.deepEqual(anchorOffset(onCard), { x: 0, y: -150 });
  card.isConnected = false;
  panel.isConnected = false;
  assert.deepEqual(anchorOffset(onCard), { x: 0, y: -100 });
});

test("pictures of marks exclude pixels outside their scroll area", () => {
  const doc = {
    scrollingElement: null as unknown,
    documentElement: null as unknown,
    body: null as unknown,
    defaultView: { getComputedStyle: (el: { style: object }) => el.style },
  };
  const fake = (
    parentElement: unknown,
    rect: { x: number; y: number; width: number; height: number },
    style: object = {},
  ) => ({
    ownerDocument: doc,
    parentElement,
    isConnected: true,
    shown: true,
    rect,
    scrollLeft: 0,
    scrollTop: 0,
    style: {
      position: "static",
      transform: "none",
      overflowX: "visible",
      overflowY: "visible",
      ...style,
    },
    getBoundingClientRect() {
      const { x, y, width, height } = this.rect;
      return { x, y, width, height, left: x, top: y, right: x + width, bottom: y + height };
    },
    getClientRects() {
      return this.shown ? [{}] : [];
    },
  });
  const scrolls = { overflowX: "auto", overflowY: "auto" };
  const root = fake(null, { x: 0, y: 0, width: 1000, height: 800 });
  const body = fake(root, { x: 0, y: 0, width: 1000, height: 800 });
  Object.assign(doc, { scrollingElement: root, documentElement: root, body });
  const panel = fake(body, { x: 100, y: 300, width: 400, height: 300 }, scrolls);
  const row = fake(panel, { x: 100, y: 320, width: 400, height: 100 });
  const popup = fake(row, { x: 100, y: 320, width: 200, height: 100 }, { position: "fixed" });
  const as = (el: unknown) => el as Element;
  const anchor = anchorElement(as(row));
  const popupAnchor = anchorElement(as(popup));
  const inside = { x: 120, y: 330, width: 200, height: 80 };
  const acrossEdge = { x: 60, y: 280, width: 200, height: 100 };

  assert.deepEqual(visibleMarkRect(anchor, inside), inside);
  assert.deepEqual(
    visibleMarkRect(anchor, acrossEdge),
    acrossEdge,
    "a selection across the panel edge is kept whole until the panel scrolls",
  );

  panel.scrollTop = 60;
  row.rect = { ...row.rect, y: 260 };
  assert.deepEqual(visibleMarkRect(anchor, inside), {
    x: 120,
    y: 300,
    width: 200,
    height: 50,
  });
  assert.equal(isPointShown(as(row), { x: 150, y: 340 }), true);
  assert.equal(isPointShown(as(row), { x: 150, y: 290 }), false);
  Object.assign(row.style, { visibility: "hidden" });
  assert.equal(isPointShown(as(row), { x: 150, y: 340 }), false);
  Object.assign(row.style, { visibility: "visible" });
  assert.deepEqual(
    visibleMarkRect(popupAnchor, inside),
    inside,
    "a fixed popup is not cut off by the panel it sits in",
  );

  // Fully above the panel, but still inside the window.
  panel.scrollTop = 200;
  row.rect = { ...row.rect, y: 120 };
  assert.equal(visibleMarkRect(anchor, inside), null);

  // A re-rendered row still cannot expose what is above the panel.
  row.isConnected = false;
  assert.equal(visibleMarkRect(anchor, inside), null);

  // Collapsed content leaves unrelated content in its place.
  Object.assign(row, { isConnected: true, shown: false });
  panel.scrollTop = 0;
  assert.equal(visibleMarkRect(anchor, inside), null);
});

test("sketch helpers simplify strokes, compute arrowheads, and composite markup at devicePixelRatio", () => {
  const simplified = simplifyStrokePoints(
    [
      { x: 0, y: 0 },
      { x: 0.5, y: 0.5 },
      { x: 1, y: 0.5 },
      { x: 10, y: 0 },
      { x: 10.5, y: 0.2 },
      { x: 25, y: 12 },
    ],
    3,
  );
  assert.deepEqual(simplified, [
    { x: 0, y: 0 },
    { x: 10, y: 0 },
    { x: 25, y: 12 },
  ]);

  const [h1, h2] = arrowHeadPoints({ x: 0, y: 0 }, { x: 100, y: 0 }, 10);
  assert.ok(h1.x < 100 && h2.x < 100);
  assert.ok(h1.y > 0 && h2.y < 0);

  const ops: string[] = [];
  const fakeCtx: Canvas2DLike = {
    canvas: { width: 800, height: 600 },
    strokeStyle: "",
    fillStyle: "",
    lineWidth: 1,
    lineCap: "butt",
    lineJoin: "miter",
    font: "",
    textAlign: "left",
    textBaseline: "alphabetic",
    globalAlpha: 1,
    save: () => ops.push("save"),
    restore: () => ops.push("restore"),
    beginPath: () => ops.push("beginPath"),
    closePath: () => ops.push("closePath"),
    moveTo: (x, y) => ops.push(`moveTo:${Math.round(x)},${Math.round(y)}`),
    lineTo: (x, y) => ops.push(`lineTo:${Math.round(x)},${Math.round(y)}`),
    stroke: () => ops.push(`stroke:a=${fakeCtx.globalAlpha}`),
    fill: () => ops.push("fill"),
    strokeRect: (x, y, w, h) =>
      ops.push(`strokeRect:${Math.round(x)},${Math.round(y)},${Math.round(w)},${Math.round(h)}`),
    fillRect: () => ops.push("fillRect"),
    arc: (x, y) => ops.push(`arc:${Math.round(x)},${Math.round(y)}`),
    ellipse: (cx, cy, rx, ry) =>
      ops.push(`ellipse:${Math.round(cx)},${Math.round(cy)},${Math.round(rx)},${Math.round(ry)}`),
    fillText: (text) => ops.push(`fillText:${text}`),
    setLineDash: () => ops.push("setLineDash"),
    measureText: (text) => ({ width: text.length * 8 }),
  };

  // Shift-constrain geometry helpers
  assert.deepEqual(
    constrainShapeEnd("rect", { x: 10, y: 20 }, { x: 60, y: 40 }),
    { x: 60, y: 70 },
  );
  assert.deepEqual(
    constrainShapeEnd("ellipse", { x: 100, y: 100 }, { x: 70, y: 40 }),
    { x: 40, y: 40 },
  );
  const snappedLine = constrainShapeEnd("line", { x: 0, y: 0 }, { x: 100, y: 12 });
  assert.equal(Math.round(snappedLine.y), 0);
  assert.equal(Math.round(snappedLine.x), Math.round(Math.hypot(100, 12)));

  assert.deepEqual(
    strokeToEllipse({ x: 20, y: 40 }, { x: 100, y: 80 }),
    { cx: 60, cy: 60, rx: 40, ry: 20 },
  );
  assert.deepEqual(
    diamondVertices({ x: 10, y: 20 }, { x: 50, y: 60 }),
    [
      { x: 30, y: 20 },
      { x: 50, y: 40 },
      { x: 30, y: 60 },
      { x: 10, y: 40 },
    ],
  );

  const strokes: SketchStroke[] = [
    {
      id: "s1",
      kind: "pen",
      color: "#b8eacb",
      width: 3,
      points: [
        { x: 10, y: 20 },
        { x: 40, y: 50 },
      ],
    },
    {
      id: "s-hi",
      kind: "highlighter",
      color: "#f7d07a",
      width: 14,
      points: [
        { x: 5, y: 10 },
        { x: 35, y: 10 },
      ],
    },
    {
      id: "s2",
      kind: "rect",
      color: "#ff9fa2",
      width: 2.5,
      start: { x: 100, y: 40 },
      end: { x: 220, y: 120 },
    },
    {
      id: "s-ell",
      kind: "ellipse",
      color: "#8ecbff",
      width: 2.5,
      start: { x: 10, y: 10 },
      end: { x: 50, y: 30 },
    },
    {
      id: "s-dia",
      kind: "diamond",
      color: "#f7d07a",
      width: 2.5,
      start: { x: 10, y: 20 },
      end: { x: 50, y: 60 },
    },
    {
      id: "s-line",
      kind: "line",
      color: "#8ecbff",
      width: 2.5,
      start: { x: 12, y: 14 },
      end: { x: 42, y: 14 },
    },
    {
      id: "s3",
      kind: "arrow",
      color: "#b8eacb",
      width: 2.5,
      start: { x: 50, y: 50 },
      end: { x: 150, y: 50 },
    },
    {
      id: "s-txt",
      kind: "text",
      color: "#b8eacb",
      x: 15,
      y: 25,
      text: "Move CTA",
    },
  ];

  renderMarkupToCanvas(fakeCtx, {
    strokes,
    regions: [
      {
        id: "r1",
        number: 1,
        rect: { x: 20, y: 30, width: 100, height: 50 },
        url: "http://127.0.0.1:4318/",
        components: [],
        createdAt: 1,
      },
    ],
    pins: [{ number: 1, x: 80, y: 90 }],
    scaleX: 2,
    scaleY: 2,
  });

  assert.ok(ops.includes("fillText:Region #1"));
  assert.ok(ops.includes("moveTo:20,40"));
  assert.ok(ops.includes("lineTo:80,100"));
  assert.ok(ops.includes(`stroke:a=${HIGHLIGHTER_OPACITY}`));
  assert.ok(ops.includes("strokeRect:200,80,240,160"));
  assert.ok(ops.includes("ellipse:60,40,40,20"));
  assert.ok(ops.includes("closePath"));
  assert.ok(ops.includes("moveTo:24,28"));
  assert.ok(ops.includes("lineTo:84,28"));
  assert.ok(ops.includes("fillText:Move CTA"));
  assert.ok(ops.includes("arc:160,180"));
  assert.ok(ops.includes("fillText:1"));
});

test("buildTurnContent forwards text-only first turns (Page chip off) for both ACP and A2A without duplicating feedback prompts", () => {
  const acpTarget = {
    id: "acp:claude-acp",
    protocol: "acp" as const,
    name: "Claude ACP",
    providerId: "claude-acp",
  };
  const a2aTarget = {
    id: "a2a:local",
    protocol: "a2a" as const,
    name: "Local A2A",
    url: "http://127.0.0.1:41241",
    rpcUrl: "http://127.0.0.1:41241/rpc",
    transportMode: "direct" as const,
  };

  // 1. First turn, Page chip OFF (no feedback), text only -> ACP prompt and A2A followUpText must carry instruction
  const acpTextOnly = buildTurnContent({
    target: acpTarget,
    instruction: "Why is this button misaligned?",
    isFollowUp: false,
    cwd: "/tmp/repo",
    permissionMode: "workspace-write",
  });
  assert.equal(acpTextOnly.type, "start_acp_turn");
  assert.equal(acpTextOnly.prompt, "Why is this button misaligned?");

  const a2aTextOnly = buildTurnContent({
    target: a2aTarget,
    instruction: "Why is this button misaligned?",
    isFollowUp: false,
    cwd: "",
    permissionMode: "workspace-write",
  });
  assert.equal(a2aTextOnly.type, "start_a2a_turn");
  assert.equal(a2aTextOnly.feedback, undefined);
  assert.equal(a2aTextOnly.followUpText, "Why is this button misaligned?");

  // 2. First turn WITH feedback (Page chip ON) -> instruction stays inside feedback only (not duplicated)
  const firstFeedback = buildFeedbackPayload({
    url: "http://127.0.0.1:4318/",
    summaryNote: "Tighten header padding",
  });
  const acpWithFeedback = buildTurnContent({
    target: acpTarget,
    instruction: "Tighten header padding",
    isFollowUp: false,
    feedback: firstFeedback,
    cwd: "/tmp/repo",
    permissionMode: "read-only",
  });
  assert.equal(acpWithFeedback.type, "start_acp_turn");
  assert.equal(acpWithFeedback.prompt, firstFeedback.markdown);
  const inWebFolder = buildTurnContent({
    target: acpTarget,
    instruction: "Tighten header padding",
    isFollowUp: false,
    feedback: firstFeedback,
    cwd: "/tmp/repo",
    webFolder: "apps/web",
    permissionMode: "read-only",
  });
  assert.ok(inWebFolder.type === "start_acp_turn");
  assert.equal(inWebFolder.cwd, "/tmp/repo", "the agent still works in the whole project");
  assert.match(inWebFolder.prompt, /runs from `apps\/web\/` in the project/);

  const origin = "http://localhost:3000";
  assert.match(folderProblem(acpTarget, "", null) ?? "", /Still looking/);
  assert.match(
    folderProblem(acpTarget, "", { origin, problem: "No server was found." }) ?? "",
    /^No server was found\. Choose/,
  );
  assert.equal(folderProblem(acpTarget, "/tmp/repo", null), null);
  assert.equal(folderProblem(a2aTarget, "", null), null, "a remote agent needs no folder");

  const a2aWithFeedback = buildTurnContent({
    target: a2aTarget,
    instruction: "Tighten header padding",
    isFollowUp: false,
    feedback: firstFeedback,
    cwd: "",
    permissionMode: "read-only",
  });
  assert.equal(a2aWithFeedback.type, "start_a2a_turn");
  assert.equal(a2aWithFeedback.feedback, firstFeedback);
  assert.equal(a2aWithFeedback.followUpText, undefined);

  // 3. Follow-up turn with NEW context + text -> forwards both feedback and instruction
  const followUpFeedback = buildFeedbackPayload({
    url: "http://127.0.0.1:4318/",
  });
  const acpFollowUp = buildTurnContent({
    target: acpTarget,
    instruction: "Also adjust mobile spacing",
    isFollowUp: true,
    feedback: followUpFeedback,
    cwd: "/tmp/repo",
    permissionMode: "workspace-write",
  });
  assert.equal(acpFollowUp.type, "start_acp_turn");
  assert.equal(
    acpFollowUp.prompt,
    `${followUpFeedback.markdown}\n\nAlso adjust mobile spacing`,
  );

  const a2aFollowUp = buildTurnContent({
    target: a2aTarget,
    instruction: "Also adjust mobile spacing",
    isFollowUp: true,
    feedback: followUpFeedback,
    cwd: "",
    permissionMode: "workspace-write",
  });
  assert.equal(a2aFollowUp.type, "start_a2a_turn");
  assert.equal(a2aFollowUp.feedback, followUpFeedback);
  assert.equal(a2aFollowUp.followUpText, "Also adjust mobile spacing");
});

test("omp-acp discovery, read-only approval-mode args, and session/set_config_option model switch", async () => {
  // buildAcpSpawnArgs strips yolo overrides and enforces always-ask in read-only mode
  assert.deepEqual(
    buildAcpSpawnArgs("omp-acp", ["acp"], "workspace-write"),
    ["acp"],
  );
  assert.deepEqual(
    buildAcpSpawnArgs(
      "omp-acp",
      [
        "acp",
        "--yolo",
        "--auto-approve",
        "--approval-mode",
        "yolo",
        "--approval-mode=write",
        "--tools",
        "read,write,bash",
        "--tools=edit",
        "-e",
        "./ext.ts",
        "--extension",
        "./ext2.ts",
        "--extension=./ext3.ts",
        "--hook",
        "./hook.ts",
        "--trusted-extension=./trusted.ts",
        "--no-lsp",
      ],
      "read-only",
    ),
    [
      "acp",
      "--no-lsp",
      "--approval-mode",
      "always-ask",
      "--no-tools",
      "--tools",
      "read,grep,glob",
    ],
  );
  assert.deepEqual(
    buildAcpSpawnArgs("claude-acp", ["entry.js"], "read-only"),
    ["entry.js"],
  );

  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-omp-acp-"));
  const fakeBinDir = path.join(tmpDir, "bin");
  const emptyBinDir = path.join(tmpDir, "empty-bin");
  mkdirSync(fakeBinDir, { recursive: true });
  mkdirSync(emptyBinDir, { recursive: true });
  const fakeOmp = path.join(fakeBinDir, "omp");
  writeFileSync(
    fakeOmp,
    `#!${process.execPath}
let buf = "";
const seenArgs = process.argv.slice(2);
const seenMethods = [];
process.stdin.on("data", (chunk) => {
  buf += chunk.toString("utf8");
  const lines = buf.split("\\n");
  buf = lines.pop() ?? "";
  for (const line of lines) {
    if (!line.trim()) continue;
    const msg = JSON.parse(line);
    if (msg.method) seenMethods.push(msg.method);
    if (msg.method === "initialize") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          protocolVersion: 1,
          agentInfo: { name: "omp", version: "test" },
          agentCapabilities: { promptCapabilities: { image: true } },
        },
      }) + "\\n");
    } else if (msg.method === "session/new") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: {
          sessionId: "omp-sess-1",
          configOptions: [{ id: "model", category: "model", type: "select", currentValue: "default", options: [{ value: "fast-model", name: "Fast" }] }],
        },
      }) + "\\n");
    } else if (msg.method === "session/set_config_option") {
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: msg.id,
        result: { configOptions: [{ id: "model", currentValue: msg.params.value }] },
      }) + "\\n");
    } else if (msg.method === "session/prompt") {
      // Request a mutating edit permission to verify read-only denies and workspace-write approves.
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: 77,
        method: "session/request_permission",
        params: {
          sessionId: "omp-sess-1",
          toolCall: { toolCallId: "t1", title: "edit src/app.ts", kind: "edit" },
          options: [
            { optionId: "allow_once", kind: "allow_once", name: "Allow" },
            { optionId: "reject_once", kind: "reject_once", name: "Reject" },
          ],
        },
      }) + "\\n");
      globalThis.__pendingPromptId = msg.id;
    } else if (msg.id === 77 && msg.result) {
      const outcome = msg.result.outcome?.optionId ?? msg.result.outcome?.outcome;
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        method: "session/update",
        params: {
          sessionId: "omp-sess-1",
          update: {
            sessionUpdate: "agent_message_chunk",
            content: {
              type: "text",
              text: JSON.stringify({ seenArgs, seenMethods, outcome }),
            },
          },
        },
      }) + "\\n");
      process.stdout.write(JSON.stringify({
        jsonrpc: "2.0",
        id: globalThis.__pendingPromptId,
        result: { stopReason: "end_turn" },
      }) + "\\n");
    }
  }
});
`,
    "utf8",
  );
  chmodSync(fakeOmp, 0o755);

  const prevOmpBin = process.env.OMP_BIN;
  delete process.env.OMP_BIN;
  const manager = new AcpSessionManager({
    config: {
      envPath: fakeBinDir,
      allowedWorkspaceRoots: [tmpDir],
    },
  });

  try {
    const missing = resolveAcpSpec("omp-acp", { envPath: emptyBinDir });
    assert.equal(missing, null);

    const spec = resolveAcpSpec("omp-acp", { envPath: fakeBinDir });
    assert.ok(spec);
    assert.equal(spec.id, "omp-acp");
    assert.equal(spec.command, fakeOmp);
    assert.deepEqual(spec.args, ["acp"]);

    const providers = listAcpProviders({ envPath: fakeBinDir });
    const ompProvider = providers.find((p) => p.id === "omp-acp");
    assert.equal(ompProvider?.installed, true);
    assert.equal(ompProvider?.label, "omp");

    const detected = detectInstalledProviders({
      adapterSearchRoots: [emptyBinDir],
      envPath: fakeBinDir,
    }) as Record<string, { command?: string }>;
    assert.equal(detected["omp-acp"]?.command, fakeOmp);

    // 1. Read-only mode passes --approval-mode always-ask, uses session/set_config_option, and rejects edit permission
    const roEvents: Array<Record<string, unknown>> = [];
    await manager.runPromptTurn({
      requestId: "omp-ro-1",
      providerId: "omp-acp",
      cwd: tmpDir,
      permissionMode: "read-only",
      model: "fast-model",
      prompt: "Check layout",
      onEvent: (ev: Record<string, unknown>) => roEvents.push(ev),
    });
    const roDone = roEvents.find((e) => e.type === "done");
    assert.equal(roDone?.status, "completed");
    const roPayload = JSON.parse(String(roDone?.text ?? "{}"));
    assert.deepEqual(roPayload.seenArgs, [
      "acp",
      "--approval-mode",
      "always-ask",
      "--no-tools",
      "--tools",
      "read,grep,glob",
    ]);
    assert.equal(roPayload.seenMethods.includes("session/set_config_option"), true);
    assert.equal(roPayload.seenMethods.includes("session/set_model"), false);
    assert.equal(roPayload.outcome, "reject_once");

    // 2. Switching the same sessionId to workspace-write respawns with plain ["acp"] and allows edit permission
    const roSessionId = String(
      roEvents.find((e) => e.type === "session")?.sessionId ?? "",
    );
    const rwEvents: Array<Record<string, unknown>> = [];
    await manager.runPromptTurn({
      requestId: "omp-rw-1",
      sessionId: roSessionId,
      providerId: "omp-acp",
      cwd: tmpDir,
      permissionMode: "workspace-write",
      prompt: "Apply spacing fix",
      onEvent: (ev: Record<string, unknown>) => rwEvents.push(ev),
    });
    const rwDone = rwEvents.find((e) => e.type === "done");
    assert.equal(rwDone?.status, "completed");
    const rwPayload = JSON.parse(String(rwDone?.text ?? "{}"));
    assert.deepEqual(rwPayload.seenArgs, ["acp"]);
    assert.equal(rwPayload.outcome, "allow_once");
  } finally {
    manager.dispose();
    if (prevOmpBin !== undefined) {
      process.env.OMP_BIN = prevOmpBin;
    }
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("selection crop geometry, picture picking, and manualPictures preference", () => {
  const viewport = { width: 1000, height: 700 };

  assert.deepEqual(regionCrop({ x: -20, y: 50, width: 200, height: 100 }, viewport), {
    x: 0,
    y: 50,
    width: 180,
    height: 100,
  });
  assert.equal(regionCrop({ x: 996, y: 10, width: 40, height: 40 }, viewport), null);

  // Small element gets padded surroundings clamped to minimum crop size.
  assert.deepEqual(
    elementCrop({ x: 10, y: 10, width: 60, height: 30 }, { x: 40, y: 25 }, viewport),
    { x: 0, y: 0, width: 320, height: 200 },
  );
  // Oversized element centers the crop on the click point instead of element center.
  const huge = elementCrop(
    { x: 0, y: 0, width: 1400, height: 1000 },
    { x: 800, y: 500 },
    viewport,
  );
  assert.ok(huge && huge.width === 900 && huge.height === 640);
  assert.ok(huge && huge.x === 100 && huge.y === 60);
  assert.equal(
    elementCrop({ x: 10, y: 10, width: 50, height: 50 }, { x: 40, y: 720 }, viewport),
    null,
  );

  // pickPictures skips pending/handled shots, reports failures once, and leaves oversized shots retryable.
  const picked = pickPictures(
    [
      { id: "r1", label: "Region #1" },
      { id: "r2", label: "Region #2" },
      { id: "c1", label: "Comment #1" },
      { id: "c2", label: "Comment #2" },
      { id: "c3", label: "Comment #3" },
    ],
    {
      r1: { id: "s1", status: "ready", dataUrl: "data:image/jpeg;base64,AAA" },
      r2: { id: "s2", status: "ready", dataUrl: "data:image/jpeg;base64,ALREADY" },
      c1: { id: "s3", status: "pending" },
      c2: { id: "s4", status: "failed", reason: "capture error" },
      c3: { id: "s5", status: "ready", dataUrl: "data:image/jpeg;base64,TOO_BIG" },
    },
    ["s2"],
    40,
  );
  assert.deepEqual(picked.pictures, [
    { label: "Region #1", dataUrl: "data:image/jpeg;base64,AAA" },
  ]);
  assert.deepEqual(picked.failed, ["Comment #2"]);
  assert.deepEqual(picked.oversized, ["Comment #3"]);
  assert.deepEqual(picked.handledIds, ["s1", "s4"]);

  assert.equal(DEFAULT_UI_PREFS.manualPictures, undefined);
  assert.equal("manualPictures" in sanitizeUiPreferences({ manualPictures: false }), false);
  assert.equal(sanitizeUiPreferences({ manualPictures: true }).manualPictures, true);

  // Hover outlines are opt-in, survive unrelated changes, and can be turned off again.
  assert.equal(DEFAULT_UI_PREFS.highlightOnHover, undefined);
  const outlined = sanitizeUiPreferences({ highlightOnHover: true });
  assert.equal(outlined.highlightOnHover, true);
  assert.equal(sanitizeUiPreferences({ sidebarWidth: 420 }, outlined).highlightOnHover, true);
  assert.equal(
    "highlightOnHover" in sanitizeUiPreferences({ highlightOnHover: false }, outlined),
    false,
  );
});

test("ACP emits a notice event and sends text only when an agent lacks image support", async (t) => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), "pt-acp-no-img-"));
  t.after(() => rmSync(tmpDir, { recursive: true, force: true }));

  const fakeAcpScript = path.join(tmpDir, "no-image-acp.mjs");
  writeFileSync(
    fakeAcpScript,
    `
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
const send = (obj) => process.stdout.write(JSON.stringify(obj) + "\\n");
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: 1, agentCapabilities: { promptCapabilities: { image: false } } },
    });
    return;
  }
  if (msg.method === "session/new") {
    send({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "acp-no-img" } });
    return;
  }
  if (msg.method === "session/set_mode") {
    send({ jsonrpc: "2.0", id: msg.id, result: {} });
    return;
  }
  if (msg.method === "session/prompt") {
    send({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        update: {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: JSON.stringify(msg.params.prompt) },
        },
      },
    });
    send({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } });
  }
});
`,
  );

  const manager = new AcpSessionManager({
    config: {
      allowedWorkspaceRoots: [tmpDir],
      providers: {
        "claude-acp": {
          id: "claude-acp",
          label: "Text Only ACP",
          command: process.execPath,
          args: [fakeAcpScript],
          env: {},
        },
      },
    },
  });
  t.after(() => manager.dispose());

  const events: Array<Record<string, unknown>> = [];
  await manager.runPromptTurn({
    requestId: "req-no-img-1",
    providerId: "claude-acp",
    cwd: tmpDir,
    permissionMode: "read-only",
    prompt: "Review Region #1",
    attachments: [
      {
        kind: "image",
        mimeType: "image/jpeg",
        dataUrl: "data:image/jpeg;base64,ZmFrZQ==",
        name: "region-1.jpg",
      },
    ],
    onEvent: (ev: Record<string, unknown>) => events.push(ev),
  });

  const notices = events.filter((e) => e.type === "notice");
  assert.equal(notices.length, 1);
  assert.match(String(notices[0]?.message), /doesn't accept pictures/i);
  const done = events.find((e) => e.type === "done");
  assert.equal(done?.status, "completed");
  const blocks = JSON.parse(String(done?.text ?? "[]")) as Array<{ type: string; text?: string }>;
  assert.equal(blocks.some((b) => b.type === "image"), false);
  assert.ok(blocks.some((b) => b.type === "text" && /could not be attached/i.test(b.text ?? "")));
});

test("capture_screenshot rejects mismatched active tabs before and after capture", async () => {
  let activeTabId: number | undefined = 7;
  let switchDuringCapture: number | undefined;
  let captureCalls = 0;
  let onMessage:
    | ((
        msg: unknown,
        sender: { tab?: { id?: number; windowId?: number }; url?: string },
        sendResponse: (res?: unknown) => void,
      ) => boolean | void)
    | undefined;

  const mockChrome: ChromeApi = {
    runtime: {
      id: EXTENSION_ID,
      getURL: (file) => file,
      sendMessage: (async () => undefined) as ChromeApi["runtime"]["sendMessage"],
      connect: () => {
        throw new Error("unused");
      },
      connectNative: () => {
        throw new Error("unused");
      },
      onMessage: {
        addListener: (cb) => {
          onMessage = cb;
        },
      },
      onConnect: { addListener: () => {} },
    },
    tabs: {
      getCurrent: async () => undefined,
      connect: () => {
        throw new Error("unused");
      },
      sendMessage: (async () => undefined) as ChromeApi["tabs"]["sendMessage"],
      query: async (info) =>
        info.active && info.windowId === 1 && activeTabId !== undefined
          ? [{ id: activeTabId, windowId: 1 }]
          : [],
      captureVisibleTab: async () => {
        captureCalls += 1;
        if (switchDuringCapture !== undefined) activeTabId = switchDuringCapture;
        return "data:image/jpeg;base64,ACTIVE_TAB";
      },
    },
    action: { onClicked: { addListener: () => {} } },
    scripting: { executeScript: async () => [] },
    storage: {
      local: { get: async () => ({}), set: async () => {}, remove: async () => {} },
    },
  };
  initBackground(mockChrome);

  const captureFrom = (tab?: { id?: number; windowId?: number }) =>
    new Promise<BgResponse>((resolve) => {
      onMessage?.({ type: "capture_screenshot" }, { tab }, (res) =>
        resolve(res as BgResponse),
      );
    });

  // 1. Matching active tab before & after -> succeeds.
  const ok = await captureFrom({ id: 7, windowId: 1 });
  assert.equal(ok.ok, true);
  assert.equal(captureCalls, 1);

  // 2. Missing sender.tab.id -> fails closed without capturing.
  const missingSender = await captureFrom(undefined);
  assert.equal(missingSender.ok, false);
  assert.match(missingSender.error, /tab changed/i);
  assert.equal(captureCalls, 1);

  // 3. Different active tab before capture -> fails without capturing.
  activeTabId = 9;
  const beforeSwitch = await captureFrom({ id: 7, windowId: 1 });
  assert.equal(beforeSwitch.ok, false);
  assert.match(beforeSwitch.error, /tab changed/i);
  assert.equal(captureCalls, 1);

  // 4. Tab switches during captureVisibleTab -> discards image and returns retry notice.
  activeTabId = 7;
  switchDuringCapture = 9;
  const duringSwitch = await captureFrom({ id: 7, windowId: 1 });
  assert.equal(duringSwitch.ok, false);
  assert.match(duringSwitch.error, /tab changed/i);
  assert.equal(captureCalls, 2);
});
