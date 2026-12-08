import { AsyncLocalStorage } from "node:async_hooks";
import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import type {
  SqlDatabase,
  SqlExecutor,
  SqlRunResult,
  SqlStatement,
  SqlTransactionMode,
  SqlValue,
} from "./types";

export type NodeSqliteOptions = {
  readOnly?: boolean;
  busyTimeoutMs?: number;
  wal?: boolean;
  foreignKeys?: boolean;
  fileMode?: number;
  dirMode?: number;
};

const activeTxStorage = new AsyncLocalStorage<
  Map<NodeSqliteAdapter, { mode: SqlTransactionMode }>
>();

function toInputArgs(args?: readonly SqlValue[]): SQLInputValue[] {
  if (!args || args.length === 0) return [];
  return args as SQLInputValue[];
}

function cloneRow<T>(row: Record<string, unknown>): T {
  return { ...row } as T;
}

/** Local `node:sqlite` implementation of `SqlDatabase` with serialized async transactions. */
export class NodeSqliteAdapter implements SqlDatabase {
  readonly dialect = "sqlite" as const;
  readonly isLocal = true;
  readonly location: string;

  private readonly raw: DatabaseSync;
  private lockTail: Promise<void> = Promise.resolve();
  private spSeq = 0;
  private closed = false;

  constructor(filename: string, options: NodeSqliteOptions = {}) {
    this.location = filename;
    const readOnly = Boolean(options.readOnly);
    if (filename !== ":memory:" && !readOnly) {
      mkdirSync(path.dirname(filename), {
        recursive: true,
        mode: options.dirMode ?? 0o700,
      });
    }
    this.raw = readOnly
      ? new DatabaseSync(filename, { readOnly: true })
      : new DatabaseSync(filename);
    if (filename !== ":memory:" && !readOnly) {
      chmodSync(filename, options.fileMode ?? 0o600);
    }
    if (!readOnly) {
      if ((options.wal ?? true) && filename !== ":memory:") {
        this.raw.exec("PRAGMA journal_mode=WAL;");
      }
      const busyTimeoutMs = Math.trunc(options.busyTimeoutMs ?? 5000);
      if (busyTimeoutMs > 0) {
        this.raw.exec(`PRAGMA busy_timeout=${busyTimeoutMs};`);
      }
    }
    if (options.foreignKeys ?? true) {
      this.raw.exec("PRAGMA foreign_keys=ON;");
    }
  }

  get isClosed(): boolean {
    return this.closed;
  }

  private assertOpen(): void {
    if (this.closed) {
      throw new Error("Database connection is closed.");
    }
  }

  private activeTx(): { mode: SqlTransactionMode } | undefined {
    return activeTxStorage.getStore()?.get(this);
  }

  private async withLock<T>(fn: () => Promise<T>): Promise<T> {
    const prev = this.lockTail;
    let release!: () => void;
    this.lockTail = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      return await fn();
    } finally {
      release();
    }
  }

  private rawGet<T>(sql: string, args?: readonly SqlValue[]): T | undefined {
    this.assertOpen();
    const row = this.raw
      .prepare(sql)
      .get(...toInputArgs(args)) as Record<string, unknown> | undefined;
    return row === undefined ? undefined : cloneRow<T>(row);
  }

  private rawAll<T>(sql: string, args?: readonly SqlValue[]): T[] {
    this.assertOpen();
    const rows = this.raw
      .prepare(sql)
      .all(...toInputArgs(args)) as Record<string, unknown>[];
    return rows.map((row) => cloneRow<T>(row));
  }

  private rawRun(sql: string, args?: readonly SqlValue[]): SqlRunResult {
    this.assertOpen();
    const res = this.raw.prepare(sql).run(...toInputArgs(args));
    return {
      changes: Number(res.changes),
      lastInsertRowid: res.lastInsertRowid,
    };
  }

  private rawExec(sql: string): void {
    this.assertOpen();
    this.raw.exec(sql);
  }

  private rawBatch(statements: readonly SqlStatement[]): SqlRunResult[] {
    this.assertOpen();
    if (statements.length === 0) return [];
    const results: SqlRunResult[] = [];
    if (this.activeTx()) {
      const sp = `sp_b_${++this.spSeq}`;
      this.raw.exec(`SAVEPOINT ${sp}`);
      try {
        for (const stmt of statements) {
          results.push(this.rawRun(stmt.sql, stmt.args));
        }
        this.raw.exec(`RELEASE SAVEPOINT ${sp}`);
        return results;
      } catch (err) {
        try {
          this.raw.exec(`ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp}`);
        } catch {
          /* Ignore rollback cleanup failures. */
        }
        throw err;
      }
    }

    this.raw.exec("BEGIN IMMEDIATE");
    try {
      for (const stmt of statements) {
        results.push(this.rawRun(stmt.sql, stmt.args));
      }
      this.raw.exec("COMMIT");
      return results;
    } catch (err) {
      try {
        this.raw.exec("ROLLBACK");
      } catch {
        /* Ignore rollback cleanup failures. */
      }
      throw err;
    }
  }

  private createTxExecutor(isEnded: () => boolean): SqlExecutor {
    const ensureActive = () => {
      this.assertOpen();
      if (isEnded()) {
        throw new Error("Transaction has already ended.");
      }
    };
    return {
      get: async <T = Record<string, unknown>>(
        sql: string,
        args?: readonly SqlValue[],
      ) => {
        ensureActive();
        return this.rawGet<T>(sql, args);
      },
      all: async <T = Record<string, unknown>>(
        sql: string,
        args?: readonly SqlValue[],
      ) => {
        ensureActive();
        return this.rawAll<T>(sql, args);
      },
      run: async (sql: string, args?: readonly SqlValue[]) => {
        ensureActive();
        return this.rawRun(sql, args);
      },
      exec: async (sql: string) => {
        ensureActive();
        this.rawExec(sql);
      },
      batch: async (statements: readonly SqlStatement[]) => {
        ensureActive();
        return this.rawBatch(statements);
      },
    };
  }

  async get<T = Record<string, unknown>>(
    sql: string,
    args?: readonly SqlValue[],
  ): Promise<T | undefined> {
    if (this.activeTx()) return this.rawGet<T>(sql, args);
    return this.withLock(async () => this.rawGet<T>(sql, args));
  }

  async all<T = Record<string, unknown>>(
    sql: string,
    args?: readonly SqlValue[],
  ): Promise<T[]> {
    if (this.activeTx()) return this.rawAll<T>(sql, args);
    return this.withLock(async () => this.rawAll<T>(sql, args));
  }

  async run(sql: string, args?: readonly SqlValue[]): Promise<SqlRunResult> {
    if (this.activeTx()) return this.rawRun(sql, args);
    return this.withLock(async () => this.rawRun(sql, args));
  }

  async exec(sql: string): Promise<void> {
    if (this.activeTx()) {
      this.rawExec(sql);
      return;
    }
    await this.withLock(async () => {
      this.rawExec(sql);
    });
  }

  async batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]> {
    if (this.activeTx()) return this.rawBatch(statements);
    return this.withLock(async () => this.rawBatch(statements));
  }

  async transaction<T>(
    fn: (tx: SqlExecutor) => Promise<T>,
    mode: SqlTransactionMode = "write",
  ): Promise<T> {
    const active = this.activeTx();
    if (active) {
      if (active.mode === "read" && mode === "write") {
        throw new Error(
          "Cannot start a write transaction inside a read transaction.",
        );
      }
      this.assertOpen();
      const sp = `sp_${++this.spSeq}`;
      let ended = false;
      const tx = this.createTxExecutor(() => ended);
      this.raw.exec(`SAVEPOINT ${sp}`);
      try {
        const result = await fn(tx);
        this.raw.exec(`RELEASE SAVEPOINT ${sp}`);
        return result;
      } catch (err) {
        try {
          this.raw.exec(`ROLLBACK TO SAVEPOINT ${sp}; RELEASE SAVEPOINT ${sp}`);
        } catch {
          /* Ignore rollback cleanup failures. */
        }
        throw err;
      } finally {
        ended = true;
      }
    }

    return this.withLock(async () => {
      this.assertOpen();
      let ended = false;
      const tx = this.createTxExecutor(() => ended);
      this.raw.exec(mode === "read" ? "BEGIN DEFERRED" : "BEGIN IMMEDIATE");
      const nextMap = new Map(activeTxStorage.getStore());
      nextMap.set(this, { mode });
      return activeTxStorage.run(nextMap, async () => {
        try {
          const result = await fn(tx);
          this.raw.exec("COMMIT");
          return result;
        } catch (err) {
          try {
            this.raw.exec("ROLLBACK");
          } catch {
            /* Ignore rollback cleanup failures. */
          }
          throw err;
        } finally {
          ended = true;
        }
      });
    });
  }

  async close(): Promise<void> {
    await this.withLock(async () => {
      if (this.closed) return;
      this.closed = true;
      this.raw.close();
    });
  }
}

export function openNodeSqlite(
  filename: string,
  options?: NodeSqliteOptions,
): NodeSqliteAdapter {
  return new NodeSqliteAdapter(filename, options);
}
