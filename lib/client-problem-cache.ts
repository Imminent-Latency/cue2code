import { openDB, type IDBPDatabase } from "idb";
import type { AocDayRecord, AocExampleCase } from "./aoc-types";
import type {
  SystemsCheckMissionRecord,
  SystemsCheckPart,
} from "./systemscheck-types";
import type { Problem } from "./types";

const DB_NAME = "c2c-problem-cache";
const DB_VERSION = 2;
const LEETCODE_STORE = "leetcode";
const AOC_STORE = "aoc";
const SYSTEMSCHECK_STORE = "systemscheck";

export interface CachedLeetCodeProblem {
  titleSlug: string;
  content: string;
  exampleInputs: { raw: string };
  javaStarter: string;
  cppStarter?: string;
  starters?: Problem["starters"];
  cachedAt: number;
}

export interface CachedAocDay {
  key?: string;
  year?: number;
  day?: number;
  title?: string;
  part1Html?: string;
  part2Html?: string;
  examples?: AocExampleCase[];
  puzzleInput?: string;
  cachedAt?: number;
}

export interface CachedSystemsCheckMission {
  mission: number;
  title?: string;
  parts?: SystemsCheckPart[];
  examples?: AocExampleCase[];
  puzzleInput?: string;
  cachedAt?: number;
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

async function openCacheDb(): Promise<IDBPDatabase | null> {
  if (!hasIndexedDb()) return null;
  return openDB(DB_NAME, DB_VERSION, {
    upgrade(db) {
      if (!db.objectStoreNames.contains(LEETCODE_STORE)) {
        db.createObjectStore(LEETCODE_STORE, { keyPath: "titleSlug" });
      }
      if (!db.objectStoreNames.contains(AOC_STORE)) {
        db.createObjectStore(AOC_STORE, { keyPath: "key" });
      }
      if (!db.objectStoreNames.contains(SYSTEMSCHECK_STORE)) {
        db.createObjectStore(SYSTEMSCHECK_STORE, { keyPath: "mission" });
      }
    },
  });
}

function aocCacheKey(year: number, day: number): string {
  return `${year}:${day}`;
}

/**
 * Cache third-party LeetCode problem statement, scraped examples, and raw
 * starters locally in IndexedDB so server storage remains metadata-only.
 */
export async function cacheLeetCodeProblem(problem: Problem): Promise<void> {
  if (!problem.titleSlug) return;
  const db = await openCacheDb();
  if (!db) return;
  try {
    const existing = (await db.get(LEETCODE_STORE, problem.titleSlug)) as
      | CachedLeetCodeProblem
      | undefined;
    const entry: CachedLeetCodeProblem = {
      titleSlug: problem.titleSlug,
      content: problem.content || existing?.content || "",
      exampleInputs: problem.exampleInputs?.raw
        ? { raw: problem.exampleInputs.raw }
        : existing?.exampleInputs ?? { raw: "" },
      javaStarter: problem.javaStarter || existing?.javaStarter || "",
      ...(problem.cppStarter || existing?.cppStarter
        ? { cppStarter: problem.cppStarter || existing?.cppStarter }
        : {}),
      ...(problem.starters || existing?.starters
        ? { starters: problem.starters ?? existing?.starters }
        : {}),
      cachedAt: Date.now(),
    };
    await db.put(LEETCODE_STORE, entry);
  } finally {
    db.close();
  }
}

export async function getCachedLeetCodeProblem(
  titleSlug: string,
): Promise<CachedLeetCodeProblem | undefined> {
  if (!titleSlug) return undefined;
  const db = await openCacheDb();
  if (!db) return undefined;
  try {
    return (await db.get(LEETCODE_STORE, titleSlug)) as
      | CachedLeetCodeProblem
      | undefined;
  } finally {
    db.close();
  }
}

/**
 * Preserve already-hydrated LeetCode problem fields from `existing` when a fresh
 * server payload (`incoming`) has been stripped by the zero-verbatim policy.
 */
export function preserveHydratedProblem(
  incoming: Problem,
  existing?: Problem,
): Problem {
  if (!existing || existing.titleSlug !== incoming.titleSlug) {
    return incoming;
  }
  const needContent = !incoming.content && Boolean(existing.content);
  const needExamples =
    !incoming.exampleInputs?.raw && Boolean(existing.exampleInputs?.raw);
  const needJava = !incoming.javaStarter && Boolean(existing.javaStarter);
  const needCpp = !incoming.cppStarter && Boolean(existing.cppStarter);
  const needStarters = !incoming.starters && Boolean(existing.starters);
  if (
    !needContent &&
    !needExamples &&
    !needJava &&
    !needCpp &&
    !needStarters
  ) {
    return incoming;
  }
  return {
    ...incoming,
    ...(needContent ? { content: existing.content } : {}),
    ...(needExamples ? { exampleInputs: existing.exampleInputs } : {}),
    ...(needJava ? { javaStarter: existing.javaStarter } : {}),
    ...(needCpp ? { cppStarter: existing.cppStarter } : {}),
    ...(needStarters ? { starters: existing.starters } : {}),
  };
}

/** Hydrate a stored metadata-only `Problem` from the browser's IndexedDB cache. */
export async function hydrateProblemFromCache(
  problem: Problem,
): Promise<Problem> {
  if (problem.content && problem.content.length > 0) return problem;
  const cached = await getCachedLeetCodeProblem(problem.titleSlug).catch(
    () => undefined,
  );
  if (!cached) return problem;
  return {
    ...problem,
    ...(cached.content ? { content: cached.content } : {}),
    ...(cached.exampleInputs?.raw
      ? { exampleInputs: cached.exampleInputs }
      : {}),
    ...(cached.javaStarter ? { javaStarter: cached.javaStarter } : {}),
    ...(cached.cppStarter ? { cppStarter: cached.cppStarter } : {}),
    ...(cached.starters ? { starters: cached.starters } : {}),
  };
}

/**
 * Cache Advent of Code puzzle HTML, scraped examples, and personal puzzle input
 * in IndexedDB. Merges into any existing cached entry so saving `puzzleInput`
 * does not clear cached puzzle HTML or vice versa.
 */
export async function cacheAocDay(
  year: number,
  day: number,
  update: CachedAocDay,
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  const key = aocCacheKey(year, day);
  try {
    const existing = (await db.get(AOC_STORE, key)) as CachedAocDay | undefined;
    const merged: CachedAocDay = {
      ...existing,
      ...update,
      key,
      year,
      day,
      cachedAt: Date.now(),
    };
    if (!update.part1Html && existing?.part1Html) {
      merged.part1Html = existing.part1Html;
    }
    if (!update.part2Html && existing?.part2Html) {
      merged.part2Html = existing.part2Html;
    }
    if ((!update.examples || update.examples.length === 0) && existing?.examples?.length) {
      merged.examples = existing.examples;
    }
    if (update.puzzleInput === undefined && existing?.puzzleInput !== undefined) {
      merged.puzzleInput = existing.puzzleInput;
    }
    await db.put(AOC_STORE, merged);
  } finally {
    db.close();
  }
}

export async function getCachedAocDay(
  year: number,
  day: number,
): Promise<CachedAocDay | undefined> {
  const db = await openCacheDb();
  if (!db) return undefined;
  try {
    return (await db.get(AOC_STORE, aocCacheKey(year, day))) as
      | CachedAocDay
      | undefined;
  } finally {
    db.close();
  }
}

/**
 * Preserve client-hydrated AoC puzzle HTML, personal input, and scraped
 * examples from `existing` when a server mutation returns a stripped day record.
 */
export function preserveHydratedAocDay(
  incoming: AocDayRecord,
  existing?: AocDayRecord,
  options?: { replaceExamples?: boolean },
): AocDayRecord {
  if (
    !existing ||
    existing.year !== incoming.year ||
    existing.day !== incoming.day
  ) {
    return incoming;
  }
  const part1Html = incoming.part1Html || existing.part1Html || "";
  const part2Html = incoming.part2Html || existing.part2Html;
  const puzzleInput =
    incoming.puzzleInput !== undefined
      ? incoming.puzzleInput
      : existing.puzzleInput;

  const examples: AocExampleCase[] = [...incoming.examples];
  if (!options?.replaceExamples && existing.examples?.length) {
    const seenInputs = new Set(examples.map((e) => e.input));
    for (const ex of existing.examples) {
      if (!seenInputs.has(ex.input)) {
        seenInputs.add(ex.input);
        examples.push(ex);
      }
    }
  }

  return {
    ...incoming,
    part1Html,
    ...(part2Html ? { part2Html } : {}),
    ...(puzzleInput !== undefined ? { puzzleInput } : {}),
    examples,
  };
}

/** Hydrate a stored metadata-only `AocDayRecord` from IndexedDB without losing user custom examples. */
export async function hydrateAocDayFromCache(
  day: AocDayRecord,
): Promise<AocDayRecord> {
  const cached = await getCachedAocDay(day.year, day.day).catch(() => undefined);
  if (!cached) return day;

  const mergedExamples: AocExampleCase[] = [...day.examples];
  if (cached.examples?.length) {
    const seenInputs = new Set(mergedExamples.map((e) => e.input));
    for (const ex of cached.examples) {
      if (!seenInputs.has(ex.input)) {
        seenInputs.add(ex.input);
        mergedExamples.push(ex);
      }
    }
  }

  return {
    ...day,
    part1Html: day.part1Html || cached.part1Html || "",
    ...(day.part2Html || cached.part2Html
      ? { part2Html: day.part2Html || cached.part2Html }
      : {}),
    examples: mergedExamples,
    ...(day.puzzleInput !== undefined
      ? { puzzleInput: day.puzzleInput }
      : cached.puzzleInput !== undefined
        ? { puzzleInput: cached.puzzleInput }
        : {}),
  };
}

function mergeCachedParts(
  incomingParts: SystemsCheckPart[],
  cachedParts?: SystemsCheckPart[],
): SystemsCheckPart[] {
  if (!cachedParts?.length) return incomingParts;
  const cachedByPart = new Map(cachedParts.map((p) => [p.part, p]));
  return incomingParts.map((part) => {
    if (part.html || part.locked) return part;
    const prev = cachedByPart.get(part.part);
    return prev?.html ? { ...part, html: prev.html } : part;
  });
}

function mergeExamplesList(
  incoming: AocExampleCase[],
  fallback?: AocExampleCase[],
  replaceExamples = false,
): AocExampleCase[] {
  const merged = [...incoming];
  if (!replaceExamples && fallback?.length) {
    const seen = new Set(merged.map((e) => e.input));
    for (const ex of fallback) {
      if (!seen.has(ex.input)) {
        seen.add(ex.input);
        merged.push(ex);
      }
    }
  }
  return merged;
}

export async function cacheSystemsCheckMission(
  mission: number,
  update: Omit<CachedSystemsCheckMission, "mission">,
): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    const existing = (await db.get(SYSTEMSCHECK_STORE, mission)) as
      | CachedSystemsCheckMission
      | undefined;
    const merged: CachedSystemsCheckMission = {
      ...existing,
      ...update,
      mission,
      cachedAt: Date.now(),
    };
    if (update.parts?.length) {
      merged.parts = mergeCachedParts(update.parts, existing?.parts);
    } else if (existing?.parts?.length) {
      merged.parts = existing.parts;
    }
    if ((!update.examples || update.examples.length === 0) && existing?.examples?.length) {
      merged.examples = existing.examples;
    }
    if (update.puzzleInput === undefined && existing?.puzzleInput !== undefined) {
      merged.puzzleInput = existing.puzzleInput;
    }
    await db.put(SYSTEMSCHECK_STORE, merged);
  } finally {
    db.close();
  }
}

export async function getCachedSystemsCheckMission(
  mission: number,
): Promise<CachedSystemsCheckMission | undefined> {
  const db = await openCacheDb();
  if (!db) return undefined;
  try {
    return (await db.get(SYSTEMSCHECK_STORE, mission)) as
      | CachedSystemsCheckMission
      | undefined;
  } finally {
    db.close();
  }
}

export function preserveHydratedSystemsCheckMission(
  incoming: SystemsCheckMissionRecord,
  existing?: SystemsCheckMissionRecord,
  options?: { replaceExamples?: boolean },
): SystemsCheckMissionRecord {
  if (!existing || existing.mission !== incoming.mission) {
    return incoming;
  }
  return {
    ...incoming,
    parts: mergeCachedParts(incoming.parts, existing.parts),
    ...(incoming.puzzleInput !== undefined
      ? { puzzleInput: incoming.puzzleInput }
      : existing.puzzleInput !== undefined
        ? { puzzleInput: existing.puzzleInput }
        : {}),
    examples: mergeExamplesList(
      incoming.examples,
      existing.examples,
      options?.replaceExamples,
    ),
  };
}

export async function hydrateSystemsCheckMissionFromCache(
  record: SystemsCheckMissionRecord,
): Promise<SystemsCheckMissionRecord> {
  const cached = await getCachedSystemsCheckMission(record.mission).catch(
    () => undefined,
  );
  if (!cached) return record;
  return {
    ...record,
    parts: mergeCachedParts(record.parts, cached.parts),
    examples: mergeExamplesList(record.examples, cached.examples),
    ...(record.puzzleInput !== undefined
      ? { puzzleInput: record.puzzleInput }
      : cached.puzzleInput !== undefined
        ? { puzzleInput: cached.puzzleInput }
        : {}),
  };
}

export async function clearProblemCache(): Promise<void> {
  const db = await openCacheDb();
  if (!db) return;
  try {
    await db.clear(LEETCODE_STORE);
    await db.clear(AOC_STORE);
    await db.clear(SYSTEMSCHECK_STORE);
  } finally {
    db.close();
  }
}
