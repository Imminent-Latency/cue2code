import { normalizeOptionalDirPath, normalizeProjectPath } from "./file-tree";
import {
  createDefaultStorageAdapter,
  type DirEntry,
  type FileStat,
  type FileSystemCapabilities,
  type FileSystemProvider,
  type FsChangeEvent,
  type StorageAdapter,
} from "./types";

export type OfflineMutationInput =
  | { op: "write"; path: string; content: string }
  | { op: "mkdir"; path: string }
  | { op: "rename"; oldPath: string; newPath: string }
  | { op: "delete"; path: string; recursive?: boolean };

export type OfflineMutation = OfflineMutationInput & { id: string; at: number };

export type SyncConflictInfo = {
  path: string;
  localContent: string;
  remoteContent: string;
};

export type CloudBackendAdapter = {
  id?: string;
  label?: string;
  pullAll(): Promise<Record<string, string>>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  delete(path: string, opts?: { recursive?: boolean }): Promise<void>;
};

/**
 * Pure remote cloud filesystem adapter backed by a host-supplied HTTP/sync client.
 */
export class CloudFileSystem implements FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities = {
    writable: true,
    offlineCapable: false,
    supportsDirectories: true,
    kind: "remote",
  };

  private readonly backend: CloudBackendAdapter;
  private readonly listeners = new Set<(ev: FsChangeEvent) => void>();

  constructor(backend: CloudBackendAdapter) {
    this.backend = backend;
    this.id = backend.id ?? "cloud";
    this.label = backend.label ?? "Cloud Workspace";
  }

  private emit(ev: FsChangeEvent) {
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  async readFile(path: string): Promise<string> {
    return this.backend.readFile(normalizeProjectPath(path));
  }

  async writeFile(path: string, content: string): Promise<void> {
    const clean = normalizeProjectPath(path);
    await this.backend.writeFile(clean, content);
    this.emit({ kind: "update", path: clean });
  }

  async stat(path: string): Promise<FileStat | null> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return { kind: "directory", size: 0, mtimeMs: 0 };
    const files = await this.listFiles();
    if (clean in files) {
      return {
        kind: "file",
        size: new TextEncoder().encode(files[clean]).byteLength,
        mtimeMs: Date.now(),
      };
    }
    if (Object.keys(files).some((f) => f.startsWith(`${clean}/`))) {
      return { kind: "directory", size: 0, mtimeMs: 0 };
    }
    return null;
  }

  async readdir(path: string): Promise<DirEntry[]> {
    const dir = normalizeOptionalDirPath(path);
    const prefix = dir ? `${dir}/` : "";
    const files = await this.listFiles();
    const seen = new Map<string, DirEntry>();
    for (const f of Object.keys(files)) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      const slashIdx = rest.indexOf("/");
      if (slashIdx >= 0) {
        const name = rest.slice(0, slashIdx);
        const p = prefix ? `${prefix}${name}` : name;
        seen.set(p, { name, path: p, kind: "directory" });
      } else if (rest) {
        seen.set(f, { name: rest, path: f, kind: "file" });
      }
    }
    return [...seen.values()].sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
    );
  }

  async mkdir(path: string): Promise<void> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return;
    await this.backend.mkdir(clean);
    this.emit({ kind: "create", path: clean });
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = normalizeProjectPath(oldPath);
    const to = normalizeProjectPath(newPath);
    await this.backend.rename(from, to);
    this.emit({ kind: "rename", path: to, oldPath: from });
  }

  async delete(path: string, opts?: { recursive?: boolean }): Promise<void> {
    const clean = normalizeProjectPath(path);
    await this.backend.delete(clean, opts);
    this.emit({ kind: "delete", path: clean });
  }

  async listFiles(): Promise<Record<string, string>> {
    return this.backend.pullAll();
  }

  watch(listener: (event: FsChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export type OfflineSyncOptions = {
  journalKey?: string;
  storage?: StorageAdapter;
  isOnline?: () => boolean;
  onConflict?: (info: SyncConflictInfo) => Promise<"local" | "remote"> | "local" | "remote";
  onSyncChange?: (status: { pending: number; syncing: boolean; lastError?: string }) => void;
};

/**
 * Offline-first FileSystemProvider decorator: reads/writes execute locally right away,
 * while mutations queue persistently in StorageAdapter and reconcile to the remote provider.
 */
export class OfflineSyncFileSystem implements FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities = {
    writable: true,
    offlineCapable: true,
    supportsDirectories: true,
    kind: "hybrid",
  };

  private readonly local: FileSystemProvider;
  private readonly remote: FileSystemProvider;
  private readonly storage: StorageAdapter;
  private readonly journalKey: string;
  private readonly isOnlineFn: () => boolean;
  private readonly onConflict?: OfflineSyncOptions["onConflict"];
  private readonly onSyncChange?: OfflineSyncOptions["onSyncChange"];
  private readonly listeners = new Set<(ev: FsChangeEvent) => void>();
  private queue: OfflineMutation[];
  private syncing = false;
  private lastError: string | undefined;
  private removeOnlineListener: (() => void) | null = null;
  private mutationSeq = 0;

  constructor(
    local: FileSystemProvider,
    remote: FileSystemProvider,
    opts?: OfflineSyncOptions,
  ) {
    this.local = local;
    this.remote = remote;
    this.id = `sync:${local.id}->${remote.id}`;
    this.label = `${remote.label} (Offline Sync)`;
    this.storage = opts?.storage ?? createDefaultStorageAdapter();
    this.journalKey = opts?.journalKey ?? `cue2code.sync-journal.${this.id}`;
    this.isOnlineFn =
      opts?.isOnline ??
      (() => (typeof navigator === "undefined" ? true : navigator.onLine));
    this.onConflict = opts?.onConflict;
    this.onSyncChange = opts?.onSyncChange;
    this.queue = this.loadQueue();

    if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
      const handler = () => {
        void this.syncNow().catch(() => {});
      };
      window.addEventListener("online", handler);
      this.removeOnlineListener = () => window.removeEventListener("online", handler);
    }
  }

  private loadQueue(): OfflineMutation[] {
    const raw = this.storage.get(this.journalKey);
    if (!raw) return [];
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }

  private persistQueue() {
    if (this.queue.length === 0) {
      this.storage.remove(this.journalKey);
    } else {
      this.storage.set(this.journalKey, JSON.stringify(this.queue));
    }
    this.notifyStatus();
  }

  private notifyStatus() {
    this.onSyncChange?.({
      pending: this.queue.length,
      syncing: this.syncing,
      lastError: this.lastError,
    });
  }

  private emit(ev: FsChangeEvent) {
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  private enqueueMutation(mutation: OfflineMutationInput) {
    const id = `mut-${Date.now()}-${++this.mutationSeq}`;
    const item = { ...mutation, id, at: Date.now() } as OfflineMutation;
    // Coalesce consecutive writes to the same file path while offline.
    if (item.op === "write") {
      const prevIdx = this.queue.findLastIndex(
        (m) => m.op === "write" && m.path === item.path,
      );
      if (prevIdx >= 0) {
        this.queue[prevIdx] = item;
        this.persistQueue();
        return;
      }
    }
    this.queue.push(item);
    this.persistQueue();
  }

  pendingCount(): number {
    return this.queue.length;
  }

  getPendingMutations(): OfflineMutation[] {
    return [...this.queue];
  }

  async hydrateFromRemote(): Promise<void> {
    if (!this.isOnlineFn()) return;
    const remoteFiles = await this.remote.listFiles();
    const pendingWritePaths = new Set(
      this.queue
        .filter((m): m is Extract<OfflineMutation, { op: "write" }> => m.op === "write")
        .map((m) => m.path),
    );
    for (const [path, remoteContent] of Object.entries(remoteFiles)) {
      if (pendingWritePaths.has(path)) {
        const localContent = await this.local.readFile(path).catch(() => null);
        if (localContent !== null && localContent !== remoteContent && this.onConflict) {
          const winner = await this.onConflict({ path, localContent, remoteContent });
          if (winner === "remote") {
            this.queue = this.queue.filter(
              (m) => !(m.op === "write" && m.path === path),
            );
            await this.local.writeFile(path, remoteContent);
          }
        }
        continue;
      }
      await this.local.writeFile(path, remoteContent);
    }
    this.persistQueue();
  }

  async syncNow(): Promise<{ synced: number; remaining: number }> {
    if (this.syncing || !this.isOnlineFn() || this.queue.length === 0) {
      return { synced: 0, remaining: this.queue.length };
    }
    this.syncing = true;
    this.lastError = undefined;
    this.notifyStatus();
    let synced = 0;

    try {
      while (this.queue.length > 0) {
        if (!this.isOnlineFn()) break;
        const item = this.queue[0];
        if (item.op === "write") {
          await this.remote.writeFile(item.path, item.content);
        } else if (item.op === "mkdir") {
          await this.remote.mkdir(item.path);
        } else if (item.op === "rename") {
          await this.remote.rename(item.oldPath, item.newPath);
        } else if (item.op === "delete") {
          await this.remote.delete(item.path, { recursive: item.recursive });
        }
        this.queue.shift();
        synced += 1;
        this.persistQueue();
      }
    } catch (err) {
      this.lastError = err instanceof Error ? err.message : String(err);
    } finally {
      this.syncing = false;
      this.notifyStatus();
    }
    return { synced, remaining: this.queue.length };
  }

  async readFile(path: string): Promise<string> {
    const clean = normalizeProjectPath(path);
    try {
      return await this.local.readFile(clean);
    } catch (localErr) {
      if (this.isOnlineFn()) {
        const text = await this.remote.readFile(clean);
        await this.local.writeFile(clean, text);
        return text;
      }
      throw localErr;
    }
  }

  async writeFile(path: string, content: string): Promise<void> {
    const clean = normalizeProjectPath(path);
    const existed = (await this.local.stat(clean)) !== null;
    await this.local.writeFile(clean, content);
    this.emit({ kind: existed ? "update" : "create", path: clean });
    this.enqueueMutation({ op: "write", path: clean, content });
    if (this.isOnlineFn()) {
      void this.syncNow().catch(() => {});
    }
  }

  async stat(path: string): Promise<FileStat | null> {
    return this.local.stat(path);
  }

  async readdir(path: string): Promise<DirEntry[]> {
    return this.local.readdir(path);
  }

  async mkdir(path: string): Promise<void> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return;
    await this.local.mkdir(clean);
    this.emit({ kind: "create", path: clean });
    this.enqueueMutation({ op: "mkdir", path: clean });
    if (this.isOnlineFn()) {
      void this.syncNow().catch(() => {});
    }
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = normalizeProjectPath(oldPath);
    const to = normalizeProjectPath(newPath);
    await this.local.rename(from, to);
    this.emit({ kind: "rename", path: to, oldPath: from });
    this.enqueueMutation({ op: "rename", oldPath: from, newPath: to });
    if (this.isOnlineFn()) {
      void this.syncNow().catch(() => {});
    }
  }

  async delete(path: string, opts?: { recursive?: boolean }): Promise<void> {
    const clean = normalizeProjectPath(path);
    await this.local.delete(clean, opts);
    this.emit({ kind: "delete", path: clean });
    this.enqueueMutation({ op: "delete", path: clean, recursive: opts?.recursive });
    if (this.isOnlineFn()) {
      void this.syncNow().catch(() => {});
    }
  }

  async listFiles(): Promise<Record<string, string>> {
    return this.local.listFiles();
  }

  watch(listener: (event: FsChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async dispose(): Promise<void> {
    this.removeOnlineListener?.();
    this.removeOnlineListener = null;
    await this.local.dispose?.();
    await this.remote.dispose?.();
  }
}
