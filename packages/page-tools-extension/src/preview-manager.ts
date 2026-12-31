import type { ChromeApi, PageSender } from "./chrome-types";
import { FULL_WIDTH_CSS } from "./page-pane";
import {
  previewFolder,
  type ChangedFile,
  type FoundCommands,
  type PreviewCommands,
  type PreviewInfo,
  type ProjectCopy,
  type ProjectHost,
  type VersionReview,
} from "./project-copies";
import { siteOrigin } from "./saved-comments";
import type { CommentSite, VersionPicture } from "./state-store";

/** The store's key for a chat's picture of the project folder, which has no commit. */
export const currentPictureKey = (chatId: string) => `current:${chatId}`;

const PAGE_LOAD_TIMEOUT_MS = 30_000;
const HIDE_TOOLS_CSS = `[data-page-tool-overlay] { display: none !important; } ${FULL_WIDTH_CSS}`;

/** Runs in the preview's page. Waits for fonts and for the page to stop changing. */
async function pageSettled(): Promise<void> {
  const QUIET_MS = 600;
  const LONGEST_MS = 6_000;
  await document.fonts.ready;
  await new Promise<void>((resolve) => {
    let quiet: ReturnType<typeof setTimeout>;
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, QUIET_MS);
    });
    const longest = setTimeout(done, LONGEST_MS);
    function done() {
      clearTimeout(quiet);
      clearTimeout(longest);
      observer.disconnect();
      resolve();
    }
    quiet = setTimeout(done, QUIET_MS);
    observer.observe(document, { subtree: true, childList: true, characterData: true });
  });
}

const STORAGE_KEY_COMMANDS = "pt_ext_preview_commands_v1";
const STORAGE_KEY_ADDRESSES = "pt_ext_preview_addresses_v1";

/**
 * Runs in the preview's page. Cookies stay, because other local sites can share them. The tab
 * can open another site just before this runs, so only the page itself can tell where it is.
 */
async function clearPageStorage(previewOrigin: string): Promise<void> {
  if (location.origin !== previewOrigin) return;
  localStorage.clear();
  sessionStorage.clear();
  for (const { name } of await indexedDB.databases()) {
    if (name) indexedDB.deleteDatabase(name);
  }
  if (globalThis.caches) {
    for (const key of await caches.keys()) await caches.delete(key);
  }
}

/** Only a hint for the next start. Another app may use the address in the meantime. */
type SavedAddress = {
  port: number;
  /** What was shown since the data was last reset. The data outlives the server. */
  usedBy: string[];
};

type PreviewPage = { project: string; site: CommentSite };

/** The same for equal commands. Chrome's storage does not keep the order of the fields. */
function commandsKey(commands: PreviewCommands | undefined): string {
  return JSON.stringify(Object.entries(commands ?? {}).sort(([a], [b]) => (a < b ? -1 : 1)));
}

/** What may run without another look. Anything else needs one, also after waiting in line. */
export type Approval = {
  commands: PreviewCommands;
  /** The user did not look at this version, because the preview runs and it changes nothing there. */
  onlyWhileRunning?: boolean;
};

export type ReviewOutcome =
  | { review: VersionReview; approved?: undefined }
  | { review?: undefined; approved: Approval };

type Preview = {
  /** The `commandsKey()` it was started with. Others need another look and a new start. */
  commands: string;
  site: CommentSite;
  info: PreviewInfo;
  /** Replaced by Stop and by a failure, so steps still under way end quietly. */
  attempt: object;
};

export type PreviewRequest = {
  project: string;
  site: CommentSite;
  chatId: string;
  /** Null shows the project folder as it is now. */
  commit: string | null;
  /** The page the user is on, to open the same one in the preview. */
  pageUrl?: string;
};

export type PreviewManagerDeps = {
  chromeApi: ChromeApi;
  host: ProjectHost;
  onChange: (site: CommentSite, info: PreviewInfo | null) => void;
  /** The folder inside the project that a site runs from. */
  webFolder: (project: string, site: CommentSite) => Promise<string>;
  /** Whether the user gave this address a project folder of its own. */
  isOwnSite: (origin: string) => Promise<boolean>;
  /** Called for every tab of the preview when it shows a version. */
  onShown: (tabId: number, origin: string, request: PreviewRequest) => Promise<void>;
  /** Takes a small picture of a tab, which has to be the one in front of its window. */
  capture: (tabId: number) => Promise<string>;
  onPicture: (picture: VersionPicture) => Promise<void>;
};

/** Runs at most one preview per project. It shows one version at a time. */
export class PreviewManager {
  private readonly previews = new Map<string, Preview>();
  /** Pages loaded from a preview, by Chrome's document id. They stay its pages when it stops. */
  private readonly pages = new Map<string, PreviewPage>();
  private queue: Promise<unknown> = Promise.resolve();
  /** Changes to the saved commands, one at a time. */
  private saving: Promise<unknown> = Promise.resolve();
  /** Starts that wait for an earlier one, so they can still be called off. */
  private readonly waiting = new Set<PreviewRequest & { canceled?: boolean }>();
  /** What the user was shown and has not confirmed yet, by review id. */
  private readonly reviews = new Map<string, { key: string; found?: PreviewCommands }>();
  /** Versions and commands the user confirmed. */
  private readonly confirmed = new Set<string>();

  constructor(private readonly deps: PreviewManagerDeps) {}

  /**
   * The site whose preview runs at this address, so its chats are the project's chats. Once
   * the server ended, another app can take the address, and then it belongs to nobody here.
   */
  siteAt(origin: string | null): CommentSite | null {
    return this.pageAt(origin)?.site ?? null;
  }

  private pageAt(origin: string | null): PreviewPage | null {
    if (!origin) return null;
    for (const [project, { site, info }] of this.previews) {
      if (info.origin === origin && info.status !== "failed") return { project, site };
    }
    return null;
  }

  /** The site a page previews. Works after the preview stopped, for pages loaded before. */
  siteOf(sender: PageSender): CommentSite | null {
    const page = this.pageAt(siteOrigin(sender?.url));
    const id = sender?.documentId;
    if (page && id) this.pages.set(id, page);
    return (page ?? (id ? this.pages.get(id) : undefined))?.site ?? null;
  }

  private async readAddresses(): Promise<Record<string, SavedAddress>> {
    const stored = await this.deps.chromeApi.storage.local.get([STORAGE_KEY_ADDRESSES]);
    return { ...((stored[STORAGE_KEY_ADDRESSES] as Record<string, SavedAddress>) ?? {}) };
  }

  infoFor(site: CommentSite): PreviewInfo | null {
    for (const { site: own, info } of this.previews.values()) {
      if (own.origin === site.origin && own.folder === site.folder) return info;
    }
    return null;
  }

  async readCommands(): Promise<Record<string, PreviewCommands>> {
    const stored = await this.deps.chromeApi.storage.local.get([STORAGE_KEY_COMMANDS]);
    return { ...((stored[STORAGE_KEY_COMMANDS] as Record<string, PreviewCommands>) ?? {}) };
  }

  private async commandsFor(
    project: string,
    site: CommentSite,
  ): Promise<PreviewCommands | undefined> {
    const commands = (await this.readCommands())[project];
    return commands && this.inWebFolder(project, site, commands);
  }

  private async inWebFolder(
    project: string,
    site: CommentSite,
    commands: PreviewCommands,
  ): Promise<PreviewCommands> {
    const folder = await this.deps.webFolder(project, site);
    return folder ? { ...commands, folder } : commands;
  }

  private inSaveOrder<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.saving.then(operation);
    this.saving = next.catch(() => {});
    return next;
  }

  private async writeCommands(project: string, commands: PreviewCommands | null): Promise<void> {
    const all = await this.readCommands();
    if (commands) all[project] = commands;
    else delete all[project];
    await this.deps.chromeApi.storage.local.set({ [STORAGE_KEY_COMMANDS]: all });
  }

  saveCommands(project: string, commands: PreviewCommands | null): Promise<void> {
    return this.inSaveOrder(() => this.writeCommands(project, commands));
  }

  /**
   * The commands of a look the user confirms, or null when they or the web folder changed
   * since. Saves them when they were found.
   */
  private confirm(
    { project, site, commit }: PreviewRequest,
    reviewId: string,
  ): Promise<PreviewCommands | null> {
    return this.inSaveOrder(async () => {
      const look = this.reviews.get(reviewId);
      if (!look) return null;
      const saved = await this.commandsFor(project, site);
      const commands = look.found ? await this.inWebFolder(project, site, look.found) : saved;
      const key = JSON.stringify([project, commit, commandsKey(commands), commandsKey(saved)]);
      if (!commands || look.key !== key) return null;
      this.reviews.delete(reviewId);
      if (look.found) await this.writeCommands(project, look.found);
      return commands;
    });
  }

  private update(project: string, preview: Preview, patch: Partial<PreviewInfo>): void {
    preview.info = { ...preview.info, ...patch };
    if (this.previews.get(project) === preview) {
      this.deps.onChange(preview.site, preview.info);
    }
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const next = this.queue.then(operation);
    this.queue = next.catch(() => {});
    return next;
  }

  /**
   * What the user has to see before this version runs, or what `show()` may run now. Starting
   * always needs a look. A running preview needs one when a version changes what it runs.
   * `find` can offer commands that are not saved. Confirming the look at them saves them.
   */
  async review(
    request: PreviewRequest,
    copy: ProjectCopy,
    reviewId: string | undefined,
    readFiles: (commands?: PreviewCommands) => Promise<{ files: ChangedFile[]; total: number }>,
    find?: (saved: PreviewCommands | undefined) => Promise<FoundCommands | null>,
  ): Promise<ReviewOutcome> {
    const { project, site, commit } = request;
    const confirmed = reviewId ? await this.confirm(request, reviewId) : null;
    if (confirmed) {
      this.confirmed.add(JSON.stringify([project, commit, commandsKey(confirmed)]));
      return { approved: { commands: confirmed } };
    }
    const saved = await this.commandsFor(project, site);
    const found = await find?.(saved);
    const commands = found ? await this.inWebFolder(project, site, found.commands) : saved;
    const key = commandsKey(commands);
    const running = this.previews.get(project);
    const isRunning = running?.info.status === "ready" && running.commands === key;
    const approved = commands && isRunning && { commands, onlyWhileRunning: true };
    const isKnown = this.confirmed.has(JSON.stringify([project, commit, key]));
    if (approved && (commit === null || isKnown)) return { approved };
    const changes = commit === null ? { files: [], total: 0 } : await readFiles(commands);
    if (approved && !changes.files.some((file) => file.runs)) return { approved };
    const id = crypto.randomUUID();
    if (commands) {
      this.reviews.set(id, {
        key: JSON.stringify([project, commit, key, commandsKey(saved)]),
        ...(found ? { found: found.commands } : {}),
      });
    }
    const { commands: _commands, ...source } = found ?? {};
    const hasFailed = running?.info.status === "failed" && running.commands === key;
    return {
      review: {
        ...(commands ? { id, commands } : {}),
        ...(found ? { found: source } : {}),
        ...(hasFailed && running.info.message ? { failure: running.info.message } : {}),
        project,
        folder: previewFolder(copy, commands?.folder),
        ...changes,
      },
    };
  }

  /**
   * Shows a version, starting the preview first when it is not running. Returns false without
   * running anything when what was approved changed while this waited for an earlier start.
   */
  async show(
    request: PreviewRequest,
    { commands, onlyWhileRunning }: Approval,
  ): Promise<boolean> {
    const { project, site, chatId, commit } = request;
    const waiting: PreviewRequest & { canceled?: boolean } = { ...request };
    this.waiting.add(waiting);
    return this.enqueue(async () => {
      const key = commandsKey(commands);
      const isSame = key === commandsKey(await this.commandsFor(project, site));
      this.waiting.delete(waiting);
      if (waiting.canceled) return true;
      const running = this.previews.get(project);
      const isRunning = running?.info.status === "ready" && running.commands === key;
      if (!isSame || (onlyWhileRunning && !isRunning)) return false;
      const attempt = {};
      const preview: Preview = {
        commands: key,
        site,
        attempt,
        info: {
          chatId,
          status: "starting",
          shown: commit,
          dataCarriedOver: false,
          canReset: Boolean(commands.dataFolder || commands.reset),
          ...(isRunning && running.info.origin ? { origin: running.info.origin } : {}),
        },
      };
      this.previews.set(project, preview);
      this.update(project, preview, {});
      try {
        const shown = await this.bring(project, preview, attempt, commands, commit);
        if (!shown) return true;
        const { origin, restarted } = shown;
        this.update(project, preview, { status: "ready" });
        if (restarted || commands.reload) await this.reloadTabs(origin);
        await this.openTab(origin, request);
      } catch (err) {
        await this.fail(project, preview, attempt, err);
      }
      return true;
    });
  }

  /** A server that still runs would have no Stop button and outlive its tab. */
  private async fail(
    project: string,
    preview: Preview,
    attempt: object,
    err: unknown,
  ): Promise<void> {
    if (preview.attempt !== attempt) return;
    this.update(project, preview, {
      status: "failed",
      picturing: undefined,
      message: err instanceof Error ? err.message : String(err),
    });
    await this.deps.host("stop", { folder: project }).catch(() => {
      // The host is gone, and its previews with it.
    });
  }

  /**
   * Puts a version's files in the preview and makes sure its server runs. Returns null when
   * the preview was stopped or failed meanwhile.
   */
  private async bring(
    project: string,
    preview: Preview,
    attempt: object,
    commands: PreviewCommands,
    commit: string | null,
  ): Promise<{ origin: string; restarted: boolean } | null> {
    const { host } = this.deps;
    if (preview.attempt !== attempt) return null;
    const { needsPrepare } = await host("show", {
      folder: project,
      commands,
      ...(commit ? { commit } : {}),
    });
    if (preview.attempt !== attempt) return null;
    let { origin } = preview.info;
    if (needsPrepare) {
      // The server ends now, and with it the claim on its address.
      this.update(project, preview, { status: "preparing", origin: undefined });
      if (origin) await host("stop", { folder: project });
      origin = undefined;
      if (preview.attempt !== attempt) return null;
      await host("prepare", { folder: project, commands });
      if (preview.attempt !== attempt) return null;
      this.update(project, preview, { status: "starting" });
    } else if (commands.restart && origin) {
      // Starting it again ends the running one first.
      origin = undefined;
      this.update(project, preview, { status: "starting", origin });
    }
    const restarted = !origin;
    origin ??= await this.launch(project, commands);
    if (preview.attempt !== attempt) {
      // Stopped while the server was starting, so the host may not have seen it yet.
      if (restarted) await host("stop", { folder: project });
      return null;
    }
    const usedBy = new Set((await this.readAddresses())[project]?.usedBy);
    usedBy.add(commit ?? "current");
    await this.saveAddress(project, origin, [...usedBy]);
    this.update(project, preview, { origin, dataCarriedOver: usedBy.size > 1 });
    return { origin, restarted };
  }

  /**
   * Shows every version in the running preview's tab and takes its picture, then goes back
   * to the one shown before. Leaves out versions the user has to look at before they run.
   * What went wrong is in the preview's `pictureNote`.
   */
  async takePictures(
    { project, chatId }: Pick<PreviewRequest, "project" | "chatId">,
    versions: readonly { commit: string | null; label: string }[],
    needsLook: (commit: string | null) => Promise<boolean>,
  ): Promise<void> {
    return this.enqueue(async () => {
      const preview = this.previews.get(project);
      const commands = preview && (await this.commandsFor(project, preview.site));
      const isRunning =
        preview?.info.status === "ready" && preview.commands === commandsKey(commands);
      if (!commands || !isRunning || preview.info.chatId !== chatId) {
        throw new Error("Start this chat's preview first.");
      }
      const before = preview.info.shown;
      const attempt = {};
      preview.attempt = attempt;
      const skipped: string[] = [];
      const wanted: (string | null)[] = [];
      for (const { commit, label } of versions) {
        if (await needsLook(commit)) skipped.push(label);
        else wanted.push(commit);
      }
      const show = async (commit: string | null) => {
        const shown = await this.bring(project, preview, attempt, commands, commit);
        if (!shown) throw new Error("The preview was stopped.");
        this.update(project, preview, { status: "ready" });
        const [tab] = await this.tabsAt(shown.origin);
        if (!tab) throw new Error("The preview's tab was closed.");
        await this.reloadAndWait(tab.id);
        return { tabId: tab.id, origin: shown.origin };
      };
      const notes =
        skipped.length > 0
          ? [
              `No picture of ${skipped.join(", ")}, because it changes what the preview runs. Show it once first.`,
            ]
          : [];
      try {
        for (const [done, commit] of wanted.entries()) {
          this.update(project, preview, {
            shown: commit,
            picturing: { done, total: wanted.length, back: before },
            pictureNote: undefined,
          });
          const { tabId, origin } = await show(commit);
          const dataUrl = await this.picture(tabId, origin);
          if (preview.attempt !== attempt) return;
          const key = commit ?? currentPictureKey(chatId);
          await this.deps.onPicture({ commit: key, chatId, dataUrl });
        }
      } catch (err) {
        notes.push(err instanceof Error ? err.message : String(err));
      }
      if (preview.attempt !== attempt) return;
      try {
        this.update(project, preview, { shown: before });
        await show(before);
        this.update(project, preview, {
          picturing: undefined,
          pictureNote: notes.join(" ") || undefined,
        });
      } catch (err) {
        await this.fail(project, preview, attempt, err);
      }
    });
  }

  private async picture(tabId: number, origin: string): Promise<string> {
    const { scripting, tabs } = this.deps.chromeApi;
    // A version can send its page elsewhere, and the user can open something else there.
    const assertStillThere = async () => {
      if (!(await this.tabsAt(origin)).some(({ id }) => id === tabId)) {
        throw new Error("The preview tab opened another site, so no picture was taken.");
      }
    };
    await tabs.update?.(tabId, { active: true });
    const css = { target: { tabId }, css: HIDE_TOOLS_CSS, origin: "USER" } as const;
    await scripting.insertCSS?.(css);
    try {
      await assertStillThere();
      await scripting.executeScript({ target: { tabId }, func: pageSettled });
      await assertStillThere();
      const dataUrl = await this.deps.capture(tabId);
      await assertStillThere();
      return dataUrl;
    } finally {
      await scripting.removeCSS?.(css).catch(() => {
        // The tab is gone.
      });
    }
  }

  private reloadAndWait(tabId: number): Promise<void> {
    const { tabs } = this.deps.chromeApi;
    return new Promise((resolve, reject) => {
      const finish = (error?: Error) => {
        clearTimeout(timer);
        tabs.onUpdated?.removeListener?.(onUpdated);
        if (error) reject(error);
        else resolve();
      };
      const onUpdated = (updated: number, change: { status?: string }) => {
        if (updated === tabId && change.status === "complete") finish();
      };
      const timer = setTimeout(
        () => finish(new Error("The preview's page did not finish loading.")),
        PAGE_LOAD_TIMEOUT_MS,
      );
      tabs.onUpdated?.addListener(onUpdated);
      tabs.reload?.(tabId).catch(() => finish(new Error("The preview's tab was closed.")));
    });
  }

  private async launch(project: string, commands: PreviewCommands): Promise<string> {
    const launch = (port?: number) =>
      this.deps.host("launch", { folder: project, commands, ...(port ? { port } : {}) });
    // The same address again keeps the preview's comments and browser storage.
    const { origin } = await launch((await this.readAddresses())[project]?.port);
    if (!(await this.deps.isOwnSite(origin))) return origin;
    // The user works on another project there, whose browser storage a reset would clear.
    await this.deps.host("stop", { folder: project });
    return (await launch()).origin;
  }

  private async saveAddress(project: string, origin: string, usedBy: string[]): Promise<void> {
    const addresses = await this.readAddresses();
    addresses[project] = { port: Number(new URL(origin).port), usedBy };
    await this.deps.chromeApi.storage.local.set({ [STORAGE_KEY_ADDRESSES]: addresses });
  }

  private async tabsAt(origin: string): Promise<{ id: number; url: string }[]> {
    const tabs = (await this.deps.chromeApi.tabs.query?.({})) ?? [];
    return tabs.flatMap(({ id, url, incognito }) =>
      // An incognito tab must not end up in saved pictures or get the project's chat.
      id !== undefined && url && !incognito && siteOrigin(url) === origin ? [{ id, url }] : [],
    );
  }

  private async openTab(origin: string, request: PreviewRequest): Promise<void> {
    const { tabs } = this.deps.chromeApi;
    const all = await this.tabsAt(origin);
    // Otherwise a tab could show this version next to another chat, and apply that one.
    for (const { id } of all) await this.deps.onShown(id, origin, request);
    const [open] = all;
    const page = request.pageUrl ? new URL(request.pageUrl) : null;
    if (page?.origin === origin) return;
    const url = page ? `${origin}${page.pathname}${page.search}${page.hash}` : `${origin}/`;
    if (open) {
      await tabs.update?.(open.id, { active: true, ...(open.url === url ? {} : { url }) });
      return;
    }
    const created = await tabs.create?.({ url });
    if (created?.id !== undefined) {
      await this.deps.onShown(created.id, origin, request);
    }
  }

  private async reloadTabs(origin: string): Promise<void> {
    for (const { id } of await this.tabsAt(origin)) {
      await this.deps.chromeApi.tabs.reload?.(id);
    }
  }

  /** Puts the preview's data back to its starting point and keeps showing the same version. */
  async reset(project: string): Promise<void> {
    await this.enqueue(async () => {
      const preview = this.previews.get(project);
      const commands = preview && (await this.commandsFor(project, preview.site));
      if (!preview || preview.info.status !== "ready") return;
      if (!commands || preview.commands !== commandsKey(commands)) {
        throw new Error("The preview's commands changed. Stop the preview and start it again.");
      }
      const attempt = {};
      preview.attempt = attempt;
      this.update(project, preview, { status: "starting", origin: undefined });
      try {
        await this.deps.host("reset", { folder: project, commands });
        if (preview.attempt !== attempt) return;
        const origin = await this.launch(project, commands);
        if (preview.attempt !== attempt) {
          await this.deps.host("stop", { folder: project });
          return;
        }
        for (const { id } of await this.tabsAt(origin)) {
          await this.deps.chromeApi.scripting
            .executeScript({ target: { tabId: id }, func: clearPageStorage, args: [origin] })
            .catch(() => {
              // An error page has no storage to clear.
            });
        }
        await this.reloadTabs(origin);
        await this.saveAddress(project, origin, [preview.info.shown ?? "current"]);
        this.update(project, preview, { status: "ready", origin, dataCarriedOver: false });
      } catch (err) {
        await this.fail(project, preview, attempt, err);
      }
    });
  }

  private callOff(isUnwanted: (request: PreviewRequest) => boolean): void {
    for (const request of this.waiting) {
      if (isUnwanted(request)) request.canceled = true;
    }
  }

  /** Not queued, so it also ends a preview that is still starting. */
  async stop(project: string): Promise<void> {
    this.callOff((request) => request.project === project);
    const preview = this.previews.get(project);
    if (!preview) return;
    preview.attempt = {};
    this.previews.delete(project);
    this.deps.onChange(preview.site, null);
    await this.deps.host("stop", { folder: project }).catch(() => {
      // The host is gone, and its previews with it.
    });
  }

  /** Follows a site to its project folder, and stops its previews of other projects. */
  async folderChanged(origin: string, folder: string): Promise<void> {
    this.callOff(({ site, project }) => site.origin === origin && project !== folder);
    for (const page of this.pages.values()) {
      if (page.project === folder && page.site.origin === origin) page.site = { origin, folder };
    }
    for (const [project, preview] of [...this.previews]) {
      if (preview.site.origin !== origin) continue;
      if (project === folder) preview.site = { origin, folder };
      else await this.stop(project);
    }
  }

  /** Stops previews of a deleted chat. */
  async chatDeleted(chatId: string): Promise<void> {
    this.callOff((request) => request.chatId === chatId);
    for (const [project, { info }] of [...this.previews]) {
      if (info.chatId === chatId) await this.stop(project);
    }
  }

  /** Stops a preview once no tab shows it. */
  async tabClosed(tabId: number): Promise<void> {
    for (const [project, { info }] of [...this.previews]) {
      if (info.status !== "ready" || !info.origin) continue;
      const left = (await this.tabsAt(info.origin)).filter(({ id }) => id !== tabId);
      if (left.length === 0) await this.stop(project);
    }
  }

  /** The server ended by itself. Without a project, the host did, and every server with it. */
  serverEnded(message: string, project?: string): void {
    for (const [key, preview] of this.previews) {
      if (project !== undefined && key !== project) continue;
      if (preview.info.status === "failed") continue;
      preview.attempt = {};
      this.update(key, preview, { status: "failed", picturing: undefined, message });
    }
  }
}
