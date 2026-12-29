export type ReleaseNoteTag = "New" | "Improved" | "Fix";

export type ReleaseNoteActionTarget =
  | "today"
  | "progress"
  | "puzzles"
  | "extension"
  | "settings-ide"
  | "settings-ai"
  | "settings-connections";

export type ReleaseNote = {
  id: string;
  date: string;
  tag: ReleaseNoteTag;
  title: string;
  summary: string;
  action?: {
    label: string;
    target: ReleaseNoteActionTarget;
  };
};

export const WHATS_NEW_STORAGE_KEY = "c2c:whats-new-seen";

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    id: "2026-12-29-bridge-054",
    date: "2026-12-29",
    tag: "Fix",
    title: "Run and Submit no longer hang on new Bridge installs",
    summary:
      "Cue2Code Bridge v0.5.4 fixes requests that never finished after a new install, and its options now have separate tabs for practice sites and local AI. If you're still on v0.5.2, turn the extension off and on in your browser's extension settings.",
    action: { label: "Open Extension setup", target: "extension" },
  },
  {
    id: "2026-12-20-feedback-revisits-bridge",
    date: "2026-12-20",
    tag: "Improved",
    title: "Feedback suggestions, direct Bridge setup, and unified revisit counts",
    summary:
      "Suggest new features directly from the topbar Feedback menu, jump straight to Cue2Code Bridge setup from Today, and see multi-round revisit chains counted as one session.",
    action: { label: "Open Extension setup", target: "extension" },
  },
  {
    id: "2026-12-19-auto-parens-bridge-052",
    date: "2026-12-19",
    tag: "New",
    title: "Per-language auto-complete parentheses & Bridge v0.5.2",
    summary:
      "Function/method completions now insert parentheses automatically for Java, C#, C++, and Rust (with per-language overrides in IDE Settings), and Cue2Code Bridge v0.5.2 keeps all site permissions optional.",
    action: { label: "Configure in IDE settings", target: "settings-ide" },
  },
  {
    id: "2026-12-18-revisit-continuity-katex",
    date: "2026-12-18",
    tag: "Improved",
    title: "Continuous revisit coaching & formatted math notation",
    summary:
      "Revisit sessions carry forward your prior code, verdicts, and coaching thread seamlessly, and coach explanations render LaTeX/KaTeX complexity expressions inline.",
  },
  {
    id: "2026-12-16-csharp-systemscheck",
    date: "2026-12-16",
    tag: "New",
    title: "Zero-companion C# 14 / .NET 10 runtime & Systems Check puzzles",
    summary:
      "Practice in C# 14 with Roslyn IntelliSense in the browser alongside untimed Systems Check missions under Puzzles.",
    action: { label: "Explore Puzzles", target: "puzzles" },
  },
];

export function unreadReleaseNotesCount(
  notes: readonly ReleaseNote[],
  lastSeenId: string | null | undefined,
): number {
  if (!notes.length) return 0;
  if (!lastSeenId) return notes.length;
  const idx = notes.findIndex((n) => n.id === lastSeenId);
  return idx === -1 ? notes.length : idx;
}

export function readLastSeenReleaseNoteId(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(WHATS_NEW_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function writeLastSeenReleaseNoteId(id: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(WHATS_NEW_STORAGE_KEY, id);
  } catch {
    /* Ignore storage quota or private browsing errors. */
  }
}
