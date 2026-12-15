import type { LanguageId } from "./languages";
import type { EditorChatContext } from "./types";
import type { ResearchBundle } from "./research-types";
import { dayStarterFile, type AocProjectSnapshot } from "./aoc-project";

export type { AocProjectSnapshot } from "./aoc-project";

export const AOC_YEAR = 2026;
export const AOC_DEFAULT_DAYS = 12;

export type AocCalendarDay = {
  day: number;
  unlocked: boolean;
  stars: 0 | 1 | 2;
};

export type AocCalendar = {
  year: number;
  isSignedIn: boolean;
  username?: string;
  totalStars: number;
  totalDays: number;
  days: AocCalendarDay[];
  nextUnlockDay?: number;
  nextUnlockEtaSeconds?: number;
  fetchedAt: number;
};

export type AocExampleCase = {
  id: string;
  label: string;
  input: string;
  expectedPart1?: string;
  expectedPart2?: string;
  source?: "scraped" | "custom";
};

export type AocRunStatus =
  | "ok"
  | "compile-error"
  | "runtime-error"
  | "timeout";

export type AocRunResult = {
  id: string;
  targetKind: "example" | "puzzle" | "terminal";
  targetId?: string;
  targetLabel: string;
  part: number;
  language: LanguageId;
  status: AocRunStatus;
  command?: string;
  args?: string[];
  entryPath?: string;
  exitCode?: number | null;
  answer?: string;
  expected?: string;
  matched?: boolean;
  stdout: string;
  stderr: string;
  compileError?: string;
  compileMs?: number;
  runMs?: number;
  stdoutTruncated?: boolean;
  stderrTruncated?: boolean;
  ranAt: number;
  snapshotId?: string;
  sessionId?: string;
};

export type AocSubmissionVerdict =
  | "correct"
  | "wrong"
  | "too-low"
  | "too-high"
  | "rate-limited"
  | "already-solved"
  | "unknown";

export type AocSubmission = {
  id: string;
  part: 1 | 2;
  answer: string;
  verdict: AocSubmissionVerdict;
  message: string;
  waitSeconds?: number;
  submittedAt: number;
  language?: LanguageId;
  entryPath?: string;
  snapshotId?: string;
  sessionId?: string;
};

export type AocHelpEntry = {
  id: string;
  threadId?: string;
  language: LanguageId;
  question: string;
  askedAt: number;
  state: "pending" | "ready" | "failed";
  answer?: string;
  chatTitle?: string;
  kind?: "reference" | "clarification" | "redirect";
  topics?: string[];
  sources?: string[];
  research?: ResearchBundle;
  model?: string;
  effort?: string;
  generatedAt?: number;
  error?: string;
  editor?: EditorChatContext;
  part?: number;
  activeFile?: string;
  entryPath?: string;
  snapshotId?: string;
  sessionId?: string;
};

export type AocDayRecord = {
  year: number;
  day: number;
  title: string;
  part1Html: string;
  part2Html?: string;
  hasPart2?: boolean;
  part1ContentSha256?: string;
  part2ContentSha256?: string;
  stars: 0 | 1 | 2;
  solvedAnswers: { part1?: string; part2?: string };
  examples: AocExampleCase[];
  puzzleInput?: string;
  hasPuzzleInput?: boolean;
  puzzleInputSha256?: string;
  puzzleInputSource?: "bridge" | "manual";
  puzzleInputFetchedAt?: number;
  fetchedAt?: number;
  activeLanguage: LanguageId;
  activePart: 1 | 2;
  entryFiles?: Partial<Record<LanguageId, string>>;
  sources: Partial<Record<LanguageId, string>> & { java: string; cpp: string };
  runs: AocRunResult[];
  submissions: AocSubmission[];
  help: AocHelpEntry[];
};

export type AocDaySummary = {
  day: number;
  title: string;
  stars: 0 | 1 | 2;
  hasPart2: boolean;
  hasInput: boolean;
  hasCode: boolean;
  runCount: number;
  lastLanguage?: LanguageId;
};

export type AocJavaToolchainInfo = {
  available: boolean;
  javacBin: string;
  javaBin: string;
  version?: string;
  major?: number;
  isJava25: boolean;
  detail: string;
};

export type AocCppToolchainInfo = {
  available: boolean;
  cxxBin: string;
  version?: string;
  standard: "c++23";
  detail: string;
};

export type AocSimpleToolchainInfo = {
  available: boolean;
  bin: string;
  version?: string;
  detail: string;
};

export type AocToolchainStatus = {
  java: AocJavaToolchainInfo;
  cpp: AocCppToolchainInfo;
  python?: AocSimpleToolchainInfo;
  javascript?: AocSimpleToolchainInfo;
  typescript?: AocSimpleToolchainInfo;
  rust?: AocSimpleToolchainInfo;
  csharp?: AocSimpleToolchainInfo;
};

export type AocActivityEventKind =
  | "problem-opened"
  | "problem-left"
  | "run"
  | "test-run"
  | "examples-saved"
  | "help-asked"
  | "help-answered"
  | "help-failed"
  | "help-cleared"
  | "submission"
  | "solution-captured"
  | "workspace-reset";

export type AocSessionLeaveReason =
  | "navigate-back"
  | "switch-day"
  | "unmount"
  | "pagehide";

export type AocSnapshotMeta = {
  id: string;
  year: number;
  day: number;
  language: LanguageId;
  manifestSha256: string;
  fileCount: number;
  codeFiles: number;
  codeLines: number;
  codeBytes: number;
  hasCustomCode: boolean;
  createdAt: number;
};

export type AocHydratedSnapshot = AocSnapshotMeta & {
  files: Record<string, string>;
  folders: string[];
};

export type AocSessionRecord = {
  id: string;
  year: number;
  day: number;
  openedAt: number;
  leftAt?: number;
  lastSeenAt: number;
  elapsedMs?: number;
  activeMs: number;
  openLanguage: LanguageId;
  leaveLanguage?: LanguageId;
  openPart: 1 | 2;
  leavePart?: 1 | 2;
  openStars: 0 | 1 | 2;
  leaveStars?: 0 | 1 | 2;
  openSnapshotId?: string;
  leaveSnapshotId?: string;
  leaveReason?: AocSessionLeaveReason;
};

export type AocSolutionRecord = {
  id: string;
  year: number;
  day: number;
  part: number;
  language: LanguageId;
  entryPath?: string;
  answer: string;
  submissionId?: string;
  sessionId?: string;
  snapshotId: string;
  capturedAt: number;
};

export type AocActivityEvent = {
  id: string;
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
};

export type AocActivitySummary = {
  totalSessions: number;
  totalActiveMs: number;
  totalElapsedMs: number;
  totalRuns: number;
  testRuns: number;
  compileErrors: number;
  runtimeErrors: number;
  timeouts: number;
  helpQuestions: number;
  helpAnswered: number;
  submissions: number;
  solvedSolutions: number;
  uniqueSnapshots: number;
};

export type AocSubmissionGuardrails = {
  alreadySolved: boolean;
  alreadyTried: boolean;
  previousVerdict?: AocSubmissionVerdict;
  outOfBounds: boolean;
  boundsReason?: string;
  minExclusive?: string;
  maxExclusive?: string;
  cooldownRemainingSec: number;
  canSubmit: boolean;
  blockReason?: string;
};

export function aocStarterSource(language: LanguageId, day = 1): string {
  return dayStarterFile(language, day).content;
}

export function defaultAocCalendar(now = Date.now()): AocCalendar {
  const days: AocCalendarDay[] = [];
  let nextUnlockDay: number | undefined;
  let nextUnlockEtaSeconds: number | undefined;

  for (let d = 1; d <= AOC_DEFAULT_DAYS; d++) {
    // Advent of Code unlocks each day at midnight EST (UTC-5) = 05:00:00Z.
    const dayStr = String(d).padStart(2, "0");
    const unlockAt = Date.parse(`2026-12-${dayStr}T05:00:00Z`);
    const unlocked = now >= unlockAt;
    if (!unlocked && nextUnlockDay === undefined) {
      nextUnlockDay = d;
      nextUnlockEtaSeconds = Math.max(0, Math.ceil((unlockAt - now) / 1000));
    }
    days.push({ day: d, unlocked, stars: 0 });
  }

  return {
    year: AOC_YEAR,
    isSignedIn: false,
    totalStars: 0,
    totalDays: AOC_DEFAULT_DAYS,
    days,
    ...(nextUnlockDay !== undefined ? { nextUnlockDay } : {}),
    ...(nextUnlockEtaSeconds !== undefined ? { nextUnlockEtaSeconds } : {}),
    fetchedAt: 0,
  };
}

function parseBigIntAnswer(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return null;
  try {
    return BigInt(trimmed);
  } catch {
    return null;
  }
}

export function computeSubmissionGuardrails(
  submissions: AocSubmission[],
  part: 1 | 2,
  candidateAnswer: string,
  solvedAnswer?: string,
  now = Date.now(),
): AocSubmissionGuardrails {
  const trimmed = candidateAnswer.trim();
  const partSubs = submissions.filter((s) => s.part === part);
  const alreadySolved =
    Boolean(solvedAnswer !== undefined) ||
    partSubs.some(
      (s) => s.verdict === "correct" || s.verdict === "already-solved",
    );

  let minExclusive: bigint | undefined;
  let maxExclusive: bigint | undefined;
  for (const s of partSubs) {
    const val = parseBigIntAnswer(s.answer);
    if (val === null) continue;
    if (s.verdict === "too-low") {
      if (minExclusive === undefined || val > minExclusive) {
        minExclusive = val;
      }
    } else if (s.verdict === "too-high") {
      if (maxExclusive === undefined || val < maxExclusive) {
        maxExclusive = val;
      }
    }
  }

  const priorExact = partSubs.find(
    (s) =>
      s.answer.trim() === trimmed &&
      (s.verdict === "wrong" ||
        s.verdict === "too-low" ||
        s.verdict === "too-high"),
  );
  const alreadyTried = Boolean(priorExact);

  let outOfBounds = false;
  let boundsReason: string | undefined;
  const candidateNum = trimmed ? parseBigIntAnswer(trimmed) : null;
  if (candidateNum !== null) {
    if (minExclusive !== undefined && candidateNum <= minExclusive) {
      outOfBounds = true;
      boundsReason = `Already told ${minExclusive.toString()} is too low (answer must be > ${minExclusive.toString()}).`;
    } else if (maxExclusive !== undefined && candidateNum >= maxExclusive) {
      outOfBounds = true;
      boundsReason = `Already told ${maxExclusive.toString()} is too high (answer must be < ${maxExclusive.toString()}).`;
    }
  }

  let cooldownRemainingSec = 0;
  const latestRateLimit = [...partSubs]
    .reverse()
    .find((s) => s.verdict === "rate-limited" && (s.waitSeconds ?? 0) > 0);
  if (latestRateLimit?.waitSeconds) {
    const until = latestRateLimit.submittedAt + latestRateLimit.waitSeconds * 1000;
    if (until > now) {
      cooldownRemainingSec = Math.ceil((until - now) / 1000);
    }
  }

  let blockReason: string | undefined;
  if (alreadySolved) {
    blockReason = `Part ${part} is already solved.`;
  } else if (!trimmed) {
    blockReason = "Compute or enter an answer first.";
  } else if (/[\r\n]/.test(trimmed) || trimmed.length > 500) {
    blockReason = "Answer must be a single line up to 500 characters.";
  } else if (cooldownRemainingSec > 0) {
    blockReason = `AoC cooldown active (${cooldownRemainingSec}s remaining).`;
  } else if (alreadyTried) {
    blockReason = `Already tried "${trimmed}" (${priorExact!.verdict}).`;
  } else if (outOfBounds) {
    blockReason = boundsReason;
  }

  return {
    alreadySolved,
    alreadyTried,
    ...(priorExact ? { previousVerdict: priorExact.verdict } : {}),
    outOfBounds,
    ...(boundsReason ? { boundsReason } : {}),
    ...(minExclusive !== undefined ? { minExclusive: minExclusive.toString() } : {}),
    ...(maxExclusive !== undefined ? { maxExclusive: maxExclusive.toString() } : {}),
    cooldownRemainingSec,
    canSubmit: !blockReason,
    ...(blockReason ? { blockReason } : {}),
  };
}
