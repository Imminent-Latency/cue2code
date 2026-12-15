import type { LanguageId } from "./languages";
import type {
  AocActivityEventKind,
  AocExampleCase,
  AocHelpEntry,
  AocRunResult,
} from "./aoc-types";
import { dayStarterFile, type AocProjectSnapshot } from "./aoc-project";

export const SYSTEMSCHECK_ORIGIN = "https://systemscheck.dev";
export const SYSTEMSCHECK_MAX_MISSION = 999;

export type SystemsCheckMissionEntry = {
  id: number;
  title: string;
  unlocked: boolean;
  solved: boolean;
  complete: boolean;
  score?: number;
  maxScore?: number;
  statusText: string;
  unlockAt?: string;
};

export type SystemsCheckManifest = {
  isSignedIn: boolean;
  username?: string;
  missions: SystemsCheckMissionEntry[];
  fetchedAt?: number;
};

export type SystemsCheckPart = {
  part: number;
  html?: string;
  htmlSha256?: string;
  statText?: string;
  locked: boolean;
  lockedMessage?: string;
  solved: boolean;
  solvedAnswer?: string;
  hasSubmitForm: boolean;
};

export type SystemsCheckSubmissionVerdict =
  | "correct"
  | "wrong"
  | "already-solved"
  | "rate-limited"
  | "signed-out"
  | "unknown";

export type SystemsCheckSubmission = {
  id: string;
  part: number;
  answer: string;
  verdict: SystemsCheckSubmissionVerdict;
  message: string;
  waitSeconds?: number;
  submittedAt: number;
  language?: LanguageId;
  entryPath?: string;
  snapshotId?: string;
  sessionId?: string;
};

export type SystemsCheckProjectSnapshot = Omit<AocProjectSnapshot, "year" | "day"> & {
  mission: number;
};

export type SystemsCheckMissionRecord = {
  mission: number;
  title: string;
  publishedDate?: string;
  fetchedAt?: number;
  parts: SystemsCheckPart[];
  hasInputLink: boolean;
  puzzleInput?: string;
  hasPuzzleInput?: boolean;
  puzzleInputSha256?: string;
  puzzleInputSource?: "bridge" | "manual";
  puzzleInputFetchedAt?: number;
  examples: AocExampleCase[];
  activeLanguage: LanguageId;
  activePart: number;
  entryFiles?: Partial<Record<LanguageId, string>>;
  sources: Partial<Record<LanguageId, string>> & { java: string; cpp: string };
  runs: AocRunResult[];
  submissions: SystemsCheckSubmission[];
  help: AocHelpEntry[];
  updatedAt: number;
};

export type SystemsCheckMissionSummary = {
  mission: number;
  title: string;
  solvedParts: number;
  totalParts: number;
  hasInput: boolean;
  hasCode: boolean;
  runCount: number;
  submissionCount: number;
  lastLanguage?: LanguageId;
  updatedAt: number;
};

export type SystemsCheckSessionLeaveReason =
  | "navigate-back"
  | "switch-mission"
  | "unmount"
  | "pagehide";

export type SystemsCheckSnapshotMeta = {
  id: string;
  mission: number;
  language: LanguageId;
  manifestSha256: string;
  fileCount: number;
  codeFiles: number;
  codeLines: number;
  codeBytes: number;
  hasCustomCode: boolean;
  createdAt: number;
};

export type SystemsCheckSessionRecord = {
  id: string;
  mission: number;
  openedAt: number;
  leftAt?: number;
  lastSeenAt: number;
  elapsedMs?: number;
  activeMs: number;
  openLanguage: LanguageId;
  leaveLanguage?: LanguageId;
  openPart: number;
  leavePart?: number;
  openSolvedParts: number;
  leaveSolvedParts?: number;
  openSnapshotId?: string;
  leaveSnapshotId?: string;
  leaveReason?: SystemsCheckSessionLeaveReason;
};

export type SystemsCheckSolutionRecord = {
  id: string;
  mission: number;
  part: number;
  language: LanguageId;
  entryPath?: string;
  answer: string;
  submissionId?: string;
  sessionId?: string;
  snapshotId: string;
  manifestSha256: string;
  codeFiles: number;
  codeLines: number;
  hasCustomCode: boolean;
  capturedAt: number;
};

export type SystemsCheckActivityEvent = {
  id: string;
  mission: number;
  sessionId?: string;
  snapshotId?: string;
  kind: AocActivityEventKind;
  language?: LanguageId;
  part?: number;
  targetKind?: string;
  targetLabel?: string;
  status?: string;
  verdict?: string;
  entryPath?: string;
  exitCode?: number | null;
  compileMs?: number;
  runMs?: number;
  stdout?: string;
  stdoutBytes?: number;
  stdoutTruncated?: boolean;
  stderr?: string;
  stderrBytes?: number;
  stderrTruncated?: boolean;
  compileError?: string;
  answer?: string;
  message?: string;
  helpId?: string;
  question?: string;
  model?: string;
  effort?: string;
  createdAt: number;
};

export type SystemsCheckActivitySummary = {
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

export function missionFolderName(mission: number): string {
  const safeMission = Math.max(
    1,
    Math.min(SYSTEMSCHECK_MAX_MISSION, Math.floor(mission)),
  );
  return `mission${String(safeMission).padStart(2, "0")}`;
}

export function systemsCheckStarterSource(
  language: LanguageId,
  mission = 1,
): string {
  if (language === "javascript") {
    return `function main() {\n  console.log("mission ready");\n}\n\nmain();\n`;
  }
  if (language === "typescript") {
    return `function main(): void {\n  console.log("mission ready");\n}\n\nmain();\n`;
  }
  if (language === "rust") {
    return `fn main() {\n    println!("mission ready");\n}\n`;
  }
  if (language === "csharp") {
    return `using System;\n\nConsole.WriteLine("mission ready");\n`;
  }
  return dayStarterFile(language, mission).content;
}

export function defaultSystemsCheckManifest(): SystemsCheckManifest {
  return {
    isSignedIn: false,
    missions: [],
    fetchedAt: 0,
  };
}
