"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowUp, RotateCcw } from "lucide-react";
import CoachText from "./coach-text";
import CueThinkingActivity from "./cue-thinking";
import { AiFeedbackPrompt } from "./feedback";
import { ChatComposer } from "./chat";
import type { useProblemPrescription } from "./problem-prescription";
import type { RatingsProfileDto } from "./skill-profile";
import {
  TodayActionRowBlock,
  TodayChallengeBlock,
  TodayPreferenceProposalBlock,
  TodayRatingSnapshotBlock,
  TodaySetupBlockerBlock,
  type RecentAttemptItem,
} from "./today-chat-blocks";
import { Button } from "./ui";
import { api } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import { countAnsweredReflectionChains } from "@/lib/revisit-chain";
import type { Prescription } from "@/lib/prescription-types";
import type { PrescriptionOverrideInput } from "@/lib/skill-ratings";
import {
  localDayKey,
  type TimeOfDay,
  type TodayChatBlock,
  type TodayChatMessage,
  type TodayChatResponse,
  type TodayQuickAction,
} from "@/lib/today-chat-types";

function timeOfDayFor(ts: number): TimeOfDay {
  const hour = new Date(ts).getHours();
  if (hour < 12) return "morning";
  if (hour < 18) return "afternoon";
  return "evening";
}

const DEFAULT_STARTER_ACTIONS: TodayQuickAction[] = [
  {
    kind: "override",
    label: "15 min or less",
    override: { maxMinutes: 15 },
  },
  {
    kind: "override",
    label: "Easier win",
    override: { slotOverride: "easy-reinforcement" },
  },
  {
    kind: "override",
    label: "Stretch challenge",
    override: { slotOverride: "stretch" },
  },
  {
    kind: "prompt",
    label: "How am I doing?",
    prompt: "How am I doing across my skills and what should I focus on today?",
  },
];

export type TodayChatViewProps = {
  now: number;
  state: any;
  language: LanguageId;
  profileId?: string;
  initialMessages?: TodayChatMessage[];
  prescription: ReturnType<typeof useProblemPrescription>;
  connection: BridgeConnection;
  agentStatus: any;
  busy: boolean;
  completedCount: number;
  answeredReflectionsCount?: number;
  loadError?: React.ReactNode;
  onOpen: (id: string) => void;
  onChoosePrescribed: (
    slug: string,
    minutes: number,
    prescription?: Prescription,
  ) => void;
  onOpenDemo: () => void;
  onManageConnections: () => void;
  onBridgeAction: () => void;
  onViewProgress: () => void;
  onOpenPuzzles?: () => void;
  onRetryDrain: () => Promise<void>;
  onReload?: () => Promise<void> | void;
};

export default function TodayChatView({
  now,
  state,
  language,
  profileId = "default",
  initialMessages,
  prescription,
  connection,
  agentStatus,
  busy,
  completedCount,
  answeredReflectionsCount,
  loadError,
  onOpen,
  onChoosePrescribed,
  onOpenDemo,
  onManageConnections,
  onBridgeAction,
  onViewProgress,
  onOpenPuzzles,
  onRetryDrain,
  onReload,
}: TodayChatViewProps) {
  const dayKey = useMemo(() => localDayKey(now), [now]);
  const [messages, setMessages] = useState<TodayChatMessage[]>(initialMessages ?? []);
  const [loaded, setLoaded] = useState(Boolean(initialMessages?.length));
  const [opening, setOpening] = useState(false);
  const [openFailed, setOpenFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [optimisticUserText, setOptimisticUserText] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [resolvingProposalId, setResolvingProposalId] = useState<string | null>(null);
  const [chatError, setChatError] = useState("");
  const abortRef = useRef<AbortController | undefined>(undefined);
  const userStoppedRef = useRef(false);
  const openedKeyRef = useRef<string | null>(null);
  const bottomRef = useRef<HTMLDivElement | null>(null);
  const shellRef = useRef<HTMLDivElement | null>(null);
  const dockRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const shell = shellRef.current;
    const dock = dockRef.current;
    if (!shell || !dock) return;
    const sync = () => {
      shell.style.setProperty(
        "--today-composer-height",
        `${Math.ceil(dock.offsetHeight)}px`,
      );
    };
    sync();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(sync);
    observer.observe(dock);
    return () => observer.disconnect();
  }, []);

  const ready =
    Boolean(connection?.isSignedIn) &&
    Boolean(agentStatus?.signedIn) &&
    !state?.sandboxMode;
  const continuation = state?.recommendation;
  const gate = state?.ratings?.gate as RatingsProfileDto["gate"] | undefined;
  const ratings = state?.ratings as RatingsProfileDto | undefined;
  const currentPrescription = prescription.status.prescription;
  const loadingPrescription = prescription.busy && !continuation;
  const showSetupBlocker = !continuation && !ready && !currentPrescription && !loadingPrescription;

  const recentAttempts: RecentAttemptItem[] = useMemo(() => {
    const raw = (state?.attempts ?? []) as Array<{
      id: string;
      title: string;
      difficulty: string;
      verdict?: string | null;
      createdAt: number;
      phase?: string;
      demonstration?: boolean;
    }>;
    return raw
      .filter((a) => !a.demonstration && a.phase === "review")
      .slice(0, 5)
      .map((a) => ({
        id: a.id,
        title: a.title,
        difficulty: a.difficulty,
        verdict: a.verdict ?? null,
        createdAt: a.createdAt,
      }));
  }, [state?.attempts]);

  const answeredReflections = useMemo(() => {
    if (answeredReflectionsCount !== undefined) return answeredReflectionsCount;
    return countAnsweredReflectionChains(
      state?.followups ?? [],
      state?.attempts ?? [],
    );
  }, [answeredReflectionsCount, state?.attempts, state?.followups]);

  const triggerOpening = useCallback(async () => {
    if (state?.sandboxMode || !agentStatus?.signedIn) return;
    const controller = new AbortController();
    abortRef.current = controller;
    userStoppedRef.current = false;
    setOpenFailed(false);
    setOpening(true);
    try {
      const res = (await api(
        "/api/today-chat",
        {
          action: "open",
          dayKey,
          language,
          isPremium: Boolean(connection?.isPremium),
          // `now` changes four times a second, and the thread would reload with it.
          timeOfDay: timeOfDayFor(Date.now()),
        },
        { signal: controller.signal },
      )) as TodayChatResponse;
      if (res.messages?.length) {
        setMessages(res.messages);
      }
    } catch {
      if (!userStoppedRef.current && !controller.signal.aborted) {
        setOpenFailed(true);
      }
    } finally {
      if (abortRef.current === controller) abortRef.current = undefined;
      setOpening(false);
    }
  }, [agentStatus?.signedIn, connection?.isPremium, dayKey, language, state?.sandboxMode]);

  useEffect(() => {
    if (state?.sandboxMode) {
      setMessages([]);
      setLoaded(true);
      setOpening(false);
      setOpenFailed(false);
      return;
    }
    let live = true;
    const openKey = `${profileId}:${dayKey}`;
    void api(`/api/today-chat?day=${dayKey}`)
      .then((res: TodayChatResponse) => {
        if (!live) return;
        const existing = res.messages ?? [];
        setLoaded(true);
        if (existing.length > 0) {
          setMessages(existing);
          setOpening(false);
          setOpenFailed(false);
        } else {
          setMessages([]);
          if (agentStatus?.signedIn && openedKeyRef.current !== openKey) {
            openedKeyRef.current = openKey;
            void triggerOpening();
          }
        }
      })
      .catch(() => {
        if (!live) return;
        setLoaded(true);
      });
    return () => {
      live = false;
    };
  }, [agentStatus?.signedIn, dayKey, profileId, state?.sandboxMode, triggerOpening]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView?.({ block: "end", behavior: "smooth" });
  }, [messages.length, optimisticUserText, sending]);

  const sendMessage = useCallback(
    async (textInput: string) => {
      const text = textInput.trim();
      if (!text || sending || stopping || state?.sandboxMode || !agentStatus?.signedIn) {
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      userStoppedRef.current = false;
      setChatError("");
      setOptimisticUserText(text);
      setSending(true);
      setDraft("");
      try {
        const res = (await api(
          "/api/today-chat",
          {
            action: "send",
            dayKey,
            message: text,
            language,
            isPremium: Boolean(connection?.isPremium),
          },
          { signal: controller.signal },
        )) as TodayChatResponse;
        setMessages(res.messages ?? []);
        if (res.prescriptionStatus) {
          prescription.setStatus(res.prescriptionStatus);
        }
      } catch (e) {
        if (!userStoppedRef.current && !controller.signal.aborted) {
          setChatError(e instanceof Error ? e.message : "Could not reach Cue.");
          setDraft(text);
        }
      } finally {
        if (abortRef.current === controller) abortRef.current = undefined;
        setOptimisticUserText(null);
        setSending(false);
      }
    },
    [
      agentStatus?.signedIn,
      connection?.isPremium,
      dayKey,
      language,
      prescription,
      sending,
      state?.sandboxMode,
      stopping,
    ],
  );

  const stopChat = useCallback(async () => {
    if (stopping) return;
    userStoppedRef.current = true;
    setStopping(true);
    abortRef.current?.abort();
    try {
      await api("/api/today-chat", { action: "stop" });
    } catch {
      /* Ignore transient stop errors; local state resets cleanly. */
    } finally {
      setOptimisticUserText(null);
      setSending(false);
      setOpening(false);
      setStopping(false);
    }
  }, [stopping]);

  const resetChat = useCallback(async () => {
    if (sending || stopping || opening) return;
    setChatError("");
    setOpenFailed(false);
    openedKeyRef.current = null;
    try {
      const res = (await api("/api/today-chat", {
        action: "reset",
        dayKey,
      })) as TodayChatResponse;
      setMessages(res.messages ?? []);
      if (!state?.sandboxMode && agentStatus?.signedIn) {
        openedKeyRef.current = `${profileId}:${dayKey}`;
        void triggerOpening();
      }
    } catch (e) {
      setChatError(e instanceof Error ? e.message : "Could not reset Cue chat.");
    }
  }, [agentStatus?.signedIn, dayKey, opening, profileId, sending, state?.sandboxMode, stopping, triggerOpening]);

  const runQuickOverride = useCallback(
    async (override: PrescriptionOverrideInput) => {
      if (!ready || busy || loadingPrescription) return;
      await prescription.start(false, {
        ...override,
        ...(currentPrescription?.slug ? { excludeSlug: currentPrescription.slug } : {}),
      });
    },
    [busy, currentPrescription?.slug, loadingPrescription, prescription, ready],
  );

  const handleQuickAction = useCallback(
    (action: TodayQuickAction) => {
      if (action.kind === "override") {
        void runQuickOverride(action.override);
      } else if (action.kind === "another-problem") {
        if (ready && !busy && !loadingPrescription) {
          void prescription.start(true);
        }
      } else if (action.kind === "prompt") {
        void sendMessage(action.prompt);
      } else if (action.kind === "navigate") {
        if (action.target === "progress") onViewProgress();
        else if (action.target === "puzzles") onOpenPuzzles?.();
        else if (action.target === "connections") onManageConnections();
        else if (action.target === "demo") onOpenDemo();
      }
    },
    [
      busy,
      loadingPrescription,
      onManageConnections,
      onOpenDemo,
      onOpenPuzzles,
      onViewProgress,
      prescription,
      ready,
      runQuickOverride,
      sendMessage,
    ],
  );

  const resolveProposal = useCallback(
    async (
      messageId: string,
      proposalId: string,
      decision: "apply" | "dismiss",
    ) => {
      setResolvingProposalId(proposalId);
      setChatError("");
      try {
        const res = (await api("/api/today-chat", {
          action: "resolve-preference",
          dayKey,
          messageId,
          proposalId,
          decision,
        })) as TodayChatResponse;
        setMessages(res.messages ?? []);
        if (decision === "apply") {
          await onReload?.();
        }
      } catch (e) {
        setChatError(e instanceof Error ? e.message : "Could not update preference.");
      } finally {
        setResolvingProposalId(null);
      }
    },
    [dayKey, onReload],
  );

  const lastChallengeMessageId = useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      if (messages[i].blocks.some((b) => b.type === "challenge")) {
        return messages[i].id;
      }
    }
    return null;
  }, [messages]);

  const langCfg = languageConfig(language);
  // The server's time zone can differ from the browser's, so the greeting names the
  // time of day only after the state loads, which happens in the browser.
  const tod = state || loadError ? timeOfDayFor(now) : null;
  const salutation =
    tod === null
      ? "Hello"
      : tod === "morning"
        ? "Good morning"
        : tod === "afternoon"
          ? "Good afternoon"
          : "Good evening";
  const openingLead = continuation
    ? gate?.reason === "unsettled-checkin"
      ? `${salutation} — you have a quick reflection check-in waiting before your next timed challenge.`
      : `${salutation} — you already have a practice session underway. Pick up right where you left off.`
    : showSetupBlocker
      ? !connection?.isSignedIn
        ? `${salutation}. Connect LeetCode for tailored ${langCfg.shortLabel} problems, or jump straight into the demo.`
        : `${salutation}. LeetCode is connected — configure an AI provider in Settings → AI to start problem selection and chat with Cue.`
      : loadingPrescription
        ? `${salutation} — finding a timed ${langCfg.shortLabel} challenge tuned to your skill profile…`
        : currentPrescription
          ? `${salutation} — here is today's timed ${langCfg.shortLabel} problem. Prepare it whenever you're ready, or ask me to tune the topic, pace, or difficulty.`
          : `${salutation} — ready to pick a timed ${langCfg.shortLabel} challenge. Start below or tell me what you'd like to focus on.`;

  const renderBlock = (
    msgId: string,
    block: TodayChatBlock,
    index: number,
  ) => {
    if (block.type === "challenge") {
      return (
        <TodayChallengeBlock
          key={`${msgId}-challenge-${index}`}
          isLive={lastChallengeMessageId === msgId}
          snapshot={block.snapshot}
          controller={prescription}
          language={language}
          continuation={continuation}
          gate={gate}
          ready={ready}
          bridgeConnection={connection}
          agentSignedIn={Boolean(agentStatus?.signedIn)}
          disabled={busy}
          tourTarget={lastChallengeMessageId === msgId}
          onOpen={onOpen}
          onChoose={onChoosePrescribed}
          onOpenDemo={onOpenDemo}
          onConnect={onManageConnections}
          onBridgeAction={onBridgeAction}
        />
      );
    }
    if (block.type === "rating-snapshot") {
      return (
        <TodayRatingSnapshotBlock
          key={`${msgId}-rating-${index}`}
          focus={block.focus}
          highlightDomains={block.highlightDomains}
          ratings={ratings}
          completedCount={completedCount}
          answeredReflections={answeredReflections}
          recentAttempts={recentAttempts}
          disabled={busy || sending || !ready}
          onOverride={runQuickOverride}
          onOpen={onOpen}
          onViewProgress={onViewProgress}
          onRetryDrain={onRetryDrain}
        />
      );
    }
    if (block.type === "preference-proposal") {
      return (
        <TodayPreferenceProposalBlock
          key={`${msgId}-proposal-${block.proposalId}`}
          block={block}
          busy={resolvingProposalId === block.proposalId}
          onResolve={(proposalId, decision) =>
            resolveProposal(msgId, proposalId, decision)
          }
        />
      );
    }
    if (block.type === "action-row") {
      return (
        <TodayActionRowBlock
          key={`${msgId}-actions-${index}`}
          actions={block.actions}
          disabled={busy || sending}
          onAction={handleQuickAction}
        />
      );
    }
    if (block.type === "setup-blocker") {
      return (
        <TodaySetupBlockerBlock
          key={`${msgId}-setup-${index}`}
          bridgeConnection={connection}
          agentSignedIn={Boolean(agentStatus?.signedIn)}
          disabled={busy}
          onOpenDemo={onOpenDemo}
          onConnect={onManageConnections}
          onBridgeAction={onBridgeAction}
        />
      );
    }
    return null;
  };

  const canAutoOpen = !state?.sandboxMode && Boolean(agentStatus?.signedIn);
  const showOpeningLoader =
    messages.length === 0 && (opening || (canAutoOpen && !loaded && !openFailed));
  const composerDisabled = Boolean(state?.sandboxMode) || !agentStatus?.signedIn;
  const composerHint = state?.sandboxMode
    ? "Chat with Cue is disabled in test mode."
    : !agentStatus?.signedIn
      ? "Connect an AI provider in Settings → AI to chat with Cue."
      : "Enter to send · Shift+Enter for new line";

  return (
    <div ref={shellRef} className="today-chat-shell">
      <div className="today-chat-thread" aria-live="polite">
        {messages.length > 0 ? (
          messages.map((m) => (
            <article
              key={m.id}
              className={`today-chat-turn ${m.role}`}
              aria-label={m.role === "user" ? "Your message" : "Cue message"}
              data-report-region={m.role === "assistant" ? "prescription" : undefined}
              data-report-label={m.role === "assistant" ? "Cue reply" : undefined}
            >
              <CoachText>{m.text}</CoachText>
              {m.role === "assistant" && m.blocks.length > 0 && (
                <div className="today-chat-blocks">
                  {m.blocks.map((block, idx) => renderBlock(m.id, block, idx))}
                </div>
              )}
              {m.role === "assistant" && (
                <AiFeedbackPrompt
                  variant="inline"
                  target={{
                    kind: "prescription-coach",
                    interactionId: m.id,
                    message:
                      messages.find(
                        (u) => u.role === "user" && u.seq === m.seq - 1,
                      )?.text ??
                      (m.meta?.opening ? "Opening greeting & daily plan" : ""),
                    reply: m.text,
                    ...(currentPrescription?.slug
                      ? { slug: currentPrescription.slug }
                      : {}),
                    language,
                  }}
                />
              )}
            </article>
          ))
        ) : showOpeningLoader ? (
          <article
            className="today-chat-turn assistant today-chat-thinking"
            aria-label="Cue is preparing your daily plan"
          >
            <CueThinkingActivity
              label="Putting together your plan for today"
              active
            />
          </article>
        ) : (
          <article className="today-chat-turn assistant" aria-label="Cue message">
            <CoachText>{openingLead}</CoachText>
            <div className="today-chat-blocks">
              {showSetupBlocker ? (
                <TodaySetupBlockerBlock
                  bridgeConnection={connection}
                  agentSignedIn={Boolean(agentStatus?.signedIn)}
                  disabled={busy}
                  tourTarget
                  onOpenDemo={onOpenDemo}
                  onConnect={onManageConnections}
                  onBridgeAction={onBridgeAction}
                />
              ) : (
                <TodayChallengeBlock
                  isLive={lastChallengeMessageId === null}
                  snapshot={
                    lastChallengeMessageId === null && currentPrescription
                      ? {
                          id: currentPrescription.id,
                          title: currentPrescription.title,
                          slug: currentPrescription.slug,
                          difficulty: currentPrescription.difficulty,
                          minutes: currentPrescription.minutes,
                          kind: currentPrescription.kind,
                        }
                      : undefined
                  }
                  controller={prescription}
                  language={language}
                  continuation={continuation}
                  gate={gate}
                  ready={ready}
                  bridgeConnection={connection}
                  agentSignedIn={Boolean(agentStatus?.signedIn)}
                  disabled={busy}
                  tourTarget={lastChallengeMessageId === null}
                  onOpen={onOpen}
                  onChoose={onChoosePrescribed}
                  onOpenDemo={onOpenDemo}
                  onConnect={onManageConnections}
                  onBridgeAction={onBridgeAction}
                />
              )}
              {!continuation && ready && (
                <TodayActionRowBlock
                  actions={DEFAULT_STARTER_ACTIONS}
                  disabled={busy || sending || loadingPrescription}
                  onAction={handleQuickAction}
                />
              )}
              {openFailed && agentStatus?.signedIn && (
                <Button
                  className="text-button"
                  onClick={() => {
                    openedKeyRef.current = `${profileId}:${dayKey}`;
                    void triggerOpening();
                  }}
                >
                  Retry greeting
                </Button>
              )}
            </div>
          </article>
        )}

        {optimisticUserText && (
          <article className="today-chat-turn user" aria-label="Your message">
            <CoachText>{optimisticUserText}</CoachText>
          </article>
        )}

        {sending && (
          <article
            className="today-chat-turn assistant today-chat-thinking"
            aria-label="Cue is thinking"
          >
            <CueThinkingActivity label="Thinking" active />
          </article>
        )}

        {loadError}
        {chatError && (
          <p role="alert" className="prescription-error">
            {chatError}
          </p>
        )}
        <div ref={bottomRef} aria-hidden="true" />
      </div>

      <div ref={dockRef} className="today-chat-composer-dock">
        <ChatComposer
          className="today-chat-composer"
          ariaLabel="Chat with Cue"
          value={draft}
          onChange={setDraft}
          onSubmit={() => void sendMessage(draft)}
          placeholder="Ask Cue for a different problem, topic, timebox, or skill recap…"
          rows={1}
          maxLength={2000}
          disabled={composerDisabled || opening}
          submitDisabled={composerDisabled || opening || !draft.trim()}
          hideSubmitWhenEmpty
          submitLabel={null}
          submitIcon={<ArrowUp size={15} />}
          submitAriaLabel="Send message"
          submitClassName="button primary today-chat-send-btn"
          working={sending || opening}
          stopping={stopping}
          onStop={() => void stopChat()}
          hint={composerHint}
          leftControls={
            messages.some((m) => m.role === "user") && !sending && !opening ? (
              <Button className="text-button" onClick={() => void resetChat()}>
                <RotateCcw size={13} /> Clear chat
              </Button>
            ) : undefined
          }
        />
      </div>
    </div>
  );
}
