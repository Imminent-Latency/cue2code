import { openDB, type IDBPDatabase } from "idb";
import {
  normalizeOptionalDirPath,
  normalizeProjectPath,
  parentFolderPath,
} from "./file-tree";
import type {
  DirEntry,
  FileStat,
  FileSystemCapabilities,
  FileSystemProvider,
  FsChangeEvent,
} from "./types";

type StoredEntry = {
  path: string;
  kind: "file" | "directory";
  content?: string;
  mtimeMs: number;
};

const STORE_NAME = "entries";

export class OpfsFileSystem implements FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities = {
    writable: true,
    offlineCapable: true,
    supportsDirectories: true,
    kind: "opfs",
  };

  private readonly namespace: string;
  private readonly listeners = new Set<(ev: FsChangeEvent) => void>();
  private dbPromise: Promise<IDBPDatabase> | null = null;
  private opfsRootPromise: Promise<FileSystemDirectoryHandle | null> | null = null;

  constructor(namespace = "cue2code-workspace", opts?: { label?: string }) {
    this.namespace = namespace.replace(/[^A-Za-z0-9._-]/g, "_") || "default";
    this.id = `opfs:${this.namespace}`;
    this.label = opts?.label ?? "Offline Browser Storage";
  }

  private emit(ev: FsChangeEvent) {
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  private async getDb(): Promise<IDBPDatabase> {
    if (!this.dbPromise) {
      this.dbPromise = openDB(`cue2code-vfs-${this.namespace}`, 1, {
        upgrade(db) {
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME, { keyPath: "path" });
          }
        },
      });
    }
    return this.dbPromise;
  }

  private async getOpfsNamespaceDir(): Promise<FileSystemDirectoryHandle | null> {
    if (this.opfsRootPromise) return this.opfsRootPromise;
    this.opfsRootPromise = (async () => {
      if (
        typeof navigator === "undefined" ||
        !navigator.storage ||
        typeof navigator.storage.getDirectory !== "function"
      ) {
        return null;
      }
      try {
        const root = await navigator.storage.getDirectory();
        return await root.getDirectoryHandle(`cue2code-${this.namespace}`, {
          create: true,
        });
      } catch {
        return null;
      }
    })();
    return this.opfsRootPromise;
  }

  private async mirrorWriteToOpfs(path: string, content: string): Promise<void> {
    const root = await this.getOpfsNamespaceDir();
    if (!root) return;
    try {
      const parts = path.split("/");
      const fileName = parts.pop()!;
      let dir = root;
      for (const seg of parts) {
        dir = await dir.getDirectoryHandle(seg, { create: true });
      }
      const handle = await dir.getFileHandle(fileName, { create: true });
      const writable = await handle.createWritable();
      await writable.write(content);
      await writable.close();
    } catch {
      /* IndexedDB mirror stays authoritative if OPFS handle fails. */
    }
  }

  private async mirrorDeleteFromOpfs(path: string, recursive = false): Promise<void> {
    const root = await this.getOpfsNamespaceDir();
    if (!root) return;
    try {
      const parts = path.split("/");
      const name = parts.pop()!;
      let dir = root;
      for (const seg of parts) {
        dir = await dir.getDirectoryHandle(seg);
      }
      await dir.removeEntry(name, { recursive });
    } catch {
      /* Ignore missing OPFS entry. */
    }
  }

  private async ensureAncestors(db: IDBPDatabase, dirPath: string, now: number) {
    const parts = dirPath.split("/").filter(Boolean);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      const existing = (await db.get(STORE_NAME, cur)) as StoredEntry | undefined;
      if (!existing) {
        await db.put(STORE_NAME, { path: cur, kind: "directory", mtimeMs: now });
      }
    }
  }

  async readFile(path: string): Promise<string> {
    const clean = normalizeProjectPath(path);
    const db = await this.getDb();
    const rec = (await db.get(STORE_NAME, clean)) as StoredEntry | undefined;
    if (rec && rec.kind === "file") return rec.content ?? "";
    throw new Error(`File not found: ${clean}`);
  }

  async writeFile(path: string, content: string): Promise<void> {
    const clean = normalizeProjectPath(path);
    const db = await this.getDb();
    const now = Date.now();
    const existing = (await db.get(STORE_NAME, clean)) as StoredEntry | undefined;
    const parent = parentFolderPath(clean);
    if (parent) await this.ensureAncestors(db, parent, now);
    await db.put(STORE_NAME, {
      path: clean,
      kind: "file",
      content: String(content),
      mtimeMs: now,
    });
    await this.mirrorWriteToOpfs(clean, String(content));
    this.emit({ kind: existing ? "update" : "create", path: clean });
  }

  async stat(path: string): Promise<FileStat | null> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return { kind: "directory", size: 0, mtimeMs: 0 };
    const db = await this.getDb();
    const rec = (await db.get(STORE_NAME, clean)) as StoredEntry | undefined;
    if (!rec) return null;
    if (rec.kind === "directory") {
      return { kind: "directory", size: 0, mtimeMs: rec.mtimeMs };
    }
    return {
      kind: "file",
      size: new TextEncoder().encode(rec.content ?? "").byteLength,
      mtimeMs: rec.mtimeMs,
    };
  }

  async readdir(path: string): Promise<DirEntry[]> {
    const dir = normalizeOptionalDirPath(path);
    const db = await this.getDb();
    const all = (await db.getAll(STORE_NAME)) as StoredEntry[];
    if (dir && !all.some((e) => e.path === dir && e.kind === "directory")) {
      throw new Error(`Directory not found: ${dir}`);
    }
    const prefix = dir ? `${dir}/` : "";
    const out: DirEntry[] = [];
    for (const item of all) {
      if (!item.path.startsWith(prefix)) continue;
      const rest = item.path.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      out.push({ name: rest, path: item.path, kind: item.kind });
    }
    return out.sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
    );
  }

  async mkdir(path: string): Promise<void> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return;
    const db = await this.getDb();
    const existing = (await db.get(STORE_NAME, clean)) as StoredEntry | undefined;
    if (existing?.kind === "file") {
      throw new Error(`Cannot create directory over existing file: ${clean}`);
    }
    const now = Date.now();
    await this.ensureAncestors(db, clean, now);
    if (!existing) this.emit({ kind: "create", path: clean });
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = normalizeProjectPath(oldPath);
    const to = normalizeProjectPath(newPath);
    if (from === to) return;
    const db = await this.getDb();
    const all = (await db.getAll(STORE_NAME)) as StoredEntry[];
    const source = all.find((e) => e.path === from);
    if (!source) throw new Error(`Path not found: ${from}`);

    const now = Date.now();
    const parent = parentFolderPath(to);
    if (parent) await this.ensureAncestors(db, parent, now);

    if (source.kind === "file") {
      await db.delete(STORE_NAME, from);
      await db.put(STORE_NAME, { ...source, path: to, mtimeMs: now });
      await this.mirrorDeleteFromOpfs(from);
      await this.mirrorWriteToOpfs(to, source.content ?? "");
      this.emit({ kind: "rename", path: to, oldPath: from });
      return;
    }

    if (to === from || to.startsWith(`${from}/`)) {
      throw new Error(`Cannot move folder into itself: ${from} -> ${to}`);
    }
    for (const item of all) {
      if (item.path === from || item.path.startsWith(`${from}/`)) {
        const nextPath = to + item.path.slice(from.length);
        await db.delete(STORE_NAME, item.path);
        await db.put(STORE_NAME, { ...item, path: nextPath, mtimeMs: now });
        if (item.kind === "file") {
          await this.mirrorWriteToOpfs(nextPath, item.content ?? "");
        }
      }
    }
    await this.mirrorDeleteFromOpfs(from, true);
    this.emit({ kind: "rename", path: to, oldPath: from });
  }

  async delete(path: string, opts?: { recursive?: boolean }): Promise<void> {
    const clean = normalizeProjectPath(path);
    const db = await this.getDb();
    const all = (await db.getAll(STORE_NAME)) as StoredEntry[];
    const target = all.find((e) => e.path === clean);
    if (!target) throw new Error(`Path not found: ${clean}`);
    if (target.kind === "directory") {
      const children = all.filter((e) => e.path.startsWith(`${clean}/`));
      if (children.length > 0 && !opts?.recursive) {
        throw new Error(`Directory not empty: ${clean}`);
      }
      for (const child of children) {
        await db.delete(STORE_NAME, child.path);
      }
    }
    await db.delete(STORE_NAME, clean);
    await this.mirrorDeleteFromOpfs(clean, Boolean(opts?.recursive));
    this.emit({ kind: "delete", path: clean });
  }

  async listFiles(): Promise<Record<string, string>> {
    const db = await this.getDb();
    const all = (await db.getAll(STORE_NAME)) as StoredEntry[];
    const out: Record<string, string> = {};
    for (const entry of all.sort((a, b) => a.path.localeCompare(b.path))) {
      if (entry.kind === "file") out[entry.path] = entry.content ?? "";
    }
    return out;
  }

  watch(listener: (event: FsChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  async dispose(): Promise<void> {
    if (this.dbPromise) {
      const db = await this.dbPromise.catch(() => null);
      db?.close();
      this.dbPromise = null;
    }
  }
}

export function createOpfsFileSystem(
  namespace = "cue2code-workspace",
  opts?: { label?: string },
): OpfsFileSystem {
  return new OpfsFileSystem(namespace, opts);
}
