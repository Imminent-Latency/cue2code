import { createHash, randomUUID } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { chmodSync, existsSync, mkdirSync, mkdtempSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { LanguageId } from "./languages";
import {
  dayFolderName,
  dayStarterFile,
  defaultEntryPath,
  listRunnableEntries,
  normalizeProjectPath,
  type AocProjectSnapshot,
} from "./aoc-project";
import {
  createWorkspaceFile,
  createWorkspaceFolder,
  deleteWorkspacePath,
  ensureDayWorkspace,
  projectDirFor as workspaceDirFor,
  readWorkspaceSnapshot,
  renameWorkspacePath,
  resetWorkspaceStarter,
  syncPuzzleInputToWorkspace,
  workspaceHasCustomCode,
  writeWorkspaceFile,
} from "./aoc-workspace";
import {
  AOC_YEAR,
  aocStarterSource,
  defaultAocCalendar,
  type AocActivityEvent,
  type AocActivityEventKind,
  type AocActivitySummary,
  type AocCalendar,
  type AocDayRecord,
  type AocDaySummary,
  type AocExampleCase,
  type AocHelpEntry,
  type AocHydratedSnapshot,
  type AocRunResult,
  type AocSessionLeaveReason,
  type AocSessionRecord,
  type AocSnapshotMeta,
  type AocSolutionRecord,
  type AocSubmission,
} from "./aoc-types";
import {
  aocFile,
  aocFileFor,
  aocWorkspacesRoot,
} from "./practice-storage.mjs";
import { normalizePromptbookThreadId } from "./promptbook";

const MAX_STORED_RUNS = 20;
const MAX_EVENT_TEXT_CHARS = 32_768;
const CODE_FILE_RE = /\.(java|cpp|cc|cxx|hpp|hh|hxx|h)$/i;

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

const LEGACY_JAVA_STARTER = `import java.util.*;

public class Solution {
    public Object part1(String input) {
        String[] lines = input.stripTrailing().split("\\\\R");
        return "";
    }

    public Object part2(String input) {
        String[] lines = input.stripTrailing().split("\\\\R");
        return "";
    }
}`.trim();

const LEGACY_CPP_STARTER = `class Solution {
public:
    string part1(string_view input) {
        return "";
    }

    string part2(string_view input) {
        return "";
    }
};`.trim();

function prevVfsJavaStarter(day: number): string {
  const folder = dayFolderName(day);
  return `package ${folder};

import common.Input;

public class Main {
    public static void main(String[] args) throws Exception {
        var lines = Input.lines(args);
        System.out.println(lines.size());
    }
}`.trim();
}

const PREV_VFS_CPP_STARTER = `#include "common/input.hpp"
#include <iostream>

int main(int argc, char** argv) {
    auto lines = aoc::read_lines(argc, argv);
    std::cout << lines.size() << '\\n';
    return 0;
}`.trim();

const PREV_IO_JAVA_STARTER = `import java.nio.file.Files;
import java.nio.file.Path;

public class Main {
    public static void main(String[] args) throws Exception {
        var inputPath = Path.of(args.length > 0 ? args[0] : "input.txt");
        var lines = Files.readAllLines(inputPath);
        System.out.println("Loaded " + lines.size() + " lines from " + inputPath);
    }
}`.trim();

const PREV_IO_CPP_STARTER = `#include <fstream>
#include <iostream>
#include <string>
#include <vector>

int main(int argc, char** argv) {
    std::string path = argc > 1 ? argv[1] : "input.txt";
    std::ifstream file(path);
    std::vector<std::string> lines;
    for (std::string line; std::getline(file, line); ) {
        if (!line.empty() && line.back() == '\\r') line.pop_back();
        lines.push_back(std::move(line));
    }
    std::cout << "Loaded " << lines.size() << " lines from " << path << '\\n';
    return 0;
}`.trim();

function isStarterEquivalent(
  language: LanguageId,
  day: number,
  source: string | undefined,
): boolean {
  const trimmed = (source ?? "").trim();
  if (!trimmed) return true;
  if (trimmed === aocStarterSource(language, day).trim()) return true;
  if (language === "java") {
    if (trimmed === LEGACY_JAVA_STARTER) return true;
    if (trimmed === prevVfsJavaStarter(day)) return true;
    if (trimmed === PREV_IO_JAVA_STARTER) return true;
  }
  if (language === "cpp") {
    if (trimmed === LEGACY_CPP_STARTER) return true;
    if (trimmed === PREV_VFS_CPP_STARTER) return true;
    if (trimmed === PREV_IO_CPP_STARTER) return true;
  }
  return false;
}

export type FetchedAocDayInput = {
  year?: number;
  day: number;
  title: string;
  part1Html: string;
  part2Html?: string;
  stars?: 0 | 1 | 2;
  solvedAnswers?: { part1?: string; part2?: string };
  examples?: AocExampleCase[];
  fetchedAt?: number;
};

function validateDayNum(day: number) {
  if (!Number.isInteger(day) || day < 1 || day > 25) {
    throw new Error("Invalid Advent of Code day.");
  }
}

function sanitizeCalendar(calendar: AocCalendar): AocCalendar {
  const dayStarsSum = calendar.days.reduce((sum, d) => sum + d.stars, 0);
  const impossibleStars =
    !calendar.isSignedIn ||
    calendar.totalStars === 0 ||
    dayStarsSum > calendar.totalStars;
  if (!impossibleStars) return calendar;
  return {
    ...calendar,
    totalStars: calendar.isSignedIn ? calendar.totalStars : 0,
    days: calendar.days.map((d) => ({ ...d, stars: 0 })),
  };
}

export class AocStore {
  db: DatabaseSync;
  workspaceRoot: string;
  private txDepth = 0;

  constructor(filename = aocFile(), workspaceRoot?: string) {
    if (workspaceRoot) {
      this.workspaceRoot = path.resolve(/* turbopackIgnore: true */ workspaceRoot);
    } else if (filename === ":memory:") {
      this.workspaceRoot = mkdtempSync(
        path.join(os.tmpdir(), "cue2code-aoc-ws-"),
      );
    } else if (filename === aocFile()) {
      this.workspaceRoot = aocWorkspacesRoot();
    } else {
      this.workspaceRoot = path.join(
        path.dirname(filename),
        `${path.basename(filename, ".sqlite")}-workspaces`,
      );
    }
    mkdirSync(this.workspaceRoot, { recursive: true });
    if (filename !== ":memory:") {
      mkdirSync(path.dirname(filename), { recursive: true, mode: 0o700 });
    }
    this.db = new DatabaseSync(filename);
    if (filename !== ":memory:") chmodSync(filename, 0o600);
    this.db.exec(`
      PRAGMA journal_mode=WAL;
      PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS aoc_meta(
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aoc_days(
        year INTEGER NOT NULL,
        day INTEGER NOT NULL,
        data TEXT NOT NULL,
        PRIMARY KEY(year, day)
      );
      CREATE TABLE IF NOT EXISTS aoc_project_files(
        year INTEGER NOT NULL,
        language TEXT NOT NULL,
        path TEXT NOT NULL,
        content TEXT NOT NULL,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY(year, language, path)
      );
      CREATE TABLE IF NOT EXISTS aoc_project_folders(
        year INTEGER NOT NULL,
        language TEXT NOT NULL,
        path TEXT NOT NULL,
        PRIMARY KEY(year, language, path)
      );
      CREATE TABLE IF NOT EXISTS aoc_file_blobs(
        sha256 TEXT PRIMARY KEY,
        content TEXT NOT NULL,
        bytes INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aoc_snapshots(
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        day INTEGER NOT NULL,
        language TEXT NOT NULL,
        manifest_sha256 TEXT NOT NULL,
        manifest_json TEXT NOT NULL,
        file_count INTEGER NOT NULL,
        code_files INTEGER NOT NULL,
        code_lines INTEGER NOT NULL,
        code_bytes INTEGER NOT NULL,
        has_custom_code INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        UNIQUE(year, day, language, manifest_sha256)
      );
      CREATE TABLE IF NOT EXISTS aoc_sessions(
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        day INTEGER NOT NULL,
        opened_at INTEGER NOT NULL,
        left_at INTEGER,
        last_seen_at INTEGER NOT NULL,
        elapsed_ms INTEGER,
        active_ms INTEGER NOT NULL DEFAULT 0,
        open_language TEXT NOT NULL,
        leave_language TEXT,
        open_part INTEGER NOT NULL,
        leave_part INTEGER,
        open_stars INTEGER NOT NULL DEFAULT 0,
        leave_stars INTEGER,
        open_snapshot_id TEXT REFERENCES aoc_snapshots(id),
        leave_snapshot_id TEXT REFERENCES aoc_snapshots(id),
        leave_reason TEXT
      );
      CREATE TABLE IF NOT EXISTS aoc_solutions(
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        day INTEGER NOT NULL,
        part INTEGER NOT NULL,
        language TEXT NOT NULL,
        entry_path TEXT,
        answer TEXT NOT NULL,
        submission_id TEXT,
        session_id TEXT,
        snapshot_id TEXT NOT NULL REFERENCES aoc_snapshots(id),
        captured_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS aoc_activity_events(
        id TEXT PRIMARY KEY,
        year INTEGER NOT NULL,
        day INTEGER NOT NULL,
        part INTEGER,
        language TEXT,
        kind TEXT NOT NULL,
        session_id TEXT,
        entity_id TEXT,
        snapshot_id TEXT REFERENCES aoc_snapshots(id),
        occurred_at INTEGER NOT NULL,
        payload_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_aoc_snapshots_day ON aoc_snapshots(year, day, created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aoc_sessions_day ON aoc_sessions(year, day, opened_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aoc_solutions_day_part ON aoc_solutions(year, day, part, captured_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aoc_events_day_time ON aoc_activity_events(year, day, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aoc_events_kind_time ON aoc_activity_events(kind, occurred_at DESC);
      CREATE INDEX IF NOT EXISTS idx_aoc_events_session ON aoc_activity_events(session_id, occurred_at ASC);
    `);
  }

  transaction<T>(fn: () => T): T {
    if (this.txDepth > 0) {
      return fn();
    }
    this.txDepth++;
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    } finally {
      this.txDepth--;
    }
  }

  getCalendar(year = AOC_YEAR): AocCalendar {
    const row = this.db
      .prepare("SELECT value FROM aoc_meta WHERE key = ?")
      .get(`calendar:${year}`) as { value: string } | undefined;
    if (row) {
      try {
        return sanitizeCalendar(JSON.parse(row.value) as AocCalendar);
      } catch {
        /* Fall back to default calendar if corrupted. */
      }
    }
    return defaultAocCalendar();
  }

  saveCalendar(calendar: AocCalendar): AocCalendar {
    const clean = sanitizeCalendar(calendar);
    const year = clean.year || AOC_YEAR;
    this.db
      .prepare(
        "INSERT INTO aoc_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(`calendar:${year}`, JSON.stringify(clean));
    return clean;
  }

  private readStoredDay(day: number, year = AOC_YEAR): AocDayRecord | undefined {
    validateDayNum(day);
    const row = this.db
      .prepare("SELECT data FROM aoc_days WHERE year = ? AND day = ?")
      .get(year, day) as { data: string } | undefined;
    if (!row) return undefined;
    return JSON.parse(row.data) as AocDayRecord;
  }

  private writeDay(record: AocDayRecord): AocDayRecord {
    validateDayNum(record.day);
    this.db
      .prepare(
        "INSERT INTO aoc_days(year, day, data) VALUES(?, ?, ?) ON CONFLICT(year, day) DO UPDATE SET data = excluded.data",
      )
      .run(record.year, record.day, JSON.stringify(record));
    return record;
  }

  private makeInitialDay(
    day: number,
    defaultLanguage: LanguageId = "java",
    year = AOC_YEAR,
  ): AocDayRecord {
    return {
      year,
      day,
      title: `Day ${day}`,
      part1Html: "",
      stars: 0,
      solvedAnswers: {},
      examples: [],
      activeLanguage: defaultLanguage,
      activePart: 1,
      sources: {
        java: aocStarterSource("java", day),
        cpp: aocStarterSource("cpp", day),
      },
      runs: [],
      submissions: [],
      help: [],
    };
  }

  getDay(
    day: number,
    defaultLanguage: LanguageId = "java",
    year = AOC_YEAR,
  ): AocDayRecord {
    validateDayNum(day);
    const existing = this.readStoredDay(day, year);
    if (existing) {
      return {
        ...existing,
        solvedAnswers: existing.solvedAnswers ?? {},
        examples: existing.examples ?? [],
        sources: {
          java: existing.sources?.java ?? aocStarterSource("java", day),
          cpp: existing.sources?.cpp ?? aocStarterSource("cpp", day),
        },
        runs: existing.runs ?? [],
        submissions: existing.submissions ?? [],
        help: existing.help ?? [],
      };
    }
    return this.makeInitialDay(day, defaultLanguage, year);
  }

  listDaySummaries(year = AOC_YEAR): AocDaySummary[] {
    const rows = this.db
      .prepare("SELECT day, data FROM aoc_days WHERE year = ? ORDER BY day")
      .all(year) as { day: number; data: string }[];
    const projectRows = this.db
      .prepare(
        "SELECT language, path, content FROM aoc_project_files WHERE year = ?",
      )
      .all(year) as { language: LanguageId; path: string; content: string }[];

    const vfsByDay = new Map<number, boolean>();
    for (const pf of projectRows) {
      const m = /^day(\d{2})\//.exec(pf.path);
      if (!m) continue;
      const dayNum = Number(m[1]);
      if (!Number.isInteger(dayNum)) continue;
      const starter = dayStarterFile(pf.language, dayNum);
      if (pf.path !== starter.path || !isStarterEquivalent(pf.language, dayNum, pf.content)) {
        vfsByDay.set(dayNum, true);
      }
    }

    const runEventCounts = new Map<number, number>();
    const eventCountRows = this.db
      .prepare(
        "SELECT day, COUNT(*) AS cnt FROM aoc_activity_events WHERE year = ? AND kind IN ('run', 'test-run') GROUP BY day",
      )
      .all(year) as { day: number; cnt: number }[];
    for (const r of eventCountRows) {
      runEventCounts.set(r.day, Number(r.cnt ?? 0));
    }

    return rows.map((row) => {
      const d = JSON.parse(row.data) as AocDayRecord;
      const hasLegacyCustom =
        !isStarterEquivalent("java", d.day, d.sources?.java) ||
        !isStarterEquivalent("cpp", d.day, d.sources?.cpp);
      const hasCode = Boolean(
        workspaceHasCustomCode(d.day, year, this.workspaceRoot) ||
          vfsByDay.get(d.day) ||
          hasLegacyCustom,
      );
      return {
        day: d.day,
        title: d.title || `Day ${d.day}`,
        stars: d.stars ?? 0,
        hasPart2: Boolean(d.part2Html),
        hasInput: Boolean(d.puzzleInput && d.puzzleInput.length > 0),
        hasCode,
        runCount: Math.max(d.runs?.length ?? 0, runEventCounts.get(d.day) ?? 0),
        lastLanguage: d.activeLanguage,
      };
    });
  }

  saveFetchedDay(
    payload: FetchedAocDayInput,
    sourceMode: "bridge" | "public" = "bridge",
    defaultLanguage: LanguageId = "java",
  ): AocDayRecord {
    const year = payload.year ?? AOC_YEAR;
    return this.transaction(() => {
      const current = this.getDay(payload.day, defaultLanguage, year);
      const mergedExamples: AocExampleCase[] = [...current.examples];
      const existingInputs = new Set(mergedExamples.map((ex) => ex.input));
      for (const ex of payload.examples ?? []) {
        if (!existingInputs.has(ex.input)) {
          existingInputs.add(ex.input);
          mergedExamples.push({
            id: ex.id || `ex-${mergedExamples.length + 1}`,
            label: ex.label || `Example ${mergedExamples.length + 1}`,
            input: ex.input,
            expectedPart1: ex.expectedPart1,
            expectedPart2: ex.expectedPart2,
          });
        }
      }

      const incomingStars = payload.stars ?? 0;
      const nextStars =
        sourceMode === "bridge"
          ? Math.max(current.stars, incomingStars)
          : current.stars;
      const nextSolved = {
        ...current.solvedAnswers,
        ...(payload.solvedAnswers?.part1 !== undefined
          ? { part1: payload.solvedAnswers.part1 }
          : {}),
        ...(payload.solvedAnswers?.part2 !== undefined
          ? { part2: payload.solvedAnswers.part2 }
          : {}),
      };

      const updated: AocDayRecord = {
        ...current,
        title: payload.title || current.title,
        part1Html: payload.part1Html || current.part1Html,
        part2Html: payload.part2Html ?? current.part2Html,
        stars: nextStars as 0 | 1 | 2,
        solvedAnswers: nextSolved,
        examples: mergedExamples,
        fetchedAt: payload.fetchedAt ?? Date.now(),
      };
      return this.writeDay(updated);
    });
  }

  saveInput(
    day: number,
    input: string,
    source: "bridge" | "manual",
    year = AOC_YEAR,
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      const updated = this.writeDay({
        ...current,
        puzzleInput: input,
        puzzleInputSource: source,
        puzzleInputFetchedAt: Date.now(),
      });
      syncPuzzleInputToWorkspace(day, "java", input, year, this.workspaceRoot);
      syncPuzzleInputToWorkspace(day, "cpp", input, year, this.workspaceRoot);
      return updated;
    });
  }

  saveCode(
    day: number,
    language: LanguageId,
    source: string,
    activePart?: 1 | 2,
    year = AOC_YEAR,
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, language, year);
      return this.writeDay({
        ...current,
        activeLanguage: language,
        activePart: activePart ?? current.activePart,
        sources: {
          ...current.sources,
          [language]: source,
        },
      });
    });
  }

  resetCode(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
    meta?: { sessionId?: string },
  ): AocDayRecord {
    return this.transaction(() => {
      const now = Date.now();
      const current = this.getDay(day, language, year);
      const preSnap = this.captureWorkspaceSnapshotInTx(
        day,
        language,
        year,
        now,
      );
      const updated = this.writeDay({
        ...current,
        activeLanguage: language,
        sources: {
          ...current.sources,
          [language]: aocStarterSource(language, day),
        },
      });
      this.insertActivityEventInTx({
        year,
        day,
        part: current.activePart,
        language,
        kind: "workspace-reset",
        sessionId: meta?.sessionId,
        snapshotId: preSnap.id,
        occurredAt: now,
        payload: {
          scope: "code-only",
          preCodeLines: preSnap.codeLines,
          preCodeBytes: preSnap.codeBytes,
          hadCustomCode: preSnap.hasCustomCode,
        },
      });
      return updated;
    });
  }

  saveExamples(
    day: number,
    examples: AocExampleCase[],
    year = AOC_YEAR,
    meta?: { sessionId?: string },
  ): AocDayRecord {
    return this.transaction(() => {
      const now = Date.now();
      const current = this.getDay(day, "java", year);
      const updated = this.writeDay({
        ...current,
        examples,
      });
      this.insertActivityEventInTx({
        year,
        day,
        part: current.activePart,
        language: current.activeLanguage,
        kind: "examples-saved",
        sessionId: meta?.sessionId,
        occurredAt: now,
        payload: {
          count: examples.length,
          labels: examples.map((ex) => ex.label),
          inputBytes: examples.reduce(
            (sum, ex) => sum + Buffer.byteLength(ex.input ?? "", "utf8"),
            0,
          ),
          hasExpectedPart1: examples.some((ex) => Boolean(ex.expectedPart1)),
          hasExpectedPart2: examples.some((ex) => Boolean(ex.expectedPart2)),
        },
      });
      return updated;
    });
  }

  appendRuns(
    day: number,
    results: AocRunResult[],
    year = AOC_YEAR,
    meta?: { sessionId?: string; activeFile?: string; language?: LanguageId },
  ): AocDayRecord {
    return this.transaction(() => {
      const fallbackLang =
        results[0]?.language ?? meta?.language ?? "java";
      const current = this.getDay(day, fallbackLang, year);
      const snapshotsByLang = new Map<LanguageId, AocSnapshotMeta>();

      const enrichedResults: AocRunResult[] = results.map((r) => {
        const lang = r.language ?? meta?.language ?? current.activeLanguage;
        let snap = snapshotsByLang.get(lang);
        if (!snap) {
          snap = this.captureWorkspaceSnapshotInTx(
            day,
            lang,
            year,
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

        this.insertActivityEventInTx({
          year,
          day,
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
        return enriched;
      });

      const runs = [...current.runs, ...enrichedResults].slice(
        -MAX_STORED_RUNS,
      );
      return this.writeDay({
        ...current,
        runs,
      });
    });
  }

  recordSubmission(
    day: number,
    submission: AocSubmission,
    year = AOC_YEAR,
    meta?: {
      language?: LanguageId;
      entryPath?: string;
      activeFile?: string;
      sessionId?: string;
    },
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, meta?.language ?? "java", year);
      const language =
        submission.language ?? meta?.language ?? current.activeLanguage;
      const entryPath =
        submission.entryPath ??
        meta?.entryPath ??
        current.entryFiles?.[language] ??
        defaultEntryPath(language, day);
      const sessionId = submission.sessionId ?? meta?.sessionId;
      const submittedAt = submission.submittedAt || Date.now();
      const snap = this.captureWorkspaceSnapshotInTx(
        day,
        language,
        year,
        submittedAt,
      );

      const enriched: AocSubmission = {
        ...submission,
        submittedAt,
        language,
        entryPath,
        snapshotId: submission.snapshotId ?? snap.id,
        ...(sessionId ? { sessionId } : {}),
      };

      const submissions = [...current.submissions, enriched];
      let stars = current.stars;
      const solvedAnswers = { ...current.solvedAnswers };
      let activePart = current.activePart;

      if (enriched.verdict === "correct") {
        if (enriched.part === 1) {
          stars = Math.max(stars, 1) as 0 | 1 | 2;
          solvedAnswers.part1 = enriched.answer;
          activePart = 2;
        } else {
          stars = 2;
          solvedAnswers.part2 = enriched.answer;
        }
      } else if (enriched.verdict === "already-solved") {
        if (enriched.part === 1) {
          stars = Math.max(stars, 1) as 0 | 1 | 2;
        } else {
          stars = 2;
        }
      }

      const updated = this.writeDay({
        ...current,
        stars,
        solvedAnswers,
        activePart,
        submissions,
      });

      this.insertActivityEventInTx({
        year,
        day,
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
          !this.db
            .prepare(
              "SELECT 1 FROM aoc_solutions WHERE year = ? AND day = ? AND part = ? AND language = ?",
            )
            .get(year, day, enriched.part, language));

      if (shouldCaptureSolution) {
        const dupSolution = this.db
          .prepare(
            "SELECT id FROM aoc_solutions WHERE year = ? AND day = ? AND part = ? AND language = ? AND snapshot_id = ?",
          )
          .get(year, day, enriched.part, language, snap.id) as
          | { id: string }
          | undefined;

        if (!dupSolution) {
          const solutionId = randomUUID();
          this.db
            .prepare(
              `INSERT INTO aoc_solutions(id, year, day, part, language, entry_path, answer, submission_id, session_id, snapshot_id, captured_at)
               VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            )
            .run(
              solutionId,
              year,
              day,
              enriched.part,
              language,
              entryPath ?? null,
              enriched.answer,
              enriched.id,
              sessionId ?? null,
              snap.id,
              submittedAt,
            );
          this.insertActivityEventInTx({
            year,
            day,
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

  getHelp(day: number, year = AOC_YEAR): AocHelpEntry[] {
    return this.getDay(day, "java", year).help;
  }

  upsertHelp(day: number, entry: AocHelpEntry, year = AOC_YEAR): AocHelpEntry[] {
    return this.transaction(() => {
      const current = this.getDay(day, entry.language, year);
      const idx = current.help.findIndex((h) => h.id === entry.id);
      const existing = idx >= 0 ? current.help[idx] : undefined;

      const snapshotId =
        entry.snapshotId ??
        existing?.snapshotId ??
        this.captureWorkspaceSnapshotInTx(
          day,
          entry.language,
          year,
          entry.askedAt || Date.now(),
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
      this.writeDay({ ...current, help });

      this.insertHelpEventIfMissingInTx({
        year,
        day,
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
        this.insertHelpEventIfMissingInTx({
          year,
          day,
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
        this.insertHelpEventIfMissingInTx({
          year,
          day,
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

  markPendingHelpStopped(day: number, year = AOC_YEAR): AocHelpEntry[] {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      let changed = false;
      const now = Date.now();
      const help = current.help.map((h) => {
        if (h.state === "pending") {
          changed = true;
          const stopped: AocHelpEntry = {
            ...h,
            state: "failed",
            error: "Stopped by user.",
          };
          this.insertHelpEventIfMissingInTx({
            year,
            day,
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
              error: "Stopped by user.",
              durationMs: Math.max(0, now - h.askedAt),
              ...(h.activeFile ? { activeFile: h.activeFile } : {}),
              ...(h.entryPath ? { entryPath: h.entryPath } : {}),
            },
          });
          return stopped;
        }
        return h;
      });
      if (changed) {
        this.writeDay({ ...current, help });
      }
      return help;
    });
  }

  clearHelp(
    day: number,
    year = AOC_YEAR,
    meta?: { sessionId?: string; threadId?: string },
  ): AocHelpEntry[] {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      if (meta?.threadId) {
        const targetThread = normalizePromptbookThreadId(meta.threadId);
        const remaining = current.help.filter(
          (h) => normalizePromptbookThreadId(h.threadId) !== targetThread,
        );
        const clearedCount = current.help.length - remaining.length;
        this.writeDay({ ...current, help: remaining });
        this.insertActivityEventInTx({
          year,
          day,
          part: current.activePart,
          language: current.activeLanguage,
          kind: "help-cleared",
          sessionId: meta.sessionId,
          occurredAt: Date.now(),
          payload: { clearedCount, threadId: meta.threadId },
        });
        return remaining;
      }

      const clearedCount = current.help.length;
      this.writeDay({ ...current, help: [] });
      this.insertActivityEventInTx({
        year,
        day,
        part: current.activePart,
        language: current.activeLanguage,
        kind: "help-cleared",
        sessionId: meta?.sessionId,
        occurredAt: Date.now(),
        payload: { clearedCount },
      });
      return [];
    });
  }

  projectDirFor(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
  ): string {
    validateDayNum(day);
    return workspaceDirFor(day, language, year, this.workspaceRoot);
  }

  getProject(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    return readWorkspaceSnapshot(day, language, year, this.workspaceRoot);
  }

  ensureProjectForDay(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    return this.transaction(() => {
      const initKey = `ws-init:${year}:${day}:${language}`;
      const initDone = this.db
        .prepare("SELECT value FROM aoc_meta WHERE key = ?")
        .get(initKey) as { value: string } | undefined;

      const existingDay = this.readStoredDay(day, year);

      if (!initDone) {
        const prefix = `${dayFolderName(day)}/`;
        const prevVfsRows = this.db
          .prepare(
            "SELECT path, content FROM aoc_project_files WHERE year = ? AND language = ? AND path LIKE ?",
          )
          .all(year, language, `${prefix}%`) as {
          path: string;
          content: string;
        }[];

        const legacyCustomFiles: Record<string, string> = {};
        const prevStarterPath =
          language === "cpp" ? `${prefix}main.cpp` : `${prefix}Main.java`;
        for (const row of prevVfsRows) {
          if (
            row.path !== prevStarterPath ||
            !isStarterEquivalent(language, day, row.content)
          ) {
            legacyCustomFiles[row.path] = row.content;
          }
        }

        const legacySrc = existingDay?.sources?.[language];
        if (
          Object.keys(legacyCustomFiles).length === 0 &&
          existingDay &&
          legacySrc &&
          !isStarterEquivalent(language, day, legacySrc)
        ) {
          const fallbackName =
            language === "cpp" ? "solution.cpp" : "Solution.java";
          legacyCustomFiles[fallbackName] = legacySrc;
        }

        const snapshot = ensureDayWorkspace(day, language, {
          year,
          rootBase: this.workspaceRoot,
          puzzleInput: existingDay?.puzzleInput,
          legacyCustomFiles,
          alreadyInitialized: false,
        });

        this.db
          .prepare(
            "INSERT INTO aoc_meta(key, value) VALUES(?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'",
          )
          .run(initKey);

        if (existingDay) {
          const savedEntry = existingDay.entryFiles?.[language];
          if (!savedEntry || snapshot.files[savedEntry] === undefined) {
            const defEntry = defaultEntryPath(language, day);
            const nextEntry =
              snapshot.files[defEntry] !== undefined
                ? defEntry
                : (listRunnableEntries(language, snapshot.files, day)[0] ??
                  defEntry);
            this.writeDay({
              ...existingDay,
              entryFiles: {
                ...existingDay.entryFiles,
                [language]: nextEntry,
              },
            });
          }
        }

        return snapshot;
      }

      return ensureDayWorkspace(day, language, {
        year,
        rootBase: this.workspaceRoot,
        puzzleInput: existingDay?.puzzleInput,
        alreadyInitialized: true,
      });
    });
  }

  putProjectFile(
    day: number,
    language: LanguageId,
    rawPath: string,
    content: string,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    const norm = normalizeProjectPath(rawPath);
    const snapshot = writeWorkspaceFile(
      day,
      language,
      norm,
      content,
      year,
      this.workspaceRoot,
    );
    if (norm === "input.txt") {
      this.transaction(() => {
        const current = this.getDay(day, language, year);
        if (current.puzzleInput !== content) {
          this.writeDay({
            ...current,
            puzzleInput: content,
            puzzleInputSource: "manual",
            puzzleInputFetchedAt: Date.now(),
          });
        }
      });
    }
    return snapshot;
  }

  createProjectFile(
    day: number,
    language: LanguageId,
    rawPath: string,
    content?: string,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    return createWorkspaceFile(
      day,
      language,
      rawPath,
      content,
      year,
      this.workspaceRoot,
    );
  }

  createProjectFolder(
    day: number,
    language: LanguageId,
    rawPath: string,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    return createWorkspaceFolder(
      day,
      language,
      rawPath,
      year,
      this.workspaceRoot,
    );
  }

  renameProjectPath(
    day: number,
    language: LanguageId,
    rawOldPath: string,
    rawNewPath: string,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    const oldPath = normalizeProjectPath(rawOldPath);
    const newPath = normalizeProjectPath(rawNewPath);
    const dir = this.projectDirFor(day, language, year);
    const isFolder =
      existsSync(path.join(dir, oldPath)) &&
      // Check in snapshot/disk whether oldPath was a folder.
      readWorkspaceSnapshot(day, language, year, this.workspaceRoot).folders.includes(
        oldPath,
      );
    const snapshot = renameWorkspacePath(
      day,
      language,
      oldPath,
      newPath,
      year,
      this.workspaceRoot,
    );
    this.transaction(() => {
      this.updateDayEntryPathOnRename(
        day,
        language,
        oldPath,
        newPath,
        isFolder,
        year,
      );
    });
    return snapshot;
  }

  private updateDayEntryPathOnRename(
    day: number,
    language: LanguageId,
    oldPath: string,
    newPath: string,
    isFolder: boolean,
    year: number,
  ) {
    const rec = this.readStoredDay(day, year);
    if (!rec) return;
    const curr = rec.entryFiles?.[language];
    if (!curr) return;
    let updated: string | undefined;
    if (curr === oldPath) {
      updated = newPath;
    } else if (isFolder && curr.startsWith(`${oldPath}/`)) {
      updated = newPath + curr.slice(oldPath.length);
    }
    if (updated) {
      this.writeDay({
        ...rec,
        entryFiles: { ...rec.entryFiles, [language]: updated },
      });
    }
  }

  deleteProjectPath(
    day: number,
    language: LanguageId,
    rawTargetPath: string,
    year = AOC_YEAR,
  ): AocProjectSnapshot {
    validateDayNum(day);
    return deleteWorkspacePath(
      day,
      language,
      rawTargetPath,
      year,
      this.workspaceRoot,
    );
  }

  resetDayStarter(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
    meta?: { sessionId?: string },
  ): AocProjectSnapshot {
    validateDayNum(day);
    return this.transaction(() => {
      const now = Date.now();
      const current = this.getDay(day, language, year);
      const preSnap = this.captureWorkspaceSnapshotInTx(
        day,
        language,
        year,
        now,
      );
      const snapshot = resetWorkspaceStarter(
        day,
        language,
        year,
        this.workspaceRoot,
      );
      const starter = dayStarterFile(language, day);
      this.writeDay({
        ...current,
        activeLanguage: language,
        entryFiles: { ...current.entryFiles, [language]: starter.path },
        sources: { ...current.sources, [language]: starter.content },
      });
      this.insertActivityEventInTx({
        year,
        day,
        part: current.activePart,
        language,
        kind: "workspace-reset",
        sessionId: meta?.sessionId,
        snapshotId: preSnap.id,
        occurredAt: now,
        payload: {
          scope: "day-starter",
          preCodeLines: preSnap.codeLines,
          preCodeBytes: preSnap.codeBytes,
          hadCustomCode: preSnap.hasCustomCode,
        },
      });
      return snapshot;
    });
  }

  setDayEntryFile(
    day: number,
    language: LanguageId,
    rawEntryPath: string,
    year = AOC_YEAR,
  ): AocDayRecord {
    const entryPath = normalizeProjectPath(rawEntryPath);
    return this.transaction(() => {
      const current = this.getDay(day, language, year);
      return this.writeDay({
        ...current,
        activeLanguage: language,
        entryFiles: {
          ...current.entryFiles,
          [language]: entryPath,
        },
      });
    });
  }

  private captureWorkspaceSnapshotInTx(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
    now = Date.now(),
  ): AocSnapshotMeta {
    validateDayNum(day);
    const diskSnap = readWorkspaceSnapshot(day, language, year, this.workspaceRoot);
    let files = { ...diskSnap.files };
    let folders = [...diskSnap.folders];

    if (Object.keys(files).length === 0) {
      const fallbackSrc = this.readStoredDay(day, year)?.sources?.[language];
      if (fallbackSrc !== undefined && fallbackSrc.length > 0) {
        const entry = defaultEntryPath(language, day);
        files = { [entry]: fallbackSrc };
        const slash = entry.lastIndexOf("/");
        if (slash > 0 && folders.length === 0) {
          folders = [entry.slice(0, slash)];
        }
      }
    }

    const sortedPaths = Object.keys(files).sort((a, b) => a.localeCompare(b));
    const sortedFolders = [...folders].sort((a, b) => a.localeCompare(b));
    const fileHashes: Record<string, string> = {};
    const insertBlob = this.db.prepare(
      `INSERT OR IGNORE INTO aoc_file_blobs(sha256, content, bytes, created_at)
       VALUES(?, ?, ?, ?)`,
    );

    let codeFiles = 0;
    let codeLines = 0;
    let codeBytes = 0;
    let hasCustomCode = false;
    const starter = dayStarterFile(language, day);

    for (const relPath of sortedPaths) {
      const content = files[relPath] ?? "";
      const hash = sha256Hex(content);
      const bytes = Buffer.byteLength(content, "utf8");
      fileHashes[relPath] = hash;
      insertBlob.run(hash, content, bytes, now);

      if (CODE_FILE_RE.test(relPath)) {
        codeFiles++;
        codeLines += countLines(content);
        codeBytes += bytes;
      }
      if (relPath !== "input.txt") {
        if (relPath !== starter.path || !isStarterEquivalent(language, day, content)) {
          hasCustomCode = true;
        }
      }
    }

    const manifestJson = JSON.stringify({
      files: fileHashes,
      folders: sortedFolders,
    });
    const manifestSha256 = sha256Hex(manifestJson);

    const existing = this.db
      .prepare(
        `SELECT id, year, day, language, manifest_sha256, file_count, code_files, code_lines, code_bytes, has_custom_code, created_at
         FROM aoc_snapshots
         WHERE year = ? AND day = ? AND language = ? AND manifest_sha256 = ?`,
      )
      .get(year, day, language, manifestSha256) as
      | {
          id: string;
          year: number;
          day: number;
          language: string;
          manifest_sha256: string;
          file_count: number;
          code_files: number;
          code_lines: number;
          code_bytes: number;
          has_custom_code: number;
          created_at: number;
        }
      | undefined;

    if (existing) {
      return {
        id: existing.id,
        year: existing.year,
        day: existing.day,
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
    this.db
      .prepare(
        `INSERT INTO aoc_snapshots(
           id, year, day, language, manifest_sha256, manifest_json,
           file_count, code_files, code_lines, code_bytes, has_custom_code, created_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        year,
        day,
        language,
        manifestSha256,
        manifestJson,
        fileCount,
        codeFiles,
        codeLines,
        codeBytes,
        hasCustomCode ? 1 : 0,
        now,
      );

    return {
      id,
      year,
      day,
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

  captureWorkspaceSnapshot(
    day: number,
    language: LanguageId,
    year = AOC_YEAR,
    now = Date.now(),
  ): AocSnapshotMeta {
    return this.transaction(() =>
      this.captureWorkspaceSnapshotInTx(day, language, year, now),
    );
  }

  getSnapshot(snapshotId: string): AocHydratedSnapshot | undefined {
    const row = this.db
      .prepare(
        `SELECT id, year, day, language, manifest_sha256, manifest_json,
                file_count, code_files, code_lines, code_bytes, has_custom_code, created_at
         FROM aoc_snapshots WHERE id = ?`,
      )
      .get(snapshotId) as
      | {
          id: string;
          year: number;
          day: number;
          language: string;
          manifest_sha256: string;
          manifest_json: string;
          file_count: number;
          code_files: number;
          code_lines: number;
          code_bytes: number;
          has_custom_code: number;
          created_at: number;
        }
      | undefined;
    if (!row) return undefined;

    const parsed = JSON.parse(row.manifest_json) as {
      files?: Record<string, string>;
      folders?: string[];
    };
    const fileHashes = parsed.files ?? {};
    const folders = parsed.folders ?? [];
    const files: Record<string, string> = {};
    const selectBlob = this.db.prepare(
      "SELECT content FROM aoc_file_blobs WHERE sha256 = ?",
    );
    for (const relPath of Object.keys(fileHashes).sort((a, b) =>
      a.localeCompare(b),
    )) {
      const blob = selectBlob.get(fileHashes[relPath]) as
        | { content: string }
        | undefined;
      if (blob) {
        files[relPath] = blob.content;
      }
    }

    return {
      id: row.id,
      year: row.year,
      day: row.day,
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

  private insertActivityEventInTx(input: {
    id?: string;
    year: number;
    day: number;
    part?: 1 | 2;
    language?: LanguageId;
    kind: AocActivityEventKind;
    sessionId?: string;
    entityId?: string;
    snapshotId?: string;
    occurredAt: number;
    payload: Record<string, unknown>;
  }): string {
    const id = input.id ?? randomUUID();
    this.db
      .prepare(
        `INSERT INTO aoc_activity_events(
           id, year, day, part, language, kind, session_id, entity_id, snapshot_id, occurred_at, payload_json
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        input.year,
        input.day,
        input.part ?? null,
        input.language ?? null,
        input.kind,
        input.sessionId ?? null,
        input.entityId ?? null,
        input.snapshotId ?? null,
        input.occurredAt,
        JSON.stringify(input.payload),
      );
    return id;
  }

  private insertHelpEventIfMissingInTx(input: {
    year: number;
    day: number;
    part?: 1 | 2;
    language: LanguageId;
    kind: "help-asked" | "help-answered" | "help-failed";
    sessionId?: string;
    entityId: string;
    snapshotId?: string;
    occurredAt: number;
    payload: Record<string, unknown>;
  }) {
    const exists = this.db
      .prepare(
        "SELECT 1 FROM aoc_activity_events WHERE entity_id = ? AND kind = ?",
      )
      .get(input.entityId, input.kind);
    if (!exists) {
      this.insertActivityEventInTx(input);
    }
  }

  private mapSessionRow(row: {
    id: string;
    year: number;
    day: number;
    opened_at: number;
    left_at: number | null;
    last_seen_at: number;
    elapsed_ms: number | null;
    active_ms: number;
    open_language: string;
    leave_language: string | null;
    open_part: number;
    leave_part: number | null;
    open_stars: number;
    leave_stars: number | null;
    open_snapshot_id: string | null;
    leave_snapshot_id: string | null;
    leave_reason: string | null;
  }): AocSessionRecord {
    return {
      id: row.id,
      year: row.year,
      day: row.day,
      openedAt: row.opened_at,
      ...(row.left_at !== null ? { leftAt: row.left_at } : {}),
      lastSeenAt: row.last_seen_at,
      ...(row.elapsed_ms !== null ? { elapsedMs: row.elapsed_ms } : {}),
      activeMs: row.active_ms,
      openLanguage: row.open_language as LanguageId,
      ...(row.leave_language
        ? { leaveLanguage: row.leave_language as LanguageId }
        : {}),
      openPart: (row.open_part === 2 ? 2 : 1) as 1 | 2,
      ...(row.leave_part !== null
        ? { leavePart: (row.leave_part === 2 ? 2 : 1) as 1 | 2 }
        : {}),
      openStars: (row.open_stars === 2 ? 2 : row.open_stars === 1 ? 1 : 0) as
        | 0
        | 1
        | 2,
      ...(row.leave_stars !== null
        ? {
            leaveStars: (row.leave_stars === 2
              ? 2
              : row.leave_stars === 1
                ? 1
                : 0) as 0 | 1 | 2,
          }
        : {}),
      ...(row.open_snapshot_id ? { openSnapshotId: row.open_snapshot_id } : {}),
      ...(row.leave_snapshot_id
        ? { leaveSnapshotId: row.leave_snapshot_id }
        : {}),
      ...(row.leave_reason
        ? { leaveReason: row.leave_reason as AocSessionLeaveReason }
        : {}),
    };
  }

  openSession(input: {
    visitId: string;
    day: number;
    year?: number;
    language: LanguageId;
    part: 1 | 2;
    activeFile?: string;
    entryPath?: string;
    openedAt?: number;
  }): AocSessionRecord {
    validateDayNum(input.day);
    const year = input.year ?? AOC_YEAR;
    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM aoc_sessions WHERE id = ?")
        .get(input.visitId) as Parameters<AocStore["mapSessionRow"]>[0] | undefined;
      if (existing) {
        return this.mapSessionRow(existing);
      }

      const openedAt = input.openedAt ?? Date.now();
      const dayRecord = this.getDay(input.day, input.language, year);
      const snap = this.captureWorkspaceSnapshotInTx(
        input.day,
        input.language,
        year,
        openedAt,
      );

      this.db
        .prepare(
          `INSERT INTO aoc_sessions(
             id, year, day, opened_at, last_seen_at, active_ms,
             open_language, open_part, open_stars, open_snapshot_id
           ) VALUES(?, ?, ?, ?, ?, 0, ?, ?, ?, ?)`,
        )
        .run(
          input.visitId,
          year,
          input.day,
          openedAt,
          openedAt,
          input.language,
          input.part,
          dayRecord.stars,
          snap.id,
        );

      this.insertActivityEventInTx({
        year,
        day: input.day,
        part: input.part,
        language: input.language,
        kind: "problem-opened",
        sessionId: input.visitId,
        entityId: input.visitId,
        snapshotId: snap.id,
        occurredAt: openedAt,
        payload: {
          stars: dayRecord.stars,
          hasInput: Boolean(dayRecord.puzzleInput),
          ...(input.activeFile ? { activeFile: input.activeFile } : {}),
          ...(input.entryPath ? { entryPath: input.entryPath } : {}),
          codeFiles: snap.codeFiles,
          codeLines: snap.codeLines,
          hasCustomCode: snap.hasCustomCode,
        },
      });

      const created = this.db
        .prepare("SELECT * FROM aoc_sessions WHERE id = ?")
        .get(input.visitId) as Parameters<AocStore["mapSessionRow"]>[0];
      return this.mapSessionRow(created);
    });
  }

  pauseSession(input: {
    visitId: string;
    day: number;
    year?: number;
    language: LanguageId;
    part: 1 | 2;
    activeFile?: string;
    entryPath?: string;
    activeMs: number;
    diagnosticErrors?: number;
    at?: number;
  }): AocSessionRecord | undefined {
    validateDayNum(input.day);
    const year = input.year ?? AOC_YEAR;
    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM aoc_sessions WHERE id = ?")
        .get(input.visitId) as Parameters<AocStore["mapSessionRow"]>[0] | undefined;
      if (!existing || existing.left_at !== null) {
        return existing ? this.mapSessionRow(existing) : undefined;
      }

      const at = input.at ?? Date.now();
      const dayRecord = this.getDay(input.day, input.language, year);
      const snap = this.captureWorkspaceSnapshotInTx(
        input.day,
        input.language,
        year,
        at,
      );
      const nextActiveMs = Math.max(
        existing.active_ms,
        Math.max(0, Math.round(input.activeMs)),
      );

      this.db
        .prepare(
          `UPDATE aoc_sessions
           SET last_seen_at = ?,
               active_ms = ?,
               leave_language = ?,
               leave_part = ?,
               leave_stars = ?,
               leave_snapshot_id = ?
           WHERE id = ? AND left_at IS NULL`,
        )
        .run(
          at,
          nextActiveMs,
          input.language,
          input.part,
          dayRecord.stars,
          snap.id,
          input.visitId,
        );

      const updated = this.db
        .prepare("SELECT * FROM aoc_sessions WHERE id = ?")
        .get(input.visitId) as Parameters<AocStore["mapSessionRow"]>[0];
      return this.mapSessionRow(updated);
    });
  }

  leaveSession(input: {
    visitId: string;
    day: number;
    year?: number;
    language: LanguageId;
    part: 1 | 2;
    activeFile?: string;
    entryPath?: string;
    elapsedMs?: number;
    activeMs?: number;
    reason: AocSessionLeaveReason;
    diagnosticErrors?: number;
    leftAt?: number;
  }): AocSessionRecord {
    validateDayNum(input.day);
    const year = input.year ?? AOC_YEAR;
    return this.transaction(() => {
      const existing = this.db
        .prepare("SELECT * FROM aoc_sessions WHERE id = ?")
        .get(input.visitId) as Parameters<AocStore["mapSessionRow"]>[0] | undefined;
      if (existing && existing.left_at !== null) {
        return this.mapSessionRow(existing);
      }

      const leftAt = input.leftAt ?? Date.now();
      const dayRecord = this.getDay(input.day, input.language, year);
      const snap = this.captureWorkspaceSnapshotInTx(
        input.day,
        input.language,
        year,
        leftAt,
      );

      if (!existing) {
        const openedAt = Math.max(
          0,
          leftAt - Math.max(0, Math.round(input.elapsedMs ?? 0)),
        );
        const activeMs = Math.max(0, Math.round(input.activeMs ?? 0));
        const elapsedMs =
          input.elapsedMs !== undefined
            ? Math.max(0, Math.round(input.elapsedMs))
            : Math.max(0, leftAt - openedAt);
        this.db
          .prepare(
            `INSERT INTO aoc_sessions(
               id, year, day, opened_at, left_at, last_seen_at, elapsed_ms, active_ms,
               open_language, leave_language, open_part, leave_part, open_stars, leave_stars,
               open_snapshot_id, leave_snapshot_id, leave_reason
             ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            input.visitId,
            year,
            input.day,
            openedAt,
            leftAt,
            leftAt,
            elapsedMs,
            activeMs,
            input.language,
            input.language,
            input.part,
            input.part,
            dayRecord.stars,
            dayRecord.stars,
            snap.id,
            snap.id,
            input.reason,
          );
      } else {
        const elapsedMs =
          input.elapsedMs !== undefined
            ? Math.max(0, Math.round(input.elapsedMs))
            : Math.max(0, leftAt - existing.opened_at);
        const activeMs = Math.max(
          existing.active_ms,
          Math.max(0, Math.round(input.activeMs ?? existing.active_ms)),
        );
        this.db
          .prepare(
            `UPDATE aoc_sessions
             SET left_at = ?,
                 last_seen_at = ?,
                 elapsed_ms = ?,
                 active_ms = ?,
                 leave_language = ?,
                 leave_part = ?,
                 leave_stars = ?,
                 leave_snapshot_id = ?,
                 leave_reason = ?
             WHERE id = ? AND left_at IS NULL`,
          )
          .run(
            leftAt,
            leftAt,
            elapsedMs,
            activeMs,
            input.language,
            input.part,
            dayRecord.stars,
            snap.id,
            input.reason,
            input.visitId,
          );
      }

      const finalRow = this.db
        .prepare("SELECT * FROM aoc_sessions WHERE id = ?")
        .get(input.visitId) as Parameters<AocStore["mapSessionRow"]>[0];
      const finalSession = this.mapSessionRow(finalRow);

      this.insertActivityEventInTx({
        year,
        day: input.day,
        part: input.part,
        language: input.language,
        kind: "problem-left",
        sessionId: input.visitId,
        entityId: input.visitId,
        snapshotId: snap.id,
        occurredAt: leftAt,
        payload: {
          reason: input.reason,
          elapsedMs: finalSession.elapsedMs ?? 0,
          activeMs: finalSession.activeMs,
          stars: dayRecord.stars,
          ...(input.diagnosticErrors !== undefined
            ? { diagnosticErrors: input.diagnosticErrors }
            : {}),
          ...(input.activeFile ? { activeFile: input.activeFile } : {}),
          ...(input.entryPath ? { entryPath: input.entryPath } : {}),
          codeFiles: snap.codeFiles,
          codeLines: snap.codeLines,
          codeChangedFromOpen:
            finalSession.openSnapshotId !== undefined &&
            finalSession.openSnapshotId !== snap.id,
        },
      });

      return finalSession;
    });
  }

  listSessions(
    opts: { year?: number; day?: number; limit?: number } = {},
  ): AocSessionRecord[] {
    const year = opts.year ?? AOC_YEAR;
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 200));
    const where: string[] = ["year = ?"];
    const params: Array<number | string> = [year];
    if (opts.day !== undefined) {
      validateDayNum(opts.day);
      where.push("day = ?");
      params.push(opts.day);
    }
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM aoc_sessions WHERE ${where.join(" AND ")} ORDER BY opened_at DESC LIMIT ?`,
      )
      .all(...params) as Parameters<AocStore["mapSessionRow"]>[0][];
    return rows.map((r) => this.mapSessionRow(r));
  }

  listSolutions(
    opts: { year?: number; day?: number; part?: 1 | 2; limit?: number } = {},
  ): AocSolutionRecord[] {
    const year = opts.year ?? AOC_YEAR;
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 200));
    const where: string[] = ["year = ?"];
    const params: Array<number | string> = [year];
    if (opts.day !== undefined) {
      validateDayNum(opts.day);
      where.push("day = ?");
      params.push(opts.day);
    }
    if (opts.part !== undefined) {
      where.push("part = ?");
      params.push(opts.part);
    }
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM aoc_solutions WHERE ${where.join(" AND ")} ORDER BY captured_at DESC LIMIT ?`,
      )
      .all(...params) as {
      id: string;
      year: number;
      day: number;
      part: number;
      language: string;
      entry_path: string | null;
      answer: string;
      submission_id: string | null;
      session_id: string | null;
      snapshot_id: string;
      captured_at: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      year: r.year,
      day: r.day,
      part: (r.part === 2 ? 2 : 1) as 1 | 2,
      language: r.language as LanguageId,
      ...(r.entry_path ? { entryPath: r.entry_path } : {}),
      answer: r.answer,
      ...(r.submission_id ? { submissionId: r.submission_id } : {}),
      ...(r.session_id ? { sessionId: r.session_id } : {}),
      snapshotId: r.snapshot_id,
      capturedAt: r.captured_at,
    }));
  }

  listActivityEvents(
    opts: {
      year?: number;
      day?: number;
      kinds?: AocActivityEventKind[];
      sessionId?: string;
      limit?: number;
    } = {},
  ): AocActivityEvent[] {
    const year = opts.year ?? AOC_YEAR;
    const limit = Math.max(1, Math.min(2000, opts.limit ?? 200));
    const where: string[] = ["year = ?"];
    const params: Array<number | string> = [year];
    if (opts.day !== undefined) {
      validateDayNum(opts.day);
      where.push("day = ?");
      params.push(opts.day);
    }
    if (opts.sessionId) {
      where.push("session_id = ?");
      params.push(opts.sessionId);
    }
    if (opts.kinds && opts.kinds.length > 0) {
      where.push(`kind IN (${opts.kinds.map(() => "?").join(", ")})`);
      params.push(...opts.kinds);
    }
    params.push(limit);
    const rows = this.db
      .prepare(
        `SELECT * FROM aoc_activity_events
         WHERE ${where.join(" AND ")}
         ORDER BY occurred_at DESC, rowid DESC
         LIMIT ?`,
      )
      .all(...params) as {
      id: string;
      year: number;
      day: number;
      part: number | null;
      language: string | null;
      kind: string;
      session_id: string | null;
      entity_id: string | null;
      snapshot_id: string | null;
      occurred_at: number;
      payload_json: string;
    }[];
    return rows.map((r) => ({
      id: r.id,
      year: r.year,
      day: r.day,
      ...(r.part !== null
        ? { part: (r.part === 2 ? 2 : 1) as 1 | 2 }
        : {}),
      ...(r.language ? { language: r.language as LanguageId } : {}),
      kind: r.kind as AocActivityEventKind,
      ...(r.session_id ? { sessionId: r.session_id } : {}),
      ...(r.entity_id ? { entityId: r.entity_id } : {}),
      ...(r.snapshot_id ? { snapshotId: r.snapshot_id } : {}),
      occurredAt: r.occurred_at,
      payload: JSON.parse(r.payload_json) as Record<string, unknown>,
    }));
  }

  getActivitySummary(
    opts: { year?: number; day?: number } = {},
  ): AocActivitySummary {
    const year = opts.year ?? AOC_YEAR;
    const where: string[] = ["year = ?"];
    const params: Array<number | string> = [year];
    if (opts.day !== undefined) {
      validateDayNum(opts.day);
      where.push("day = ?");
      params.push(opts.day);
    }
    const whereSql = where.join(" AND ");

    const sessRow = this.db
      .prepare(
        `SELECT COUNT(*) AS total_sessions,
                COALESCE(SUM(active_ms), 0) AS total_active_ms,
                COALESCE(SUM(elapsed_ms), 0) AS total_elapsed_ms
         FROM aoc_sessions WHERE ${whereSql}`,
      )
      .get(...params) as {
      total_sessions: number;
      total_active_ms: number;
      total_elapsed_ms: number;
    };

    const evRow = this.db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE WHEN kind IN ('run', 'test-run') THEN 1 ELSE 0 END), 0) AS total_runs,
           COALESCE(SUM(CASE WHEN kind = 'test-run' THEN 1 ELSE 0 END), 0) AS test_runs,
           COALESCE(SUM(CASE WHEN kind IN ('run', 'test-run') AND json_extract(payload_json, '$.status') = 'compile-error' THEN 1 ELSE 0 END), 0) AS compile_errors,
           COALESCE(SUM(CASE WHEN kind IN ('run', 'test-run') AND json_extract(payload_json, '$.status') = 'runtime-error' THEN 1 ELSE 0 END), 0) AS runtime_errors,
           COALESCE(SUM(CASE WHEN kind IN ('run', 'test-run') AND json_extract(payload_json, '$.status') = 'timeout' THEN 1 ELSE 0 END), 0) AS timeouts,
           COALESCE(SUM(CASE WHEN kind = 'help-asked' THEN 1 ELSE 0 END), 0) AS help_questions,
           COALESCE(SUM(CASE WHEN kind = 'help-answered' THEN 1 ELSE 0 END), 0) AS help_answered,
           COALESCE(SUM(CASE WHEN kind = 'submission' THEN 1 ELSE 0 END), 0) AS submissions
         FROM aoc_activity_events WHERE ${whereSql}`,
      )
      .get(...params) as {
      total_runs: number;
      test_runs: number;
      compile_errors: number;
      runtime_errors: number;
      timeouts: number;
      help_questions: number;
      help_answered: number;
      submissions: number;
    };

    const solRow = this.db
      .prepare(
        `SELECT COUNT(*) AS solved_solutions FROM aoc_solutions WHERE ${whereSql}`,
      )
      .get(...params) as { solved_solutions: number };

    const snapRow = this.db
      .prepare(
        `SELECT COUNT(*) AS unique_snapshots FROM aoc_snapshots WHERE ${whereSql}`,
      )
      .get(...params) as { unique_snapshots: number };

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
}

const globalAoc = globalThis as typeof globalThis & {
  duoAocStores?: Map<string, AocStore>;
};

export function aocDatabase(): AocStore {
  const filename = aocFile();
  const stores = (globalAoc.duoAocStores ??= new Map<string, AocStore>());
  let db = stores.get(filename);
  if (db && Object.getPrototypeOf(db) !== AocStore.prototype) {
    try {
      db.db.close();
    } catch {
      /* Ignore close errors across hot reloads. */
    }
    stores.delete(filename);
    db = undefined;
  }
  if (!db) {
    db = new AocStore(filename);
    stores.set(filename, db);
  }
  return db;
}

export function closeProfileAocStores(profileId: string) {
  const stores = globalAoc.duoAocStores;
  if (!stores) return;
  const targets = new Set([
    aocFileFor(profileId, false),
    aocFileFor(profileId, true),
  ]);
  for (const filename of targets) {
    const db = stores.get(filename);
    if (db) {
      try {
        db.db.close();
      } catch {
        /* Ignore already-closed handles. */
      }
      stores.delete(filename);
    }
  }
}
