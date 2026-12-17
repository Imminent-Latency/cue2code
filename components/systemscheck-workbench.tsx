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
import SystemsCheckHelpChat from "./systemscheck-help";
import AocFileTree from "./aoc-file-tree";
import { api, apiKeepalive, bridge } from "@/lib/browser";
import {
  cacheSystemsCheckMission,
  hydrateSystemsCheckMissionFromCache,
  preserveHydratedSystemsCheckMission,
} from "@/lib/client-problem-cache";
import type { SystemsCheckConnection } from "@/lib/systemscheck-bridge";
import {
  defaultEntryPath,
  editorLanguageForPath,
  listRunnableEntries,
  parseShellArgs,
} from "@/lib/aoc-project";
import type { AocRunResult, AocToolchainStatus } from "@/lib/aoc-types";
import {
  missionFolderName,
  SYSTEMSCHECK_ORIGIN,
  type SystemsCheckMissionRecord,
  type SystemsCheckPart,
  type SystemsCheckProjectSnapshot,
  type SystemsCheckSubmission,
} from "@/lib/systemscheck-types";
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

function sanitizeSystemsCheckHtml(html: string): string {
  if (!html || typeof window === "undefined") return "";
  const clean = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      "article",
      "h1",
      "h2",
      "h3",
      "h4",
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
      "hr",
      "blockquote",
      "table",
      "thead",
      "tbody",
      "tfoot",
      "tr",
      "th",
      "td",
      "img",
    ],
    ALLOWED_ATTR: ["href", "src", "alt", "title", "class", "target", "rel"],
  });
  const doc = new DOMParser().parseFromString(clean, "text/html");
  for (const a of doc.body.querySelectorAll("a")) {
    const href = a.getAttribute("href") || "";
    if (href.startsWith("/")) {
      a.setAttribute("href", `${SYSTEMSCHECK_ORIGIN}${href}`);
    }
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
  }
  for (const img of doc.body.querySelectorAll("img")) {
    const src = img.getAttribute("src") || "";
    if (src.startsWith("/")) {
      img.setAttribute("src", `${SYSTEMSCHECK_ORIGIN}${src}`);
    }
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
      return "Accepted";
    case "already-solved":
      return "Already solved";
    case "wrong":
      return "Incorrect";
    case "rate-limited":
      return "Cooldown";
    case "signed-out":
      return "Signed out";
    default:
      return verdict;
  }
}

function resolveEntryForMission(
  missionNum: number,
  lang: LanguageId,
  project: SystemsCheckProjectSnapshot,
  missionRecord?: SystemsCheckMissionRecord,
): string {
  if (!project?.files) return defaultEntryPath(lang, missionNum);
  const saved = missionRecord?.entryFiles?.[lang];
  if (saved && project.files[saved] !== undefined) return saved;
  const fallback = defaultEntryPath(lang, missionNum);
  if (project.files[fallback] !== undefined) return fallback;
  const runnables = listRunnableEntries(lang, project.files, missionNum);
  if (runnables.length > 0) return runnables[0];
  const firstFile = Object.keys(project.files)[0];
  return firstFile ?? fallback;
}

function buildEntryRecord(
  missionNum: number,
  projects: Record<LanguageId, SystemsCheckProjectSnapshot>,
  missionRecord?: SystemsCheckMissionRecord,
): Record<LanguageId, string> {
  return Object.fromEntries(
    ALL_LANGUAGE_IDS.map((id) => [
      id,
      resolveEntryForMission(missionNum, id, projects[id], missionRecord),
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
  const out: Record<string, string> = {};
  for (const [p, content] of Object.entries(files)) {
    const lower = p.toLowerCase();
    if (language === "java" && lower.endsWith(".java")) {
      out[p] = content;
    } else if (
      language === "cpp" &&
      /\.(cpp|cc|cxx|hpp|hh|hxx|h)$/i.test(lower)
    ) {
      out[p] = content;
    } else if (language === "python" && /\.(py|pyi)$/i.test(lower)) {
      out[p] = content;
    } else if (
      language === "javascript" &&
      /\.(js|mjs|cjs|jsx)$/i.test(lower)
    ) {
      out[p] = content;
    } else if (
      language === "typescript" &&
      /\.(ts|mts|cts|tsx)$/i.test(lower)
    ) {
      out[p] = content;
    } else if (language === "rust" && lower.endsWith(".rs")) {
      out[p] = content;
    } else if (language === "csharp" && lower.endsWith(".cs")) {
      out[p] = content;
    }
  }
  return out;
}

function mergeClientScInput(
  project: SystemsCheckProjectSnapshot,
  filesystemProjects: boolean,
  puzzleInput?: string,
): SystemsCheckProjectSnapshot {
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

function computeScGuardrails(
  submissions: SystemsCheckSubmission[],
  part: number,
  candidate: string,
  targetPart?: SystemsCheckPart,
): { canSubmit: boolean; blockReason?: string } {
  const trimmed = candidate.trim();
  if (targetPart?.locked) {
    return { canSubmit: false, blockReason: "Solve the previous part to unlock this part." };
  }
  if (!trimmed) {
    return { canSubmit: false };
  }
  if (/[\r\n]/.test(trimmed)) {
    return { canSubmit: false, blockReason: "Answer must be a single line." };
  }
  if (trimmed.length > 500) {
    return { canSubmit: false, blockReason: "Answer exceeds 500 characters." };
  }
  if (targetPart?.solved || (targetPart?.solvedAnswer && targetPart.solvedAnswer === trimmed)) {
    return { canSubmit: false, blockReason: `Part ${part} is already solved.` };
  }
  const partSubs = submissions.filter((s) => s.part === part);
  if (partSubs.some((s) => s.verdict === "wrong" && s.answer === trimmed)) {
    return { canSubmit: false, blockReason: "You already transmitted this incorrect answer." };
  }
  const lastRateLimit = [...partSubs]
    .reverse()
    .find((s) => s.verdict === "rate-limited" && s.waitSeconds);
  if (lastRateLimit?.waitSeconds) {
    const waitUntil = lastRateLimit.submittedAt + lastRateLimit.waitSeconds * 1000;
    const remainSec = Math.ceil((waitUntil - Date.now()) / 1000);
    if (remainSec > 0) {
      return {
        canSubmit: false,
        blockReason: `Cooldown active (${remainSec}s remaining).`,
      };
    }
  }
  return { canSubmit: true };
}

type SystemsCheckWorkbenchProps = {
  initialMission: SystemsCheckMissionRecord;
  starters: Record<LanguageId, string>;
  initialProjects: Record<LanguageId, SystemsCheckProjectSnapshot>;
  filesystemProjects: boolean;
  connection: SystemsCheckConnection;
  toolchain?: AocToolchainStatus;
  onBack: () => void;
  onSyncBridgeAction: () => void;
  onRefreshToolchain: () => void;
  onMissionUpdated: (mission: SystemsCheckMissionRecord) => void;
  onLanguageChange?: (language: LanguageId) => void;
};

export default function SystemsCheckWorkbench({
  initialMission,
  starters,
  initialProjects,
  filesystemProjects,
  connection,
  toolchain,
  onBack,
  onSyncBridgeAction,
  onRefreshToolchain,
  onMissionUpdated,
  onLanguageChange,
}: SystemsCheckWorkbenchProps) {
  const [mission, setMission] = useState<SystemsCheckMissionRecord>(initialMission);
  const missionRef = useRef<SystemsCheckMissionRecord>(initialMission);
  const applyServerMission = useCallback(
    (incoming: SystemsCheckMissionRecord, options?: { replaceExamples?: boolean }) => {
      const merged = preserveHydratedSystemsCheckMission(
        incoming,
        missionRef.current,
        options,
      );
      missionRef.current = merged;
      setMission(merged);
      onMissionUpdated(merged);
    },
    [onMissionUpdated],
  );
  const [language, setLanguage] = useState<LanguageId>(
    initialMission.activeLanguage ?? "java",
  );
  const [activePart, setActivePart] = useState<number>(
    initialMission.activePart ?? 1,
  );
  const [projects, setProjects] = useState<
    Record<LanguageId, SystemsCheckProjectSnapshot>
  >(
    () =>
      Object.fromEntries(
        ALL_LANGUAGE_IDS.map((id) => [
          id,
          mergeClientScInput(
            initialProjects[id],
            filesystemProjects,
            initialMission.puzzleInput,
          ),
        ]),
      ) as Record<LanguageId, SystemsCheckProjectSnapshot>,
  );
  const [entryFiles, setEntryFiles] = useState<Record<LanguageId, string>>(() =>
    buildEntryRecord(initialMission.mission, initialProjects, initialMission),
  );
  const [activeFiles, setActiveFiles] = useState<Record<LanguageId, string>>(() =>
    buildEntryRecord(initialMission.mission, initialProjects, initialMission),
  );
  const [openTabs, setOpenTabs] = useState<Record<LanguageId, string[]>>(() =>
    buildTabsRecord(
      buildEntryRecord(initialMission.mission, initialProjects, initialMission),
    ),
  );
  const [execMode, setExecMode] = useState<"browser" | "local">("browser");
  const browserAbortRef = useRef<AbortController | null>(null);
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [saveState, setSaveState] = useState("Saved");
  const features = useMemo(() => resolveWorkbenchFeatures("aoc"), []);
  const layoutController = useWorkbenchLayout({
    storageKey: "cue2code-wb-layout-v1:systemscheck",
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
  const [fetchingMission, setFetchingMission] = useState(false);
  const [fetchingInput, setFetchingInput] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string>();
  const [submitBusy, setSubmitBusy] = useState(false);
  const [customAnswer, setCustomAnswer] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string>(
    initialMission.runs.at(-1)?.id ?? "",
  );
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const [diagnosticStatus, setDiagnosticStatus] = useState("Checking…");
  const [diagnosticErrors, setDiagnosticErrors] = useState(0);
  const [diagnosticDetail, setDiagnosticDetail] = useState("");
  const [diagnosticsRetry, setDiagnosticsRetry] = useState(0);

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
      : resolveEntryForMission(mission.mission, language, activeProject, mission);
  const activeFile =
    activeProject.files[activeFiles[language]] !== undefined
      ? activeFiles[language]
      : activeEntryPath;
  const currentSource = activeProject.files[activeFile] ?? "";
  useRegisterReportContext("sc-workbench", () => ({
    view: "systemscheck-mission",
    scMission: mission.mission,
    problemTitle: `Mission ${mission.mission}: ${mission.title}`,
    codeSnapshot: {
      source: currentSource,
      language,
      filePath: activeFile,
    },
  }));

  const runnableEntries = useMemo(
    () => listRunnableEntries(language, activeProject.files, mission.mission),
    [language, activeProject.files, mission.mission],
  );
  const runnableSet = useMemo(() => new Set(runnableEntries), [runnableEntries]);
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
    mission: initialMission.mission,
    language,
    filePath: activeFile,
    entryPath: activeEntryPath,
    source: currentSource,
    part: activePart,
  });

  const langCfg = languageConfig(language);
  const chatEditor = useEditorChat(currentSource, language);

  latestFileRef.current = {
    mission: mission.mission,
    language,
    filePath: activeFile,
    entryPath: activeEntryPath,
    source: currentSource,
    part: activePart,
  };

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem("c2c-sc-timeout-ms");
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
      window.localStorage.setItem("c2c-sc-timeout-ms", String(clamped));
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
    missionRef.current = initialMission;
    setMission(initialMission);
    const nextLang = initialMission.activeLanguage ?? "java";
    setLanguage(nextLang);
    setActivePart(initialMission.activePart ?? 1);
    setProjects(
      Object.fromEntries(
        ALL_LANGUAGE_IDS.map((id) => [
          id,
          mergeClientScInput(
            initialProjects[id],
            filesystemProjects,
            initialMission.puzzleInput,
          ),
        ]),
      ) as Record<LanguageId, SystemsCheckProjectSnapshot>,
    );
    const nextEntries = buildEntryRecord(
      initialMission.mission,
      initialProjects,
      initialMission,
    );
    setEntryFiles(nextEntries);
    setActiveFiles(nextEntries);
    setOpenTabs(buildTabsRecord(nextEntries));
    setWorkspaceRevision((r) => r + 1);
    setTerminalCleared(false);
    setTerminalLive(null);
    setSelectedRunId((prev) =>
      initialMission.runs.some((r) => r.id === prev)
        ? prev
        : (initialMission.runs.at(-1)?.id ?? ""),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialMission.mission]);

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
      targetMission = latestFileRef.current.mission,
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
          await cacheSystemsCheckMission(targetMission, {
            puzzleInput: targetSrc,
          }).catch(() => {});
        }
        const res = await api("/api/systemscheck", {
          mission: targetMission,
          language: targetLang,
          activePart: targetPart,
          action: "fs-write",
          path: targetPath,
          content: targetSrc,
        });
        if (res.mission) {
          applyServerMission(res.mission);
        }
        setSaveState("Saved");
      } catch (e) {
        setSaveState("Save failed");
        setError(errorText(e));
      }
    },
    [applyServerMission, filesystemProjects],
  );

  useEffect(() => {
    return () => {
      clearTimeout(saveTimerRef.current);
    };
  }, []);

  useEffect(() => {
    const targetMission = mission.mission;
    const visitId = crypto.randomUUID();
    const now = Date.now();
    visitIdRef.current = visitId;
    openedAtRef.current = now;
    activeMsRef.current = 0;
    visibleSinceRef.current =
      typeof document !== "undefined" && document.visibilityState === "hidden"
        ? null
        : now;
    openedSentRef.current = false;
    leaveSentRef.current = false;

    const getPendingUnsavedFile = () => {
      if (!saveTimerRef.current) return undefined;
      const latest = latestFileRef.current;
      if (!latest.filePath) return undefined;
      if (!filesystemProjects && latest.filePath === "input.txt") {
        return undefined;
      }
      if (latest.source.length > 48_000) return undefined;
      return { path: latest.filePath, content: latest.source };
    };

    const sendLeave = (reason: "switch-mission" | "unmount" | "pagehide") => {
      if (!openedSentRef.current || leaveSentRef.current) return;
      leaveSentRef.current = true;
      const t = Date.now();
      if (visibleSinceRef.current !== null) {
        activeMsRef.current += Math.max(0, t - visibleSinceRef.current);
        visibleSinceRef.current = null;
      }
      const latest = latestFileRef.current;
      const unsaved = getPendingUnsavedFile();
      apiKeepalive("/api/systemscheck/activity", {
        action: "session-leave",
        visitId,
        mission: targetMission,
        language: latest.language,
        part: latest.part,
        activeFile: latest.filePath,
        entryPath: latest.entryPath,
        elapsedMs: Math.max(0, t - openedAtRef.current),
        activeMs: activeMsRef.current,
        reason,
        diagnosticErrors: diagnosticErrorsRef.current,
        leftAt: t,
        ...(unsaved ? { unsavedFile: unsaved } : {}),
      });
    };

    const openTimer = window.setTimeout(() => {
      if (leaveSentRef.current || visitIdRef.current !== visitId) return;
      openedSentRef.current = true;
      const latest = latestFileRef.current;
      void api("/api/systemscheck/activity", {
        action: "session-open",
        visitId,
        mission: targetMission,
        language: latest.language,
        part: latest.part,
        activeFile: latest.filePath,
        entryPath: latest.entryPath,
        openedAt: openedAtRef.current,
      }).catch(() => {});
    }, 100);

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        const t = Date.now();
        if (visibleSinceRef.current !== null) {
          activeMsRef.current += Math.max(0, t - visibleSinceRef.current);
          visibleSinceRef.current = null;
        }
        if (openedSentRef.current && !leaveSentRef.current) {
          const latest = latestFileRef.current;
          const unsaved = getPendingUnsavedFile();
          apiKeepalive("/api/systemscheck/activity", {
            action: "session-pause",
            visitId,
            mission: targetMission,
            language: latest.language,
            part: latest.part,
            activeFile: latest.filePath,
            entryPath: latest.entryPath,
            activeMs: activeMsRef.current,
            diagnosticErrors: diagnosticErrorsRef.current,
            at: t,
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission.mission]);

  const scheduleCodeSave = (
    nextLang: LanguageId,
    nextPath: string,
    nextSrc: string,
    nextPart: number,
  ) => {
    clearTimeout(saveTimerRef.current);
    setSaveState("Unsaved edits…");
    saveTimerRef.current = setTimeout(() => {
      void flushCodeSave(mission.mission, nextLang, nextSrc, nextPart, nextPath);
    }, 500);
  };

  const applyFetchedMissionPayload = useCallback(
    async (fetched: any) => {
      await cacheSystemsCheckMission(mission.mission, {
        title: fetched.title,
        parts: fetched.parts,
        examples: fetched.examples,
      }).catch(() => {});
      const res = await api("/api/systemscheck", {
        action: "save-mission",
        payload: {
          mission: mission.mission,
          title: fetched.title,
          publishedDate: fetched.publishedDate,
          parts: (fetched.parts ?? []).map((p: SystemsCheckPart) => ({
            part: p.part,
            html: p.html,
            statText: p.statText,
            locked: Boolean(p.locked),
            lockedMessage: p.lockedMessage,
            solved: Boolean(p.solved),
            solvedAnswer: p.solvedAnswer,
            hasSubmitForm: Boolean(p.hasSubmitForm),
          })),
          hasInputLink: Boolean(fetched.hasInputLink),
          examples: fetched.examples,
          fetchedAt: fetched.fetchedAt,
        },
      });
      const merged = await hydrateSystemsCheckMissionFromCache({
        ...res.mission,
        parts: fetched.parts ?? res.mission.parts,
        ...(fetched.examples?.length
          ? {
              examples: [
                ...res.mission.examples,
                ...fetched.examples.filter(
                  (ex: { input: string }) =>
                    !res.mission.examples.some(
                      (existing: { input: string }) => existing.input === ex.input,
                    ),
                ),
              ],
            }
          : {}),
      });
      missionRef.current = merged;
      setMission(merged);
      onMissionUpdated(merged);
      return merged;
    },
    [mission.mission, onMissionUpdated],
  );

  const handleRefreshMission = useCallback(async () => {
    setFetchingMission(true);
    setError("");
    try {
      const fetched = await bridge("scMission", { mission: mission.mission });
      await applyFetchedMissionPayload(fetched);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFetchingMission(false);
    }
  }, [mission.mission, applyFetchedMissionPayload]);

  const hasAnyPartHtml = mission.parts.some((p) => Boolean(p.html));
  useEffect(() => {
    if (!hasAnyPartHtml && !fetchingMission) {
      void handleRefreshMission();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission.mission]);

  const handleFetchPuzzleInput = useCallback(async () => {
    setFetchingInput(true);
    setError("");
    setNotice("");
    try {
      const data = await bridge("scInput", { mission: mission.mission });
      await cacheSystemsCheckMission(mission.mission, {
        puzzleInput: data.input,
      }).catch(() => {});
      const res = await api("/api/systemscheck", {
        action: "save-input",
        mission: mission.mission,
        input: data.input,
        source: "bridge",
      });
      const hydrated = await hydrateSystemsCheckMissionFromCache({
        ...res.mission,
        puzzleInput: data.input,
      });
      missionRef.current = hydrated;
      setMission(hydrated);
      onMissionUpdated(hydrated);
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
          ) as unknown as Record<LanguageId, SystemsCheckProjectSnapshot>,
        );
      }
      setWorkspaceRevision((r) => r + 1);
      setNotice("Synced personal mission input to input.txt.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFetchingInput(false);
    }
  }, [mission.mission, onMissionUpdated, filesystemProjects]);

  useEffect(() => {
    if (
      connection.kind === "ready" &&
      !mission.puzzleInput &&
      !fetchingInput
    ) {
      void handleFetchPuzzleInput();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission.mission, connection.kind]);

  const handleRefreshFiles = async () => {
    try {
      const data = await api(`/api/systemscheck/mission/${mission.mission}`);
      let nextInput = missionRef.current.puzzleInput;
      if (data.mission) {
        const hydrated = await hydrateSystemsCheckMissionFromCache(data.mission);
        nextInput = hydrated.puzzleInput;
        missionRef.current = hydrated;
        setMission(hydrated);
        onMissionUpdated(hydrated);
      }
      if (data.projects) {
        setProjects(
          Object.fromEntries(
            ALL_LANGUAGE_IDS.map((id) => [
              id,
              mergeClientScInput(
                data.projects[id],
                filesystemProjects,
                nextInput,
              ),
            ]),
          ) as Record<LanguageId, SystemsCheckProjectSnapshot>,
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
        mission.mission,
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
      !filesystemProjects ||
      execMode === "browser" ||
      !toolchain?.[language]?.available;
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
          mission.puzzleInput ||
          "";
        const targetCode = activeProject.files[targetEntryPath] ?? currentSource;
        const wasmRes = await runInBrowser({
          language,
          code: targetCode,
          entryPath: targetEntryPath,
          files:
            mission.puzzleInput !== undefined &&
            activeProject.files["input.txt"] === undefined
              ? { ...activeProject.files, "input.txt": mission.puzzleInput }
              : activeProject.files,
          stdin: stdinText,
          args: parsedArgs,
          timeoutMs,
          optimization: cppOpt,
          signal: controller.signal,
        });
        if (
          filesystemProjects &&
          language === "rust" &&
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
          setMission((prev) => {
            const next = { ...prev, runs: [...prev.runs, stoppedRun] };
            onMissionUpdated(next);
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
          setMission((prev) => {
            const next = { ...prev, runs: [...prev.runs, localRun] };
            onMissionUpdated(next);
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
      const response = await fetch("/api/systemscheck/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "run-terminal",
          runId,
          mission: mission.mission,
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
            prev ? { ...prev, phase: "running", stdout: prev.stdout + ev.chunk } : prev,
          );
        } else if (ev.type === "stderr" && typeof ev.chunk === "string") {
          setTerminalLive((prev) =>
            prev ? { ...prev, phase: "running", stderr: prev.stderr + ev.chunk } : prev,
          );
        } else if (ev.type === "done") {
          if (ev.mission) {
            applyServerMission(ev.mission);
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
          } catch {}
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
      const res = await api("/api/systemscheck", {
        action: "set-entry-file",
        mission: mission.mission,
        language,
        entryPath: filePath,
      });
      if (res.mission) {
        applyServerMission(res.mission);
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
      const res = await api("/api/systemscheck", {
        action: "fs-create-file",
        mission: mission.mission,
        language,
        path: filePath,
      });
      const nextProj = mergeClientScInput(
        res.project as SystemsCheckProjectSnapshot,
        filesystemProjects,
        missionRef.current.puzzleInput,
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
      const res = await api("/api/systemscheck", {
        action: "fs-create-folder",
        mission: mission.mission,
        language,
        path: folderPath,
      });
      setProjects((prev) => ({
        ...prev,
        [language]: mergeClientScInput(
          res.project as SystemsCheckProjectSnapshot,
          filesystemProjects,
          missionRef.current.puzzleInput,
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
      const res = await api("/api/systemscheck", {
        action: "fs-rename",
        language,
        oldPath,
        newPath,
        mission: mission.mission,
      });
      const updatedProj = mergeClientScInput(
        res.project as SystemsCheckProjectSnapshot,
        filesystemProjects,
        missionRef.current.puzzleInput,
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
      if (res.mission) {
        applyServerMission(res.mission);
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
      const res = await api("/api/systemscheck", {
        action: "fs-delete",
        mission: mission.mission,
        language,
        path: targetPath,
      });
      const deletingClientInput =
        !filesystemProjects && targetPath === "input.txt";
      if (deletingClientInput) {
        await cacheSystemsCheckMission(mission.mission, {
          puzzleInput: "",
        }).catch(() => {});
        const nextMission = {
          ...missionRef.current,
          puzzleInput: undefined,
          hasPuzzleInput: false,
          puzzleInputSha256: undefined,
        };
        missionRef.current = nextMission;
        setMission(nextMission);
        onMissionUpdated(nextMission);
      }
      const updatedProj = mergeClientScInput(
        res.project as SystemsCheckProjectSnapshot,
        filesystemProjects,
        deletingClientInput ? undefined : missionRef.current.puzzleInput,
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
        ) as Record<LanguageId, SystemsCheckProjectSnapshot>;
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
        const fallback = resolveEntryForMission(
          mission.mission,
          language,
          updatedProj,
          mission,
        );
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
          [language]: resolveEntryForMission(
            mission.mission,
            language,
            updatedProj,
            mission,
          ),
        }));
      }
      if (matchesTarget(entryFiles[language])) {
        setEntryFiles((prev) => ({
          ...prev,
          [language]: resolveEntryForMission(
            mission.mission,
            language,
            updatedProj,
            mission,
          ),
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
      await api("/api/systemscheck/run", { action: "stop", runId: activeRunId });
    } catch {}
  };

  const selectedRun =
    mission.runs.find((r) => r.id === selectedRunId) ?? mission.runs.at(-1);

  const activeAnswerCandidate = (
    customAnswer.trim() ||
    (selectedRun?.status === "ok" && selectedRun.part === activePart
      ? (selectedRun.answer ?? "")
      : "")
  ).trim();

  const activePartObj = mission.parts.find((p) => p.part === activePart);
  const guardrails = computeScGuardrails(
    mission.submissions,
    activePart,
    activeAnswerCandidate,
    activePartObj,
  );

  const handleSubmitAnswer = async (answerToSubmit: string) => {
    const trimmed = answerToSubmit.trim();
    if (!trimmed || submitBusy) return;
    setSubmitBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await bridge("scSubmit", {
        mission: mission.mission,
        part: activePart,
        answer: trimmed,
      });
      const saved = await api("/api/systemscheck", {
        action: "record-submission",
        mission: mission.mission,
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
      applyServerMission(saved.mission);
      if (result.mission) {
        const nextMission = await applyFetchedMissionPayload(result.mission);
        const nextUnlocked = nextMission.parts.find(
          (p) => p.part > activePart && !p.locked,
        );
        if (result.verdict === "correct" && nextUnlocked) {
          setActivePart(nextUnlocked.part);
        }
      }

      if (result.verdict === "correct") {
        setCustomAnswer("");
        setNotice(`Part ${activePart} answer accepted.`);
      } else {
        setError(result.message || `Submission verdict: ${result.verdict}`);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setSubmitBusy(false);
    }
  };

  const sanitizedParts = useMemo(
    () =>
      mission.parts.map((part) => ({
        ...part,
        safeHtml: part.html ? sanitizeSystemsCheckHtml(part.html) : "",
      })),
    [mission.parts],
  );

  const activeToolchain = toolchain?.[language];

  useManagedToast(
    "sc-workbench-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss Systems Check error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );
  useManagedToast(
    "sc-workbench-notice",
    notice
      ? {
          variant: "success",
          role: "status",
          contentKey: notice,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss Systems Check notice",
          onDismiss: () => setNotice(""),
          content: notice,
        }
      : null,
  );

  const activeTabs = (openTabs[language] ?? []).filter(
    (p) => activeProject.files[p] !== undefined || p === activeFile,
  );
  const entryShortName = activeEntryPath.split("/").pop() ?? activeEntryPath;
  const starterPath = defaultEntryPath(language, mission.mission);
  const starterFileName = starterPath.split("/").pop() ?? starterPath;
  const usingBrowserExec =
    !filesystemProjects ||
    execMode === "browser" ||
    !activeToolchain?.available;
  const hasCustomRunConfig =
    Boolean(argsInput.trim()) ||
    timeoutMs !== 15_000 ||
    execMode !== "browser" ||
    (language === "cpp" && cppOpt !== "O2");
  const isCustomTimeout = customTimeoutOpen || !isPresetIdeTimeout(timeoutMs);
  const runConfigSummary = `${usingBrowserExec ? "Browser WASM" : langCfg.profileLabel} · ${timeoutMs / 1000}s`;
  const workspaceTextFiles = useMemo(
    () =>
      Object.keys(activeProject.files)
        .filter((f) => /\.(txt|in|out|dat|csv|log|json)$/i.test(f))
        .sort((a, b) =>
          a === "input.txt" ? -1 : b === "input.txt" ? 1 : a.localeCompare(b),
        ),
    [activeProject.files],
  );

  const solvedCount = mission.parts.filter((p) => p.solved).length;
  const partData = (mission.parts.length > 0 ? mission.parts : [{ part: 1, locked: false, solved: false, hasSubmitForm: false }]).map((p) => ({
    value: String(p.part),
    label: p.locked ? (
      <span className="aoc-part-locked" title={p.lockedMessage || "Locked"}>
        <Lock size={14} aria-hidden="true" />
        Part {p.part}
      </span>
    ) : p.solved ? (
      <span className="sc-part-solved">
        <CheckCircle2 size={14} aria-hidden="true" />
        Part {p.part}
      </span>
    ) : (
      `Part ${p.part}`
    ),
  }));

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
              apiKeepalive("/api/systemscheck/activity", {
                action: "session-leave",
                visitId: leaveVisitId,
                mission: latest.mission,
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
          aria-label="Back to Systems Check missions"
          title="Back to Systems Check missions"
        >
          <ArrowLeft size={16} />
        </Button>
      }
      title={`Mission ${mission.mission}: ${mission.title}`}
      titleTooltip={`Mission ${mission.mission}: ${mission.title}`}
      badges={
        <>
          <span className="sc-parts-pill">
            {solvedCount} / {Math.max(1, mission.parts.length)} parts
          </span>
          <a
            className="aoc-external-link"
            href={`${SYSTEMSCHECK_ORIGIN}/missions/${mission.mission}`}
            target="_blank"
            rel="noopener noreferrer"
            title="Open on systemscheck.dev"
          >
            <ExternalLink size={14} />
          </a>
        </>
      }
      center={
        <>
          <SegmentedControl
            aria-label="Mission part"
            size="xs"
            value={String(activePart)}
            onChange={(val) => {
              const next = Number(val) || 1;
              setActivePart(next);
              void flushCodeSave(
                mission.mission,
                language,
                currentSource,
                next,
              );
            }}
            data={partData}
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
              void flushCodeSave(
                mission.mission,
                language,
                currentSource,
                activePart,
              );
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
                  if (!runConfigOpen && !toolchain) onRefreshToolchain();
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
                >
                  {usingBrowserExec
                    ? `WASM · ${langCfg.profileLabel}`
                    : activeToolchain?.available
                      ? langCfg.profileLabel
                      : `${langCfg.shortLabel} missing`}
                </span>
              </div>

              {filesystemProjects && (
                <div className="aoc-run-config-field">
                  <label>Execution runtime</label>
                  <SegmentedControl
                    aria-label="Execution runtime"
                    size="xs"
                    fullWidth
                    value={execMode}
                    onChange={(v) =>
                      setExecMode((v as "browser" | "local") || "browser")
                    }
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
                </div>
              )}

              {features.runEntrySelector && (
                <div className="aoc-run-config-field">
                  <label htmlFor="sc-run-config-entry">Entry file</label>
                  <Select
                    id="sc-run-config-entry"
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
                        ? runnableEntries.map((p) => ({ value: p, label: p }))
                        : [{ value: activeEntryPath, label: activeEntryPath }]
                    }
                  />
                </div>
              )}

              <div className="aoc-run-config-field">
                <label htmlFor="sc-run-config-args">Program arguments</label>
                <TextInput
                  id="sc-run-config-args"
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
                      id="sc-run-config-custom-timeout"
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
                  className={
                    runBusy
                      ? "button secondary compact stop-agent"
                      : "button primary compact"
                  }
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
            key={`${mission.mission}-${language}-${activeFile}`}
            label={`Reset ${starterFileName}`}
            confirmLabel="Confirm reset"
            icon={<RotateCcw size={14} />}
            disabled={
              activeProject.files[defaultEntryPath(language, mission.mission)] ===
              starters[language]
            }
            title={`Restore ${starterPath} to the Mission ${mission.mission} starter code. Other files are kept.`}
            onConfirm={async () => {
              const res = await api("/api/systemscheck", {
                action: "fs-reset-mission",
                mission: mission.mission,
                language,
                ...(visitIdRef.current ? { sessionId: visitIdRef.current } : {}),
              });
              applyServerMission(res.mission);
              const resetPath = defaultEntryPath(language, mission.mission);
              setProjects((prev) => ({
                ...prev,
                [language]: mergeClientScInput(
                  (res.project as SystemsCheckProjectSnapshot | undefined) ?? {
                    ...prev[language],
                    files: { [resetPath]: res.mission.sources[language] },
                  },
                  filesystemProjects,
                  missionRef.current.puzzleInput,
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
          key={`${mission.mission}-${language}`}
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
                  ) as unknown as Record<LanguageId, SystemsCheckProjectSnapshot>,
              );
              const nextMission = { ...missionRef.current, puzzleInput: val };
              missionRef.current = nextMission;
              setMission(nextMission);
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
      title: "Mission brief",
      icon: <BookOpen size={14} />,
      defaultZone: "left",
      headerActions: (
        <Button
          className="button ghost compact aoc-pane-action"
          disabled={fetchingMission}
          onClick={() => void handleRefreshMission()}
          title="Refresh mission HTML from systemscheck.dev"
        >
          <RefreshCw size={14} className={fetchingMission ? "spin" : undefined} />{" "}
          Refresh
        </Button>
      ),
      render: () => (
        <div
          className="problem-description aoc-description sc-mission-description"
          data-report-redact="block"
        >
          {connection.kind === "signed-out" && (
            <div className="inline-notice">
              <span>
                Sign in to Systems Check for personal telemetry inputs and
                answer transmission.
              </span>
              <Button
                className="button secondary compact"
                onClick={onSyncBridgeAction}
              >
                Sign in to Systems Check <ArrowUpRight size={14} />
              </Button>
            </div>
          )}
          {mission.publishedDate && (
            <p className="small sc-published">Published {mission.publishedDate}</p>
          )}
          {fetchingMission && !hasAnyPartHtml && (
            <EmptyState icon={<LoaderCircle className="spin" size={16} />}>
              Loading mission from systemscheck.dev…
            </EmptyState>
          )}
          {sanitizedParts.map((part) => (
            <section
              key={part.part}
              className="sc-part-section"
              data-part={part.part}
            >
              {part.statText && (
                <p className="small sc-part-stat">{part.statText}</p>
              )}
              {part.safeHtml ? (
                <div dangerouslySetInnerHTML={{ __html: part.safeHtml }} />
              ) : (
                <div className="aoc-part2-locked">
                  <Lock size={16} />
                  <span>
                    {part.lockedMessage ||
                      `Part ${part.part} unlocks after solving the previous part.`}
                  </span>
                </div>
              )}
              {part.solved && (
                <p className="aoc-solved-pill">
                  <CheckCircle2 size={14} /> Part {part.part} complete
                  {part.solvedAnswer ? (
                    <>
                      {" · "}
                      <code>{part.solvedAnswer}</code>
                    </>
                  ) : null}
                </p>
              )}
            </section>
          ))}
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
          rootLabel={`${missionFolderName(mission.mission)}/${language}`}
          ariaLabel="Systems Check project files"
          fetchTitle="Download your personal Systems Check input into input.txt"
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
      badge: mission.runs.length > 0 ? mission.runs.length : undefined,
      disabled: !features.terminal,
      render: () => (
        <div data-report-redact="block">
          <TerminalPane
            busy={runBusy}
            liveRun={terminalLive}
            runs={mission.runs.map((r) => ({
              ...r,
              label: `${new Date(r.ranAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })} · ${r.entryPath ? r.entryPath.split("/").pop() : `${r.targetLabel} (${languageConfig(r.language).shortLabel})`}`,
            }))}
            selectedRunId={selectedRunId}
            cleared={terminalCleared}
            compileLabel={`Compiling ${langCfg.shortLabel}…`}
            readyTitle={`$ Ready in ${activeProject.rootDir || missionFolderName(mission.mission)}`}
            readyHint={
              <>
                Click Run to execute {activeEntryPath}. Reads{" "}
                {argsInput.trim()
                  ? (parseShellArgs(argsInput)[0] ?? "input.txt")
                  : "input.txt"}{" "}
                by default.
              </>
            }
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
      title: "Transmissions",
      icon: <Send size={14} />,
      defaultZone: "bottom",
      badge: mission.submissions.length > 0 ? mission.submissions.length : undefined,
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
                aria-label={`Transmit Part ${activePart} answer`}
                placeholder={`Enter Part ${activePart} answer to transmit to systemscheck.dev…`}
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
                {submitBusy ? "Transmitting…" : `Transmit Part ${activePart}`}
              </Button>
            </div>
            {guardrails.blockReason && (
              <p className="small aoc-guardrail-note">
                <span className="error-text">{guardrails.blockReason}</span>
              </p>
            )}
          </div>
          {mission.submissions.length === 0 ? (
            <EmptyState
              variant="results"
              title={`No transmissions yet for Mission ${mission.mission}.`}
              description="Answers transmitted to systemscheck.dev are tracked here."
            />
          ) : (
            <div className="aoc-submissions-list">
              {[...mission.submissions].reverse().map((s) => (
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
        <SystemsCheckHelpChat
          mission={mission.mission}
          language={language}
          missionSnapshot={{
            title: mission.title,
            parts: mission.parts,
            ...(mission.examples?.length ? { examples: mission.examples } : {}),
          }}
          open={layoutController.isWindowOpen("help")}
          entries={mission.help}
          onChange={(help) => setMission((prev) => ({ ...prev, help }))}
          onClose={close}
          editor={chatEditor}
          embedded
          part={activePart}
          activeFile={activeFile}
          entryPath={activeEntryPath}
          sessionId={visitIdRef.current || undefined}
        />
      ),
    },
  ];

  return (
    <WorkbenchShell
      className="aoc-workbench sc-workbench"
      toolbar={toolbar}
      center={centerEditor}
      windows={windows}
      features={features}
      layoutController={layoutController}
      splitStorageKeys={{
        left: "c2c-sc-problem-width",
        right: "c2c-sc-help-width",
        bottom: "c2c-sc-editor-height",
      }}
      splitInitials={{ left: 38, right: 74, bottom: 62 }}
    />
  );
}
