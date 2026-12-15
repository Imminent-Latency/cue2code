import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { openNodeSqlite, type SqlDatabase, type SqlStatement, type SqlValue } from "./db";
import { ALL_LANGUAGE_IDS, type LanguageId } from "./languages";
import { hasCapability } from "./platform/capabilities";
import { stripSystemsCheckMissionForStorage } from "./problem-content";
import { defaultEntryPath, listRunnableEntries, normalizeProjectPath } from "./aoc-project";
import { aocDatabase } from "./aoc-store";
import { aocWorkspacesRoot } from "./practice-storage.mjs";
import { normalizePromptbookThreadId } from "./promptbook";
import type {
  AocActivityEventKind,
  AocExampleCase,
  AocHelpEntry,
  AocRunResult,
} from "./aoc-types";
import {
  defaultSystemsCheckManifest,
  missionFolderName,
  SYSTEMSCHECK_MAX_MISSION,
  systemsCheckStarterSource,
  type SystemsCheckActivityEvent,
  type SystemsCheckActivitySummary,
  type SystemsCheckManifest,
  type SystemsCheckMissionRecord,
  type SystemsCheckMissionSummary,
  type SystemsCheckPart,
  type SystemsCheckProjectSnapshot,
  type SystemsCheckSessionLeaveReason,
  type SystemsCheckSessionRecord,
  type SystemsCheckSnapshotMeta,
  type SystemsCheckSolutionRecord,
  type SystemsCheckSubmission,
} from "./systemscheck-types";
import {
  createScWorkspaceFile,
  createScWorkspaceFolder,
  deleteScWorkspacePath,
  ensureScMissionWorkspace,
  readScWorkspaceSnapshot,
  renameScWorkspacePath,
  resetScWorkspaceStarter,
  scMissionStarterFile,
  scProjectDirFor,
  scWorkspaceHasCustomCode,
  syncScInputToWorkspace,
  writeScWorkspaceFile,
} from "./systemscheck-workspace";
import {
  createDbProjectFile,
  createDbProjectFolder,
  deleteDbProjectPath,
  readDbProject,
  renameDbProjectPath,
  writeDbProjectFile,
  type DbProjectScope,
} from "./db-project-fs";

const MAX_STORED_RUNS = 20;
const MAX_EVENT_TEXT_CHARS = 32_768;
const CODE_FILE_RE = /\.(java|cpp|cc|cxx|hpp|hh|hxx|h|py|js|mjs|ts|mts|rs)$/i;

function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function truncateEventText(
  text: string | undefined,
  maxChars = MAX_EVENT_TEXT_CHARS,
): { value: string; bytes: number; truncated: boolean } {
  const raw = text ?? "";
  const bytes = Buffer.byteLength(raw, "utf8");
  if (raw.length <= maxChars) {
    return { value: raw, bytes, truncated: false };
  }
  return {
    value: raw.slice(0, maxChars),
    bytes,
    truncated: true,
  };
}

function countLines(text: string): number {
  if (!text) return 0;
  return text.split(/\r?\n/).length;
}

function isStarterEquivalent(
  language: LanguageId,
  mission: number,
  source: string | undefined,
): boolean {
  const trimmed = (source ?? "").trim();
  if (!trimmed) return true;
  return trimmed === systemsCheckStarterSource(language, mission).trim();
}

function validateMissionNum(mission: number) {
  if (
    !Number.isInteger(mission) ||
    mission < 1 ||
    mission > SYSTEMSCHECK_MAX_MISSION
  ) {
    throw new Error("Invalid Systems Check mission.");
  }
}

export type FetchedSystemsCheckMissionInput = {
  mission: number;
  title: string;
  publishedDate?: string;
  parts: SystemsCheckPart[];
  hasInputLink?: boolean;
  examples?: AocExampleCase[];
  fetchedAt?: number;
};

export type SystemsCheckHydratedSnapshot = SystemsCheckSnapshotMeta & {
  files: Record<string, string>;
  folders: string[];
};

export class SystemsCheckStore {
  readonly db: SqlDatabase;
  workspaceRoot: string;
  private initPromise?: Promise<void>;
  private initializing = false;

  constructor(dbOrFile: string | SqlDatabase, workspaceRoot?: string) {
    if (workspaceRoot) {
      this.workspaceRoot = path.resolve(/* turbopackIgnore: true */ workspaceRoot);
    } else if (typeof dbOrFile !== "string" || dbOrFile === ":memory:") {
      this.workspaceRoot = mkdtempSync(
        path.join(os.tmpdir(), "cue2code-sc-ws-"),
      );
    } else {
      this.workspaceRoot = aocWorkspacesRoot();
    }
    mkdirSync(this.workspaceRoot, { recursive: true });
    this.db =
      typeof dbOrFile === "string" ? openNodeSqlite(dbOrFile) : dbOrFile;
  }

  static async open(
    dbOrFile: string | SqlDatabase,
    workspaceRoot?: string,
  ): Promise<SystemsCheckStore> {
    return new SystemsCheckStore(dbOrFile, workspaceRoot).ready();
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
        CREATE TABLE IF NOT EXISTS sc_meta(
          key TEXT PRIMARY KEY,
          value TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sc_missions(
          mission INTEGER PRIMARY KEY,
          data TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sc_project_files(
          mission INTEGER NOT NULL,
          language TEXT NOT NULL,
          path TEXT NOT NULL,
          content TEXT NOT NULL,
          updated_at INTEGER NOT NULL,
          PRIMARY KEY(mission, language, path)
        );
        CREATE TABLE IF NOT EXISTS sc_project_folders(
          mission INTEGER NOT NULL,
          language TEXT NOT NULL,
          path TEXT NOT NULL,
          PRIMARY KEY(mission, language, path)
        );
        CREATE TABLE IF NOT EXISTS sc_file_blobs(
          sha256 TEXT PRIMARY KEY,
          content TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          created_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sc_snapshots(
          id TEXT PRIMARY KEY,
          mission INTEGER NOT NULL,
          language TEXT NOT NULL,
          manifest_sha256 TEXT NOT NULL,
          manifest_json TEXT NOT NULL,
          file_count INTEGER NOT NULL,
          code_files INTEGER NOT NULL,
          code_lines INTEGER NOT NULL,
          code_bytes INTEGER NOT NULL,
          has_custom_code INTEGER NOT NULL DEFAULT 0,
          created_at INTEGER NOT NULL,
          UNIQUE(mission, language, manifest_sha256)
        );
        CREATE TABLE IF NOT EXISTS sc_sessions(
          id TEXT PRIMARY KEY,
          mission INTEGER NOT NULL,
          opened_at INTEGER NOT NULL,
          left_at INTEGER,
          last_seen_at INTEGER NOT NULL,
          elapsed_ms INTEGER,
          active_ms INTEGER NOT NULL DEFAULT 0,
          open_language TEXT NOT NULL,
          leave_language TEXT,
          open_part INTEGER NOT NULL,
          leave_part INTEGER,
          open_solved_parts INTEGER NOT NULL DEFAULT 0,
          leave_solved_parts INTEGER,
          open_snapshot_id TEXT REFERENCES sc_snapshots(id),
          leave_snapshot_id TEXT REFERENCES sc_snapshots(id),
          leave_reason TEXT
        );
        CREATE TABLE IF NOT EXISTS sc_solutions(
          id TEXT PRIMARY KEY,
          mission INTEGER NOT NULL,
          part INTEGER NOT NULL,
          language TEXT NOT NULL,
          entry_path TEXT,
          answer TEXT NOT NULL,
          submission_id TEXT,
          session_id TEXT,
          snapshot_id TEXT NOT NULL REFERENCES sc_snapshots(id),
          captured_at INTEGER NOT NULL
        );
        CREATE TABLE IF NOT EXISTS sc_activity_events(
          id TEXT PRIMARY KEY,
          mission INTEGER NOT NULL,
          part INTEGER,
          language TEXT,
          kind TEXT NOT NULL,
          session_id TEXT,
          entity_id TEXT,
          snapshot_id TEXT REFERENCES sc_snapshots(id),
          occurred_at INTEGER NOT NULL,
          payload_json TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS sc_sessions_mission_idx
          ON sc_sessions(mission, opened_at DESC);
        CREATE INDEX IF NOT EXISTS sc_solutions_mission_idx
          ON sc_solutions(mission, part, captured_at DESC);
        CREATE INDEX IF NOT EXISTS sc_events_mission_idx
          ON sc_activity_events(mission, occurred_at DESC);
        CREATE INDEX IF NOT EXISTS sc_events_entity_idx
          ON sc_activity_events(entity_id, kind);
      `);
    } finally {
      this.initializing = false;
    }
  }

  private transaction<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.transaction(fn);
  }

  async getManifest(): Promise<SystemsCheckManifest> {
    await this.ready();
    const row = await this.db.get<{ value: string }>(
      "SELECT value FROM sc_meta WHERE key = 'manifest'",
    );
    if (!row) return defaultSystemsCheckManifest();
    try {
      return JSON.parse(row.value) as SystemsCheckManifest;
    } catch {
      return defaultSystemsCheckManifest();
    }
  }

  async saveManifest(manifest: SystemsCheckManifest): Promise<SystemsCheckManifest> {
    await this.ready();
    const sanitized: SystemsCheckManifest = {
      isSignedIn: Boolean(manifest.isSignedIn),
      ...(manifest.username ? { username: manifest.username } : {}),
      missions: Array.isArray(manifest.missions) ? manifest.missions : [],
      fetchedAt: manifest.fetchedAt ?? Date.now(),
    };
    await this.db.run(
      "INSERT INTO sc_meta(key, value) VALUES('manifest', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [JSON.stringify(sanitized)],
    );
    return sanitized;
  }

  private async readStoredMission(
    mission: number,
  ): Promise<SystemsCheckMissionRecord | undefined> {
    const row = await this.db.get<{ data: string }>(
      "SELECT data FROM sc_missions WHERE mission = ?",
      [mission],
    );
    if (!row) return undefined;
    try {
      return JSON.parse(row.data) as SystemsCheckMissionRecord;
    } catch {
      return undefined;
    }
  }

  private async writeMission(
    record: SystemsCheckMissionRecord,
  ): Promise<SystemsCheckMissionRecord> {
    validateMissionNum(record.mission);
    const clean = stripSystemsCheckMissionForStorage({
      ...record,
      updatedAt: Date.now(),
    });
    await this.db.run(
      "INSERT INTO sc_missions(mission, data) VALUES(?, ?) ON CONFLICT(mission) DO UPDATE SET data = excluded.data",
      [clean.mission, JSON.stringify(clean)],
    );
    return clean;
  }

  private makeInitialMission(
    mission: number,
    defaultLanguage: LanguageId = "java",
  ): SystemsCheckMissionRecord {
    return {
      mission,
      title: `Mission ${mission}`,
      parts: [{ part: 1, locked: false, solved: false, hasSubmitForm: false }],
      hasInputLink: false,
      examples: [],
      activeLanguage: defaultLanguage,
      activePart: 1,
      sources: {
        java: systemsCheckStarterSource("java", mission),
        cpp: systemsCheckStarterSource("cpp", mission),
        python: systemsCheckStarterSource("python", mission),
        javascript: systemsCheckStarterSource("javascript", mission),
        typescript: systemsCheckStarterSource("typescript", mission),
        rust: systemsCheckStarterSource("rust", mission),
        csharp: systemsCheckStarterSource("csharp", mission),
      },
      runs: [],
      submissions: [],
      help: [],
      updatedAt: Date.now(),
    };
  }

  async getMission(
    mission: number,
    defaultLanguage: LanguageId = "java",
  ): Promise<SystemsCheckMissionRecord> {
    await this.ready();
    validateMissionNum(mission);
    const existing = await this.readStoredMission(mission);
    if (existing) {
      return {
        ...existing,
        parts: existing.parts?.length
          ? existing.parts
          : [{ part: 1, locked: false, solved: false, hasSubmitForm: false }],
        examples: existing.examples ?? [],
        sources: {
          java: existing.sources?.java ?? systemsCheckStarterSource("java", mission),
          cpp: existing.sources?.cpp ?? systemsCheckStarterSource("cpp", mission),
          python: existing.sources?.python ?? systemsCheckStarterSource("python", mission),
          javascript:
            existing.sources?.javascript ??
            systemsCheckStarterSource("javascript", mission),
          typescript:
            existing.sources?.typescript ??
            systemsCheckStarterSource("typescript", mission),
          rust: existing.sources?.rust ?? systemsCheckStarterSource("rust", mission),
          csharp:
            existing.sources?.csharp ?? systemsCheckStarterSource("csharp", mission),
        },
        runs: existing.runs ?? [],
        submissions: existing.submissions ?? [],
        help: existing.help ?? [],
      };
    }
    return this.makeInitialMission(mission, defaultLanguage);
  }

  async listMissionSummaries(): Promise<SystemsCheckMissionSummary[]> {
    await this.ready();
    const rows = await this.db.all<{ mission: number; data: string }>(
      "SELECT mission, data FROM sc_missions ORDER BY mission",
    );
    const vfsRows = await this.db.all<{
      mission: number;
      language: LanguageId;
      path: string;
      content: string;
    }>("SELECT mission, language, path, content FROM sc_project_files");

    const vfsCustom = new Set<number>();
    for (const r of vfsRows) {
      if (r.path === "input.txt") continue;
      const starter = scMissionStarterFile(r.language, r.mission);
      if (
        r.path !== starter.path ||
        !isStarterEquivalent(r.language, r.mission, r.content)
      ) {
        vfsCustom.add(r.mission);
      }
    }

    const runEventCounts = new Map<number, number>();
    const eventCountRows = await this.db.all<{ mission: number; cnt: number }>(
      "SELECT mission, COUNT(*) AS cnt FROM sc_activity_events WHERE kind IN ('run', 'test-run') GROUP BY mission",
    );
    for (const r of eventCountRows) {
      runEventCounts.set(r.mission, Number(r.cnt ?? 0));
    }

    return rows.map((row) => {
      const m = JSON.parse(row.data) as SystemsCheckMissionRecord;
      const parts = Array.isArray(m.parts) ? m.parts : [];
      const solvedParts = parts.filter((p) => p.solved).length;
      const hasLegacyCustom = ALL_LANGUAGE_IDS.some(
        (lang) => !isStarterEquivalent(lang, m.mission, m.sources?.[lang]),
      );
      const hasCode = Boolean(
        (hasCapability("aocWorkspaces") &&
          scWorkspaceHasCustomCode(m.mission, this.workspaceRoot)) ||
          vfsCustom.has(m.mission) ||
          hasLegacyCustom,
      );
      return {
        mission: m.mission,
        title: m.title || `Mission ${m.mission}`,
        solvedParts,
        totalParts: Math.max(1, parts.length),
        hasInput: Boolean(m.hasPuzzleInput || m.puzzleInputSha256),
        hasCode,
        runCount: Math.max(m.runs?.length ?? 0, runEventCounts.get(m.mission) ?? 0),
        submissionCount: m.submissions?.length ?? 0,
        lastLanguage: m.activeLanguage,
        updatedAt: m.updatedAt ?? 0,
      };
    });
  }

  async saveFetchedMission(
    payload: FetchedSystemsCheckMissionInput,
    defaultLanguage: LanguageId = "java",
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(payload.mission, defaultLanguage);
      const prevByPart = new Map(current.parts.map((p) => [p.part, p]));
      const incomingParts = (payload.parts ?? []).map((p) => {
        const prev = prevByPart.get(p.part);
        const htmlSha256 = p.html ? sha256Hex(p.html) : prev?.htmlSha256;
        const solved = Boolean(p.solved || prev?.solved);
        const solvedAnswer = p.solvedAnswer ?? prev?.solvedAnswer;
        return {
          part: p.part,
          ...(htmlSha256 ? { htmlSha256 } : {}),
          ...(p.statText ? { statText: p.statText } : {}),
          locked: Boolean(p.locked),
          ...(p.lockedMessage ? { lockedMessage: p.lockedMessage } : {}),
          solved,
          ...(solvedAnswer ? { solvedAnswer } : {}),
          hasSubmitForm: Boolean(p.hasSubmitForm),
        };
      });

      const mergedParts = incomingParts.length > 0 ? incomingParts : current.parts;
      const firstUnsolved = mergedParts.find((p) => !p.locked && !p.solved)?.part;
      const activePart = firstUnsolved ?? mergedParts[0]?.part ?? current.activePart;

      return this.writeMission({
        ...current,
        title: payload.title || current.title,
        ...(payload.publishedDate ? { publishedDate: payload.publishedDate } : {}),
        parts: mergedParts,
        hasInputLink: Boolean(payload.hasInputLink ?? current.hasInputLink),
        activePart,
        fetchedAt: payload.fetchedAt ?? Date.now(),
      });
    });
  }

  async saveInput(
    mission: number,
    input: string,
    source: "bridge" | "manual",
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission);
      const updated = await this.writeMission({
        ...current,
        hasPuzzleInput: input.length > 0,
        puzzleInputSha256: input ? sha256Hex(input) : undefined,
        puzzleInputSource: source,
        puzzleInputFetchedAt: Date.now(),
      });
      if (hasCapability("aocWorkspaces")) {
        for (const lang of ["java", "cpp", "python"] as LanguageId[]) {
          syncScInputToWorkspace(mission, lang, input, this.workspaceRoot);
        }
      }
      return updated;
    });
  }

  async saveCode(
    mission: number,
    language: LanguageId,
    source: string,
    activePart?: number,
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission, language);
      const updated = await this.writeMission({
        ...current,
        activeLanguage: language,
        activePart: activePart ?? current.activePart,
        sources: {
          ...current.sources,
          [language]: source,
        },
      });
      if (!hasCapability("aocWorkspaces")) {
        const initRow = await this.db.get(
          "SELECT 1 FROM sc_meta WHERE key = ?",
          [`db-init:sc:${mission}:${language}`],
        );
        if (initRow) {
          const entryPath =
            current.entryFiles?.[language] ?? defaultEntryPath(language, mission);
          const scope = await this.buildDbProjectScope(mission, language, updated);
          await writeDbProjectFile(scope, entryPath, source);
        }
      }
      return updated;
    });
  }

  async touchActiveSelection(
    mission: number,
    language: LanguageId,
    activePart?: number,
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission, language);
      return this.writeMission({
        ...current,
        activeLanguage: language,
        activePart: activePart ?? current.activePart,
      });
    });
  }

  async resetCode(
    mission: number,
    language: LanguageId,
    meta?: { sessionId?: string },
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const now = Date.now();
      const current = await this.getMission(mission, language);
      const preSnap = await this.captureWorkspaceSnapshotInTx(mission, language, now);
      const starterSource = systemsCheckStarterSource(language, mission);
      const updated = await this.writeMission({
        ...current,
        activeLanguage: language,
        sources: {
          ...current.sources,
          [language]: starterSource,
        },
      });
      if (!hasCapability("aocWorkspaces")) {
        const initRow = await this.db.get(
          "SELECT 1 FROM sc_meta WHERE key = ?",
          [`db-init:sc:${mission}:${language}`],
        );
        if (initRow) {
          const starter = scMissionStarterFile(language, mission);
          const scope = await this.buildDbProjectScope(mission, language, updated);
          await writeDbProjectFile(scope, starter.path, starter.content, now);
        }
      }
      await this.insertActivityEventInTx({
        mission,
        part: current.activePart,
        language,
        kind: "workspace-reset",
        sessionId: meta?.sessionId,
        snapshotId: preSnap.id,
        occurredAt: now,
        payload: {
          scope: "mission-code",
          preCodeLines: preSnap.codeLines,
          preCodeBytes: preSnap.codeBytes,
          hadCustomCode: preSnap.hasCustomCode,
        },
      });
      return updated;
    });
  }

  async saveExamples(
    mission: number,
    examples: AocExampleCase[],
    meta?: { sessionId?: string },
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission);
      const customExamples = examples.filter((ex) => ex.source !== "scraped");
      const updated = await this.writeMission({
        ...current,
        examples: customExamples,
      });
      await this.insertActivityEventInTx({
        mission,
        part: current.activePart,
        language: current.activeLanguage,
        kind: "examples-saved",
        sessionId: meta?.sessionId,
        occurredAt: Date.now(),
        payload: {
          count: customExamples.length,
          labels: customExamples.map((e) => e.label),
        },
      });
      return updated;
    });
  }

  async clearRuns(mission: number): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission);
      return this.writeMission({ ...current, runs: [] });
    });
  }

  async appendRuns(
    mission: number,
    newRuns: AocRunResult[],
    meta?: { sessionId?: string; activeFile?: string; language?: LanguageId },
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission, meta?.language ?? "java");
      const snapshotsByLang = new Map<LanguageId, SystemsCheckSnapshotMeta>();
      const enrichedResults: AocRunResult[] = [];

      for (const r of newRuns) {
        const lang = r.language ?? meta?.language ?? current.activeLanguage;
        let snap = snapshotsByLang.get(lang);
        if (!snap) {
          snap = await this.captureWorkspaceSnapshotInTx(
            mission,
            lang,
            r.ranAt || Date.now(),
          );
          snapshotsByLang.set(lang, snap);
        }
        const sessionId = r.sessionId ?? meta?.sessionId;
        const enriched: AocRunResult = {
          ...r,
          snapshotId: r.snapshotId ?? snap.id,
          ...(sessionId ? { sessionId } : {}),
        };
        const out = truncateEventText(r.stdout);
        const err = truncateEventText(r.stderr);
        const compErr =
          r.compileError !== undefined
            ? truncateEventText(r.compileError)
            : undefined;

        await this.insertActivityEventInTx({
          mission,
          part: r.part,
          language: lang,
          kind: r.targetKind === "example" ? "test-run" : "run",
          sessionId,
          entityId: r.id,
          snapshotId: enriched.snapshotId,
          occurredAt: r.ranAt || Date.now(),
          payload: {
            targetKind: r.targetKind,
            ...(r.targetId ? { targetId: r.targetId } : {}),
            targetLabel: r.targetLabel,
            status: r.status,
            ...(r.command ? { command: r.command } : {}),
            ...(r.args ? { args: r.args } : {}),
            ...(r.entryPath ? { entryPath: r.entryPath } : {}),
            ...(meta?.activeFile ? { activeFile: meta.activeFile } : {}),
            ...(r.exitCode !== undefined ? { exitCode: r.exitCode } : {}),
            ...(r.answer !== undefined ? { answer: r.answer } : {}),
            ...(r.expected !== undefined ? { expected: r.expected } : {}),
            ...(r.matched !== undefined ? { matched: r.matched } : {}),
            ...(r.compileMs !== undefined ? { compileMs: r.compileMs } : {}),
            ...(r.runMs !== undefined ? { runMs: r.runMs } : {}),
            stdout: out.value,
            stdoutBytes: out.bytes,
            stdoutTruncated: Boolean(r.stdoutTruncated || out.truncated),
            stderr: err.value,
            stderrBytes: err.bytes,
            stderrTruncated: Boolean(r.stderrTruncated || err.truncated),
            ...(compErr
              ? {
                  compileError: compErr.value,
                  compileErrorBytes: compErr.bytes,
                  compileErrorTruncated: compErr.truncated,
                }
              : {}),
          },
        });
        enrichedResults.push(enriched);
      }

      const runs = [...current.runs, ...enrichedResults].slice(-MAX_STORED_RUNS);
      return this.writeMission({ ...current, runs });
    });
  }

  async recordSubmission(
    mission: number,
    submission: SystemsCheckSubmission,
    meta?: {
      language?: LanguageId;
      entryPath?: string;
      activeFile?: string;
      sessionId?: string;
    },
  ): Promise<SystemsCheckMissionRecord> {
    return this.transaction(async () => {
      const current = await this.getMission(mission, meta?.language ?? "java");
      const language =
        submission.language ?? meta?.language ?? current.activeLanguage;
      const entryPath =
        submission.entryPath ??
        meta?.entryPath ??
        current.entryFiles?.[language] ??
        defaultEntryPath(language, mission);
      const sessionId = submission.sessionId ?? meta?.sessionId;
      const submittedAt = submission.submittedAt || Date.now();
      const snap = await this.captureWorkspaceSnapshotInTx(
        mission,
        language,
        submittedAt,
      );

      const enriched: SystemsCheckSubmission = {
        ...submission,
        submittedAt,
        language,
        entryPath,
        snapshotId: submission.snapshotId ?? snap.id,
        ...(sessionId ? { sessionId } : {}),
      };

      const submissions = [...current.submissions, enriched];
      let activePart = current.activePart;
      const parts = current.parts.map((p) => {
        if (p.part !== enriched.part) return p;
        if (enriched.verdict === "correct") {
          return { ...p, solved: true, solvedAnswer: enriched.answer };
        }
        if (enriched.verdict === "already-solved") {
          return { ...p, solved: true };
        }
        return p;
      });
      if (enriched.verdict === "correct") {
        const nextUnlocked = parts.find((p) => p.part > enriched.part && !p.locked);
        if (nextUnlocked) activePart = nextUnlocked.part;
      }

      const updated = await this.writeMission({
        ...current,
        parts,
        activePart,
        submissions,
      });

      await this.insertActivityEventInTx({
        mission,
        part: enriched.part,
        language,
        kind: "submission",
        sessionId,
        entityId: enriched.id,
        snapshotId: snap.id,
        occurredAt: submittedAt,
        payload: {
          verdict: enriched.verdict,
          answer: enriched.answer,
          message: enriched.message,
          ...(enriched.waitSeconds !== undefined
            ? { waitSeconds: enriched.waitSeconds }
            : {}),
          entryPath,
          ...(meta?.activeFile ? { activeFile: meta.activeFile } : {}),
        },
      });

      const shouldCaptureSolution =
        enriched.verdict === "correct" ||
        (enriched.verdict === "already-solved" &&
          !(await this.db.get(
            "SELECT 1 FROM sc_solutions WHERE mission = ? AND part = ? AND language = ?",
            [mission, enriched.part, language],
          )));

      if (shouldCaptureSolution) {
        const dup = await this.db.get<{ id: string }>(
          "SELECT id FROM sc_solutions WHERE mission = ? AND part = ? AND language = ? AND snapshot_id = ?",
          [mission, enriched.part, language, snap.id],
        );
        if (!dup) {
          const solutionId = randomUUID();
          await this.db.run(
            `INSERT INTO sc_solutions(id, mission, part, language, entry_path, answer, submission_id, session_id, snapshot_id, captured_at)
             VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [
              solutionId,
              mission,
              enriched.part,
              language,
              entryPath ?? null,
              enriched.answer,
              enriched.id,
              sessionId ?? null,
              snap.id,
              submittedAt,
            ],
          );
          await this.insertActivityEventInTx({
            mission,
            part: enriched.part,
            language,
            kind: "solution-captured",
            sessionId,
            entityId: solutionId,
            snapshotId: snap.id,
            occurredAt: submittedAt,
            payload: {
              part: enriched.part,
              language,
              entryPath,
              answer: enriched.answer,
              verdict: enriched.verdict,
              submissionId: enriched.id,
              codeFiles: snap.codeFiles,
              codeLines: snap.codeLines,
              codeBytes: snap.codeBytes,
            },
          });
        }
      }

      return updated;
    });
  }

  async getHelp(mission: number): Promise<AocHelpEntry[]> {
    return (await this.getMission(mission)).help;
  }

  async upsertHelp(mission: number, entry: AocHelpEntry): Promise<AocHelpEntry[]> {
    return this.transaction(async () => {
      const current = await this.getMission(mission, entry.language);
      const idx = current.help.findIndex((h) => h.id === entry.id);
      const existing = idx >= 0 ? current.help[idx] : undefined;

      const snapshotId =
        entry.snapshotId ??
        existing?.snapshotId ??
        (
          await this.captureWorkspaceSnapshotInTx(
            mission,
            entry.language,
            entry.askedAt || Date.now(),
          )
        ).id;
      const part = entry.part ?? existing?.part ?? current.activePart;
      const activeFile = entry.activeFile ?? existing?.activeFile;
      const entryPath =
        entry.entryPath ??
        existing?.entryPath ??
        current.entryFiles?.[entry.language];
      const sessionId = entry.sessionId ?? existing?.sessionId;
      const threadId = entry.threadId ?? existing?.threadId;

      const storedEntry: AocHelpEntry = {
        ...entry,
        ...(part ? { part } : {}),
        ...(activeFile ? { activeFile } : {}),
        ...(entryPath ? { entryPath } : {}),
        snapshotId,
        ...(sessionId ? { sessionId } : {}),
        ...(threadId ? { threadId } : {}),
      };

      const help =
        idx >= 0
          ? current.help.map((h, i) => (i === idx ? storedEntry : h))
          : [...current.help, storedEntry];
      await this.writeMission({ ...current, help });

      await this.insertHelpEventIfMissingInTx({
        mission,
        part,
        language: storedEntry.language,
        kind: "help-asked",
        sessionId,
        entityId: storedEntry.id,
        snapshotId,
        occurredAt: storedEntry.askedAt || Date.now(),
        payload: {
          question: storedEntry.question,
          ...(threadId ? { threadId } : {}),
          ...(storedEntry.editor ? { editor: storedEntry.editor } : {}),
          ...(activeFile ? { activeFile } : {}),
          ...(entryPath ? { entryPath } : {}),
        },
      });

      if (storedEntry.state === "ready") {
        const answeredAt = storedEntry.generatedAt ?? Date.now();
        await this.insertHelpEventIfMissingInTx({
          mission,
          part,
          language: storedEntry.language,
          kind: "help-answered",
          sessionId,
          entityId: storedEntry.id,
          snapshotId,
          occurredAt: answeredAt,
          payload: {
            question: storedEntry.question,
            ...(threadId ? { threadId } : {}),
            ...(storedEntry.answer !== undefined
              ? { answer: storedEntry.answer }
              : {}),
            ...(storedEntry.kind ? { helpKind: storedEntry.kind } : {}),
            ...(storedEntry.topics ? { topics: storedEntry.topics } : {}),
            ...(storedEntry.sources ? { sources: storedEntry.sources } : {}),
            ...(storedEntry.model ? { model: storedEntry.model } : {}),
            ...(storedEntry.effort ? { effort: storedEntry.effort } : {}),
            ...(storedEntry.generatedAt !== undefined
              ? {
                  durationMs: Math.max(
                    0,
                    storedEntry.generatedAt - storedEntry.askedAt,
                  ),
                }
              : {}),
            ...(storedEntry.editor ? { editor: storedEntry.editor } : {}),
            ...(activeFile ? { activeFile } : {}),
            ...(entryPath ? { entryPath } : {}),
          },
        });
      } else if (storedEntry.state === "failed") {
        const failedAt = Date.now();
        await this.insertHelpEventIfMissingInTx({
          mission,
          part,
          language: storedEntry.language,
          kind: "help-failed",
          sessionId,
          entityId: storedEntry.id,
          snapshotId,
          occurredAt: failedAt,
          payload: {
            question: storedEntry.question,
            ...(threadId ? { threadId } : {}),
            ...(storedEntry.error ? { error: storedEntry.error } : {}),
            durationMs: Math.max(0, failedAt - storedEntry.askedAt),
            ...(activeFile ? { activeFile } : {}),
            ...(entryPath ? { entryPath } : {}),
          },
        });
      }

      return help;
    });
  }

  async markPendingHelpStopped(
    mission: number,
    reason = "Stopped by user.",
  ): Promise<AocHelpEntry[]> {
    return this.transaction(async () => {
      const current = await this.getMission(mission);
      let changed = false;
      const now = Date.now();
      const help: AocHelpEntry[] = [];
      for (const h of current.help) {
        if (h.state === "pending") {
          changed = true;
          const stopped: AocHelpEntry = {
            ...h,
            state: "failed",
            error: reason,
          };
          await this.insertHelpEventIfMissingInTx({
            mission,
            part: h.part ?? current.activePart,
            language: h.language,
            kind: "help-failed",
            sessionId: h.sessionId,
            entityId: h.id,
            snapshotId: h.snapshotId,
            occurredAt: now,
            payload: {
              question: h.question,
              ...(h.threadId ? { threadId: h.threadId } : {}),
              error: reason,
              durationMs: Math.max(0, now - h.askedAt),
              ...(h.activeFile ? { activeFile: h.activeFile } : {}),
              ...(h.entryPath ? { entryPath: h.entryPath } : {}),
            },
          });
          help.push(stopped);
        } else {
          help.push(h);
        }
      }
      if (changed) {
        await this.writeMission({ ...current, help });
      }
      return help;
    });
  }

  async clearHelp(
    mission: number,
    meta?: { sessionId?: string; threadId?: string },
  ): Promise<AocHelpEntry[]> {
    return this.transaction(async () => {
      const current = await this.getMission(mission);
      const targetThread = meta?.threadId
        ? normalizePromptbookThreadId(meta.threadId)
        : undefined;
      const cleared = targetThread
        ? current.help.filter(
            (h) => normalizePromptbookThreadId(h.threadId) === targetThread,
          )
        : current.help;
      const remaining = targetThread
        ? current.help.filter(
            (h) => normalizePromptbookThreadId(h.threadId) !== targetThread,
          )
        : [];
      await this.writeMission({ ...current, help: remaining });
      if (cleared.length > 0) {
        await this.insertActivityEventInTx({
          mission,
          part: current.activePart,
          language: current.activeLanguage,
          kind: "help-cleared",
          sessionId: meta?.sessionId,
          occurredAt: Date.now(),
          payload: {
            clearedCount: cleared.length,
            ...(targetThread ? { threadId: targetThread } : {}),
          },
        });
      }
      return remaining;
    });
  }

  async ensureProjectForMission(
    mission: number,
    language: LanguageId,
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    if (!hasCapability("aocWorkspaces")) {
      return this.getDbProject(mission, language);
    }

    const initKey = `ws_init:systemscheck:${mission}:${language}`;
    return this.transaction(async () => {
      const row = await this.db.get<{ value: string }>(
        "SELECT value FROM sc_meta WHERE key = ?",
        [initKey],
      );
      if (row) {
        return ensureScMissionWorkspace(mission, language, {
          rootBase: this.workspaceRoot,
          alreadyInitialized: true,
        });
      }

      const snapshot = ensureScMissionWorkspace(mission, language, {
        rootBase: this.workspaceRoot,
        alreadyInitialized: false,
      });
      await this.db.run(
        "INSERT INTO sc_meta(key, value) VALUES(?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
        [initKey],
      );

      const existing = await this.readStoredMission(mission);
      if (existing) {
        const savedEntry = existing.entryFiles?.[language];
        if (!savedEntry || snapshot.files[savedEntry] === undefined) {
          const defEntry = defaultEntryPath(language, mission);
          const nextEntry =
            snapshot.files[defEntry] !== undefined
              ? defEntry
              : (listRunnableEntries(language, snapshot.files, mission)[0] ??
                defEntry);
          await this.writeMission({
            ...existing,
            entryFiles: {
              ...existing.entryFiles,
              [language]: nextEntry,
            },
          });
        }
      }
      return snapshot;
    });
  }

  private async buildDbProjectScope(
    mission: number,
    language: LanguageId,
    storedMission?: SystemsCheckMissionRecord | null,
  ): Promise<DbProjectScope> {
    const stored = storedMission ?? (await this.readStoredMission(mission));
    return {
      db: this.db,
      filesTable: "sc_project_files",
      foldersTable: "sc_project_folders",
      metaTable: "sc_meta",
      scopeColumn: "mission",
      scopeValue: mission,
      language,
      pathPrefix: "",
      initMetaKey: `db-init:sc:${mission}:${language}`,
      starter: scMissionStarterFile(language, mission),
      fallbackStarterContent: stored?.sources?.[language],
    };
  }

  private async getDbProject(
    mission: number,
    language: LanguageId,
  ): Promise<SystemsCheckProjectSnapshot> {
    const scope = await this.buildDbProjectScope(mission, language);
    const snap = await readDbProject(scope);
    return {
      mission,
      language,
      rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
      ...snap,
    };
  }

  getProject(
    mission: number,
    language: LanguageId,
  ): SystemsCheckProjectSnapshot {
    validateMissionNum(mission);
    if (!hasCapability("aocWorkspaces")) {
      const entry = defaultEntryPath(language, mission);
      return {
        mission,
        language,
        rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
        files: { [entry]: systemsCheckStarterSource(language, mission) },
        folders: ["src"],
      };
    }
    return readScWorkspaceSnapshot(mission, language, this.workspaceRoot);
  }

  async getProjectAsync(
    mission: number,
    language: LanguageId,
  ): Promise<SystemsCheckProjectSnapshot> {
    await this.ready();
    validateMissionNum(mission);
    if (!hasCapability("aocWorkspaces")) {
      return this.getDbProject(mission, language);
    }
    return readScWorkspaceSnapshot(mission, language, this.workspaceRoot);
  }

  async putProjectFile(
    mission: number,
    language: LanguageId,
    rawPath: string,
    content: string,
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    const norm = normalizeProjectPath(rawPath);

    let snapshot: SystemsCheckProjectSnapshot;
    if (hasCapability("aocWorkspaces")) {
      snapshot = writeScWorkspaceFile(
        mission,
        language,
        norm,
        content,
        this.workspaceRoot,
      );
    } else if (norm === "input.txt") {
      // Zero-verbatim policy: do not persist input.txt in DB; only update hash metadata.
      await this.transaction(async () => {
        const current = await this.getMission(mission, language);
        const nextHash = content ? sha256Hex(content) : undefined;
        if (
          current.puzzleInputSha256 !== nextHash ||
          current.hasPuzzleInput !== (content.length > 0)
        ) {
          await this.writeMission({
            ...current,
            hasPuzzleInput: content.length > 0,
            puzzleInputSha256: nextHash,
            puzzleInputSource: "manual",
            puzzleInputFetchedAt: Date.now(),
          });
        }
      });
      return this.getDbProject(mission, language);
    } else {
      snapshot = await this.transaction(async () => {
        const scope = await this.buildDbProjectScope(mission, language);
        const snap = await writeDbProjectFile(scope, norm, content);
        return {
          mission,
          language,
          rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
          ...snap,
        };
      });
    }

    if (norm === "input.txt") {
      await this.transaction(async () => {
        const current = await this.getMission(mission, language);
        const nextHash = content ? sha256Hex(content) : undefined;
        if (current.puzzleInputSha256 !== nextHash) {
          await this.writeMission({
            ...current,
            hasPuzzleInput: content.length > 0,
            puzzleInputSha256: nextHash,
            puzzleInputSource: "manual",
            puzzleInputFetchedAt: Date.now(),
          });
        }
      });
    }
    return snapshot;
  }

  async createProjectFile(
    mission: number,
    language: LanguageId,
    rawPath: string,
    content?: string,
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    if (!hasCapability("aocWorkspaces")) {
      const norm = normalizeProjectPath(rawPath);
      if (norm === "input.txt") {
        return this.putProjectFile(mission, language, norm, content ?? "");
      }
      return this.transaction(async () => {
        const scope = await this.buildDbProjectScope(mission, language);
        const snap = await createDbProjectFile(scope, norm, content);
        return {
          mission,
          language,
          rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
          ...snap,
        };
      });
    }
    return createScWorkspaceFile(
      mission,
      language,
      rawPath,
      content,
      this.workspaceRoot,
    );
  }

  async createProjectFolder(
    mission: number,
    language: LanguageId,
    rawPath: string,
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    if (!hasCapability("aocWorkspaces")) {
      return this.transaction(async () => {
        const scope = await this.buildDbProjectScope(mission, language);
        const snap = await createDbProjectFolder(scope, rawPath);
        return {
          mission,
          language,
          rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
          ...snap,
        };
      });
    }
    return createScWorkspaceFolder(
      mission,
      language,
      rawPath,
      this.workspaceRoot,
    );
  }

  async renameProjectPath(
    mission: number,
    language: LanguageId,
    rawOldPath: string,
    rawNewPath: string,
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    const oldPath = normalizeProjectPath(rawOldPath);
    const newPath = normalizeProjectPath(rawNewPath);

    let isFolder = false;
    let snapshot: SystemsCheckProjectSnapshot;
    if (hasCapability("aocWorkspaces")) {
      const dir = scProjectDirFor(mission, language, this.workspaceRoot);
      isFolder =
        existsSync(path.join(dir, oldPath)) &&
        readScWorkspaceSnapshot(mission, language, this.workspaceRoot).folders.includes(
          oldPath,
        );
      snapshot = renameScWorkspacePath(
        mission,
        language,
        oldPath,
        newPath,
        this.workspaceRoot,
      );
      await this.transaction(async () => {
        const rec = await this.readStoredMission(mission);
        const curr = rec?.entryFiles?.[language];
        if (!rec || !curr) return;
        let updated: string | undefined;
        if (curr === oldPath) updated = newPath;
        else if (isFolder && curr.startsWith(`${oldPath}/`)) {
          updated = newPath + curr.slice(oldPath.length);
        }
        if (updated) {
          await this.writeMission({
            ...rec,
            entryFiles: { ...rec.entryFiles, [language]: updated },
          });
        }
      });
      return snapshot;
    }

    return this.transaction(async () => {
      const scope = await this.buildDbProjectScope(mission, language);
      const renamed = await renameDbProjectPath(scope, oldPath, newPath);
      isFolder = renamed.isFolder;
      const rec = await this.readStoredMission(mission);
      const curr = rec?.entryFiles?.[language];
      if (rec && curr) {
        let updated: string | undefined;
        if (curr === oldPath) updated = newPath;
        else if (isFolder && curr.startsWith(`${oldPath}/`)) {
          updated = newPath + curr.slice(oldPath.length);
        }
        if (updated) {
          await this.writeMission({
            ...rec,
            entryFiles: { ...rec.entryFiles, [language]: updated },
          });
        }
      }
      return {
        mission,
        language,
        rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
        files: renamed.files,
        folders: renamed.folders,
      };
    });
  }

  async deleteProjectPath(
    mission: number,
    language: LanguageId,
    rawTargetPath: string,
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    if (!hasCapability("aocWorkspaces")) {
      return this.transaction(async () => {
        const norm = normalizeProjectPath(rawTargetPath);
        if (norm === "input.txt") {
          const current = await this.getMission(mission, language);
          await this.writeMission({
            ...current,
            hasPuzzleInput: false,
            puzzleInputSha256: undefined,
            puzzleInputSource: undefined,
            puzzleInputFetchedAt: undefined,
          });
          return this.getDbProject(mission, language);
        }
        const scope = await this.buildDbProjectScope(mission, language);
        const snap = await deleteDbProjectPath(scope, norm);
        return {
          mission,
          language,
          rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
          ...snap,
        };
      });
    }
    return deleteScWorkspacePath(
      mission,
      language,
      rawTargetPath,
      this.workspaceRoot,
    );
  }

  async resetMissionStarter(
    mission: number,
    language: LanguageId,
    meta?: { sessionId?: string },
  ): Promise<SystemsCheckProjectSnapshot> {
    validateMissionNum(mission);
    return this.transaction(async () => {
      const now = Date.now();
      const current = await this.getMission(mission, language);
      const preSnap = await this.captureWorkspaceSnapshotInTx(
        mission,
        language,
        now,
      );
      const starter = scMissionStarterFile(language, mission);
      let snapshot: SystemsCheckProjectSnapshot;
      if (hasCapability("aocWorkspaces")) {
        snapshot = resetScWorkspaceStarter(mission, language, this.workspaceRoot);
      } else {
        const scope = await this.buildDbProjectScope(mission, language, current);
        const snap = await writeDbProjectFile(
          scope,
          starter.path,
          starter.content,
          now,
        );
        snapshot = {
          mission,
          language,
          rootDir: `db://systemscheck/${missionFolderName(mission)}/${language}`,
          ...snap,
        };
      }
      await this.writeMission({
        ...current,
        activeLanguage: language,
        entryFiles: { ...current.entryFiles, [language]: starter.path },
        sources: { ...current.sources, [language]: starter.content },
      });
      await this.insertActivityEventInTx({
        mission,
        part: current.activePart,
        language,
        kind: "workspace-reset",
        sessionId: meta?.sessionId,
        snapshotId: preSnap.id,
        occurredAt: now,
        payload: {
          scope: "mission-starter",
          preCodeLines: preSnap.codeLines,
          preCodeBytes: preSnap.codeBytes,
          hadCustomCode: preSnap.hasCustomCode,
        },
      });
      return snapshot;
    });
  }

  async setMissionEntryFile(
    mission: number,
    language: LanguageId,
    rawEntryPath: string,
  ): Promise<SystemsCheckMissionRecord> {
    const entryPath = normalizeProjectPath(rawEntryPath);
    return this.transaction(async () => {
      const current = await this.getMission(mission, language);
      return this.writeMission({
        ...current,
        activeLanguage: language,
        entryFiles: {
          ...current.entryFiles,
          [language]: entryPath,
        },
      });
    });
  }

  private async captureWorkspaceSnapshotInTx(
    mission: number,
    language: LanguageId,
    now = Date.now(),
  ): Promise<SystemsCheckSnapshotMeta> {
    validateMissionNum(mission);
    const snapSource = hasCapability("aocWorkspaces")
      ? readScWorkspaceSnapshot(mission, language, this.workspaceRoot)
      : await this.getDbProject(mission, language);
    let files = { ...snapSource.files };
    let folders = [...snapSource.folders];

    if (Object.keys(files).length === 0) {
      const fallbackSrc = (await this.readStoredMission(mission))?.sources?.[
        language
      ];
      if (fallbackSrc !== undefined && fallbackSrc.length > 0) {
        const entry = defaultEntryPath(language, mission);
        files = { [entry]: fallbackSrc };
        const slash = entry.lastIndexOf("/");
        if (slash > 0 && folders.length === 0) {
          folders = [entry.slice(0, slash)];
        }
      }
    }

    const sortedPaths = Object.keys(files)
      .filter((relPath) => relPath !== "input.txt")
      .sort((a, b) => a.localeCompare(b));
    const sortedFolders = [...folders].sort((a, b) => a.localeCompare(b));
    const fileHashes: Record<string, string> = {};
    const blobStatements: SqlStatement[] = [];

    let codeFiles = 0;
    let codeLines = 0;
    let codeBytes = 0;
    let hasCustomCode = false;
    const starter = scMissionStarterFile(language, mission);

    for (const relPath of sortedPaths) {
      const content = files[relPath] ?? "";
      const hash = sha256Hex(content);
      const bytes = Buffer.byteLength(content, "utf8");
      fileHashes[relPath] = hash;
      blobStatements.push({
        sql: `INSERT OR IGNORE INTO sc_file_blobs(sha256, content, bytes, created_at) VALUES(?, ?, ?, ?)`,
        args: [hash, content, bytes, now],
      });

      if (CODE_FILE_RE.test(relPath)) {
        codeFiles++;
        codeLines += countLines(content);
        codeBytes += bytes;
      }
      if (
        relPath !== starter.path ||
        !isStarterEquivalent(language, mission, content)
      ) {
        hasCustomCode = true;
      }
    }

    if (blobStatements.length > 0) {
      await this.db.batch(blobStatements);
    }

    const manifestJson = JSON.stringify({
      files: fileHashes,
      folders: sortedFolders,
    });
    const manifestSha256 = sha256Hex(manifestJson);

    const existing = await this.db.get<{
      id: string;
      mission: number;
      language: string;
      manifest_sha256: string;
      file_count: number;
      code_files: number;
      code_lines: number;
      code_bytes: number;
      has_custom_code: number;
      created_at: number;
    }>(
      `SELECT id, mission, language, manifest_sha256, file_count, code_files, code_lines, code_bytes, has_custom_code, created_at
       FROM sc_snapshots
       WHERE mission = ? AND language = ? AND manifest_sha256 = ?`,
      [mission, language, manifestSha256],
    );

    if (existing) {
      return {
        id: existing.id,
        mission: existing.mission,
        language: existing.language as LanguageId,
        manifestSha256: existing.manifest_sha256,
        fileCount: existing.file_count,
        codeFiles: existing.code_files,
        codeLines: existing.code_lines,
        codeBytes: existing.code_bytes,
        hasCustomCode: Boolean(existing.has_custom_code),
        createdAt: existing.created_at,
      };
    }

    const id = randomUUID();
    const fileCount = sortedPaths.length;
    await this.db.run(
      `INSERT INTO sc_snapshots(
         id, mission, language, manifest_sha256, manifest_json,
         file_count, code_files, code_lines, code_bytes, has_custom_code, created_at
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        mission,
        language,
        manifestSha256,
        manifestJson,
        fileCount,
        codeFiles,
        codeLines,
        codeBytes,
        hasCustomCode ? 1 : 0,
        now,
      ],
    );

    return {
      id,
      mission,
      language,
      manifestSha256,
      fileCount,
      codeFiles,
      codeLines,
      codeBytes,
      hasCustomCode,
      createdAt: now,
    };
  }

  async getSnapshot(
    snapshotId: string,
  ): Promise<SystemsCheckHydratedSnapshot | undefined> {
    await this.ready();
    const row = await this.db.get<{
      id: string;
      mission: number;
      language: string;
      manifest_sha256: string;
      manifest_json: string;
      file_count: number;
      code_files: number;
      code_lines: number;
      code_bytes: number;
      has_custom_code: number;
      created_at: number;
    }>(
      `SELECT id, mission, language, manifest_sha256, manifest_json,
              file_count, code_files, code_lines, code_bytes, has_custom_code, created_at
       FROM sc_snapshots WHERE id = ?`,
      [snapshotId],
    );
    if (!row) return undefined;

    const parsed = JSON.parse(row.manifest_json) as {
      files?: Record<string, string>;
      folders?: string[];
    };
    const fileHashes = parsed.files ?? {};
    const folders = parsed.folders ?? [];
    const files: Record<string, string> = {};
    const uniqueHashes = Array.from(
      new Set(Object.values(fileHashes).filter(Boolean)),
    );
    const blobMap = new Map<string, string>();
    if (uniqueHashes.length > 0) {
      const placeholders = uniqueHashes.map(() => "?").join(",");
      const blobRows = await this.db.all<{ sha256: string; content: string }>(
        `SELECT sha256, content FROM sc_file_blobs WHERE sha256 IN (${placeholders})`,
        uniqueHashes,
      );
      for (const b of blobRows) {
        blobMap.set(b.sha256, b.content);
      }
    }
    for (const relPath of Object.keys(fileHashes).sort((a, b) =>
      a.localeCompare(b),
    )) {
      const content = blobMap.get(fileHashes[relPath]);
      if (content !== undefined) {
        files[relPath] = content;
      }
    }

    return {
      id: row.id,
      mission: row.mission,
      language: row.language as LanguageId,
      manifestSha256: row.manifest_sha256,
      fileCount: row.file_count,
      codeFiles: row.code_files,
      codeLines: row.code_lines,
      codeBytes: row.code_bytes,
      hasCustomCode: Boolean(row.has_custom_code),
      createdAt: row.created_at,
      files,
      folders,
    };
  }

  private async insertActivityEventInTx(input: {
    id?: string;
    mission: number;
    part?: number;
    language?: LanguageId;
    kind: AocActivityEventKind;
    sessionId?: string;
    entityId?: string;
    snapshotId?: string;
    occurredAt: number;
    payload: Record<string, unknown>;
  }): Promise<string> {
    const id = input.id ?? randomUUID();
    await this.db.run(
      `INSERT INTO sc_activity_events(
         id, mission, part, language, kind, session_id, entity_id, snapshot_id, occurred_at, payload_json
       ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id,
        input.mission,
        input.part ?? null,
        input.language ?? null,
        input.kind,
        input.sessionId ?? null,
        input.entityId ?? null,
        input.snapshotId ?? null,
        input.occurredAt,
        JSON.stringify(input.payload),
      ],
    );
    return id;
  }

  private async insertHelpEventIfMissingInTx(input: {
    mission: number;
    part?: number;
    language: LanguageId;
    kind: "help-asked" | "help-answered" | "help-failed";
    sessionId?: string;
    entityId: string;
    snapshotId?: string;
    occurredAt: number;
    payload: Record<string, unknown>;
  }) {
    const exists = await this.db.get(
      "SELECT 1 FROM sc_activity_events WHERE entity_id = ? AND kind = ?",
      [input.entityId, input.kind],
    );
    if (!exists) {
      await this.insertActivityEventInTx(input);
    }
  }

  private mapSessionRow(row: {
    id: string;
    mission: number;
    opened_at: number;
    left_at: number | null;
    last_seen_at: number;
    elapsed_ms: number | null;
    active_ms: number;
    open_language: string;
    leave_language: string | null;
    open_part: number;
    leave_part: number | null;
    open_solved_parts: number;
    leave_solved_parts: number | null;
    open_snapshot_id: string | null;
    leave_snapshot_id: string | null;
    leave_reason: string | null;
  }): SystemsCheckSessionRecord {
    return {
      id: row.id,
      mission: row.mission,
      openedAt: row.opened_at,
      ...(row.left_at !== null ? { leftAt: row.left_at } : {}),
      lastSeenAt: row.last_seen_at,
      ...(row.elapsed_ms !== null ? { elapsedMs: row.elapsed_ms } : {}),
      activeMs: row.active_ms,
      openLanguage: row.open_language as LanguageId,
      ...(row.leave_language
        ? { leaveLanguage: row.leave_language as LanguageId }
        : {}),
      openPart: row.open_part || 1,
      ...(row.leave_part !== null ? { leavePart: row.leave_part } : {}),
      openSolvedParts: row.open_solved_parts ?? 0,
      ...(row.leave_solved_parts !== null
        ? { leaveSolvedParts: row.leave_solved_parts }
        : {}),
      ...(row.open_snapshot_id ? { openSnapshotId: row.open_snapshot_id } : {}),
      ...(row.leave_snapshot_id ? { leaveSnapshotId: row.leave_snapshot_id } : {}),
      ...(row.leave_reason
        ? { leaveReason: row.leave_reason as SystemsCheckSessionLeaveReason }
        : {}),
    };
  }

  async openSession(input: {
    visitId: string;
    mission: number;
    language: LanguageId;
    part: number;
    activeFile?: string;
    entryPath?: string;
    openedAt?: number;
  }): Promise<SystemsCheckSessionRecord> {
    validateMissionNum(input.mission);
    return this.transaction(async () => {
      const existing = await this.db.get<
        Parameters<SystemsCheckStore["mapSessionRow"]>[0]
      >("SELECT * FROM sc_sessions WHERE id = ?", [input.visitId]);
      if (existing) {
        return this.mapSessionRow(existing);
      }
      const openedAt = input.openedAt ?? Date.now();
      const record = await this.getMission(input.mission, input.language);
      const openSolved = record.parts.filter((p) => p.solved).length;
      const snap = await this.captureWorkspaceSnapshotInTx(
        input.mission,
        input.language,
        openedAt,
      );
      await this.db.run(
        `INSERT INTO sc_sessions(
           id, mission, opened_at, last_seen_at, active_ms,
           open_language, open_part, open_solved_parts, open_snapshot_id
         ) VALUES(?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        [
          input.visitId,
          input.mission,
          openedAt,
          openedAt,
          input.language,
          input.part,
          openSolved,
          snap.id,
        ],
      );
      await this.insertActivityEventInTx({
        mission: input.mission,
        part: input.part,
        language: input.language,
        kind: "problem-opened",
        sessionId: input.visitId,
        entityId: input.visitId,
        snapshotId: snap.id,
        occurredAt: openedAt,
        payload: {
          ...(input.activeFile ? { activeFile: input.activeFile } : {}),
          ...(input.entryPath ? { entryPath: input.entryPath } : {}),
          openSolvedParts: openSolved,
        },
      });
      const inserted = await this.db.get<
        Parameters<SystemsCheckStore["mapSessionRow"]>[0]
      >("SELECT * FROM sc_sessions WHERE id = ?", [input.visitId]);
      return this.mapSessionRow(inserted!);
    });
  }

  async pauseSession(input: {
    visitId: string;
    mission: number;
    language: LanguageId;
    part: number;
    activeMs: number;
    at?: number;
  }): Promise<SystemsCheckSessionRecord | undefined> {
    validateMissionNum(input.mission);
    return this.transaction(async () => {
      const existing = await this.db.get<
        Parameters<SystemsCheckStore["mapSessionRow"]>[0]
      >("SELECT * FROM sc_sessions WHERE id = ?", [input.visitId]);
      if (!existing) return undefined;
      const now = input.at ?? Date.now();
      const nextActive = Math.max(
        existing.active_ms,
        Math.round(input.activeMs),
      );
      await this.db.run(
        `UPDATE sc_sessions
         SET last_seen_at = ?, active_ms = ?, leave_language = ?, leave_part = ?
         WHERE id = ?`,
        [now, nextActive, input.language, input.part, input.visitId],
      );
      const updated = await this.db.get<
        Parameters<SystemsCheckStore["mapSessionRow"]>[0]
      >("SELECT * FROM sc_sessions WHERE id = ?", [input.visitId]);
      return updated ? this.mapSessionRow(updated) : undefined;
    });
  }

  async leaveSession(input: {
    visitId: string;
    mission: number;
    language: LanguageId;
    part: number;
    activeFile?: string;
    entryPath?: string;
    elapsedMs?: number;
    activeMs?: number;
    reason: SystemsCheckSessionLeaveReason;
    diagnosticErrors?: number;
    leftAt?: number;
  }): Promise<SystemsCheckSessionRecord> {
    validateMissionNum(input.mission);
    return this.transaction(async () => {
      const existing = await this.db.get<
        Parameters<SystemsCheckStore["mapSessionRow"]>[0]
      >("SELECT * FROM sc_sessions WHERE id = ?", [input.visitId]);
      const leftAt = input.leftAt ?? Date.now();
      const record = await this.getMission(input.mission, input.language);
      const leaveSolved = record.parts.filter((p) => p.solved).length;
      const snap = await this.captureWorkspaceSnapshotInTx(
        input.mission,
        input.language,
        leftAt,
      );

      if (!existing) {
        const elapsed =
          input.elapsedMs !== undefined
            ? Math.max(0, Math.round(input.elapsedMs))
            : 0;
        const active =
          input.activeMs !== undefined
            ? Math.max(0, Math.round(input.activeMs))
            : elapsed;
        await this.db.run(
          `INSERT INTO sc_sessions(
             id, mission, opened_at, left_at, last_seen_at, elapsed_ms, active_ms,
             open_language, leave_language, open_part, leave_part,
             open_solved_parts, leave_solved_parts, open_snapshot_id, leave_snapshot_id, leave_reason
           ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
            input.visitId,
            input.mission,
            Math.max(0, leftAt - elapsed),
            leftAt,
            leftAt,
            elapsed,
            active,
            input.language,
            input.language,
            input.part,
            input.part,
            leaveSolved,
            leaveSolved,
            snap.id,
            snap.id,
            input.reason,
          ],
        );
      } else {
        const elapsed = Math.max(
          0,
          Math.round(input.elapsedMs ?? leftAt - existing.opened_at),
        );
        const active = Math.max(
          existing.active_ms,
          Math.round(input.activeMs ?? existing.active_ms),
        );
        await this.db.run(
          `UPDATE sc_sessions
           SET left_at = ?, last_seen_at = ?, elapsed_ms = ?, active_ms = ?,
               leave_language = ?, leave_part = ?, leave_solved_parts = ?,
               leave_snapshot_id = ?, leave_reason = ?
           WHERE id = ?`,
          [
            leftAt,
            leftAt,
            elapsed,
            active,
            input.language,
            input.part,
            leaveSolved,
            snap.id,
            input.reason,
            input.visitId,
          ],
        );
      }

      const alreadyLoggedLeave = await this.db.get(
        "SELECT 1 FROM sc_activity_events WHERE entity_id = ? AND kind = 'problem-left'",
        [input.visitId],
      );
      if (!alreadyLoggedLeave) {
        await this.insertActivityEventInTx({
          mission: input.mission,
          part: input.part,
          language: input.language,
          kind: "problem-left",
          sessionId: input.visitId,
          entityId: input.visitId,
          snapshotId: snap.id,
          occurredAt: leftAt,
          payload: {
            reason: input.reason,
            ...(input.activeFile ? { activeFile: input.activeFile } : {}),
            ...(input.entryPath ? { entryPath: input.entryPath } : {}),
            ...(input.diagnosticErrors !== undefined
              ? { diagnosticErrors: input.diagnosticErrors }
              : {}),
            leaveSolvedParts: leaveSolved,
          },
        });
      }

      const row = await this.db.get<
        Parameters<SystemsCheckStore["mapSessionRow"]>[0]
      >("SELECT * FROM sc_sessions WHERE id = ?", [input.visitId]);
      return this.mapSessionRow(row!);
    });
  }

  async listSessions(opts?: {
    mission?: number;
    limit?: number;
  }): Promise<SystemsCheckSessionRecord[]> {
    await this.ready();
    const limit = Math.max(1, Math.min(2000, opts?.limit ?? 200));
    const where = opts?.mission !== undefined ? "WHERE mission = ?" : "";
    const params =
      opts?.mission !== undefined ? [opts.mission, limit] : [limit];
    const rows = await this.db.all<
      Parameters<SystemsCheckStore["mapSessionRow"]>[0]
    >(
      `SELECT * FROM sc_sessions ${where} ORDER BY opened_at DESC LIMIT ?`,
      params,
    );
    return rows.map((r) => this.mapSessionRow(r));
  }

  async listSolutions(opts?: {
    mission?: number;
    limit?: number;
  }): Promise<SystemsCheckSolutionRecord[]> {
    await this.ready();
    const limit = Math.max(1, Math.min(500, opts?.limit ?? 200));
    const where = opts?.mission !== undefined ? "WHERE sol.mission = ?" : "";
    const params =
      opts?.mission !== undefined ? [opts.mission, limit] : [limit];
    const rows = await this.db.all<{
      id: string;
      mission: number;
      part: number;
      language: string;
      entry_path: string | null;
      answer: string;
      submission_id: string | null;
      session_id: string | null;
      snapshot_id: string;
      manifest_sha256: string;
      code_files: number;
      code_lines: number;
      has_custom_code: number;
      captured_at: number;
    }>(
      `SELECT sol.id, sol.mission, sol.part, sol.language, sol.entry_path,
              sol.answer, sol.submission_id, sol.session_id, sol.snapshot_id,
              snap.manifest_sha256, snap.code_files, snap.code_lines, snap.has_custom_code,
              sol.captured_at
       FROM sc_solutions sol
       JOIN sc_snapshots snap ON snap.id = sol.snapshot_id
       ${where}
       ORDER BY sol.captured_at DESC
       LIMIT ?`,
      params,
    );
    return rows.map((r) => ({
      id: r.id,
      mission: r.mission,
      part: r.part,
      language: r.language as LanguageId,
      ...(r.entry_path ? { entryPath: r.entry_path } : {}),
      answer: r.answer,
      ...(r.submission_id ? { submissionId: r.submission_id } : {}),
      ...(r.session_id ? { sessionId: r.session_id } : {}),
      snapshotId: r.snapshot_id,
      manifestSha256: r.manifest_sha256,
      codeFiles: r.code_files,
      codeLines: r.code_lines,
      hasCustomCode: Boolean(r.has_custom_code),
      capturedAt: r.captured_at,
    }));
  }

  async listActivityEvents(opts?: {
    mission?: number;
    kinds?: AocActivityEventKind[];
    sessionId?: string;
    limit?: number;
  }): Promise<SystemsCheckActivityEvent[]> {
    await this.ready();
    const limit = Math.max(1, Math.min(2000, opts?.limit ?? 300));
    const clauses: string[] = [];
    const params: SqlValue[] = [];
    if (opts?.mission !== undefined) {
      clauses.push("mission = ?");
      params.push(opts.mission);
    }
    if (opts?.sessionId) {
      clauses.push("session_id = ?");
      params.push(opts.sessionId);
    }
    if (opts?.kinds && opts.kinds.length > 0) {
      clauses.push(`kind IN (${opts.kinds.map(() => "?").join(",")})`);
      params.push(...opts.kinds);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const rows = await this.db.all<{
      id: string;
      mission: number;
      part: number | null;
      language: string | null;
      kind: string;
      session_id: string | null;
      snapshot_id: string | null;
      occurred_at: number;
      payload_json: string;
    }>(
      `SELECT id, mission, part, language, kind, session_id, snapshot_id, occurred_at, payload_json
       FROM sc_activity_events ${where} ORDER BY occurred_at DESC LIMIT ?`,
      [...params, limit],
    );
    return rows.map((r) => {
      let payload: Record<string, unknown> = {};
      try {
        payload = JSON.parse(r.payload_json) as Record<string, unknown>;
      } catch {}
      return {
        id: r.id,
        mission: r.mission,
        kind: r.kind as AocActivityEventKind,
        ...(r.part !== null ? { part: r.part } : {}),
        ...(r.language ? { language: r.language as LanguageId } : {}),
        ...(r.session_id ? { sessionId: r.session_id } : {}),
        ...(r.snapshot_id ? { snapshotId: r.snapshot_id } : {}),
        createdAt: r.occurred_at,
        ...(typeof payload.targetKind === "string" ? { targetKind: payload.targetKind } : {}),
        ...(typeof payload.targetLabel === "string" ? { targetLabel: payload.targetLabel } : {}),
        ...(typeof payload.status === "string" ? { status: payload.status } : {}),
        ...(typeof payload.verdict === "string" ? { verdict: payload.verdict } : {}),
        ...(typeof payload.entryPath === "string" ? { entryPath: payload.entryPath } : {}),
        ...(typeof payload.answer === "string" ? { answer: payload.answer } : {}),
        ...(typeof payload.message === "string" ? { message: payload.message } : {}),
        ...(typeof payload.question === "string" ? { question: payload.question } : {}),
      };
    });
  }

  async getActivitySummary(opts?: {
    mission?: number;
  }): Promise<SystemsCheckActivitySummary> {
    await this.ready();
    const where = opts?.mission !== undefined ? "WHERE mission = ?" : "";
    const params = opts?.mission !== undefined ? [opts.mission] : [];

    const sessRow = (await this.db.get<{
      total_sessions: number;
      total_active_ms: number;
      total_elapsed_ms: number;
    }>(
      `SELECT COUNT(*) AS total_sessions,
              COALESCE(SUM(active_ms), 0) AS total_active_ms,
              COALESCE(SUM(COALESCE(elapsed_ms, last_seen_at - opened_at)), 0) AS total_elapsed_ms
       FROM sc_sessions ${where}`,
      params,
    )) ?? { total_sessions: 0, total_active_ms: 0, total_elapsed_ms: 0 };

    const evRow = (await this.db.get<{
      total_runs: number;
      test_runs: number;
      compile_errors: number;
      runtime_errors: number;
      timeouts: number;
      help_questions: number;
      help_answered: number;
      submissions: number;
    }>(
      `SELECT
         SUM(CASE WHEN kind IN ('run', 'test-run') THEN 1 ELSE 0 END) AS total_runs,
         SUM(CASE WHEN kind = 'test-run' THEN 1 ELSE 0 END) AS test_runs,
         SUM(CASE WHEN kind IN ('run', 'test-run') AND json_extract(payload_json, '$.status') = 'compile-error' THEN 1 ELSE 0 END) AS compile_errors,
         SUM(CASE WHEN kind IN ('run', 'test-run') AND json_extract(payload_json, '$.status') = 'runtime-error' THEN 1 ELSE 0 END) AS runtime_errors,
         SUM(CASE WHEN kind IN ('run', 'test-run') AND json_extract(payload_json, '$.status') = 'timeout' THEN 1 ELSE 0 END) AS timeouts,
         SUM(CASE WHEN kind = 'help-asked' THEN 1 ELSE 0 END) AS help_questions,
         SUM(CASE WHEN kind = 'help-answered' THEN 1 ELSE 0 END) AS help_answered,
         SUM(CASE WHEN kind = 'submission' THEN 1 ELSE 0 END) AS submissions
       FROM sc_activity_events ${where}`,
      params,
    )) ?? {
      total_runs: 0,
      test_runs: 0,
      compile_errors: 0,
      runtime_errors: 0,
      timeouts: 0,
      help_questions: 0,
      help_answered: 0,
      submissions: 0,
    };

    const solRow = (await this.db.get<{ solved_solutions: number }>(
      `SELECT COUNT(*) AS solved_solutions FROM sc_solutions ${where}`,
      params,
    )) ?? { solved_solutions: 0 };

    const snapRow = (await this.db.get<{ unique_snapshots: number }>(
      `SELECT COUNT(*) AS unique_snapshots FROM sc_snapshots ${where}`,
      params,
    )) ?? { unique_snapshots: 0 };

    return {
      totalSessions: Number(sessRow.total_sessions ?? 0),
      totalActiveMs: Number(sessRow.total_active_ms ?? 0),
      totalElapsedMs: Number(sessRow.total_elapsed_ms ?? 0),
      totalRuns: Number(evRow.total_runs ?? 0),
      testRuns: Number(evRow.test_runs ?? 0),
      compileErrors: Number(evRow.compile_errors ?? 0),
      runtimeErrors: Number(evRow.runtime_errors ?? 0),
      timeouts: Number(evRow.timeouts ?? 0),
      helpQuestions: Number(evRow.help_questions ?? 0),
      helpAnswered: Number(evRow.help_answered ?? 0),
      submissions: Number(evRow.submissions ?? 0),
      solvedSolutions: Number(solRow.solved_solutions ?? 0),
      uniqueSnapshots: Number(snapRow.unique_snapshots ?? 0),
    };
  }

  async close(): Promise<void> {
    await this.db.close();
  }
}

const providerScStores = new WeakMap<SqlDatabase, SystemsCheckStore>();

export async function systemsCheckDatabase(): Promise<SystemsCheckStore> {
  const aoc = await aocDatabase();
  const sqlDb = aoc.db;
  let store = providerScStores.get(sqlDb);
  if (!store || Object.getPrototypeOf(store) !== SystemsCheckStore.prototype) {
    store = new SystemsCheckStore(sqlDb, aoc.workspaceRoot);
    providerScStores.set(sqlDb, store);
  }
  await store.ready();
  return store;
}
