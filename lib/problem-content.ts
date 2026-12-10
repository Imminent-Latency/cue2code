import { createHash } from "node:crypto";
import type { AocDayRecord } from "./aoc-types";
import { demoProblem } from "./demo";
import type { Problem } from "./types";

/** Lowercase hex SHA-256 digest helper for content provenance & eval hydration. */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

/** First-party owned problems (such as the local demo) may be persisted verbatim. */
export function isFirstPartyProblem(
  problem: Pick<Problem, "titleSlug" | "firstParty"> | null | undefined,
): boolean {
  if (!problem) return false;
  return (
    problem.firstParty === true ||
    problem.titleSlug === demoProblem.titleSlug
  );
}

/**
 * Strip third-party LeetCode problem statement, scraped example text, and
 * raw platform starters before persistence while retaining structural metadata,
 * Cue2Code `supportCode`, and SHA-256 content hashes for local eval hydration.
 */
export function stripLeetCodeProblemForStorage(problem: Problem): Problem {
  const hasContent = typeof problem.content === "string" && problem.content.length > 0;
  const contentSha256 = hasContent
    ? sha256Hex(problem.content)
    : problem.contentSha256;
  const contentLength = hasContent
    ? problem.content.length
    : problem.contentLength;

  if (isFirstPartyProblem(problem)) {
    return {
      ...problem,
      firstParty: true,
      ...(contentSha256 ? { contentSha256 } : {}),
      ...(contentLength !== undefined ? { contentLength } : {}),
    };
  }

  const {
    cppStarter: _cppStarter,
    starters: _starters,
    firstParty: _firstParty,
    ...rest
  } = problem;

  return {
    ...rest,
    content: "",
    javaStarter: "",
    exampleInputs: { raw: "" },
    ...(contentSha256 ? { contentSha256 } : {}),
    ...(contentLength !== undefined ? { contentLength } : {}),
  };
}

/**
 * Merge a transient client-supplied `Problem` snapshot into an in-memory copy
 * of a stored `Problem` without mutating the stored record.
 */
export function hydrateTransientProblem(
  stored: Problem,
  snapshot?: Partial<Problem> | null,
): Problem {
  if (!snapshot) return stored;
  if (snapshot.titleSlug && snapshot.titleSlug !== stored.titleSlug) {
    return stored;
  }
  return {
    ...stored,
    ...(typeof snapshot.content === "string" && snapshot.content.length > 0
      ? { content: snapshot.content }
      : {}),
    ...(snapshot.exampleInputs?.raw
      ? { exampleInputs: { raw: snapshot.exampleInputs.raw } }
      : {}),
    ...(typeof snapshot.javaStarter === "string" &&
    snapshot.javaStarter.length > 0
      ? { javaStarter: snapshot.javaStarter }
      : {}),
    ...(typeof snapshot.cppStarter === "string" &&
    snapshot.cppStarter.length > 0
      ? { cppStarter: snapshot.cppStarter }
      : {}),
    ...(snapshot.starters ? { starters: snapshot.starters } : {}),
    ...(snapshot.supportCode
      ? { supportCode: { ...stored.supportCode, ...snapshot.supportCode } }
      : {}),
  };
}

/**
 * Strip third-party Advent of Code puzzle HTML and personal puzzle input from
 * an `AocDayRecord` before persistence, keeping metadata and SHA-256 digests.
 */
export function stripAocDayForStorage(record: AocDayRecord): AocDayRecord {
  const part1ContentSha256 =
    record.part1Html && record.part1Html.length > 0
      ? sha256Hex(record.part1Html)
      : record.part1ContentSha256;
  const part2ContentSha256 =
    record.part2Html && record.part2Html.length > 0
      ? sha256Hex(record.part2Html)
      : record.part2ContentSha256;
  const hasPart2 = Boolean(
    (record.part2Html && record.part2Html.length > 0) ||
      record.hasPart2 ||
      part2ContentSha256,
  );
  const puzzleInputSha256 =
    record.puzzleInput && record.puzzleInput.length > 0
      ? sha256Hex(record.puzzleInput)
      : record.puzzleInputSha256;
  const hasPuzzleInput = Boolean(
    (record.puzzleInput && record.puzzleInput.length > 0) ||
      record.hasPuzzleInput ||
      puzzleInputSha256,
  );

  const {
    part2Html: _part2Html,
    puzzleInput: _puzzleInput,
    ...rest
  } = record;

  return {
    ...rest,
    part1Html: "",
    ...(hasPart2 ? { hasPart2: true } : {}),
    ...(part1ContentSha256 ? { part1ContentSha256 } : {}),
    ...(part2ContentSha256 ? { part2ContentSha256 } : {}),
    ...(hasPuzzleInput ? { hasPuzzleInput: true } : {}),
    ...(puzzleInputSha256 ? { puzzleInputSha256 } : {}),
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function stripProblemLikeRecord(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const titleSlug =
    typeof obj.titleSlug === "string" ? obj.titleSlug : undefined;
  const firstParty = obj.firstParty === true;
  if (isFirstPartyProblem({ titleSlug: titleSlug ?? "", firstParty })) {
    return obj;
  }
  const hasProblemShape =
    titleSlug !== undefined &&
    ("content" in obj ||
      "exampleInputs" in obj ||
      "javaStarter" in obj ||
      "cppStarter" in obj ||
      "starters" in obj);
  if (!hasProblemShape) return obj;

  const content = typeof obj.content === "string" ? obj.content : "";
  const contentSha256 =
    content.length > 0
      ? sha256Hex(content)
      : typeof obj.contentSha256 === "string"
        ? obj.contentSha256
        : undefined;
  const contentLength =
    content.length > 0
      ? content.length
      : typeof obj.contentLength === "number"
        ? obj.contentLength
        : undefined;

  const next: Record<string, unknown> = { ...obj };
  if ("content" in next) next.content = "";
  if ("javaStarter" in next) next.javaStarter = "";
  if ("exampleInputs" in next) next.exampleInputs = { raw: "" };
  delete next.cppStarter;
  delete next.starters;
  if (contentSha256) next.contentSha256 = contentSha256;
  if (contentLength !== undefined) next.contentLength = contentLength;
  return next;
}

function stripAocLikeRecord(
  obj: Record<string, unknown>,
  isTransientSnapshot = false,
): Record<string, unknown> {
  const hasAocFields =
    "part1Html" in obj ||
    "part2Html" in obj ||
    "puzzleInput" in obj ||
    isTransientSnapshot;
  if (!hasAocFields) return obj;

  const part1 = typeof obj.part1Html === "string" ? obj.part1Html : "";
  const part2 = typeof obj.part2Html === "string" ? obj.part2Html : "";
  const puzzleInput = typeof obj.puzzleInput === "string" ? obj.puzzleInput : "";
  const part1ContentSha256 =
    part1.length > 0
      ? sha256Hex(part1)
      : typeof obj.part1ContentSha256 === "string"
        ? obj.part1ContentSha256
        : undefined;
  const part2ContentSha256 =
    part2.length > 0
      ? sha256Hex(part2)
      : typeof obj.part2ContentSha256 === "string"
        ? obj.part2ContentSha256
        : undefined;
  const puzzleInputSha256 =
    puzzleInput.length > 0
      ? sha256Hex(puzzleInput)
      : typeof obj.puzzleInputSha256 === "string"
        ? obj.puzzleInputSha256
        : undefined;

  const next: Record<string, unknown> = { ...obj };
  if ("part1Html" in next) next.part1Html = "";
  delete next.part2Html;
  delete next.puzzleInput;
  if (isTransientSnapshot && "examples" in next) {
    delete next.examples;
  }
  if (part1ContentSha256) next.part1ContentSha256 = part1ContentSha256;
  if (part2ContentSha256) next.part2ContentSha256 = part2ContentSha256;
  if (part2.length > 0 || obj.hasPart2 === true || part2ContentSha256) {
    next.hasPart2 = true;
  }
  if (puzzleInputSha256) next.puzzleInputSha256 = puzzleInputSha256;
  if (
    puzzleInput.length > 0 ||
    obj.hasPuzzleInput === true ||
    puzzleInputSha256
  ) {
    next.hasPuzzleInput = true;
  }
  return next;
}

/**
 * Recursively strip third-party verbatim problem content inside arbitrary trace,
 * feedback, and review-flag payloads without disturbing user source files or
 * chat messages (whose `.content` fields are unrelated to problems).
 */
export function stripVerbatimProblemContentDeep(
  value: unknown,
  depth = 0,
): unknown {
  if (depth > 32) return value;
  if (typeof value === "string") {
    if (/^\s*[\[{]/.test(value)) {
      try {
        const parsed = JSON.parse(value);
        const stripped = stripVerbatimProblemContentDeep(parsed, depth + 1);
        const encoded = JSON.stringify(stripped);
        if (encoded !== JSON.stringify(parsed)) {
          return encoded;
        }
      } catch {
        /* Not valid JSON; leave string intact. */
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripVerbatimProblemContentDeep(item, depth + 1));
  }
  if (!isPlainRecord(value)) return value;

  let working = stripProblemLikeRecord(value);
  working = stripAocLikeRecord(working, false);

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(working)) {
    if (key === "problemSnapshot" && isPlainRecord(entry)) {
      const strippedSnap = stripProblemLikeRecord(entry);
      out[key] = stripVerbatimProblemContentDeep(strippedSnap, depth + 1);
      continue;
    }
    if (key === "aocProblemSnapshot" && isPlainRecord(entry)) {
      const strippedSnap = stripAocLikeRecord(entry, true);
      out[key] = stripVerbatimProblemContentDeep(strippedSnap, depth + 1);
      continue;
    }
    out[key] = stripVerbatimProblemContentDeep(entry, depth + 1);
  }
  return out;
}
