import {
  a2aRpcChangesOrigin,
  createA2aClient,
  discoverA2aAgentCard,
  randomId,
  type A2aAgentTarget,
  type AcpDiscoveryResult,
  type AgentAuthConfig,
  type AgentStreamEvent,
} from "@cue2code/page-tools";
import {
  ChatManager,
  NO_TAB,
  tabKeyPrefix,
  type PageIdentity,
} from "./chat-manager";
import {
  getChromeApi,
  type ChromeApi,
  type ChromePort,
  type PageSender,
} from "./chrome-types";
import { sanitizeUiPreferences, type UiPreferences } from "./dock-layout";
import { NATIVE_HOST_NAME, SETTINGS_PAGE } from "./manifest-data.mjs";
import { finderPrompt, readFoundCommands } from "./preview-finder";
import {
  PreviewManager,
  currentPictureKey,
  type PreviewRequest,
} from "./preview-manager";
import {
  comparison,
  previewCommandsProblem,
  type FoundCommands,
  type PreviewCommands,
  type ProjectCopy,
  type ProjectHost,
  type ProjectOps,
} from "./project-copies";
import { siteOrigin, type PageCommentsResult } from "./saved-comments";
import type { PageMarksResult } from "./saved-marks";
import { shrinkPicture } from "./shrink-picture";
import { StateStore, type CommentSite } from "./state-store";
import { TurnRunner } from "./turn-runner";
import {
  AGENT_STREAM_PORT,
  STORAGE_KEY_COMMENTS_CHANGED,
  STORAGE_KEY_UI_PREFS,
  STORAGE_KEY_WORKSPACES,
  type BgRequest,
  type BgResponse,
  type CommentsChangedSignal,
  type ContentCommand,
  type ExtensionStorageState,
  type NativeHostMessage,
  type NativeHostRequest,
  type OriginWorkspaceMap,
  type ShowVersionResponse,
  type SiteProject,
  type WorkspaceValidationResult,
} from "./protocol";
import { WebFolderStore, containsFileFolder, localFileFolder, localPort, mayBeProxied } from "./web-folder";

const STORAGE_KEY_A2A_TARGETS = "pt_ext_a2a_targets_v1";
const STORAGE_KEY_A2A_SECRETS = "pt_ext_a2a_secrets_v1";
/** Folders chosen in incognito windows. Kept in memory only, like everything there. */
const STORAGE_KEY_PRIVATE_WORKSPACES = "pt_ext_private_workspaces_v1";
/** The folders that were found, by site. The user chose every other saved folder. */
const STORAGE_KEY_FOUND = "pt_ext_found_folders_v1";
const TAB_SWITCH_CAPTURE_ERROR =
  "Tab changed during capture. Switch back and try again.";
/** Copying a large repository or installing its packages takes longer than other requests. */
const PROJECT_TIMEOUT_MS = 5 * 60_000;
/** The host gives up a little earlier, so an answer never arrives after nobody waits. */
const HOST_DEADLINE_MARGIN_MS = 5_000;
/** The host cannot read messages over 16 MiB. */
const MAX_PROMPT_CHARS = 15 * 1024 * 1024;
const PREPARE_TIMEOUT_MS = 20 * 60_000;
const PREVIEW_SEARCH_TIMEOUT_MS = 5 * 60_000;
/** Chrome stops an idle worker after 30 seconds, which would end a quiet agent's turn. */
const KEEP_ALIVE_INTERVAL_MS = 20_000;
const VERSION_PICTURE_WIDTH = 720;
const SAVED_AGENTS_IN_INCOGNITO =
  "Incognito windows save nothing. Add or remove agents in a normal window.";

async function isSenderTabActive(
  chromeApi: ChromeApi,
  senderTab: { id?: number; windowId?: number } | undefined,
): Promise<boolean> {
  if (senderTab?.id === undefined || typeof chromeApi.tabs.query !== "function") {
    return false;
  }
  const [active] = await chromeApi.tabs.query({
    active: true,
    ...(senderTab.windowId !== undefined ? { windowId: senderTab.windowId } : {}),
  });
  return active?.id === senderTab.id;
}

function isInjectableUrl(url?: string): boolean {
  if (!url) return false;
  return /^https?:\/\//i.test(url) || /^file:\/\//i.test(url);
}

function makeReqId(prefix: string): string {
  return `${prefix}-${randomId()}`;
}

/** The page of this extension that sent a message, or null for a site. */
function extensionPageOf(sender: { url?: string }, chromeApi: ChromeApi): string | null {
  const root = `chrome-extension://${chromeApi.runtime.id}/`;
  if (!sender.url?.startsWith(root)) return null;
  return sender.url.slice(root.length).split(/[?#]/, 1)[0];
}

/** Only the settings page may see and change what belongs to every site. */
function isSettingsSender(sender: { url?: string }, chromeApi: ChromeApi): boolean {
  return extensionPageOf(sender, chromeApi) === SETTINGS_PAGE;
}

function formatNativeDisconnectError(raw?: string): string {
  const msg = raw?.trim() || "Native ACP host disconnected.";
  if (/not found|forbidden|specified native messaging host/i.test(msg)) {
    return `${msg} Run "npm run page-tools:host:install" to register ${NATIVE_HOST_NAME} for this browser.`;
  }
  return msg;
}

class NativeAcpBridge {
  private port: ChromePort | null = null;
  private pending = new Map<
    string,
    {
      resolve: (msg: NativeHostMessage) => void;
      reject: (err: Error) => void;
      timer: ReturnType<typeof setTimeout>;
    }
  >();
  private streams = new Map<
    string,
    {
      onEvent: (event: AgentStreamEvent) => void;
      onError: (message: string) => void;
      onFinish: () => void;
      cancelling: boolean;
      settled: boolean;
    }
  >();
  private pendingCancels = new Map<string, string>();

  constructor(
    private readonly chromeApi: ChromeApi,
    /** A preview server ended. Without a project, the host did. */
    private readonly onPreviewExit: (message: string, project?: string) => void,
  ) {}

  private settleStream(
    reqId: string,
    terminal?: { event?: AgentStreamEvent; error?: string },
  ): void {
    const stream = this.streams.get(reqId);
    if (!stream || stream.settled) return;
    stream.settled = true;
    this.streams.delete(reqId);
    if (terminal?.event) {
      stream.onEvent(terminal.event);
    }
    if (terminal?.error !== undefined) {
      stream.onError(terminal.error);
    }
    stream.onFinish();
  }

  private ensureConnected(): ChromePort {
    if (this.port) return this.port;
    const port = this.chromeApi.runtime.connectNative(NATIVE_HOST_NAME);
    this.port = port;

    port.onMessage.addListener((raw) => {
      if (!raw || typeof raw !== "object") return;
      const msg = raw as NativeHostMessage;
      if (msg.type === "preview_exit") {
        this.onPreviewExit(msg.message, msg.folder);
        return;
      }
      const reqId = msg.reqId;
      if (!reqId) return;

      const stream = this.streams.get(reqId);
      if (stream) {
        if (msg.type === "event") {
          if (msg.event.type === "done") {
            this.settleStream(reqId, { event: msg.event });
          } else {
            stream.onEvent(msg.event);
          }
          return;
        }
        if (msg.type === "error") {
          this.settleStream(reqId, { error: msg.message });
          return;
        }
      }

      const cancelledTargetReqId = this.pendingCancels.get(reqId);
      if (cancelledTargetReqId) {
        this.pendingCancels.delete(reqId);
        if (msg.type === "error" || (msg.type === "ack" && !msg.ok)) {
          this.settleStream(cancelledTargetReqId, {
            event: { type: "done", status: "canceled" },
          });
        }
        return;
      }

      const pending = this.pending.get(reqId);
      if (pending) {
        clearTimeout(pending.timer);
        this.pending.delete(reqId);
        if (msg.type === "error") {
          pending.reject(new Error(msg.message));
        } else {
          pending.resolve(msg);
        }
      }
    });

    port.onDisconnect.addListener(() => {
      const reason = formatNativeDisconnectError(
        this.chromeApi.runtime.lastError?.message,
      );
      this.port = null;
      this.onPreviewExit(reason);
      for (const pending of this.pending.values()) {
        clearTimeout(pending.timer);
        pending.reject(new Error(reason));
      }
      this.pending.clear();
      this.pendingCancels.clear();
      for (const [reqId, stream] of [...this.streams.entries()]) {
        if (stream.cancelling) {
          this.settleStream(reqId, {
            event: { type: "done", status: "canceled" },
          });
        } else {
          this.settleStream(reqId, { error: reason });
        }
      }
    });

    return port;
  }

  request(
    payload: NativeHostRequest,
    timeoutMs = 15_000,
  ): Promise<NativeHostMessage> {
    let port: ChromePort;
    try {
      port = this.ensureConnected();
    } catch (err) {
      return Promise.reject(
        new Error(
          formatNativeDisconnectError(
            err instanceof Error ? err.message : String(err),
          ),
        ),
      );
    }

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(payload.reqId);
        reject(new Error("Native ACP host request timed out."));
      }, timeoutMs);
      this.pending.set(payload.reqId, { resolve, reject, timer });
      try {
        port.postMessage(payload);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(payload.reqId);
        reject(
          new Error(
            formatNativeDisconnectError(
              err instanceof Error ? err.message : String(err),
            ),
          ),
        );
      }
    });
  }

  startPromptStream(
    payload: Extract<NativeHostRequest, { action: "prompt" }>,
    callbacks: {
      onEvent: (event: AgentStreamEvent) => void;
      onError: (message: string) => void;
      onFinish: () => void;
    },
  ): void {
    const pictures = payload.attachments ?? [];
    const size = pictures.reduce((sum, p) => sum + p.dataUrl.length, payload.prompt.length);
    if (size > MAX_PROMPT_CHARS) {
      callbacks.onError("This message is too big to send. Remove a picture and try again.");
      callbacks.onFinish();
      return;
    }
    let port: ChromePort;
    try {
      port = this.ensureConnected();
    } catch (err) {
      callbacks.onError(
        formatNativeDisconnectError(
          err instanceof Error ? err.message : String(err),
        ),
      );
      callbacks.onFinish();
      return;
    }

    this.streams.set(payload.reqId, {
      ...callbacks,
      cancelling: false,
      settled: false,
    });
    try {
      port.postMessage(payload);
    } catch (err) {
      this.settleStream(payload.reqId, {
        error: formatNativeDisconnectError(
          err instanceof Error ? err.message : String(err),
        ),
      });
    }
  }

  cancelPromptStream(reqId: string, sessionId?: string): void {
    const stream = this.streams.get(reqId);
    if (!stream || stream.settled || stream.cancelling) return;
    stream.cancelling = true;

    if (!this.port) {
      this.settleStream(reqId, {
        event: { type: "done", status: "canceled" },
      });
      return;
    }

    const cancelReqId = makeReqId("cancel");
    this.pendingCancels.set(cancelReqId, reqId);
    try {
      this.port.postMessage({
        reqId: cancelReqId,
        action: "cancel",
        targetReqId: reqId,
        ...(sessionId ? { sessionId } : {}),
      } satisfies NativeHostRequest);
    } catch {
      this.pendingCancels.delete(cancelReqId);
      this.settleStream(reqId, {
        event: { type: "done", status: "canceled" },
      });
    }
  }
}

async function readA2aSecrets(
  chromeApi: ChromeApi,
): Promise<Record<string, AgentAuthConfig>> {
  const session = chromeApi.storage.session
    ? await chromeApi.storage.session.get([STORAGE_KEY_A2A_SECRETS])
    : {};
  const rawSecrets = session[STORAGE_KEY_A2A_SECRETS];
  return rawSecrets && typeof rawSecrets === "object"
    ? { ...(rawSecrets as Record<string, AgentAuthConfig>) }
    : {};
}

async function readPrivateFolders(chromeApi: ChromeApi): Promise<OriginWorkspaceMap> {
  const session = await chromeApi.storage.session?.get([STORAGE_KEY_PRIVATE_WORKSPACES]);
  return { ...(session?.[STORAGE_KEY_PRIVATE_WORKSPACES] as OriginWorkspaceMap | undefined) };
}

/** Read only the exact site. A nested file may belong to a different project than its parent. */
async function readSiteFolder(
  chromeApi: ChromeApi,
  origin: string,
  incognito = false,
): Promise<string> {
  const own = incognito ? (await readPrivateFolders(chromeApi))[origin] : undefined;
  if (own !== undefined) return own;
  const local = await chromeApi.storage.local.get([STORAGE_KEY_WORKSPACES]);
  const workspaces = local[STORAGE_KEY_WORKSPACES] as OriginWorkspaceMap | undefined;
  return workspaces?.[origin] ?? "";
}

async function readStorageState(
  chromeApi: ChromeApi,
): Promise<Omit<ExtensionStorageState, "folder">> {
  const local = await chromeApi.storage.local.get([
    STORAGE_KEY_WORKSPACES,
    STORAGE_KEY_A2A_TARGETS,
    STORAGE_KEY_UI_PREFS,
  ]);
  const secrets = await readA2aSecrets(chromeApi);

  const rawWorkspaces = local[STORAGE_KEY_WORKSPACES];
  const workspaces: OriginWorkspaceMap =
    rawWorkspaces && typeof rawWorkspaces === "object"
      ? { ...(rawWorkspaces as OriginWorkspaceMap) }
      : {};
  // A folder chosen before file sites had identities must be picked again.
  delete workspaces["file://"];

  const rawTargets = local[STORAGE_KEY_A2A_TARGETS];
  const a2aTargets: A2aAgentTarget[] = Array.isArray(rawTargets)
    ? (rawTargets as A2aAgentTarget[])
        .filter(
          (item) =>
            item &&
            typeof item === "object" &&
            item.protocol === "a2a" &&
            typeof item.id === "string" &&
            typeof item.url === "string",
        )
        .map(({ auth: _auth, ...rest }) => rest)
    : [];

  const a2aAuthKinds: Record<string, "bearer" | "header"> = {};
  for (const target of a2aTargets) {
    const auth = secrets[target.id];
    if (auth?.kind === "bearer" || auth?.kind === "header") {
      a2aAuthKinds[target.id] = auth.kind;
    }
  }

  return {
    workspaces,
    a2aTargets,
    a2aAuthKinds,
    uiPrefs: sanitizeUiPreferences(local[STORAGE_KEY_UI_PREFS]),
  };
}

export function initBackground(
  chromeApi: ChromeApi = getChromeApi(),
  stateStore = new StateStore(),
): void {
  const nativeBridge = new NativeAcpBridge(chromeApi, (message, project) =>
    previews.serverEnded(message, project),
  );
  const projectHost: ProjectHost = async (op, input) => {
    const timeout = op === "prepare" || op === "reset" ? PREPARE_TIMEOUT_MS : PROJECT_TIMEOUT_MS;
    const deadline = Date.now() + timeout - HOST_DEADLINE_MARGIN_MS;
    const msg = await nativeBridge.request(
      {
        reqId: makeReqId(op),
        action: "project",
        op,
        input: { ...input, deadline },
      } as NativeHostRequest,
      timeout,
    );
    if (msg.type !== "project_result") {
      throw new Error("Unexpected response from native host.");
    }
    return msg.data as ProjectOps[typeof op][1];
  };
  // One at a time and in arrival order, so a delete cannot overtake the save before it.
  let commentQueue: Promise<unknown> = Promise.resolve();
  const inCommentOrder = <T>(operation: () => Promise<T>): Promise<T> => {
    const run = commentQueue.then(operation);
    commentQueue = run.catch(() => {});
    return run;
  };
  const announceComments = (origin: string | null, by: string) =>
    chromeApi.storage.local.set({
      [STORAGE_KEY_COMMENTS_CHANGED]: {
        origin,
        by,
        nonce: makeReqId("comments"),
      } satisfies CommentsChangedSignal,
    });
  const a2aClient = createA2aClient();
  /** Changes the saved A2A agents one at a time, so changes from several pages all land. */
  let targetsQueue: Promise<unknown> = Promise.resolve();
  type SavedTargets = {
    targets: A2aAgentTarget[];
    secrets: Record<string, AgentAuthConfig>;
  };
  const changeTargets = (
    change: (saved: SavedTargets) => SavedTargets,
  ): Promise<A2aAgentTarget[]> => {
    const write = targetsQueue.then(async () => {
      const { targets, secrets } = change({
        targets: (await readStorageState(chromeApi)).a2aTargets,
        secrets: await readA2aSecrets(chromeApi),
      });
      await chromeApi.storage.local.set({ [STORAGE_KEY_A2A_TARGETS]: targets });
      await chromeApi.storage.session?.set({ [STORAGE_KEY_A2A_SECRETS]: secrets });
      return targets;
    });
    targetsQueue = write.catch(() => {});
    return write;
  };
  // Read-merge-write runs one at a time so concurrent patches from several tabs all land.
  let uiPrefsQueue: Promise<unknown> = Promise.resolve();

  const saveUiPrefs = (patch: Partial<UiPreferences>): Promise<UiPreferences> => {
    const write = uiPrefsQueue.then(async () => {
      const local = await chromeApi.storage.local.get([STORAGE_KEY_UI_PREFS]);
      const next = sanitizeUiPreferences(
        patch,
        sanitizeUiPreferences(local[STORAGE_KEY_UI_PREFS]),
      );
      await chromeApi.storage.local.set({ [STORAGE_KEY_UI_PREFS]: next });
      return next;
    });
    uiPrefsQueue = write.catch(() => {});
    return write;
  };

  let keepAlive: ReturnType<typeof setInterval> | undefined;
  const runner = new TurnRunner({
    native: nativeBridge,
    a2aClient,
    // Only the saved address gets the credentials saved for it.
    readTarget: async (targetId) => {
      const { a2aTargets } = await readStorageState(chromeApi);
      const target = a2aTargets.find(({ id }) => id === targetId);
      if (!target) throw new Error("This agent was removed. Choose another one.");
      const auth = (await readA2aSecrets(chromeApi))[targetId];
      return { ...target, ...(auth ? { auth } : {}) };
    },
    onBusyChange: (busy) => {
      clearInterval(keepAlive);
      if (!busy) return;
      keepAlive = setInterval(
        () => void chromeApi.runtime.getPlatformInfo?.(),
        KEEP_ALIVE_INTERVAL_MS,
      );
    },
  });

  /** Agents looking for preview commands, by the id the asking page gave the search. */
  const previewSearches = new Map<string, AbortController>();
  /** What they found and nobody started yet, so closing the panel does not lose it. */
  const foundCommands = new Map<string, FoundCommands>();

  /** Lets an agent read the project. It has no session of the chat and cannot write. */
  const askForCommands = async (
    turn: { providerId: string; model?: string; cwd: string; prompt: string },
    signal: AbortSignal,
  ): Promise<FoundCommands> => {
    signal.throwIfAborted();
    const requestId = makeReqId("preview-search");
    const { promise, resolve, reject } = Promise.withResolvers<string>();
    const stop = () => {
      runner.cancel(requestId);
      reject(signal.reason);
    };
    signal.addEventListener("abort", stop, { once: true });
    runner.startAcp(
      requestId,
      async () => ({ ...turn, permissionMode: "read-only" }),
      (message) => {
        if (message.type === "error") reject(new Error(message.message));
        if (message.type !== "result") return;
        const { status, text, error, sessionId } = message.result;
        if (sessionId) closeAcpSession(sessionId);
        if (status === "completed") resolve(text);
        else reject(new Error(error ?? "The agent stopped before it answered."));
      },
    );
    try {
      const found = readFoundCommands(await promise);
      if (!found) throw new Error("The agent named no command that can be used.");
      return found;
    } finally {
      signal.removeEventListener("abort", stop);
    }
  };

  const closeAcpSession = (sessionId: string) => {
    nativeBridge
      .request({ reqId: makeReqId("close"), action: "close_session", sessionId })
      .catch(() => {
        // The host closes idle sessions itself.
      });
  };

  /** Tabs showing the tools right now. */
  const openTabs = new Set<number>();
  const updateBadge = async (tabId: number) => {
    // An agent can still be working after its dock was closed.
    const text = openTabs.has(tabId) ? "ON" : chats.isRunning(tabId) ? "RUN" : "";
    try {
      await chromeApi.action.setBadgeText?.({ tabId, text });
      if (text) {
        await chromeApi.action.setBadgeBackgroundColor?.({
          tabId,
          color: "#22c55e",
        });
      }
    } catch {
      /* Ignore badge updates on closed tabs. */
    }
  };

  const openKey = (tabId: number, origin: string) => `${tabKeyPrefix(tabId)}open:${origin}`;

  /** Small enough to keep one for every version. */
  const pictureTab = async (tabId: number): Promise<string> => {
    const tab = (await chromeApi.tabs.query?.({}))?.find(({ id }) => id === tabId);
    if (!tab?.active) {
      throw new Error("The preview tab has to stay in front while pictures are taken.");
    }
    const dataUrl = await chromeApi.tabs.captureVisibleTab(tab.windowId, {
      format: "jpeg",
      quality: 85,
    });
    if (!(await isSenderTabActive(chromeApi, tab))) {
      throw new Error("The preview tab has to stay in front while pictures are taken.");
    }
    return shrinkPicture(dataUrl, VERSION_PICTURE_WIDTH);
  };

  const webFolders = new WebFolderStore(chromeApi, projectHost);
  const previews: PreviewManager = new PreviewManager({
    chromeApi,
    host: projectHost,
    onChange: (site, info) => chats.announcePreview(site, info),
    webFolder: (project, { origin }) => webFolders.current({ origin, project }),
    isOwnSite: async (origin) => Boolean(await readSiteFolder(chromeApi, origin)),
    onShown: async (tabId, origin, { site, chatId }) => {
      await chats.showInTab(tabId, site, chatId);
      await chromeApi.storage.session?.set({ [openKey(tabId, origin)]: true });
    },
    capture: pictureTab,
    onPicture: (picture) => stateStore.saveVersionPicture(picture),
  });

  const identify = async (sender: PageSender): Promise<PageIdentity> => {
    const pageOrigin = siteOrigin(sender?.url ?? sender?.tab?.url) ?? "";
    const previewed = previews.siteOf(sender);
    const incognito = Boolean(sender?.tab?.incognito);
    return {
      tabId: sender?.tab?.id ?? NO_TAB,
      pageOrigin,
      origin: previewed?.origin ?? pageOrigin,
      folder:
        previewed?.folder ?? (await readSiteFolder(chromeApi, pageOrigin, incognito)),
      incognito,
    };
  };

  /** Folders that a page was shown comments of. Its last edits may arrive after a change. */
  const shownFolders = new Map<string, Set<string>>();
  const pageId = (sender: PageSender) =>
    sender?.documentId ?? `${sender?.tab?.id}:${siteOrigin(sender?.url)}`;
  /** The folder a page's late edit belongs to. Rejects one that the page never had. */
  const editFolder = (sender: PageSender, page: PageIdentity, folder: string): string => {
    if (!folder || folder === page.folder) return page.folder;
    if (shownFolders.get(pageId(sender))?.has(folder)) return folder;
    throw new Error("This site's project folder changed. Refresh the page.");
  };

  const chats = new ChatManager({
    runner,
    store: stateStore,
    host: projectHost,
    identify,
    previewOf: (site) => previews.infoFor(site),
    onDeleted: (chatIds) => {
      for (const id of chatIds) void previews.chatDeleted(id);
    },
    tabStorage: chromeApi.storage.session,
    onDelivered: (origin, marks) => {
      void inCommentOrder(async () => {
        await stateStore.markSent(origin, marks);
        await announceComments(origin, "agent");
      }).catch(() => {
        // The comments stay unsent, so they are offered again.
      });
    },
    closeAcpSession,
    onRunningChange: (tabId) => void updateBadge(tabId),
  });

  const setOverlayOpen = async (tabId: number, origin: string | null, open: boolean) => {
    if (open) openTabs.add(tabId);
    else openTabs.delete(tabId);
    await updateBadge(tabId);
    if (!origin) return;
    const key = openKey(tabId, origin);
    if (open) await chromeApi.storage.session?.set({ [key]: true });
    else await chromeApi.storage.session?.remove(key);
  };

  chromeApi.tabs.onRemoved?.addListener((tabId) => {
    openTabs.delete(tabId);
    void chats.tabClosed(tabId);
    void previews.tabClosed(tabId);
  });

  chromeApi.tabs.onUpdated?.addListener((tabId, change, tab) => {
    const origin = siteOrigin(tab.url);
    if (change.url !== undefined || change.status === "loading") {
      // Chrome hides the address of pages the extension cannot use, which are another site.
      chats.tabShows(tabId, origin, previews.siteAt(origin)?.origin ?? origin);
    }
    if (change.status === "loading") openTabs.delete(tabId);
    if (change.status !== "complete" || !origin) return;
    const key = openKey(tabId, origin);
    void (async () => {
      await updateBadge(tabId);
      if ((await chromeApi.storage.session?.get([key]))?.[key]) {
        await showTools(tabId, "open_overlay", origin);
      }
    })();
  });

  chromeApi.action.onClicked.addListener(async (tab) => {
    if (tab.id === undefined || !isInjectableUrl(tab.url)) return;
    await showTools(tab.id, "toggle_overlay");
  });

  /**
   * Asks the tab's content script, or injects it, which opens the tools. The tab can load
   * another site at any moment, so everything goes to the one page that was checked.
   */
  const showTools = async (
    tabId: number,
    command: ContentCommand["type"],
    expectedOrigin?: string,
  ) => {
    let documentId: string | undefined;
    try {
      const [page] = await chromeApi.scripting.executeScript({
        target: { tabId },
        func: () => location.href,
      });
      if (expectedOrigin && siteOrigin(String(page?.result)) !== expectedOrigin) return;
      documentId = page?.documentId;
    } catch {
      // Chrome does not allow scripts on this page.
      return;
    }
    const target = documentId ? { tabId, documentIds: [documentId] } : { tabId };
    try {
      await chromeApi.tabs.sendMessage(
        tabId,
        { type: command },
        ...(documentId ? [{ documentId }] : []),
      );
      return;
    } catch {
      /* Content script not yet injected on this page. */
    }

    try {
      await chromeApi.scripting.executeScript({
        target,
        files: ["main-probe.js"],
        world: "MAIN",
      });
    } catch {
      /* Continue even if page CSP blocks MAIN-world injection; DOM inspection still works. */
    }

    try {
      await chromeApi.scripting.executeScript({
        target,
        files: ["content.js"],
        world: "ISOLATED",
      });
    } catch {
      /* The page was left meanwhile. */
    }
  };

  const readFound = async (incognito: boolean): Promise<OriginWorkspaceMap> => {
    const area = incognito ? chromeApi.storage.session : chromeApi.storage.local;
    const stored = await area?.get([STORAGE_KEY_FOUND]);
    return { ...(stored?.[STORAGE_KEY_FOUND] as OriginWorkspaceMap | undefined) };
  };

  /** Whether a site's folder was found. An incognito window can use the normal one's folder. */
  const wasFound = async (site: string, folder: string, incognito: boolean) =>
    (await readFound(incognito))[site] === folder ||
    (incognito &&
      (await readPrivateFolders(chromeApi))[site] === undefined &&
      (await readFound(false))[site] === folder);

  /** Runs in comment order. Everything the site has without a folder moves to its first one. */
  const saveFolder = async (
    site: string,
    cwd: string,
    incognito: boolean,
    isFound = false,
  ): Promise<OriginWorkspaceMap> => {
    const found = await readFound(incognito);
    if (isFound) found[site] = cwd;
    else delete found[site];
    const area = incognito ? chromeApi.storage.session : chromeApi.storage.local;
    await area?.set({ [STORAGE_KEY_FOUND]: found });
    if (incognito) {
      const folders = { ...(await readPrivateFolders(chromeApi)), [site]: cwd };
      await chromeApi.storage.session?.set({ [STORAGE_KEY_PRIVATE_WORKSPACES]: folders });
      chats.privateFolderChanged(site, cwd);
      return folders;
    }
    const { workspaces } = await readStorageState(chromeApi);
    const next = { ...workspaces };
    if (cwd) {
      if (!next[site]) {
        await stateStore.adoptFolder(site, cwd);
        await chats.adoptFolder(site, cwd);
      }
      next[site] = cwd;
    } else {
      delete next[site];
    }
    await chromeApi.storage.local.set({ [STORAGE_KEY_WORKSPACES]: next });
    chats.folderChanged(site, cwd);
    await previews.folderChanged(site, cwd);
    return next;
  };

  chromeApi.runtime.onMessage.addListener((raw, sender, sendResponse) => {
    if (!raw || typeof raw !== "object" || !("type" in raw)) {
      return false;
    }
    const req = raw as BgRequest;
    const fromExtension = isSettingsSender(sender, chromeApi);
    // Sites can load the page that holds a text box. It has nothing to ask for here.
    if (!fromExtension && extensionPageOf(sender, chromeApi) !== null) {
      sendResponse({ ok: false, error: "Only available in Extension Settings." });
      return false;
    }
    const origin = siteOrigin(sender.url);

    const setWorkspace = (site: string, cwd: string): Promise<BgResponse> => {
      if (!fromExtension && previews.siteOf(sender)) {
        return Promise.resolve({
          ok: false,
          error: "This is a preview. Change the folder on the site itself.",
        });
      }
      if (!fromExtension && site !== origin) {
        return Promise.resolve({
          ok: false,
          error: "A page can only change its own site's folder.",
        });
      }
      return inCommentOrder(async () => ({
        ok: true,
        data: {
          workspaces: visibleWorkspaces(
            await saveFolder(site, cwd, Boolean(sender.tab?.incognito)),
          ),
        },
      }));
    };

    /**
     * Finds the project of a site. A folder that the user saved always stays. One that was
     * found follows the server, because another project can use the port next time.
     */
    const findProject = async (): Promise<SiteProject> => {
      const page = await identify(sender);
      const { incognito } = page;
      const site = { origin: page.origin, folder: page.folder };
      const mayChange = async (folder: string) =>
        !folder ||
        ((await wasFound(site.origin, folder, incognito)) && !chats.isWorking(site.origin, folder));
      if (previews.siteOf(sender) || !(await mayChange(site.folder))) return site;
      /** Without a folder the reason matters. With one, nothing better was found. */
      const without = (problem: Pick<SiteProject, "problem" | "suggestion">): SiteProject =>
        site.folder ? site : { ...site, ...problem };

      const port = localPort(site.origin);
      const isFile = site.origin.startsWith("file:");
      if (!port && !isFile) {
        return without({ problem: "This site does not run on this computer, so its project cannot be found." });
      }
      let found: ProjectOps["findProject"][1];
      let directory: string | undefined;
      try {
        if (port) {
          found = await projectHost("findProject", { port });
        } else {
          directory = localFileFolder(site.origin, await chromeApi.runtime.getPlatformInfo?.());
          if (!directory) return without({ problem: "Choose a project folder for this file." });
          found = await projectHost("findProject", { folder: directory });
        }
      } catch (err) {
        return without({ problem: err instanceof Error ? err.message : String(err) });
      }
      if ("problem" in found) return without(found);
      const { project } = found;
      if (directory && !containsFileFolder(project, directory)) {
        return without({ problem: "Choose a project folder for this file." });
      }
      if (mayBeProxied(site.origin)) {
        return without({
          problem: `A proxy can answer for ${new URL(site.origin).hostname}, so this may be another site's project: ${project}.`,
          suggestion: project,
        });
      }
      const folder = await inCommentOrder(async () => {
        const saved = await readSiteFolder(chromeApi, site.origin, incognito);
        if (saved === project || !(await mayChange(saved))) return saved;
        await saveFolder(site.origin, project, incognito, true);
        return project;
      });
      await webFolders.find({ origin: site.origin, project: folder, incognito }).catch(() => {
        // The dock asks again, and previews do too.
      });
      return { origin: site.origin, folder };
    };

    /** Pages see their own folder only. */
    const visibleWorkspaces = (all: OriginWorkspaceMap): OriginWorkspaceMap => {
      if (fromExtension) return all;
      const own = origin ? all[origin] : undefined;
      return origin && own ? { [origin]: own } : {};
    };

    /**
     * Runs a comment request for the sender's page, or answers without storing anything. A
     * preview keeps its own comments, in the project it previews.
     */
    const forSite = <T>(
      operation: (site: CommentSite, page: PageIdentity) => Promise<T>,
      unsaved?: (site: CommentSite) => T,
    ): Promise<BgResponse> => {
      if (!origin || fromExtension) {
        return Promise.resolve({ ok: false, error: "Open a page to use comments." });
      }
      return inCommentOrder(async () => {
        const page = await identify(sender);
        const site = { origin, folder: page.folder };
        return {
          ok: true,
          data: page.incognito ? unsaved?.(site) : await operation(site, page),
        };
      });
    };

    /** Commands read from the project's `package.json`, or null when it names none. */
    const suggestCommands = async (project: string, web: string): Promise<FoundCommands | null> => {
      const suggestion = await projectHost("suggestPreview", {
        folder: project,
        ...(web ? { web } : {}),
      });
      if (!suggestion) return null;
      const { from, isGuess, ...commands } = suggestion;
      return { commands, from, ...(isGuess ? { isGuess } : {}) };
    };

    /** The page asking, when it still shows the folder it names. */
    const pageShowing = async (folder: string): Promise<PageIdentity> => {
      const page = await identify(sender);
      if (page.folder !== folder) {
        throw new Error("This site's project folder changed. Check the chat and try again.");
      }
      return page;
    };

    const run = async (): Promise<BgResponse> => {
      switch (req.type) {
        case "ping":
          return { ok: true, data: { id: chromeApi.runtime.id ?? "" } };

        case "overlay_state":
          if (sender.tab?.id !== undefined) {
            await setOverlayOpen(sender.tab.id, origin, req.active);
          }
          return { ok: true };

        case "save_chat_view": {
          const page = await identify(sender);
          const folder = editFolder(sender, page, req.folder);
          await chats.saveView({ ...page, folder }, req.chatId, req.view);
          return { ok: true };
        }

        case "get_version_pictures": {
          const page = await pageShowing(req.folder);
          await chats.openVersion(page, req.chatId, null);
          const pictures = await stateStore.listVersionPictures(req.chatId);
          const current = currentPictureKey(req.chatId);
          return {
            ok: true,
            data: Object.fromEntries(
              pictures.map(({ commit, dataUrl }) => [
                commit === current ? "current" : commit,
                dataUrl,
              ]),
            ),
          };
        }

        case "take_version_pictures": {
          const page = await pageShowing(req.folder);
          const { chatId } = req;
          const { project, copy } = await chats.openVersion(page, chatId, null);
          const site = { origin: page.origin, folder: page.folder };
          const versions = [{ commit: null, label: "Current" }, ...copy.versions];
          const needsLook = async (commit: string | null) => {
            const request = { project, site, chatId, commit };
            const readFiles = () =>
              projectHost("files", comparison(project, copy, commit ?? ""));
            return !(await previews.review(request, copy, undefined, readFiles)).approved;
          };
          await previews.takePictures({ project, chatId }, versions, needsLook);
          return { ok: true };
        }

        case "cancel_preview_search":
          previewSearches.get(req.searchId)?.abort(new Error("The search was stopped."));
          return { ok: true };

        case "find_preview_commands": {
          const search = new AbortController();
          previewSearches.set(req.searchId, search);
          const timer = setTimeout(
            () => search.abort(new Error("The agent took longer than 5 minutes.")),
            PREVIEW_SEARCH_TIMEOUT_MS,
          );
          try {
            const page = await pageShowing(req.folder);
            const { chatId, commit, providerId, model } = req;
            const { project, copy } = await chats.openVersion(page, chatId, commit);
            const site = { origin: page.origin, folder: page.folder };
            const web = await webFolders.current({ origin: site.origin, project });
            const { review } = await previews.review(
              { project, site, chatId, commit },
              copy,
              undefined,
              () => projectHost("files", comparison(project, copy, commit ?? "")),
              async (saved) => {
                const last = previews.infoFor(site);
                const { folder: _folder, ...tried }: PreviewCommands =
                  saved ?? (await suggestCommands(project, web))?.commands ?? { start: "" };
                const port = mayBeProxied(site.origin) ? undefined : localPort(site.origin);
                const { commands: running } = port
                  ? await projectHost("serverCommands", { port }).catch(() => ({ commands: [] }))
                  : { commands: [] };
                const { commands, note } = await askForCommands(
                  {
                    providerId,
                    ...(model ? { model } : {}),
                    cwd: project,
                    prompt: finderPrompt({
                      web,
                      // Without its query, which can hold a sign-in token.
                      page: URL.parse(sender.url ?? "")?.pathname ?? "/",
                      running,
                      ...(tried.start ? { tried } : {}),
                      ...(saved && last?.status === "failed" ? { failure: last.message } : {}),
                    }),
                  },
                  search.signal,
                );
                // An agent does not decide how data is reset, so what the user set stays.
                const { dataFolder, reset } = tried;
                const found = {
                  commands: {
                    ...commands,
                    ...(dataFolder ? { dataFolder } : {}),
                    ...(reset ? { reset } : {}),
                  },
                  ...(note ? { note } : {}),
                };
                foundCommands.set(project, found);
                return found;
              },
            );
            return {
              ok: true,
              data: (review ? { review } : {}) satisfies ShowVersionResponse,
            };
          } finally {
            clearTimeout(timer);
            previewSearches.delete(req.searchId);
          }
        }

        case "show_version":
        case "discard_version": {
          const page = await pageShowing(req.folder);
          const site = { origin: page.origin, folder: page.folder };
          const { chatId } = req;
          const reviewFor = (request: PreviewRequest, copy: ProjectCopy, reviewId?: string) =>
            previews.review(
              request,
              copy,
              reviewId,
              (commands) =>
                projectHost("files", {
                  ...comparison(request.project, copy, request.commit ?? ""),
                  ...(commands ? { commands } : {}),
                }),
              async (saved) => {
                if (saved) return null;
                const known = foundCommands.get(request.project);
                if (known) return known;
                const web = await webFolders.current({ origin: site.origin, project: request.project });
                return suggestCommands(request.project, web);
              },
            );

          if (req.type === "show_version") {
            const { commit } = req;
            const { project, copy } = await chats.openVersion(page, chatId, commit);
            const pageUrl = sender.tab?.url ?? sender.url;
            const request = { project, site, chatId, commit, pageUrl };
            let { review, approved } = await reviewFor(request, copy, req.reviewId);
            // What was approved can change while the start waits. Then the user looks again.
            while (approved && !(await previews.show(request, approved))) {
              ({ review, approved } = await reviewFor(request, copy));
            }
            return {
              ok: true,
              data: (review ? { review } : {}) satisfies ShowVersionResponse,
            };
          }

          const { project, previous, dropped } = await chats.discardVersion(
            page,
            chatId,
            req.commit,
          );
          await stateStore.deleteVersionPictures(dropped);
          const preview = previews.infoFor(site);
          if (preview?.shown && dropped.has(preview.shown)) {
            const { copy } = await chats.openVersion(page, chatId, null);
            const pageUrl = preview.origin;
            // Nothing may start by itself that the user has not looked at.
            const show = async (commit: string | null) => {
              const request = { project, site, chatId, commit, pageUrl };
              const { approved } = await reviewFor(request, copy);
              return Boolean(approved && (await previews.show(request, approved)));
            };
            if (!(await show(previous)) && !(await show(null))) await previews.stop(project);
          }
          return { ok: true };
        }

        case "apply_version":
          await chats.applyVersion(await pageShowing(req.folder), req.chatId, req.commit);
          return { ok: true };

        case "reset_preview":
        case "stop_preview": {
          const page = await pageShowing(req.folder);
          const { project } = await chats.openVersion(page, req.chatId, null);
          await (req.type === "stop_preview" ? previews.stop(project) : previews.reset(project));
          return { ok: true };
        }

        case "get_preview_commands":
        case "save_preview_commands": {
          if (!fromExtension) {
            return { ok: false, error: "Only available in Extension Settings." };
          }
          if (req.type === "save_preview_commands") {
            const problem = req.commands && previewCommandsProblem(req.commands);
            if (problem) return { ok: false, error: problem };
            foundCommands.delete(req.project);
            await previews.saveCommands(req.project, req.commands);
          }
          return { ok: true, data: await previews.readCommands() };
        }

        case "suggest_preview_commands": {
          if (!fromExtension) {
            return { ok: false, error: "Only available in Extension Settings." };
          }
          const web = await webFolders.known(req.project);
          const data = await projectHost("suggestPreview", {
            folder: req.project,
            ...(web ? { web } : {}),
          });
          return { ok: true, data };
        }

        case "capture_screenshot": {
          if (!(await isSenderTabActive(chromeApi, sender.tab))) {
            return { ok: false, error: TAB_SWITCH_CAPTURE_ERROR };
          }
          const dataUrl = await chromeApi.tabs.captureVisibleTab(
            sender.tab?.windowId,
            { format: "jpeg", quality: 78 },
          );
          if (!(await isSenderTabActive(chromeApi, sender.tab))) {
            return { ok: false, error: TAB_SWITCH_CAPTURE_ERROR };
          }
          return { ok: true, data: { dataUrl } };
        }

        case "get_storage_state": {
          const state = await readStorageState(chromeApi);
          const { folder } = await identify(sender);
          return {
            ok: true,
            data: {
              ...state,
              folder,
              workspaces: visibleWorkspaces(state.workspaces),
            } satisfies ExtensionStorageState,
          };
        }

        case "set_origin_workspace": {
          const site = req.origin.trim();
          if (!site) return { ok: false, error: "Origin is required." };
          return setWorkspace(site, req.cwd.trim());
        }

        case "find_project":
          if (!origin || fromExtension) return { ok: false, error: "Open a page first." };
          return { ok: true, data: await findProject() };

        case "get_web_folder":
        case "set_web_folder":
        case "keep_project": {
          const page = await identify(sender);
          const { project } = req;
          if (!origin || fromExtension || !project || project !== page.folder) {
            throw new Error("This site's project folder changed. Refresh the page.");
          }
          const site = { origin: page.origin, project, incognito: page.incognito };
          if (req.type === "get_web_folder") return { ok: true, data: await webFolders.find(site) };
          if (req.type === "keep_project") {
            return { ok: true, data: await webFolders.keep(site, req.elsewhere) };
          }
          return { ok: true, data: await webFolders.choose(site, req.web) };
        }

        case "delete_origin_workspace":
          return setWorkspace(req.origin, "");

        case "get_page_comments":
          return forSite<PageCommentsResult>(
            async (site) => {
              const id = pageId(sender);
              shownFolders.set(id, (shownFolders.get(id) ?? new Set()).add(site.folder));
              await stateStore.pruneSentPictures(Date.now());
              return {
                persistent: true,
                folder: site.folder,
                ...(await stateStore.listPage(site, req.page)),
              };
            },
            ({ folder }) => ({ persistent: false, folder, comments: [], otherPages: 0 }),
          );

        case "get_unsent_elsewhere":
          return forSite(
            (site) => stateStore.listUnsentElsewhere(site, req.page),
            () => [],
          );

        case "save_comment":
          return forSite(async (site, page) => {
            await stateStore.save({
              // A tab may still show the folder it was opened with.
              site: { origin: site.origin, folder: editFolder(sender, page, req.folder) },
              comment: req.comment,
              picture: req.picture,
            });
            await announceComments(site.origin, req.client);
          });

        case "delete_comments":
          return forSite(async (site) => {
            await stateStore.delete(site.origin, req.ids);
            await announceComments(site.origin, req.client);
          });

        case "mark_comments_sent":
          return forSite(async (site) => {
            await stateStore.markSent(site.origin, req.marks);
            await announceComments(site.origin, req.client);
          });

        case "get_page_marks":
          return forSite<PageMarksResult>(
            async (site) => {
              const id = pageId(sender);
              shownFolders.set(id, (shownFolders.get(id) ?? new Set()).add(site.folder));
              return {
                persistent: true,
                folder: site.folder,
                marks: await stateStore.listMarks(site, req.page),
              };
            },
            ({ folder }) => ({ persistent: false, folder, marks: [] }),
          );

        case "save_mark":
          return forSite(async (site, page) => {
            const folder = editFolder(sender, page, req.folder);
            await stateStore.saveMark(
              { origin: site.origin, folder },
              req.page,
              req.mark,
              req.picture,
            );
            await announceComments(site.origin, req.client);
          });

        case "delete_marks":
          return forSite(async (site) => {
            await stateStore.deleteMarks(site.origin, req.ids);
            await announceComments(site.origin, req.client);
          });

        case "get_saved_sites":
        case "clear_saved": {
          if (!fromExtension) {
            return { ok: false, error: "Only available in Extension Settings." };
          }
          return inCommentOrder(async () => {
            if (req.type === "clear_saved") {
              await chats.clear(req.site);
              await announceComments(req.site?.origin ?? null, "settings");
            }
            return { ok: true, data: await stateStore.summarize() };
          });
        }

        case "save_ui_prefs":
          return { ok: true, data: await saveUiPrefs(req.prefs) };

        case "add_a2a_target": {
          if (sender.tab?.incognito) return { ok: false, error: SAVED_AGENTS_IN_INCOGNITO };
          const { auth, ...target } = req.target;
          const hasSecret = Boolean(auth && auth.kind !== "none");
          if (hasSecret && !fromExtension) {
            return {
              ok: false,
              error: "A2A credentials can only be saved from Extension Settings.",
            };
          }
          if (target.rpcUrl && target.rpcUrl !== target.url && a2aRpcChangesOrigin(target.url, target.rpcUrl)) {
            if (hasSecret) {
              return { ok: false, error: "An agent that uses credentials must receive messages at the same origin as its agent URL." };
            }
            if (req.confirmedRpcUrl !== target.rpcUrl) {
              return { ok: false, error: `Confirm ${target.rpcUrl} as the message destination before adding this agent.` };
            }
          }
          const targets = await changeTargets((saved) => {
            // Changing the address of a saved agent would send its credentials there.
            if (saved.targets.some(({ id }) => id === target.id)) {
              throw new Error("This agent is already saved. Remove it first to change it.");
            }
            return {
              targets: [...saved.targets, target],
              secrets: { ...saved.secrets, ...(auth && hasSecret ? { [target.id]: auth } : {}) },
            };
          });
          return { ok: true, data: targets };
        }

        case "remove_a2a_target": {
          if (sender.tab?.incognito) return { ok: false, error: SAVED_AGENTS_IN_INCOGNITO };
          const targets = await changeTargets((saved) => {
            const { [req.id]: _removed, ...secrets } = saved.secrets;
            return { targets: saved.targets.filter(({ id }) => id !== req.id), secrets };
          });
          return { ok: true, data: targets };
        }

        case "discover_a2a": {
          if (
            req.auth &&
            req.auth.kind !== "none" &&
            !isSettingsSender(sender, chromeApi)
          ) {
            return {
              ok: false,
              error:
                "Authenticated A2A discovery is only available in Extension Settings.",
            };
          }
          const { card, usedTransport } = await discoverA2aAgentCard(req.url, {
            auth: req.auth,
            transportMode: "direct",
          });
          // The rest of the answer could be anything a server on this computer returns.
          const { raw: _raw, ...summary } = card;
          return { ok: true, data: { card: summary, usedTransport } };
        }

        case "discover_acp": {
          try {
            const msg = await nativeBridge.request({
              reqId: makeReqId("discover"),
              action: "discover",
            });
            if (msg.type === "discover_result") {
              return { ok: true, data: msg.result };
            }
            return {
              ok: true,
              data: {
                available: false,
                providers: [],
                reason: "Unexpected response from native ACP host.",
              } satisfies AcpDiscoveryResult,
            };
          } catch (err) {
            return {
              ok: true,
              data: {
                available: false,
                providers: [],
                reason:
                  err instanceof Error
                    ? err.message
                    : "Native ACP host is unavailable.",
              } satisfies AcpDiscoveryResult,
            };
          }
        }

        case "validate_workspace": {
          try {
            const msg = await nativeBridge.request({
              reqId: makeReqId("cwd"),
              action: "validate_cwd",
              cwd: req.cwd,
            });
            if (msg.type === "validate_cwd_result") {
              return { ok: true, data: msg.result };
            }
            return {
              ok: true,
              data: {
                ok: false,
                error: "Unexpected response from native host.",
              } satisfies WorkspaceValidationResult,
            };
          } catch (err) {
            return {
              ok: true,
              data: {
                ok: false,
                error:
                  err instanceof Error
                    ? err.message
                    : "Native ACP host unavailable.",
              } satisfies WorkspaceValidationResult,
            };
          }
        }

        case "open_options": {
          const project = req.preview ? (await identify(sender)).folder : "";
          if (project && chromeApi.tabs.create) {
            const settings = `chrome-extension://${chromeApi.runtime.id}/options.html`;
            const hash = new URLSearchParams({ preview: project });
            await chromeApi.tabs.create({ url: `${settings}#${hash}` });
          } else await chromeApi.runtime.openOptionsPage?.();
          return { ok: true };
        }
      }
    };

    void run()
      .then((res) => sendResponse(res))
      .catch((err) =>
        sendResponse({
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        } satisfies BgResponse),
      );
    return true;
  });

  chromeApi.runtime.onConnect.addListener((port) => {
    if (port.name === AGENT_STREAM_PORT) chats.connect(port);
  });
}

if (typeof (globalThis as { chrome?: unknown }).chrome !== "undefined") {
  initBackground();
}
