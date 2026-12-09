export type FileStat = {
  kind: "file" | "directory";
  size: number;
  mtimeMs: number;
};

export type DirEntry = {
  name: string;
  path: string;
  kind: "file" | "directory";
};

export type FsChangeEvent = {
  kind: "create" | "update" | "delete" | "rename";
  path: string;
  oldPath?: string;
};

export type FileSystemCapabilities = {
  writable: boolean;
  offlineCapable: boolean;
  supportsDirectories: boolean;
  kind: "memory" | "opfs" | "local-disk" | "remote" | "hybrid";
};

export interface FileSystemProvider {
  readonly id: string;
  readonly label: string;
  readonly capabilities: FileSystemCapabilities;
  readFile(path: string): Promise<string>;
  writeFile(path: string, content: string): Promise<void>;
  stat(path: string): Promise<FileStat | null>;
  readdir(path: string): Promise<DirEntry[]>;
  mkdir(path: string): Promise<void>;
  rename(oldPath: string, newPath: string): Promise<void>;
  delete(path: string, opts?: { recursive?: boolean }): Promise<void>;
  listFiles(): Promise<Record<string, string>>;
  watch(listener: (event: FsChangeEvent) => void): () => void;
  dispose?(): void | Promise<void>;
}

export interface StorageAdapter {
  get(key: string): string | null;
  set(key: string, value: string): void;
  remove(key: string): void;
}

export class MemoryStorageAdapter implements StorageAdapter {
  private readonly store = new Map<string, string>();

  constructor(initial?: Record<string, string>) {
    if (initial) {
      for (const [k, v] of Object.entries(initial)) {
        this.store.set(k, v);
      }
    }
  }

  get(key: string): string | null {
    return this.store.get(key) ?? null;
  }

  set(key: string, value: string): void {
    this.store.set(key, value);
  }

  remove(key: string): void {
    this.store.delete(key);
  }
}

export class BrowserLocalStorageAdapter implements StorageAdapter {
  get(key: string): string | null {
    if (typeof window === "undefined") return null;
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  }

  set(key: string, value: string): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      /* Ignore storage quota or private-mode restrictions. */
    }
  }

  remove(key: string): void {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.removeItem(key);
    } catch {
      /* Ignore storage access restrictions. */
    }
  }
}

export function createDefaultStorageAdapter(): StorageAdapter {
  return typeof window !== "undefined"
    ? new BrowserLocalStorageAdapter()
    : new MemoryStorageAdapter();
}
