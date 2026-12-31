import "fake-indexeddb/auto";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import type { AgentStreamEvent, AgentTarget } from "@cue2code/page-tools";
import {
  canContinueSession,
  chooseTarget,
} from "../packages/page-tools-extension/src/agent-dock";
import { initBackground } from "../packages/page-tools-extension/src/background";
import {
  EMPTY_CHAT,
  DraftScope,
  EMPTY_VIEW,
  applyRunMessage,
  startTurn,
  type ChatState,
  type ChatView,
  type TurnStart,
} from "../packages/page-tools-extension/src/chat-state";
import type {
  ChromeApi,
  ChromePort,
  ChromeStorageArea,
  ChromeTab,
} from "../packages/page-tools-extension/src/chrome-types";
import { EXTENSION_ID } from "../packages/page-tools-extension/src/manifest-data.mjs";
import {
  AGENT_STREAM_PORT,
  type AgentPortClientMessage,
  type AgentPortServerMessage,
  type BgRequest,
  type BgResponse,
  type ExtensionStorageState,
  type SiteProject,
  type NativeHostRequest,
  type StartTurnMessage,
} from "../packages/page-tools-extension/src/protocol";
import { siteOrigin, type PageCommentsResult } from "../packages/page-tools-extension/src/saved-comments";
import type { SavedSiteSummary } from "../packages/page-tools-extension/src/state-store";
import { StateStore } from "../packages/page-tools-extension/src/state-store";
import { settle, tracked } from "./page-tools-work";

const SITE_A = "http://localhost:3000";
const SITE_B = "http://localhost:4000";

function memoryArea(items: Record<string, unknown> = {}): ChromeStorageArea {
  return tracked("storage", {
    get: async (keys?: string | string[] | null) =>
      structuredClone(
        keys == null
          ? items
          : Object.fromEntries([keys].flat().map((key) => [key, items[key]])),
      ),
    set: async (next: Record<string, unknown>) => {
      Object.assign(items, structuredClone(next));
    },
    remove: async (keys: string | string[]) => {
      for (const key of [keys].flat()) delete items[key];
    },
  } as ChromeStorageArea);
}

function portPair(sender?: ChromePort["sender"]) {
  const listeners = new Set<(msg: unknown) => void>();
  const closers = new Set<() => void>();
  const received: unknown[] = [];
  const port: ChromePort = {
    name: AGENT_STREAM_PORT,
    ...(sender ? { sender } : {}),
    postMessage: (msg) => received.push(structuredClone(msg)),
    disconnect: () => {},
    onMessage: {
      addListener: (cb) => listeners.add(cb),
      removeListener: (cb) => listeners.delete(cb),
    },
    onDisconnect: {
      addListener: (cb) => closers.add(cb),
      removeListener: (cb) => closers.delete(cb),
    },
  };
  return {
    port,
    received,
    send: (msg: unknown) => {
      for (const cb of [...listeners]) cb(structuredClone(msg));
    },
    close: () => {
      for (const cb of [...closers]) cb();
    },
  };
}

let databases = 0;

/** Ends agents a test left running. Their keep-alive timer would hold the process open. */
const hosts: { close: () => void }[] = [];
after(() => {
  for (const host of hosts) host.close();
});

type Browser = { local: ChromeStorageArea; session: ChromeStorageArea; store: StateStore };

/** Both sites belong to the same project unless a test says otherwise. */
function newBrowser(folders: Record<string, string> = { [SITE_A]: "/work/a", [SITE_B]: "/work/a" }): Browser {
  return {
    local: memoryArea({ pt_ext_workspaces_v1: folders }),
    session: memoryArea(),
    store: tracked("store", new StateStore(`chats-test-${++databases}`)),
  };
}

/** One background worker. Starting a second one on the same browser is a worker restart. */
function startWorker(browser: Browser, os = "mac") {
  const host = portPair();
  hosts.push(host);
  const commands: { tabId: number; type: string }[] = [];
  /** Where each tab is by the time the worker looks. */
  const pages = new Map<number, string>();
  let onMessage: Parameters<ChromeApi["runtime"]["onMessage"]["addListener"]>[0] | undefined;
  let onConnect: ((port: ChromePort) => void) | undefined;
  let onRemoved: ((tabId: number) => void) | undefined;
  let onUpdated:
    | ((tabId: number, change: { status?: string; url?: string }, tab: ChromeTab) => void)
    | undefined;
  const chrome = {
    runtime: {
      id: EXTENSION_ID,
      connectNative: () => host.port,
      getPlatformInfo: async () => ({ os }),
      onMessage: { addListener: (cb: typeof onMessage) => (onMessage = cb) },
      onConnect: { addListener: (cb: typeof onConnect) => (onConnect = cb) },
    },
    action: { onClicked: { addListener: () => {} } },
    tabs: tracked("tabs", {
      onRemoved: { addListener: (cb: typeof onRemoved) => (onRemoved = cb) },
      onUpdated: { addListener: (cb: typeof onUpdated) => (onUpdated = cb) },
      sendMessage: async (tabId: number, msg: { type: string }) => {
        commands.push({ tabId, type: msg.type });
      },
    }),
    scripting: tracked("scripting", {
      executeScript: async ({ target }: { target: { tabId: number } }) => {
        const url = pages.get(target.tabId);
        return url ? [{ result: new URL(url).origin, documentId: url }] : [];
      },
    }),
    storage: { local: browser.local, session: browser.session },
  } as unknown as ChromeApi;
  initBackground(chrome, browser.store);

  const call = <T>(
    url: string,
    tabId: number,
    req: BgRequest,
  ): Promise<T> =>
    new Promise((resolve, reject) => {
      onMessage?.(structuredClone(req), { url, tab: { id: tabId, url } }, (raw) => {
        const res = raw as BgResponse;
        if (res.ok) resolve(res.data as T);
        else reject(new Error(res.error));
      });
    });

  const openDock = async (url: string, folder = "/work/a", tabId = 1, incognito = false) => {
    const pair = portPair({ url, tab: { id: tabId, url, incognito } });
    onConnect?.(pair.port);
    /** Starts go to the chat on screen, unless they name another one. */
    const send = (msg: AgentPortClientMessage | Start) =>
      pair.send("turn" in msg ? { chatId: latest()?.chat.id, ...msg } : msg);
    send({ type: "attach", folder });
    await settle();
    const messages = pair.received as AgentPortServerMessage[];
    const latest = () =>
      messages.findLast((m) => m.type === "chat") as Extract<
        AgentPortServerMessage,
        { type: "chat" }
      >;
    const list = () => {
      const last = messages.findLast((m) => m.type === "chats");
      return last?.type === "chats" ? last.chats : undefined;
    };
    const refusal = () => {
      const last = messages.findLast((m) => m.type === "refused");
      return last?.type === "refused" ? last.message : undefined;
    };
    /** Sends a message and waits until the background handled it. */
    const ask = async (msg: AgentPortClientMessage | Start) => {
      send(msg);
      await settle();
      return latest();
    };
    return { messages, latest, list, refusal, send, ask, close: pair.close };
  };

  const hostRequests = host.received as NativeHostRequest[];
  return {
    call,
    endHost: host.close,
    commands,
    pages,
    openDock,
    prompts: () => hostRequests.filter((r) => r.action === "prompt"),
    projectRequests: () => hostRequests.filter((r) => r.action === "project"),
    answerProject: (reqId: string, data: unknown) => host.send({ reqId, type: "project_result", data }),
    cancels: () =>
      hostRequests.flatMap((r) => (r.action === "cancel" ? [r.targetReqId] : [])),
    closedSessions: () =>
      hostRequests.flatMap((r) => (r.action === "close_session" ? [r.sessionId] : [])),
    clearSaved: () =>
      call<SavedSiteSummary[]>(`chrome-extension://${EXTENSION_ID}/options.html`, 9, {
        type: "clear_saved",
      }),
    emit: (reqId: string, event: AgentStreamEvent) => host.send({ reqId, type: "event", event }),
    setFolder: (origin: string, cwd: string) =>
      call(`${origin}/`, 1, { type: "set_origin_workspace", origin, cwd }),
    closeTab: (tabId: number) => onRemoved?.(tabId),
    updateTab: (tabId: number, url: string | undefined, status: string) => {
      if (url) pages.set(tabId, url);
      onUpdated?.(tabId, { status }, { id: tabId, ...(url ? { url } : {}) });
    },
  };
}

function turn(cwd: string, extra: Partial<TurnStart> = {}): TurnStart {
  return {
    targetId: "acp:omp-acp",
    agentName: "omp",
    isFollowUp: false,
    cwd,
    permissionMode: "workspace-write",
    userTurnId: "u1",
    assistantTurnId: "a1",
    userText: "Fix the header",
    draft: "Fix the header",
    notices: [],
    delivery: { marks: [], shotIds: [] },
    ...extra,
  };
}

type Start = Omit<Extract<StartTurnMessage, { type: "start_acp_turn" }>, "chatId">;

function start(requestId: string, cwd: string, extra?: Partial<TurnStart>): Start {
  return {
    type: "start_acp_turn",
    requestId,
    turn: turn(cwd, extra),
    providerId: "omp-acp",
    cwd,
    permissionMode: extra?.permissionMode ?? "workspace-write",
    prompt: "Fix the header",
  };
}

const answer = (state: ChatState) => state.turns.find((t) => t.role === "assistant");

test("an agent keeps working through a refresh, and its comments are marked sent without a dock", async () => {
  const browser = newBrowser();
  const bg = startWorker(browser);
  const url = `${SITE_A}/jobs`;
  await bg.setFolder(SITE_A, "/work/a");
  await bg.call(url, 1, {
    type: "save_comment",
    client: "c",
    folder: "/work/a",
    comment: {
      page: "/jobs",
      annotation: {
        id: "c1",
        number: 1,
        point: { clientX: 1, clientY: 1, pageX: 1, pageY: 1, xPct: 1, yPct: 1 },
        url,
        comment: "Too tight",
        createdAt: 1,
        updatedAt: 1,
      },
    },
  });

  const before = await bg.openDock(url, "/work/a");
  before.send(
    start("r1", "/work/a", {
      delivery: {
        marks: [{ id: "c1", mark: { at: 5, to: "omp", updatedAt: 1 } }],
        shotIds: ["shot-1"],
        contextSignature: "sig",
      },
    }),
  );
  await settle();
  bg.emit("r1", { type: "session", sessionId: "s1" });
  before.close();
  bg.updateTab(1, url, "loading");

  // The agent answers while no page is there.
  bg.emit("r1", { type: "text", delta: "Working " });
  await settle();
  assert.deepEqual(bg.cancels(), []);
  const saved = await bg.call<PageCommentsResult>(url, 1, {
    type: "get_page_comments",
    page: "/jobs",
  });
  assert.equal(saved.comments[0]?.sent?.to, "omp");

  const after = await bg.openDock(url, "/work/a");
  const { state } = after.latest();
  assert.equal(answer(state)?.text, "Working ");
  assert.equal(state.run?.requestId, "r1");
  assert.equal(state.session?.sessionId, "s1");
  assert.deepEqual(state.sentShotIds, ["shot-1"]);
  assert.equal(state.contextSignature, "sig");

  bg.emit("r1", { type: "text", delta: "done" });
  bg.emit("r1", { type: "done", status: "completed" });
  await settle();
  const live = after.messages.reduce(
    (s, m) =>
      m.type === "event" || m.type === "result" ? applyRunMessage(s, m).state : s,
    state,
  );
  assert.equal(answer(live)?.text, "Working done");
  assert.equal(answer(live)?.status, "completed");
  assert.equal(live.run, undefined);
});

test("tabs of the same project share saved chats, and other sites and folders never see them", async () => {
  const bg = startWorker(newBrowser());
  await bg.setFolder(SITE_A, "/work/a");
  const own = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
  own.send(start("r1", "/work/a"));
  await settle();

  assert.equal(own.latest().state.turns.length, 2);
  const chatId = own.latest().chat.id;
  await bg.setFolder(SITE_B, "/work/a");
  const other = await bg.openDock(`${SITE_B}/`, "/work/a", 1);
  // A dock that names another folder than its site has gets nothing to work with.
  const wrong = await bg.openDock(`${SITE_A}/`, "/work/b", 1);
  for (const dock of [other, wrong]) {
    // Knowing the id must not be enough to read, rename or delete it.
    await dock.ask({ type: "open_chat", chatId });
    await dock.ask({ type: "rename_chat", chatId, name: "stolen" });
    await dock.ask({ type: "delete_chat", chatId });
  }
  bg.emit("r1", { type: "text", delta: "secretsecret" });
  await settle();
  assert.deepEqual(other.list(), []);
  assert.deepEqual(other.latest().state, EMPTY_CHAT);
  assert.equal(JSON.stringify(other.messages).includes("secret"), false);
  assert.ok(
    wrong.messages.every((m) => m.type === "folder_changed" && m.folder === "/work/a"),
    "it only learns its own site's folder",
  );
  assert.deepEqual(bg.cancels(), []);

  // A new tab starts its own chat and can open the other one while its agent works.
  const second = await bg.openDock(`${SITE_A}/`, "/work/a", 2);
  assert.deepEqual(second.latest().state, EMPTY_CHAT);
  assert.deepEqual(
    second.list()?.map((c) => [c.id, c.name, c.agentName, c.running]),
    [[chatId, "Fix the header", "omp", true]],
  );
  assert.equal(answer((await second.ask({ type: "open_chat", chatId })).state)?.text, "secretsecret");
  bg.emit("r1", { type: "text", delta: "!" });
  await settle();
  assert.equal(second.messages.at(-1)?.type, "event");

  // The agent stays with the tab that still shows its chat.
  own.close();
  bg.closeTab(1);
  await settle();
  assert.deepEqual(bg.cancels(), []);
  bg.closeTab(2);
  second.close();
  await settle();
  assert.deepEqual(bg.cancels(), ["r1"]);
});

test("a local chat and its Write folder cannot follow the tab to another directory", async () => {
  const bg = startWorker(newBrowser({ "file://": "/work/old" }));
  const url = "file:///work/site/index.html";
  const origin = siteOrigin(url);
  assert.ok(origin);
  await bg.call(url, 1, { type: "set_origin_workspace", origin, cwd: "/work/site" });
  const own = await bg.openDock(url, "/work/site");
  const { chat } = await own.ask(start("own", "/work/site"));
  bg.emit("own", { type: "done", status: "completed" });
  await settle();

  const sibling = await bg.openDock("file:///work/site/help.html", "/work/site", 2);
  assert.deepEqual(sibling.list()?.map(({ id }) => id), [chat.id]);

  const otherUrl = "file:///work/site-other/index.html";
  bg.updateTab(1, otherUrl, "loading");
  const other = await bg.openDock(otherUrl, "");
  await other.ask({ type: "open_chat", chatId: chat.id });
  assert.deepEqual(other.list(), []);
  assert.notEqual(other.latest().chat.id, chat.id);
  await other.ask(start("other", "/work/site"));
  assert.match(other.refusal() ?? "", /choose this site's project folder/i);
  assert.deepEqual(bg.prompts().map(({ reqId }) => reqId), ["own"]);

  const root = await bg.call<ExtensionStorageState>("file:///index.html", 3, { type: "get_storage_state" });
  assert.equal(root.folder, "", "a root file cannot use the old global workspace");
});

test("switching chats keeps the agent working and each chat's unsent message", async () => {
  const bg = startWorker(newBrowser());
  const url = `${SITE_A}/`;
  await bg.setFolder(SITE_A, "/work/a");
  const dock = await bg.openDock(url, "/work/a");
  dock.send(start("r1", "/work/a"));
  await settle();
  const first = dock.latest().chat.id;
  const save = (chatId: string, draft: string) =>
    bg.call(url, 1, {
      type: "save_chat_view",
      folder: "/work/a",
      chatId,
      view: { ...EMPTY_VIEW, draft },
    });
  await save(first, "for the first");

  const empty = await dock.ask({ type: "new_chat", targetId: "acp:agy-acp" });
  assert.notEqual(empty.chat.id, first);
  assert.deepEqual(empty.state, EMPTY_CHAT);
  assert.equal(empty.view.draft, "");
  assert.equal(empty.view.targetId, "acp:agy-acp");
  assert.equal(empty.view.showConversation, false);
  await save(empty.chat.id, "for the second");
  // A late save from the chat that was left must not end up in this one.
  await save(first, "for the first, edited");

  bg.emit("r1", { type: "text", delta: "Still working" });
  await settle();
  assert.deepEqual(bg.cancels(), []);
  assert.deepEqual(dock.latest().state, EMPTY_CHAT);

  const back = await dock.ask({ type: "open_chat", chatId: first });
  assert.equal(answer(back.state)?.text, "Still working");
  assert.equal(back.view.draft, "for the first, edited");
  assert.equal(back.view.targetId, "acp:omp-acp");
  // New chat returns to the tab's empty chat instead of losing what was typed there.
  const again = await dock.ask({ type: "new_chat", targetId: "" });
  assert.equal(again.chat.id, empty.chat.id);
  assert.equal(again.view.draft, "for the second");
  assert.equal(dock.list()?.length, 1, "a chat without messages is not listed");
});

test("two agents never change files in the same folder at once", async () => {
  const bg = startWorker(newBrowser());
  const a = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
  a.send(start("a1", "/work/a"));
  await settle();
  const inFolder = async (cwd: string) => {
    await bg.setFolder(SITE_B, cwd);
    return bg.openDock(`${SITE_B}/`, cwd, 2);
  };
  for (const cwd of ["/work/a", "/work/a/packages/ui", "/work"]) {
    const b = await inFolder(cwd);
    await b.ask(start("b1", cwd));
    assert.match(b.refusal() ?? "", /already change files/, cwd);
    assert.deepEqual(b.latest().state, EMPTY_CHAT, "a refused message leaves no trace");
  }
  assert.equal(bg.prompts().length, 1);
  const same = await inFolder("/work/a");
  await same.ask(start("b2", "/work/a", { permissionMode: "read-only" }));
  const next = await inFolder("/work/ab");
  await next.ask(start("b3", "/work/ab"));
  assert.equal(bg.prompts().length, 3);

  bg.emit("a1", { type: "done", status: "completed" });
  const later = await inFolder("/work/a");
  await later.ask({ type: "new_chat", targetId: "" });
  await later.ask(start("b4", "/work/a"));
  assert.equal(bg.prompts().length, 4);
});

test("a message for a chat that was left goes back there instead of into the one on screen", async () => {
  const bg = startWorker(newBrowser());
  const dock = await bg.openDock(`${SITE_A}/`);
  const first = (await dock.ask(start("r1", "/work/a"))).chat.id;
  bg.emit("r1", { type: "done", status: "completed" });
  await dock.ask({ type: "new_chat", targetId: "" });

  // Sent in the moment before the dock got the new chat.
  await dock.ask({ ...start("late", "/work/a", { draft: "for the first" }), chatId: first });
  assert.match(dock.refusal() ?? "", /still in the chat where you typed it/);
  assert.deepEqual(dock.latest().state, EMPTY_CHAT);
  assert.equal(bg.prompts().length, 1);
  assert.equal((await dock.ask({ type: "open_chat", chatId: first })).view.draft, "for the first");
});

test("a refresh right after sending does not bring the sent text back", async () => {
  const bg = startWorker(newBrowser());
  const url = `${SITE_A}/`;
  const dock = await bg.openDock(url);
  const { chat } = dock.latest();
  const save = (draft: string) =>
    bg.call(url, 1, {
      type: "save_chat_view",
      folder: "",
      chatId: chat.id,
      view: { ...EMPTY_VIEW, draft },
    });
  await save("Fix the header");
  await dock.ask(start("r1", "/work/a"));
  await save("Fix the header");
  dock.close();
  const refreshed = await bg.openDock(url);
  assert.equal(refreshed.latest().view.draft, "");
  await save("next message");
  assert.equal((await bg.openDock(url)).latest().view.draft, "next message");
});

test("a message still waiting when its page is left never starts an agent", async () => {
  const bg = startWorker(newBrowser());
  await bg.setFolder(SITE_A, "/work/a");
  for (const [name, leave] of [
    ["closed", () => bg.closeTab(1)],
    ["another site", () => bg.updateTab(1, `${SITE_B}/`, "loading")],
  ] as const) {
    const dock = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
    dock.send(start(name, "/work/a"));
    leave();
    dock.close();
    await settle();
    assert.equal(bg.prompts().length, 0, name);
  }
  // A refresh of the same page is not leaving it.
  const dock = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
  dock.send(start("refreshed", "/work/a"));
  bg.updateTab(1, `${SITE_A}/`, "loading");
  dock.close();
  await settle();
  assert.equal(bg.prompts().length, 1);
});

test("asking for drafts does not make the chat read-only", async () => {
  const bg = startWorker(newBrowser());
  const dock = await bg.openDock(`${SITE_A}/`);
  const { chat } = await dock.ask(
    start("r1", "/work/a", { drafts: true, permissionMode: "read-only" }),
  );
  assert.equal(bg.prompts()[0]?.permissionMode, "read-only");
  bg.emit("r1", { type: "done", status: "completed" });
  await dock.ask({ type: "new_chat", targetId: "" });
  const back = await dock.ask({ type: "open_chat", chatId: chat.id });
  assert.equal(back.view.permissionMode, "workspace-write");
});

test("a chat keeps the agent of its first message", async () => {
  const bg = startWorker(newBrowser());
  const dock = await bg.openDock(`${SITE_A}/`);
  await dock.ask(start("r1", "/work/a"));
  await dock.ask(start("early", "/work/a"));
  assert.match(dock.refusal() ?? "", /still working/);
  bg.emit("r1", { type: "done", status: "completed" });
  await dock.ask(start("r2", "/work/a", { targetId: "acp:agy-acp", agentName: "Antigravity" }));
  assert.match(dock.refusal() ?? "", /belongs to omp/);
  assert.equal(bg.prompts().length, 1);
});

test("a saved chat outlives its tab and the browser, with its name", async () => {
  const browser = newBrowser();
  const bg = startWorker(browser);
  await bg.setFolder(SITE_A, "/work/a");
  const dock = await bg.openDock(`${SITE_A}/`, "/work/a");
  await dock.ask(start("r1", "/work/a"));
  bg.emit("r1", { type: "session", sessionId: "agent-session" });
  bg.emit("r1", { type: "text", delta: "Done." });
  bg.emit("r1", { type: "done", status: "completed" });
  const chatId = dock.latest().chat.id;
  await dock.ask({ type: "rename_chat", chatId, name: "  Header   work " });
  assert.equal(dock.latest().chat.name, "Header work");
  await dock.ask({ type: "rename_chat", chatId, name: "   " });
  bg.closeTab(1);
  await settle();

  const later = startWorker({ ...browser, session: memoryArea() });
  const reopened = await later.openDock(`${SITE_A}/`, "/work/a", 7);
  assert.deepEqual(reopened.list()?.map((c) => [c.name, c.running]), [["Header work", false]]);
  const { state, chat } = await reopened.ask({ type: "open_chat", chatId });
  assert.equal(answer(state)?.text, "Done.");
  assert.equal(state.session?.sessionId, "agent-session");
  assert.equal(chat.targetId, "acp:omp-acp");
});

test("a deleted chat stops its agent, leaves every tab and does not come back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const browser = newBrowser();
  const bg = startWorker(browser);
  const dock = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
  await dock.ask(start("r1", "/work/a"));
  bg.emit("r1", { type: "session", sessionId: "agent-session" });
  const chatId = dock.latest().chat.id;
  const other = await bg.openDock(`${SITE_A}/`, "/work/a", 2);
  await other.ask({ type: "open_chat", chatId });

  await other.ask({ type: "delete_chat", chatId });
  bg.emit("r1", { type: "text", delta: "late" });
  bg.emit("r1", { type: "done", status: "canceled" });
  // Past the delay after which a changed chat is saved.
  t.mock.timers.tick(1000);
  await settle();
  assert.deepEqual(bg.cancels(), ["r1"]);
  assert.deepEqual(bg.closedSessions(), ["agent-session"]);
  for (const tab of [dock, other]) {
    assert.notEqual(tab.latest().chat.id, chatId);
    assert.deepEqual(tab.latest().state, EMPTY_CHAT);
    assert.deepEqual(tab.list(), []);
  }
  assert.equal(await browser.store.getChat(chatId), undefined);

  await dock.ask(start("r2", "/work/a"));
  assert.equal(dock.list()?.length, 1);
  assert.deepEqual(await bg.clearSaved(), []);
  await settle();
  assert.deepEqual(dock.list(), []);
  assert.deepEqual(dock.latest().state, EMPTY_CHAT);
});

test("a tab whose tools are closed forgets a deleted chat and its unsent message", async () => {
  const url = `${SITE_A}/`;
  const remove: [string, (bg: ReturnType<typeof startWorker>, chatId: string) => unknown][] = [
    [
      "from another tab",
      async (bg, chatId) =>
        (await bg.openDock(url, "/work/a", 2)).ask({ type: "delete_chat", chatId }),
    ],
    ["from Settings", (bg) => bg.clearSaved()],
  ];
  for (const [how, removeChat] of remove) {
    for (const restarted of [false, true]) {
      const name = `${how}${restarted ? ", after a worker restart" : ""}`;
      const browser = newBrowser();
      let bg = startWorker(browser);
      const dock = await bg.openDock(url);
      const { chat } = await dock.ask(start("r1", "/work/a"));
      bg.emit("r1", { type: "done", status: "completed" });
      const save = (chatId: string, draft: string) =>
        bg.call(url, 1, {
          type: "save_chat_view",
          folder: "",
          chatId,
          view: { ...EMPTY_VIEW, draft, targetId: "acp:omp-acp" },
        });
      // An unsent new chat is not part of what gets deleted.
      const empty = await dock.ask({ type: "new_chat", targetId: "" });
      await save(empty.chat.id, "keep this");
      await dock.ask({ type: "open_chat", chatId: chat.id });
      await save(chat.id, "deleted text");
      dock.close();
      if (restarted) bg = startWorker(browser);

      await removeChat(bg, chat.id);
      await save(chat.id, "deleted text");
      await settle();
      const { view, state, chat: shown } = (await bg.openDock(url)).latest();
      assert.equal(shown.id, empty.chat.id, name);
      assert.equal(view.draft, "keep this", name);
      assert.equal(view.targetId, "", name);
      assert.deepEqual(state, EMPTY_CHAT, name);
      const kept = JSON.stringify(await browser.session.get(null));
      assert.equal(kept.includes("deleted text"), false, name);
      assert.equal(kept.includes(chat.id), false, name);
    }
  }
});

test("incognito chats are never saved or listed, and end with their tab", async () => {
  const browser = newBrowser();
  const bg = startWorker(browser);
  const hidden = await bg.openDock(`${SITE_A}/`, "/work/a", 5, true);
  await hidden.ask(start("r1", "/work/a"));
  bg.emit("r1", { type: "done", status: "completed" });
  await settle();
  assert.equal(hidden.list(), null);
  const normal = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
  assert.deepEqual(normal.list(), []);
  await normal.ask({ type: "open_chat", chatId: hidden.latest().chat.id });
  assert.deepEqual(normal.latest().state, EMPTY_CHAT);
  assert.deepEqual(await browser.store.summarize(), []);

  hidden.close();
  const refreshed = await bg.openDock(`${SITE_A}/`, "/work/a", 5, true);
  assert.equal(refreshed.latest().state.turns.length, 2);
  bg.closeTab(5);
  await settle();
  assert.equal(JSON.stringify(await browser.session.get(null)).includes("Fix the header"), false);
});

test("closing the tab, leaving the site or changing its folder stops the agent", async () => {
  const stops: [string, (bg: ReturnType<typeof startWorker>) => unknown][] = [
    ["tab closed", (bg) => bg.closeTab(1)],
    ["another site", (bg) => bg.updateTab(1, `${SITE_B}/`, "loading")],
    ["a page Chrome hides", (bg) => bg.updateTab(1, undefined, "loading")],
    ["another folder", (bg) => bg.setFolder(SITE_A, "/work/b")],
  ];
  for (const [name, leave] of stops) {
    const bg = startWorker(newBrowser());
    await bg.setFolder(SITE_A, "/work/a");
    await bg.setFolder(SITE_B, "/work/z");
    const dock = await bg.openDock(`${SITE_A}/`, "/work/a", 1);
    dock.send(start("mine", "/work/a"));
    const elsewhere = await bg.openDock(`${SITE_B}/`, "/work/z", 2);
    elsewhere.send(start("other", "/work/z"));
    await settle();
    assert.equal(bg.prompts().length, 2);

    await leave(bg);
    await settle();
    assert.deepEqual(bg.cancels(), ["mine"], name);
  }
});

test("returning to a site brings back its message and conversation, not the other site's", async () => {
  const bg = startWorker(newBrowser());
  const view = (draft: string): ChatView => ({ ...EMPTY_VIEW, draft, minimized: true });
  await bg.setFolder(SITE_A, "/work/a");
  const a = await bg.openDock(`${SITE_A}/`, "/work/a");
  const { chat } = await a.ask(start("r1", "/work/a"));
  await bg.call(`${SITE_A}/`, 1, {
    type: "save_chat_view",
    folder: "/work/a",
    chatId: chat.id,
    view: view("for A"),
  });
  a.close();

  bg.updateTab(1, `${SITE_B}/`, "loading");
  const b = await bg.openDock(`${SITE_B}/`);
  assert.equal(b.latest().view.draft, "");
  assert.deepEqual(b.latest().state, EMPTY_CHAT);
  b.close();
  bg.emit("r1", { type: "done", status: "canceled" });

  bg.updateTab(1, `${SITE_A}/`, "loading");
  const back = await bg.openDock(`${SITE_A}/`, "/work/a");
  assert.deepEqual(back.latest().view, view("for A"));
  assert.equal(answer(back.latest().state)?.status, "canceled");
  assert.equal(back.latest().state.run, undefined);

  bg.closeTab(1);
  await settle();
  const reused = await bg.openDock(`${SITE_A}/`, "/work/a");
  assert.equal(reused.latest().view.draft, "");
  assert.deepEqual(reused.latest().state, EMPTY_CHAT);
});

test("what was typed before the site had a folder moves to its first folder", async () => {
  const browser = newBrowser({ [SITE_B]: "/work/b" });
  const bg = startWorker(browser);
  const url = `${SITE_A}/`;
  const { chat } = (await bg.openDock(url, "")).latest();
  const view = { ...EMPTY_VIEW, draft: "Fix the header" };
  await bg.call(url, 1, { type: "save_chat_view", folder: "", chatId: chat.id, view });
  // From an earlier version, whose agents worked in the installer's folder.
  const older = await bg.openDock(`${SITE_B}/`, "/work/b", 2);
  await older.ask(start("r1", "/work/b"));
  bg.emit("r1", { type: "done", status: "completed" });
  await settle();
  const [saved] = await browser.store.listChats({ origin: SITE_B, folder: "/work/b" });
  const { state } = (await browser.store.getChat(saved.id)) ?? {};
  assert.ok(state);
  await browser.store.saveChat({ ...saved, id: "older", origin: SITE_A, folder: "" }, state);

  await bg.setFolder(SITE_A, "/work/a");
  const moved = await bg.openDock(url, "/work/a");
  assert.equal(moved.latest().chat.id, chat.id);
  assert.equal(moved.latest().view.draft, "Fix the header");
  assert.deepEqual(moved.list(), [], "a chat about another project does not move");
});

test("local project discovery only accepts a Git root that contains the UNC page", async () => {
  const bg = startWorker(newBrowser({}), "win");
  const url = "file://127.0.0.1/share/docs%20and%20demos/index.html";
  const answer = bg.call<SiteProject>(url, 1, { type: "find_project" });
  await settle();
  const request = bg.projectRequests().at(-1);
  assert.ok(request?.op === "findProject" && "folder" in request.input);
  assert.equal(request.input.folder, "//127.0.0.1/share/docs and demos/");

  bg.answerProject(request.reqId, { project: "C:\\share\\docs and demos" });
  const found = await answer;
  assert.equal(found.folder, "");
  assert.match(found.problem ?? "", /choose a project folder/i);
  const storage = await bg.call<ExtensionStorageState>(url, 1, { type: "get_storage_state" });
  assert.equal(storage.folder, "");

  const retry = bg.call<SiteProject>(url, 1, { type: "find_project" });
  await settle();
  const again = bg.projectRequests().at(-1);
  assert.ok(again?.op === "findProject" && again.reqId !== request.reqId);
  const project = "\\\\127.0.0.1\\share\\";
  bg.answerProject(again.reqId, { project });
  await settle();
  const web = bg.projectRequests().at(-1);
  assert.ok(web?.op === "webFolders");
  bg.answerProject(web.reqId, { folders: [] });
  assert.equal((await retry).folder, project);
  assert.equal(
    (await bg.call<ExtensionStorageState>(url, 1, { type: "get_storage_state" })).folder,
    project,
  );
});

test("a site without a folder says when the host is gone", async () => {
  const bg = startWorker(newBrowser({}));
  const answer = bg.call<SiteProject>(`${SITE_A}/`, 1, { type: "find_project" });
  await settle();
  bg.endHost();
  const { folder, problem } = await answer;
  assert.equal(folder, "");
  assert.match(problem ?? "", /host/i);
});

test("a chat says so when Chrome restarted the extension under a running agent", async () => {
  const browser = newBrowser();
  const first = startWorker(browser);
  const dock = await first.openDock(`${SITE_A}/`);
  dock.send(start("r1", "/work/a"));
  await settle();

  const second = startWorker(browser);
  const { state } = (await second.openDock(`${SITE_A}/`)).latest();
  assert.equal(state.run, undefined);
  assert.equal(answer(state)?.status, "failed");
  assert.match(answer(state)?.error ?? "", /interrupted/);
});

test("the tools reopen after a refresh of the same site until the user closes them", async () => {
  const bg = startWorker(newBrowser());
  const finishLoading = async (url: string, tabId = 1) => {
    bg.commands.length = 0;
    bg.updateTab(tabId, url, "loading");
    bg.updateTab(tabId, url, "complete");
    await settle();
    return bg.commands.map((c) => c.type);
  };
  await bg.call(`${SITE_A}/x`, 1, { type: "overlay_state", active: true });
  assert.deepEqual(await finishLoading(`${SITE_A}/y`), ["open_overlay"]);
  assert.deepEqual(await finishLoading(`${SITE_B}/`), []);
  assert.deepEqual(await finishLoading(`${SITE_A}/x`, 2), []);
  assert.deepEqual(await finishLoading(`${SITE_A}/x`), ["open_overlay"]);

  // The tab can already be somewhere else when the worker gets to open them.
  bg.commands.length = 0;
  bg.updateTab(1, `${SITE_A}/x`, "complete");
  bg.pages.set(1, `${SITE_B}/`);
  await settle();
  assert.deepEqual(bg.commands, []);

  await bg.call(`${SITE_A}/x`, 1, { type: "overlay_state", active: false });
  assert.deepEqual(await finishLoading(`${SITE_A}/x`), []);
});

test("typed text follows a site to its first folder, and never from one project to another", () => {
  const moves = (...steps: [folder: string, chatId?: string][]) => {
    const scope = new DraftScope();
    let last = { isSame: false, keepsTyped: false };
    for (const [folder, chatId] of steps) {
      scope.request();
      if (chatId) last = scope.arrive(folder, chatId);
    }
    return last;
  };
  const kept = { isSame: false, keepsTyped: true };
  const same = { isSame: true, keepsTyped: true };
  const replaced = { isSame: false, keepsTyped: false };
  assert.deepEqual(moves(["/a", "1"]), kept, "typed while the first chat was loading");
  assert.deepEqual(moves(["", "1"], ["/a", "1"]), same);
  assert.deepEqual(moves(["", "1"], ["/a"], ["/b", "2"]), kept);
  assert.deepEqual(moves(["/a", "1"], ["/b", "2"]), replaced);
  assert.deepEqual(moves(["/a", "1"], [""], ["/b", "2"]), replaced, "the chat without a folder never came");
  assert.deepEqual(moves(["/a", "1"], ["", "2"]), replaced);
  assert.deepEqual(moves(["/a", "1"], [""], ["/a", "1"]), same);

  const scope = new DraftScope();
  scope.request();
  scope.arrive("/a", "1");
  assert.deepEqual(scope.arrive("/a", "2"), replaced, "another chat of the project was opened");
  scope.request();
  assert.equal(scope.passesTo("/b"), false, "the box stays locked until the other chat is here");
});

test("an unavailable agent is never replaced without asking", () => {
  const acp = (id: string): AgentTarget => ({
    id: `acp:${id}`,
    protocol: "acp",
    name: id,
    providerId: id,
  });
  const targets = [acp("omp-acp"), acp("agy-acp")];
  assert.equal(chooseTarget(targets, "")?.id, "acp:omp-acp");
  assert.equal(chooseTarget(targets, "", "agy-acp")?.id, "acp:agy-acp");
  assert.equal(chooseTarget(targets, "acp:omp-acp", "agy-acp")?.id, "acp:omp-acp");
  assert.equal(chooseTarget(targets, "", "codex-acp"), undefined);
  assert.equal(chooseTarget(targets, "acp:claude-acp", "agy-acp"), undefined);

  // The host starts a new session elsewhere, so the message must carry everything again.
  const session = { sessionId: "s", cwd: "/a" };
  assert.equal(canContinueSession(targets[0]!, session, "/a"), true);
  assert.equal(canContinueSession(targets[0]!, session, "/b"), false);
});

test("a follow-up answered by a new agent session says the earlier messages are gone", () => {
  const session = (requestId: string, sessionId: string) =>
    ({ type: "event", requestId, event: { type: "session", sessionId } }) as const;
  const finish = (requestId: string) =>
    ({ type: "error", requestId, message: "ended" }) as const;
  let state = startTurn(EMPTY_CHAT, "r1", turn("/a"));
  state = applyRunMessage(state, session("r1", "s1")).state;
  state = applyRunMessage(state, finish("r1")).state;
  const next = (isFollowUp: boolean) =>
    applyRunMessage(
      startTurn(state, "r2", turn("/a", { isFollowUp, assistantTurnId: "a2" })),
      session("r2", "s2"),
    ).state.turns.at(-1)?.notices;
  assert.match(next(true)?.[0] ?? "", /does not remember/);
  assert.deepEqual(next(false), []);
});

test("an authenticated A2A turn never writes its credential into dock events or saved chat history", async () => {
  const secret = "sess-cred-424242";
  const target = {
    id: "a2a:secret-agent",
    protocol: "a2a" as const,
    name: "Secret Agent",
    url: "https://a2a.example",
    rpcUrl: "https://a2a.example/rpc",
    streaming: true,
  };
  const browser: Browser = {
    local: memoryArea({
      pt_ext_workspaces_v1: { [SITE_A]: "/work/a" },
      pt_ext_a2a_targets_v1: [target],
    }),
    session: memoryArea({
      pt_ext_a2a_secrets_v1: { [target.id]: { kind: "bearer", token: secret } },
    }),
    store: tracked("store", new StateStore(`chats-a2a-redact-${++databases}`)),
  };
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () => {
    const enc = new TextEncoder();
    const frames = [
      JSON.stringify({
        result: {
          kind: "status-update",
          taskId: "t1",
          status: { state: "working", message: { parts: [{ text: `Working with ${secret}` }] } },
        },
      }),
      JSON.stringify({
        result: {
          kind: "artifact-update",
          taskId: "t1",
          artifact: { artifactId: "art", parts: [{ text: "part sess-cred-" }] },
        },
      }),
      JSON.stringify({
        result: {
          kind: "artifact-update",
          taskId: "t1",
          append: true,
          artifact: { artifactId: "art", parts: [{ text: "424242 done" }] },
        },
      }),
      JSON.stringify({
        result: {
          kind: "task",
          id: "t1",
          status: { state: "completed", message: { parts: [{ text: `Done ${secret}` }] } },
        },
      }),
    ];
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const frame of frames) controller.enqueue(enc.encode(`data: ${frame}\n\n`));
        controller.close();
      },
    });
    return new Response(stream, { headers: { "Content-Type": "text/event-stream" } });
  };
  try {
    const bg = startWorker(browser);
    const dock = await bg.openDock(`${SITE_A}/`, "/work/a");
    const chatId = dock.latest().chat.id;
    const msg: Extract<StartTurnMessage, { type: "start_a2a_turn" }> = {
      type: "start_a2a_turn",
      chatId,
      requestId: "a2a-1",
      turn: turn("/work/a", { targetId: target.id, agentName: target.name }),
      followUpText: "Say hello",
    };
    await dock.ask(msg);
    await settle();
    const saved = await browser.store.getChat(chatId);
    assert.ok(saved);
    const serialized = JSON.stringify({ messages: dock.messages, saved });
    assert.equal(serialized.includes(secret), false);
    assert.match(answer(saved.state)?.text ?? "", /\[redacted\]/);
    assert.equal(answer(saved.state)?.artifacts[0]?.text, "part [redacted] done");
  } finally {
    globalThis.fetch = originalFetch;
  }
});
