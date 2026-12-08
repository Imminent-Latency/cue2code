import { AsyncLocalStorage } from "node:async_hooks";
import { openNodeSqlite, type NodeSqliteAdapter } from "./node-sqlite";
import type { DatabaseKind, SqlDatabase, StorageProvider } from "./types";

const storageContext = new AsyncLocalStorage<StorageProvider>();
let defaultProvider: StorageProvider | null = null;

/** Runs `fn` with a request- or tenant-scoped `StorageProvider` bound via `AsyncLocalStorage`. */
export function withStorageProvider<T>(
  provider: StorageProvider,
  fn: () => T,
): T {
  return storageContext.run(provider, fn);
}

/** Returns the active scoped `StorageProvider`, or the configured default provider if any. */
export function getStorageProvider(): StorageProvider | undefined {
  return storageContext.getStore() ?? defaultProvider ?? undefined;
}

export function setDefaultStorageProvider(
  provider: StorageProvider | null,
): void {
  defaultProvider = provider;
}

export function requireStorageProvider(): StorageProvider {
  const provider = getStorageProvider();
  if (!provider) {
    throw new Error("No StorageProvider is configured in the current context.");
  }
  return provider;
}

/** Creates a local `node:sqlite` `StorageProvider` caching open connections per `(kind, path)`. */
export function createLocalSqliteStorageProvider(
  resolver: (kind: DatabaseKind) => string,
  options?: { scopeId?: string },
): StorageProvider {
  const open = new Map<string, NodeSqliteAdapter>();

  return {
    scopeId: options?.scopeId,
    async openDatabase(kind: DatabaseKind): Promise<SqlDatabase> {
      const filename = resolver(kind);
      const key = `${kind}:${filename}`;
      let db = open.get(key);
      if (!db || db.isClosed) {
        db = openNodeSqlite(filename);
        open.set(key, db);
      }
      return db;
    },
    async closeScope(scopeId: string): Promise<void> {
      if (options?.scopeId && scopeId !== options.scopeId) return;
      for (const db of open.values()) {
        await db.close();
      }
      open.clear();
    },
  };
}
