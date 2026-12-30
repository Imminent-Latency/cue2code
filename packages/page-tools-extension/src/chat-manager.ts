import {
  EMPTY_CHAT,
  EMPTY_VIEW,
  addNotice,
  applyRunMessage,
  chatMayUseFolder,
  chatName,
  requestStop,
  startNextInSeries,
  startTurn,
  type ChatRun,
  type ChatState,
  type ChatSummary,
  type ChatView,
  type CommentMark,
  type RunMessage,
  type SavedChat,
  type TurnStart,
} from "./chat-state";
import type { ChromePort, ChromeStorageArea, PageSender } from "./chrome-types";
import {
  MAX_EXPLORE_VERSIONS,
  firstVersionNote,
  nextVersionPrompt,
  readVersionName,
  versionsNote,
} from "./explore";
import {
  comparison,
  defaultVersion,
  nextLabel,
  pointAtCopy,
  withDescendants,
  type CopyVersion,
  type PreviewInfo,
  type ProjectCopy,
  type ProjectHost,
} from "./project-copies";
import type {
  AgentPortClientMessage,
  AgentPortServerMessage,
  StartTurnMessage,
} from "./protocol";
import { siteOrigin } from "./saved-comments";
import type { CommentSite, StateStore } from "./state-store";
import type { AcpTurn, TurnRunner } from "./turn-runner";

const PERSIST_DELAY_MS = 400;
/** Chats that nobody shows leave memory after this. They are still on disk. */
const IDLE_CHAT_MS = 10 * 60_000;
export const NO_TAB = -1;
const FOLDER_CHANGED =
  "This site's project folder changed, so nothing was sent. Check the comments and send again.";
const COPY_NOTE =
  "Your working folder is a separate copy of the project. Change files only inside it, and do not switch its Git branch.";

/** Everything kept for a tab starts with this, so closing the tab can remove it. */
export function tabKeyPrefix(tabId: number): string {
  return `pt_ext_tab:${tabId}:`;
}

const TAB_CHAT_KEY_RE = /^pt_ext_tab:(-?\d+):chat:(.+)$/;

/** Who is asking, from what Chrome reports and the background has stored. */
export type PageIdentity = {
  tabId: number;
  /** The page's own address, which its comments belong to. */
  pageOrigin: string;
  /** The site whose chats these are. A preview shows the chats of the site it previews. */
  origin: string;
  /** The site's project folder, empty when it has none. */
  folder: string;
  incognito: boolean;
};

type LiveChat = {
  info: SavedChat;
  state: ChatState;
  /** Set for incognito tabs. Their chat stays in memory and ends with the tab. */
  privateTab?: number;
  deleted: boolean;
  persistTimer?: ReturnType<typeof setTimeout>;
  /** The last change to the chat's copy. Changes run one after another. */
  copyWork: Promise<unknown>;
  /** How many of those changes are not done. */
  copyChanges: number;
  usedAt: number;
};

/** What one tab shows for a site and project folder. */
type TabChat = {
  chatId: string;
  /** This tab's chat without messages yet, so its unsent text is not lost. */
  emptyChatId?: string;
  view: ChatView;
  drafts: Record<string, string>;
};

/** A page in a tab. Messages still waiting when it is left must not start anything. */
type Visit = { tabId: number; pageOrigin: string; left: boolean };

type Connection = {
  port: ChromePort;
  visit: Visit;
  owner?: PageIdentity;
  shown?: { folder: string; tabChat: TabChat; chat: LiveChat };
};

type Run = {
  chat: LiveChat;
  tabId: number;
  /** Where the message was written, whose comments it carries. */
  pageOrigin: string;
  message: StartTurnMessage;
  /** The project folder a local agent may change. A separate copy is only the chat's own. */
  writesIn?: string;
  /** Set for a chat with its own copy. */
  copy?: CopyWork;
  /** Every turn of the request. Stop can still name the one before. */
  requestIds: Set<string>;
};

type CopyWork = {
  /** The commit every version of the request starts from, once it is known. */
  start?: string;
  /** Versions that this request made so far. */
  made: string[];
  /** One could not be saved, so its files are still there. */
  failed?: boolean;
};

export type ChatManagerDeps = {
  runner: TurnRunner;
  store: StateStore;
  host: ProjectHost;
  identify: (sender: PageSender) => Promise<PageIdentity>;
  previewOf: (site: CommentSite) => PreviewInfo | null;
  onDeleted: (chatIds: ReadonlySet<string>) => void;
  /** Memory only: Chrome empties it when the browser closes. */
  tabStorage?: ChromeStorageArea;
  onDelivered: (pageOrigin: string, marks: CommentMark[]) => void;
  closeAcpSession: (sessionId: string) => void;
  onRunningChange: (tabId: number) => void;
};

function overlaps(a: string, b: string): boolean {
  return a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`);
}

function reason(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * The version to continue from. Null is "Current", which means what the project has from this
 * chat. That includes an applied version that was discarded: starting without its changes
 * would make the next Apply take them out of the project.
 */
function startCommit(copy: ProjectCopy, from: string | null | undefined): string {
  if (from) return from;
  const selected = from === undefined ? defaultVersion(copy.versions) : undefined;
  return selected?.commit ?? copy.applied ?? copy.base;
}

/**
 * Owns the chats. A chat belongs to a site and project folder, and every tab there can show
 * it. An agent keeps working through a refresh and while its tab shows another chat. It stops
 * when its tab closes or leaves the site, and when the site moves to another folder.
 */
export class ChatManager {
  private readonly chats = new Map<string, Promise<LiveChat>>();
  private readonly tabChats = new Map<string, Promise<TabChat>>();
  private readonly connections = new Set<Connection>();
  private readonly visits = new Set<Visit>();
  private readonly running = new Map<string, Run>();
  /** Repositories that a version is being applied to. */
  private readonly applying = new Set<string>();
  /** Set before a deletion's first step, so nothing can load the chat again meanwhile. */
  private readonly deletedIds = new Set<string>();

  constructor(private readonly deps: ChatManagerDeps) {}

  private tabKey(tabId: number, { origin, folder }: CommentSite): string {
    return `${tabKeyPrefix(tabId)}chat:${JSON.stringify([origin, folder])}`;
  }

  private privateKey(tabId: number, chatId: string): string {
    return `${tabKeyPrefix(tabId)}private:${chatId}`;
  }

  private async readTabStorage<T>(key: string): Promise<T | undefined> {
    try {
      return (await this.deps.tabStorage?.get([key]))?.[key] as T | undefined;
    } catch {
      return undefined;
    }
  }

  private writeTabStorage(key: string, value: unknown): void {
    this.deps.tabStorage?.set({ [key]: value }).catch(() => {
      // Over the storage limit. It still works while the worker lives.
    });
  }

  private openTabChat(tabId: number, site: CommentSite): Promise<TabChat> {
    const key = this.tabKey(tabId, site);
    let tabChat = this.tabChats.get(key);
    if (!tabChat) {
      tabChat = this.readTabStorage<TabChat>(key).then((stored) => {
        if (stored) return stored;
        const chatId = crypto.randomUUID();
        const created = { chatId, emptyChatId: chatId, view: EMPTY_VIEW, drafts: {} };
        this.writeTabStorage(key, created);
        return created;
      });
      this.tabChats.set(key, tabChat);
    }
    return tabChat;
  }

  /** What every tab shows, also tabs whose dock is closed. The live copy is the newest. */
  private async allTabChats(): Promise<Map<string, TabChat>> {
    const stored = (await this.deps.tabStorage?.get(null).catch(() => ({}))) ?? {};
    const all = new Map<string, TabChat>();
    for (const [key, value] of Object.entries(stored)) {
      if (TAB_CHAT_KEY_RE.test(key)) all.set(key, value as TabChat);
    }
    for (const [key, pending] of this.tabChats) all.set(key, await pending);
    return all;
  }

  /** An unknown id is a chat without messages. Rejects for one that is not this page's. */
  private async openChat(id: string, owner: PageIdentity, isNew = false): Promise<LiveChat> {
    if (this.deletedIds.has(id)) throw new Error("This chat was deleted.");
    let pending = this.chats.get(id);
    if (!pending) {
      pending = this.readChat(id, owner, isNew);
      this.chats.set(id, pending);
      // A chat that could not be read must not be replaced by an empty one.
      pending.catch(() => this.chats.delete(id));
    }
    const chat = await pending;
    if (chat.deleted) throw new Error("This chat was deleted.");
    if (
      chat.info.origin !== owner.origin ||
      chat.info.folder !== owner.folder ||
      chat.privateTab !== (owner.incognito ? owner.tabId : undefined)
    ) {
      throw new Error("That chat belongs to another site or project folder.");
    }
    chat.usedAt = Date.now();
    return chat;
  }

  private async readChat(id: string, owner: PageIdentity, isNew: boolean): Promise<LiveChat> {
    let stored: { chat: SavedChat; state: ChatState } | undefined;
    if (!isNew) {
      stored = owner.incognito
        ? await this.readTabStorage(this.privateKey(owner.tabId, id))
        : await this.deps.store.getChat(id);
    }
    const now = Date.now();
    const chat: LiveChat = {
      info: stored?.chat ?? {
        id,
        origin: owner.origin,
        folder: owner.folder,
        name: "",
        targetId: "",
        agentName: "",
        createdAt: now,
        updatedAt: now,
      },
      state: stored?.state ?? EMPTY_CHAT,
      ...(owner.incognito ? { privateTab: owner.tabId } : {}),
      deleted: false,
      copyWork: Promise.resolve(),
      copyChanges: 0,
      usedAt: now,
    };
    const { run } = chat.state;
    if (run) {
      // A stored run without a live one means the worker or the browser stopped under it.
      chat.state = applyRunMessage(chat.state, {
        type: "error",
        requestId: run.requestId,
        message: "The agent was interrupted because the browser or the extension restarted.",
      }).state;
    }
    // What it changed until then would otherwise go unnoticed into a later version.
    if (chat.info.unsaved) this.saveVersion(chat, { made: [] });
    return chat;
  }

  private persist(chat: LiveChat, now = false): void {
    clearTimeout(chat.persistTimer);
    const write = () => {
      chat.persistTimer = undefined;
      if (chat.deleted || chat.state.turns.length === 0) return;
      const { info, state } = chat;
      if (chat.privateTab !== undefined) {
        this.writeTabStorage(this.privateKey(chat.privateTab, info.id), { chat: info, state });
        return;
      }
      this.deps.store.saveChat(info, state).catch(() => {
        // The disk is full. The chat still works while the worker lives.
      });
    };
    if (now) write();
    else chat.persistTimer = setTimeout(write, PERSIST_DELAY_MS);
  }

  /** Drops chats from memory that nothing uses. */
  private async dropIdleChats(): Promise<void> {
    for (const [id, pending] of [...this.chats]) {
      const chat = await pending.catch(() => null);
      if (!chat || chat.privateTab !== undefined || chat.state.run) continue;
      if (chat.persistTimer || chat.copyChanges > 0) continue;
      if (Date.now() - chat.usedAt < IDLE_CHAT_MS || this.viewers(chat).length > 0) continue;
      this.chats.delete(id);
    }
  }

  private post(connection: Connection, message: AgentPortServerMessage): void {
    try {
      connection.port.postMessage(message);
    } catch {
      this.connections.delete(connection);
    }
  }

  private viewers(chat: LiveChat): Connection[] {
    return [...this.connections].filter((c) => c.shown?.chat === chat);
  }

  private postChat(connection: Connection): void {
    if (!connection.shown) return;
    const { folder, chat, tabChat } = connection.shown;
    const { id, name, targetId, agentName, separateCopy, copy } = chat.info;
    this.post(connection, {
      type: "chat",
      folder,
      chat: { id, name, targetId, agentName, separateCopy, copy },
      state: chat.state,
      view: tabChat.view,
      saved: chat.privateTab === undefined,
    });
  }

  private postState(chat: LiveChat): void {
    for (const connection of this.viewers(chat)) this.postChat(connection);
  }

  private notice(chat: LiveChat, turnId: string, text: string): void {
    chat.state = addNotice(chat.state, turnId, text);
    this.persist(chat, true);
    this.postState(chat);
  }

  private async listChats({ origin, folder }: CommentSite): Promise<ChatSummary[]> {
    const chats = new Map(
      (await this.deps.store.listChats({ origin, folder }))
        .filter(({ id }) => !this.deletedIds.has(id))
        .map((info) => [info.id, { info, running: false }]),
    );
    // Live chats can be newer than what is on disk.
    for (const pending of [...this.chats.values()]) {
      const chat = await pending.catch(() => null);
      if (!chat || chat.privateTab !== undefined || chat.info.origin !== origin) continue;
      const { info, state, deleted } = chat;
      if (deleted || info.folder !== folder) chats.delete(info.id);
      else if (state.turns.length > 0) {
        chats.set(info.id, { info, running: Boolean(state.run) });
      }
    }
    return [...chats.values()]
      .sort((a, b) => b.info.updatedAt - a.info.updatedAt)
      .map(({ info: { id, name, targetId, agentName, updatedAt, copy }, running }) => ({
        id,
        name,
        targetId,
        agentName,
        updatedAt,
        running,
        hasCopy: Boolean(copy),
      }));
  }

  /** Connections that show this site and project folder. */
  private showing({ origin, folder }: CommentSite): Connection[] {
    return [...this.connections].filter(
      (c) => c.owner?.origin === origin && c.shown?.folder === folder,
    );
  }

  private async postList(site: CommentSite, only?: Connection): Promise<void> {
    const targets = this.showing(site).filter((c) => !only || c === only);
    if (targets.length === 0) return;
    const chats = await this.listChats(site).catch(() => []);
    for (const target of targets) {
      this.post(target, {
        type: "chats",
        folder: site.folder,
        chats: target.owner?.incognito ? null : chats,
      });
    }
  }

  announcePreview(site: CommentSite, preview: PreviewInfo | null, only?: Connection): void {
    for (const connection of this.showing(site)) {
      if (only && connection !== only) continue;
      this.post(connection, { type: "preview", folder: site.folder, preview });
    }
  }

  connect(port: ChromePort): void {
    const visit: Visit = {
      tabId: port.sender?.tab?.id ?? NO_TAB,
      pageOrigin: siteOrigin(port.sender?.url) ?? "",
      left: false,
    };
    const connection: Connection = { port, visit };
    this.connections.add(connection);
    this.visits.add(visit);
    /** Stops that arrived while their start was still waiting in the queue. */
    const stopped = new Set<string>();

    // In arrival order, so Stop cannot overtake the start it belongs to.
    let queue: Promise<void> = Promise.resolve();
    port.onMessage.addListener((raw) => {
      if (!raw || typeof raw !== "object" || !("type" in raw)) return;
      const msg = raw as AgentPortClientMessage;
      if (msg.type === "cancel_turn") stopped.add(msg.requestId);
      queue = queue
        .then(() => this.handle(connection, msg, stopped))
        .catch((err: unknown) => {
          this.post(connection, { type: "notice", message: reason(err) });
        });
    });
    port.onDisconnect.addListener(() => {
      this.connections.delete(connection);
      // A refresh disconnects too, and what was sent just before it still counts.
      void queue.then(() => this.visits.delete(visit));
    });
  }

  private async handle(
    connection: Connection,
    msg: AgentPortClientMessage,
    stopped: ReadonlySet<string>,
  ): Promise<void> {
    if (msg.type === "cancel_turn") {
      if (connection.shown) this.stop(connection.shown.chat, msg.requestId);
      return;
    }
    const owner = await this.deps.identify(connection.port.sender);
    connection.owner = owner;
    if (msg.type === "attach") {
      // Otherwise the dock loads the site's new folder and attaches again.
      if (msg.folder === owner.folder) await this.attach(connection, owner);
      else this.postFolder(connection, owner.folder);
      return;
    }
    const isStart = msg.type === "start_acp_turn" || msg.type === "start_a2a_turn";
    if (connection.shown?.folder !== owner.folder) {
      if (isStart) this.refuse(connection, msg, FOLDER_CHANGED);
      this.postFolder(connection, owner.folder);
      return;
    }
    switch (msg.type) {
      case "new_chat":
        await this.showNewChat(connection, msg.targetId);
        return;
      case "open_chat":
        await this.show(connection, owner, msg.chatId);
        return;
      case "rename_chat":
        await this.rename(owner, msg.chatId, msg.name);
        return;
      case "delete_chat":
        await this.delete(connection, owner, msg.chatId, msg.removeCopy === true);
        return;
      default:
        await this.handleStart(connection, owner, msg, stopped);
    }
  }

  private postFolder(connection: Connection, folder: string): void {
    this.post(connection, { type: "folder_changed", folder });
  }

  /** Incognito tabs do not see it in Chrome's storage events. */
  privateFolderChanged(origin: string, folder: string): void {
    for (const connection of this.connections) {
      if (connection.owner?.incognito && connection.owner.origin === origin) {
        this.postFolder(connection, folder);
      }
    }
  }

  private async attach(connection: Connection, owner: PageIdentity): Promise<void> {
    const { origin, folder } = owner;
    const tabChat = await this.openTabChat(owner.tabId, owner);
    try {
      const chat = await this.openChat(tabChat.chatId, owner);
      connection.shown = { folder, tabChat, chat };
      this.postChat(connection);
    } catch {
      // Deleted, moved to another folder since, or the disk cannot be read right now.
      delete tabChat.emptyChatId;
      await this.show(connection, owner, null);
    }
    const site = { origin, folder };
    this.announcePreview(site, this.deps.previewOf(site), connection);
    await this.postList(site, connection);
  }

  /** Makes a tab show this chat, also when its page is still loading. */
  async showInTab(tabId: number, site: CommentSite, chatId: string): Promise<void> {
    const owner = { ...site, tabId, pageOrigin: site.origin, incognito: false };
    const [tabChat, chat] = await Promise.all([
      this.openTabChat(tabId, site),
      this.openChat(chatId, owner),
    ]);
    const changes = tabChat.chatId !== chatId;
    tabChat.chatId = chatId;
    const { from: _from, showOverview, ...view } = tabChat.view;
    tabChat.view = {
      ...view,
      ...(showOverview && !changes ? { showOverview } : {}),
      ...(changes ? { draft: tabChat.drafts[chatId] ?? "" } : {}),
      targetId: chat.info.targetId,
      permissionMode: chat.info.permissionMode ?? tabChat.view.permissionMode,
    };
    this.writeTabStorage(this.tabKey(tabId, site), tabChat);
    if (!changes) return;
    for (const connection of this.showing(site)) {
      if (connection.owner?.tabId === tabId) await this.show(connection, owner, chatId);
    }
  }

  private async show(
    connection: Connection,
    owner: PageIdentity,
    /** Null starts a new chat. */
    id: string | null,
    /** The agent to select in an empty chat. Others keep their own. */
    targetId = "",
  ): Promise<void> {
    const chatId = id ?? crypto.randomUUID();
    const chat = await this.openChat(chatId, owner, id === null);
    const tabChat = await this.openTabChat(owner.tabId, owner);
    const isEmpty = chat.state.turns.length === 0;
    if (isEmpty) tabChat.emptyChatId = chatId;
    tabChat.chatId = chatId;
    // The version picked in the chat before means nothing here.
    const { from: _from, showOverview: _showOverview, ...view } = tabChat.view;
    tabChat.view = {
      ...view,
      draft: tabChat.drafts[chatId] ?? "",
      showConversation: !isEmpty,
      targetId: isEmpty ? targetId : chat.info.targetId,
      permissionMode: chat.info.permissionMode ?? tabChat.view.permissionMode,
    };
    connection.shown = { folder: owner.folder, tabChat, chat };
    this.writeTabStorage(this.tabKey(owner.tabId, owner), tabChat);
    this.postChat(connection);
  }

  private async showNewChat(connection: Connection, targetId: string): Promise<void> {
    const { shown, owner } = connection;
    if (!shown || !owner) return;
    const { tabChat, chat } = shown;
    if (chat.privateTab !== undefined && chat.state.turns.length > 0) await this.drop(chat);
    const empty = tabChat.emptyChatId
      ? await this.openChat(tabChat.emptyChatId, owner).catch(() => null)
      : null;
    const reusable = empty?.state.turns.length === 0 ? empty.info.id : null;
    await this.show(connection, owner, reusable, targetId);
  }

  private async rename(owner: PageIdentity, chatId: string, rawName: string): Promise<void> {
    const name = chatName(rawName);
    if (!name) return;
    const chat = await this.openChat(chatId, owner);
    if (chat.state.turns.length === 0) return;
    chat.info = { ...chat.info, name };
    this.persist(chat, true);
    this.postState(chat);
    await this.postList(chat.info);
  }

  private async delete(
    connection: Connection,
    owner: PageIdentity,
    chatId: string,
    removeCopy: boolean,
  ): Promise<void> {
    const chat = await this.openChat(chatId, owner);
    await this.drop(chat);
    await this.deps.store.deleteChat(chatId);
    await this.postList(chat.info);
    const { copy, cwd } = chat.info;
    if (!removeCopy || !copy || !cwd) return;
    // Not awaited: removing installed packages can take a while.
    void this.changeCopy(chat, () => this.deps.host("remove", { folder: cwd, copy })).then(
      ({ removed, ignored }) => {
        if (removed) return;
        const why =
          ignored.length > 0
            ? `has files that Git ignores: ${ignored.join(", ")}`
            : "has changes that are not in a version";
        this.post(connection, {
          type: "notice",
          message: `The chat is deleted. Its project copy ${why}. It is still at ${copy.path}.`,
        });
      },
      (err: unknown) => {
        this.post(connection, {
          type: "notice",
          message: `The chat is deleted, but its project copy is still at ${copy.path}. ${reason(err)}`,
        });
      },
    );
  }

  /** Stops the chat's agent and moves the tabs showing it to an empty chat. */
  private async drop(chat: LiveChat): Promise<void> {
    const { id } = chat.info;
    chat.deleted = true;
    this.deletedIds.add(id);
    this.chats.delete(id);
    clearTimeout(chat.persistTimer);
    if (chat.state.run) this.deps.runner.cancel(chat.state.run.requestId);
    if (chat.state.session?.sessionId) {
      this.deps.closeAcpSession(chat.state.session.sessionId);
    }
    await this.forget(new Set([id]));
    if (chat.privateTab !== undefined) {
      this.deps.tabStorage?.remove(this.privateKey(chat.privateTab, id)).catch(() => {});
      return;
    }
    for (const connection of this.viewers(chat)) {
      await this.showNewChat(connection, "");
    }
  }

  /** Removes deleted chats from every tab, also from tabs whose dock is closed. */
  private async forget(ids: ReadonlySet<string>): Promise<void> {
    for (const id of ids) this.deletedIds.add(id);
    this.deps.onDeleted(ids);
    for (const [key, tabChat] of await this.allTabChats()) {
      const known = [tabChat.chatId, tabChat.emptyChatId, ...Object.keys(tabChat.drafts)];
      if (!known.some((id) => id !== undefined && ids.has(id))) continue;
      for (const id of ids) delete tabChat.drafts[id];
      if (tabChat.emptyChatId && ids.has(tabChat.emptyChatId)) delete tabChat.emptyChatId;
      if (ids.has(tabChat.chatId)) {
        tabChat.chatId = tabChat.emptyChatId ??= crypto.randomUUID();
        tabChat.view = {
          ...tabChat.view,
          draft: tabChat.drafts[tabChat.chatId] ?? "",
          showConversation: false,
          targetId: "",
        };
      }
      this.writeTabStorage(key, tabChat);
    }
  }

  private refuse(connection: Connection, msg: StartTurnMessage, message: string): void {
    const { shown } = connection;
    if (shown && shown.chat.info.id !== msg.chatId && !this.deletedIds.has(msg.chatId)) {
      // The dock shows another chat by now, so the text goes back to where it was typed.
      shown.tabChat.drafts[msg.chatId] ||= msg.turn.draft;
      if (connection.owner) {
        this.writeTabStorage(this.tabKey(connection.owner.tabId, connection.owner), shown.tabChat);
      }
    }
    this.postChat(connection);
    const { requestId, chatId } = msg;
    this.post(connection, { type: "refused", requestId, chatId, message });
  }

  private async handleStart(
    connection: Connection,
    owner: PageIdentity,
    msg: StartTurnMessage,
    stopped: ReadonlySet<string>,
  ): Promise<void> {
    const chat = connection.shown?.chat;
    if (!chat) return;
    if (msg.chatId !== chat.info.id) {
      this.refuse(
        connection,
        msg,
        "Another chat was opened before this message was sent. It is still in the chat where you typed it.",
      );
      return;
    }
    if (msg.type === "start_acp_turn") {
      // The path in the message only says what the user saw.
      const project = owner.folder;
      if (!project || project !== msg.cwd) {
        this.refuse(
          connection,
          msg,
          project ? FOLDER_CHANGED : "Choose this site's project folder first.",
        );
        return;
      }
    }
    if (connection.visit.left) return;
    this.start(connection, owner, chat, msg);
    // Before the agent gets anything, which happens right after this.
    if (stopped.has(msg.requestId)) this.stop(chat, msg.requestId);
  }

  private start(
    connection: Connection,
    owner: PageIdentity,
    chat: LiveChat,
    msg: StartTurnMessage,
  ): void {
    const { requestId, turn } = msg;
    const isLocal = msg.type === "start_acp_turn";
    const isFirst = chat.state.turns.length === 0;
    const inCopy = isLocal && Boolean(isFirst ? turn.separateCopy : chat.info.separateCopy);
    const versions = Math.min(turn.versions ?? 1, MAX_EXPLORE_VERSIONS);
    const writes = isLocal && msg.permissionMode === "workspace-write";
    const writesIn = writes && !inCopy ? msg.cwd : undefined;
    const refusal =
      this.refusal(chat, msg, writesIn) ??
      (versions > 1 && !inCopy
        ? "Making several versions needs a chat that works in a separate copy."
        : versions > 1 && !writes
          ? "Making several versions needs an agent with Write access."
          : null);
    if (refusal) {
      this.refuse(connection, msg, refusal);
      return;
    }

    const started: TurnStart = {
      ...turn,
      versions,
      ...(isLocal ? { cwd: msg.cwd, permissionMode: msg.permissionMode } : {}),
    };
    const updatedAt = Date.now();
    chat.info = {
      ...chat.info,
      ...(isFirst
        ? {
            name: chatName(turn.userText),
            targetId: turn.targetId,
            agentName: turn.agentName,
            ...(inCopy ? { separateCopy: true } : {}),
            createdAt: updatedAt,
          }
        : {}),
      ...(isLocal ? { cwd: msg.cwd } : {}),
      // Drafts are always read-only, which says nothing about the next message.
      ...(isLocal && !turn.drafts ? { permissionMode: msg.permissionMode } : {}),
      updatedAt,
    };
    if (connection.shown) {
      const { tabChat } = connection.shown;
      const { id } = chat.info;
      // Building a quick draft leaves the text that is typed for later.
      if (tabChat.drafts[id] === turn.draft) delete tabChat.drafts[id];
      if (tabChat.view.draft === turn.draft) tabChat.view = { ...tabChat.view, draft: "" };
      this.writeTabStorage(this.tabKey(owner.tabId, owner), tabChat);
    }
    // A session that is not continued starts over, and startTurn drops it.
    const session = turn.isFollowUp ? chat.state.session : undefined;
    chat.state = startTurn(chat.state, requestId, started);
    // A dock that sent before its copy arrived would otherwise lose the message.
    this.postState(chat);

    const run: Run = {
      chat,
      tabId: owner.tabId,
      pageOrigin: owner.pageOrigin,
      message: msg,
      ...(writesIn ? { writesIn } : {}),
      ...(inCopy ? { copy: { made: [] } } : {}),
      requestIds: new Set([requestId]),
    };
    this.track(requestId, run);
    void this.postList(chat.info);
    if (msg.type === "start_a2a_turn") {
      const { feedback, followUpText } = msg;
      this.deps.runner.startA2a(
        requestId,
        {
          targetId: chat.info.targetId,
          feedback,
          followUpText,
          contextId: session?.contextId,
          taskId: session?.taskId,
        },
        (message) => this.receive(run, message),
      );
      return;
    }
    this.deps.runner.startAcp(
      requestId,
      () => this.prepareAcp(run, msg, session?.sessionId),
      (message) => this.receive(run, message),
    );
  }

  private track(requestId: string, run: Run): void {
    this.running.set(requestId, run);
    this.deps.onRunningChange(run.tabId);
    this.persist(run.chat, true);
  }

  /** Why a turn must not start, if it must not. */
  private refusal(
    chat: LiveChat,
    { requestId, turn }: StartTurnMessage,
    writesIn: string | undefined,
  ): string | null {
    const isFirst = chat.state.turns.length === 0;
    if (chat.deleted) return "This chat was deleted.";
    if (chat.state.run) return "This chat's agent is still working.";
    if (this.running.has(requestId)) return "This message was already sent.";
    if (!isFirst && turn.targetId !== chat.info.targetId) {
      return `This chat belongs to ${chat.info.agentName}. Start a new chat to use another agent.`;
    }
    if (turn.isFollowUp && !chat.state.session) {
      return "This chat changed in another tab. Check it and send again.";
    }
    if (isFirst && turn.separateCopy && chat.privateTab !== undefined) {
      return "Chats in incognito windows are not saved, so they cannot work in a separate copy.";
    }
    if (turn.from && !chat.info.copy?.versions.some((v) => v.commit === turn.from)) {
      return "The version you were looking at no longer exists. Choose another one.";
    }
    if (writesIn) {
      for (const run of this.running.values()) {
        if (run.writesIn && overlaps(run.writesIn, writesIn)) {
          return "Another chat's agent can already change files in this folder. Wait for it to finish, stop it, or send this as Read-only. A new chat can also work in a separate copy.";
        }
      }
      for (const root of this.applying) {
        if (overlaps(root, writesIn)) {
          return "A version is being applied to this folder. Send again in a moment.";
        }
      }
    }
    return null;
  }

  private async prepareAcp(
    run: Run,
    msg: Extract<StartTurnMessage, { type: "start_acp_turn" }>,
    sessionId: string | undefined,
  ): Promise<AcpTurn> {
    const { providerId, model, permissionMode, attachments } = msg;
    const series = run.chat.state.run?.series;
    const place = run.copy
      ? await this.placeInCopy(run, run.copy, msg, Boolean(sessionId))
      : { cwd: msg.cwd, prompt: msg.prompt };
    return {
      providerId,
      ...place,
      ...(model ? { model } : {}),
      permissionMode,
      ...(sessionId ? { sessionId } : {}),
      // Later versions of a request continue its session, which has the pictures.
      ...(attachments?.length && (!series || series.index === 1) ? { attachments } : {}),
    };
  }

  /** Brings the chat's copy to where this turn starts, making it for the first message. */
  private placeInCopy(
    { chat }: Run,
    work: CopyWork,
    msg: Extract<StartTurnMessage, { type: "start_acp_turn" }>,
    hasSession: boolean,
  ): Promise<{ cwd: string; prompt: string }> {
    const turnId = chat.state.run?.assistantTurnId ?? "";
    const series = chat.state.run?.series;
    return this.changeCopy(chat, async () => {
      const { host } = this.deps;
      const folder = msg.cwd;
      if (work.failed) {
        throw new Error("The version before this one could not be saved, so this one was not started.");
      }
      let { copy } = chat.info;
      if (!copy) {
        const { id, name } = chat.info;
        const made = await host("create", { folder, id, name });
        copy = { ...made, versions: [], at: made.base };
        if (chat.deleted) {
          await host("remove", { folder, copy });
          throw new Error("This chat was deleted.");
        }
        this.setCopy(chat, copy);
        this.notice(
          chat,
          turnId,
          `Working in a separate copy at ${copy.path}. It includes your uncommitted changes.`,
        );
      }

      // Every version of one request starts where the first one did.
      const start = work.start ?? startCommit(copy, msg.turn.from);
      if (copy.at === start && work.made.length === 0) {
        await host("check", { folder, copy });
      } else {
        const { kept } = await host("goTo", { folder, copy, commit: start });
        copy = { ...copy, at: start };
        this.setCopy(chat, copy);
        if (kept) {
          this.notice(
            chat,
            turnId,
            `The copy had changes that were in no version. They are kept in Git as ${kept.slice(0, 12)}.`,
          );
        }
      }
      work.start = start;
      chat.info = { ...chat.info, unsaved: { start, turnId, inSeries: Boolean(series) } };
      this.persist(chat, true);

      const isNext = series !== undefined && series.index > 1;
      const notes = [
        ...(hasSession ? [] : [COPY_NOTE]),
        // Discarding every version also changes the files that the agent last saw.
        ...(!isNext && (copy.versions.length > 0 || copy.agentAt !== undefined)
          ? [versionsNote(copy, start)]
          : []),
        ...(series?.index === 1 ? [firstVersionNote(series.total)] : []),
      ];
      const request = isNext
        ? nextVersionPrompt(copy, work.made, series)
        : pointAtCopy(msg.prompt, copy);
      return { cwd: copy.cwd, prompt: [...notes, request].join("\n\n") };
    });
  }

  /** Runs one change to a chat's copy after the ones before it. */
  private changeCopy<T>(chat: LiveChat, change: () => Promise<T>): Promise<T> {
    chat.copyChanges += 1;
    const work = chat.copyWork.then(change);
    chat.copyWork = work
      .catch(() => {})
      .then(() => {
        chat.copyChanges -= 1;
      });
    return work;
  }

  private setCopy(chat: LiveChat, copy: ProjectCopy): void {
    chat.info = { ...chat.info, copy };
    this.persist(chat, true);
    this.postState(chat);
  }

  /** Keeps what the agent changed as the chat's next version. */
  private saveVersion(chat: LiveChat, work: CopyWork): void {
    void this.changeCopy(chat, async () => {
      const { copy, cwd, unsaved } = chat.info;
      // Missing when the turn ended before its files were ready.
      if (!copy || !cwd || !unsaved || chat.deleted) return;
      const { start: since, turnId, inSeries } = unsaved;
      let saved: Awaited<ReturnType<typeof this.deps.host<"save">>>;
      try {
        saved = await this.deps.host("save", { folder: cwd, copy, since });
      } catch (err) {
        work.failed = true;
        this.notice(chat, turnId, `These changes are not saved as a version. ${reason(err)}`);
        return;
      }
      const { unsaved: _saved, ...info } = chat.info;
      chat.info = info;
      this.persist(chat, true);
      if (!saved) return;
      if (saved.files > 0) {
        const parent = copy.versions.some((v) => v.commit === since) ? since : null;
        const answered = chat.state.turns.findIndex((t) => t.id === turnId);
        const request = chat.state.turns.slice(0, answered).findLast((t) => t.role === "user");
        const version: CopyVersion = {
          commit: saved.commit,
          parent,
          label: nextLabel(copy.versions, parent),
          files: saved.files,
          at: Date.now(),
          ...(inSeries
            ? {
                ...readVersionName(chat.state.turns[answered]?.text ?? ""),
                ...(request ? { series: request.id } : {}),
              }
            : { idea: chatName(request?.text ?? "") }),
        };
        work.made.push(version.commit);
        this.setCopy(chat, {
          ...copy,
          versions: [...copy.versions, version],
          at: version.commit,
          agentAt: version.commit,
        });
      }
      if (saved.ignored.length > 0) {
        this.notice(
          chat,
          turnId,
          `Git ignores these new files, so they are only in the copy and in no version: ${saved.ignored.join(", ")}.`,
        );
      }
    });
  }

  /** The chat's copy, for a version that a page names by its commit. */
  async openVersion(
    owner: PageIdentity,
    chatId: string,
    commit: string | null,
  ): Promise<{ chat: LiveChat; copy: ProjectCopy; project: string }> {
    const chat = await this.openChat(chatId, owner);
    await chat.copyWork;
    return { chat, ...this.currentCopy(chat, commit) };
  }

  /** Reads the copy again, because an earlier change may have finished meanwhile. */
  private currentCopy(chat: LiveChat, commit: string | null) {
    const { copy, cwd } = chat.info;
    if (!copy || !cwd) throw new Error("This chat has no separate copy.");
    if (commit !== null && !copy.versions.some((v) => v.commit === commit)) {
      throw new Error("That version no longer exists.");
    }
    return { copy, project: cwd };
  }

  /** Makes a version's changes in the project folder, as uncommitted edits. */
  async applyVersion(owner: PageIdentity, chatId: string, commit: string): Promise<void> {
    const { chat } = await this.openVersion(owner, chatId, commit);
    await this.changeCopy(chat, async () => {
      const { copy, project } = this.currentCopy(chat, commit);
      const { root } = copy;
      const busy = [...this.running.values()].some(
        (run) => run.writesIn && overlaps(run.writesIn, root),
      );
      if (busy) {
        throw new Error(
          "An agent is changing files in your project folder. Apply this when it is done.",
        );
      }
      if ([...this.applying].some((other) => overlaps(other, root))) {
        throw new Error("Another version is being applied right now. Try again in a moment.");
      }
      this.applying.add(root);
      const { applying: _interrupted, ...before } = copy;
      let after: ProjectCopy = before;
      try {
        const request = comparison(project, copy, commit);
        this.setCopy(chat, { ...before, applying: commit });
        const result = await this.deps.host("apply", request);
        if (!result.ok) {
          throw new Error(
            `Nothing was applied, because your project has other changes in the same places: ${result.clashes.join(", ") || "unknown files"}.`,
          );
        }
        after = { ...before, applied: commit };
      } finally {
        this.applying.delete(root);
        this.setCopy(chat, after);
      }
    });
  }

  /** Drops a version and the ones made from it. The project folder is not changed. */
  async discardVersion(
    owner: PageIdentity,
    chatId: string,
    commit: string,
  ): Promise<{ project: string; previous: string | null; dropped: ReadonlySet<string> }> {
    const { chat } = await this.openVersion(owner, chatId, commit);
    return this.changeCopy(chat, async () => {
      if (chat.state.run) throw new Error("Wait for the agent to finish, or stop it first.");
      const { copy, project } = this.currentCopy(chat, commit);
      const dropped = withDescendants(copy.versions, commit);
      const previous = copy.versions.find((v) => v.commit === commit)?.parent ?? null;
      // The copy's files follow with the next message, so work done there by hand survives.
      this.setCopy(chat, {
        ...copy,
        versions: copy.versions.filter((v) => !dropped.has(v.commit)),
      });
      return { project, previous, dropped };
    });
  }

  private receive(run: Run, message: RunMessage): void {
    const { chat } = run;
    const before = chat.state.run;
    const { state, delivered } = applyRunMessage(chat.state, message);
    chat.state = state;
    chat.usedAt = Date.now();
    const ended = message.type !== "event";
    if (ended) {
      this.running.delete(message.requestId);
      chat.info = { ...chat.info, updatedAt: Date.now() };
    }
    for (const connection of this.viewers(chat)) this.post(connection, message);
    this.persist(chat, ended);
    if (delivered) this.delivered(run, delivered.marks);
    if (!ended) return;
    if (run.copy) this.saveVersion(chat, run.copy);
    if (before && message.type === "result" && message.result.status === "completed") {
      this.continueSeries(run, before);
    }
    this.deps.onRunningChange(run.tabId);
    void this.postList(chat.info);
  }

  private delivered({ chat, copy, pageOrigin }: Run, marks: CommentMark[]): void {
    if (copy?.start && chat.info.copy) {
      this.setCopy(chat, { ...chat.info.copy, agentAt: copy.start });
    }
    if (chat.privateTab === undefined && marks.length > 0) {
      this.deps.onDelivered(pageOrigin, marks);
    }
  }

  /** Starts the next version of a request, in the same agent session. */
  private continueSeries(run: Run, before: ChatRun): void {
    const { chat, message } = run;
    const { series } = before;
    if (!series || series.index >= series.total || before.stopping || chat.deleted) return;
    if (message.type !== "start_acp_turn") return;
    const sessionId = chat.state.session?.sessionId;
    if (!sessionId) {
      this.notice(chat, before.assistantTurnId, "This agent cannot make further versions.");
      return;
    }
    const requestId = crypto.randomUUID();
    run.requestIds.add(requestId);
    chat.state = startNextInSeries(chat.state, requestId, before);
    this.postState(chat);
    this.track(requestId, run);
    this.deps.runner.startAcp(
      requestId,
      () => this.prepareAcp(run, message, sessionId),
      (next) => this.receive(run, next),
    );
  }

  private stop(chat: LiveChat, requestId: string): void {
    const { run } = chat.state;
    if (!run || run.stopping) return;
    // The next version of a series can start just before Stop arrives for this one.
    if (!this.running.get(run.requestId)?.requestIds.has(requestId)) return;
    chat.state = requestStop(chat.state);
    this.postState(chat);
    this.deps.runner.cancel(run.requestId);
  }

  async saveView(owner: PageIdentity, chatId: string, saved: ChatView): Promise<void> {
    const tabChat = await this.openTabChat(owner.tabId, owner);
    if (this.deletedIds.has(chatId)) return;
    // A page refreshed right after Send still saves the text it sent.
    const wasSent = [...this.running.values()].some(
      ({ chat, message }) => chat.info.id === chatId && message.turn.draft === saved.draft,
    );
    const view = wasSent ? { ...saved, draft: "" } : saved;
    if (view.draft) tabChat.drafts[chatId] = view.draft;
    else delete tabChat.drafts[chatId];
    if (tabChat.chatId === chatId) tabChat.view = view;
    this.writeTabStorage(this.tabKey(owner.tabId, owner), tabChat);
  }

  isRunning(tabId: number): boolean {
    return [...this.running.values()].some((run) => run.tabId === tabId);
  }

  /** Stops agents whose tab is gone, unless another tab still shows their chat. */
  private leave(tabId: number, left: (chat: LiveChat) => boolean): void {
    for (const [requestId, run] of [...this.running]) {
      if (run.tabId !== tabId || !left(run.chat)) continue;
      const other = this.viewers(run.chat).find((c) => c.visit.tabId !== tabId);
      if (other) {
        run.tabId = other.visit.tabId;
        this.deps.onRunningChange(run.tabId);
      } else {
        this.stop(run.chat, requestId);
      }
    }
  }

  private endVisits(tabId: number, left: (visit: Visit) => boolean): void {
    for (const visit of this.visits) {
      if (visit.tabId === tabId && left(visit)) visit.left = true;
    }
  }

  /** Stops the tab's agents that belong to another site than the one it shows now. */
  tabShows(tabId: number, pageOrigin: string | null, site: string | null): void {
    this.endVisits(tabId, (visit) => visit.pageOrigin !== pageOrigin);
    this.leave(tabId, (chat) => chat.info.origin !== site);
  }

  async tabClosed(tabId: number): Promise<void> {
    this.endVisits(tabId, () => true);
    this.leave(tabId, () => true);
    const prefix = tabKeyPrefix(tabId);
    for (const key of [...this.tabChats.keys()]) {
      if (key.startsWith(prefix)) this.tabChats.delete(key);
    }
    for (const [id, pending] of [...this.chats]) {
      const chat = await pending.catch(() => null);
      if (chat?.privateTab !== tabId) continue;
      chat.deleted = true;
      this.chats.delete(id);
    }
    const stored = Object.keys((await this.deps.tabStorage?.get(null)) ?? {});
    const keys = stored.filter((key) => key.startsWith(prefix));
    if (keys.length > 0) await this.deps.tabStorage?.remove(keys);
    await this.dropIdleChats();
  }

  isWorking(origin: string, folder: string): boolean {
    return [...this.running.values()].some(
      ({ chat }) => chat.info.origin === origin && chat.info.folder === folder,
    );
  }

  /** Stops agents working outside the site's new folder, or on another project's chat. */
  folderChanged(origin: string, folder: string): void {
    for (const [requestId, { chat }] of [...this.running]) {
      if (chat.info.origin !== origin) continue;
      if (chat.info.folder !== folder || (folder && !chatMayUseFolder(chat.info, folder))) {
        this.stop(chat, requestId);
      }
    }
  }

  /**
   * Chats from before a site had a folder move to the first folder chosen, like comments.
   * The store has moved the saved ones already.
   */
  async adoptFolder(origin: string, folder: string): Promise<void> {
    for (const pending of [...this.chats.values()]) {
      const chat = await pending.catch(() => null);
      if (!chat || chat.privateTab !== undefined) continue;
      const { info } = chat;
      if (info.origin !== origin || info.folder || !chatMayUseFolder(info, folder)) continue;
      chat.info = { ...info, folder };
      this.persist(chat, true);
    }
    // Chats that worked in another folder keep belonging to the site without one.
    const staying = new Set(
      (await this.deps.store.listChats({ origin, folder: "" }))
        .filter((chat) => !chatMayUseFolder(chat, folder))
        .map(({ id }) => id),
    );
    for (const [key, tabChat] of await this.allTabChats()) {
      const [, tabId = "", site = ""] = TAB_CHAT_KEY_RE.exec(key) ?? [];
      if (site !== JSON.stringify([origin, ""]) || staying.has(tabChat.chatId)) continue;
      const target = this.tabKey(Number(tabId), { origin, folder });
      if (this.tabChats.has(target) || (await this.readTabStorage(target))) continue;
      this.tabChats.delete(key);
      this.tabChats.set(target, Promise.resolve(tabChat));
      this.writeTabStorage(target, tabChat);
      this.deps.tabStorage?.remove(key).catch(() => {});
    }
  }

  /** Deletes everything saved for one site, or for all of them. */
  async clear(site?: CommentSite): Promise<void> {
    const saved = (await this.deps.store.listChats(site)).map(({ id }) => id);
    // Most saved chats are not open in the worker, but a closed dock may still name them.
    for (const id of saved) this.deletedIds.add(id);
    for (const pending of [...this.chats.values()]) {
      const chat = await pending.catch(() => null);
      if (!chat || chat.privateTab !== undefined || chat.state.turns.length === 0) continue;
      const { origin, folder } = chat.info;
      if (!site || (origin === site.origin && folder === site.folder)) await this.drop(chat);
    }
    await this.forget(new Set(saved));
    await this.deps.store.clear(site);
    for (const { owner, shown } of [...this.connections]) {
      if (shown && owner) await this.postList({ origin: owner.origin, folder: shown.folder });
    }
  }
}
