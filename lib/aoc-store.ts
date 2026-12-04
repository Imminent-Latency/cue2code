import { DatabaseSync } from "node:sqlite";
import { chmodSync, mkdirSync } from "node:fs";
import path from "node:path";
import type { LanguageId } from "./languages";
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
import { aocFile, aocFileFor } from "./practice-storage.mjs";

const MAX_STORED_RUNS = 20;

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

export class AocStore {
  db: DatabaseSync;

  constructor(filename = aocFile()) {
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
        return JSON.parse(row.value) as AocCalendar;
      } catch {
        /* Fall back to default calendar if corrupted. */
      }
    }
    return defaultAocCalendar();
  }

  saveCalendar(calendar: AocCalendar): AocCalendar {
    const year = calendar.year || AOC_YEAR;
    this.db
      .prepare(
        "INSERT INTO aoc_meta(key, value) VALUES(?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      )
      .run(`calendar:${year}`, JSON.stringify(calendar));
    return calendar;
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
    return rows.map((row) => {
      const d = JSON.parse(row.data) as AocDayRecord;
      const javaStarter = aocStarterSource("java", d.day);
      const cppStarter = aocStarterSource("cpp", d.day);
      const hasCode =
        (d.sources?.java && d.sources.java !== javaStarter) ||
        (d.sources?.cpp && d.sources.cpp !== cppStarter);
      return {
        day: d.day,
        title: d.title || `Day ${d.day}`,
        stars: d.stars ?? 0,
        hasPart2: Boolean(d.part2Html),
        hasInput: Boolean(d.puzzleInput && d.puzzleInput.length > 0),
        hasCode: Boolean(hasCode),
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
      return this.writeDay({
        ...current,
        puzzleInput: input,
        puzzleInputSource: source,
        puzzleInputFetchedAt: Date.now(),
      });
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
