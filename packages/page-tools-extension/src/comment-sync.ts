import { useEffect, useState, useSyncExternalStore } from "react";
import {
  formatSourceLocation,
  pageKey,
  randomId,
  type SavedAnnotationAnchor,
} from "@cue2code/page-tools";
import { sendBg } from "./bg-client";
import type { CommentMark } from "./chat-state";
import { getChromeApi, type ChromeStorageChanges } from "./chrome-types";
import { watchPage } from "./overlay-events";
import {
  STORAGE_KEY_COMMENTS_CHANGED,
  STORAGE_KEY_WORKSPACES,
  type BgRequest,
  type CommentsChangedSignal,
  type ExtensionStorageState,
} from "./protocol";
import {
  siteOrigin,
  type PageCommentsResult,
  type SavedAnnotation,
  type SavedComment,
  type SentMark,
} from "./saved-comments";
import type { SelectionShot, SelectionShots } from "./selection-shots";
import type { SaveCommentInput } from "./state-store";

const SAVE_DELAY_MS = 300;

type SyncController = {
  getState: () => { phase: string; annotations: SavedAnnotation[] };
  subscribe: (listener: () => void) => () => void;
  getSavedAnchor: (id: string) => SavedAnnotationAnchor | undefined;
  restoreAnnotations: (
    items: readonly { annotation: SavedAnnotation; anchor?: SavedAnnotationAnchor }[],
  ) => void;
};

type SyncShots = {
  get: () => SelectionShots;
  /** Adds stored pictures, and removes the ones given as `null`. */
  restore: (shots: Readonly<Record<string, SelectionShot | null>>) => void;
};

export type CommentSyncStatus = {
  /**
   * Project folder the shown comments belong to, empty when the site has none. Agents must
   * work in this folder, or they would get another project's comments.
   */
  folder: string;
  /** True until the comments and folder match the page. Nothing should be sent meanwhile. */
  loading: boolean;
  sent: Readonly<Record<string, SentMark>>;
  otherPages: number;
  /** Why comments on this page are not being kept, if they are not. */
  notice?: string;
};

type Tracked = { signature: string; shotId: string | null };
type PendingSave = Extract<BgRequest, { type: "save_comment" }>;
type RestorableComment = {
  annotation: SavedAnnotation;
  anchor?: SavedAnnotationAnchor;
};
type Unstored = {
  items: RestorableComment[];
  sent: CommentSyncStatus["sent"];
  shots: Record<string, SelectionShot>;
};

function signatureOf(annotation: SavedAnnotation): string {
  const source = formatSourceLocation(annotation.element?.sourceLocation) ?? "";
  return `${annotation.updatedAt}|${source}`;
}

/**
 * Keeps the open page's comments in step with the background store. Edits are captured
 * as they happen, because closing the tools empties the controller before this is disposed.
 */
export class CommentSync {
  private readonly client = randomId();
  private readonly listeners = new Set<() => void>();
  private readonly tracked = new Map<string, Tracked>();
  private readonly pending = new Map<string, PendingSave>();
  /** Counts local changes, so a slower read of the store cannot undo a later one. */
  private changes = 0;
  /** When each comment last changed or was deleted here, and when its sent mark did. */
  private readonly changedAt = new Map<string, number>();
  private readonly markedAt = new Map<string, number>();
  /** Comments that could not be saved, kept by folder and page while this tab is open. */
  private readonly unstored = new Map<string, Unstored>();
  /** What was written before the page's folder was known. */
  private early: SaveCommentInput["comment"][] = [];
  private status: CommentSyncStatus = {
    folder: "",
    loading: true,
    sent: {},
    otherPages: 0,
  };
  private page: string;
  private folder = "";
  private persistent = true;
  private ready = false;
  private applying = false;
  private disposed = false;
  private loadSeq = 0;
  private saveTimer: ReturnType<typeof setTimeout> | undefined;
  private unsubscribe: (() => void) | undefined;

  constructor(
    private readonly controller: SyncController,
    private readonly shots: SyncShots,
    private readonly getUrl: () => string = () => window.location.href,
    private readonly send: <T>(req: BgRequest) => Promise<T> = sendBg,
  ) {
    this.page = pageKey(getUrl());
  }

  getStatus = (): CommentSyncStatus => this.status;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** Whether a comment came from or went to the store, rather than being a new pin. */
  isSaved = (id: string): boolean => this.tracked.has(id);

  start(): Promise<void> {
    this.unsubscribe = this.controller.subscribe(() => this.update());
    return this.load();
  }

  dispose(): void {
    this.flush();
    this.rescue();
    this.disposed = true;
    this.unsubscribe?.();
  }

  private setStatus(patch: Partial<CommentSyncStatus>): void {
    this.status = { ...this.status, ...patch };
    for (const listener of this.listeners) listener();
  }

  /** Loads the page's comments again after its project folder changed. */
  reloadFolder = (): void => {
    this.leaveScope();
    void this.load();
  };

  /** The app moved to another page without a reload. */
  handleUrlChange = (): void => {
    const page = pageKey(this.getUrl());
    if (page === this.page) return;
    this.leaveScope();
    this.page = page;
    void this.load();
  };

  handleStorageChange = (changes: ChromeStorageChanges, area: string): void => {
    if (area !== "local") return;
    const origin = siteOrigin(this.getUrl()) ?? "";
    const folders = changes[STORAGE_KEY_WORKSPACES] as
      | { oldValue?: Record<string, string>; newValue?: Record<string, string> }
      | undefined;
    if (folders && folders.oldValue?.[origin] !== folders.newValue?.[origin]) {
      this.leaveScope();
      void this.load();
      return;
    }
    const signal = changes[STORAGE_KEY_COMMENTS_CHANGED]?.newValue as
      | CommentsChangedSignal
      | undefined;
    if (
      signal &&
      signal.by !== this.client &&
      (signal.origin === null || signal.origin === origin)
    ) {
      void this.load();
    }
  };

  private scopeKey(): string {
    return JSON.stringify([this.folder, this.page]);
  }

  /** Saves comments of a page that was left before its own comments were read. */
  private rescue(): void {
    const { early } = this;
    this.early = [];
    if (early.length === 0) return;
    const shots = this.shots.get();
    const pictures = early.map(({ annotation: { id } }) => {
      const shot = shots[id];
      return shot?.status === "ready" ? { shotId: shot.id, dataUrl: shot.dataUrl } : undefined;
    });
    this.send<ExtensionStorageState>({ type: "get_storage_state" }).then(
      ({ folder }) => {
        early.forEach((comment, index) => {
          const picture = pictures[index];
          this.write({
            type: "save_comment",
            client: this.client,
            folder,
            comment,
            ...(picture ? { picture } : {}),
          });
        });
      },
      (err: unknown) => this.reportFailure(err),
    );
  }

  /** Takes this page's comments off the screen before another page or project is shown. */
  private leaveScope(): void {
    this.flush();
    this.rescue();
    this.loadSeq += 1;
    const isKept = this.ready && this.persistent;
    const items = this.status.loading
      ? []
      : this.controller
          .getState()
          .annotations.filter(
            // A comment that could not be saved is not tracked anymore.
            (a) => a.comment.trim() && !(isKept && this.tracked.has(a.id)),
          )
          .map((annotation) => ({
            annotation,
            anchor: this.controller.getSavedAnchor(annotation.id),
          }));
    if (items.length > 0) {
      const live = this.shots.get();
      const shots = Object.fromEntries(
        items.flatMap(({ annotation: { id } }) => {
          const shot = live[id];
          return shot?.status === "ready" ? [[id, shot]] : [];
        }),
      );
      this.unstored.set(this.scopeKey(), { items, sent: this.status.sent, shots });
    }
    this.ready = false;
    this.tracked.clear();
    this.changedAt.clear();
    this.markedAt.clear();
    this.setStatus({ loading: true, sent: {}, otherPages: 0 });
    this.show([]);
  }

  private show(items: readonly RestorableComment[]): void {
    this.applying = true;
    this.controller.restoreAnnotations(
      [...items].sort((a, b) => a.annotation.createdAt - b.annotation.createdAt),
    );
    this.applying = false;
  }

  /** Makes `folder` current and brings back what this tab could not save there. */
  private enterFolder(folder: string): void {
    this.folder = folder;
    this.early = [];
    const kept = this.unstored.get(this.scopeKey());
    if (kept) {
      this.unstored.delete(this.scopeKey());
      this.shots.restore(kept.shots);
      const current = this.controller
        .getState()
        .annotations.map((annotation) => ({ annotation }));
      this.show([...current, ...kept.items]);
    }
    this.setStatus({ folder, loading: false, ...(kept ? { sent: kept.sent } : {}) });
  }

  private async load(): Promise<void> {
    const seq = ++this.loadSeq;
    // The background answers in order, so it knows every change made until now.
    const known = this.changes;
    let result: PageCommentsResult;
    try {
      result = await this.send<PageCommentsResult>({
        type: "get_page_comments",
        page: this.page,
      });
    } catch (err) {
      if (seq !== this.loadSeq) return;
      this.reportFailure(err);
      if (this.status.loading) await this.loadFolderOnly(seq);
      return;
    }
    if (seq !== this.loadSeq || this.disposed) return;
    this.persistent = result.persistent;
    this.enterFolder(result.folder);
    if (!result.persistent) {
      this.setStatus({ notice: "Comments aren't saved in incognito windows." });
      return;
    }
    this.apply(result, known);
  }

  /** Sending still works when saved comments cannot be read, as long as the folder is known. */
  private async loadFolderOnly(seq: number): Promise<void> {
    try {
      const { folder } = await this.send<ExtensionStorageState>({
        type: "get_storage_state",
      });
      if (seq !== this.loadSeq || this.disposed) return;
      this.enterFolder(folder);
    } catch {
      // The failure is already reported.
    }
  }

  /** `known` is the last local change that the stored comments include. */
  private apply({ comments, otherPages }: PageCommentsResult, known: number): void {
    const current = this.controller.getState();
    if (current.phase !== "workspace") return;
    // Later work in this tab wins over the stored version.
    const isNewer = (id: string) =>
      this.pending.has(id) || (this.changedAt.get(id) ?? 0) > known;
    const local = new Map(
      current.annotations
        .filter((a) => isNewer(a.id) || !this.tracked.has(a.id))
        .map((a) => [a.id, a]),
    );
    const liveShots = this.shots.get();
    const restoredShots: Record<string, SelectionShot | null> = {};
    const sent: Record<string, SentMark> = {};
    const items = new Map<string, RestorableComment>();

    for (const id of [...this.tracked.keys()]) {
      if (!isNewer(id)) this.tracked.delete(id);
    }
    for (const { annotation, anchor, sent: stored, picture } of comments) {
      const id = annotation.id;
      const mark = (this.markedAt.get(id) ?? 0) > known ? this.status.sent[id] : stored;
      if (mark) sent[id] = mark;
      // A newer comment that is not on the page was deleted here.
      if (local.has(id) || isNewer(id)) continue;
      items.set(id, { annotation, ...(anchor ? { anchor } : {}) });
      this.tracked.set(id, {
        signature: signatureOf(annotation),
        shotId: picture?.shotId ?? null,
      });
      const live = liveShots[id];
      if (live?.status === "pending") continue;
      if (picture && live?.id !== picture.shotId) {
        restoredShots[id] = {
          id: picture.shotId,
          status: "ready",
          dataUrl: picture.dataUrl,
        };
      } else if (!picture && live) {
        restoredShots[id] = null;
      }
    }
    for (const [id, annotation] of local) items.set(id, { annotation });

    this.shots.restore(restoredShots);
    this.show([...items.values()]);
    this.ready = true;
    this.setStatus({ sent, otherPages, notice: undefined });
    this.update();
  }

  /** Queues whatever changed since the last call. */
  update = (): void => {
    if (this.applying || this.disposed) return;
    const { phase, annotations } = this.controller.getState();
    // Closing the tools clears the list, which is not a deletion.
    if (phase !== "workspace") return;
    if (this.status.loading) {
      this.early = annotations
        .filter((a) => a.comment.trim())
        .map((annotation) => {
          const anchor = this.controller.getSavedAnchor(annotation.id);
          return { annotation, page: this.page, ...(anchor ? { anchor } : {}) };
        });
      return;
    }
    if (!this.ready || !this.persistent) return;

    const shots = this.shots.get();
    const present = new Set<string>();
    for (const annotation of annotations) {
      const { id } = annotation;
      present.add(id);
      if (!annotation.comment.trim()) continue;
      const before = this.tracked.get(id);
      const shot = shots[id];
      const keptShotId = before?.shotId ?? null;
      const shotId = !shot ? null : shot.status === "ready" ? shot.id : keptShotId;
      const signature = signatureOf(annotation);
      if (before?.signature === signature && before.shotId === shotId) continue;

      const anchor = this.controller.getSavedAnchor(id);
      const picture =
        shotId === keptShotId
          ? this.pending.get(id)?.picture
          : shot?.status === "ready"
            ? { shotId: shot.id, dataUrl: shot.dataUrl }
            : null;
      this.pending.set(id, {
        type: "save_comment",
        client: this.client,
        folder: this.folder,
        comment: { annotation, page: this.page, ...(anchor ? { anchor } : {}) },
        ...(picture !== undefined ? { picture } : {}),
      });
      this.tracked.set(id, { signature, shotId });
      this.changedAt.set(id, ++this.changes);
    }

    const removed = [...this.tracked.keys()].filter((id) => !present.has(id));
    for (const id of removed) {
      this.tracked.delete(id);
      this.pending.delete(id);
      this.changedAt.set(id, ++this.changes);
    }
    if (removed.length > 0) {
      this.write({ type: "delete_comments", client: this.client, ids: removed });
    }
    if (this.pending.size > 0) {
      this.saveTimer ??= setTimeout(() => this.flush(), SAVE_DELAY_MS);
    }
  };

  /** Sends queued saves at once. The background applies messages in order. */
  flush = (): void => {
    clearTimeout(this.saveTimer);
    this.saveTimer = undefined;
    const saves = [...this.pending];
    this.pending.clear();
    for (const [id, save] of saves) {
      this.write(save, () => {
        const { annotation, anchor, page } = save.comment;
        const scope = JSON.stringify([save.folder, page]);
        if (scope === this.scopeKey()) {
          // Forgetting it makes the next edit or retry queue the whole comment again.
          if (!this.pending.has(id)) this.tracked.delete(id);
          return;
        }
        // Its page was left meanwhile, so it waits for the user to come back.
        const kept = this.unstored.get(scope) ?? { items: [], sent: {}, shots: {} };
        const others = kept.items.filter((item) => item.annotation.id !== id);
        const item = { annotation, ...(anchor ? { anchor } : {}) };
        this.unstored.set(scope, { ...kept, items: [...others, item] });
      });
    }
  };

  private write(req: BgRequest, onFailure?: () => void): void {
    this.send(req).then(
      () => {
        if (this.status.notice) this.setStatus({ notice: undefined });
      },
      (err: unknown) => {
        onFailure?.();
        this.reportFailure(err);
      },
    );
  }

  private reportFailure(err: unknown): void {
    if (this.disposed) return;
    const reason = err instanceof Error ? err.message : String(err);
    this.setStatus({
      notice: /context invalidated/i.test(reason)
        ? "The extension was updated. Refresh this tab to keep saving comments."
        : `Comments aren't being saved. ${reason}`,
    });
  }

  /**
   * Records what an agent received. `null` makes a comment ready to send again. The
   * background already stores what it delivered, so then `store` is false.
   */
  mark(marks: readonly CommentMark[], store = true): void {
    if (marks.length === 0) return;
    const sent = { ...this.status.sent };
    const onPage = new Set(this.controller.getState().annotations.map((a) => a.id));
    for (const { id, mark } of marks) {
      if (!onPage.has(id)) continue;
      if (mark) sent[id] = mark;
      else delete sent[id];
      this.markedAt.set(id, ++this.changes);
    }
    this.setStatus({ sent });
    if (!this.persistent || !store) return;
    this.flush();
    this.write({ type: "mark_comments_sent", client: this.client, marks: [...marks] });
    // Counts the unsent comments on other pages again.
    if (this.ready && marks.some(({ id }) => !onPage.has(id))) void this.load();
  }

  loadUnsentElsewhere = (): Promise<SavedComment[]> =>
    this.send<SavedComment[]>({ type: "get_unsent_elsewhere", page: this.page });
}

export function useCommentSync(
  controller: SyncController,
  shots: SelectionShots,
  shotAccess: SyncShots,
): { sync: CommentSync; status: CommentSyncStatus } {
  const [sync] = useState(() => new CommentSync(controller, shotAccess));

  useEffect(() => {
    void sync.start();
    const storageEvents = getChromeApi().storage.onChanged;
    storageEvents?.addListener(sync.handleStorageChange);
    const unwatch = watchPage(sync.handleUrlChange);
    return () => {
      sync.dispose();
      storageEvents?.removeListener(sync.handleStorageChange);
      unwatch();
    };
  }, [sync]);

  useEffect(() => sync.update(), [sync, shots]);

  const status = useSyncExternalStore(sync.subscribe, sync.getStatus, sync.getStatus);
  return { sync, status };
}
