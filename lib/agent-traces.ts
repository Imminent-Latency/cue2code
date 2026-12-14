import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, randomUUID } from "node:crypto";
import path from "node:path";
import {
  getStorageProvider,
  openNodeSqlite,
  type SqlDatabase,
  type SqlExecutor,
} from "./db";
import { c2cEnv } from "./env.mjs";
import { getPlatformContext } from "./platform/context";
import { stripVerbatimProblemContentDeep } from "./problem-content";
import {
  normalizeSafeError,
  redact,
  redactStringPatterns,
  registerProcessSecrets,
  withSecretRedactionScope,
} from "./secret-redaction";
import { scrubIncidentalPii, scrubPortableArchivePii } from "./boundary-pii";
export {
  normalizeSafeError,
  redact,
  redactStringPatterns,
  registerProcessSecrets,
  scrubIncidentalPii,
  scrubPortableArchivePii,
  withSecretRedactionScope,
};
import {
  activeProfileId,
  diagnosticsFileFor,
  sandboxMode,
} from "./practice-storage.mjs";
import type {
  TraceRun,
  TraceStatus,
  TraceDetail,
  WorkflowFamilySummary,
  UsageSummary,
  UsageTotals,
  UsageBucket,
  AgentModelUsageBucket,
  UsageWindowKey,
} from "./agent-trace-types";

const featureLabels: Record<string, string> = {
  "background-solving": "Background analysis while solving",
  "pre-intake": "Prepare review during intake",
  reflection: "Reflection chat",
  "java-help": "Promptbook",
  coaching: "Focused coaching",
  evaluation: "Assessment feedback",
  planning: "Next-problem planner",
  other: "Connection & checks",
};
const stageLabels: Record<string, string> = {
  "chunk-analysis": "Solving chunk analyzer",
  "question-generation": "Question planner",
  "question-analysis": "Evidence analyst",
  "question-judgment": "Evidence & coverage judge",
  "coach-reply": "Coach reply",
  "java-help-reply": "Promptbook answer",
  "evaluation-reply": "Assessment debrief",
  "rating-attribution": "Rating attribution",
  "planner-selection": "Problem selector",
  audit: "Verification audit",
  "doc-search": "Documentation search",
  "other-model": "Other model call",
};
const containerKinds = new Set(["workflow", "question-review"]);
function classifyUsage(
  role: string,
  kind: string,
  rootRole: string,
  rootKind: string,
) {
  let feature = "other";
  if (
    rootRole === "solving analysis" ||
    role === "solving analysis" ||
    kind === "solving-analysis" ||
    rootKind === "solving-analysis"
  )
    feature = "background-solving";
  else if (rootRole === "prepare") feature = "pre-intake";
  else if (rootRole === "reflect" || role === "reflection coach")
    feature = "reflection";
  else if (rootRole === "coach" || role === "coach") feature = "coaching";
  else if (
    rootRole === "rating attribution" ||
    rootRole === "evaluate" ||
    rootRole === "debrief" ||
    role === "evaluator"
  )
    feature = "evaluation";
  else if (
    rootRole === "problem prescription" ||
    rootRole === "prescription" ||
    role === "planner"
  )
    feature = "planning";
  else if (rootRole === "java help" || role === "java reference")
    feature = "java-help";

  let stage = "other-model";
  if (kind === "solving-analysis") stage = "chunk-analysis";
  else if (kind === "question-generation") stage = "question-generation";
  else if (kind === "question-analysis") stage = "question-analysis";
  else if (kind === "question-judgment") stage = "question-judgment";
  else if (kind === "rating-attribution") stage = "rating-attribution";
  else if (kind === "evaluation-reply") stage = "evaluation-reply";
  else if (kind === "reference-help") stage = "java-help-reply";
  else if (kind === "audit") stage = "audit";
  else if (kind === "research") stage = "doc-search";
  else if (kind === "model") {
    if (role === "reflection coach" || role === "coach") stage = "coach-reply";
    else if (role === "java reference") stage = "java-help-reply";
    else if (role === "evaluator") stage = "evaluation-reply";
    else if (role === "planner") stage = "planner-selection";
  }
  return { feature, stage };
}
function agentIdForUsage(feature: string, stage: string): string | null {
  if (stage === "audit") return "auditor";
  if (
    feature === "reflection" ||
    feature === "pre-intake" ||
    feature === "background-solving"
  )
    return "coach";
  if (feature === "coaching") return "focused";
  if (feature === "java-help") return "reference";
  if (feature === "evaluation") return "evaluator";
  if (feature === "planning") return "planner";
  return null;
}
export function hasKnownUsage(usage: unknown): boolean {
  if (!usage || typeof usage !== "object" || Array.isArray(usage)) return false;
  const u = usage as Record<string, unknown>;
  for (const key of [
    "inputTokens",
    "input_tokens",
    "outputTokens",
    "output_tokens",
    "totalTokens",
    "total_tokens",
    "cachedReadTokens",
    "cachedWriteTokens",
    "thoughtTokens",
  ]) {
    if (typeof u[key] === "number" && Number.isFinite(u[key])) return true;
  }
  return false;
}

export function extractTraceUsageTokens(
  usage: Record<string, any> | null | undefined,
): {
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
} {
  const num = (v: unknown) =>
    typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.round(v)) : 0;
  if (!usage || typeof usage !== "object") {
    return {
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
    };
  }
  const u = usage as Record<string, any>;
  const rawInp = num(u.inputTokens ?? u.input_tokens);
  const cacheRead = num(
    u.cachedInputTokens ??
      u.cached_input_tokens ??
      u.cachedReadTokens ??
      u.cache_read_input_tokens,
  );
  const cacheWrite = num(
    u.cachedWriteTokens ??
      u.cacheWriteInputTokens ??
      u.cache_creation_input_tokens,
  );
  const outTok = num(u.outputTokens ?? u.output_tokens);
  const reasoningTokens = num(
    u.reasoningOutputTokens ??
      u.reasoningTokens ??
      u.reasoning_tokens ??
      u.thoughtTokens ??
      u.thought_tokens ??
      u.thinkingTokens ??
      u.thinking_tokens,
  );
  const reportedTotal = num(u.totalTokens ?? u.total_tokens);
  const hasCacheBreakdown =
    u.cachedReadTokens !== undefined ||
    u.cachedWriteTokens !== undefined ||
    u.cache_read_input_tokens !== undefined ||
    u.cache_creation_input_tokens !== undefined;
  const exclusiveInp = rawInp + cacheRead + cacheWrite;
  const isExclusive =
    hasCacheBreakdown &&
    (cacheRead > 0 || cacheWrite > 0) &&
    (reportedTotal === 0
      ? rawInp < cacheRead + cacheWrite
      : Math.abs(exclusiveInp + outTok - reportedTotal) <
        Math.abs(rawInp + outTok - reportedTotal));
  const inputTokens = isExclusive ? exclusiveInp : rawInp;
  const cachedInputTokens = cacheRead;
  const totalTokens = reportedTotal || inputTokens + outTok;
  return {
    inputTokens,
    cachedInputTokens,
    outputTokens: outTok,
    reasoningTokens,
    totalTokens,
  };
}

function extractTokens(usage: Record<string, any> | null | undefined) {
  return extractTraceUsageTokens(usage);
}

export type TraceMeta = {
  role: string;
  kind?: string;
  attemptId?: string;
  subjectId?: string;
  mode?: "practice" | "test";
  model?: string;
  effort?: string;
};
const shared = globalThis as typeof globalThis & {
  duoTraceScope?: AsyncLocalStorage<AgentTrace>;
  duoTraceStores?: Map<string, TraceStore>;
  duoTraceInstance?: string;
};
export const traceScope = (shared.duoTraceScope ??=
  new AsyncLocalStorage<AgentTrace>());
const instance = (shared.duoTraceInstance ??= randomUUID());
export const traceHealth = (): string | null => null;
async function safeAsync<T>(
  fn: () => Promise<T> | undefined,
  store?: TraceStore,
): Promise<T | undefined> {
  try {
    return await fn();
  } catch {
    store?.recordDegraded();
    return undefined;
  }
}

export const traceHash = (value: unknown) =>
  createHash("sha256")
    .update(JSON.stringify(value) ?? "null")
    .digest("hex");

function sanitizeRunScalar(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  return redactStringPatterns(value)
    .replace(/[\r\n\x00-\x1f]/g, " ")
    .trim()
    .slice(0, 200);
}

const CAPPABLE_LEAF_KEYS = [
  "input",
  "payload",
  "result",
  "output",
  "stdout",
  "stderr",
  "traceback",
  "content",
  "text",
  "rawText",
  "instructions",
  "schema",
  "outputSchema",
];

function omitLargestStringField(
  root: unknown,
  minBytes = 256,
): boolean {
  let bestParent: Record<string, unknown> | unknown[] | null = null;
  let bestKey: string | number = "";
  let bestBytes = 0;

  const visit = (node: unknown, parent: any, key: any, depth: number) => {
    if (depth > 32 || !node) return;
    if (typeof node === "string") {
      const bytes = Buffer.byteLength(node, "utf8");
      const priorityBoost =
        typeof key === "string" && CAPPABLE_LEAF_KEYS.includes(key) ? 128 : 0;
      if (bytes >= minBytes && bytes + priorityBoost > bestBytes && parent) {
        bestBytes = bytes + priorityBoost;
        bestParent = parent;
        bestKey = key;
      }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) visit(node[i], node, i, depth + 1);
      return;
    }
    if (typeof node === "object") {
      const rec = node as Record<string, unknown>;
      if (rec.omitted === true && typeof rec.reason === "string") return;
      for (const [k, v] of Object.entries(rec)) {
        visit(v, rec, k, depth + 1);
      }
    }
  };

  visit(root, null, "", 0);
  if (!bestParent) return false;
  const raw = String((bestParent as any)[bestKey]);
  const bytes = Buffer.byteLength(raw, "utf8");
  const sha256 = createHash("sha256").update(raw, "utf8").digest("hex");
  (bestParent as any)[bestKey] = {
    omitted: true,
    reason: "size-limit",
    bytes,
    sha256,
  };
  return true;
}

function capSerializedPayloadWithMeta(
  value: unknown,
  maxBytes: number,
): { text: string; finalObj: unknown; fieldOmitted: boolean } {
  let working: unknown = value;
  let text = JSON.stringify(working) ?? "null";
  let bytes = Buffer.byteLength(text, "utf8");
  if (bytes <= maxBytes) {
    return { text, finalObj: working, fieldOmitted: false };
  }

  try {
    working = structuredClone(value);
    for (let i = 0; i < 24; i++) {
      if (!omitLargestStringField(working, i < 16 ? 256 : 64)) break;
      text = JSON.stringify(working) ?? "null";
      bytes = Buffer.byteLength(text, "utf8");
      if (bytes <= maxBytes) {
        return { text, finalObj: working, fieldOmitted: true };
      }
    }
  } catch {
    /* Fall through to whole-event omission marker. */
  }

  const fallback = {
    truncated: true,
    bytes,
    sha256: createHash("sha256").update(text, "utf8").digest("hex"),
  };
  return {
    text: JSON.stringify(fallback),
    finalObj: fallback,
    fieldOmitted: true,
  };
}

function sanitizeAndRunHook(
  value: unknown,
  meta?: { type: string; role: string; kind: string },
  opts: { allowHook?: boolean; store?: TraceStore } = {},
): unknown {
  const preClean = redact(stripVerbatimProblemContentDeep(value));
  const preprocessor = opts.allowHook
    ? getPlatformContext()?.tracePreprocessor
    : undefined;
  if (!preprocessor) return preClean;
  try {
    const cloned = structuredClone(preClean);
    const processed = preprocessor.preprocess({
      type: meta?.type ?? "event",
      role: meta?.role ?? "",
      kind: meta?.kind ?? "",
      payload: cloned,
    });
    return redact(stripVerbatimProblemContentDeep(processed));
  } catch {
    opts.store?.recordDegraded();
    return preClean;
  }
}

function encode(
  value: unknown,
  meta?: { type: string; role: string; kind: string },
  opts: { allowHook?: boolean; store?: TraceStore } = {},
): string {
  const clean = sanitizeAndRunHook(value, meta, opts);
  const maxBytes =
    getPlatformContext()?.traceStoragePolicy?.maxEventBytes ?? 16 * 1024 * 1024;
  return capSerializedPayloadWithMeta(clean, maxBytes).text;
}

type StaticInternEntry = {
  hash: string;
  kind: string;
  text: string;
  bytes: number;
};

type CommittedRequestInputMeta = {
  seq: number;
  sha256: string;
  bytes: number;
};

function compactEventPayload(
  kind: string,
  cleanObj: unknown,
  committedReq: CommittedRequestInputMeta | undefined,
  opts: { internStatic: boolean; dedupTurnInput: boolean },
): {
  working: unknown;
  staticInterns: StaticInternEntry[];
  turnInputRefHit: boolean;
} {
  if (!cleanObj || typeof cleanObj !== "object" || Array.isArray(cleanObj)) {
    return { working: cleanObj, staticInterns: [], turnInputRefHit: false };
  }
  const working: Record<string, any> = { ...(cleanObj as Record<string, any>) };
  const staticInterns: StaticInternEntry[] = [];
  let turnInputRefHit = false;

  const tryInternField = (field: string, blobKind: string) => {
    const val = working[field];
    if (val === undefined || val === null) return;
    if (typeof val === "object" && (val as any).ref === "static") return;
    const isJson = typeof val !== "string";
    const text = isJson ? JSON.stringify(val) : val;
    if (typeof text !== "string") return;
    const bytes = Buffer.byteLength(text, "utf8");
    if (bytes < 256) return;
    const hash = createHash("sha256").update(text, "utf8").digest("hex");
    staticInterns.push({ hash, kind: blobKind, text, bytes });
    working[field] = {
      ref: "static",
      hash,
      bytes,
      kind: blobKind,
      ...(isJson ? { isJson: true } : {}),
    };
  };

  if (opts.internStatic) {
    if (kind === "request") {
      tryInternField("instructions", "instructions");
      tryInternField("schema", "schema");
    } else if (kind === "thread.configuration") {
      tryInternField("baseInstructions", "base-instructions");
      tryInternField("outputSchema", "output-schema");
    } else if (kind === "turn.input") {
      tryInternField("outputSchema", "output-schema");
    }
  }

  if (opts.dedupTurnInput && kind === "turn.input" && committedReq) {
    if (working.payload !== undefined) {
      const pText = JSON.stringify(working.payload) ?? "null";
      const pBytes = Buffer.byteLength(pText, "utf8");
      const pSha = createHash("sha256").update(pText).digest("hex");
      if (pBytes >= 256 && pSha === committedReq.sha256) {
        working.payload = {
          ref: "event",
          seq: committedReq.seq,
          field: "input",
          sha256: committedReq.sha256,
          bytes: committedReq.bytes,
        };
        turnInputRefHit = true;
      }
    }
  }

  return { working, staticInterns, turnInputRefHit };
}

function collectReferencedStaticHashes(value: unknown, out = new Set<string>()): Set<string> {
  if (!value || typeof value !== "object") return out;
  if (Array.isArray(value)) {
    for (const item of value) collectReferencedStaticHashes(item, out);
    return out;
  }
  const rec = value as Record<string, unknown>;
  if (rec.ref === "static" && typeof rec.hash === "string") {
    out.add(rec.hash);
    return out;
  }
  for (const v of Object.values(rec)) collectReferencedStaticHashes(v, out);
  return out;
}

/**
 * Resolve `{ ref: "static" }` and same-run `{ ref: "event" }` placeholders inside
 * a single run's event array without ever substituting another run's data.
 */
export function dereferenceTraceEvents<T extends { seq: number; data: any }>(
  events: T[],
  staticBlobs: Map<string, string>,
): T[] {
  const bySeq = new Map<number, any>(events.map((e) => [Number(e.seq), e.data]));
  const resolveValue = (val: unknown, depth = 0): unknown => {
    if (depth > 32 || !val || typeof val !== "object") return val;
    if (Array.isArray(val)) return val.map((item) => resolveValue(item, depth + 1));
    const rec = val as Record<string, any>;
    if (rec.ref === "static" && typeof rec.hash === "string") {
      const raw = staticBlobs.get(rec.hash);
      if (raw === undefined) return { unavailable: true, ref: rec };
      if (rec.isJson) {
        try {
          return JSON.parse(raw);
        } catch {
          return { unavailable: true, ref: rec };
        }
      }
      return raw;
    }
    if (
      rec.ref === "event" &&
      typeof rec.seq === "number" &&
      typeof rec.field === "string"
    ) {
      const target = bySeq.get(rec.seq);
      if (
        !target ||
        typeof target !== "object" ||
        !(rec.field in target) ||
        target.truncated === true
      ) {
        return { unavailable: true, ref: rec };
      }
      const fieldVal = target[rec.field];
      if (
        fieldVal === undefined ||
        (typeof fieldVal === "object" &&
          fieldVal !== null &&
          (fieldVal as any).omitted === true)
      ) {
        return { unavailable: true, ref: rec };
      }
      if (typeof rec.sha256 === "string" && traceHash(fieldVal) !== rec.sha256) {
        return { unavailable: true, ref: rec };
      }
      return fieldVal;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rec)) {
      out[k] = resolveValue(v, depth + 1);
    }
    return out;
  };
  return events.map((ev) => ({ ...ev, data: resolveValue(ev.data) }));
}
export function traceFile(sandbox = sandboxMode()) {
  const envDb = c2cEnv("DATABASE");
  return (
    c2cEnv("TRACE_DATABASE") ||
    (process.env.NODE_TEST_CONTEXT || envDb === ":memory:"
      ? ":memory:"
      : envDb
        ? `${path.resolve(envDb)}.diagnostics.sqlite`
        : diagnosticsFileFor(activeProfileId(), sandbox))
  );
}
export class TraceStore {
  readonly db: SqlDatabase;
  public readonly file: string;
  private initPromise?: Promise<void>;
  private initializing = false;
  private writeQueue: Promise<void> = Promise.resolve();
  private runMeta = new Map<string, { role: string; kind: string }>();
  private committedRequestInputs = new Map<string, CommittedRequestInputMeta>();
  private degradedCount = 0;

  recordDegraded(): void {
    this.degradedCount += 1;
  }

  health(): string | null {
    return this.degradedCount > 0
      ? "Some trace details were omitted or degraded."
      : null;
  }

  constructor(
    dbOrFile: string | SqlDatabase = traceFile(),
    readonly scope: "practice" | "test" = sandboxMode() ? "test" : "practice",
  ) {
    this.file =
      typeof dbOrFile === "string"
        ? dbOrFile
        : (dbOrFile.location ?? ":custom:");
    this.db =
      typeof dbOrFile === "string" ? openNodeSqlite(dbOrFile) : dbOrFile;
  }

  static async open(
    dbOrFile: string | SqlDatabase = traceFile(),
    scope?: "practice" | "test",
  ): Promise<TraceStore> {
    return new TraceStore(dbOrFile, scope).ready();
  }

  async ready(): Promise<this> {
    if (this.initializing) return this;
    if (!this.initPromise) {
      this.initPromise = this.initialize().catch((err) => {
        this.initPromise = undefined;
        throw err;
      });
    }
    await this.initPromise;
    return this;
  }

  private async initialize(): Promise<void> {
    this.initializing = true;
    try {
      await this.db.exec(`
      CREATE TABLE IF NOT EXISTS agent_runs (
        id TEXT PRIMARY KEY, parentId TEXT, rootId TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
        attemptId TEXT, subjectId TEXT, mode TEXT NOT NULL, model TEXT, effort TEXT,
        startedAt INTEGER NOT NULL, endedAt INTEGER, status TEXT NOT NULL, error TEXT, threadId TEXT, usage TEXT,
        ownerPid INTEGER NOT NULL, ownerInstance TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS agent_runs_root ON agent_runs(rootId);
      CREATE INDEX IF NOT EXISTS agent_runs_started ON agent_runs(startedAt DESC);
      CREATE TABLE IF NOT EXISTS agent_events (runId TEXT NOT NULL REFERENCES agent_runs(id) ON DELETE CASCADE,
        seq INTEGER NOT NULL, at INTEGER NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(runId,seq));
      CREATE TABLE IF NOT EXISTS diagnostic_settings (id INTEGER PRIMARY KEY CHECK(id=1), retentionDays INTEGER);
      INSERT OR IGNORE INTO diagnostic_settings VALUES(1,30);
      CREATE TABLE IF NOT EXISTS agent_usage_ledger (
        id TEXT PRIMARY KEY, rootId TEXT NOT NULL, parentId TEXT,
        feature TEXT NOT NULL, stage TEXT NOT NULL, role TEXT NOT NULL, kind TEXT NOT NULL,
        mode TEXT NOT NULL, attemptId TEXT, model TEXT, effort TEXT,
        startedAt INTEGER NOT NULL, endedAt INTEGER, status TEXT NOT NULL,
        inputTokens INTEGER NOT NULL DEFAULT 0, cachedInputTokens INTEGER NOT NULL DEFAULT 0,
        outputTokens INTEGER NOT NULL DEFAULT 0, reasoningTokens INTEGER NOT NULL DEFAULT 0,
        totalTokens INTEGER NOT NULL DEFAULT 0
      );
      CREATE INDEX IF NOT EXISTS agent_usage_started ON agent_usage_ledger(startedAt DESC);
      CREATE TABLE IF NOT EXISTS trace_static_blobs (
        hash TEXT PRIMARY KEY,
        kind TEXT NOT NULL,
        text TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        createdAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS trace_event_static_refs (
        runId TEXT NOT NULL,
        seq INTEGER NOT NULL,
        blobHash TEXT NOT NULL REFERENCES trace_static_blobs(hash),
        PRIMARY KEY(runId, seq, blobHash),
        FOREIGN KEY(runId, seq) REFERENCES agent_events(runId, seq) ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS trace_event_static_refs_blob ON trace_event_static_refs(blobHash);`);
      await this._recover();
      await this._backfillUsage();
      await this._prune();
    } finally {
      this.initializing = false;
    }
  }

  private enqueue<T>(fn: () => Promise<T>): Promise<T> {
    const next = this.writeQueue.then(async () => {
      await this.ready();
      return fn();
    });
    this.writeQueue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  async flush(): Promise<void> {
    await this.writeQueue;
  }

  private async _syncUsage(id: string, exec: SqlExecutor = this.db) {
    const row = await exec.get<any>("SELECT * FROM agent_runs WHERE id=?", [
      id,
    ]);
    if (!row || containerKinds.has(String(row.kind))) return;
    const root =
      (await exec.get<any>("SELECT role,kind FROM agent_runs WHERE id=?", [
        row.rootId,
      ])) ?? row;
    const { feature, stage } = classifyUsage(
      String(row.role),
      String(row.kind),
      String(root.role),
      String(root.kind),
    );
    const parsedUsage = row.usage ? JSON.parse(row.usage) : null;
    const tokens = extractTokens(parsedUsage);
    await exec.run(
      `INSERT INTO agent_usage_ledger (
        id, rootId, parentId, feature, stage, role, kind, mode, attemptId, model, effort,
        startedAt, endedAt, status, inputTokens, cachedInputTokens, outputTokens, reasoningTokens, totalTokens
      ) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(id) DO UPDATE SET
        feature=excluded.feature, stage=excluded.stage, model=excluded.model, effort=excluded.effort,
        endedAt=excluded.endedAt, status=excluded.status,
        inputTokens=excluded.inputTokens, cachedInputTokens=excluded.cachedInputTokens,
        outputTokens=excluded.outputTokens, reasoningTokens=excluded.reasoningTokens,
        totalTokens=excluded.totalTokens`,
      [
        row.id,
        row.rootId,
        row.parentId ?? null,
        feature,
        stage,
        row.role,
        row.kind,
        row.mode,
        row.attemptId ?? null,
        row.model ?? null,
        row.effort ?? null,
        row.startedAt,
        row.endedAt ?? null,
        row.status,
        tokens.inputTokens,
        tokens.cachedInputTokens,
        tokens.outputTokens,
        tokens.reasoningTokens,
        tokens.totalTokens,
      ],
    );
  }

  async syncUsage(id: string) {
    await this.flush();
    await this.ready();
    await this._syncUsage(id);
  }

  private async _backfillUsage() {
    const missing = await this.db.all<{ id: string }>(
      `SELECT r.id FROM agent_runs r
       LEFT JOIN agent_usage_ledger u ON u.id = r.id
       WHERE r.kind NOT IN ('workflow','question-review')
         AND (
           u.id IS NULL
           OR (u.stage = 'other-model' AND r.kind IN ('evaluation-reply', 'reference-help'))
           OR (
             u.feature = 'other'
             AND EXISTS (
               SELECT 1 FROM agent_runs root
               WHERE root.id = r.rootId AND root.role = 'debrief'
             )
           )
         )`,
    );
    for (const row of missing) await this._syncUsage(row.id);
  }

  async backfillUsage() {
    await this.flush();
    await this.ready();
    await this._backfillUsage();
  }

  private async _start(meta: TraceMeta, parent?: AgentTrace) {
    await this._prune();
    const id = randomUUID();
    const rootId = parent?.rootId ?? id;
    const mode =
      meta.mode ?? parent?.mode ?? (sandboxMode() ? "test" : "practice");
    const attemptId = meta.attemptId ?? parent?.attemptId;
    const subjectId = meta.subjectId ?? parent?.subjectId;
    const now = Date.now();
    const runRole = sanitizeRunScalar(meta.role) || "unknown";
    const runKind = sanitizeRunScalar(meta.kind ?? "model") || "model";
    const cleanModel = sanitizeRunScalar(meta.model) ?? null;
    const cleanEffort = sanitizeRunScalar(meta.effort) ?? null;
    this.runMeta.set(id, { role: runRole, kind: runKind });
    await this.db.batch([
      {
        sql: `INSERT INTO agent_runs (
          id, parentId, rootId, role, kind, attemptId, subjectId, mode,
          model, effort, startedAt, endedAt, status, error, threadId, usage,
          ownerPid, ownerInstance
        ) VALUES (?,?,?,?,?,?,?,?,?,?,?,NULL,'running',NULL,NULL,NULL,?,?)`,
        args: [
          id,
          parent?.id ?? null,
          rootId,
          runRole,
          runKind,
          attemptId ?? null,
          subjectId ?? null,
          mode,
          cleanModel,
          cleanEffort,
          now,
          process.pid,
          instance,
        ],
      },
      {
        sql: `INSERT INTO agent_events SELECT ?,COALESCE(MAX(seq),0)+1,?,?,? FROM agent_events WHERE runId=?`,
        args: [
          id,
          now,
          "run.started",
          encode(
            { harnessVersion: "agent-trace-v2", ...meta },
            { type: "run.started", role: runRole, kind: runKind },
            { allowHook: false, store: this },
          ),
          id,
        ],
      },
    ]);
    return new AgentTrace(this, id, rootId, mode, attemptId, subjectId);
  }

  start(meta: TraceMeta, parent?: AgentTrace): Promise<AgentTrace> {
    return this.enqueue(() => this._start(meta, parent));
  }

  private async _event(
    id: string,
    kind: string,
    data: unknown,
    exec: SqlExecutor = this.db,
    allowHook = kind !== "run.finished" && kind !== "run.started",
  ) {
    const rm = this.runMeta.get(id) ?? { role: "", kind: "" };
    const ctx = getPlatformContext();
    const policy = ctx?.traceStoragePolicy;
    const clean = sanitizeAndRunHook(
      data,
      { type: kind, role: rm.role, kind: rm.kind },
      { allowHook, store: this },
    );
    const bytesBefore = ctx?.observeSanitizationMetric
      ? Buffer.byteLength(JSON.stringify(clean) ?? "null", "utf8")
      : 0;
    const committedReq =
      kind === "turn.input" ? this.committedRequestInputs.get(id) : undefined;
    const { working, staticInterns, turnInputRefHit } = compactEventPayload(
      kind,
      clean,
      committedReq,
      {
        internStatic: policy?.internStaticBlobs ?? true,
        dedupTurnInput: policy?.dedupTurnInputRefs ?? true,
      },
    );
    const maxBytes = policy?.maxEventBytes ?? 16 * 1024 * 1024;
    const capped = capSerializedPayloadWithMeta(working, maxBytes);
    const referencedHashes = collectReferencedStaticHashes(capped.finalObj);
    const internMap = new Map(staticInterns.map((s) => [s.hash, s]));
    const refsToInsert = Array.from(referencedHashes);
    const now = Date.now();

    const writeToDb = async (tx: SqlExecutor): Promise<number> => {
      for (const hash of refsToInsert) {
        const entry = internMap.get(hash);
        if (!entry) continue;
        await tx.run(
          "INSERT OR IGNORE INTO trace_static_blobs (hash, kind, text, bytes, createdAt) VALUES (?, ?, ?, ?, ?)",
          [entry.hash, entry.kind, entry.text, entry.bytes, now],
        );
      }
      const seqRow = await tx.get<{ nextSeq: number }>(
        "SELECT COALESCE(MAX(seq),0)+1 AS nextSeq FROM agent_events WHERE runId=?",
        [id],
      );
      const nextSeq = Number(seqRow?.nextSeq ?? 1);
      await tx.run(
        "INSERT INTO agent_events (runId, seq, at, kind, data) VALUES (?, ?, ?, ?, ?)",
        [id, nextSeq, now, kind, capped.text],
      );
      for (const hash of refsToInsert) {
        await tx.run(
          "INSERT OR IGNORE INTO trace_event_static_refs (runId, seq, blobHash) VALUES (?, ?, ?)",
          [id, nextSeq, hash],
        );
      }
      return nextSeq;
    };

    const committedSeq =
      exec === this.db
        ? await this.db.transaction(writeToDb)
        : await writeToDb(exec);

    if (
      kind === "request" &&
      !capped.fieldOmitted &&
      capped.finalObj &&
      typeof capped.finalObj === "object" &&
      !Array.isArray(capped.finalObj) &&
      (capped.finalObj as any).truncated !== true
    ) {
      const inp = (capped.finalObj as any).input;
      if (
        inp !== undefined &&
        !(inp && typeof inp === "object" && (inp as any).omitted === true)
      ) {
        const pText = JSON.stringify(inp) ?? "null";
        this.committedRequestInputs.set(id, {
          seq: committedSeq,
          sha256: createHash("sha256").update(pText).digest("hex"),
          bytes: Buffer.byteLength(pText, "utf8"),
        });
      }
    }

    if (ctx?.observeSanitizationMetric) {
      try {
        if (capped.fieldOmitted) {
          ctx.observeSanitizationMetric({
            kind: "trace.event.field_omitted",
            eventKind: kind,
            role: rm.role,
          });
        }
        if (refsToInsert.length > 0 || turnInputRefHit) {
          ctx.observeSanitizationMetric({
            kind: "trace.event.compacted",
            eventKind: kind,
            role: rm.role,
            bytesBefore,
            bytesAfter: Buffer.byteLength(capped.text, "utf8"),
            staticRefHit: refsToInsert.length > 0,
            turnInputRefHit,
          });
        }
      } catch {
        /* Telemetry must never disrupt tracing. */
      }
    }
  }

  event(id: string, kind: string, data: unknown): Promise<void> {
    return this.enqueue(() => this._event(id, kind, data));
  }

  private async _update(
    id: string,
    data: {
      model?: string;
      effort?: string;
      threadId?: string;
      usage?: Record<string, number>;
    },
  ) {
    const sets: string[] = [];
    const args: (string | number | null)[] = [];
    for (const key of ["model", "effort", "threadId", "usage"] as const) {
      if (data[key] !== undefined) {
        sets.push(`${key}=?`);
        args.push(
          key === "usage"
            ? encode(data[key], undefined, { allowHook: false, store: this })
            : (sanitizeRunScalar(data[key] as string) ?? ""),
        );
      }
    }
    if (sets.length > 0) {
      args.push(id);
      await this.db.run(
        `UPDATE agent_runs SET ${sets.join(",")} WHERE id=?`,
        args,
      );
    }
    if (
      data.usage !== undefined ||
      data.model !== undefined ||
      data.effort !== undefined
    )
      await this._syncUsage(id);
  }

  update(
    id: string,
    data: {
      model?: string;
      effort?: string;
      threadId?: string;
      usage?: Record<string, number>;
    },
  ): Promise<void> {
    return this.enqueue(() => this._update(id, data));
  }

  private async _finish(
    id: string,
    status: Exclude<TraceStatus, "running">,
    error?: string,
  ) {
    const safeErr =
      error !== undefined
        ? normalizeSafeError(error, { maxLength: 500 })
        : undefined;
    const errString = safeErr ? safeErr.message : null;
    await this.db.transaction(async (tx) => {
      const result = await tx.run(
        "UPDATE agent_runs SET status=?,endedAt=?,error=? WHERE id=? AND status='running'",
        [status, Date.now(), errString, id],
      );
      if (result.changes) {
        try {
          await this._event(
            id,
            "run.finished",
            {
              status,
              ...(safeErr ? { error: safeErr.message, errorMeta: safeErr } : {}),
            },
            tx,
            false,
          );
        } catch {
          this.recordDegraded();
          await tx.run(
            `INSERT INTO agent_events SELECT ?,COALESCE(MAX(seq),0)+1,?,?,? FROM agent_events WHERE runId=?`,
            [
              id,
              Date.now(),
              "run.finished",
              JSON.stringify({ status, degraded: true }),
              id,
            ],
          );
        }
        await this._syncUsage(id, tx);
      }
    });
    this.runMeta.delete(id);
    this.committedRequestInputs.delete(id);
  }

  finish(
    id: string,
    status: Exclude<TraceStatus, "running">,
    error?: string,
  ): Promise<void> {
    return this.enqueue(() => this._finish(id, status, error));
  }

  private async _recover() {
    const rows = await this.db.all<{
      id: string;
      ownerPid: number;
      ownerInstance: string;
    }>("SELECT id,ownerPid,ownerInstance FROM agent_runs WHERE status='running'");
    for (const r of rows) {
      let alive = true;
      try {
        process.kill(r.ownerPid, 0);
      } catch (e: any) {
        alive = e.code !== "ESRCH";
      }
      if (
        !alive ||
        (r.ownerPid === process.pid && r.ownerInstance !== instance)
      )
        await this._finish(
          r.id,
          "interrupted",
          "The app stopped before this run finished. Earlier events were preserved.",
        );
    }
  }

  async recover() {
    await this.flush();
    await this.ready();
    await this._recover();
  }

  private async _settings(exec: SqlExecutor = this.db) {
    return (await exec.get<{ retentionDays: number | null }>(
      "SELECT retentionDays FROM diagnostic_settings WHERE id=1",
    ))!;
  }

  async settings() {
    await this.flush();
    await this.ready();
    return this._settings();
  }

  async setRetention(days: number | null) {
    await this.flush();
    await this.ready();
    if (days !== null && ![7, 30, 90, 365].includes(days))
      throw new Error("Choose an available retention period.");
    await this.db.run(
      "UPDATE diagnostic_settings SET retentionDays=? WHERE id=1",
      [days],
    );
    return this._prune();
  }

  private async _prune(now = Date.now()) {
    return this.db.transaction(async (tx) => {
      const days = (await this._settings(tx)).retentionDays;
      if (days === null) return 0;
      const res = await tx.run(
        `DELETE FROM agent_runs WHERE rootId IN
        (SELECT rootId FROM agent_runs GROUP BY rootId HAVING SUM(status='running')=0 AND MAX(endedAt)<?)`,
        [now - days * 86400000],
      );
      if (Number(res.changes) > 0) {
        await tx.run(
          "DELETE FROM trace_event_static_refs WHERE runId NOT IN (SELECT id FROM agent_runs)",
        );
        await tx.run(
          "DELETE FROM trace_static_blobs WHERE hash NOT IN (SELECT DISTINCT blobHash FROM trace_event_static_refs)",
        );
      }
      return Number(res.changes);
    });
  }

  async prune(now = Date.now()) {
    await this.flush();
    await this.ready();
    return this._prune(now);
  }

  decode(row: any): TraceRun {
    const { ownerPid, ownerInstance, ...rest } = row;
    return { ...rest, usage: row.usage ? JSON.parse(row.usage) : null };
  }

  async latestRunByRoles(
    roles: readonly string[],
  ): Promise<{ id: string; model: string | null; effort: string | null } | undefined> {
    await this.flush();
    await this.ready();
    if (roles.length === 0) return undefined;
    const placeholders = roles.map(() => "?").join(",");
    const row = await this.db.get<{
      id: string;
      model: string | null;
      effort: string | null;
    }>(
      `SELECT id, model, effort FROM agent_runs WHERE role IN (${placeholders}) ORDER BY startedAt DESC, rowid DESC LIMIT 1`,
      roles,
    );
    return row
      ? {
          id: String(row.id),
          model: row.model == null ? null : String(row.model),
          effort: row.effort == null ? null : String(row.effort),
        }
      : undefined;
  }

  async latestRunIdForAttempt(
    attemptId: string,
    kind?: string,
  ): Promise<string | undefined> {
    await this.flush();
    await this.ready();
    const row = kind
      ? await this.db.get<{ id?: string }>(
          "SELECT id FROM agent_runs WHERE attemptId=? AND kind=? ORDER BY startedAt DESC, rowid DESC LIMIT 1",
          [attemptId, kind],
        )
      : await this.db.get<{ id?: string }>(
          "SELECT id FROM agent_runs WHERE attemptId=? ORDER BY startedAt DESC, rowid DESC LIMIT 1",
          [attemptId],
        );
    return row?.id ? String(row.id) : undefined;
  }

  async findRunForAttempt(
    attemptId: string,
    traceId: string,
  ): Promise<TraceRun | undefined> {
    await this.flush();
    await this.ready();
    const row = await this.db.get(
      "SELECT * FROM agent_runs WHERE id=? AND attemptId=?",
      [traceId, attemptId],
    );
    return row ? this.decode(row) : undefined;
  }

  async findLatestWorkflowRunForAttempt(query: {
    attemptId: string;
    roles: readonly string[];
    subjectId?: string;
    since?: number;
  }): Promise<TraceRun | undefined> {
    await this.flush();
    await this.ready();
    if (query.roles.length === 0) return undefined;
    const row = await this.db.get(
      `SELECT * FROM agent_runs WHERE attemptId=? AND kind='workflow' AND role IN (${query.roles.map(() => "?").join(",")}) ${query.subjectId ? "AND subjectId=?" : ""} AND (status='running' OR startedAt>=?) ORDER BY startedAt DESC,rowid DESC LIMIT 1`,
      [
        query.attemptId,
        ...query.roles,
        ...(query.subjectId ? [query.subjectId] : []),
        query.since ?? 0,
      ],
    );
    return row ? this.decode(row) : undefined;
  }

  async getRootRoleAndSubject(
    rootId: string,
  ): Promise<{ role: string; subjectId: string | null } | undefined> {
    await this.flush();
    await this.ready();
    const row = await this.db.get<{ role: string; subjectId: string | null }>(
      "SELECT role,subjectId FROM agent_runs WHERE id=?",
      [rootId],
    );
    return row
      ? {
          role: String(row.role),
          subjectId: row.subjectId == null ? null : String(row.subjectId),
        }
      : undefined;
  }

  async getActivityFamily(
    rootId: string,
    filter: {
      kindPrefixes: readonly string[];
      exactKinds: readonly string[];
    },
  ): Promise<Array<TraceRun & { events: TraceDetail["events"] }>> {
    await this.flush();
    await this.ready();
    const clauses: string[] = [];
    const filterArgs: string[] = [];
    for (const prefix of filter.kindPrefixes) {
      clauses.push("kind LIKE ?");
      filterArgs.push(`${prefix}%`);
    }
    if (filter.exactKinds.length > 0) {
      clauses.push(`kind IN (${filter.exactKinds.map(() => "?").join(",")})`);
      filterArgs.push(...filter.exactKinds);
    }
    const eventFilter = clauses.length ? `AND (${clauses.join(" OR ")})` : "";
    const runs = await this.db.all(
      "SELECT * FROM agent_runs WHERE rootId=? ORDER BY startedAt,rowid",
      [rootId],
    );
    if (runs.length === 0) return [];
    const runIds = runs.map((r) => String(r.id));
    const eventRows = await this.db.all<{
      runId: string;
      seq: number;
      at: number;
      kind: string;
      data: string;
    }>(
      `SELECT runId,seq,at,kind,data FROM agent_events WHERE runId IN (${runIds.map(() => "?").join(",")}) ${eventFilter} ORDER BY seq`,
      [...runIds, ...filterArgs],
    );
    const byRun = new Map<string, TraceDetail["events"]>();
    for (const e of eventRows) {
      let arr = byRun.get(e.runId);
      if (!arr) {
        arr = [];
        byRun.set(e.runId, arr);
      }
      arr.push({
        seq: e.seq,
        at: e.at,
        kind: e.kind,
        data: JSON.parse(e.data),
      });
    }
    return runs.map((r: any) => ({
      ...this.decode(r),
      events: byRun.get(String(r.id)) ?? [],
    }));
  }

  async list(
    filters: {
      role?: string;
      roles?: string[];
      kind?: string;
      rootsOnly?: boolean;
      status?: string;
      mode?: string;
      attemptId?: string;
      offset?: number;
    } = {},
  ) {
    await this.flush();
    await this.ready();
    await this._recover();
    await this._prune();
    const clauses: string[] = [],
      args: (string | number)[] = [];
    if (filters.rootsOnly) clauses.push("parentId IS NULL");
    if (filters.roles && filters.roles.length > 0) {
      clauses.push(`role IN (${filters.roles.map(() => "?").join(",")})`);
      args.push(...filters.roles);
    }
    for (const key of ["role", "kind", "status", "mode", "attemptId"] as const)
      if (filters[key]) {
        clauses.push(`${key}=?`);
        args.push(filters[key]!);
      }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const runs = (
      await this.db.all(
        `SELECT * FROM agent_runs ${where} ORDER BY startedAt DESC,rowid DESC LIMIT 50 OFFSET ?`,
        [...args, filters.offset ?? 0],
      )
    ).map((r) => this.decode(r));

    const familySummaries: Record<string, WorkflowFamilySummary> = {};
    const rootIds = [...new Set(runs.map((r) => r.rootId))];
    if (rootIds.length > 0) {
      const famRows = await this.db.all<any>(
        `SELECT rootId, kind, status, model, usage FROM agent_runs WHERE rootId IN (${rootIds.map(() => "?").join(",")})`,
        rootIds,
      );
      const acc = new Map<
        string,
        {
          rootId: string;
          runCount: number;
          failedCount: number;
          runningCount: number;
          nonContainerTokens: number;
          fallbackContainerTokens: number;
          models: Set<string>;
          stageKinds: Set<string>;
        }
      >();
      for (const row of famRows) {
        const rid = String(row.rootId);
        let entry = acc.get(rid);
        if (!entry) {
          entry = {
            rootId: rid,
            runCount: 0,
            failedCount: 0,
            runningCount: 0,
            nonContainerTokens: 0,
            fallbackContainerTokens: 0,
            models: new Set(),
            stageKinds: new Set(),
          };
          acc.set(rid, entry);
        }
        entry.runCount++;
        const st = String(row.status);
        if (st === "failed" || st === "interrupted" || st === "timed-out") {
          entry.failedCount++;
        } else if (st === "running") {
          entry.runningCount++;
        }
        const k = String(row.kind);
        entry.stageKinds.add(k);
        if (row.model) entry.models.add(String(row.model));
        if (row.usage) {
          try {
            const parsed = JSON.parse(String(row.usage));
            const tok = extractTokens(parsed).totalTokens;
            if (containerKinds.has(k)) {
              entry.fallbackContainerTokens += tok;
            } else {
              entry.nonContainerTokens += tok;
            }
          } catch {}
        }
      }
      for (const [rid, entry] of acc.entries()) {
        familySummaries[rid] = {
          rootId: rid,
          runCount: entry.runCount,
          failedCount: entry.failedCount,
          runningCount: entry.runningCount,
          totalTokens:
            entry.runCount === 1 && entry.nonContainerTokens === 0
              ? entry.fallbackContainerTokens
              : entry.nonContainerTokens,
          models: [...entry.models],
          stageKinds: [...entry.stageKinds],
        };
      }
    }

    const countRow = await this.db.get<{ n: number }>(
      `SELECT COUNT(*) AS n FROM agent_runs ${where}`,
      args,
    );
    const roleRows = await this.db.all<{ role: string }>(
      "SELECT DISTINCT role FROM agent_runs ORDER BY role",
    );
    const rootRoleRows = await this.db.all<{ role: string }>(
      "SELECT DISTINCT role FROM agent_runs WHERE parentId IS NULL ORDER BY role",
    );
    const settingsRow = await this._settings();

    return {
      runs,
      total: Number(countRow!.n),
      roles: roleRows.map((r) => String(r.role)),
      rootRoles: rootRoleRows.map((r) => String(r.role)),
      familySummaries,
      ...settingsRow,
      warning: this.health(),
    };
  }

  private async resolveEventsMap(
    eventsByRun: Map<string, TraceDetail["events"]>,
    exec: SqlExecutor = this.db,
  ): Promise<void> {
    const needed = new Set<string>();
    for (const events of eventsByRun.values()) {
      for (const ev of events) {
        collectReferencedStaticHashes(ev.data, needed);
      }
    }
    const blobMap = new Map<string, string>();
    if (needed.size > 0) {
      const hashes = Array.from(needed);
      try {
        for (let i = 0; i < hashes.length; i += 400) {
          const chunk = hashes.slice(i, i + 400);
          const placeholders = chunk.map(() => "?").join(",");
          const rows = await exec.all<{ hash: string; text: string }>(
            `SELECT hash, text FROM trace_static_blobs WHERE hash IN (${placeholders})`,
            chunk,
          );
          for (const row of rows) {
            blobMap.set(String(row.hash), String(row.text));
          }
        }
      } catch {
        /* Read-only or pre-compaction trace DBs may lack trace_static_blobs. */
      }
    }
    for (const [runId, events] of eventsByRun.entries()) {
      eventsByRun.set(runId, dereferenceTraceEvents(events, blobMap));
    }
  }

  private async _detail(
    id: string,
    exec: SqlExecutor = this.db,
  ): Promise<TraceDetail> {
    const row = await exec.get<any>("SELECT * FROM agent_runs WHERE id=?", [id]);
    if (!row)
      throw new Error(
        "This trace is unavailable. It may predate tracing, have expired, or have been cleared.",
      );
    const familyRows = await exec.all<any>(
      "SELECT * FROM agent_runs WHERE rootId=? ORDER BY startedAt,rowid",
      [row.rootId],
    );
    const eventRows = await exec.all<any>(
      "SELECT seq,at,kind,data FROM agent_events WHERE runId=? ORDER BY seq",
      [id],
    );
    const parsedEvents: TraceDetail["events"] = eventRows.map((e: any) => ({
      ...e,
      data: JSON.parse(e.data),
    }));
    const eventsByRun = new Map<string, TraceDetail["events"]>([[id, parsedEvents]]);
    await this.resolveEventsMap(eventsByRun, exec);
    return {
      run: this.decode(row),
      family: familyRows.map((r) => this.decode(r)),
      events: eventsByRun.get(id) ?? [],
    };
  }

  async detail(id: string): Promise<TraceDetail> {
    await this.flush();
    await this.ready();
    await this._recover();
    return this._detail(id);
  }

  async export(id?: string, profile?: { id: string; name: string }) {
    await this.flush();
    await this.ready();
    await this._recover();
    const root = id ? (await this._detail(id)).run.rootId : undefined;
    // Consistent snapshot even while another server process is recording.
    return this.db.transaction(async (tx) => {
      const rows = await tx.all<any>(
        `SELECT * FROM agent_runs ${root ? "WHERE rootId=?" : ""} ORDER BY startedAt,rowid`,
        root ? [root] : [],
      );
      const eventsByRun = new Map<string, TraceDetail["events"]>();
      if (rows.length > 0) {
        const eventRows = root
          ? await tx.all<any>(
              `SELECT e.runId, e.seq, e.at, e.kind, e.data
               FROM agent_events e
               INNER JOIN agent_runs r ON r.id = e.runId
               WHERE r.rootId=?
               ORDER BY e.seq`,
              [root],
            )
          : await tx.all<any>(
              `SELECT runId, seq, at, kind, data FROM agent_events ORDER BY seq`,
            );
        for (const e of eventRows) {
          let arr = eventsByRun.get(String(e.runId));
          if (!arr) {
            arr = [];
            eventsByRun.set(String(e.runId), arr);
          }
          arr.push({
            seq: e.seq,
            at: e.at,
            kind: e.kind,
            data: JSON.parse(e.data),
          });
        }
      }
      const settingsRow = await this._settings(tx);
      await this.resolveEventsMap(eventsByRun, tx);
      return {
        format: "cue2code-agent-diagnostics",
        version: 1,
        exportedAt: Date.now(),
        ...(profile
          ? { profile: { id: profile.id, name: profile.name } }
          : {}),
        retentionDays: settingsRow.retentionDays,
        runs: rows.map((r) => ({
          ...this.decode(r),
          events: eventsByRun.get(String(r.id)) ?? [],
        })),
      };
    }, "read");
  }

  async rootIdsForAttemptKind(
    attemptId: string,
    kind: string,
  ): Promise<string[]> {
    await this.ready();
    const rows = await this.db.all<{ rootId: string }>(
      "SELECT DISTINCT rootId FROM agent_runs WHERE attemptId=? AND kind=? ORDER BY startedAt ASC, rowid ASC",
      [attemptId, kind],
    );
    return rows.map((r) => String(r.rootId)).filter(Boolean);
  }

  async exportMany(ids: string[], profile?: { id: string; name: string }) {
    await this.flush();
    await this.ready();
    await this._recover();
    const cleanIds = Array.from(new Set(ids.map((id) => id.trim()).filter(Boolean)));
    if (cleanIds.length === 0) {
      return this.db.transaction(async (tx) => {
        const settingsRow = await this._settings(tx);
        return {
          format: "cue2code-agent-diagnostics",
          version: 1,
          exportedAt: Date.now(),
          ...(profile
            ? { profile: { id: profile.id, name: profile.name } }
            : {}),
          retentionDays: settingsRow.retentionDays,
          runs: [],
        };
      }, "read");
    }
    return this.db.transaction(async (tx) => {
      const idPlaceholders = cleanIds.map(() => "?").join(",");
      const rootRows = await tx.all<{ rootId: string }>(
        `SELECT DISTINCT rootId FROM agent_runs WHERE id IN (${idPlaceholders}) OR rootId IN (${idPlaceholders})`,
        [...cleanIds, ...cleanIds],
      );
      const rootIds = rootRows.map((r) => String(r.rootId)).filter(Boolean);
      if (rootIds.length === 0) {
        throw new Error("No matching traces found.");
      }
      const rootPlaceholders = rootIds.map(() => "?").join(",");
      const rows = await tx.all<any>(
        `SELECT * FROM agent_runs WHERE rootId IN (${rootPlaceholders}) ORDER BY startedAt,rowid`,
        rootIds,
      );
      const eventsByRun = new Map<string, TraceDetail["events"]>();
      if (rows.length > 0) {
        const eventRows = await tx.all<any>(
          `SELECT e.runId, e.seq, e.at, e.kind, e.data
           FROM agent_events e
           INNER JOIN agent_runs r ON r.id = e.runId
           WHERE r.rootId IN (${rootPlaceholders})
           ORDER BY e.seq`,
          rootIds,
        );
        for (const e of eventRows) {
          let arr = eventsByRun.get(String(e.runId));
          if (!arr) {
            arr = [];
            eventsByRun.set(String(e.runId), arr);
          }
          arr.push({
            seq: e.seq,
            at: e.at,
            kind: e.kind,
            data: JSON.parse(e.data),
          });
        }
      }
      const settingsRow = await this._settings(tx);
      await this.resolveEventsMap(eventsByRun, tx);
      return {
        format: "cue2code-agent-diagnostics",
        version: 1,
        exportedAt: Date.now(),
        ...(profile
          ? { profile: { id: profile.id, name: profile.name } }
          : {}),
        retentionDays: settingsRow.retentionDays,
        runs: rows.map((r) => ({
          ...this.decode(r),
          events: eventsByRun.get(String(r.id)) ?? [],
        })),
      };
    }, "read");
  }

  async clear(id?: string) {
    await this.flush();
    await this.ready();
    await this._recover();
    const root = id ? (await this._detail(id)).run.rootId : undefined;
    const deletedRunIds: string[] = [];
    const changes = await this.db.transaction(async (tx) => {
      if (
        root &&
        (await tx.get(
          "SELECT 1 FROM agent_runs WHERE rootId=? AND status='running'",
          [root],
        ))
      )
        throw new Error(
          "Wait for this run and its child calls to finish before clearing it.",
        );
      if (root) {
        const rows = await tx.all<{ id: string }>(
          "SELECT id FROM agent_runs WHERE rootId=?",
          [root],
        );
        for (const r of rows) deletedRunIds.push(String(r.id));
      }
      const res = await tx.run(
        `DELETE FROM agent_runs WHERE rootId IN (SELECT rootId FROM agent_runs ${root ? "WHERE rootId=?" : ""} GROUP BY rootId HAVING SUM(status='running')=0)`,
        root ? [root] : [],
      );
      if (Number(res.changes) > 0) {
        await tx.run(
          "DELETE FROM trace_event_static_refs WHERE runId NOT IN (SELECT id FROM agent_runs)",
        );
        await tx.run(
          "DELETE FROM trace_static_blobs WHERE hash NOT IN (SELECT DISTINCT blobHash FROM trace_event_static_refs)",
        );
      }
      return Number(res.changes);
    });
    if (!root) {
      this.committedRequestInputs.clear();
    } else {
      for (const runId of deletedRunIds) {
        this.committedRequestInputs.delete(runId);
      }
    }
    return changes;
  }

  async usageSummary(
    mode: "practice" | "test" | "all" = "practice",
    now = Date.now(),
  ): Promise<UsageSummary> {
    await this.flush();
    await this.ready();
    await this._recover();
    await this._backfillUsage();
    const rows = (
      mode === "all"
        ? await this.db.all<any>(
            "SELECT * FROM agent_usage_ledger WHERE status != 'running' ORDER BY startedAt DESC",
          )
        : await this.db.all<any>(
            "SELECT * FROM agent_usage_ledger WHERE mode=? AND status != 'running' ORDER BY startedAt DESC",
            [mode],
          )
    );
    const emptyTotals = (): UsageTotals => ({
      calls: 0,
      succeededCalls: 0,
      failedCalls: 0,
      inputTokens: 0,
      cachedInputTokens: 0,
      outputTokens: 0,
      reasoningTokens: 0,
      totalTokens: 0,
      durationMs: 0,
    });
    const addRow = (t: UsageTotals, r: any) => {
      t.calls++;
      if (r.status === "succeeded") t.succeededCalls++;
      else t.failedCalls++;
      t.inputTokens += Number(r.inputTokens ?? 0);
      t.cachedInputTokens += Number(r.cachedInputTokens ?? 0);
      t.outputTokens += Number(r.outputTokens ?? 0);
      t.reasoningTokens += Number(r.reasoningTokens ?? 0);
      t.totalTokens += Number(r.totalTokens ?? 0);
      if (r.endedAt && r.startedAt && r.endedAt >= r.startedAt)
        t.durationMs += Number(r.endedAt - r.startedAt);
    };
    const specs: { key: UsageWindowKey; label: string; since: number }[] = [
      { key: "last5h", label: "Last 5 hours", since: now - 5 * 3600_000 },
      { key: "last24h", label: "Last 24 hours", since: now - 24 * 3600_000 },
      { key: "last7d", label: "Last 7 days", since: now - 7 * 86400_000 },
      { key: "last30d", label: "Last 30 days", since: now - 30 * 86400_000 },
      { key: "allTime", label: "All recorded", since: 0 },
    ];
    return {
      generatedAt: now,
      mode,
      windows: specs.map((spec) => {
        const subset = rows.filter((r) => Number(r.startedAt) >= spec.since);
        const totals = emptyTotals();
        const features = new Map<string, UsageBucket>();
        const stages = new Map<string, UsageBucket>();
        const models = new Map<string, UsageBucket>();
        const agentModels = new Map<string, AgentModelUsageBucket>();
        const sessions = new Set<string>();
        for (const r of subset) {
          addRow(totals, r);
          if (r.attemptId) sessions.add(String(r.attemptId));
          const fk = String(r.feature);
          let fb = features.get(fk);
          if (!fb) {
            fb = {
              ...emptyTotals(),
              key: fk,
              label: featureLabels[fk] ?? fk,
            };
            features.set(fk, fb);
          }
          addRow(fb, r);
          const sk =
            String(r.kind) === "rating-attribution"
              ? "rating-attribution"
              : String(r.stage);
          let sb = stages.get(sk);
          if (!sb) {
            sb = {
              ...emptyTotals(),
              key: sk,
              label: stageLabels[sk] ?? sk,
            };
            stages.set(sk, sb);
          }
          addRow(sb, r);
          const mk = r.model ? String(r.model) : "unspecified";
          let mb = models.get(mk);
          if (!mb) {
            mb = {
              ...emptyTotals(),
              key: mk,
              label: r.model ? String(r.model) : "Unspecified model",
            };
            models.set(mk, mb);
          }
          addRow(mb, r);
          const agentId = agentIdForUsage(fk, sk);
          if (agentId) {
            const amKey = `${agentId}\0${mk}`;
            let amb = agentModels.get(amKey);
            if (!amb) {
              amb = { ...emptyTotals(), agentId, model: mk };
              agentModels.set(amKey, amb);
            }
            addRow(amb, r);
          }
        }
        const sessionCount = sessions.size;
        return {
          ...totals,
          windowKey: spec.key,
          label: spec.label,
          sessions: sessionCount,
          avgCallsPerSession: sessionCount
            ? Math.round((totals.calls / sessionCount) * 10) / 10
            : 0,
          avgTokensPerSession: sessionCount
            ? Math.round(totals.totalTokens / sessionCount)
            : 0,
          byFeature: [...features.values()].sort(
            (a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls,
          ),
          byStage: [...stages.values()].sort(
            (a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls,
          ),
          byModel: [...models.values()].sort(
            (a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls,
          ),
          byAgentModel: [...agentModels.values()].sort(
            (a, b) => b.totalTokens - a.totalTokens || b.calls - a.calls,
          ),
        };
      }),
    };
  }
  async close() {
    await this.flush();
    await this.db.close();
  }
}
const providerTraceStores = new WeakMap<SqlDatabase, TraceStore>();
export async function traces(
  scope: "practice" | "test" = sandboxMode() ? "test" : "practice",
): Promise<TraceStore> {
  const provider = getStorageProvider();
  if (provider) {
    const kind = scope === "test" ? "sandbox-diagnostics" : "diagnostics";
    const sqlDb = await provider.openDatabase(kind);
    let s = providerTraceStores.get(sqlDb);
    if (!s || Object.getPrototypeOf(s) !== TraceStore.prototype) {
      s = new TraceStore(sqlDb, scope);
      providerTraceStores.set(sqlDb, s);
    } else if (s.scope !== scope) {
      throw new Error("Practice and test diagnostics must use separate databases.");
    }
    await s.ready();
    return s;
  }
  const file = traceFile(scope === "test");
  const stores = (shared.duoTraceStores ??= new Map<string, TraceStore>());
  let store = stores.get(file);
  if (store && Object.getPrototypeOf(store) !== TraceStore.prototype) {
    try {
      await store.close();
    } catch {
      /* Ignore already-closed handles. */
    }
    stores.delete(file);
    store = undefined;
  }
  if (!store) stores.set(file, (store = new TraceStore(file, scope)));
  await store.ready();
  return store;
}
export async function closeProfileTraceStores(profileId: string) {
  const stores = shared.duoTraceStores;
  if (!stores) return;
  for (const file of [
    diagnosticsFileFor(profileId, false),
    diagnosticsFileFor(profileId, true),
  ]) {
    const store = stores.get(file);
    if (store) {
      try {
        await store.close();
      } catch {
        /* Ignore already-closed handles. */
      }
      stores.delete(file);
    }
  }
}
export class AgentTrace {
  constructor(
    public store: TraceStore | undefined,
    public id: string,
    public rootId: string,
    public mode: "practice" | "test",
    public attemptId?: string,
    public subjectId?: string,
  ) {}
  event(kind: string, data: unknown) {
    void safeAsync(() => this.store?.event(this.id, kind, data), this.store);
  }
  update(data: Parameters<TraceStore["update"]>[1]) {
    void safeAsync(() => this.store?.update(this.id, data), this.store);
  }
  finish(status: Exclude<TraceStatus, "running">, error?: string) {
    return safeAsync(() => this.store?.finish(this.id, status, error), this.store).then(
      () => undefined,
    );
  }
}
export function currentTrace() {
  return traceScope.getStore();
}
export async function startTrace(meta: TraceMeta, store?: TraceStore) {
  const parent = currentTrace();
  const target = store ?? parent?.store;
  const resolved = await safeAsync(async () => {
    const resolvedStore = target ?? (await traces());
    return resolvedStore.start(meta, parent);
  }, target);
  return (
    resolved ??
    new AgentTrace(
      undefined,
      randomUUID(),
      parent?.rootId ?? randomUUID(),
      meta.mode ?? parent?.mode ?? "practice",
      meta.attemptId ?? parent?.attemptId,
      meta.subjectId ?? parent?.subjectId,
    )
  );
}
export async function traced<T>(
  meta: TraceMeta,
  fn: (trace: AgentTrace) => Promise<T>,
  store?: TraceStore,
): Promise<T> {
  const trace = await startTrace(meta, store);
  return traceScope.run(trace, async () => {
    try {
      const value = await fn(trace);
      await trace.finish("succeeded");
      return value;
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      const status =
        (e as any)?.traceStatus ??
        (/too long|did not respond in time/.test(message)
          ? "timed-out"
          : "failed");
      await trace.finish(status, message);
      throw e;
    }
  });
}
export async function tracedRoot<T>(
  meta: TraceMeta,
  fn: (trace: AgentTrace) => Promise<T>,
  store?: TraceStore,
): Promise<T> {
  return traceScope.exit(() => traced(meta, fn, store));
}
