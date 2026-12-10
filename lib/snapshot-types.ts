import type { Attempt } from "./types";
import type { AgentSettings } from "./agent-settings";
import type { CoachingMemory } from "./learner-memory-types";
import type { RatingLibrarySnapshot } from "./rating-store";

export type MemoryImage = {
  version: number;
  preferences: CoachingMemory[];
  preferenceRevisions: { id: string; revision: number; data: string }[];
  forgotten: { id: string }[];
  evidence: {
    id: string;
    attempt_id: string | null;
    skill_id: string;
    current: number;
    at: number;
    data: string;
  }[];
  corrections: { id: string; revision: number; data: string }[];
  uses: { id: string; at: number; data: string }[];
  suppressed: { id: string }[];
};
export type LibraryImage = {
  attempts: Attempt[];
  importedEvidence: Record<string, any>[];
  memory: MemoryImage;
  ratings?: RatingLibrarySnapshot;
};
export type SnapshotProfile = {
  id: string;
  name: string;
};
export type SnapshotData = {
  format: "cue2code-snapshot" | "duoleetcode-snapshot";
  version: 1;
  id: string;
  name: string;
  createdAt: string;
  profile?: SnapshotProfile;
  practice: LibraryImage;
  sandbox: LibraryImage;
  settings: AgentSettings | null;
  browser: Record<string, string>;
  pagesPreview: Record<string, unknown> | null;
};
export type SnapshotArchive = SnapshotData & { sha256: string };
export type LibrarySelection = {
  attempts: string[];
  coaching: boolean;
  preferences: boolean;
  evidence: string[];
  imported: string[];
  receipts: boolean;
};
export type DataSelection = {
  practice: LibrarySelection;
  sandbox: LibrarySelection;
  settings: boolean;
  browser: boolean;
  pagesPreview: boolean;
};
export type DataOperation = {
  action: "restore" | "reset";
  selection: DataSelection;
  attemptMode: "whole" | "coaching";
  conflicts: "keep" | "replace";
};
export type SnapshotSummary = {
  id: string;
  name: string;
  createdAt: string;
  profile?: SnapshotProfile;
  practice: number;
  sandbox: number;
  bytes: number;
};
export const emptyLibrarySelection = (): LibrarySelection => ({
  attempts: [],
  coaching: true,
  preferences: false,
  evidence: [],
  imported: [],
  receipts: false,
});
export const emptySelection = (): DataSelection => ({
  practice: emptyLibrarySelection(),
  sandbox: emptyLibrarySelection(),
  settings: false,
  browser: false,
  pagesPreview: false,
});
export function selectEverything(s: SnapshotData): DataSelection {
  const select = (l: LibraryImage): LibrarySelection => ({
    attempts: l.attempts.map((a) => a.id),
    coaching: true,
    preferences: true,
    evidence: l.memory.evidence.map((e) => e.id),
    imported: l.importedEvidence.map((e) => e.id),
    receipts: true,
  });
  return {
    practice: select(s.practice),
    sandbox: select(s.sandbox),
    settings: !!s.settings,
    browser: Object.keys(s.browser).length > 0,
    pagesPreview: !!s.pagesPreview,
  };
}
export const REFLECTION_INTAKE_PREFIX = "c2c-reflection-intake-";
export const LEGACY_REFLECTION_INTAKE_PREFIX = "duo-reflection-intake-";
export const browserPreferenceKeys = [
  "c2c-java-help-width",
  "c2c-problem-width",
  "c2c-editor-height-page",
  "c2c-reflection-split",
  "c2c-reflection-follow",
  "c2c-preferred-language",
];
export const LEGACY_BROWSER_PREFERENCE_KEY_MAP: Record<string, string> = {
  "duo-java-help-width": "c2c-java-help-width",
  "duo-problem-width": "c2c-problem-width",
  "duo-editor-height-page": "c2c-editor-height-page",
  "duo-reflection-split": "c2c-reflection-split",
  "duo-reflection-follow": "c2c-reflection-follow",
  "duo-preferred-language": "c2c-preferred-language",
};
export function normalizeBrowserDataKey(key: string): string | null {
  if (browserPreferenceKeys.includes(key)) return key;
  if (key in LEGACY_BROWSER_PREFERENCE_KEY_MAP) {
    return LEGACY_BROWSER_PREFERENCE_KEY_MAP[key];
  }
  if (key.startsWith(REFLECTION_INTAKE_PREFIX)) {
    const attemptId = key.slice(REFLECTION_INTAKE_PREFIX.length);
    return attemptId ? key : null;
  }
  if (key.startsWith(LEGACY_REFLECTION_INTAKE_PREFIX)) {
    const attemptId = key.slice(LEGACY_REFLECTION_INTAKE_PREFIX.length);
    return attemptId ? `${REFLECTION_INTAKE_PREFIX}${attemptId}` : null;
  }
  return null;
}
export const isBrowserDataKey = (key: string) =>
  normalizeBrowserDataKey(key) !== null;
