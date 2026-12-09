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

type FileRecord = { content: string; mtimeMs: number };

export class MemoryFileSystem implements FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities = {
    writable: true,
    offlineCapable: true,
    supportsDirectories: true,
    kind: "memory",
  };

  private readonly files = new Map<string, FileRecord>();
  private readonly dirs = new Map<string, number>();
  private readonly listeners = new Set<(ev: FsChangeEvent) => void>();

  constructor(
    initialFiles: Record<string, string> = {},
    opts?: { id?: string; label?: string; folders?: string[] },
  ) {
    this.id = opts?.id ?? "memory";
    this.label = opts?.label ?? "In-Memory Workspace";
    const now = Date.now();
    for (const folder of opts?.folders ?? []) {
      const clean = normalizeOptionalDirPath(folder);
      if (clean) this.ensureAncestors(clean, now);
    }
    for (const [rawPath, content] of Object.entries(initialFiles)) {
      const clean = normalizeProjectPath(rawPath);
      const parent = parentFolderPath(clean);
      if (parent) this.ensureAncestors(parent, now);
      this.files.set(clean, { content: String(content), mtimeMs: now });
    }
  }

  private ensureAncestors(dirPath: string, now = Date.now()) {
    const parts = dirPath.split("/").filter(Boolean);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!this.dirs.has(cur)) this.dirs.set(cur, now);
    }
  }

  private emit(ev: FsChangeEvent) {
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  async readFile(path: string): Promise<string> {
    const clean = normalizeProjectPath(path);
    const entry = this.files.get(clean);
    if (!entry) throw new Error(`File not found: ${clean}`);
    return entry.content;
  }

  async writeFile(path: string, content: string): Promise<void> {
    const clean = normalizeProjectPath(path);
    const now = Date.now();
    const existed = this.files.has(clean);
    const parent = parentFolderPath(clean);
    if (parent) this.ensureAncestors(parent, now);
    this.files.set(clean, { content: String(content), mtimeMs: now });
    this.emit({ kind: existed ? "update" : "create", path: clean });
  }

  async stat(path: string): Promise<FileStat | null> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) {
      return { kind: "directory", size: 0, mtimeMs: 0 };
    }
    const file = this.files.get(clean);
    if (file) {
      return {
        kind: "file",
        size: new TextEncoder().encode(file.content).byteLength,
        mtimeMs: file.mtimeMs,
      };
    }
    const dirMtime = this.dirs.get(clean);
    if (dirMtime !== undefined) {
      return { kind: "directory", size: 0, mtimeMs: dirMtime };
    }
    return null;
  }

  async readdir(path: string): Promise<DirEntry[]> {
    const dir = normalizeOptionalDirPath(path);
    if (dir && !this.dirs.has(dir)) {
      throw new Error(`Directory not found: ${dir}`);
    }
    const prefix = dir ? `${dir}/` : "";
    const out = new Map<string, DirEntry>();

    for (const d of this.dirs.keys()) {
      if (!d.startsWith(prefix)) continue;
      const rest = d.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      out.set(d, { name: rest, path: d, kind: "directory" });
    }
    for (const f of this.files.keys()) {
      if (!f.startsWith(prefix)) continue;
      const rest = f.slice(prefix.length);
      if (!rest || rest.includes("/")) continue;
      out.set(f, { name: rest, path: f, kind: "file" });
    }
    return [...out.values()].sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
    );
  }

  async mkdir(path: string): Promise<void> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return;
    if (this.files.has(clean)) {
      throw new Error(`Cannot create directory over existing file: ${clean}`);
    }
    const existed = this.dirs.has(clean);
    this.ensureAncestors(clean);
    if (!existed) this.emit({ kind: "create", path: clean });
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = normalizeProjectPath(oldPath);
    const to = normalizeProjectPath(newPath);
    if (from === to) return;
    const now = Date.now();

    if (this.files.has(from)) {
      const rec = this.files.get(from)!;
      const parent = parentFolderPath(to);
      if (parent) this.ensureAncestors(parent, now);
      this.files.delete(from);
      this.files.set(to, { ...rec, mtimeMs: now });
      this.emit({ kind: "rename", path: to, oldPath: from });
      return;
    }

    if (this.dirs.has(from)) {
      if (to === from || to.startsWith(`${from}/`)) {
        throw new Error(`Cannot move folder into itself: ${from} -> ${to}`);
      }
      const parent = parentFolderPath(to);
      if (parent) this.ensureAncestors(parent, now);
      const movedDirs: string[] = [];
      for (const d of this.dirs.keys()) {
        if (d === from || d.startsWith(`${from}/`)) movedDirs.push(d);
      }
      for (const d of movedDirs) {
        const nextDir = to + d.slice(from.length);
        this.dirs.delete(d);
        this.dirs.set(nextDir, now);
      }
      const movedFiles: Array<[string, FileRecord]> = [];
      for (const [f, rec] of this.files.entries()) {
        if (f.startsWith(`${from}/`)) movedFiles.push([f, rec]);
      }
      for (const [f, rec] of movedFiles) {
        const nextFile = to + f.slice(from.length);
        this.files.delete(f);
        this.files.set(nextFile, { ...rec, mtimeMs: now });
      }
      this.emit({ kind: "rename", path: to, oldPath: from });
      return;
    }

    throw new Error(`Path not found: ${from}`);
  }

  async delete(path: string, opts?: { recursive?: boolean }): Promise<void> {
    const clean = normalizeProjectPath(path);
    if (this.files.has(clean)) {
      this.files.delete(clean);
      this.emit({ kind: "delete", path: clean });
      return;
    }
    if (this.dirs.has(clean)) {
      const hasChildren =
        [...this.files.keys()].some((f) => f.startsWith(`${clean}/`)) ||
        [...this.dirs.keys()].some((d) => d.startsWith(`${clean}/`));
      if (hasChildren && !opts?.recursive) {
        throw new Error(`Directory not empty: ${clean}`);
      }
      for (const d of [...this.dirs.keys()]) {
        if (d === clean || d.startsWith(`${clean}/`)) this.dirs.delete(d);
      }
      for (const f of [...this.files.keys()]) {
        if (f.startsWith(`${clean}/`)) this.files.delete(f);
      }
      this.emit({ kind: "delete", path: clean });
      return;
    }
    throw new Error(`Path not found: ${clean}`);
  }

  async listFiles(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    for (const [k, v] of [...this.files.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      out[k] = v.content;
    }
    return out;
  }

  snapshot(): { files: Record<string, string>; folders: string[] } {
    const files: Record<string, string> = {};
    for (const [k, v] of [...this.files.entries()].sort(([a], [b]) =>
      a.localeCompare(b),
    )) {
      files[k] = v.content;
    }
    return { files, folders: [...this.dirs.keys()].sort() };
  }

  watch(listener: (event: FsChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
