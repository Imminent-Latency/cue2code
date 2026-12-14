import { createHash } from "node:crypto";
import type { AocDayRecord } from "./aoc-types";
import type { SystemsCheckMissionRecord } from "./systemscheck-types";
import { demoProblem } from "./demo";
import { getPlatformContext } from "./platform/context";
import { protectedKeyHashPreview } from "./secret-redaction";
import type { Problem } from "./types";

/** Lowercase hex SHA-256 digest helper for content provenance & eval hydration. */
export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

export const DEMO_CONTENT_SHA256 = sha256Hex(demoProblem.content);

/** Return a canonical server-owned copy of the built-in first-party demo problem. */
export function canonicalDemoProblem(): Problem {
  return structuredClone({
    ...demoProblem,
    firstParty: true,
    contentSha256: DEMO_CONTENT_SHA256,
    contentLength: demoProblem.content.length,
  });
}

/**
 * First-party owned problems (strictly verified against canonical server
 * `demoProblem` content digest) may be persisted verbatim. Never trust
 * caller-supplied `firstParty` flags on arbitrary slugs.
 */
export function isFirstPartyProblem(
  problem:
    | Pick<Problem, "titleSlug" | "content" | "contentSha256" | "firstParty">
    | Partial<Problem>
    | null
    | undefined,
): boolean {
  if (!problem) return false;
  if (problem.titleSlug !== demoProblem.titleSlug) return false;
  if (typeof problem.content === "string" && problem.content.length > 0) {
    return sha256Hex(problem.content) === DEMO_CONTENT_SHA256;
  }
  return problem.contentSha256 === DEMO_CONTENT_SHA256;
}

/** Explicit field projection for persisting third-party LeetCode metadata. */
export function projectProblemMetadata(problem: Problem): Problem {
  const hasContent =
    typeof problem.content === "string" && problem.content.length > 0;
  const contentSha256 = hasContent
    ? sha256Hex(problem.content)
    : problem.contentSha256;
  const contentLength = hasContent
    ? problem.content.length
    : problem.contentLength;

  return {
    questionId: problem.questionId,
    questionFrontendId: problem.questionFrontendId,
    title: problem.title,
    titleSlug: problem.titleSlug,
    difficulty: problem.difficulty,
    content: "",
    javaStarter: "",
    exampleInputs: { raw: "" },
    ...(problem.metadata !== undefined ? { metadata: problem.metadata } : {}),
    ...(problem.topicTags !== undefined ? { topicTags: problem.topicTags } : {}),
    ...(problem.acRate !== undefined ? { acRate: problem.acRate } : {}),
    ...(problem.locked !== undefined ? { locked: problem.locked } : {}),
    ...(problem.supportCode !== undefined
      ? { supportCode: problem.supportCode }
      : {}),
    ...(contentSha256 ? { contentSha256 } : {}),
    ...(contentLength !== undefined ? { contentLength } : {}),
  };
}

/**
 * Strip third-party LeetCode problem statement, scraped example text, and
 * raw platform starters before persistence while retaining structural metadata,
 * Cue2Code `supportCode`, and SHA-256 content hashes for local eval hydration.
 */
export function stripLeetCodeProblemForStorage(problem: Problem): Problem {
  if (isFirstPartyProblem(problem)) {
    return canonicalDemoProblem();
  }
  return projectProblemMetadata(problem);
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
    ...(Array.isArray(rest.examples)
      ? { examples: rest.examples.filter((ex) => ex?.source !== "scraped") }
      : {}),
    ...(hasPart2 ? { hasPart2: true } : {}),
    ...(part1ContentSha256 ? { part1ContentSha256 } : {}),
    ...(part2ContentSha256 ? { part2ContentSha256 } : {}),
    ...(hasPuzzleInput ? { hasPuzzleInput: true } : {}),
    ...(puzzleInputSha256 ? { puzzleInputSha256 } : {}),
  };
}

/**
 * Strip third-party Systems Check mission HTML, scraped examples, and
 * personal telemetry input from a `SystemsCheckMissionRecord` before
 * persistence, keeping part/input SHA-256 digests and solved metadata.
 */
export function stripSystemsCheckMissionForStorage(
  record: SystemsCheckMissionRecord,
): SystemsCheckMissionRecord {
  const puzzleInputSha256 =
    record.puzzleInput && record.puzzleInput.length > 0
      ? sha256Hex(record.puzzleInput)
      : record.puzzleInputSha256;
  const hasPuzzleInput = Boolean(
    (record.puzzleInput && record.puzzleInput.length > 0) ||
      record.hasPuzzleInput ||
      puzzleInputSha256,
  );

  const { puzzleInput: _puzzleInput, ...rest } = record;
  return {
    ...rest,
    parts: (Array.isArray(rest.parts) ? rest.parts : []).map((part) => {
      const htmlSha256 =
        part.html && part.html.length > 0
          ? sha256Hex(part.html)
          : part.htmlSha256;
      const { html: _html, ...partRest } = part;
      return {
        ...partRest,
        ...(htmlSha256 ? { htmlSha256 } : {}),
      };
    }),
    ...(Array.isArray(rest.examples)
      ? { examples: rest.examples.filter((ex) => ex?.source !== "scraped") }
      : {}),
    ...(hasPuzzleInput ? { hasPuzzleInput: true } : {}),
    ...(puzzleInputSha256 ? { puzzleInputSha256 } : {}),
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

const UNAMBIGUOUS_LEETCODE_KEYS = [
  "javaStarter",
  "cppStarter",
  "starters",
  "exampleInputs",
] as const;

function stripProblemLikeRecord(
  obj: Record<string, unknown>,
): Record<string, unknown> {
  const titleSlug =
    typeof obj.titleSlug === "string" ? obj.titleSlug : undefined;

  const hasUnambiguousStarterOrExample = UNAMBIGUOUS_LEETCODE_KEYS.some(
    (key) => key in obj,
  );
  const hasPlannerShape =
    typeof obj.slug === "string" &&
    "statement" in obj &&
    ("available" in obj || "starter" in obj || "difficulty" in obj);
  const hasProblemShape =
    (titleSlug !== undefined &&
      ("content" in obj || hasUnambiguousStarterOrExample)) ||
    hasUnambiguousStarterOrExample ||
    hasPlannerShape;

  if (!hasProblemShape) return obj;

  if (
    isFirstPartyProblem({
      titleSlug,
      content: typeof obj.content === "string" ? obj.content : undefined,
      contentSha256:
        typeof obj.contentSha256 === "string" ? obj.contentSha256 : undefined,
    })
  ) {
    // Whole-record replacement prevents manipulated sibling starters/examples under demo slug.
    const canonical = canonicalDemoProblem() as unknown as Record<string, unknown>;
    const next: Record<string, unknown> = { ...obj, ...canonical };
    if (!demoProblem.supportCode) delete next.supportCode;
    return next;
  }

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
  if ("content" in next && (titleSlug !== undefined || hasUnambiguousStarterOrExample)) {
    next.content = "";
  }
  if ("javaStarter" in next) next.javaStarter = "";
  if ("exampleInputs" in next) next.exampleInputs = { raw: "" };
  delete next.cppStarter;
  delete next.starters;
  delete next.firstParty;
  if (hasPlannerShape) {
    delete next.statement;
    delete next.starter;
  }
  if (contentSha256 && titleSlug !== undefined) next.contentSha256 = contentSha256;
  if (contentLength !== undefined && titleSlug !== undefined) {
    next.contentLength = contentLength;
  }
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
  } else if (Array.isArray(next.examples)) {
    next.examples = next.examples.filter(
      (ex) => !(isPlainRecord(ex) && ex.source === "scraped"),
    );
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

function stripSystemsCheckLikeRecord(
  obj: Record<string, unknown>,
  isTransientSnapshot = false,
): Record<string, unknown> {
  const hasScParts =
    Array.isArray(obj.parts) &&
    obj.parts.some(
      (p) =>
        isPlainRecord(p) &&
        ("html" in p || "hasSubmitForm" in p || "lockedMessage" in p),
    );
  if (!hasScParts && !isTransientSnapshot) return obj;

  const puzzleInput = typeof obj.puzzleInput === "string" ? obj.puzzleInput : "";
  const puzzleInputSha256 =
    puzzleInput.length > 0
      ? sha256Hex(puzzleInput)
      : typeof obj.puzzleInputSha256 === "string"
        ? obj.puzzleInputSha256
        : undefined;

  const next: Record<string, unknown> = { ...obj };
  delete next.puzzleInput;
  if (Array.isArray(next.parts)) {
    next.parts = next.parts.map((part) => {
      if (!isPlainRecord(part)) return part;
      const pCopy: Record<string, unknown> = { ...part };
      const html = typeof pCopy.html === "string" ? pCopy.html : "";
      if (html.length > 0 && !pCopy.htmlSha256) {
        pCopy.htmlSha256 = sha256Hex(html);
      }
      delete pCopy.html;
      return pCopy;
    });
  }
  if (isTransientSnapshot && "examples" in next) {
    delete next.examples;
  } else if (Array.isArray(next.examples)) {
    next.examples = next.examples.filter(
      (ex) => !(isPlainRecord(ex) && ex.source === "scraped"),
    );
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

const PROTECTED_JSON_MARKER_RE =
  /"(?:content|exampleInputs|javaStarter|cppStarter|starters|part1Html|part2Html|puzzleInput|missionSnapshot|statement|api[_-]?key|authorization|LEETCODE_SESSION)"\s*:/;

export type DeepStripOptions = {
  maxDepth?: number;
  maxNodes?: number;
  maxParseStringBytes?: number;
};

type TraversalState = {
  maxDepth: number;
  maxNodes: number;
  maxParseStringBytes: number;
  nodes: number;
};

function stripDeepInternal(
  value: unknown,
  depth: number,
  state: TraversalState,
): unknown {
  if (depth > state.maxDepth) {
    return { omitted: true, reason: "depth-limit" };
  }
  if (state.nodes >= state.maxNodes) {
    return { omitted: true, reason: "node-budget" };
  }
  state.nodes += 1;

  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    if (/^\s*[\[{]/.test(value)) {
      if (Buffer.byteLength(value, "utf8") <= state.maxParseStringBytes) {
        try {
          const parsed = JSON.parse(value);
          const stripped = stripDeepInternal(parsed, depth + 1, state);
          const encoded = JSON.stringify(stripped);
          if (encoded !== JSON.stringify(parsed)) {
            return encoded;
          }
          return value;
        } catch {
          if (PROTECTED_JSON_MARKER_RE.test(value)) {
            return protectedKeyHashPreview(value);
          }
          return value;
        }
      }
      if (PROTECTED_JSON_MARKER_RE.test(value)) {
        return protectedKeyHashPreview(value);
      }
    }
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => stripDeepInternal(item, depth + 1, state));
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (!isPlainRecord(value)) {
    return { omitted: true, reason: "non-plain-value" };
  }

  let working = stripProblemLikeRecord(value);
  working = stripAocLikeRecord(working, false);
  working = stripSystemsCheckLikeRecord(working, false);

  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(working)) {
    if (key === "problemSnapshot" && isPlainRecord(entry)) {
      const strippedSnap = stripProblemLikeRecord(entry);
      out[key] = stripDeepInternal(strippedSnap, depth + 1, state);
      continue;
    }
    if (key === "aocProblemSnapshot" && isPlainRecord(entry)) {
      const strippedSnap = stripAocLikeRecord(entry, true);
      out[key] = stripDeepInternal(strippedSnap, depth + 1, state);
      continue;
    }
    if (
      (key === "scProblemSnapshot" || key === "missionSnapshot") &&
      isPlainRecord(entry)
    ) {
      const strippedSnap = stripSystemsCheckLikeRecord(entry, true);
      out[key] = stripDeepInternal(strippedSnap, depth + 1, state);
      continue;
    }
    out[key] = stripDeepInternal(entry, depth + 1, state);
  }
  return out;
}

export function stripHtmlTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

function normalizeOverlapText(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/**
 * Check whether `candidate` contains at least one normalized >= `minChars`
 * window matching the transient HTML/plain-text problem statement or examples.
 */
export function hasProblemTextOverlap(
  candidate: string,
  problemContent?: string | null,
  exampleRaw?: string | null,
  minChars = 40,
): boolean {
  if (!candidate || candidate.length < minChars) return false;
  const normCandidate = normalizeOverlapText(candidate);
  if (normCandidate.length < minChars) return false;

  const sources: string[] = [];
  if (problemContent && problemContent.length >= minChars) {
    sources.push(normalizeOverlapText(problemContent));
    sources.push(normalizeOverlapText(stripHtmlTags(problemContent)));
  }
  if (exampleRaw && exampleRaw.length >= minChars) {
    sources.push(normalizeOverlapText(exampleRaw));
  }

  for (const src of sources) {
    if (src.length < minChars) continue;
    for (let i = 0; i + minChars <= src.length; i += 16) {
      const needle = src.slice(i, i + minChars);
      if (normCandidate.includes(needle)) return true;
    }
    if (src.length >= minChars && normCandidate.includes(src.slice(src.length - minChars))) {
      return true;
    }
  }
  return false;
}

/**
 * Replace free-form output fields overlapping the hydrated problem statement
 * with a non-verbatim hash/byte omission marker.
 */
export function omitOverlappingProblemOutput<T>(
  value: T,
  problemContent?: string | null,
  exampleRaw?: string | null,
): T | { omitted: true; reason: "problem-overlap"; bytes: number; sha256: string } {
  if (value === undefined || value === null) return value;
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (!text) return value;
  if (!hasProblemTextOverlap(text, problemContent, exampleRaw)) return value;
  return {
    omitted: true,
    reason: "problem-overlap",
    bytes: Buffer.byteLength(text, "utf8"),
    sha256: sha256Hex(text),
  };
}

/**
 * Project tool call arguments for trace persistence so problem-inspection tools
 * log identifiers only.
 */
export function projectToolTraceArgs(toolName: string, args: unknown): unknown {
  if (toolName === "inspect_problem" && isPlainRecord(args)) {
    return {
      ...(typeof args.slug === "string" ? { slug: args.slug } : {}),
    };
  }
  return stripVerbatimProblemContentDeep(args);
}

/**
 * Project tool call results for trace persistence across all runtimes (HTTP,
 * ACP, and local CLI) so problem statements and starters never enter traces.
 */
export function projectToolTraceOutput(toolName: string, result: unknown): unknown {
  if (toolName === "inspect_problem" && isPlainRecord(result)) {
    return {
      ...(typeof result.available === "boolean"
        ? { available: result.available }
        : {}),
      ...(typeof result.slug === "string" ? { slug: result.slug } : {}),
      ...(typeof result.title === "string" ? { title: result.title } : {}),
      ...(typeof result.difficulty === "string"
        ? { difficulty: result.difficulty }
        : {}),
      ...(result.supportAnalysis !== undefined ? { hasSupportAnalysis: true } : {}),
      ...(typeof result.reason === "string" ? { reason: result.reason } : {}),
      ...(typeof result.error === "string" ? { error: result.error } : {}),
    };
  }
  return stripVerbatimProblemContentDeep(result);
}

/**
 * Recursively strip third-party verbatim problem content inside arbitrary trace,
 * feedback, and review-flag payloads without disturbing user source files or
 * chat messages (whose `.content` fields are unrelated to problems). Fails
 * closed on excess depth, node budget exhaustion, and non-plain objects.
 */
export function stripVerbatimProblemContentDeep(
  value: unknown,
  options: DeepStripOptions = {},
): unknown {
  const policyNodes = getPlatformContext()?.traceStoragePolicy?.maxTraversalNodes;
  const state: TraversalState = {
    maxDepth: options.maxDepth ?? 32,
    maxNodes: options.maxNodes ?? policyNodes ?? 200_000,
    maxParseStringBytes: options.maxParseStringBytes ?? 2 * 1024 * 1024,
    nodes: 0,
  };
  return stripDeepInternal(value, 0, state);
}
