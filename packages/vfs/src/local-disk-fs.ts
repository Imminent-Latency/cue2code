import {
  normalizeOptionalDirPath,
  normalizeProjectPath,
} from "./file-tree";
import type {
  DirEntry,
  FileStat,
  FileSystemCapabilities,
  FileSystemProvider,
  FsChangeEvent,
} from "./types";

/**
 * Browser File System Access API (`showDirectoryPicker`) adapter.
 * Enables zero-install local folder editing inside Chromium tabs and PWAs.
 */
export class LocalDiskFileSystem implements FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities = {
    writable: true,
    offlineCapable: true,
    supportsDirectories: true,
    kind: "local-disk",
  };

  private readonly root: FileSystemDirectoryHandle;
  private readonly listeners = new Set<(ev: FsChangeEvent) => void>();

  constructor(root: FileSystemDirectoryHandle, opts?: { id?: string; label?: string }) {
    this.root = root;
    this.id = opts?.id ?? `local-disk:${root.name}`;
    this.label = opts?.label ?? root.name;
  }

  private emit(ev: FsChangeEvent) {
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  private async resolveDir(
    dirPath: string,
    create = false,
  ): Promise<FileSystemDirectoryHandle> {
    const clean = normalizeOptionalDirPath(dirPath);
    let cur = this.root;
    if (!clean) return cur;
    for (const seg of clean.split("/")) {
      cur = await cur.getDirectoryHandle(seg, { create });
    }
    return cur;
  }

  private async resolveParent(
    path: string,
    createDirs = false,
  ): Promise<{ dir: FileSystemDirectoryHandle; name: string; clean: string }> {
    const clean = normalizeProjectPath(path);
    const parts = clean.split("/");
    const name = parts.pop()!;
    let dir = this.root;
    for (const seg of parts) {
      dir = await dir.getDirectoryHandle(seg, { create: createDirs });
    }
    return { dir, name, clean };
  }

  async readFile(path: string): Promise<string> {
    const { dir, name } = await this.resolveParent(path);
    const fh = await dir.getFileHandle(name);
    const file = await fh.getFile();
    return await file.text();
  }

  async writeFile(path: string, content: string): Promise<void> {
    const existed = (await this.stat(path)) !== null;
    const { dir, name, clean } = await this.resolveParent(path, true);
    const fh = await dir.getFileHandle(name, { create: true });
    const writable = await fh.createWritable();
    await writable.write(content);
    await writable.close();
    this.emit({ kind: existed ? "update" : "create", path: clean });
  }

  async stat(path: string): Promise<FileStat | null> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return { kind: "directory", size: 0, mtimeMs: 0 };
    let dir: FileSystemDirectoryHandle;
    let name: string;
    try {
      ({ dir, name } = await this.resolveParent(clean));
    } catch {
      return null;
    }
    try {
      const fh = await dir.getFileHandle(name);
      const file = await fh.getFile();
      return { kind: "file", size: file.size, mtimeMs: file.lastModified };
    } catch {
      try {
        await dir.getDirectoryHandle(name);
        return { kind: "directory", size: 0, mtimeMs: 0 };
      } catch {
        return null;
      }
    }
  }

  async readdir(path: string): Promise<DirEntry[]> {
    const dir = await this.resolveDir(path);
    const prefix = normalizeOptionalDirPath(path);
    const out: DirEntry[] = [];
    const entriesFn = (dir as any).entries;
    if (typeof entriesFn === "function") {
      for await (const [name, handle] of entriesFn.call(dir)) {
        if (name.startsWith(".git")) continue;
        const entryPath = prefix ? `${prefix}/${name}` : name;
        out.push({
          name,
          path: entryPath,
          kind: handle.kind === "directory" ? "directory" : "file",
        });
      }
    }
    return out.sort((a, b) =>
      a.kind === b.kind ? a.name.localeCompare(b.name) : a.kind === "directory" ? -1 : 1,
    );
  }

  async mkdir(path: string): Promise<void> {
    const clean = normalizeOptionalDirPath(path);
    if (!clean) return;
    await this.resolveDir(clean, true);
    this.emit({ kind: "create", path: clean });
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = normalizeProjectPath(oldPath);
    const to = normalizeProjectPath(newPath);
    if (from === to) return;
    const info = await this.stat(from);
    if (!info) throw new Error(`Path not found: ${from}`);
    if (info.kind === "file") {
      const text = await this.readFile(from);
      await this.writeFile(to, text);
      await this.delete(from);
    } else {
      await this.mkdir(to);
      const copyDir = async (srcDir: string, dstDir: string) => {
        for (const entry of await this.readdir(srcDir)) {
          const target = `${dstDir}/${entry.name}`;
          if (entry.kind === "directory") {
            await this.mkdir(target);
            await copyDir(entry.path, target);
          } else {
            await this.writeFile(target, await this.readFile(entry.path));
          }
        }
      };
      await copyDir(from, to);
      await this.delete(from, { recursive: true });
    }
    this.emit({ kind: "rename", path: to, oldPath: from });
  }

  async delete(path: string, opts?: { recursive?: boolean }): Promise<void> {
    const { dir, name, clean } = await this.resolveParent(path);
    await dir.removeEntry(name, { recursive: Boolean(opts?.recursive) });
    this.emit({ kind: "delete", path: clean });
  }

  async listFiles(): Promise<Record<string, string>> {
    const out: Record<string, string> = {};
    const walk = async (dirPath: string) => {
      for (const entry of await this.readdir(dirPath)) {
        if (entry.kind === "directory") {
          await walk(entry.path);
        } else {
          out[entry.path] = await this.readFile(entry.path);
        }
      }
    };
    await walk("");
    return out;
  }

  watch(listener: (event: FsChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}

export async function openLocalDirectoryPicker(opts?: {
  mode?: "read" | "readwrite";
}): Promise<LocalDiskFileSystem> {
  const picker = (globalThis as any).showDirectoryPicker;
  if (typeof picker !== "function") {
    throw new Error(
      "File System Access API (showDirectoryPicker) is unavailable in this browser.",
    );
  }
  const handle = (await picker({
    mode: opts?.mode ?? "readwrite",
  })) as FileSystemDirectoryHandle;
  return new LocalDiskFileSystem(handle);
}

export type RestFileSystemTransport = {
  id?: string;
  label?: string;
  listFiles(): Promise<Record<string, string>>;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  mkdir(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  delete(path: string, opts?: { recursive?: boolean }): Promise<void>;
};

export class RestFileSystem implements FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities = {
    writable: true,
    offlineCapable: false,
    supportsDirectories: true,
    kind: "remote",
  };

  private readonly transport: RestFileSystemTransport;
  private readonly listeners = new Set<(ev: FsChangeEvent) => void>();

  constructor(transport: RestFileSystemTransport) {
    this.transport = transport;
    this.id = transport.id ?? "rest-fs";
    this.label = transport.label ?? "Remote Disk Workspace";
  }

  private emit(ev: FsChangeEvent) {
    for (const listener of this.listeners) {
      listener(ev);
    }
  }

  async readFile(path: string): Promise<string> {
    return this.transport.readFile(normalizeProjectPath(path));
  }

  async writeFile(path: string, content: string): Promise<void> {
    const clean = normalizeProjectPath(path);
    await this.transport.writeFile(clean, content);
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
    await this.transport.mkdir(clean);
    this.emit({ kind: "create", path: clean });
  }

  async rename(oldPath: string, newPath: string): Promise<void> {
    const from = normalizeProjectPath(oldPath);
    const to = normalizeProjectPath(newPath);
    await this.transport.rename(from, to);
    this.emit({ kind: "rename", path: to, oldPath: from });
  }

  async delete(path: string, opts?: { recursive?: boolean }): Promise<void> {
    const clean = normalizeProjectPath(path);
    await this.transport.delete(clean, opts);
    this.emit({ kind: "delete", path: clean });
  }

  async listFiles(): Promise<Record<string, string>> {
    return this.transport.listFiles();
  }

  watch(listener: (event: FsChangeEvent) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
}
