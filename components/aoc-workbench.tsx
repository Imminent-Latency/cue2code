"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import DOMPurify from "dompurify";
import { SegmentedControl, Select } from "@mantine/core";
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Download,
  ExternalLink,
  FolderTree,
  LoaderCircle,
  Lock,
  MessageCircle,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Star,
  Terminal,
  Trash2,
} from "lucide-react";
import { Button, TextInput } from "./ui";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import {
  EditorSurface,
  WorkbenchShell,
  resolveWorkbenchFeatures,
  useWorkbenchLayout,
  type WorkbenchWindowDef,
} from "./workbench";
import { useEditorChat } from "./use-editor-chat";
import AocHelpChat from "./aoc-help";
import AocFileTree from "./aoc-file-tree";
import { api, bridge } from "@/lib/browser";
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
import { languageConfig, type LanguageId } from "@/lib/languages";
import { java } from "@/lib/java";
import { cpp } from "@/lib/cpp";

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
      return "Right answer ★";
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

export default function AocWorkbench({
  initialDay,
  starters,
  initialProjects,
  connection,
  toolchain,
  onBack,
  onSyncBridgeAction,
  onDayUpdated,
  onRefreshToolchain,
}: {
  initialDay: AocDayRecord;
  starters: { java: string; cpp: string };
  initialProjects: { java: AocProjectSnapshot; cpp: AocProjectSnapshot };
  connection: AocConnection;
  toolchain?: AocToolchainStatus;
  onBack: () => void;
  onSyncBridgeAction: () => void;
  onDayUpdated: (day: AocDayRecord) => void;
  onRefreshToolchain: () => Promise<void>;
}) {
  const [day, setDay] = useState<AocDayRecord>(initialDay);
  const [language, setLanguage] = useState<LanguageId>(
    initialDay.activeLanguage ?? "java",
  );
  const [activePart, setActivePart] = useState<1 | 2>(initialDay.activePart ?? 1);
  const [projects, setProjects] = useState<{
    java: AocProjectSnapshot;
    cpp: AocProjectSnapshot;
  }>(initialProjects);
  const [entryFiles, setEntryFiles] = useState<Record<LanguageId, string>>(() => ({
    java: resolveEntryForDay(initialDay.day, "java", initialProjects.java, initialDay),
    cpp: resolveEntryForDay(initialDay.day, "cpp", initialProjects.cpp, initialDay),
  }));
  const [activeFiles, setActiveFiles] = useState<Record<LanguageId, string>>(() => ({
    java: resolveEntryForDay(initialDay.day, "java", initialProjects.java, initialDay),
    cpp: resolveEntryForDay(initialDay.day, "cpp", initialProjects.cpp, initialDay),
  }));
  const [openTabs, setOpenTabs] = useState<Record<LanguageId, string[]>>(() => ({
    java: [
      resolveEntryForDay(initialDay.day, "java", initialProjects.java, initialDay),
    ],
    cpp: [
      resolveEntryForDay(initialDay.day, "cpp", initialProjects.cpp, initialDay),
    ],
  }));
  const [workspaceRevision, setWorkspaceRevision] = useState(0);
  const [saveState, setSaveState] = useState("Saved locally");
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
  const [cppOpt, setCppOpt] = useState<"O2" | "O0">("O2");
  const [argsInput, setArgsInput] = useState("");
  const [terminalCleared, setTerminalCleared] = useState(false);
  const [terminalLive, setTerminalLive] = useState<{
    phase: "compiling" | "running";
    command: string;
    stdout: string;
    stderr: string;
    compileMs?: number;
  } | null>(null);
  const terminalScrollRef = useRef<HTMLDivElement>(null);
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
  const [confirmReset, setConfirmReset] = useState(false);

  const [diagnosticStatus, setDiagnosticStatus] = useState("Checking…");
  const [diagnosticErrors, setDiagnosticErrors] = useState(0);
  const [diagnosticDetail, setDiagnosticDetail] = useState("");
  const [diagnosticsRetry, setDiagnosticsRetry] = useState(0);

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
  const runnableEntries = useMemo(
    () => listRunnableEntries(language, activeProject.files, day.day),
    [language, activeProject.files, day.day],
  );
  const runnableSet = useMemo(
    () => new Set(runnableEntries),
    [runnableEntries],
  );
  const lspWorkspaceFiles = useMemo(() => {
    const out: Record<string, string> = {};
    for (const [p, content] of Object.entries(activeProject.files)) {
      if (language === "java" && p.toLowerCase().endsWith(".java")) {
        out[p] = content;
      } else if (
        language === "cpp" &&
        /\.(cpp|cc|cxx|hpp|hh|hxx|h)$/i.test(p)
      ) {
        out[p] = content;
      }
    }
    return out;
  }, [activeProject.files, language]);
  const editorLang = editorLanguageForPath(activeFile, language);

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
    setDay(initialDay);
    const nextLang = initialDay.activeLanguage ?? "java";
    setLanguage(nextLang);
    setActivePart(initialDay.activePart ?? 1);
    setProjects(initialProjects);
    const jEntry = resolveEntryForDay(
      initialDay.day,
      "java",
      initialProjects.java,
      initialDay,
    );
    const cEntry = resolveEntryForDay(
      initialDay.day,
      "cpp",
      initialProjects.cpp,
      initialDay,
    );
    setEntryFiles({ java: jEntry, cpp: cEntry });
    setActiveFiles({ java: jEntry, cpp: cEntry });
    setOpenTabs({ java: [jEntry], cpp: [cEntry] });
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
    if (language === "cpp") {
      if (!cpp().ready) {
        void cpp()
          .prepare()
          .catch(() => {});
      }
    } else {
      if (!java().ready) {
        void java()
          .prepare()
          .catch(() => {});
      }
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
        const res = await api("/api/aoc", {
          action: "fs-write",
          day: targetDay,
          language: targetLang,
          path: targetPath,
          content: targetSrc,
          activePart: targetPart,
        });
        if (res.day) {
          setDay(res.day);
          onDayUpdated(res.day);
        }
        setSaveState("Saved locally");
      } catch (e) {
        setSaveState("Save failed");
        setError(errorText(e));
      }
    },
    [onDayUpdated],
  );

  useEffect(() => {
    return () => {
      clearTimeout(saveTimerRef.current);
    };
  }, []);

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
    async (force = true) => {
      setFetchingDay(true);
      setError("");
      try {
        let updated: AocDayRecord;
        if (connection.kind === "ready") {
          const fetched = await bridge("aocDay", {
            year: AOC_YEAR,
            day: day.day,
          });
          const res = await api("/api/aoc", {
            action: "save-day",
            payload: fetched,
            sourceMode: "bridge",
          });
          updated = res.day;
        } else {
          const res = await api("/api/aoc", {
            action: "fetch-public-day",
            day: day.day,
            force,
          });
          updated = res.day;
        }
        setDay(updated);
        onDayUpdated(updated);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setFetchingDay(false);
      }
    },
    [connection.kind, day.day, onDayUpdated],
  );

  // Auto-fetch puzzle description on first open if missing.
  useEffect(() => {
    if (!day.part1Html && !fetchingDay) {
      void handleRefreshDay(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day.day]);

  const handleFetchPuzzleInput = useCallback(async () => {
    setFetchingInput(true);
    setError("");
    setNotice("");
    try {
      const data = await bridge("aocInput", { year: AOC_YEAR, day: day.day });
      const res = await api("/api/aoc", {
        action: "save-input",
        day: day.day,
        input: data.input,
        source: "bridge",
      });
      setDay(res.day);
      onDayUpdated(res.day);
      setProjects((prev) => ({
        java: {
          ...prev.java,
          files: { ...prev.java.files, "input.txt": data.input },
        },
        cpp: {
          ...prev.cpp,
          files: { ...prev.cpp.files, "input.txt": data.input },
        },
      }));
      setWorkspaceRevision((r) => r + 1);
      setNotice("Synced personal puzzle input to input.txt.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFetchingInput(false);
    }
  }, [day.day, onDayUpdated]);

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
      if (data.projects) {
        setProjects(data.projects);
        setWorkspaceRevision((r) => r + 1);
      }
      if (data.day) {
        setDay(data.day);
        onDayUpdated(data.day);
      }
      setNotice("Reloaded workspace files from disk.");
    } catch (e) {
      setError(errorText(e));
    }
  };

  const handleRunTerminal = async () => {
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
    const parsedArgs = parseShellArgs(argsInput);
    const runId = crypto.randomUUID();
    const fallbackCmd =
      language === "cpp"
        ? `./${activeEntryPath.split("/").pop()?.replace(/\.[^.]+$/, "") || "main"}${parsedArgs.length ? " " + parsedArgs.join(" ") : ""}`
        : `java ${activeEntryPath}${parsedArgs.length ? " " + parsedArgs.join(" ") : ""}`;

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
          entryPath: activeEntryPath,
          args: parsedArgs,
          timeoutMs,
          ...(language === "cpp" ? { optimization: cppOpt } : {}),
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
            setDay(ev.day);
            onDayUpdated(ev.day);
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
    setConfirmReset(false);
  };

  const closeTab = (filePath: string) => {
    setOpenTabs((prev) => {
      const curr = prev[language];
      if (curr.length <= 1) return prev;
      const idx = curr.indexOf(filePath);
      const filtered = curr.filter((p) => p !== filePath);
      if (activeFile === filePath && filtered.length > 0) {
        const nextActive = filtered[Math.max(0, idx - 1)] ?? filtered[0];
        setActiveFiles((a) => ({ ...a, [language]: nextActive }));
      }
      return { ...prev, [language]: filtered };
    });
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
        setDay(res.day);
        onDayUpdated(res.day);
      }
    } catch (e) {
      setError(errorText(e));
    }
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
      setProjects((prev) => ({ ...prev, [language]: res.project }));
      setWorkspaceRevision((r) => r + 1);
      const normKey =
        Object.keys(res.project.files).find(
          (k) => k.toLowerCase() === filePath.trim().toLowerCase(),
        ) ?? filePath.trim();
      if (res.project.files[normKey] !== undefined) {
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
      setProjects((prev) => ({ ...prev, [language]: res.project }));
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
      const updatedProj = res.project as AocProjectSnapshot;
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
        setDay(res.day);
        onDayUpdated(res.day);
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
      const updatedProj = res.project as AocProjectSnapshot;
      setProjects((prev) => ({ ...prev, [language]: updatedProj }));
      const matchesTarget = (p: string) =>
        p === targetPath || p.startsWith(`${targetPath}/`);
      setOpenTabs((prev) => {
        const remaining = prev[language].filter((p) => !matchesTarget(p));
        const fallback = resolveEntryForDay(day.day, language, updatedProj, day);
        return {
          ...prev,
          [language]: remaining.length > 0 ? remaining : [fallback],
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
    if (!activeRunId) return;
    try {
      await api("/api/aoc/run", { action: "stop", runId: activeRunId });
    } catch {
      /* Ignore stop errors if process already exited. */
    }
  };

  const selectedRun =
    day.runs.find((r) => r.id === selectedRunId) ?? day.runs.at(-1);

  useEffect(() => {
    const el = terminalScrollRef.current;
    if (el) {
      el.scrollTop = el.scrollHeight;
    }
  }, [terminalLive?.stdout, terminalLive?.stderr, terminalLive?.phase, selectedRun?.id]);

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
        submission: {
          part: activePart,
          answer: trimmed,
          verdict: result.verdict,
          message: result.message,
          waitSeconds: result.waitSeconds,
          submittedAt: result.submittedAt,
        },
      });
      setDay(saved.day);
      onDayUpdated(saved.day);

      if (result.verdict === "correct") {
        setCustomAnswer("");
        setNotice(
          activePart === 1
            ? "Part 1 solved! Refreshing Part 2 from Advent of Code…"
            : "Part 2 solved! ★",
        );
        if (activePart === 1) {
          setActivePart(2);
          await handleRefreshDay(true);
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

  const activeToolchain =
    language === "cpp" ? toolchain?.cpp : toolchain?.java;
  const part2Unlocked = Boolean(day.part2Html || day.stars >= 1);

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

  const activeTabs = (
    openTabs[language].length > 0 ? openTabs[language] : [activeFile]
  ).filter((p) => activeProject.files[p] !== undefined || p === activeFile);

  const toolbar = (
    <header className="assessment-toolbar">
      <Button
        className="workspace-home"
        onClick={() => {
          void flushCodeSave();
          onBack();
        }}
        aria-label="Back to Advent of Code calendar"
        title="Back to AoC 2026 Calendar"
      >
        <ArrowLeft size={18} />
      </Button>

      <div className="workspace-problem-title">
        <h1 title={`Day ${day.day}: ${day.title}`}>
          Day {day.day}: {day.title}
        </h1>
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
      </div>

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
            label: part2Unlocked ? "Part 2" : "Part 2 (Locked)",
          },
        ]}
      />

      <SegmentedControl
        aria-label="Coding language"
        size="xs"
        value={language}
        onChange={(val) => {
          const nextLang = val as LanguageId;
          if (nextLang === language) return;
          void flushCodeSave(day.day, language, currentSource, activePart);
          setLanguage(nextLang);
          setConfirmReset(false);
          setDiagnosticStatus(`Checking ${languageConfig(nextLang).shortLabel}…`);
          setDiagnosticErrors(0);
        }}
        data={[
          { value: "java", label: "Java 25" },
          { value: "cpp", label: "C++26" },
        ]}
      />

      <div className="workspace-judge-actions">
        {runBusy ? (
          <Button
            className="button secondary stop-agent"
            onClick={() => void handleStopRun()}
          >
            <Square size={12} fill="currentColor" />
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
      </div>
    </header>
  );

  const centerEditor = (
    <EditorSurface
      multiFileTabs={features.multiFileTabs}
      singleFileLabel={activeFile}
      openTabs={activeTabs}
      activeFile={activeFile}
      activeEntryPath={activeEntryPath}
      onSelectTab={openFile}
      onCloseTab={closeTab}
      headerControls={
        <div className="aoc-editor-controls">
          {features.runEntrySelector && (
            <Select
              aria-label="Run entry file"
              size="xs"
              w={150}
              allowDeselect={false}
              value={activeEntryPath}
              onChange={(v) => v && void handleSetEntryFile(v)}
              data={
                runnableEntries.length > 0
                  ? runnableEntries.map((p) => ({
                      value: p,
                      label: `▶ ${p}`,
                    }))
                  : [{ value: activeEntryPath, label: `▶ ${activeEntryPath}` }]
              }
            />
          )}
          <span className="aoc-toolchain-badge" title={activeToolchain?.detail}>
            {activeToolchain?.available
              ? langCfg.shortLabel
              : `${langCfg.shortLabel} missing`}
          </span>
          {language === "cpp" && (
            <SegmentedControl
              aria-label="C++ optimization level"
              size="xs"
              value={cppOpt}
              onChange={(v) => setCppOpt(v as "O2" | "O0")}
              data={[
                { value: "O2", label: "-O2" },
                { value: "O0", label: "-O0" },
              ]}
            />
          )}
          <Select
            aria-label="Execution timeout"
            size="xs"
            w={76}
            allowDeselect={false}
            value={String(timeoutMs)}
            onChange={(v) => setTimeoutMs(Number(v || 15_000))}
            data={[
              { value: "5000", label: "5s" },
              { value: "15000", label: "15s" },
              { value: "30000", label: "30s" },
              { value: "60000", label: "60s" },
            ]}
          />
          {confirmReset ? (
            <span className="aoc-reset-confirm">
              <Button
                className="button secondary compact"
                onClick={async () => {
                  const res = await api("/api/aoc", {
                    action: "fs-reset-day",
                    day: day.day,
                    language,
                  });
                  setDay(res.day);
                  onDayUpdated(res.day);
                  if (res.project) {
                    setProjects((prev) => ({
                      ...prev,
                      [language]: res.project,
                    }));
                  }
                  const resetPath = defaultEntryPath(language, day.day);
                  setEntryFiles((prev) => ({ ...prev, [language]: resetPath }));
                  openFile(resetPath);
                  setWorkspaceRevision((r) => r + 1);
                  setConfirmReset(false);
                }}
              >
                Confirm reset
              </Button>
              <Button
                className="text-button"
                onClick={() => setConfirmReset(false)}
              >
                Cancel
              </Button>
            </span>
          ) : (
            <Button
              className="button ghost compact"
              disabled={
                activeProject.files[defaultEntryPath(language, day.day)] ===
                starters[language]
              }
              onClick={() => setConfirmReset(true)}
              title={`Reset Day ${day.day} starter (${defaultEntryPath(language, day.day)})`}
            >
              <RotateCcw size={13} /> Reset
            </Button>
          )}
        </div>
      }
      editor={
        <CodeEditor
          key={`${day.day}-${language}-${editorLang.monacoLanguage}`}
          value={currentSource}
          language={language}
          filePath={activeFile}
          workspaceFiles={lspWorkspaceFiles}
          workspaceRevision={workspaceRevision}
          monacoLanguage={editorLang.monacoLanguage}
          disableLsp={!editorLang.supportsLsp}
          onEdit={(val) => {
            const editingPath = activeFile;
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
            setWorkspaceRevision((r) => r + 1);
            scheduleCodeSave(language, editingPath, val, activePart);
          }}
          onContextChange={chatEditor.onChange}
          onAskHelp={(ctx) => {
            chatEditor.requestHelp(ctx);
            layoutController.openWindow("help");
          }}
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
        diagnosticStatus === "Java checks unavailable" ||
        diagnosticStatus === "C++26 checks unavailable"
          ? `Retry ${langCfg.shortLabel} checks`
          : undefined
      }
      onRetryDiagnostics={() => setDiagnosticsRetry((v) => v + 1)}
      statusMeta={`${activeFile} · Part ${activePart} · ${langCfg.badge}`}
    />
  );

  const windows: WorkbenchWindowDef[] = [
    {
      id: "puzzle",
      title: `Day ${day.day}`,
      icon: <BookOpen size={14} />,
      defaultZone: "left",
      headerActions: (
        <Button
          className="button ghost compact"
          disabled={fetchingDay}
          onClick={() => void handleRefreshDay(true)}
          title="Refresh puzzle HTML from adventofcode.com"
        >
          <RefreshCw size={12} className={fetchingDay ? "spin" : undefined} />{" "}
          Refresh
        </Button>
      ),
      render: () => (
        <div className="problem-description aoc-description">
          {fetchingDay && !part1HtmlSafe && (
            <div className="empty-state">
              <LoaderCircle className="spin" size={18} /> Loading puzzle from
              adventofcode.com…
            </div>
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
                <Lock size={15} />
                <span>
                  Part Two unlocks after submitting the right Part One answer.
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
          activeFile={activeFile}
          activeEntryPath={activeEntryPath}
          runnableSet={runnableSet}
          currentDay={day.day}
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
        <div className="aoc-terminal-pane">
          <div className="aoc-terminal-bar">
            <div className="aoc-terminal-args">
              <TextInput
                aria-label="Program arguments"
                placeholder="Args (default input.txt)"
                value={argsInput}
                onChange={(e) => setArgsInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !runBusy) {
                    e.preventDefault();
                    void handleRunTerminal();
                  }
                }}
              />
            </div>
            {runBusy ? (
              <Button
                className="button secondary compact stop-agent"
                onClick={() => void handleStopRun()}
              >
                <Square size={11} fill="currentColor" /> Stop
              </Button>
            ) : (
              <Button
                className="button primary compact"
                onClick={() => void handleRunTerminal()}
              >
                <Play size={12} /> Run
              </Button>
            )}
            <Button
              className="button ghost compact"
              onClick={() => setTerminalCleared(true)}
              title="Clear terminal output"
            >
              <Trash2 size={12} /> Clear
            </Button>
            {connection.kind === "ready" && (
              <Button
                className="button secondary compact"
                disabled={fetchingInput}
                onClick={() => void handleFetchPuzzleInput()}
                title="Download your personal Advent of Code input into input.txt"
              >
                {fetchingInput ? (
                  <RefreshCw size={12} className="spin" />
                ) : (
                  <Download size={12} />
                )}{" "}
                Fetch input.txt
              </Button>
            )}
            {!terminalCleared && day.runs.length > 0 && selectedRun && (
              <Select
                aria-label="Terminal run history"
                size="xs"
                w={220}
                allowDeselect={false}
                value={selectedRun.id}
                onChange={(v) => v && setSelectedRunId(v)}
                data={[...day.runs].reverse().map((r) => ({
                  value: r.id,
                  label: `${r.entryPath || r.targetLabel} (${languageConfig(r.language).shortLabel}) · ${new Date(r.ranAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`,
                }))}
              />
            )}
          </div>

          <div
            ref={terminalScrollRef}
            className="aoc-terminal-screen"
            aria-live="polite"
          >
            {terminalLive ? (
              <>
                <div className="aoc-term-cmd">
                  <span>$ {terminalLive.command}</span>
                  <span className="aoc-term-status">
                    <LoaderCircle size={12} className="spin" />
                    {terminalLive.phase === "compiling"
                      ? `Compiling ${langCfg.shortLabel}…`
                      : `Running…`}
                  </span>
                </div>
                {terminalLive.stdout && (
                  <pre className="aoc-term-stdout">{terminalLive.stdout}</pre>
                )}
                {terminalLive.stderr && (
                  <pre className="aoc-term-stderr">{terminalLive.stderr}</pre>
                )}
              </>
            ) : !terminalCleared && selectedRun ? (
              <>
                <div className="aoc-term-cmd">
                  <span>
                    ${" "}
                    {selectedRun.command ||
                      selectedRun.entryPath ||
                      selectedRun.targetLabel}
                  </span>
                  <span className="aoc-term-meta">
                    {selectedRun.compileMs !== undefined
                      ? `compile ${selectedRun.compileMs} ms`
                      : ""}
                    {selectedRun.runMs !== undefined
                      ? `${selectedRun.compileMs !== undefined ? " · " : ""}run ${selectedRun.runMs} ms`
                      : ""}
                  </span>
                </div>
                {selectedRun.compileError && (
                  <pre className="aoc-term-compile-err">
                    {selectedRun.compileError}
                  </pre>
                )}
                {selectedRun.stdout && (
                  <pre className="aoc-term-stdout">
                    {selectedRun.stdout}
                    {selectedRun.stdoutTruncated
                      ? "\n… (stdout truncated at 256 KB)"
                      : ""}
                  </pre>
                )}
                {selectedRun.stderr && (
                  <pre className="aoc-term-stderr">
                    {selectedRun.stderr}
                    {selectedRun.stderrTruncated
                      ? "\n… (stderr truncated at 256 KB)"
                      : ""}
                  </pre>
                )}
                <div
                  className={
                    "aoc-term-meta" + (selectedRun.status === "ok" ? "" : " error")
                  }
                >
                  {selectedRun.status === "compile-error"
                    ? `[compile failed${selectedRun.compileMs !== undefined ? ` in ${selectedRun.compileMs} ms` : ""}]`
                    : selectedRun.status === "timeout"
                      ? `[timed out${selectedRun.runMs !== undefined ? ` after ${selectedRun.runMs} ms` : ""}]`
                      : `[exited with code ${selectedRun.exitCode ?? (selectedRun.status === "ok" ? 0 : 1)}${selectedRun.runMs !== undefined ? ` in ${selectedRun.runMs} ms` : ""}]`}
                </div>
              </>
            ) : (
              <>
                <div className="aoc-term-empty">
                  $ Ready in {activeProject.rootDir}
                </div>
                <div className="aoc-term-hint">
                  Click Run to execute {activeEntryPath}. Reads{" "}
                  {argsInput.trim()
                    ? (parseShellArgs(argsInput)[0] ?? "input.txt")
                    : "input.txt"}{" "}
                  by default.
                </div>
              </>
            )}
          </div>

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
                <Send size={13} />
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
          {day.submissions.length === 0 ? (
            <div className="results-empty">
              <strong>No submissions yet for Day {day.day}.</strong>
              <p>
                Answers submitted to adventofcode.com (and too-low / too-high
                hints) are tracked here.
              </p>
            </div>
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
      icon: <MessageCircle size={14} />,
      defaultZone: "right",
      defaultCollapsed: true,
      disabled: !features.helpChat,
      render: ({ close }) => (
        <AocHelpChat
          day={day.day}
          language={language}
          open={layoutController.isWindowOpen("help")}
          entries={day.help}
          onChange={(help) => setDay((prev) => ({ ...prev, help }))}
          onClose={close}
          editor={chatEditor}
          embedded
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
        left: "duo-aoc-problem-width",
        right: "duo-aoc-help-width",
        bottom: "duo-aoc-editor-height",
      }}
      splitInitials={{ left: 38, right: 74, bottom: 62 }}
    />
  );
}
