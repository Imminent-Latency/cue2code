"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import DOMPurify from "dompurify";
import { Badge, SegmentedControl, Select, Tabs } from "@mantine/core";
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Edit3,
  ExternalLink,
  FlaskConical,
  LoaderCircle,
  Lock,
  MessageCircle,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  Star,
  Terminal,
  Trash2,
} from "lucide-react";
import { Button, Panel, TextInput, Textarea } from "./ui";
import { SplitPane } from "./split-pane";
import { useEditorChat } from "./use-editor-chat";
import AocHelpChat from "./aoc-help";
import { api, bridge } from "@/lib/browser";
import type { AocConnection } from "@/lib/aoc-bridge";
import {
  AOC_YEAR,
  computeSubmissionGuardrails,
  type AocDayRecord,
  type AocExampleCase,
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

export default function AocWorkbench({
  initialDay,
  starters,
  connection,
  toolchain,
  onBack,
  onSyncBridgeAction,
  onDayUpdated,
  onRefreshToolchain,
}: {
  initialDay: AocDayRecord;
  starters: { java: string; cpp: string };
  connection: AocConnection;
  toolchain?: AocToolchainStatus;
  onBack: () => void;
  onSyncBridgeAction: () => void;
  onDayUpdated: (day: AocDayRecord) => void;
  onRefreshToolchain: () => Promise<void>;
}) {
  const workbenchTabsId = useId();
  const [day, setDay] = useState<AocDayRecord>(initialDay);
  const [language, setLanguage] = useState<LanguageId>(
    initialDay.activeLanguage ?? "java",
  );
  const [activePart, setActivePart] = useState<1 | 2>(initialDay.activePart ?? 1);
  const [sources, setSources] = useState<{ java: string; cpp: string }>(
    initialDay.sources,
  );
  const [saveState, setSaveState] = useState("Saved locally");
  const [problemHidden, setProblemHidden] = useState(false);
  const [runnerHidden, setRunnerHidden] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [runnerTab, setRunnerTab] = useState<
    "examples" | "input" | "output" | "submissions"
  >(initialDay.runs.length > 0 ? "output" : "examples");
  const [selectedExampleId, setSelectedExampleId] = useState<string>(
    initialDay.examples[0]?.id ?? "",
  );
  const [timeoutMs, setTimeoutMs] = useState<number>(15_000);
  const [cppOpt, setCppOpt] = useState<"O2" | "O0">("O2");
  const [manualInputMode, setManualInputMode] = useState(false);
  const [inputDraft, setInputDraft] = useState(initialDay.puzzleInput ?? "");
  const [showFullInput, setShowFullInput] = useState(false);
  const [fetchingDay, setFetchingDay] = useState(false);
  const [fetchingInput, setFetchingInput] = useState(false);
  const [runBusy, setRunBusy] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string>();
  const [submitBusy, setSubmitBusy] = useState(false);
  const [customAnswer, setCustomAnswer] = useState("");
  const [selectedRunId, setSelectedRunId] = useState<string>(
    initialDay.runs.at(-1)?.id ?? "",
  );
  const [copiedId, setCopiedId] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmReset, setConfirmReset] = useState(false);

  const [diagnosticStatus, setDiagnosticStatus] = useState("Checking…");
  const [diagnosticErrors, setDiagnosticErrors] = useState(0);
  const [diagnosticDetail, setDiagnosticDetail] = useState("");
  const [diagnosticsRetry, setDiagnosticsRetry] = useState(0);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(
    undefined,
  );
  const latestCodeRef = useRef({
    day: initialDay.day,
    language: initialDay.activeLanguage ?? ("java" as LanguageId),
    source: initialDay.sources[initialDay.activeLanguage ?? "java"],
    part: initialDay.activePart ?? (1 as 1 | 2),
  });

  const currentSource = sources[language];
  const langCfg = languageConfig(language);
  const chatEditor = useEditorChat(currentSource, language);

  latestCodeRef.current = {
    day: day.day,
    language,
    source: currentSource,
    part: activePart,
  };

  useEffect(() => {
    setDay(initialDay);
    setLanguage(initialDay.activeLanguage ?? "java");
    setActivePart(initialDay.activePart ?? 1);
    setSources(initialDay.sources);
    setInputDraft(initialDay.puzzleInput ?? "");
    setSelectedExampleId((prev) =>
      initialDay.examples.some((e) => e.id === prev)
        ? prev
        : (initialDay.examples[0]?.id ?? ""),
    );
    setSelectedRunId((prev) =>
      initialDay.runs.some((r) => r.id === prev)
        ? prev
        : (initialDay.runs.at(-1)?.id ?? ""),
    );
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
      targetDay = latestCodeRef.current.day,
      targetLang = latestCodeRef.current.language,
      targetSrc = latestCodeRef.current.source,
      targetPart = latestCodeRef.current.part,
    ) => {
      clearTimeout(saveTimerRef.current);
      saveTimerRef.current = undefined;
      setSaveState("Saving…");
      try {
        const res = await api("/api/aoc", {
          action: "save-code",
          day: targetDay,
          language: targetLang,
          source: targetSrc,
          activePart: targetPart,
        });
        setDay(res.day);
        onDayUpdated(res.day);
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

  const scheduleCodeSave = (nextLang: LanguageId, nextSrc: string, nextPart: 1 | 2) => {
    clearTimeout(saveTimerRef.current);
    setSaveState("Unsaved edits…");
    saveTimerRef.current = setTimeout(() => {
      void flushCodeSave(day.day, nextLang, nextSrc, nextPart);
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
        if (!selectedExampleId && updated.examples.length > 0) {
          setSelectedExampleId(updated.examples[0].id);
        }
      } catch (e) {
        setError(errorText(e));
      } finally {
        setFetchingDay(false);
      }
    },
    [connection.kind, day.day, onDayUpdated, selectedExampleId],
  );

  // Auto-fetch puzzle description on first open if missing.
  useEffect(() => {
    if (!day.part1Html && !fetchingDay) {
      void handleRefreshDay(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day.day]);

  const handleFetchPuzzleInput = async () => {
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
      setInputDraft(data.input);
      setManualInputMode(false);
      setNotice("Fetched personal puzzle input from Advent of Code.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setFetchingInput(false);
    }
  };

  const handleSaveManualInput = async () => {
    setError("");
    setNotice("");
    try {
      const res = await api("/api/aoc", {
        action: "save-input",
        day: day.day,
        input: inputDraft,
        source: "manual",
      });
      setDay(res.day);
      onDayUpdated(res.day);
      setManualInputMode(false);
      setNotice("Saved puzzle input locally.");
    } catch (e) {
      setError(errorText(e));
    }
  };

  const saveExamples = async (nextExamples: AocExampleCase[]) => {
    try {
      const res = await api("/api/aoc", {
        action: "save-examples",
        day: day.day,
        examples: nextExamples,
      });
      setDay(res.day);
      onDayUpdated(res.day);
    } catch (e) {
      setError(errorText(e));
    }
  };

  const runTargets = async (
    targets: {
      kind: "example" | "puzzle";
      id?: string;
      label: string;
      input: string;
      expected?: string;
    }[],
  ) => {
    if (runBusy || !targets.length) return;
    await flushCodeSave(day.day, language, currentSource, activePart);
    const runId = crypto.randomUUID();
    setActiveRunId(runId);
    setRunBusy(true);
    setError("");
    setNotice("");
    setRunnerTab("output");
    setRunnerHidden(false);
    try {
      const res = await api("/api/aoc/run", {
        action: "run",
        runId,
        day: day.day,
        part: activePart,
        language,
        source: currentSource,
        targets,
        timeoutMs,
        ...(language === "cpp" ? { optimization: cppOpt } : {}),
      });
      setDay(res.day);
      onDayUpdated(res.day);
      const last = (res.results as AocRunResult[]).at(-1);
      if (last) {
        setSelectedRunId(last.id);
      }
    } catch (e) {
      setError(errorText(e));
    } finally {
      setRunBusy(false);
      setActiveRunId(undefined);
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

  const handleRunSelectedExample = () => {
    const ex =
      day.examples.find((e) => e.id === selectedExampleId) ?? day.examples[0];
    if (!ex) {
      setRunnerTab("examples");
      setRunnerHidden(false);
      setError("Add or extract an example test case first.");
      return;
    }
    const expected = activePart === 1 ? ex.expectedPart1 : ex.expectedPart2;
    void runTargets([
      {
        kind: "example",
        id: ex.id,
        label: ex.label,
        input: ex.input,
        ...(expected?.trim() ? { expected: expected.trim() } : {}),
      },
    ]);
  };

  const handleRunAllExamples = () => {
    if (!day.examples.length) return;
    void runTargets(
      day.examples.map((ex) => {
        const expected = activePart === 1 ? ex.expectedPart1 : ex.expectedPart2;
        return {
          kind: "example",
          id: ex.id,
          label: ex.label,
          input: ex.input,
          ...(expected?.trim() ? { expected: expected.trim() } : {}),
        };
      }),
    );
  };

  const handleRunPuzzleInput = () => {
    if (!day.puzzleInput) {
      setRunnerTab("input");
      setRunnerHidden(false);
      setError("Fetch or paste your puzzle input first.");
      return;
    }
    void runTargets([
      {
        kind: "puzzle",
        label: "Puzzle Input",
        input: day.puzzleInput,
      },
    ]);
  };

  const selectedExample =
    day.examples.find((e) => e.id === selectedExampleId) ?? day.examples[0];
  const selectedRun =
    day.runs.find((r) => r.id === selectedRunId) ?? day.runs.at(-1);
  const latestExampleRuns = useMemo(() => {
    const byId = new Map<string, AocRunResult>();
    for (const r of day.runs) {
      if (r.targetKind === "example" && r.targetId && r.part === activePart) {
        byId.set(r.targetId, r);
      }
    }
    return byId;
  }, [day.runs, activePart]);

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

  const copyText = async (id: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(""), 1500);
    } catch {
      setError("Could not copy to clipboard.");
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
  const inputBytes = new Blob([day.puzzleInput ?? ""]).size;
  const inputLines = day.puzzleInput
    ? day.puzzleInput.replace(/\r?\n$/, "").split(/\r?\n/).length
    : 0;
  const inputPreviewTruncated =
    !showFullInput && (day.puzzleInput?.length ?? 0) > 12_000;

  return (
    <div className="assessment-content aoc-workbench">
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

        <div className="workspace-panel-actions">
          <Button
            className={"workspace-toggle" + (problemHidden ? "" : " active")}
            onClick={() => setProblemHidden(!problemHidden)}
            aria-pressed={!problemHidden}
          >
            <BookOpen size={15} />
            <span>Puzzle</span>
          </Button>
          <Button
            className={"workspace-toggle" + (runnerHidden ? "" : " active")}
            onClick={() => setRunnerHidden(!runnerHidden)}
            aria-pressed={!runnerHidden}
          >
            <Terminal size={15} />
            <span>Runner</span>
          </Button>
          <Button
            className={"workspace-toggle" + (helpOpen ? " active" : "")}
            onClick={() => {
              if (!helpOpen && chatEditor.current) {
                chatEditor.requestHelp(chatEditor.current);
              }
              setHelpOpen(!helpOpen);
            }}
            aria-pressed={helpOpen}
            title={`${langCfg.helpLabel} · ⌘⇧H / Ctrl+Shift+H in the editor`}
          >
            <MessageCircle size={15} />
            <span>{langCfg.helpLabel}</span>
          </Button>
        </div>

        <div className="workspace-judge-actions">
          <Button
            className="button secondary"
            disabled={runBusy || day.examples.length === 0}
            onClick={handleRunSelectedExample}
            title="Run selected example locally"
          >
            <Play size={14} />
            <span>Run Example</span>
          </Button>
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
              disabled={!day.puzzleInput}
              onClick={handleRunPuzzleInput}
              title={
                day.puzzleInput
                  ? `Run Part ${activePart} on your puzzle input`
                  : "Fetch or paste your puzzle input first"
              }
            >
              <Play size={14} />
              <span>Run Puzzle</span>
            </Button>
          )}
        </div>
      </header>

      {(error || notice) && (
        <div className="aoc-workbench-alerts">
          {error && (
            <div role="alert" className="banner error aoc-banner">
              <span>{error}</span>
              <Button className="text-button" onClick={() => setError("")}>
                Dismiss
              </Button>
            </div>
          )}
          {notice && (
            <div role="status" className="banner aoc-banner aoc-banner-ok">
              <span>{notice}</span>
              <Button className="text-button" onClick={() => setNotice("")}>
                Dismiss
              </Button>
            </div>
          )}
        </div>
      )}

      <SplitPane
        label={`Resize AoC workbench and ${langCfg.helpLabel}`}
        storageKey="duo-aoc-help-width"
        initial={73}
        secondHidden={!helpOpen}
        first={
          <SplitPane
            label="Resize puzzle and editor"
            storageKey="duo-aoc-problem-width"
            initial={42}
            firstHidden={problemHidden}
            first={
              <Panel className="problem-pane">
                <div className="pane-title">
                  <span className="aoc-pane-title-left">
                    <BookOpen size={16} /> Day {day.day} Puzzle
                  </span>
                  <Button
                    className="button ghost compact"
                    disabled={fetchingDay}
                    onClick={() => void handleRefreshDay(true)}
                    title="Refresh puzzle HTML from adventofcode.com"
                  >
                    <RefreshCw
                      size={13}
                      className={fetchingDay ? "spin" : undefined}
                    />{" "}
                    Refresh
                  </Button>
                </div>

                {connection.kind !== "ready" && (
                  <div className="aoc-bridge-callout">
                    <div>
                      <strong>{connection.label}</strong>
                      <p className="small">{connection.detail}</p>
                    </div>
                    <Button
                      className="button secondary compact"
                      onClick={onSyncBridgeAction}
                    >
                      {connection.actionLabel}
                    </Button>
                  </div>
                )}

                <div className="problem-description aoc-description">
                  {fetchingDay && !part1HtmlSafe && (
                    <div className="empty-state">
                      <LoaderCircle className="spin" size={18} /> Loading puzzle
                      from adventofcode.com…
                    </div>
                  )}
                  {part1HtmlSafe && (
                    <div
                      dangerouslySetInnerHTML={{ __html: part1HtmlSafe }}
                    />
                  )}
                  {day.solvedAnswers.part1 && (
                    <p className="aoc-solved-pill">
                      <CheckCircle2 size={14} /> Your Part 1 answer was{" "}
                      <code>{day.solvedAnswers.part1}</code>
                    </p>
                  )}
                  {part2HtmlSafe ? (
                    <div className="aoc-part2-block">
                      <div
                        dangerouslySetInnerHTML={{ __html: part2HtmlSafe }}
                      />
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
                          Part Two unlocks after submitting the right Part One
                          answer.
                        </span>
                      </div>
                    )
                  )}
                </div>
              </Panel>
            }
            second={
              <Panel className="coding-pane">
                <div className="pane-title">
                  <span className="file-tab">
                    <Code2 size={16} /> {langCfg.filename}
                  </span>
                  <div className="aoc-editor-controls">
                    <span className="aoc-toolchain-badge" title={activeToolchain?.detail}>
                      {activeToolchain?.available
                        ? activeToolchain.detail
                        : `${langCfg.shortLabel} runner missing`}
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
                      w={84}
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
                              action: "reset-code",
                              day: day.day,
                              language,
                            });
                            setDay(res.day);
                            setSources(res.day.sources);
                            onDayUpdated(res.day);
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
                        disabled={currentSource === starters[language]}
                        onClick={() => setConfirmReset(true)}
                        title="Reset to AoC starter template"
                      >
                        <RotateCcw size={13} /> Reset
                      </Button>
                    )}
                  </div>
                </div>

                <SplitPane
                  label="Resize editor and local runner"
                  direction="vertical"
                  storageKey="duo-aoc-editor-height"
                  initial={62}
                  secondHidden={runnerHidden}
                  first={
                    <div className="editor-section">
                      <div className="editor-area">
                        <CodeEditor
                          key={`${day.day}-${language}`}
                          value={currentSource}
                          language={language}
                          onEdit={(val) => {
                            setSources((prev) => ({ ...prev, [language]: val }));
                            scheduleCodeSave(language, val, activePart);
                          }}
                          onContextChange={chatEditor.onChange}
                          onAskHelp={(ctx) => {
                            chatEditor.requestHelp(ctx);
                            setHelpOpen(true);
                          }}
                          diagnosticsRetry={diagnosticsRetry}
                          onDiagnostics={(count, status, detail) => {
                            setDiagnosticErrors(count);
                            setDiagnosticStatus(status);
                            setDiagnosticDetail(detail ?? "");
                          }}
                        />
                      </div>
                      <div className="editor-status">
                        <span>{saveState}</span>
                        <span
                          className={diagnosticErrors ? "error-text" : ""}
                          role="status"
                        >
                          <span title={diagnosticDetail || undefined}>
                            {diagnosticStatus}
                          </span>
                          {(diagnosticStatus === "Java checks unavailable" ||
                            diagnosticStatus ===
                              "C++26 checks unavailable") && (
                            <Button
                              className="button ghost compact"
                              onClick={() =>
                                setDiagnosticsRetry((v) => v + 1)
                              }
                            >
                              Retry {langCfg.shortLabel} checks
                            </Button>
                          )}
                        </span>
                        <span>
                          Part {activePart} · {langCfg.badge}
                        </span>
                      </div>
                    </div>
                  }
                  second={
                    <div className="test-area aoc-runner-area">
                      <Tabs
                        id={workbenchTabsId}
                        className="duo-test-tabs"
                        value={runnerTab}
                        onChange={(v) =>
                          setRunnerTab(
                            (v as typeof runnerTab) ?? "examples",
                          )
                        }
                      >
                        <Tabs.List aria-label="Local runner tabs">
                          <Tabs.Tab
                            value="examples"
                            rightSection={
                              day.examples.length > 0 ? (
                                <Badge size="xs" variant="light">
                                  {day.examples.length}
                                </Badge>
                              ) : undefined
                            }
                          >
                            Examples
                          </Tabs.Tab>
                          <Tabs.Tab
                            value="input"
                            rightSection={
                              day.puzzleInput ? (
                                <Badge size="xs" color="mint" variant="light">
                                  {inputLines}L
                                </Badge>
                              ) : undefined
                            }
                          >
                            Puzzle Input
                          </Tabs.Tab>
                          <Tabs.Tab
                            value="output"
                            rightSection={
                              day.runs.length > 0 ? (
                                <Badge size="xs" variant="light">
                                  {day.runs.length}
                                </Badge>
                              ) : undefined
                            }
                          >
                            Output & Submit
                          </Tabs.Tab>
                          <Tabs.Tab
                            value="submissions"
                            rightSection={
                              day.submissions.length > 0 ? (
                                <Badge size="xs" variant="light">
                                  {day.submissions.length}
                                </Badge>
                              ) : undefined
                            }
                          >
                            Submissions
                          </Tabs.Tab>
                          <span className="judge-label">
                            Local {langCfg.shortLabel} runner
                          </span>
                        </Tabs.List>
                      </Tabs>

                      <div className="test-scroll">
                        {runnerTab === "examples" && (
                          <div className="aoc-examples-pane">
                            <div className="case-toolbar">
                              <span>
                                {day.examples.length} example{" "}
                                {day.examples.length === 1 ? "case" : "cases"}
                              </span>
                              <div className="aoc-inline-actions">
                                <Button
                                  className="button secondary compact"
                                  disabled={
                                    runBusy || day.examples.length === 0
                                  }
                                  onClick={handleRunAllExamples}
                                >
                                  <Play size={12} /> Run all examples
                                </Button>
                                <Button
                                  className="button ghost compact"
                                  onClick={() => {
                                    const nextId = `ex-${Date.now()}`;
                                    const next = [
                                      ...day.examples,
                                      {
                                        id: nextId,
                                        label: `Custom ${day.examples.length + 1}`,
                                        input: "",
                                      },
                                    ];
                                    setSelectedExampleId(nextId);
                                    void saveExamples(next);
                                  }}
                                >
                                  <Plus size={12} /> Add case
                                </Button>
                              </div>
                            </div>

                            {day.examples.length > 0 && (
                              <div className="aoc-example-pills">
                                {day.examples.map((ex) => {
                                  const lastExRun = latestExampleRuns.get(
                                    ex.id,
                                  );
                                  return (
                                    <button
                                      key={ex.id}
                                      type="button"
                                      className={
                                        "aoc-example-pill" +
                                        (selectedExample?.id === ex.id
                                          ? " active"
                                          : "")
                                      }
                                      onClick={() =>
                                        setSelectedExampleId(ex.id)
                                      }
                                    >
                                      <span>{ex.label}</span>
                                      {lastExRun?.status === "ok" &&
                                        lastExRun.matched === true && (
                                          <CheckCircle2
                                            size={13}
                                            className="positive"
                                          />
                                        )}
                                      {lastExRun?.status === "ok" &&
                                        lastExRun.matched === false && (
                                          <AlertCircle
                                            size={13}
                                            className="error-text"
                                          />
                                        )}
                                    </button>
                                  );
                                })}
                              </div>
                            )}

                            {selectedExample ? (
                              <div className="aoc-example-editor">
                                <div className="aoc-example-row">
                                  <TextInput
                                    aria-label="Example label"
                                    value={selectedExample.label}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const next = day.examples.map((ex) =>
                                        ex.id === selectedExample.id
                                          ? { ...ex, label: val }
                                          : ex,
                                      );
                                      setDay((d) => ({ ...d, examples: next }));
                                    }}
                                    onBlur={() =>
                                      void saveExamples(day.examples)
                                    }
                                  />
                                  <TextInput
                                    aria-label={`Expected Part ${activePart}`}
                                    placeholder={`Expected Part ${activePart} (optional)`}
                                    value={
                                      (activePart === 1
                                        ? selectedExample.expectedPart1
                                        : selectedExample.expectedPart2) ?? ""
                                    }
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const next = day.examples.map((ex) =>
                                        ex.id === selectedExample.id
                                          ? {
                                              ...ex,
                                              ...(activePart === 1
                                                ? { expectedPart1: val }
                                                : { expectedPart2: val }),
                                            }
                                          : ex,
                                      );
                                      setDay((d) => ({ ...d, examples: next }));
                                    }}
                                    onBlur={() =>
                                      void saveExamples(day.examples)
                                    }
                                  />
                                  <Button
                                    className="button ghost compact"
                                    aria-label="Remove example"
                                    onClick={() => {
                                      const next = day.examples.filter(
                                        (ex) => ex.id !== selectedExample.id,
                                      );
                                      setSelectedExampleId(next[0]?.id ?? "");
                                      void saveExamples(next);
                                    }}
                                  >
                                    <Trash2 size={13} />
                                  </Button>
                                </div>
                                <Textarea
                                  aria-label="Example input"
                                  className="aoc-mono-textarea"
                                  rows={5}
                                  spellCheck={false}
                                  value={selectedExample.input}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    const next = day.examples.map((ex) =>
                                      ex.id === selectedExample.id
                                        ? { ...ex, input: val }
                                        : ex,
                                    );
                                    setDay((d) => ({ ...d, examples: next }));
                                  }}
                                  onBlur={() => void saveExamples(day.examples)}
                                />
                              </div>
                            ) : (
                              <div className="empty-state">
                                <FlaskConical size={18} />
                                No example blocks extracted yet. Refresh the
                                puzzle or add a custom test case.
                              </div>
                            )}
                          </div>
                        )}

                        {runnerTab === "input" && (
                          <div className="aoc-input-pane">
                            <div className="case-toolbar">
                              <span>
                                {day.puzzleInput
                                  ? `${inputLines} lines · ${(inputBytes / 1024).toFixed(1)} KB (${day.puzzleInputSource === "bridge" ? "fetched from AoC" : "manual"})`
                                  : "No puzzle input saved yet"}
                              </span>
                              <div className="aoc-inline-actions">
                                <Button
                                  className="button secondary compact"
                                  disabled={
                                    fetchingInput ||
                                    connection.kind !== "ready"
                                  }
                                  onClick={() => void handleFetchPuzzleInput()}
                                >
                                  <RefreshCw
                                    size={12}
                                    className={
                                      fetchingInput ? "spin" : undefined
                                    }
                                  />{" "}
                                  Fetch from AoC
                                </Button>
                                <Button
                                  className="button ghost compact"
                                  onClick={() => {
                                    setInputDraft(day.puzzleInput ?? "");
                                    setManualInputMode(!manualInputMode);
                                  }}
                                >
                                  <Edit3 size={12} />{" "}
                                  {manualInputMode
                                    ? "Cancel edit"
                                    : "Paste / Edit"}
                                </Button>
                                {day.puzzleInput && (
                                  <Button
                                    className="button ghost compact"
                                    onClick={() =>
                                      void copyText(
                                        "input",
                                        day.puzzleInput ?? "",
                                      )
                                    }
                                  >
                                    {copiedId === "input" ? (
                                      <Check size={12} />
                                    ) : (
                                      <Copy size={12} />
                                    )}{" "}
                                    Copy
                                  </Button>
                                )}
                              </div>
                            </div>

                            {manualInputMode || !day.puzzleInput ? (
                              <div className="aoc-manual-input-box">
                                <Textarea
                                  aria-label="Puzzle input"
                                  className="aoc-mono-textarea"
                                  rows={7}
                                  spellCheck={false}
                                  placeholder="Paste your personalized puzzle input here (or sign in via Cue2Code Local Bridge to fetch it automatically)…"
                                  value={inputDraft}
                                  onChange={(e) =>
                                    setInputDraft(e.target.value)
                                  }
                                />
                                <div className="aoc-inline-actions">
                                  <Button
                                    className="button primary compact"
                                    disabled={!inputDraft}
                                    onClick={() => void handleSaveManualInput()}
                                  >
                                    Save puzzle input
                                  </Button>
                                </div>
                              </div>
                            ) : (
                              <div className="aoc-input-preview">
                                <pre>
                                  <code>
                                    {inputPreviewTruncated
                                      ? `${day.puzzleInput.slice(0, 12_000)}\n… (${day.puzzleInput.length - 12_000} more chars)`
                                      : day.puzzleInput}
                                  </code>
                                </pre>
                                {inputPreviewTruncated && (
                                  <Button
                                    className="text-button"
                                    onClick={() => setShowFullInput(true)}
                                  >
                                    Show full input
                                  </Button>
                                )}
                              </div>
                            )}
                          </div>
                        )}

                        {runnerTab === "output" && (
                          <div className="aoc-output-pane">
                            {runBusy && (
                              <div className="aoc-running-row">
                                <LoaderCircle size={15} className="spin" />
                                <span>
                                  Compiling & running Part {activePart} locally
                                  via {langCfg.shortLabel}…
                                </span>
                                <Button
                                  className="button secondary compact stop-agent"
                                  onClick={() => void handleStopRun()}
                                >
                                  <Square size={11} fill="currentColor" /> Stop
                                </Button>
                              </div>
                            )}

                            {selectedRun ? (
                              <>
                                <div className="result-heading">
                                  <strong
                                    className={
                                      selectedRun.status === "ok"
                                        ? selectedRun.matched === false
                                          ? "error-text"
                                          : "positive"
                                        : "error-text"
                                    }
                                  >
                                    {selectedRun.status === "ok" ? (
                                      selectedRun.matched === false ? (
                                        <AlertCircle size={15} />
                                      ) : (
                                        <CheckCircle2 size={15} />
                                      )
                                    ) : (
                                      <AlertTriangle size={15} />
                                    )}
                                    {selectedRun.targetLabel} · Part{" "}
                                    {selectedRun.part} ·{" "}
                                    {selectedRun.status === "ok"
                                      ? selectedRun.matched === true
                                        ? "Matched expected"
                                        : selectedRun.matched === false
                                          ? "Mismatch"
                                          : "Completed"
                                      : selectedRun.status}
                                  </strong>
                                  <Select
                                    aria-label="Local run history"
                                    size="xs"
                                    w={230}
                                    allowDeselect={false}
                                    value={selectedRun.id}
                                    onChange={(v) => v && setSelectedRunId(v)}
                                    data={[...day.runs].reverse().map((r) => ({
                                      value: r.id,
                                      label: `${r.targetLabel} (P${r.part} ${languageConfig(r.language).shortLabel}) · ${new Date(r.ranAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}`,
                                    }))}
                                  />
                                </div>

                                <div className="aoc-timing-row">
                                  {selectedRun.compileMs !== undefined && (
                                    <span>
                                      Compile: {selectedRun.compileMs} ms
                                    </span>
                                  )}
                                  {selectedRun.runMs !== undefined && (
                                    <span>Run: {selectedRun.runMs} ms</span>
                                  )}
                                  {selectedRun.expected !== undefined && (
                                    <span>
                                      Expected:{" "}
                                      <code>{selectedRun.expected}</code>
                                    </span>
                                  )}
                                </div>

                                {selectedRun.status === "ok" && (
                                  <div className="aoc-answer-card">
                                    <div>
                                      <span className="small">
                                        Computed Answer (Part {selectedRun.part})
                                      </span>
                                      <code className="aoc-answer-value">
                                        {selectedRun.answer || "(empty)"}
                                      </code>
                                    </div>
                                    <div className="aoc-inline-actions">
                                      <Button
                                        className="button secondary compact"
                                        disabled={!selectedRun.answer}
                                        onClick={() =>
                                          void copyText(
                                            "answer",
                                            selectedRun.answer ?? "",
                                          )
                                        }
                                      >
                                        {copiedId === "answer" ? (
                                          <Check size={12} />
                                        ) : (
                                          <Copy size={12} />
                                        )}{" "}
                                        Copy
                                      </Button>
                                      {selectedRun.targetKind === "puzzle" &&
                                        selectedRun.part === activePart && (
                                          <Button
                                            className="button primary compact"
                                            disabled={
                                              submitBusy ||
                                              connection.kind !== "ready" ||
                                              !guardrails.canSubmit
                                            }
                                            title={
                                              connection.kind !== "ready"
                                                ? "Sign in via Cue2Code Local Bridge to submit"
                                                : guardrails.blockReason
                                            }
                                            onClick={() =>
                                              void handleSubmitAnswer(
                                                selectedRun.answer ?? "",
                                              )
                                            }
                                          >
                                            <Send size={12} /> Submit Part{" "}
                                            {activePart}
                                          </Button>
                                        )}
                                    </div>
                                  </div>
                                )}

                                {selectedRun.compileError && (
                                  <div className="aoc-error-box">
                                    <strong>Compiler error</strong>
                                    <pre>
                                      <code>{selectedRun.compileError}</code>
                                    </pre>
                                  </div>
                                )}

                                {selectedRun.stderr && (
                                  <div className="aoc-error-box">
                                    <strong>
                                      stderr
                                      {selectedRun.stderrTruncated
                                        ? " (truncated at 256 KB)"
                                        : ""}
                                    </strong>
                                    <pre>
                                      <code>{selectedRun.stderr}</code>
                                    </pre>
                                  </div>
                                )}

                                {selectedRun.stdout && (
                                  <div className="aoc-stdout-box">
                                    <strong>
                                      Console output (stdout)
                                      {selectedRun.stdoutTruncated
                                        ? " (truncated at 256 KB)"
                                        : ""}
                                    </strong>
                                    <pre>
                                      <code>{selectedRun.stdout}</code>
                                    </pre>
                                  </div>
                                )}
                              </>
                            ) : (
                              !runBusy && (
                                <div className="results-empty">
                                  <strong>No local runs yet.</strong>
                                  <p>
                                    Run an example or your puzzle input to
                                    compute an answer locally with{" "}
                                    {langCfg.shortLabel}.
                                  </p>
                                </div>
                              )
                            )}

                            <div className="aoc-submit-bar">
                              <div className="aoc-submit-inputs">
                                <TextInput
                                  aria-label={`Submit Part ${activePart} answer`}
                                  placeholder={`Manual Part ${activePart} answer (or run Puzzle Input above)…`}
                                  value={customAnswer}
                                  onChange={(e) =>
                                    setCustomAnswer(e.target.value)
                                  }
                                />
                                <Button
                                  className="button secondary"
                                  disabled={
                                    submitBusy ||
                                    connection.kind !== "ready" ||
                                    !guardrails.canSubmit
                                  }
                                  onClick={() =>
                                    void handleSubmitAnswer(
                                      activeAnswerCandidate,
                                    )
                                  }
                                >
                                  <Send size={13} />
                                  {submitBusy
                                    ? "Submitting…"
                                    : `Submit Part ${activePart}`}
                                </Button>
                              </div>
                              {(guardrails.blockReason ||
                                guardrails.minExclusive !== undefined ||
                                guardrails.maxExclusive !== undefined) && (
                                <p className="small aoc-guardrail-note">
                                  {guardrails.blockReason && (
                                    <span className="error-text">
                                      {guardrails.blockReason}{" "}
                                    </span>
                                  )}
                                  {guardrails.minExclusive !== undefined && (
                                    <span>
                                      Known &gt; {guardrails.minExclusive}{" "}
                                    </span>
                                  )}
                                  {guardrails.maxExclusive !== undefined && (
                                    <span>
                                      Known &lt; {guardrails.maxExclusive}
                                    </span>
                                  )}
                                </p>
                              )}
                            </div>
                          </div>
                        )}

                        {runnerTab === "submissions" && (
                          <div className="aoc-submissions-pane">
                            {day.submissions.length === 0 ? (
                              <div className="results-empty">
                                <strong>No submissions yet for Day {day.day}.</strong>
                                <p>
                                  Answers submitted to adventofcode.com (and
                                  too-low / too-high hints) are tracked here.
                                </p>
                              </div>
                            ) : (
                              <div className="aoc-submissions-list">
                                {[...day.submissions].reverse().map((s) => (
                                  <div
                                    key={s.id}
                                    className="aoc-submission-row"
                                  >
                                    <div className="aoc-submission-head">
                                      <span className="aoc-submission-part">
                                        Part {s.part}
                                      </span>
                                      <code>{s.answer}</code>
                                      <span
                                        className={verdictBadgeClass(s.verdict)}
                                      >
                                        {verdictLabel(s.verdict)}
                                      </span>
                                      <span className="small">
                                        {new Date(
                                          s.submittedAt,
                                        ).toLocaleTimeString([], {
                                          hour: "2-digit",
                                          minute: "2-digit",
                                        })}
                                      </span>
                                    </div>
                                    {s.message && (
                                      <p className="small">{s.message}</p>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </div>
                  }
                />
              </Panel>
            }
          />
        }
        second={
          <AocHelpChat
            day={day.day}
            language={language}
            open={helpOpen}
            entries={day.help}
            onChange={(help) => setDay((prev) => ({ ...prev, help }))}
            onClose={() => setHelpOpen(false)}
            editor={chatEditor}
          />
        }
      />
    </div>
  );
}
