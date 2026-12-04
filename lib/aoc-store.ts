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
  type AocCalendar,
  type AocDayRecord,
  type AocDaySummary,
  type AocExampleCase,
  type AocHelpEntry,
  type AocRunResult,
  type AocSubmission,
} from "./aoc-types";
import {
  aocFile,
  aocFileFor,
  aocWorkspacesRoot,
} from "./practice-storage.mjs";

const MAX_STORED_RUNS = 20;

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
    `);
  }

  transaction<T>(fn: () => T): T {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const result = fn();
      this.db.exec("COMMIT");
      return result;
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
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
        runCount: d.runs?.length ?? 0,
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
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, language, year);
      return this.writeDay({
        ...current,
        activeLanguage: language,
        sources: {
          ...current.sources,
          [language]: aocStarterSource(language, day),
        },
      });
    });
  }

  saveExamples(
    day: number,
    examples: AocExampleCase[],
    year = AOC_YEAR,
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      return this.writeDay({
        ...current,
        examples,
      });
    });
  }

  appendRuns(
    day: number,
    results: AocRunResult[],
    year = AOC_YEAR,
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      const runs = [...current.runs, ...results].slice(-MAX_STORED_RUNS);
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
  ): AocDayRecord {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      const submissions = [...current.submissions, submission];
      let stars = current.stars;
      const solvedAnswers = { ...current.solvedAnswers };
      let activePart = current.activePart;

      if (submission.verdict === "correct") {
        if (submission.part === 1) {
          stars = Math.max(stars, 1) as 0 | 1 | 2;
          solvedAnswers.part1 = submission.answer;
          activePart = 2;
        } else {
          stars = 2;
          solvedAnswers.part2 = submission.answer;
        }
      } else if (submission.verdict === "already-solved") {
        if (submission.part === 1) {
          stars = Math.max(stars, 1) as 0 | 1 | 2;
        } else {
          stars = 2;
        }
      }

      return this.writeDay({
        ...current,
        stars,
        solvedAnswers,
        activePart,
        submissions,
      });
    });
  }

  getHelp(day: number, year = AOC_YEAR): AocHelpEntry[] {
    return this.getDay(day, "java", year).help;
  }

  upsertHelp(day: number, entry: AocHelpEntry, year = AOC_YEAR): AocHelpEntry[] {
    return this.transaction(() => {
      const current = this.getDay(day, entry.language, year);
      const idx = current.help.findIndex((h) => h.id === entry.id);
      const help =
        idx >= 0
          ? current.help.map((h, i) => (i === idx ? entry : h))
          : [...current.help, entry];
      this.writeDay({ ...current, help });
      return help;
    });
  }

  markPendingHelpStopped(day: number, year = AOC_YEAR): AocHelpEntry[] {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      let changed = false;
      const help = current.help.map((h) => {
        if (h.state === "pending") {
          changed = true;
          return { ...h, state: "failed" as const, error: "Stopped by user." };
        }
        return h;
      });
      if (changed) {
        this.writeDay({ ...current, help });
      }
      return help;
    });
  }

  clearHelp(day: number, year = AOC_YEAR): AocHelpEntry[] {
    return this.transaction(() => {
      const current = this.getDay(day, "java", year);
      this.writeDay({ ...current, help: [] });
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
  ): AocProjectSnapshot {
    validateDayNum(day);
    const snapshot = resetWorkspaceStarter(
      day,
      language,
      year,
      this.workspaceRoot,
    );
    const starter = dayStarterFile(language, day);
    this.transaction(() => {
      const current = this.getDay(day, language, year);
      this.writeDay({
        ...current,
        activeLanguage: language,
        entryFiles: { ...current.entryFiles, [language]: starter.path },
        sources: { ...current.sources, [language]: starter.content },
      });
    });
    return snapshot;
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
