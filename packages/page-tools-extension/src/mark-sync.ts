import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { pageKey, randomId } from "@cue2code/page-tools";
import { sendBg } from "./bg-client";
import type { CommentMark } from "./chat-state";
import { getChromeApi, type ChromeStorageChanges } from "./chrome-types";
import { watchPage } from "./overlay-events";
import { restoreMarkAnchor, saveMarkAnchor, type PageAnchor } from "./page-anchor";
import {
  STORAGE_KEY_COMMENTS_CHANGED,
  STORAGE_KEY_WORKSPACES,
  type BgRequest,
  type CommentsChangedSignal,
  type ExtensionStorageState,
} from "./protocol";
import { siteOrigin, type SentMark } from "./saved-comments";
import type { PageMarksResult, PageRegion, SavedMark } from "./saved-marks";
import type { SelectionShot, SelectionShots } from "./selection-shots";
import type { SketchStroke } from "./sketch";

type NewMark = Pick<SavedMark, "id" | "createdAt"> &
  ({ kind: "region"; data: PageRegion } | { kind: "stroke"; data: SketchStroke });

/** A mark with its live place, which is null while its element is not on the page. */
export type PlacedMark = { mark: SavedMark; anchor: PageAnchor | null };

type SyncShots = {
  get: () => SelectionShots;
  restore: (shots: Readonly<Record<string, SelectionShot | null>>) => void;
};

/** Looking for an element reads much of the page, so a busy page must not cause it often. */
const PLACE_INTERVAL_MS = 1_000;
/** A picture the store may not have, unlike null, which says that it has none. */
const UNKNOWN_SHOT = "unknown";

/** Keeps the open page's regions and drawings in step with the background store. */
export class MarkSync {
  private readonly client = randomId();
  private readonly listeners = new Set<() => void>();
  private marks: readonly PlacedMark[] = [];
  /** The picture the store has of each region. */
  private readonly storedShots = new Map<string, string | null>();
  /** Marks the store does not have yet, or could not take. */
  private readonly unsaved = new Set<string>();
  /** Counts local changes, so a slower read of the store cannot undo a later one. */
  private changes = 0;
  private readonly changedAt = new Map<string, number>();
  /** Marks of incognito windows and failed reads, by folder and page while this tab is open. */
  private readonly kept = new Map<string, readonly PlacedMark[]>();
  private page: string;
  private folder = "";
  /** Changes when another page or project comes on screen. */
  private scopeCount = 0;
  private loading = true;
  private placedAt = 0;
  private placeTimer: ReturnType<typeof setTimeout> | undefined;
  private ready = false;
  private persistent = true;
  private disposed = false;
  private loadSeq = 0;

  constructor(
    private readonly shots: SyncShots,
    private readonly getUrl: () => string = () => window.location.href,
    private readonly send: <T>(req: BgRequest) => Promise<T> = sendBg,
    private readonly place: (saved: SavedMark["anchor"]) => PageAnchor | null = restoreMarkAnchor,
  ) {
    this.page = pageKey(getUrl());
  }

  getMarks = (): readonly PlacedMark[] => this.marks;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /** True until the page's marks are here, or could not be read. */
  isLoading = (): boolean => this.loading;

  /** Compare it later to know whether the same page and project are still on screen. */
  getScope = (): number => this.scopeCount;

  start(): Promise<void> {
    return this.load();
  }

  dispose(): void {
    this.updateShots();
    if (!this.ready) this.rescue();
    clearTimeout(this.placeTimer);
    this.disposed = true;
  }

  /** Saves marks of a page that is left before its own marks were read. */
  private rescue(): void {
    const { page } = this;
    const shots = this.shots.get();
    const marks = this.marks
      .filter(({ mark }) => this.unsaved.has(mark.id))
      .map(({ mark }) => ({ mark, shot: shots[mark.id] }));
    if (marks.length === 0) return;
    this.send<ExtensionStorageState>({ type: "get_storage_state" })
      .then(({ folder }) =>
        Promise.all(
          marks.map(({ mark, shot }) =>
            this.send({
              type: "save_mark",
              client: this.client,
              folder,
              page,
              mark,
              ...(shot?.status === "ready"
                ? { picture: { shotId: shot.id, dataUrl: shot.dataUrl } }
                : {}),
            }),
          ),
        ),
      )
      .catch(() => {
        // The comments report that the extension cannot be reached.
      });
  }

  private commit(marks: readonly PlacedMark[]): void {
    this.marks = marks;
    for (const listener of this.listeners) listener();
  }

  private touch(id: string): void {
    this.changedAt.set(id, ++this.changes);
  }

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
      this.reloadFolder();
      return;
    }
    const signal = changes[STORAGE_KEY_COMMENTS_CHANGED]?.newValue as
      | CommentsChangedSignal
      | undefined;
    if (signal && signal.by !== this.client && [null, origin].includes(signal.origin)) {
      void this.load();
    }
  };

  /** The site's project folder changed, and each project has its own marks. */
  reloadFolder = (): void => {
    this.leaveScope();
    void this.load();
  };

  private scopeKey(): string {
    return JSON.stringify([this.folder, this.page]);
  }

  private leaveScope(): void {
    this.updateShots();
    this.loadSeq += 1;
    this.scopeCount += 1;
    if (!this.ready) this.rescue();
    else {
      const lost = this.persistent
        ? this.marks.filter(({ mark }) => this.unsaved.has(mark.id))
        : this.marks;
      if (lost.length > 0) this.kept.set(this.scopeKey(), lost);
    }
    this.loading = true;
    this.shots.restore(Object.fromEntries(this.marks.map(({ mark }) => [mark.id, null])));
    this.ready = false;
    this.unsaved.clear();
    this.storedShots.clear();
    this.changedAt.clear();
    this.commit([]);
  }

  private async load(): Promise<void> {
    const seq = ++this.loadSeq;
    // The background answers in order, so it knows every change made until now.
    const known = this.changes;
    let result: PageMarksResult;
    try {
      result = await this.send<PageMarksResult>({ type: "get_page_marks", page: this.page });
    } catch {
      // Marks made meanwhile stay on the page and are saved after the next read.
      if (seq !== this.loadSeq || !this.loading) return;
      this.loading = false;
      this.commit(this.marks);
      return;
    }
    if (seq !== this.loadSeq || this.disposed) return;
    this.persistent = result.persistent;
    this.folder = result.folder;
    this.loading = false;
    this.apply(result.marks, known);
    this.ready = true;
    for (const { mark } of this.marks) {
      if (this.unsaved.has(mark.id)) this.save(mark);
    }
  }

  private apply(stored: readonly SavedMark[], known: number): void {
    const isNewer = (id: string) => (this.changedAt.get(id) ?? 0) > known;
    const live = new Map(this.marks.map((placed) => [placed.mark.id, placed]));
    const next = new Map<string, PlacedMark>();
    const kept = this.kept.get(this.scopeKey()) ?? [];
    this.kept.delete(this.scopeKey());
    for (const placed of kept) {
      this.unsaved.add(placed.mark.id);
      next.set(placed.mark.id, placed);
      const { picture } = placed.mark;
      if (picture) this.restoreShot(placed.mark.id, picture);
    }
    for (const mark of stored) {
      const before = live.get(mark.id);
      if (isNewer(mark.id) || (before && this.unsaved.has(mark.id))) {
        // A newer mark that is not on the page was deleted here.
        if (before) next.set(mark.id, before);
        continue;
      }
      next.set(mark.id, { mark, anchor: before?.anchor ?? this.place(mark.anchor) });
      this.storedShots.set(mark.id, mark.picture?.shotId ?? null);
      this.restoreShot(mark.id, mark.picture);
    }
    for (const [id, placed] of live) {
      if (next.has(id)) continue;
      if (isNewer(id) || this.unsaved.has(id)) next.set(id, placed);
      else this.shots.restore({ [id]: null });
    }
    this.commit([...next.values()].sort((a, b) => a.mark.createdAt - b.mark.createdAt));
  }

  private restoreShot(id: string, picture: SavedMark["picture"]): void {
    const live = this.shots.get()[id];
    if (live?.status === "pending") return;
    if (picture && live?.id !== picture.shotId) {
      const { shotId, dataUrl } = picture;
      this.shots.restore({ [id]: { id: shotId, status: "ready", dataUrl } });
    } else if (!picture && live) {
      this.shots.restore({ [id]: null });
    }
  }

  add(mark: NewMark, anchor: PageAnchor): void {
    const saved = { ...mark, anchor: saveMarkAnchor(anchor) } as SavedMark;
    this.touch(mark.id);
    this.unsaved.add(mark.id);
    this.commit([...this.marks, { mark: saved, anchor }]);
    if (this.ready) this.save(saved);
  }

  remove(ids: readonly string[]): void {
    const gone = new Set(ids);
    const removed = this.marks.filter(({ mark }) => gone.has(mark.id));
    if (removed.length === 0) return;
    for (const { mark } of removed) {
      this.touch(mark.id);
      this.unsaved.delete(mark.id);
      this.storedShots.delete(mark.id);
    }
    this.commit(this.marks.filter(({ mark }) => !gone.has(mark.id)));
    if (!this.persistent) return;
    this.send({ type: "delete_marks", client: this.client, ids: [...ids] }).catch(() => {
      // The comments report that the extension cannot be reached.
    });
  }

  private save(mark: SavedMark, picture?: SavedMark["picture"] | null): void {
    if (!this.persistent) return;
    const { id } = mark;
    this.unsaved.delete(id);
    this.send({
      type: "save_mark",
      client: this.client,
      folder: this.folder,
      page: this.page,
      mark,
      ...(picture !== undefined ? { picture } : {}),
    }).catch(() => {
      // Kept for this tab, and saved after the next read.
      if (!this.marks.some((placed) => placed.mark.id === id)) return;
      this.unsaved.add(id);
      if (picture !== undefined) this.storedShots.set(id, UNKNOWN_SHOT);
    });
  }

  /** Saves pictures of regions that were taken, retaken or removed since the last call. */
  updateShots = (): void => {
    if (!this.ready || this.disposed) return;
    const shots = this.shots.get();
    let changed = false;
    const next = this.marks.map((placed) => {
      const { mark, anchor } = placed;
      if (mark.kind !== "region") return placed;
      const shot = shots[mark.id];
      if (shot && shot.status !== "ready") return placed;
      const before = this.storedShots.get(mark.id) ?? null;
      if ((shot?.id ?? null) === before) return placed;
      const picture = shot && { shotId: shot.id, dataUrl: shot.dataUrl };
      this.storedShots.set(mark.id, shot?.id ?? null);
      this.touch(mark.id);
      changed = true;
      const { picture: _picture, ...rest } = mark;
      const updated: SavedMark = { ...rest, ...(picture ? { picture } : {}) };
      if (before !== null || picture) this.save(rest, picture ?? null);
      return { mark: updated, anchor };
    });
    if (changed) this.commit(next);
  };

  /** Like `CommentSync.mark`, for regions and drawings. */
  markSent(marks: readonly CommentMark[], store = true): void {
    const sent = new Map(marks.map(({ id, mark }) => [id, mark]));
    const own = marks.filter(({ id }) => this.marks.some(({ mark }) => mark.id === id));
    if (own.length === 0) return;
    this.commit(
      this.marks.map((placed) => {
        const mark = sent.get(placed.mark.id);
        if (mark === undefined) return placed;
        this.touch(placed.mark.id);
        const { sent: _sent, ...rest } = placed.mark;
        const updated = { ...rest, ...(mark ? { sent: mark } : {}) } as SavedMark;
        return { mark: updated, anchor: placed.anchor };
      }),
    );
    if (!this.persistent || !store) return;
    this.send({ type: "mark_comments_sent", client: this.client, marks: own }).catch(() => {
      // They stay unsent in the store, so they are offered again.
    });
  }

  /** Looks again for marks whose element is not on the page, or was replaced. */
  placeAgain = (): void => {
    const isPlaced = ({ anchor }: PlacedMark) => anchor?.[0]?.element.isConnected ?? false;
    if (this.placeTimer || this.marks.every(isPlaced)) return;
    const wait = this.placedAt + PLACE_INTERVAL_MS - Date.now();
    if (wait > 0) {
      this.placeTimer = setTimeout(() => {
        this.placeTimer = undefined;
        this.placeAgain();
      }, wait);
      return;
    }
    this.placedAt = Date.now();
    let found = false;
    const next = this.marks.map((placed) => {
      if (isPlaced(placed)) return placed;
      const anchor = this.place(placed.mark.anchor);
      if (!anchor) return placed;
      found = true;
      return { mark: placed.mark, anchor };
    });
    if (found) this.commit(next);
  };
}

export type PlacedStroke = { stroke: SketchStroke; createdAt: number; anchor: PageAnchor | null };

export function usePageMarks(
  shots: SelectionShots,
  shotAccess: SyncShots,
): {
  sync: MarkSync;
  regions: PageRegion[];
  strokes: PlacedStroke[];
  sent: Readonly<Record<string, SentMark>>;
  isLoading: boolean;
  anchorOf: (id: string) => PageAnchor | null;
} {
  const [sync] = useState(() => new MarkSync(shotAccess));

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

  const marks = useSyncExternalStore(sync.subscribe, sync.getMarks, sync.getMarks);
  const isLoading = useSyncExternalStore(sync.subscribe, sync.isLoading, sync.isLoading);
  useEffect(() => sync.updateShots(), [sync, shots, marks]);

  const read = useMemo(() => {
    const regions: PageRegion[] = [];
    const strokes: PlacedStroke[] = [];
    const sent: Record<string, SentMark> = {};
    for (const { mark, anchor } of marks) {
      if (mark.sent) sent[mark.id] = mark.sent;
      if (mark.kind === "region") regions.push({ ...mark.data, number: regions.length + 1 });
      else strokes.push({ stroke: mark.data, createdAt: mark.createdAt, anchor });
    }
    const anchors = new Map(marks.map(({ mark, anchor }) => [mark.id, anchor]));
    return { regions, strokes, sent, anchorOf: (id: string) => anchors.get(id) ?? null };
  }, [marks]);
  return { sync, isLoading, ...read };
}
