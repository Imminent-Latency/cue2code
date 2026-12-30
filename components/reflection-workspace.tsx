"use client";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import dynamic from "next/dynamic";
import { Modal, Select, Tabs } from "@mantine/core";
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Check,
  Code2,
  Flag,
  LoaderCircle,
  LocateFixed,
  MessagesSquare,
  Pause,
  Play,
  Repeat2,
  RotateCcw,
  Send,
  Square,
} from "lucide-react";
import { Button } from "./ui";
import { ChatComposer } from "./chat";
import { SplitPane } from "./split-pane";
import { FileTypeIcon } from "@cue2code/workbench";
import { useEditorPreferences } from "@cue2code/workbench/ext/settings";
import {
  resolveEditorTheme,
  resolveEffectiveUiTheme,
  resolveWorkbenchThemeTokens,
  workbenchThemeStyle,
} from "@cue2code/code-editor";
import CoachText from "./coach-text";
import {
  AiFeedbackPrompt,
  SessionFeedbackModal,
  useAiFeedbackLookup,
} from "./feedback";
import {
  ReportProblemButton,
  useRegisterReportContext,
} from "./report-problem";
import AgentActivity from "./agent-activity";
import ResearchSources from "./research-sources";
import { JavaHelpLog } from "./java-help";
import { ApproachContext, DevelopmentSummary } from "./reflection-development";
import QuestionReviewDetails from "./question-review-details";
import { useEditorChat } from "./use-editor-chat";
import { SavedCodeContext } from "./chat-code-context";
import {
  TimelineInspectorCard,
  TimelineOverlayTrack,
  useAttemptReviewFlags,
} from "./timeline-markers";
import {
  buildTimelineProjection,
  type TimelineSelection,
} from "@/lib/timeline-markers";
import ReflectionIntakeForm from "./reflection-intake";
import { needsReflectionIntake } from "@/lib/reflection-intake";
import { attemptCompletionSummary } from "@/lib/assessment-completion";
import type { CoachRequest } from "./focused-learning";
import type { Attempt, ReflectionMessage, ReplayFocus } from "@/lib/types";
import { replay } from "@/lib/recording";
import { pauseMetadata, solvingTime } from "@/lib/assessment-time";
import { computeRedoPlan, computeRevisitPlan } from "@/lib/revisit-clock";
import { canTransitionToComplete } from "@/lib/skill-ratings";
import {
  buildReflectionControlsState,
  focusTimes,
  coachReplayState,
  isDebriefReady,
  replayPauseSequence,
  latestReflection,
  pendingReflection,
  playbackPosition,
  recordingDuration,
  reflectionReady,
  timeAtSequence,
} from "@/lib/reflection";
import { migrateLegacyDuoStorage } from "@/lib/browser-data";
import { languageConfig } from "@/lib/languages";
import AttemptTimeBreakdown from "./attempt-time-breakdown";
const CodeEditor = dynamic(() => import("./code-editor"), { ssr: false });
const ProblemDescription = dynamic(() => import("./problem-description"), {
  ssr: false,
});
const time = (ms: number) =>
  `${Math.floor(ms / 60000)
    .toString()
    .padStart(2, "0")}:${Math.floor((ms / 1000) % 60)
    .toString()
    .padStart(2, "0")}`;

export default function ReflectionWorkspace({
  attempt: a,
  priorRounds = [],
  busy,
  stopping = false,
  onAgent,
  onStopAgent,
  onMutate,
  onHome,
  onRevisit,
  onError,
}: {
  attempt: Attempt;
  priorRounds?: Attempt[];
  busy: boolean;
  stopping?: boolean;
  onAgent: (
    action: "evaluate" | "coach" | "reflect" | "prepare",
    message?: CoachRequest,
  ) => Promise<boolean>;
  onStopAgent?: (opts?: {
    discardPending?: boolean;
    scope?: "reflection" | "coaching";
  }) => Promise<
    { stopped: boolean; discarded: { id: string; text: string } | null } | undefined
  >;
  onMutate: (body: unknown) => Promise<void>;
  onHome: () => void;
  onLearn?: () => void;
  onRevisit?: (opts?: {
    budgetMs?: number;
    startFrom?: "last" | "starter";
  }) => Promise<void> | void;
  onError: (error: unknown) => void;
}) {
  const chainRounds = useMemo(() => {
    const seen = new Set<string>();
    const ordered: Attempt[] = [];
    for (const round of priorRounds) {
      if (round.id === a.id || seen.has(round.id)) continue;
      seen.add(round.id);
      ordered.push(round);
    }
    ordered.push(a);
    return ordered;
  }, [priorRounds, a]);
  const priorRoundList = useMemo(() => chainRounds.slice(0, -1), [chainRounds]);
  const [activeReplayId, setActiveReplayId] = useState(a.id);
  useEffect(() => {
    setActiveReplayId(a.id);
  }, [a.id]);
  const replayAttempt =
    chainRounds.find((round) => round.id === activeReplayId) ?? a;
  const total = recordingDuration(replayAttempt);
  const pauses = pauseMetadata(replayAttempt);
  const eventTimes = useMemo(
    () =>
      replayAttempt.events.map((e) => ({
        seq: e.seq,
        elapsedMs: solvingTime(replayAttempt, e.at),
      })),
    [replayAttempt.events, replayAttempt.pauses, replayAttempt.endedAt],
  );
  const [playhead, setPlayhead] = useState(() => recordingDuration(a));
  const [selectedSeq, setSelectedSeq] = useState<number | null>(a.lastSeq);
  const [range, setRange] = useState<[number, number]>(() => [
    0,
    recordingDuration(a),
  ]);
  const [playing, setPlaying] = useState(false);
  const [playbackEpoch, setPlaybackEpoch] = useState(0);
  const [focusOwner, setFocusOwner] = useState<string>();
  const [loop, setLoop] = useState(false);
  const [speed, setSpeed] = useState("2");
  const [diff, setDiff] = useState(false);
  const [follow, setFollow] = useState(true);
  const [preferencesReady, setPreferencesReady] = useState(false);
  const [leftPane, setLeftPane] = useState<"code" | "problem">("code");
  const [tab, setTab] = useState<string | null>("conversation");
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [movingOn, setMovingOn] = useState(false);
  const [savingIntake, setSavingIntake] = useState(false);
  const hasDraft = draft.trim().length > 0;
  const [focused, setFocused] = useState<ReplayFocus | null>(null);
  const [selectedTimelineId, setSelectedTimelineId] = useState<string>();
  const started = useRef(new Set<string>());
  const followed = useRef<string | undefined>(undefined);
  const request = useRef<
    (CoachRequest & { fromDraft: boolean }) | undefined
  >(undefined);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const last = latestReflection(a);
  const pending = pendingReflection(a);
  const messages = a.reflection?.messages ?? [];
  const ready = reflectionReady(a);
  const closed = a.phase === "complete";
  const needsIntake = needsReflectionIntake(a);
  const intakeActive = needsIntake && !closed;
  const preparing = !last && !a.reflection?.analysisReady;
  const waitingJudge = a.jobs.some((j) =>
    ["sending", "judging"].includes(j.state),
  );
  // Legacy reports remain preserved, but are not presented as the new reflection.
  const evaluation = last
    ? a.evaluations[last.evaluationRevision ?? a.evaluations.length - 1]
    : undefined;
  const debriefReady = isDebriefReady(evaluation);
  const autoDebriefRef = useRef<number | undefined>(undefined);
  useEffect(() => {
    if (
      tab === "takeaways" &&
      ready &&
      !busy &&
      !waitingJudge &&
      !closed &&
      evaluation &&
      !debriefReady &&
      evaluation.debriefStatus !== "failed" &&
      autoDebriefRef.current !== evaluation.createdAt
    ) {
      autoDebriefRef.current = evaluation.createdAt;
      void onAgent("evaluate");
    }
  }, [tab, ready, busy, waitingJudge, closed, evaluation, debriefReady, onAgent]);
  const controls = buildReflectionControlsState({
    last,
    evaluation,
    ready,
    closed,
    busy,
    pending: Boolean(pending),
    optimizationDeferredAt: a.reflection?.optimizationDeferredAt,
    incomplete: attemptCompletionSummary(a).incomplete,
  });
  const replayLast = latestReflection(replayAttempt);
  const replayEvaluation = replayLast
    ? replayAttempt.evaluations[
        replayLast.evaluationRevision ?? replayAttempt.evaluations.length - 1
      ]
    : replayAttempt.evaluations[replayAttempt.evaluations.length - 1];
  const reviewFlags = useAttemptReviewFlags(replayAttempt.id);
  const timeline = useMemo(
    () =>
      buildTimelineProjection(replayAttempt, replayEvaluation, reviewFlags),
    [replayAttempt, replayEvaluation, reviewFlags],
  );
  const [editorPreferences] = useEditorPreferences();
  const wbTokens = useMemo(() => {
    const resolvedEditor = resolveEditorTheme(editorPreferences.theme);
    const effectiveUi = resolveEffectiveUiTheme(editorPreferences);
    return resolveWorkbenchThemeTokens(editorPreferences.theme, [], {
      includeDefault: resolvedEditor !== effectiveUi,
    });
  }, [editorPreferences]);
  const wbStyle = useMemo(
    () => workbenchThemeStyle(wbTokens),
    [wbTokens],
  );
  const selectedTimelineItem = useMemo(
    () => timeline.chronologicalItems.find((x) => x.id === selectedTimelineId),
    [timeline.chronologicalItems, selectedTimelineId],
  );
  const seq =
    selectedSeq ??
    eventTimes.findLast((e) => e.elapsedMs <= playhead)?.seq ??
    0;
  const lang = languageConfig(a.language);
  const replayLang = languageConfig(replayAttempt.language);
  const code = useMemo(() => replay(replayAttempt, seq), [replayAttempt, seq]);
  const chatEditor = useEditorChat(code, replayLang.id);
  const [sessionFeedbackModalOpen, setSessionFeedbackModalOpen] =
    useState(false);
  const [leaveModalOpen, setLeaveModalOpen] = useState(false);
  const [leavingAction, setLeavingAction] = useState<"defer" | "skip" | null>(
    null,
  );
  const { itemsByKey: feedbackByKey, ensureAttempt } = useAiFeedbackLookup();
  useEffect(() => {
    for (const round of chainRounds) ensureAttempt(round.id);
  }, [ensureAttempt, chainRounds]);
  useRegisterReportContext(`reflection:${a.id}`, () => ({
    view: "reflection",
    attemptId: a.id,
    problemTitle: a.problem.title,
    codeSnapshot: {
      source: code,
      language: replayLang.id,
      filePath: replayLang.filename,
    },
  }));
  useEffect(() => {
    if (chatEditor.focusRequest) input.current?.focus();
  }, [chatEditor.focusRequest]);
  const compareSeq =
    focused && focused.endSeq > focused.startSeq
      ? focused.startSeq
      : Math.max(0, seq - 1);
  const event = replayAttempt.events.find((e) => e.seq === seq);
  const safe = (fn: () => Promise<void>) => void fn().catch(onError);
  const hasReflectionReply = messages.some(
    (m) => m.role === "assistant" && m.kind !== "intake",
  );
  const revisitPlan = useMemo(
    () => computeRevisitPlan(a),
    [
      a.budgetMs,
      a.createdAt,
      a.endedAt,
      a.pauses,
      a.phase,
      a.deadline,
      a.evaluations,
      a.reflection,
    ],
  );
  // Long chains arrive without their oldest rounds, so the first attempt may be missing.
  const firstAttempt = chainRounds.find((round) => !round.revisitOf);
  const redoClock = firstAttempt
    ? `a fresh ${computeRedoPlan(firstAttempt).minutes}-minute clock`
    : "a fresh clock";
  const canStartRevisit = Boolean(
    onRevisit &&
      a.sealed &&
      !intakeActive &&
      canTransitionToComplete(a) &&
      (closed || hasReflectionReply),
  );
  const revisitSlot = !canStartRevisit || !controls.suggestInlineRevisit
    ? null
    : closed
      ? "closed"
      : controls.showOptimizationCard
        ? "optimization"
        : controls.showContinuationCard
          ? "continuation"
          : ready
            ? "ready"
            : null;
  const roundVerdict = (round: Attempt): string | null =>
    attemptCompletionSummary(round).latestSubmitVerdict;
  const revisitButton = canStartRevisit ? (
    <Button
      className={
        !revisitSlot
          ? "button secondary reflection-toolbar-revisit"
          : "button secondary"
      }
      disabled={busy || sending || movingOn || !!pending}
      title={
        revisitPlan.clockSource === "remaining"
          ? `Start an unrated revisit in the editor with your code and ${revisitPlan.minutes} min remaining`
          : `Start an unrated revisit in the editor with your code and a ${revisitPlan.minutes}-minute bonus clock`
      }
      onClick={() =>
        safe(async () => {
          await onRevisit!({ budgetMs: revisitPlan.budgetMs });
        })
      }
    >
      <Code2 size={14} />
      {revisitPlan.label}
    </Button>
  ) : null;
  const redoButton = canStartRevisit ? (
    <Button
      className="button secondary reflection-toolbar-revisit"
      disabled={busy || sending || movingOn || !!pending}
      title={`Solve this problem again from the starter code. Unrated, with ${redoClock}.`}
      onClick={() =>
        safe(async () => {
          await onRevisit!({ startFrom: "starter" });
        })
      }
    >
      <RotateCcw size={14} />
      Redo from blank
    </Button>
  ) : null;
  const hasRatedReflectionSession = Boolean(
    feedbackByKey[`reflection-session:${a.id}`],
  );
  const completeAndExitReflection = () =>
    safe(async () => {
      if (movingOn) return;
      setMovingOn(true);
      setPlaying(false);
      try {
        if (!closed) await onMutate({ action: "complete" });
        onHome();
      } finally {
        setMovingOn(false);
      }
    });
  const handleMoveOn = () => {
    if (hasReflectionReply && !closed && !hasRatedReflectionSession) {
      setSessionFeedbackModalOpen(true);
      return;
    }
    completeAndExitReflection();
  };
  const deferAndExitReflection = () =>
    safe(async () => {
      if (leavingAction || movingOn) return;
      setLeavingAction("defer");
      setPlaying(false);
      try {
        if (!closed) await onMutate({ action: "defer-reflection" });
        setLeaveModalOpen(false);
        onHome();
      } finally {
        setLeavingAction(null);
      }
    });
  const skipAndExitReflection = () =>
    safe(async () => {
      if (leavingAction || movingOn) return;
      setLeavingAction("skip");
      setPlaying(false);
      try {
        if (!closed) await onMutate({ action: "complete" });
        setLeaveModalOpen(false);
        onHome();
      } finally {
        setLeavingAction(null);
      }
    });
  const handleBackClick = () => {
    if (closed || intakeActive) {
      setPlaying(false);
      onHome();
      return;
    }
    setLeaveModalOpen(true);
  };
  const handleStop = async (discardPending = true) => {
    const res = await onStopAgent?.({ discardPending, scope: "reflection" });
    if (res?.discarded?.text) {
      request.current = undefined;
      setDraft(res.discarded.text);
      requestAnimationFrame(() => input.current?.focus());
    } else if (res?.stopped) {
      request.current = undefined;
      requestAnimationFrame(() => input.current?.focus());
    }
  };
  const seek = (at: number) => {
    setPlayhead(at);
    setSelectedSeq(null);
  };
  const selectReplayRound = (
    target: Attempt,
    focusToShow?: ReplayFocus,
    owner?: string,
    autoplay = true,
    revealCode = true,
  ) => {
    const targetTotal = recordingDuration(target);
    setActiveReplayId(target.id);
    if (revealCode) setLeftPane("code");
    setSelectedTimelineId(undefined);
    setDiff(false);
    setPlaybackEpoch((n) => n + 1);
    if (!focusToShow) {
      setFocused(null);
      setFocusOwner(undefined);
      setRange([0, targetTotal]);
      setLoop(false);
      setPlaying(false);
      setSelectedSeq(target.lastSeq);
      setPlayhead(targetTotal);
      return;
    }
    const state = coachReplayState(target, focusToShow);
    const [start, end] = state.range;
    setFocused(focusToShow);
    setFocusOwner(owner);
    setSelectedSeq(autoplay ? state.seq : focusToShow.startSeq);
    setPlayhead(autoplay ? state.at : start);
    if (focusToShow.startSeq !== focusToShow.endSeq) {
      setRange([start, end]);
      setLoop(autoplay && state.loop);
      setPlaying(autoplay && state.playing);
    } else {
      setRange([0, targetTotal]);
      setLoop(false);
      setPlaying(false);
    }
  };
  const showFocus = (
    focus: ReplayFocus,
    autoplay = true,
    owner?: string,
    revealCode = true,
    target: Attempt = replayAttempt,
  ) => {
    selectReplayRound(target, focus, owner, autoplay, revealCode);
  };
  const jumpToSeq = (targetSeq: number) => {
    const bounded = Math.max(0, Math.min(replayAttempt.lastSeq, targetSeq));
    setPlaying(false);
    setDiff(false);
    setSelectedSeq(bounded);
    setPlayhead(timeAtSequence(replayAttempt, bounded));
  };
  const selectTimelineItem = (item: TimelineSelection) => {
    const hasSpan = item.endSeq > item.startSeq;
    const focus: ReplayFocus = {
      startSeq: item.startSeq,
      endSeq: item.endSeq,
      pauseSeq: item.pauseSeq ?? null,
      mode: hasSpan ? "range" : "snapshot",
      label: item.label,
    };
    showFocus(focus, false, undefined, true, replayAttempt);
    if (hasSpan) {
      const inspectSeq = item.pauseSeq ?? item.endSeq;
      setSelectedSeq(inspectSeq);
      setPlayhead(timeAtSequence(replayAttempt, inspectSeq));
    }
    setSelectedTimelineId(item.id);
  };
  const pauseAtFocus = (
    focus: ReplayFocus,
    target: Attempt = replayAttempt,
  ) => {
    const seqToPause = replayPauseSequence(target, focus);
    setActiveReplayId(target.id);
    setPlaying(false);
    setDiff(false);
    setSelectedSeq(seqToPause);
    setPlayhead(timeAtSequence(target, seqToPause));
  };
  const isPlayingFocus = (
    id: string,
    focus: ReplayFocus,
    target: Attempt = replayAttempt,
  ) => {
    if (replayAttempt.id !== target.id) return false;
    const [start, end] = focusTimes(target, focus);
    return (
      playing && focusOwner === id && range[0] === start && range[1] === end
    );
  };
  const canReplayFocus = (
    focus: ReplayFocus,
    target: Attempt = replayAttempt,
  ) => coachReplayState(target, focus).playing;
  useEffect(() => {
    migrateLegacyDuoStorage();
    try {
      setFollow(localStorage.getItem("c2c-reflection-follow") !== "false");
    } catch {}
    setPreferencesReady(true);
  }, []);
  useEffect(() => {
    if (busy || waitingJudge || closed || last || leavingAction || movingOn)
      return;
    const action = preparing
      ? "prepare"
      : a.reflection?.intake
        ? "reflect"
        : undefined;
    if (!action || started.current.has(action)) return;
    started.current.add(action);
    void onAgent(action);
  }, [
    busy,
    waitingJudge,
    closed,
    last,
    leavingAction,
    movingOn,
    preparing,
    a.reflection?.intake,
    onAgent,
  ]);
  useEffect(() => {
    if (
      !preferencesReady ||
      !follow ||
      !last?.focus ||
      followed.current === last.id
    )
      return;
    followed.current = last.id;
    showFocus(last.focus, true, last.id, false, a);
  }, [last?.id, follow, preferencesReady]);
  useEffect(() => {
    if (request.current && messages.some((m) => m.id === request.current!.id)) {
      if (request.current.fromDraft) {
        setDraft("");
      }
      request.current = undefined;
    }
    const end = bottom.current;
    end?.scrollIntoView({ block: "nearest" });
    const list = end?.parentElement;
    if (!end || !list) return;
    // Reply activity rows and the session rating render after the messages;
    // keep the end in view while they settle, unless the learner scrolls up.
    let keepEnd = true;
    let lastTop = list.scrollTop;
    const onScroll = () => {
      if (list.scrollTop < lastTop - 2) keepEnd = false;
      lastTop = list.scrollTop;
    };
    list.addEventListener("scroll", onScroll, { passive: true });
    const timers = [400, 1200, 2500].map((ms) =>
      window.setTimeout(() => {
        if (!keepEnd) return;
        end.scrollIntoView({ block: "nearest" });
        lastTop = list.scrollTop;
      }, ms),
    );
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      list.removeEventListener("scroll", onScroll);
    };
  }, [messages.length]);
  useEffect(() => {
    if (!playing) return;
    const began = performance.now(),
      from = playhead;
    const timer = setInterval(() => {
      const next = playbackPosition(
        from,
        (performance.now() - began) * Number(speed),
        range[0],
        range[1],
        loop,
      );
      seek(next.at);
      if (!next.playing) setPlaying(false);
    }, 50);
    return () => clearInterval(timer);
  }, [playing, range[0], range[1], loop, speed, playbackEpoch]);
  const send = async (presetText?: string) => {
    const isPreset = presetText !== undefined;
    const text = (presetText ?? draft).trim();
    if (!text || busy || sending || pending || closed) return;
    let context;
    try {
      context = chatEditor.context();
    } catch (e) {
      onError(e);
      return;
    }
    setPlaying(false);
    const anchoredToCurrent = activeReplayId === a.id;
    const sendSeq = anchoredToCurrent ? seq : a.lastSeq;
    const message: CoachRequest & { fromDraft: boolean } =
      request.current?.text === text && request.current.fromDraft === !isPreset
        ? request.current
        : {
            id: crypto.randomUUID(),
            text,
            fromDraft: !isPreset,
            ...(anchoredToCurrent
              ? { editor: { ...context, source: "recording" as const, seq: sendSeq } }
              : {}),
            focus: {
              startSeq: sendSeq,
              endSeq: sendSeq,
              mode: "snapshot" as const,
              label: "Learner's selected moment",
            },
          };
    request.current = message;
    setSending(true);
    try {
      const { fromDraft, ...payload } = message;
      if (await onAgent("reflect", payload)) {
        if (fromDraft) {
          setDraft("");
          chatEditor.clear();
        }
        request.current = undefined;
      }
    } finally {
      setSending(false);
      input.current?.focus();
    }
  };
  const renderReflectionMessage = (
    round: Attempt,
    m: ReflectionMessage,
    key: string,
  ) => (
    <article
      className={"reflection-message " + m.role}
      key={key}
      data-report-region={
        m.role === "assistant" ? "reflection-message" : undefined
      }
      data-report-label={
        m.role === "assistant" ? "Reflection reply from Cue" : undefined
      }
      data-report-attempt-id={round.id}
      data-report-message-id={m.id}
      data-report-trace-id={m.research?.traceId}
    >
      <span className="reflection-speaker">
        {m.role === "user" ? "You" : "Cue"}
      </span>
      <CoachText sources={m.research?.sources}>{m.text}</CoachText>
      {m.role === "assistant" && m.focus && (
        <Button
          className="button secondary"
          title={
            isPlayingFocus(m.id, m.focus, round)
              ? `Pause at ${time(timeAtSequence(round, replayPauseSequence(round, m.focus)))} · Key moment for this question`
              : canReplayFocus(m.focus, round)
                ? "Loop this region of your recording"
                : "Show this recorded snapshot"
          }
          onClick={() =>
            isPlayingFocus(m.id, m.focus!, round)
              ? pauseAtFocus(m.focus!, round)
              : showFocus(m.focus!, true, m.id, true, round)
          }
        >
          {isPlayingFocus(m.id, m.focus, round) ? (
            <Pause size={14} />
          ) : (
            <Play size={14} />
          )}
          {!canReplayFocus(m.focus, round)
            ? "Show this moment"
            : isPlayingFocus(m.id, m.focus, round)
              ? "Pause at key moment"
              : "Replay this range"}
        </Button>
      )}
      {m.role === "assistant" && (
        <ApproachContext
          attempt={round}
          development={round.evaluations[m.evaluationRevision ?? -1]?.development}
          onFocus={(focus) => showFocus(focus, true, m.id, true, round)}
        />
      )}
      <SavedCodeContext context={m.editor} />
      <ResearchSources research={m.research} />
      {m.role === "assistant" && (
        <>
          <AgentActivity
            attemptId={round.id}
            feature="reflection"
            traceId={m.research?.traceId}
          />
          <AiFeedbackPrompt
            variant="inline"
            target={{
              kind: "reflection-message",
              attemptId: round.id,
              messageId: m.id,
            }}
          />
        </>
      )}
    </article>
  );
  return (
    <section
      className="reflection-workspace"
      aria-label="Attempt reflection"
      style={wbStyle as CSSProperties | undefined}
      data-wb-theme={wbTokens?.themeId}
      data-wb-scheme={wbTokens?.colorScheme}
    >
      <header className="reflection-toolbar">
        <Button
          className="icon-button"
          aria-label="Back to today"
          onClick={handleBackClick}
        >
          <ArrowLeft size={16} />
        </Button>
        <div className="reflection-title">
          <strong title={a.problem.title}>{a.problem.title}</strong>
          <span>
            {intakeActive ? "Initial reflection" : "Reflection"}
            {a.demonstration ? " · Demonstration" : ""}
          </span>
        </div>
        <div className="reflection-toolbar-report">
          {canStartRevisit && !revisitSlot && revisitButton}
          {canStartRevisit && redoButton}
          <ReportProblemButton compact />
        </div>
      </header>
      <SplitPane
        storageKey="c2c-reflection-split"
        initial={65}
        label={
          intakeActive
            ? "Resize solution and reflection form"
            : "Resize replay and conversation"
        }
        first={
          <div className="reflection-recording">
            <div className="reflection-editor-heading">
              <div
                className="reflection-pane-switch"
                role="tablist"
                aria-label="Workspace view"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftPane === "code"}
                  className={
                    leftPane === "code"
                      ? "reflection-pane-tab active"
                      : "reflection-pane-tab"
                  }
                  onClick={() => setLeftPane("code")}
                >
                  <FileTypeIcon filePath={replayLang.filename} size={15} /> {replayLang.filename}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftPane === "problem"}
                  className={
                    leftPane === "problem"
                      ? "reflection-pane-tab active"
                      : "reflection-pane-tab"
                  }
                  onClick={() => {
                    setPlaying(false);
                    setLeftPane("problem");
                  }}
                >
                  <BookOpen size={16} /> Problem
                </button>
              </div>
              <span>
                {leftPane === "code"
                  ? `Recorded solution · ${replayLang.badge}`
                  : a.problem.difficulty
                    ? `${a.problem.difficulty} · ${a.problem.questionId === "demo" ? "Demo exercise" : "LeetCode"}`
                    : "Problem statement"}
              </span>
              {/* Replay view toggles: what the recording pane shows and
                  whether it follows the coach's questions. */}
              <div className="reflection-view-toggles">
                {leftPane === "code" && (
                  <Button
                    className={diff ? "toggle active" : "toggle"}
                    onClick={() => {
                      setPlaying(false);
                      if (!diff && focused && focused.endSeq > focused.startSeq) {
                        setSelectedSeq(focused.endSeq);
                        setPlayhead(timeAtSequence(a, focused.endSeq));
                      }
                      setDiff(!diff);
                    }}
                  >
                    {diff ? "Show code" : "Compare changes"}
                  </Button>
                )}
                {!intakeActive && (
                  <Button
                    className={follow ? "toggle active" : "toggle"}
                    aria-pressed={follow}
                    title="Move the replay to each moment Cue asks about"
                    onClick={() => {
                      const next = !follow;
                      setFollow(next);
                      try {
                        localStorage.setItem(
                          "c2c-reflection-follow",
                          String(next),
                        );
                      } catch {}
                    }}
                  >
                    <LocateFixed size={14} /> Follow Cue
                  </Button>
                )}
              </div>
            </div>
            {leftPane === "code" && chainRounds.length > 1 && (
              <div
                className="reflection-round-switcher"
                role="tablist"
                aria-label="Practice rounds"
              >
                {chainRounds.map((round, idx) => {
                  const isActive = replayAttempt.id === round.id;
                  const verdict = roundVerdict(round);
                  const label =
                    idx === chainRounds.length - 1
                      ? `Round ${idx + 1} · Current`
                      : `Round ${idx + 1}`;
                  return (
                    <button
                      key={round.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      className={
                        isActive
                          ? "reflection-round-tab active"
                          : "reflection-round-tab"
                      }
                      onClick={() => selectReplayRound(round)}
                    >
                      <span>{label}</span>
                      {verdict && <small>{verdict}</small>}
                    </button>
                  );
                })}
              </div>
            )}
            {leftPane === "code" && !intakeActive && (
              <AttemptTimeBreakdown
                attempt={replayAttempt}
                firstAttempt={firstAttempt}
              />
            )}
            {leftPane === "problem" ? (
              <div
                className="reflection-problem-pane"
                role="tabpanel"
                aria-label="Problem statement"
              >
                <div className="reflection-problem-header">
                  <h2>
                    {a.problem.questionFrontendId
                      ? `${a.problem.questionFrontendId}. `
                      : ""}
                    {a.problem.title}
                  </h2>
                  {a.problem.difficulty && (
                    <span className="pill">{a.problem.difficulty}</span>
                  )}
                </div>
                <ProblemDescription content={a.problem.content} />
              </div>
            ) : (
              <>
            {focused && (
              <div className="reflection-focus" role="status">
                <Flag size={14} />
                <span>
                  <CoachText inline sources={evaluation?.research?.sources}>
                    {focused.label}
                  </CoachText>
                </span>
                <small>
                  {time(timeAtSequence(replayAttempt, focused.startSeq))}
                  {focused.startSeq !== focused.endSeq
                    ? "–" + time(timeAtSequence(replayAttempt, focused.endSeq))
                    : ""}
                </small>
              </div>
            )}
            {selectedTimelineItem && (
              <TimelineInspectorCard
                attempt={replayAttempt}
                item={selectedTimelineItem}
                items={timeline.chronologicalItems}
                diffActive={diff}
                formatTime={time}
                onSelectItem={selectTimelineItem}
                onJumpSeq={jumpToSeq}
                onToggleDiff={() => {
                  setPlaying(false);
                  if (
                    !diff &&
                    selectedTimelineItem.endSeq > selectedTimelineItem.startSeq
                  ) {
                    setSelectedSeq(selectedTimelineItem.endSeq);
                    setPlayhead(
                      timeAtSequence(replayAttempt, selectedTimelineItem.endSeq),
                    );
                  }
                  setDiff(!diff);
                }}
                onReplayRange={(focus) => {
                  const keepId = selectedTimelineItem.id;
                  showFocus(focus, true, keepId, true, replayAttempt);
                  setSelectedTimelineId(keepId);
                }}
                onClose={() => setSelectedTimelineId(undefined)}
              />
            )}
            <div className="reflection-editor">
              <CodeEditor
                value={code}
                language={replayLang.id}
                supportContext={{
                  initialSource: replayAttempt.initialSource,
                  supportCode: replayAttempt.problem.supportCode?.[replayLang.id],
                }}
                reviewTarget={{
                  attemptId: replayAttempt.id,
                  source: "recording",
                  seq,
                }}
                selectionResetKey={playbackEpoch}
                disableLsp
                readOnly
                onContextChange={(context, nextSource) => {
                  chatEditor.onChange(context, nextSource);
                  if (context.selection) setPlaying(false);
                }}
                onAskHelp={(context) => {
                  setPlaying(false);
                  setTab("conversation");
                  chatEditor.requestHelp(context);
                }}
                helpDisabled={
                  intakeActive ||
                  closed ||
                  busy ||
                  sending ||
                  !!pending ||
                  activeReplayId !== a.id
                }
                diffFrom={diff ? replay(replayAttempt, compareSeq) : undefined}
              />
            </div>
            <div className="reflection-timeline">
              <TimelineOverlayTrack
                leading={
                  <div className="reflection-transport">
                    <Button
                      className="icon-button"
                      aria-label={playing ? "Pause replay" : "Play replay"}
                      title={
                        playing
                          ? "Pause at the current replay position"
                          : "Continue from the current position"
                      }
                      onClick={() => {
                        if (!playing) setPlaybackEpoch((n) => n + 1);
                        if (
                          !playing &&
                          (playhead >= range[1] || playhead < range[0])
                        )
                          seek(range[0]);
                        setPlaying(!playing);
                      }}
                    >
                      {playing ? <Pause size={16} /> : <Play size={16} />}
                    </Button>
                    <strong>
                      {time(playhead)} <span>/ {time(total)} solving</span>
                    </strong>
                    <span className="reflection-event">
                      {seq === 0
                        ? "Initial source"
                        : seq === replayAttempt.lastSeq
                          ? "Final source"
                          : event?.type}
                    </span>
                  </div>
                }
                trailing={
                  <div className="reflection-transport-end">
                    {(range[0] > 0 || range[1] < total) && (
                      <div
                        className="reflection-loop-tools"
                        role="group"
                        aria-label="Replay range controls"
                      >
                        <span className="reflection-loop-span">
                          {time(range[0])}–{time(range[1])}
                        </span>
                        <Button
                          className="text-button"
                          title="Reset loop to full recording"
                          onClick={() => {
                            setPlaying(false);
                            setRange([0, total]);
                            setFocused(null);
                            setSelectedTimelineId(undefined);
                          }}
                        >
                          Reset
                        </Button>
                      </div>
                    )}
                    <Button
                      className={loop ? "toggle active" : "toggle"}
                      aria-pressed={loop}
                      onClick={() => setLoop(!loop)}
                    >
                      <Repeat2 size={16} /> Loop
                    </Button>
                    <Select
                      aria-label="Replay speed"
                      value={speed}
                      onChange={(v) => setSpeed(v ?? "1")}
                      data={["1", "2", "4", "8"].map((value) => ({
                        value,
                        label: value + "×",
                      }))}
                      allowDeselect={false}
                      size="xs"
                      w={68}
                      comboboxProps={{ zIndex: 400 }}
                    />
                  </div>
                }
                projection={timeline}
                playheadPct={total > 0 ? (playhead / total) * 100 : 0}
                playheadMs={playhead}
                totalMs={total}
                rangeMs={range}
                loop={loop}
                selectedId={selectedTimelineId}
                onSeek={(ms) => {
                  setPlaying(false);
                  seek(ms);
                }}
                onRangeChange={(next) => {
                  setPlaying(false);
                  setRange(next);
                }}
                onResetRange={() => {
                  setPlaying(false);
                  setRange([0, total]);
                  setFocused(null);
                  setSelectedTimelineId(undefined);
                }}
                onLoopWindow={(w) => {
                  setPlaying(false);
                  const start = timeAtSequence(replayAttempt, w.startSeq);
                  const end = Math.max(
                    Math.min(total, start + 1),
                    timeAtSequence(replayAttempt, w.endSeq),
                  );
                  setRange([start, end]);
                  setLoop(true);
                  seek(start);
                }}
                onSelect={selectTimelineItem}
                formatTime={time}
              />
              {pauses.length > 0 && (
                <details className="reflection-pauses">
                  <summary>
                    {pauses.length} {pauses.length === 1 ? "pause" : "pauses"} ·{" "}
                    {time(pauses.reduce((total, p) => total + p.durationMs, 0))}{" "}
                    excluded from replay
                  </summary>
                  {pauses.map((pause) => (
                    <details key={pause.index}>
                      <summary>
                        At {time(pause.elapsedMs)} · paused for{" "}
                        {time(pause.durationMs)} ·{" "}
                        {pause.reason === "manual"
                          ? "Manual pause"
                          : "Left the window"}{" "}
                        · {pause.activity.length} observations
                      </summary>
                      <ul>
                        {pause.activity.map((event) => (
                          <li key={event.seq}>
                            +{time(event.afterPauseMs)} into pause ·{" "}
                            {event.detail}
                          </li>
                        ))}
                      </ul>
                      {!pause.activity.length && (
                        <p>No page activity was recorded during this pause.</p>
                      )}
                    </details>
                  ))}
                </details>
              )}
            </div>
              </>
            )}
          </div>
        }
        second={
          intakeActive ? (
            <ReflectionIntakeForm
              attempt={a}
              analyzing={busy || waitingJudge}
              stopping={stopping}
              onSave={async (body) => {
                setSavingIntake(true);
                try {
                  await onMutate(body);
                } finally {
                  setSavingIntake(false);
                }
              }}
              onRetry={() => {
                if (!busy && !waitingJudge) void onAgent("prepare");
              }}
              onStop={
                busy && !waitingJudge
                  ? () => void handleStop(false)
                  : undefined
              }
              onError={onError}
            />
          ) : (
            <aside className="reflection-chat" aria-label="Reflection coach">
              <Tabs value={tab} onChange={setTab} className="reflection-tabs">
                {/* One slim row at the 44px heading height of the recording
                    pane opposite. "Follow Cue" lives with the replay view
                    toggles there, so every tab fits at narrow widths. */}
                <div className="reflection-tabs-bar">
                  <Tabs.List>
                    <Tabs.Tab value="conversation">Conversation</Tabs.Tab>
                    <Tabs.Tab value="takeaways">Takeaways</Tabs.Tab>
                    {!!a.javaHelp?.length && (
                      <Tabs.Tab value="java-help">
                        {lang.helpLabel} · {a.javaHelp.length}
                      </Tabs.Tab>
                    )}
                  </Tabs.List>
                </div>
                <Tabs.Panel
                  value="conversation"
                  className="reflection-conversation"
                >
                  <div className="reflection-messages">
                    {priorRoundList.map((round, idx) => {
                      const roundMessages = (
                        round.reflection?.messages ?? []
                      ).filter((m) => m.kind !== "intake");
                      const verdict = roundVerdict(round);
                      return (
                        <div key={round.id} className="reflection-prior-round">
                          <div className="reflection-round-divider">
                            <span>
                              Round {idx + 1}
                              {round.revisitOf?.startFrom === "starter"
                                ? " · Redo"
                                : round.revisitOf?.direction
                                  ? ` · ${round.revisitOf.direction}`
                                  : ""}
                              {verdict ? ` · ${verdict}` : ""}
                            </span>
                            {activeReplayId !== round.id && (
                              <button
                                type="button"
                                className="text-button"
                                onClick={() => selectReplayRound(round)}
                              >
                                Inspect recording
                              </button>
                            )}
                          </div>
                          {roundMessages.map((m) =>
                            renderReflectionMessage(
                              round,
                              m,
                              `${round.id}:${m.id}`,
                            ),
                          )}
                        </div>
                      );
                    })}
                    {priorRoundList.length > 0 && (
                      <div className="reflection-round-divider is-current">
                        <span>
                          Round {chainRounds.length} · Current
                          {a.revisitOf?.startFrom === "starter"
                            ? " · Redo"
                            : a.revisitOf?.direction
                              ? ` · ${a.revisitOf.direction}`
                              : ""}
                        </span>
                        {activeReplayId !== a.id && (
                          <button
                            type="button"
                            className="text-button"
                            onClick={() => selectReplayRound(a)}
                          >
                            Back to current recording
                          </button>
                        )}
                      </div>
                    )}
                    {a.reflection?.intake ? (
                      <details className="reflection-familiarity">
                        <summary>Your initial reflection</summary>
                        <CoachText>
                          {messages.find((m) => m.kind === "intake")?.text ??
                            ""}
                        </CoachText>
                        <small>Add any corrections in the conversation.</small>
                      </details>
                    ) : a.revisitOf ? null : (
                      <div className="reflection-familiarity">
                        <strong>Did you recognize this problem?</strong>
                        <div>
                          {(
                            [
                              { value: "new", label: "New to me" },
                              { value: "revisit", label: "Seen before" },
                              { value: "solved", label: "Solved before" },
                            ] as const
                          ).map((option) => (
                            <Button
                              key={option.value}
                              className={
                                "button " +
                                (a.exposure === option.value
                                  ? "primary"
                                  : "secondary")
                              }
                              aria-pressed={a.exposure === option.value}
                              onClick={() =>
                                safe(() =>
                                  onMutate({
                                    action: "exposure",
                                    exposure: option.value,
                                  }),
                                )
                              }
                            >
                              {option.label}
                            </Button>
                          ))}
                        </div>
                        <small>
                          {a.exposureSource === "reported"
                            ? "Saved. You can change this anytime."
                            : "Treated as new unless you tell us otherwise."}
                        </small>
                      </div>
                    )}
                    {!messages.length && (
                      <div className="reflection-empty">
                        <MessagesSquare size={20} />
                        <h3>
                          {busy
                            ? "Reading your attempt…"
                            : waitingJudge
                              ? "Waiting for the judge…"
                              : closed
                                ? "Your recording is here."
                                : "Let’s look at your attempt."}
                        </h3>
                        <p>
                          You can explore the recording while Cue finds
                          moments worth discussing.
                        </p>
                        {!busy && !waitingJudge && !closed && (
                          <Button
                            className="button secondary"
                            onClick={() => onAgent("reflect")}
                          >
                            Start reflection
                          </Button>
                        )}
                      </div>
                    )}
                    {messages
                      .filter((m) => m.kind !== "intake")
                      .map((m) => renderReflectionMessage(a, m, m.id))}
                    {(busy || pending) && (
                      <AgentActivity
                        attemptId={a.id}
                        feature="reflection"
                        active={busy}
                        onStop={() => void handleStop(true)}
                        stopping={stopping}
                      />
                    )}
                    {!busy && pending && (
                      <div className="reflection-retry">
                        <p>
                          {pending.kind === "intake"
                            ? "Your answers are saved. "
                            : "Your message is saved, but Cue hasn’t replied yet."}
                          {pending.kind === "intake" &&
                            (preparing
                              ? "Recording analysis is still pending."
                              : "The reply is still pending.")}
                        </p>
                        <div className="reflection-retry-actions">
                          <Button
                            className="button secondary"
                            disabled={stopping}
                            onClick={() =>
                              onAgent(preparing ? "prepare" : "reflect")
                            }
                          >
                            {preparing ? "Retry analysis" : "Retry reply"}
                          </Button>
                          {pending.kind !== "intake" && (
                            <Button
                              className="text-button"
                              disabled={stopping}
                              onClick={() => void handleStop(true)}
                            >
                              Edit turn
                            </Button>
                          )}
                        </div>
                      </div>
                    )}
                    {ready && (
                      <div className="reflection-ready">
                        <Check size={16} /> Enough context for this debrief.
                        Move on or keep talking.
                      </div>
                    )}
                    {controls.showContinuationCard && (
                      <div
                        className="reflection-continuations"
                        aria-label="Optional ways to continue"
                      >
                        <p>
                          {controls.finishPrimary
                            ? controls.optionalRevisitActions.length
                              ? "You can finish this reflection now, or explore optional practice:"
                              : "You can finish this reflection now."
                            : controls.unansweredChecks.length
                              ? "Optional topics to explore next:"
                              : "Optional practice to explore:"}
                        </p>
                        <div className="reflection-choice-actions">
                          {controls.finishPrimary && controls.showFinishButton && (
                            <Button
                              className="button primary"
                              disabled={busy || sending || movingOn || !!pending}
                              onClick={handleMoveOn}
                            >
                              Finish reflection
                            </Button>
                          )}
                          {controls.unansweredChecks.map((topic) => (
                            <Button
                              key={topic.key}
                              className="button secondary"
                              disabled={busy || sending || !!pending}
                              onClick={() => void send(topic.prompt)}
                            >
                              {topic.label}
                            </Button>
                          ))}
                          {controls.optionalRevisitActions.map((rev) => (
                            <Button
                              key={rev.id}
                              className="button secondary"
                              disabled={busy || sending || !!pending}
                              onClick={() => void send(rev.prompt)}
                            >
                              <CoachText inline>{rev.label}</CoachText>
                            </Button>
                          ))}
                          {revisitSlot === "continuation" && revisitButton}
                        </div>
                      </div>
                    )}
                    {controls.showOptimizationCard && !intakeActive && (
                        <div
                          className="reflection-optimization"
                          aria-label="Optional optimization"
                        >
                          <p>
                            {ready
                              ? "Your baseline is established. Explore an improvement now, or leave it for future practice."
                              : "Optional improvement available. Explore it now, or leave it for future practice."}
                          </p>
                          <div className="reflection-choice-actions">
                            <Button
                              className="button secondary"
                              disabled={busy || sending || !!pending}
                              onClick={() =>
                                void send(
                                  "I'd like a hint for the optional optimization.",
                                )
                              }
                            >
                              Give me a hint
                            </Button>
                            <Button
                              className="button secondary"
                              disabled={busy || sending || !!pending}
                              onClick={() =>
                                void send(
                                  "Please explain the optional optimization with a small visual example.",
                                )
                              }
                            >
                              Show an explanation
                            </Button>
                            {revisitSlot === "optimization" && revisitButton}
                            <Button
                              className={
                                ready ? "button primary" : "button secondary"
                              }
                              disabled={busy || sending || !!pending}
                              onClick={() =>
                                safe(() => onMutate({ action: "complete" }))
                              }
                            >
                              Move on · revisit later
                            </Button>
                          </div>
                        </div>
                      )}
                    {revisitSlot === "ready" && (
                      <div className="reflection-choice-actions">
                        {revisitButton}
                      </div>
                    )}
                    {(ready || closed) && hasReflectionReply && (
                      <AiFeedbackPrompt
                        variant="session"
                        prompt="How helpful was Cue?"
                        target={{
                          kind: "reflection-session",
                          attemptId: a.id,
                        }}
                      />
                    )}
                    <div ref={bottom} />
                  </div>
                  {closed ? (
                    <div className="reflection-composer saved">
                      <p>This reflection is saved.</p>
                      <Button
                        className="button secondary"
                        onClick={() =>
                          safe(async () => {
                            started.current.clear();
                            await onMutate({ action: "reflect" });
                          })
                        }
                      >
                        Continue reflection
                      </Button>
                      {revisitSlot === "closed" && revisitButton}
                    </div>
                  ) : (
                    <ChatComposer
                      className="reflection-composer"
                      label={
                        <span
                          className="small"
                          title={
                            activeReplayId === a.id
                              ? "Your message is attached to this replay moment"
                              : "Your message attaches to your current round while inspecting an earlier round"
                          }
                        >
                          {activeReplayId === a.id
                            ? `Looking at ${time(playhead)}`
                            : `Replying to Round ${chainRounds.length}`}
                        </span>
                      }
                      textareaRef={input}
                      ariaLabel="Message Cue"
                      value={draft}
                      onChange={setDraft}
                      onSubmit={() => void send()}
                      placeholder="Explain your thinking or ask Cue a question…"
                      disabled={busy || sending || stopping || !!pending}
                      rows={3}
                      maxLength={20000}
                      editor={chatEditor}
                      onAttachEditor={() => {
                        setPlaying(false);
                        chatEditor.attach();
                      }}
                      hintVariant="small"
                      hint={
                        busy
                          ? "Cue is working · Click Stop to interrupt"
                          : ready && !hasDraft
                            ? "Type to reply, or click Move on"
                            : "Enter to send · Shift+Enter for a new line"
                      }
                      actionSlot={
                        busy || stopping ? (
                          <Button
                            className="button secondary stop-agent"
                            type="button"
                            disabled={stopping}
                            onClick={() => void handleStop(true)}
                          >
                            <Square size={14} fill="currentColor" />{" "}
                            {stopping ? "Stopping…" : "Stop"}
                          </Button>
                        ) : ready && !hasDraft ? (
                          <Button
                            className="button primary"
                            type="button"
                            disabled={sending || movingOn}
                            onClick={handleMoveOn}
                          >
                            {movingOn ? "Moving on…" : "Move on"}{" "}
                            <ArrowRight size={16} />
                          </Button>
                        ) : (
                          <Button
                            className="button primary"
                            type="submit"
                            disabled={!hasDraft || sending || !!pending}
                          >
                            <Send size={16} /> Send
                          </Button>
                        )
                      }
                    />
                  )}
                </Tabs.Panel>
                <Tabs.Panel value="java-help" className="reflection-takeaways">
                  <p className="small reflection-pane-note">
                    Reference questions and delivered answers from your
                    assessment. Delivery does not establish that an answer was
                    read or used.
                  </p>
                  <JavaHelpLog
                    attemptId={a.id}
                    entries={a.javaHelp ?? []}
                    language={lang.id}
                    onJump={(h) =>
                      showFocus(
                        {
                          startSeq: h.requestSeq,
                          endSeq: h.responseSeq ?? h.requestSeq,
                          mode: h.responseSeq ? "range" : "snapshot",
                          label: "Cue lookup",
                        },
                        false,
                      )
                    }
                  />
                </Tabs.Panel>
                <Tabs.Panel value="takeaways" className="reflection-takeaways">
                  {evaluation ? (
                    <>
                      {debriefReady ? (
                        <>
                          <CoachText sources={evaluation.research?.sources}>
                            {evaluation.summary}
                          </CoachText>
                          <div className="reflection-takeaways-meta">
                            <ResearchSources research={evaluation.research} />
                          </div>
                        </>
                      ) : (
                        <div
                          className={
                            "reflection-debrief-status" +
                            (!busy && evaluation.debriefStatus === "failed"
                              ? " failed"
                              : "")
                          }
                          role="status"
                        >
                          {busy ? (
                            <p>
                              <LoaderCircle size={16} className="spin" />
                              Synthesizing takeaways from your reflection…
                            </p>
                          ) : evaluation.debriefStatus === "failed" ? (
                            <>
                              <strong>Could not synthesize takeaways yet</strong>
                              <p className="small">
                                {evaluation.debriefError ??
                                  "The debrief generator hit an issue. Your reflection history is saved."}
                              </p>
                              {!waitingJudge && !closed && (
                                <Button
                                  className="button secondary"
                                  onClick={() => void onAgent("evaluate")}
                                >
                                  Retry takeaways
                                </Button>
                              )}
                            </>
                          ) : (
                            <>
                              <p className="small">
                                Takeaways and your practice exercise will
                                synthesize automatically once reflection wraps up.
                              </p>
                              {!waitingJudge && !closed && (
                                <Button
                                  className="button secondary"
                                  onClick={() => void onAgent("evaluate")}
                                >
                                  Generate takeaways now
                                </Button>
                              )}
                            </>
                          )}
                        </div>
                      )}
                      {debriefReady && (
                        <>
                          <h3>What you demonstrated</h3>
                          {evaluation.strengths.map((f, i) => (
                            <div key={i} className="reflection-takeaway">
                              <strong>
                                <CoachText
                                  inline
                                  sources={evaluation.research?.sources}
                                >
                                  {f.skill}
                                </CoachText>
                              </strong>
                              <CoachText sources={evaluation.research?.sources}>
                                {f.observation}
                              </CoachText>
                            </div>
                          ))}
                          <h3>
                            {evaluation.gaps.length
                              ? "Worth practicing"
                              : "No learning gap established"}
                          </h3>
                          {evaluation.gaps.map((f, i) => (
                            <div key={i} className="reflection-takeaway">
                              <strong>
                                <CoachText
                                  inline
                                  sources={evaluation.research?.sources}
                                >
                                  {f.skill}
                                </CoachText>
                              </strong>
                              <CoachText sources={evaluation.research?.sources}>
                                {f.observation}
                              </CoachText>
                            </div>
                          ))}
                        </>
                      )}
                      {controls.takeawaysStillToDiscuss.length > 0 && (
                        <>
                          <h3>Still to discuss</h3>
                          {controls.takeawaysStillToDiscuss.map((topic) => (
                            <p key={topic.key}>{topic.label}</p>
                          ))}
                        </>
                      )}
                      {ready && <p>We have enough context to move on.</p>}
                      {/* Approach history and the forensic review follow the
                          takeaways themselves; rating comes after reading. */}
                      <DevelopmentSummary
                        attempt={a}
                        development={evaluation.development}
                        onFocus={(focus) => showFocus(focus)}
                        onCorrect={(text) => {
                          setDraft(text);
                          setTab("conversation");
                          input.current?.focus();
                        }}
                      />
                      {evaluation.questionReview && (
                        <details className="diagnostic-event">
                          <summary>
                            Inspect the question and evidence review
                          </summary>
                          <QuestionReviewDetails
                            review={evaluation.questionReview}
                            attemptId={a.id}
                          />
                        </details>
                      )}
                      {debriefReady && (
                        <AiFeedbackPrompt
                          variant="inline"
                          prompt="Were these takeaways helpful?"
                          target={{
                            kind: "debrief-evaluation",
                            attemptId: a.id,
                            createdAt: evaluation.createdAt,
                          }}
                        />
                      )}
                      <p className="small reflection-pane-note">
                        These takeaways update as you add context. One attempt
                        does not establish lasting mastery.
                      </p>
                    </>
                  ) : (
                    <p className="reflection-pane-empty">
                      Cue will summarize what the attempt shows here.
                      Unanswered questions will guide the conversation.
                    </p>
                  )}
                </Tabs.Panel>
              </Tabs>
            </aside>
          )
        }
      />
      <Modal
        opened={leaveModalOpen}
        onClose={() => !leavingAction && setLeaveModalOpen(false)}
        title="Leave reflection?"
        centered
        size={480}
        className="c2c-prepare-modal"
        returnFocus
      >
        <p className="modal-intro">
          {ready
            ? "You already have enough context to move on. Would you like to come back to this reflection later, or finish it now?"
            : "Would you like to be able to come back to this reflection later, or skip it and move on?"}
        </p>
        <div className="reflection-leave-actions">
          <Button
            className="text-button"
            type="button"
            disabled={!!leavingAction}
            onClick={() => setLeaveModalOpen(false)}
          >
            Cancel
          </Button>
          <Button
            className="button secondary"
            type="button"
            disabled={!!leavingAction || movingOn}
            onClick={skipAndExitReflection}
          >
            {leavingAction === "skip"
              ? ready
                ? "Finishing…"
                : "Skipping…"
              : ready
                ? "Finish reflection"
                : "Skip this reflection"}
          </Button>
          <Button
            className="button primary"
            type="button"
            disabled={!!leavingAction || movingOn}
            onClick={deferAndExitReflection}
            autoFocus
          >
            {leavingAction === "defer" ? "Saving…" : "Come back later"}
          </Button>
        </div>
      </Modal>
      <SessionFeedbackModal
        opened={sessionFeedbackModalOpen}
        title="Reflection feedback"
        prompt="How helpful was Cue?"
        target={{ kind: "reflection-session", attemptId: a.id }}
        confirmLabel="Save & move on"
        skipLabel="Skip & move on"
        onComplete={() => {
          setSessionFeedbackModalOpen(false);
          completeAndExitReflection();
        }}
        onSkip={() => {
          setSessionFeedbackModalOpen(false);
          completeAndExitReflection();
        }}
      />
    </section>
  );
}
