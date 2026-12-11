export type SqlValue = string | number | bigint | Uint8Array | null;

export type SqlStatement = {
  sql: string;
  args?: readonly SqlValue[];
};

export type SqlRunResult = {
  changes: number;
  lastInsertRowid?: number | bigint;
};

export type SqlTransactionMode = "read" | "write";

/** Async SQL execution boundary shared by top-level databases and active transactions. */
export interface SqlExecutor {
  get<T = Record<string, unknown>>(
    sql: string,
    args?: readonly SqlValue[],
  ): Promise<T | undefined>;
  all<T = Record<string, unknown>>(
    sql: string,
    args?: readonly SqlValue[],
  ): Promise<T[]>;
  run(sql: string, args?: readonly SqlValue[]): Promise<SqlRunResult>;
  exec(sql: string): Promise<void>;
  batch(statements: readonly SqlStatement[]): Promise<SqlRunResult[]>;
}

/** Pluggable SQLite-dialect database connection supporting reentrant transactions. */
export interface SqlDatabase extends SqlExecutor {
  readonly dialect: "sqlite";
  readonly isLocal: boolean;
  readonly location?: string;
  transaction<T>(
    fn: (tx: SqlExecutor) => Promise<T>,
    mode?: SqlTransactionMode,
  ): Promise<T>;
  close(): Promise<void>;
}

export type DatabaseKind =
  | "practice"
  | "sandbox"
  | "diagnostics"
  | "sandbox-diagnostics"
  | "aoc"
  | "sandbox-aoc";

/** Resolves scoped database instances (local profile files or remote tenant connections). */
export interface StorageProvider {
  readonly scopeId?: string;
  /** Set false for learner databases that should start without the bundled notes or preferences. */
  readonly includeBundledLearnerData?: boolean;
  hasDatabase?(kind: DatabaseKind): Promise<boolean>;
  openDatabase(kind: DatabaseKind): Promise<SqlDatabase>;
  closeScope?(scopeId: string): Promise<void>;
}
