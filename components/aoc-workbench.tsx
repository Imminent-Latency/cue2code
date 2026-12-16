"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import DOMPurify from "dompurify";
import { Popover, SegmentedControl, Select } from "@mantine/core";
import {
  ArrowLeft,
  ArrowUpRight,
  BookMarked,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  FolderTree,
  LoaderCircle,
  Lock,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  SlidersHorizontal,
  Square,
  Star,
  Terminal,
} from "lucide-react";
import {
  FileTypeIcon,
  IDE_TIMEOUT_MAX_MS,
  IDE_TIMEOUT_MIN_MS,
  IDE_TIMEOUT_OPTIONS,
  clampIdeTimeoutMs,
  isPresetIdeTimeout,
} from "@cue2code/workbench";
import { useEditorPreferences } from "@cue2code/workbench/ext/settings";
import {
  formatFileLanguageLabel,
  resolveEditorPreferencesForLanguage,
} from "@cue2code/code-editor";
import { Button, ConfirmButton, EmptyState, TextInput } from "./ui";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { useRegisterReportContext } from "./report-problem";
import {
  EditorSurface,
  TerminalPane,
  WorkbenchShell,
  WorkbenchToolbar,
  resolveWorkbenchFeatures,
  useWorkbenchLayout,
  type TerminalLiveRun,
  type WorkbenchWindowDef,
} from "./workbench";
import { useEditorChat } from "./use-editor-chat";
import AocHelpChat from "./aoc-help";
import AocFileTree from "./aoc-file-tree";
import { migrateLegacyDuoStorage } from "@/lib/browser-data";
import { api, apiKeepalive, bridge } from "@/lib/browser";
import {
  cacheAocDay,
  hydrateAocDayFromCache,
  preserveHydratedAocDay,
} from "@/lib/client-problem-cache";
import type { AocConnection } from "@/lib/aoc-bridge";
import {
  defaultEntryPath,
  editorLanguageForPath,
  listRunnableEntries,
  parseShellArgs,
  type AocProjectSnapshot,
} from "@/lib/aoc-project";
import {
  AOC_YEAR,
  computeSubmissionGuardrails,
  type AocDayRecord,
  type AocRunResult,
  type AocToolchainStatus,
} from "@/lib/aoc-types";
import {
  ALL_LANGUAGE_IDS,
  languageConfig,
  type LanguageId,
} from "@/lib/languages";
import { getLanguageEngine } from "@/lib/browser-lsp";
import {
  runInBrowser,
  shouldFallbackToLocalRust,
} from "@/lib/browser-runtimes/runner";

const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false });

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function sanitizeAocHtml(html: string): string {
  if (!html || typeof window === "undefined") return "";
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "article",
      "h2",
      "h3",
      "p",
      "pre",
      "code",
      "em",
      "strong",
      "ul",
      "ol",
      "li",
      "a",
      "span",
      "br",
    ],
    ALLOWED_ATTR: ["href", "title", "class", "target", "rel"],
  });
  const doc = new DOMParser().parseFromString(clean, "text/html");
  for (const a of doc.body.querySelectorAll("a")) {
    const href = a.getAttribute("href") || "";
    if (href.startsWith("/")) {
      a.setAttribute("href", `https://adventofcode.com${href}`);
    }
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  }
  return doc.body.innerHTML;
}

function verdictBadgeClass(verdict: string): string {
  if (verdict === "correct" || verdict === "already-solved") {
    return "aoc-verdict-badge ok";
  }
  if (verdict === "rate-limited") return "aoc-verdict-badge warn";
  if (verdict === "unknown") return "aoc-verdict-badge";
  return "aoc-verdict-badge error";
}

function verdictLabel(verdict: string): string {
  switch (verdict) {
    case "correct":
      return "Right answer";
    case "already-solved":
      return "Already solved";
    case "too-low":
      return "Too low";
    case "too-high":
      return "Too high";
    case "wrong":
      return "Wrong answer";
    case "rate-limited":
      return "Cooldown";
    default:
      return verdict;
  }
}

function resolveEntryForDay(
  dayNum: number,
  lang: LanguageId,
  project: AocProjectSnapshot,
  dayRecord?: AocDayRecord,
): string {
  const saved = dayRecord?.entryFiles?.[lang];
  if (saved && project.files[saved] !== undefined) return saved;
  const fallback = defaultEntryPath(lang, dayNum);
  if (project.files[fallback] !== undefined) return fallback;
  const runnables = listRunnableEntries(lang, project.files, dayNum);
  if (runnables.length > 0) return runnables[0];
  const firstFile = Object.keys(project.files)[0];
  return firstFile ?? fallback;
}

function buildEntryRecord(
  dayNum: number,
  projects: Record<LanguageId, AocProjectSnapshot>,
  dayRecord?: AocDayRecord,
): Record<LanguageId, string> {
  return Object.fromEntries(
    ALL_LANGUAGE_IDS.map((id) => [
      id,
      resolveEntryForDay(dayNum, id, projects[id], dayRecord),
    ]),
  ) as Record<LanguageId, string>;
}

function buildTabsRecord(
  entries: Record<LanguageId, string>,
): Record<LanguageId, string[]> {
  return Object.fromEntries(
    ALL_LANGUAGE_IDS.map((id) => [id, [entries[id]]]),
  ) as Record<LanguageId, string[]>;
}

function filterLspWorkspaceFiles(
  language: LanguageId,
  files: Record<string, string>,
): Record<string, string> {
  const re =
    language === "java"
      ? /\.java$/i
      : language === "cpp"
        ? /\.(cpp|cc|cxx|hpp|hh|hxx|h)$/i
        : language === "python"
          ? /\.(py|pyi)$/i
          : language === "javascript"
            ? /\.(js|mjs|cjs|jsx)$/i
            : language === "typescript"
              ? /\.(ts|mts|cts|tsx)$/i
              : language === "csharp"
                ? /\.cs$/i
                : /\.rs$/i;
  const out: Record<string, string> = {};
  for (const [p, content] of Object.entries(files)) {
    if (re.test(p)) out[p] = content;
  }
  return out;
}

function mergeClientAocInput(
  project: AocProjectSnapshot,
  filesystemProjects: boolean,
  puzzleInput?: string,
): AocProjectSnapshot {
  if (
    filesystemProjects ||
    puzzleInput === undefined ||
    project.files["input.txt"] !== undefined
  ) {
    return project;
  }
  return {
    ...project,
    files: { ...project.files, "input.txt": puzzleInput },
  };
}

export default function AocWorkbench({
  initialDay,
  starters,
  initialProjects,
  filesystemProjects,
  connection,
  toolchain,
  onBack,
  onSyncBridgeAction,
  onDayUpdated,
  onRefreshToolchain,
  onLanguageChange,
}: {
  initialDay: AocDayRecord;
  starters: Record<LanguageId, string>;
  initialProjects: Record<LanguageId, AocProjectSnapshot>;
  filesystemProjects: boolean;
  connection: AocConnection;
  toolchain?: AocToolchainStatus;
  onBack: () => void;
  onSyncBridgeAction: () => void;
  onDayUpdated: (day: AocDayRecord) => void;
  onRefreshToolchain: () => Promise<void>;
  onLanguageChange?: (language: LanguageId) => void;
}) {
  const [day, setDay] = useState<AocDayRecord>(initialDay);
  const dayRef = useRef<AocDayRecord>(day);
  dayRef.current = day;
  const applyServerDay = useCallback(
    (incoming: AocDayRecord, options?: { replaceExamples?: boolean }) => {
      const merged = preserveHydratedAocDay(incoming, dayRef.current, options);
      dayRef.current = merged;
      setDay(merged);
      onDayUpdated(merged);
    },
    [onDayUpdated],
  );
  const [language, setLanguage] = useState<LanguageId>(
    initialDay.activeLanguage ?? "java",
  );
  const [activePart, setActivePart] = useState<1 | 2>(initialDay.activePart ?? 1);
  const [projects, setProjects] = useState<
    Record<LanguageId, AocProjectSnapshot>
  >(
    () =>
      Object.fromEntries(
        ALL_LANGUAGE_IDS.map((id) => [
          id,
          mergeClientAocInput(
            initialProjects[id],
            filesystemProjects,
            initialDay.puzzleInput,
          ),
        ]),
      ) as Record<LanguageId, AocProjectSnapshot>,
  );
  const [entryFiles, setEntryFiles] = useState<Record<LanguageId, string>>(() =>
    buildEntryRecord(initialDay.day, initialProjects, initialDay),
  );
  const [activeFiles, setActiveFiles] = useState<Record<LanguageId, string>>(() =>
    buildEntryRecord(initialDay.day, initialProjects, initialDay),
  );
  const [openTabs, setOpenTabs] = useState<Record<LanguageId, string[]>>(() =>
    buildTabsRecord(
      buildEntryRecord(initialDay.day, initialProjects, initialDay),
    ),
  );
  const [execMode, setExecMode] = useState<"browser" | "local">("browser");
  const browserAbortRef = useRef<AbortController | null>(null);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [saveState, setSaveState] = useState("Saved");
  const features = useMemo(() => resolveWorkbenchFeatures("aoc"), []);
  const layoutController = useWorkbenchLayout({
    storageKey: "cue2code-wb-layout-v1:aoc",
    features,
    windows: [
      { id: "puzzle", defaultZone: "left" },
      { id: "files", defaultZone: "left" },
      { id: "terminal", defaultZone: "bottom" },
      { id: "submissions", defaultZone: "bottom" },
      { id: "help", defaultZone: "right", defaultCollapsed: true },
    ],
    initialCollapsed: { left: false, right: true, bottom: false },
  });
  const [timeoutMs, setTimeoutMs] = useState<number>(15_000);
  const [customTimeoutOpen, setCustomTimeoutOpen] = useState(false);
  const [timeoutDraft, setTimeoutDraft] = useState("15");
  const customTimeoutInputRef = useRef<HTMLInputElement>(null);
  const [editorPreferences] = useEditorPreferences();
  const [cppOpt, setCppOpt] = useState<"O2" | "O0">("O2");
  const [argsInput, setArgsInput] = useState("");
  const [runConfigOpen, setRunConfigOpen] = useState(false);
  const [terminalCleared, setTerminalCleared] = useState(false);
  const [terminalLive, setTerminalLive] = useState<TerminalLiveRun | null>(
    null,
  );
  const [fetchingDay, setFetchingDay] = useState(false);
  const [fetchingInput, setFetchingInput] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string>();
  const [submitBusy, setSubmitBusy] = useState(false);
  const [customAnswer, setCustomAnswer] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string>(
    initialDay.runs.at(-1)?.id ?? "",
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [diagnosticStatus, setDiagnosticStatus] = useState("Checking…");
  const [diagnosticErrors, setDiagnosticErrors] = useState(0);
  const [diagnosticDetail, setDiagnosticDetail] = useState("");
  const [diagnosticsRetry, setDiagnosticsRetry] = useState(0);
  const [sessionId, setSessionId] = useState<string>("");

  const visitIdRef = useRef<string>("");
  const openedAtRef = useRef<number>(0);
  const activeMsRef = useRef<number>(0);
  const visibleSinceRef = useRef<number | null>(null);
  const openedSentRef = useRef<boolean>(false);
  const leaveSentRef = useRef<boolean>(false);
  const diagnosticErrorsRef = useRef<number>(0);
  diagnosticErrorsRef.current = diagnosticErrors;

  const activeProject = projects[language];
  const activeEntryPath =
    activeProject.files[entryFiles[language]] !== undefined
      ? entryFiles[language]
      : resolveEntryForDay(day.day, language, activeProject, day);
  const activeFile =
    activeProject.files[activeFiles[language]] !== undefined
      ? activeFiles[language]
      : activeEntryPath;
  const currentSource = activeProject.files[activeFile] ?? "";
  useRegisterReportContext("aoc-workbench", () => ({
    view: "aoc-day",
    aocDay: day.day,
    problemTitle: `Day ${day.day}: ${day.title}`,
    codeSnapshot: {
      source: currentSource,
      language,
      filePath: activeFile,
    },
  }));
  const runnableEntries = useMemo(
    () => listRunnableEntries(language, activeProject.files, day.day),
    [language, activeProject.files, day.day],
  );
  const runnableSet = useMemo(
    () => new Set(runnableEntries),
    [runnableEntries],
  );
  const lspWorkspaceFiles = useMemo(
    () => filterLspWorkspaceFiles(language, activeProject.files),
    [activeProject.files, language],
  );
  const editorLang = editorLanguageForPath(activeFile, language, currentSource);
  const effectiveEditorPrefs = useMemo(
    () =>
      resolveEditorPreferencesForLanguage(
        editorPreferences,
        editorLang.monacoLanguage || language,
      ),
    [editorPreferences, editorLang.monacoLanguage, language],
  );

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const latestFileRef = useRef({
    day: initialDay.day,
    language,
    filePath: activeFile,
    entryPath: activeEntryPath,
    source: currentSource,
    part: activePart,
  });

  const langCfg = languageConfig(language);
  const chatEditor = useEditorChat(currentSource, language);

  latestFileRef.current = {
    day: day.day,
    language,
    filePath: activeFile,
    entryPath: activeEntryPath,
    source: currentSource,
    part: activePart,
  };

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("c2c-aoc-timeout-ms");
      if (!raw) return;
      const clamped = clampIdeTimeoutMs(Number(raw));
      setTimeoutMs(clamped);
      setTimeoutDraft(String(Math.round(clamped / 1000)));
    } catch {
      /* Ignore storage access errors. */
    }
  }, []);

  const persistTimeoutMs = useCallback((nextMs: number) => {
    const clamped = clampIdeTimeoutMs(nextMs);
    setTimeoutMs(clamped);
    setTimeoutDraft(String(Math.round(clamped / 1000)));
    try {
      window.localStorage.setItem("c2c-aoc-timeout-ms", String(clamped));
    } catch {
      /* Ignore storage access errors. */
    }
  }, []);

  const commitCustomTimeoutDraft = useCallback(() => {
    const parsed = Number(timeoutDraft);
    const clamped =
      timeoutDraft.trim() !== "" && Number.isFinite(parsed)
        ? clampIdeTimeoutMs(Math.round(parsed) * 1000)
        : timeoutMs;
    persistTimeoutMs(clamped);
  }, [persistTimeoutMs, timeoutDraft, timeoutMs]);

  useEffect(() => {
    dayRef.current = initialDay;
    setDay(initialDay);
    const nextLang = initialDay.activeLanguage ?? "java";
    setLanguage(nextLang);
    setActivePart(initialDay.activePart ?? 1);
    setProjects(
      Object.fromEntries(
        ALL_LANGUAGE_IDS.map((id) => [
          id,
          mergeClientAocInput(
            initialProjects[id],
            filesystemProjects,
            initialDay.puzzleInput,
          ),
        ]),
      ) as Record<LanguageId, AocProjectSnapshot>,
    );
    const nextEntries = buildEntryRecord(
      initialDay.day,
      initialProjects,
      initialDay,
    );
    setEntryFiles(nextEntries);
    setActiveFiles(nextEntries);
    setOpenTabs(buildTabsRecord(nextEntries));
    setWorkspaceRevision((r) => r + 1);
    setTerminalCleared(false);
    setTerminalLive(null);
    setSelectedRunId((prev) =>
      initialDay.runs.some((r) => r.id === prev)
        ? prev
        : (initialDay.runs.at(-1)?.id ?? ""),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDay.day]);

  useEffect(() => {
    onLanguageChange?.(language);
  }, [language, onLanguageChange]);

  useEffect(() => {
    const eng = getLanguageEngine(language);
    if (!eng.ready) {
      void eng.prepare().catch(() => {});
    }
  }, [language]);

  const flushCodeSave = useCallback(
    async (
      targetDay = latestFileRef.current.day,
      targetLang = latestFileRef.current.language,
      targetSrc = latestFileRef.current.source,
      targetPart = latestFileRef.current.part,
      targetPath = latestFileRef.current.filePath,
    ) => {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
      if (!targetPath) return;
      setSaveState("Saving…");
      try {
        if (!filesystemProjects && targetPath === "input.txt") {
          await cacheAocDay(AOC_YEAR, targetDay, {
            puzzleInput: targetSrc,
          }).catch(() => {});
        }
        const res = await api("/api/aoc", {
          day: targetDay,
          language: targetLang,
          activePart: targetPart,
          action: "fs-write",
          path: targetPath,
          content: targetSrc,
        });
        if (res.day) {
          applyServerDay(res.day);
        }
        setSaveState("Saved");
      } catch (e) {
        setSaveState("Save failed");
        setError(errorText(e));
      }
    },
    [applyServerDay, filesystemProjects],
  );

  useEffect(() => {
    migrateLegacyDuoStorage();
    return () => {
      clearTimeout(saveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const visitId = crypto.randomUUID();
    const targetDay = day.day;
    visitIdRef.current = visitId;
    setSessionId(visitId);
    openedAtRef.current = Date.now();
    activeMsRef.current = 0;
    visibleSinceRef.current =
      typeof document !== "undefined" && document.visibilityState === "visible"
        ? Date.now()
        : null;
    openedSentRef.current = false;
    leaveSentRef.current = false;

    const computeActiveMs = (now = Date.now()) =>
      activeMsRef.current +
      (visibleSinceRef.current !== null
        ? Math.max(0, now - visibleSinceRef.current)
        : 0);

    const getPendingUnsavedFile = () => {
      if (!saveTimerRef.current) return undefined;
      const latest = latestFileRef.current;
      if (latest.day !== targetDay || !latest.filePath) return undefined;
      if (!filesystemProjects && latest.filePath === "input.txt") {
        return undefined;
      }
      if (latest.source.length > 48_000) return undefined;
      return { path: latest.filePath, content: latest.source };
    };

    const sendLeave = (
      reason: "navigate-back" | "switch-day" | "unmount" | "pagehide",
    ) => {
      if (!openedSentRef.current || leaveSentRef.current) return;
      leaveSentRef.current = true;
      const now = Date.now();
      const totalActive = computeActiveMs(now);
      activeMsRef.current = totalActive;
      visibleSinceRef.current = null;
      const latest = latestFileRef.current;
      apiKeepalive("/api/aoc/activity", {
        action: "session-leave",
        visitId,
        day: targetDay,
        language: latest.language,
        part: latest.part,
        activeFile: latest.filePath,
        entryPath: latest.entryPath,
        elapsedMs: Math.max(0, now - openedAtRef.current),
        activeMs: totalActive,
        reason,
        diagnosticErrors: diagnosticErrorsRef.current,
        leftAt: now,
        ...(getPendingUnsavedFile()
          ? { unsavedFile: getPendingUnsavedFile() }
          : {}),
      });
    };

    const openTimer = window.setTimeout(() => {
      if (leaveSentRef.current || visitIdRef.current !== visitId) return;
      openedSentRef.current = true;
      const latest = latestFileRef.current;
      void api("/api/aoc/activity", {
        action: "session-open",
        visitId,
        day: targetDay,
        language: latest.language,
        part: latest.part,
        activeFile: latest.filePath,
        entryPath: latest.entryPath,
        openedAt: openedAtRef.current,
      }).catch(() => {
        /* Non-blocking telemetry: ignore transient open logging failures. */
      });
    }, 100);

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        const now = Date.now();
        if (visibleSinceRef.current !== null) {
          activeMsRef.current += Math.max(0, now - visibleSinceRef.current);
          visibleSinceRef.current = null;
        }
        if (openedSentRef.current && !leaveSentRef.current) {
          const latest = latestFileRef.current;
          const unsaved = getPendingUnsavedFile();
          apiKeepalive("/api/aoc/activity", {
            action: "session-pause",
            visitId,
            day: targetDay,
            language: latest.language,
            part: latest.part,
            activeFile: latest.filePath,
            entryPath: latest.entryPath,
            activeMs: activeMsRef.current,
            diagnosticErrors: diagnosticErrorsRef.current,
            at: now,
            ...(unsaved ? { unsavedFile: unsaved } : {}),
          });
        }
      } else if (document.visibilityState === "visible") {
        if (!leaveSentRef.current && visibleSinceRef.current === null) {
          visibleSinceRef.current = Date.now();
        }
      }
    };

    const onPageHide = () => {
      sendLeave("pagehide");
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    window.addEventListener("pagehide", onPageHide);

    return () => {
      window.clearTimeout(openTimer);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      window.removeEventListener("pagehide", onPageHide);
      sendLeave("unmount");
    };
  }, [day.day]);

  const scheduleCodeSave = (
    nextLang: LanguageId,
    nextPath: string,
    nextSrc: string,
    nextPart: 1 | 2,
  ) => {
    clearTimeout(saveTimerRef.current);
    setSaveState("Unsaved edits…");
    saveTimerRef.current = setTimeout(() => {
      void flushCodeSave(day.day, nextLang, nextSrc, nextPart, nextPath);
    }, 500);
  };

  const handleRefreshDay = useCallback(
    async () => {
      setFetchingDay(true);
      setError("");
      try {
        const fetched = await bridge("aocDay", {
          year: AOC_YEAR,
          day: day.day,
        });
        await cacheAocDay(AOC_YEAR, day.day, {
          title: fetched.title,
          part1Html: fetched.part1Html,
          part2Html: fetched.part2Html,
          examples: fetched.examples,
        }).catch(() => {});
        const res = await api("/api/aoc", {
          action: "save-day",
          payload: fetched,
          sourceMode: "bridge",
        });
        const updated = await hydrateAocDayFromCache({
          ...res.day,
          part1Html: fetched.part1Html,
          ...(fetched.part2Html ? { part2Html: fetched.part2Html } : {}),
          ...(fetched.examples?.length
            ? {
                examples: [
                  ...res.day.examples,
                  ...fetched.examples.filter(
                    (ex: { input: string }) =>
                      !res.day.examples.some(
                        (existing: { input: string }) => existing.input === ex.input,
                      ),
                  ),
                ],
              }
            : {}),
        });
        dayRef.current = updated;
        setDay(updated);
        onDayUpdated(updated);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setFetchingDay(false);
      }
    },
    [day.day, onDayUpdated],
  );

  // Auto-fetch puzzle description on first open if missing.
  useEffect(() => {
    if (!day.part1Html && !fetchingDay) {
      void handleRefreshDay();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day.day]);

  const handleFetchPuzzleInput = useCallback(async () => {
    setFetchingInput(true);
    setError("");
    setNotice("");
    try {
      const data = await bridge("aocInput", { year: AOC_YEAR, day: day.day });
      await cacheAocDay(AOC_YEAR, day.day, { puzzleInput: data.input }).catch(
        () => {},
      );
      const res = await api("/api/aoc", {
        action: "save-input",
        day: day.day,
        input: data.input,
        source: "bridge",
      });
      const hydrated = await hydrateAocDayFromCache({
        ...res.day,
        puzzleInput: data.input,
      });
      dayRef.current = hydrated;
      setDay(hydrated);
      onDayUpdated(hydrated);
      if (
        filesystemProjects &&
        res.projects &&
        Object.keys(res.projects).length > 0
      ) {
        setProjects(res.projects);
      } else {
        setProjects((prev) =>
          Object.fromEntries(
            ALL_LANGUAGE_IDS.map((id) => [
              id,
              {
                ...prev[id],
                files: { ...prev[id].files, "input.txt": data.input },
              },
            ]),
          ) as unknown as Record<LanguageId, AocProjectSnapshot>,
        );
      }
      setWorkspaceRevision((r) => r + 1);
      setNotice("Synced personal puzzle input to input.txt.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFetchingInput(false);
    }
  }, [day.day, onDayUpdated, filesystemProjects]);

  // Auto-sync personal input.txt when signed in via bridge and missing locally.
  useEffect(() => {
    if (connection.kind === "ready" && !day.puzzleInput && !fetchingInput) {
      void handleFetchPuzzleInput();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day.day, connection.kind]);

  const handleRefreshFiles = async () => {
    try {
      const data = await api(`/api/aoc/day/${day.day}`);
      let nextInput = dayRef.current.puzzleInput;
      if (data.day) {
        const hydrated = await hydrateAocDayFromCache(data.day);
        nextInput = hydrated.puzzleInput;
        dayRef.current = hydrated;
        setDay(hydrated);
        onDayUpdated(hydrated);
      }
      if (data.projects) {
        setProjects(
          Object.fromEntries(
            ALL_LANGUAGE_IDS.map((id) => [
              id,
              mergeClientAocInput(
                data.projects[id],
                filesystemProjects,
                nextInput,
              ),
            ]),
          ) as Record<LanguageId, AocProjectSnapshot>,
        );
        setWorkspaceRevision((r) => r + 1);
      }
      setNotice(
        filesystemProjects
          ? "Reloaded workspace files from disk."
          : "Reloaded project files.",
      );
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleRunTerminal = async (entryPathOverride?: string) => {
    if (runBusy) return;
    if (saveTimerRef.current) {
      await flushCodeSave(
        day.day,
        language,
        currentSource,
        activePart,
        activeFile,
      );
    }
    const targetEntryPath = entryPathOverride ?? activeEntryPath;
    const parsedArgs = parseShellArgs(argsInput);
    const runId = crypto.randomUUID();
    const useBrowser =
      !filesystemProjects || execMode === "browser" || !toolchain?.[language]?.available;
    const localCmd =
      language === "cpp" || language === "rust"
        ? `./${targetEntryPath.split("/").pop()?.replace(/\.[^.]+$/, "") || "main"}${parsedArgs.length ? " " + parsedArgs.join(" ") : ""}`
        : `${language === "python" ? "python3" : language === "javascript" ? "node" : language === "typescript" ? "tsx" : language === "csharp" ? "dotnet run" : "java"} ${targetEntryPath}${parsedArgs.length ? " " + parsedArgs.join(" ") : ""}`;
    const fallbackCmd = useBrowser
      ? `wasm(${langCfg.shortLabel}) ${targetEntryPath}${parsedArgs.length ? " " + parsedArgs.join(" ") : ""}`
      : localCmd;

    setActiveRunId(runId);
    setRunBusy(true);
    setError("");
    setNotice("");
    setTerminalCleared(false);
    layoutController.openWindow("terminal");
    setTerminalLive({
      phase: "compiling",
      command: fallbackCmd,
      stdout: "",
      stderr: "",
    });

    if (useBrowser) {
      const controller = new AbortController();
      browserAbortRef.current = controller;
      let fallBackToLocal = false;
      try {
        const argInputFile = parsedArgs[0];
        const stdinText =
          (argInputFile && activeProject.files[argInputFile]) ||
          activeProject.files["input.txt"] ||
          day.puzzleInput ||
          "";
        const targetCode = activeProject.files[targetEntryPath] ?? currentSource;
        const wasmRes = await runInBrowser({
          language,
          code: targetCode,
          entryPath: targetEntryPath,
          files:
            day.puzzleInput !== undefined &&
            activeProject.files["input.txt"] === undefined
              ? { ...activeProject.files, "input.txt": day.puzzleInput }
              : activeProject.files,
          stdin: stdinText,
          args: parsedArgs,
          timeoutMs,
          optimization: cppOpt,
          signal: controller.signal,
        });
        if (
          filesystemProjects && language === "rust" &&
          !wasmRes.ok &&
          !controller.signal.aborted &&
          shouldFallbackToLocalRust(wasmRes.compileError) &&
          toolchain?.rust?.available
        ) {
          fallBackToLocal = true;
          setNotice(
            "Browser Rust compiler hit a backend limitation — automatically retrying with local rustc…",
          );
          setTerminalLive({
            phase: "compiling",
            command: localCmd,
            stdout: "",
            stderr: "",
          });
        } else if (controller.signal.aborted) {
          const stoppedRun: AocRunResult = {
            id: runId,
            targetKind: "terminal",
            targetLabel: targetEntryPath,
            part: activePart,
            language,
            status: "runtime-error",
            command: fallbackCmd,
            args: parsedArgs,
            entryPath: targetEntryPath,
            exitCode: wasmRes.exitCode ?? null,
            stdout: wasmRes.stdout,
            stderr: wasmRes.stderr || "Stopped by user.",
            compileError: wasmRes.compileError,
            compileMs: wasmRes.compileMs,
            runMs: wasmRes.runMs,
            ranAt: Date.now(),
            sessionId: visitIdRef.current || undefined,
          };
          setDay((prev) => {
            const next = { ...prev, runs: [...prev.runs, stoppedRun] };
            onDayUpdated(next);
            return next;
          });
          setSelectedRunId(stoppedRun.id);
          setTerminalLive(null);
          setNotice("Run stopped.");
        } else {
          const nonEmptyLines = wasmRes.stdout
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean);
          const answer =
            wasmRes.status === "ok" ? (nonEmptyLines.at(-1) ?? "") : undefined;
          const localRun: AocRunResult = {
            id: runId,
            targetKind: "terminal",
            targetLabel: targetEntryPath,
            part: activePart,
            language,
            status: wasmRes.status,
            command: fallbackCmd,
            args: parsedArgs,
            entryPath: targetEntryPath,
            exitCode: wasmRes.exitCode,
            ...(answer !== undefined ? { answer } : {}),
            stdout: wasmRes.stdout,
            stderr: wasmRes.stderr,
            compileError: wasmRes.compileError,
            compileMs: wasmRes.compileMs,
            runMs: wasmRes.runMs,
            ranAt: Date.now(),
            sessionId: visitIdRef.current || undefined,
          };
          setDay((prev) => {
            const next = { ...prev, runs: [...prev.runs, localRun] };
            onDayUpdated(next);
            return next;
          });
          setSelectedRunId(localRun.id);
          setTerminalLive(null);
        }
      } catch (e) {
        if (
          controller.signal.aborted ||
          (e instanceof Error && e.name === "AbortError")
        ) {
          setNotice("Run stopped.");
        } else {
          setError(errorText(e));
        }
        setTerminalLive(null);
      } finally {
        browserAbortRef.current = null;
        if (!fallBackToLocal) {
          setRunBusy(false);
          setActiveRunId(undefined);
        }
      }
      if (!fallBackToLocal) return;
    }

    try {
      const response = await fetch("/api/aoc/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run-terminal",
          runId,
          day: day.day,
          part: activePart,
          language,
          entryPath: targetEntryPath,
          args: parsedArgs,
          timeoutMs,
          ...(language === "cpp" ? { optimization: cppOpt } : {}),
          ...(visitIdRef.current ? { sessionId: visitIdRef.current } : {}),
          activeFile,
        }),
      });
      if (!response.ok || !response.body) {
        let msg = `Run request failed (${response.status}).`;
        try {
          const data = await response.json();
          if (data?.error) msg = String(data.error);
        } catch {}
        throw new Error(msg);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      const handleEvent = (ev: any) => {
        if (!ev || typeof ev !== "object") return;
        if (ev.type === "status") {
          setTerminalLive((prev) => ({
            phase: ev.phase === "running" ? "running" : "compiling",
            command: ev.command || prev?.command || fallbackCmd,
            stdout: prev?.stdout ?? "",
            stderr: prev?.stderr ?? "",
            compileMs: ev.compileMs ?? prev?.compileMs,
          }));
        } else if (ev.type === "stdout" && typeof ev.chunk === "string") {
          setTerminalLive((prev) =>
            prev
              ? { ...prev, phase: "running", stdout: prev.stdout + ev.chunk }
              : prev,
          );
        } else if (ev.type === "stderr" && typeof ev.chunk === "string") {
          setTerminalLive((prev) =>
            prev
              ? { ...prev, phase: "running", stderr: prev.stderr + ev.chunk }
              : prev,
          );
        } else if (ev.type === "done") {
          if (ev.day) {
            applyServerDay(ev.day);
          }
          if (ev.result?.id) {
            setSelectedRunId(ev.result.id);
          }
          setTerminalLive(null);
        } else if (ev.type === "error") {
          setError(String(ev.error || "Run failed."));
          setTerminalLive(null);
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        for (;;) {
          const nl = buffer.indexOf("\n");
          if (nl < 0) break;
          const line = buffer.slice(0, nl).trim();
          buffer = buffer.slice(nl + 1);
          if (!line) continue;
          try {
            handleEvent(JSON.parse(line));
          } catch {
            /* Ignore malformed chunk lines. */
          }
        }
      }
      buffer += decoder.decode();
      if (buffer.trim()) {
        for (const line of buffer.split("\n")) {
          const t = line.trim();
          if (!t) continue;
          try {
            handleEvent(JSON.parse(t));
          } catch {}
        }
      }
    } catch (e) {
      setError(errorText(e));
      setTerminalLive(null);
    } finally {
      setRunBusy(false);
      setActiveRunId(undefined);
    }
  };

  const openFile = (filePath: string) => {
    if (filePath !== activeFile && saveTimerRef.current) {
      void flushCodeSave();
    }
    setActiveFiles((prev) => ({ ...prev, [language]: filePath }));
    setOpenTabs((prev) => {
      const existing = prev[language];
      if (existing.includes(filePath)) return prev;
      return { ...prev, [language]: [...existing, filePath] };
    });
  };

  const closeTab = (filePath: string) => {
    const curr = openTabs[language] ?? [];
    const idx = curr.indexOf(filePath);
    const filtered = curr.filter((p) => p !== filePath);
    setOpenTabs((prev) => ({ ...prev, [language]: filtered }));
    if (activeFile === filePath && filtered.length > 0) {
      const nextActive = filtered[Math.max(0, idx - 1)] ?? filtered[0];
      if (nextActive) {
        setActiveFiles((a) => ({ ...a, [language]: nextActive }));
      }
    }
  };

  const handleSetEntryFile = async (filePath: string) => {
    setEntryFiles((prev) => ({ ...prev, [language]: filePath }));
    try {
      const res = await api("/api/aoc", {
        action: "set-entry-file",
        day: day.day,
        language,
        entryPath: filePath,
      });
      if (res.day) {
        applyServerDay(res.day);
      }
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleRunFromGutter = async (target: { filePath: string }) => {
    if (runBusy) return;
    const targetPath = target.filePath || activeFile;
    if (targetPath !== activeEntryPath) {
      await handleSetEntryFile(targetPath);
    }
    await handleRunTerminal(targetPath);
  };

  const handleCreateFile = async (filePath: string): Promise<boolean> => {
    setError("");
    try {
      const res = await api("/api/aoc", {
        action: "fs-create-file",
        day: day.day,
        language,
        path: filePath,
      });
      const nextProj = mergeClientAocInput(
        res.project as AocProjectSnapshot,
        filesystemProjects,
        dayRef.current.puzzleInput,
      );
      setProjects((prev) => ({ ...prev, [language]: nextProj }));
      setWorkspaceRevision((r) => r + 1);
      const normKey =
        Object.keys(nextProj.files).find(
          (k) => k.toLowerCase() === filePath.trim().toLowerCase(),
        ) ?? filePath.trim();
      if (nextProj.files[normKey] !== undefined) {
        openFile(normKey);
      }
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };

  const handleCreateFolder = async (folderPath: string): Promise<boolean> => {
    setError("");
    try {
      const res = await api("/api/aoc", {
        action: "fs-create-folder",
        day: day.day,
        language,
        path: folderPath,
      });
      setProjects((prev) => ({
        ...prev,
        [language]: mergeClientAocInput(
          res.project as AocProjectSnapshot,
          filesystemProjects,
          dayRef.current.puzzleInput,
        ),
      }));
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };

  const handleRenamePath = async (
    oldPath: string,
    newPath: string,
  ): Promise<boolean> => {
    setError("");
    await flushCodeSave();
    try {
      const res = await api("/api/aoc", {
        action: "fs-rename",
        language,
        oldPath,
        newPath,
        day: day.day,
      });
      const updatedProj = mergeClientAocInput(
        res.project as AocProjectSnapshot,
        filesystemProjects,
        dayRef.current.puzzleInput,
      );
      setProjects((prev) => ({ ...prev, [language]: updatedProj }));
      const mapRenamed = (p: string) =>
        p === oldPath
          ? newPath
          : p.startsWith(`${oldPath}/`)
            ? newPath + p.slice(oldPath.length)
            : p;
      setOpenTabs((prev) => ({
        ...prev,
        [language]: prev[language].map(mapRenamed),
      }));
      setActiveFiles((prev) => ({
        ...prev,
        [language]: mapRenamed(prev[language]),
      }));
      setEntryFiles((prev) => ({
        ...prev,
        [language]: mapRenamed(prev[language]),
      }));
      if (res.day) {
        applyServerDay(res.day);
      }
      setWorkspaceRevision((r) => r + 1);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };

  const handleDeletePath = async (targetPath: string): Promise<boolean> => {
    setError("");
    try {
      const res = await api("/api/aoc", {
        action: "fs-delete",
        day: day.day,
        language,
        path: targetPath,
      });
      const deletingClientInput =
        !filesystemProjects && targetPath === "input.txt";
      if (deletingClientInput) {
        await cacheAocDay(AOC_YEAR, day.day, { puzzleInput: "" }).catch(() => {});
        const nextDay = {
          ...dayRef.current,
          puzzleInput: undefined,
          hasPuzzleInput: false,
          puzzleInputSha256: undefined,
        };
        dayRef.current = nextDay;
        setDay(nextDay);
        onDayUpdated(nextDay);
      }
      const updatedProj = mergeClientAocInput(
        res.project as AocProjectSnapshot,
        filesystemProjects,
        deletingClientInput ? undefined : dayRef.current.puzzleInput,
      );
      setProjects((prev) => {
        if (!deletingClientInput) {
          return { ...prev, [language]: updatedProj };
        }
        return Object.fromEntries(
          ALL_LANGUAGE_IDS.map((id) => {
            if (id === language) return [id, updatedProj];
            const { ["input.txt"]: _removed, ...restFiles } = prev[id].files;
            return [id, { ...prev[id], files: restFiles }];
          }),
        ) as Record<LanguageId, AocProjectSnapshot>;
      });
      const matchesTarget = (p: string) =>
        p === targetPath || p.startsWith(`${targetPath}/`);
      const hasAnyFile = Object.keys(updatedProj.files).length > 0;
      setOpenTabs((prev) => {
        const remaining = prev[language].filter(
          (p) => !matchesTarget(p) && updatedProj.files[p] !== undefined,
        );
        if (remaining.length > 0) {
          return { ...prev, [language]: remaining };
        }
        const fallback = resolveEntryForDay(day.day, language, updatedProj, day);
        return {
          ...prev,
          [language]:
            hasAnyFile && updatedProj.files[fallback] !== undefined
              ? [fallback]
              : [],
        };
      });
      if (matchesTarget(activeFiles[language])) {
        setActiveFiles((prev) => ({
          ...prev,
          [language]: resolveEntryForDay(day.day, language, updatedProj, day),
        }));
      }
      if (matchesTarget(entryFiles[language])) {
        setEntryFiles((prev) => ({
          ...prev,
          [language]: resolveEntryForDay(day.day, language, updatedProj, day),
        }));
      }
      setWorkspaceRevision((r) => r + 1);
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    }
  };

  const handleStopRun = async () => {
    if (browserAbortRef.current) {
      browserAbortRef.current.abort();
      return;
    }
    if (!activeRunId) return;
    try {
      await api("/api/aoc/run", { action: "stop", runId: activeRunId });
    } catch {
      /* Ignore stop errors if process already exited. */
    }
  };

  const selectedRun =
    day.runs.find((r) => r.id === selectedRunId) ?? day.runs.at(-1);

  const activeAnswerCandidate = (
    customAnswer.trim() ||
    (selectedRun?.status === "ok" && selectedRun.part === activePart
      ? (selectedRun.answer ?? "")
      : "")
  ).trim();

  const solvedAnswerForPart =
    activePart === 1 ? day.solvedAnswers.part1 : day.solvedAnswers.part2;
  const guardrails = computeSubmissionGuardrails(
    day.submissions,
    activePart,
    activeAnswerCandidate,
    solvedAnswerForPart,
  );

  const handleSubmitAnswer = async (answerToSubmit: string) => {
    const trimmed = answerToSubmit.trim();
    if (!trimmed || submitBusy) return;
    setSubmitBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge("aocSubmit", {
        year: AOC_YEAR,
        day: day.day,
        level: activePart,
        answer: trimmed,
      });
      const saved = await api("/api/aoc", {
        action: "record-submission",
        day: day.day,
        language,
        entryPath: activeEntryPath,
        activeFile,
        ...(visitIdRef.current ? { sessionId: visitIdRef.current } : {}),
        submission: {
          part: activePart,
          answer: trimmed,
          verdict: result.verdict,
          message: result.message,
          waitSeconds: result.waitSeconds,
          submittedAt: result.submittedAt,
        },
      });
      applyServerDay(saved.day);

      if (result.verdict === "correct") {
        setCustomAnswer("");
        setNotice(
          activePart === 1
            ? "Part 1 solved. Refreshing Part 2 from Advent of Code…"
            : "Part 2 solved",
        );
        if (activePart === 1) {
          setActivePart(2);
          await handleRefreshDay();
        }
      } else {
        setError(result.message || `Submission verdict: ${result.verdict}`);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSubmitBusy(false);
    }
  };

  const part1HtmlSafe = useMemo(
    () => sanitizeAocHtml(day.part1Html),
    [day.part1Html],
  );
  const part2HtmlSafe = useMemo(
    () => (day.part2Html ? sanitizeAocHtml(day.part2Html) : ""),
    [day.part2Html],
  );

  const activeToolchain = toolchain?.[language];
  const part2Unlocked = Boolean(day.part2Html || day.hasPart2 || day.stars >= 1);

  useManagedToast(
    "aoc-workbench-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss AoC error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );
  useManagedToast(
    "aoc-workbench-notice",
    notice
      ? {
          variant: "success",
          role: "status",
          contentKey: notice,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss AoC notification",
          onDismiss: () => setNotice(""),
          content: notice,
        }
      : null,
  );

  const activeTabs = (openTabs[language] ?? []).filter(
    (p) => activeProject.files[p] !== undefined || p === activeFile,
  );

  const workspaceTextFiles = useMemo(
    () =>
      Object.keys(activeProject.files)
        .filter((p) => p.toLowerCase().endsWith(".txt"))
        .sort((a, b) =>
          a === "input.txt" ? -1 : b === "input.txt" ? 1 : a.localeCompare(b),
        )
        .slice(0, 4),
    [activeProject.files],
  );
  const entryShortName = activeEntryPath.split("/").pop() ?? activeEntryPath;
  const starterPath = defaultEntryPath(language, day.day);
  const starterFileName = starterPath.split("/").pop() ?? starterPath;
  const usingBrowserExec =
    !filesystemProjects ||
    execMode === "browser" ||
    !activeToolchain?.available;
  const isCustomTimeout = customTimeoutOpen || !isPresetIdeTimeout(timeoutMs);
  const hasCustomRunConfig =
    Boolean(argsInput.trim()) ||
    timeoutMs !== 15_000 ||
    execMode !== "browser" ||
    (language === "cpp" && cppOpt !== "O2");
  const runConfigSummary = `${activeEntryPath} · ${
    usingBrowserExec ? "Browser WASM" : "Local toolchain"
  } · ${
    argsInput.trim() ? `args: ${argsInput.trim()}` : "stdin: input.txt"
  } · ${timeoutMs / 1000}s${language === "cpp" ? ` · -${cppOpt}` : ""}${
    !usingBrowserExec && !activeToolchain?.available
      ? ` · ${langCfg.shortLabel} missing`
      : ""
  }`;

  const toolbar = (
    <WorkbenchToolbar
      leading={
        <Button
          className="workspace-home"
          onClick={async () => {
            const leaveVisitId = visitIdRef.current;
            const latest = latestFileRef.current;
            const now = Date.now();
            const totalActive =
              activeMsRef.current +
              (visibleSinceRef.current !== null
                ? Math.max(0, now - visibleSinceRef.current)
                : 0);
            await flushCodeSave();
            if (openedSentRef.current && !leaveSentRef.current && leaveVisitId) {
              leaveSentRef.current = true;
              activeMsRef.current = totalActive;
              visibleSinceRef.current = null;
              apiKeepalive("/api/aoc/activity", {
                action: "session-leave",
                visitId: leaveVisitId,
                day: latest.day,
                language: latest.language,
                part: latest.part,
                activeFile: latest.filePath,
                entryPath: latest.entryPath,
                elapsedMs: Math.max(0, now - openedAtRef.current),
                activeMs: totalActive,
                reason: "navigate-back",
                diagnosticErrors: diagnosticErrorsRef.current,
                leftAt: now,
              });
            }
            onBack();
          }}
          aria-label="Back to Advent of Code calendar"
          title="Back to AoC 2026 calendar"
        >
          <ArrowLeft size={16} />
        </Button>
      }
      title={`Day ${day.day}: ${day.title}`}
      titleTooltip={`Day ${day.day}: ${day.title}`}
      badges={
        <>
          <span className="aoc-stars" aria-label={`${day.stars} of 2 stars`}>
            <Star
              size={14}
              fill={day.stars >= 1 ? "currentColor" : "none"}
              className={day.stars >= 1 ? "aoc-star-earned" : "aoc-star-empty"}
            />
            <Star
              size={14}
              fill={day.stars >= 2 ? "currentColor" : "none"}
              className={day.stars >= 2 ? "aoc-star-earned" : "aoc-star-empty"}
            />
          </span>
          <a
            className="aoc-external-link"
            href={`https://adventofcode.com/${AOC_YEAR}/day/${day.day}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Open on adventofcode.com"
          >
            <ExternalLink size={14} />
          </a>
        </>
      }
      center={
        <>
          <SegmentedControl
            aria-label="Puzzle part"
            size="xs"
            value={String(activePart)}
            onChange={(val) => {
              const next = Number(val) as 1 | 2;
              setActivePart(next);
              void flushCodeSave(day.day, language, currentSource, next);
            }}
            data={[
              { value: "1", label: "Part 1" },
              {
                value: "2",
                label: part2Unlocked ? (
                  "Part 2"
                ) : (
                  <span
                    className="aoc-part-locked"
                    title="Part 2 unlocks after the right Part 1 answer"
                  >
                    <Lock size={14} aria-hidden="true" />
                    Part 2<span className="aoc-visually-hidden"> (locked)</span>
                  </span>
                ),
              },
            ]}
          />

          <Select
            aria-label="Coding language"
            size="xs"
            w={132}
            allowDeselect={false}
            comboboxProps={{ withinPortal: false }}
            value={language}
            onChange={(val) => {
              const nextLang = (val ?? "java") as LanguageId;
              if (nextLang === language) return;
              void flushCodeSave(day.day, language, currentSource, activePart);
              setLanguage(nextLang);
              setDiagnosticStatus(
                `Checking ${languageConfig(nextLang).shortLabel}…`,
              );
              setDiagnosticErrors(0);
            }}
            data={ALL_LANGUAGE_IDS.map((id) => ({
              value: id,
              label: languageConfig(id).label,
            }))}
          />
        </>
      }
      actions={
        <div className="aoc-run-group">
          {runBusy ? (
            <Button
              className="button secondary stop-agent"
              onClick={() => void handleStopRun()}
            >
              <Square size={14} fill="currentColor" />
              <span>Stop</span>
            </Button>
          ) : (
            <Button
              className="button primary"
              onClick={() => void handleRunTerminal()}
              title={`Compile and run ${activeEntryPath}`}
            >
              <Play size={14} />
              <span>Run</span>
            </Button>
          )}
          <Popover
            opened={runConfigOpen}
            onChange={setRunConfigOpen}
            position="bottom-end"
            width={340}
            offset={6}
            shadow="md"
            withinPortal={false}
          >
            <Popover.Target>
              <button
                type="button"
                className={
                  "aoc-run-config-btn" +
                  (hasCustomRunConfig ? " is-customized" : "") +
                  (!usingBrowserExec && !activeToolchain?.available
                    ? " is-warning"
                    : "")
                }
                aria-label="Run configuration"
                aria-expanded={runConfigOpen}
                aria-haspopup="dialog"
                title={`Run configuration: ${runConfigSummary}`}
                onClick={() => {
                  if (!runConfigOpen && !toolchain) void onRefreshToolchain();
                  setRunConfigOpen((o) => !o);
                }}
              >
                <span className="aoc-run-config-name">{entryShortName}</span>
                {hasCustomRunConfig && (
                  <span className="aoc-run-config-dot" aria-hidden="true" />
                )}
                <ChevronDown size={14} className="aoc-run-config-caret" />
              </button>
            </Popover.Target>
            <Popover.Dropdown className="aoc-run-config-popover">
              <div className="aoc-run-config-head">
                <strong>
                  <SlidersHorizontal size={14} /> Run configuration
                </strong>
                <span
                  className={
                    "aoc-run-config-toolchain" +
                    (!usingBrowserExec && !activeToolchain?.available
                      ? " is-warning"
                      : "")
                  }
                  title={
                    usingBrowserExec
                      ? `Browser WASM · ${langCfg.profileLabel}`
                      : activeToolchain?.detail
                  }
                >
                  {usingBrowserExec
                    ? `WASM · ${langCfg.profileLabel}`
                    : activeToolchain?.available
                      ? langCfg.profileLabel
                      : `${langCfg.shortLabel} missing`}
                </span>
              </div>

              {filesystemProjects && <div className="aoc-run-config-field">
                <label>Execution runtime</label>
                <SegmentedControl
                  aria-label="Execution runtime"
                  size="xs"
                  fullWidth
                  value={execMode}
                  onChange={(v) => setExecMode((v as "browser" | "local") || "browser")}
                  data={[
                    { value: "browser", label: "Browser WASM" },
                    {
                      value: "local",
                      label: activeToolchain?.available
                        ? "Local binary"
                        : "Local (missing)",
                    },
                  ]}
                />
                {execMode === "local" && !activeToolchain?.available && (
                  <span className="aoc-run-config-hint is-warning">
                    {langCfg.profileLabel} isn&apos;t installed on this machine,{" "}
                    {usingBrowserExec
                      ? "so runs use Browser WASM."
                      : "so local runs will fail. Switch to Browser WASM."}
                  </span>
                )}
              </div>}

              {features.runEntrySelector && (
                <div className="aoc-run-config-field">
                  <label htmlFor="aoc-run-config-entry">Entry file</label>
                  <Select
                    id="aoc-run-config-entry"
                    aria-label="Run entry file"
                    title={activeEntryPath}
                    size="xs"
                    allowDeselect={false}
                    leftSection={
                      <Play size={14} className="aoc-run-select-icon" />
                    }
                    leftSectionWidth={24}
                    leftSectionPointerEvents="none"
                    value={activeEntryPath}
                    onChange={(v) => v && void handleSetEntryFile(v)}
                    comboboxProps={{ withinPortal: false }}
                    renderOption={({ option }) => (
                      <span className="aoc-run-select-option">
                        <Play size={14} className="aoc-run-select-icon" />
                        <span>{option.label}</span>
                      </span>
                    )}
                    data={
                      runnableEntries.length > 0
                        ? runnableEntries.map((p) => ({
                            value: p,
                            label: p,
                          }))
                        : [{ value: activeEntryPath, label: activeEntryPath }]
                    }
                  />
                </div>
              )}

              <div className="aoc-run-config-field">
                <label htmlFor="aoc-run-config-args">Program arguments</label>
                <TextInput
                  id="aoc-run-config-args"
                  aria-label="Program arguments"
                  placeholder="input.txt (default)"
                  value={argsInput}
                  onChange={(e) => setArgsInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" && !runBusy) {
                      e.preventDefault();
                      setRunConfigOpen(false);
                      void handleRunTerminal();
                    }
                  }}
                />
                <span className="aoc-run-config-hint">
                  A workspace file as the first argument is also piped to stdin.
                </span>
                {workspaceTextFiles.length > 0 && (
                  <div className="aoc-run-config-chips">
                    {workspaceTextFiles.map((file) => {
                      const isActiveChip =
                        file === "input.txt"
                          ? !argsInput.trim()
                          : argsInput.trim() === file;
                      return (
                        <button
                          key={file}
                          type="button"
                          title={file}
                          className={
                            "aoc-run-config-chip" +
                            (isActiveChip ? " active" : "")
                          }
                          onClick={() =>
                            setArgsInput(file === "input.txt" ? "" : file)
                          }
                        >
                          {file}
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>

              <div className="aoc-run-config-field">
                <label>Execution timeout</label>
                <SegmentedControl
                  aria-label="Execution timeout"
                  size="xs"
                  fullWidth
                  value={isCustomTimeout ? "custom" : String(timeoutMs)}
                  onChange={(v) => {
                    if (v === "custom") {
                      setCustomTimeoutOpen(true);
                      setTimeoutDraft(String(Math.round(timeoutMs / 1000)));
                      requestAnimationFrame(() => {
                        customTimeoutInputRef.current?.focus();
                        customTimeoutInputRef.current?.select();
                      });
                      return;
                    }
                    setCustomTimeoutOpen(false);
                    persistTimeoutMs(Number(v || 15_000));
                  }}
                  data={[
                    ...IDE_TIMEOUT_OPTIONS.map((ms) => ({
                      value: String(ms),
                      label: `${ms / 1000}s`,
                    })),
                    { value: "custom", label: "Custom" },
                  ]}
                />
                {isCustomTimeout && (
                  <div className="wb-run-config-custom-timeout">
                    <input
                      ref={customTimeoutInputRef}
                      id="aoc-run-config-custom-timeout"
                      type="number"
                      min={IDE_TIMEOUT_MIN_MS / 1000}
                      max={IDE_TIMEOUT_MAX_MS / 1000}
                      step={1}
                      inputMode="numeric"
                      aria-label="Custom execution timeout in seconds"
                      className="wb-ext-input wb-run-config-timeout-input"
                      value={timeoutDraft}
                      onChange={(e) => {
                        const nextVal = e.target.value;
                        setTimeoutDraft(nextVal);
                        if (nextVal.trim() === "") return;
                        const parsed = Number(nextVal);
                        if (
                          Number.isInteger(parsed) &&
                          parsed >= IDE_TIMEOUT_MIN_MS / 1000 &&
                          parsed <= IDE_TIMEOUT_MAX_MS / 1000
                        ) {
                          persistTimeoutMs(parsed * 1000);
                        }
                      }}
                      onBlur={commitCustomTimeoutDraft}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          commitCustomTimeoutDraft();
                          if (!runBusy) {
                            setRunConfigOpen(false);
                            void handleRunTerminal();
                          }
                        }
                      }}
                    />
                    <span className="wb-run-config-hint">
                      seconds (1 to 300)
                    </span>
                  </div>
                )}
              </div>

              {language === "cpp" && (
                <div className="aoc-run-config-field">
                  <label>Compiler optimization</label>
                  <SegmentedControl
                    aria-label="C++ optimization level"
                    size="xs"
                    fullWidth
                    value={cppOpt}
                    onChange={(v) => setCppOpt(v as "O2" | "O0")}
                    data={[
                      { value: "O2", label: "-O2 (Fast)" },
                      { value: "O0", label: "-O0 (Debug)" },
                    ]}
                  />
                </div>
              )}

              <div className="aoc-run-config-footer">
                <Button
                  className="text-button"
                  disabled={!hasCustomRunConfig}
                  onClick={() => {
                    setArgsInput("");
                    setCustomTimeoutOpen(false);
                    persistTimeoutMs(15_000);
                    setExecMode("browser");
                    setCppOpt("O2");
                  }}
                >
                  Reset defaults
                </Button>
                <Button
                  className={runBusy ? "button secondary compact stop-agent" : "button primary compact"}
                  onClick={() => {
                    setRunConfigOpen(false);
                    if (runBusy) void handleStopRun();
                    else void handleRunTerminal();
                  }}
                >
                  {runBusy ? (
                    <>
                      <Square size={14} fill="currentColor" /> Stop
                    </>
                  ) : (
                    <>
                      <Play size={14} /> Run
                    </>
                  )}
                </Button>
              </div>
            </Popover.Dropdown>
          </Popover>
        </div>
      }
    />
  );

  const centerEditor = (
    <EditorSurface
      multiFileTabs={features.multiFileTabs}
      singleFileLabel={activeFile}
      openTabs={activeTabs}
      activeFile={activeTabs.length > 0 ? activeFile : undefined}
      activeEntryPath={activeEntryPath}
      onSelectTab={openFile}
      onCloseTab={closeTab}
      emptyShortcuts={[
        {
          id: "open-starter",
          label: `Open ${
            (activeProject.files[activeEntryPath] !== undefined
              ? activeEntryPath
              : activeProject.files[starterPath] !== undefined
                ? starterPath
                : Object.keys(activeProject.files)[0] ?? starterPath
            )
              .split("/")
              .pop() ?? starterFileName
          }`,
          icon: <FileTypeIcon filePath={starterPath} size={14} />,
          onSelect: () =>
            openFile(
              activeProject.files[activeEntryPath] !== undefined
                ? activeEntryPath
                : activeProject.files[starterPath] !== undefined
                  ? starterPath
                  : Object.keys(activeProject.files)[0] ?? starterPath,
            ),
        },
        {
          id: "browse-files",
          label: "Browse project files",
          icon: <FolderTree size={14} />,
          onSelect: () => layoutController.openWindow("files"),
        },
        {
          id: "ask-cue",
          label: "Ask Cue",
          icon: <Send size={14} />,
          onSelect: () => layoutController.openWindow("help"),
        },
      ]}
      headerControls={
        activeTabs.length > 0 ? (
          <div className="aoc-editor-controls">
          <ConfirmButton
            key={`${day.day}-${language}-${activeFile}`}
            label={`Reset ${starterFileName}`}
            confirmLabel="Confirm reset"
            icon={<RotateCcw size={14} />}
            disabled={
              activeProject.files[defaultEntryPath(language, day.day)] ===
              starters[language]
            }
            title={`Restore ${starterPath} to the Day ${day.day} starter code. Other files are kept.`}
            onConfirm={async () => {
              const res = await api("/api/aoc", {
                action: "fs-reset-day",
                day: day.day,
                language,
                ...(visitIdRef.current
                  ? { sessionId: visitIdRef.current }
                  : {}),
              });
              applyServerDay(res.day);
              const resetPath = defaultEntryPath(language, day.day);
              setProjects((prev) => ({
                ...prev,
                [language]: mergeClientAocInput(
                  (res.project as AocProjectSnapshot | undefined) ?? {
                    ...prev[language],
                    files: { [resetPath]: res.day.sources[language] },
                  },
                  filesystemProjects,
                  dayRef.current.puzzleInput,
                ),
              }));
              setEntryFiles((prev) => ({ ...prev, [language]: resetPath }));
              openFile(resetPath);
              setWorkspaceRevision((r) => r + 1);
            }}
          />
          </div>
        ) : undefined
      }
      editor={
        <CodeEditor
          key={`${day.day}-${language}`}
          value={currentSource}
          language={language}
          filePath={activeFile}
          workspaceFiles={lspWorkspaceFiles}
          workspaceRevision={workspaceRevision}
          monacoLanguage={editorLang.monacoLanguage}
          disableLsp={!editorLang.supportsLsp}
          onEdit={(val) => {
            const editingPath = activeFile;
            if (!filesystemProjects && editingPath === "input.txt") {
              setProjects(
                (prev) =>
                  Object.fromEntries(
                    ALL_LANGUAGE_IDS.map((id) => [
                      id,
                      {
                        ...prev[id],
                        files: { ...prev[id].files, "input.txt": val },
                      },
                    ]),
                  ) as unknown as Record<LanguageId, AocProjectSnapshot>,
              );
              const nextDay = { ...dayRef.current, puzzleInput: val };
              dayRef.current = nextDay;
              setDay(nextDay);
            } else {
              setProjects((prev) => ({
                ...prev,
                [language]: {
                  ...prev[language],
                  files: {
                    ...prev[language].files,
                    [editingPath]: val,
                  },
                },
              }));
            }
            setWorkspaceRevision((r) => r + 1);
            scheduleCodeSave(language, editingPath, val, activePart);
          }}
          onContextChange={chatEditor.onChange}
          onAskHelp={(ctx) => {
            chatEditor.requestHelp(ctx);
            layoutController.openWindow("help");
          }}
          onRunFile={
            editorLang.supportsLsp
              ? (target) => {
                  void handleRunFromGutter(target);
                }
              : undefined
          }
          runBusy={runBusy}
          diagnosticsRetry={diagnosticsRetry}
          onDiagnostics={(count, status, detail) => {
            setDiagnosticErrors(count);
            setDiagnosticStatus(status);
            setDiagnosticDetail(detail ?? "");
          }}
        />
      }
      saveStatus={saveState}
      diagnosticErrors={diagnosticErrors}
      diagnosticStatus={diagnosticStatus}
      diagnosticDetail={diagnosticDetail}
      retryLabel={
        /unavailable/i.test(diagnosticStatus)
          ? `Retry ${langCfg.shortLabel} checks`
          : undefined
      }
      onRetryDiagnostics={() => setDiagnosticsRetry((v) => v + 1)}
      statusMeta={
        activeTabs.length > 0
          ? `${activeFile} · Part ${activePart} · ${formatFileLanguageLabel(editorLang.monacoLanguage)} · ${effectiveEditorPrefs.tabSize} spaces`
          : `No open files · Part ${activePart} · ${langCfg.badge}`
      }
    />
  );

  const windows: WorkbenchWindowDef[] = [
    {
      id: "puzzle",
      title: "Puzzle",
      icon: <BookOpen size={14} />,
      defaultZone: "left",
      headerActions: (
        <Button
          className="button ghost compact aoc-pane-action"
          disabled={fetchingDay}
          onClick={() => void handleRefreshDay()}
          title="Refresh puzzle HTML from adventofcode.com"
        >
          <RefreshCw size={14} className={fetchingDay ? "spin" : undefined} />{" "}
          Refresh
        </Button>
      ),
      render: () => (
        <div className="problem-description aoc-description" data-report-redact="block">
          {connection.kind === "signed-out" && (
            <div className="inline-notice">
              <span>
                Sign in to Advent of Code for your personal input and answer
                submissions.
              </span>
              <Button
                className="button secondary compact"
                onClick={onSyncBridgeAction}
              >
                Sign in to AoC <ArrowUpRight size={14} />
              </Button>
            </div>
          )}
          {fetchingDay && !part1HtmlSafe && (
            <EmptyState icon={<LoaderCircle className="spin" size={16} />}>
              Loading puzzle from adventofcode.com…
            </EmptyState>
          )}
          {part1HtmlSafe && (
            <div dangerouslySetInnerHTML={{ __html: part1HtmlSafe }} />
          )}
          {day.solvedAnswers.part1 && (
            <p className="aoc-solved-pill">
              <CheckCircle2 size={14} /> Your Part 1 answer was{" "}
              <code>{day.solvedAnswers.part1}</code>
            </p>
          )}
          {part2HtmlSafe ? (
            <div className="aoc-part2-block">
              <div dangerouslySetInnerHTML={{ __html: part2HtmlSafe }} />
              {day.solvedAnswers.part2 && (
                <p className="aoc-solved-pill">
                  <CheckCircle2 size={14} /> Your Part 2 answer was{" "}
                  <code>{day.solvedAnswers.part2}</code>
                </p>
              )}
            </div>
          ) : (
            part1HtmlSafe && (
              <div className="aoc-part2-locked">
                <Lock size={16} />
                <span>
                  Part 2 unlocks after submitting the right Part 1 answer.
                </span>
              </div>
            )
          )}
        </div>
      ),
    },
    {
      id: "files",
      title: "Files",
      icon: <FolderTree size={14} />,
      defaultZone: "left",
      disabled: !features.fileExplorer,
      render: () => (
        <AocFileTree
          project={activeProject}
          activeFile={activeTabs.length > 0 ? activeFile : undefined}
          activeEntryPath={activeEntryPath}
          runnableSet={runnableSet}
          currentDay={day.day}
          diskBacked={filesystemProjects}
          onSelectFile={openFile}
          onSetEntryFile={(p) => void handleSetEntryFile(p)}
          onCreateFile={handleCreateFile}
          onCreateFolder={handleCreateFolder}
          onRenamePath={handleRenamePath}
          onDeletePath={handleDeletePath}
          onFetchInput={() => void handleFetchPuzzleInput()}
          fetchingInput={fetchingInput}
          canFetchInput={connection.kind === "ready"}
          onRefreshFiles={() => void handleRefreshFiles()}
        />
      ),
    },
    {
      id: "terminal",
      title: "Terminal",
      icon: <Terminal size={14} />,
      defaultZone: "bottom",
      badge: day.runs.length > 0 ? day.runs.length : undefined,
      disabled: !features.terminal,
      render: () => (
        <div data-report-redact="block">
          <TerminalPane
            busy={runBusy}
            liveRun={terminalLive}
            runs={day.runs.map((r) => ({
              ...r,
              // Time first so the 220px selector never clips it; the entry file's
              // extension already names the language.
              label: `${new Date(r.ranAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${r.entryPath ? r.entryPath.split("/").pop() : `${r.targetLabel} (${languageConfig(r.language).shortLabel})`}`,
            }))}
            selectedRunId={selectedRunId}
            cleared={terminalCleared}
            compileLabel={`Compiling ${langCfg.shortLabel}…`}
            readyTitle={`$ Ready in ${activeProject.rootDir}`}
            readyHint={
              <>
                Click Run to execute {activeEntryPath}. Reads{" "}
                {argsInput.trim()
                  ? (parseShellArgs(argsInput)[0] ?? "input.txt")
                  : "input.txt"}{" "}
                by default.
              </>
            }
            // Run lives once, in the toolbar beside its run configuration; Stop still shows here.
            showRun={false}
            onRun={() => void handleRunTerminal()}
            onStop={() => void handleStopRun()}
            onClear={() => setTerminalCleared(true)}
            onSelectRun={setSelectedRunId}
          />
        </div>
      ),
    },
    {
      id: "submissions",
      title: "Submissions",
      icon: <Send size={14} />,
      defaultZone: "bottom",
      badge: day.submissions.length > 0 ? day.submissions.length : undefined,
      render: () => (
        <div className="aoc-submissions-pane">
          <div className="aoc-submit-bar">
            {!terminalCleared &&
              selectedRun?.status === "ok" &&
              selectedRun.answer && (
                <button
                  type="button"
                  className="aoc-use-last-line"
                  onClick={() => setCustomAnswer(selectedRun.answer ?? "")}
                >
                  Use last line:{" "}
                  <code>
                    {selectedRun.answer.length > 48
                      ? `${selectedRun.answer.slice(0, 48)}…`
                      : selectedRun.answer}
                  </code>
                </button>
              )}
            <div className="aoc-submit-inputs">
              <TextInput
                aria-label={`Submit Part ${activePart} answer`}
                placeholder={`Enter Part ${activePart} answer to submit to adventofcode.com…`}
                value={customAnswer}
                onChange={(e) => setCustomAnswer(e.target.value)}
                onKeyDown={(e) => {
                  if (
                    e.key === "Enter" &&
                    !submitBusy &&
                    connection.kind === "ready" &&
                    guardrails.canSubmit
                  ) {
                    e.preventDefault();
                    void handleSubmitAnswer(activeAnswerCandidate);
                  }
                }}
              />
              <Button
                className="button secondary"
                disabled={
                  submitBusy ||
                  connection.kind !== "ready" ||
                  !guardrails.canSubmit
                }
                onClick={() => void handleSubmitAnswer(activeAnswerCandidate)}
              >
                <Send size={14} />
                {submitBusy ? "Submitting…" : `Submit Part ${activePart}`}
              </Button>
            </div>
            {(guardrails.blockReason ||
              guardrails.minExclusive !== undefined ||
              guardrails.maxExclusive !== undefined) && (
              <p className="small aoc-guardrail-note">
                {guardrails.blockReason && (
                  <span className="error-text">{guardrails.blockReason} </span>
                )}
                {guardrails.minExclusive !== undefined && (
                  <span>Known &gt; {guardrails.minExclusive} </span>
                )}
                {guardrails.maxExclusive !== undefined && (
                  <span>Known &lt; {guardrails.maxExclusive}</span>
                )}
              </p>
            )}
          </div>
          {day.submissions.length === 0 ? (
            <EmptyState
              variant="results"
              title={`No submissions yet for Day ${day.day}.`}
              description="Answers submitted to adventofcode.com (and too-low / too-high hints) are tracked here."
            />
          ) : (
            <div className="aoc-submissions-list">
              {[...day.submissions].reverse().map((s) => (
                <div key={s.id} className="aoc-submission-row">
                  <div className="aoc-submission-head">
                    <span className="aoc-submission-part">Part {s.part}</span>
                    <code>{s.answer}</code>
                    <span className={verdictBadgeClass(s.verdict)}>
                      {verdictLabel(s.verdict)}
                    </span>
                    <span className="small">
                      {new Date(s.submittedAt).toLocaleTimeString([], {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>
                  </div>
                  {s.message && <p className="small">{s.message}</p>}
                </div>
              ))}
            </div>
          )}
        </div>
      ),
    },
    {
      id: "help",
      title: langCfg.helpLabel,
      icon: <BookMarked size={14} />,
      defaultZone: "right",
      defaultCollapsed: true,
      disabled: !features.helpChat,
      render: ({ close }) => (
        <AocHelpChat
          day={day.day}
          language={language}
          problemSnapshot={{
            title: day.title,
            ...(day.part1Html ? { part1Html: day.part1Html } : {}),
            ...(day.part2Html ? { part2Html: day.part2Html } : {}),
            ...(day.examples?.length ? { examples: day.examples } : {}),
          }}
          open={layoutController.isWindowOpen("help")}
          entries={day.help}
          onChange={(help) => setDay((prev) => ({ ...prev, help }))}
          onClose={close}
          editor={chatEditor}
          embedded
          part={activePart}
          activeFile={activeFile}
          entryPath={activeEntryPath}
          sessionId={sessionId || undefined}
        />
      ),
    },
  ];

  return (
    <WorkbenchShell
      className="aoc-workbench"
      toolbar={toolbar}
      center={centerEditor}
      windows={windows}
      features={features}
      layoutController={layoutController}
      splitStorageKeys={{
        left: "c2c-aoc-problem-width",
        right: "c2c-aoc-help-width",
        bottom: "c2c-aoc-editor-height",
      }}
      splitInitials={{ left: 38, right: 74, bottom: 62 }}
    />
  );
}
