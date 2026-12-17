"use client";
import { Button, Panel, Textarea } from "./ui";
import { ChatComposer } from "./chat";
import { useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  CheckCircle2,
  LoaderCircle,
  MessageCircle,
  MessagesSquare,
  Square,
  Target,
} from "lucide-react";
import type { Attempt, ReplayFocus } from "@/lib/types";
import { languageConfig } from "@/lib/languages";
import { latestCoaching, pendingCoaching, readyToMoveOn } from "@/lib/coaching";
import { isDebriefReady } from "@/lib/reflection";
import CoachText from "./coach-text";
import {
  AiFeedbackPrompt,
  SessionFeedbackModal,
  useAiFeedbackLookup,
} from "./feedback";
import { useRegisterReportContext } from "./report-problem";
import AgentActivity from "./agent-activity";
import ResearchSources from "./research-sources";
import type { EditorChatBinding } from "./use-editor-chat";
import { SavedCodeContext } from "./chat-code-context";

export type CoachRequest = {
  id: string;
  text: string;
  focus?: ReplayFocus;
  editor?: import("@/lib/types").EditorChatContext;
};
export default function FocusedLearning({
  attempt: a,
  busy,
  stopping = false,
  onMutate,
  onAgent,
  onStopAgent,
  onHome,
  onError,
  editor,
  saveWorkspace,
}: {
  attempt: Attempt;
  busy: boolean;
  stopping?: boolean;
  onMutate: (body: unknown) => Promise<void>;
  onAgent: (
    action: "evaluate" | "coach",
    message?: CoachRequest,
  ) => Promise<boolean>;
  onStopAgent?: (opts?: {
    discardPending?: boolean;
    scope?: "reflection" | "coaching";
  }) => Promise<
    { stopped: boolean; discarded: { id: string; text: string } | null } | undefined
  >;
  onHome: () => void;
  onError: (error: unknown) => void;
  editor?: EditorChatBinding;
  saveWorkspace?: () => Promise<void>;
}) {
  const [answer, setAnswer] = useState("");
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [feedbackModalOpen, setFeedbackModalOpen] = useState(false);
  const { itemsByKey, ensureAttempt } = useAiFeedbackLookup();
  useEffect(() => {
    ensureAttempt(a.id);
  }, [ensureAttempt, a.id]);
  useRegisterReportContext(`focused-learning:${a.id}`, () => ({
    view: "focused-learning",
    attemptId: a.id,
    problemTitle: a.problem.title,
  }));
  const draftRequest = useRef<CoachRequest | undefined>(undefined);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (editor?.focusRequest) {
      input.current?.focus();
      input.current?.scrollIntoView({ block: "center" });
    }
  }, [editor?.focusRequest]);
  const followup = a.followup;
  const evaluation =
    (followup?.evaluationRevision !== undefined
      ? a.evaluations[followup.evaluationRevision]
      : a.evaluations.findLast((ev) => Boolean(ev.exercise?.prompt?.trim()))) ??
    a.evaluations.at(-1);
  const hasExercise = Boolean(
    evaluation &&
      isDebriefReady(evaluation) &&
      evaluation.exercise?.prompt?.trim(),
  );
  const debriefTriggerKey = `${a.id}:${a.evaluations.length}:${evaluation?.createdAt ?? 0}`;
  const debriefTriggered = useRef<string | undefined>(undefined);
  const messages = followup?.messages ?? [];
  const lastCoach = latestCoaching(a);
  const understanding = lastCoach?.understanding;
  const pending = pendingCoaching(a);
  const sufficient = readyToMoveOn(a);
  const closed = a.phase === "complete";
  const started = Boolean(followup?.feedback || lastCoach);
  const hasRatedSession = Boolean(itemsByKey[`coaching-session:${a.id}`]);
  useEffect(() => {
    if (
      !hasExercise &&
      !closed &&
      !busy &&
      evaluation?.debriefStatus !== "failed" &&
      debriefTriggered.current !== debriefTriggerKey
    ) {
      debriefTriggered.current = debriefTriggerKey;
      void onAgent("evaluate");
    }
  }, [hasExercise, closed, busy, evaluation?.debriefStatus, debriefTriggerKey, onAgent]);
  useEffect(() => {
    if (
      draftRequest.current &&
      messages.some((m) => m.id === draftRequest.current!.id)
    ) {
      setDraft("");
      draftRequest.current = undefined;
    }
  }, [a]);
  const safe = async (fn: () => Promise<void>) => {
    setSaving(true);
    try {
      await fn();
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
    }
  };
  const completeAndExit = () =>
    safe(async () => {
      if (!closed)
        await onMutate({
          action: "complete",
          reason: sufficient ? "sufficient" : started ? "manual" : "skipped",
        });
      onHome();
    });
  const moveOn = () => {
    if (started && !closed && !hasRatedSession) {
      setFeedbackModalOpen(true);
      return;
    }
    completeAndExit();
  };
  const send = async () => {
    if (!draft.trim() || busy || saving || pending || closed) return;
    setSaving(true);
    try {
      const request =
        draftRequest.current?.text === draft.trim()
          ? draftRequest.current
          : {
              id: crypto.randomUUID(),
              text: draft.trim(),
              editor: editor?.current
                ? { ...editor.context(), source: "coached" as const }
                : undefined,
            };
      if (!draftRequest.current) await saveWorkspace?.();
      draftRequest.current = request;
      if (await onAgent("coach", request)) {
        setDraft("");
        editor?.clear();
        draftRequest.current = undefined;
      }
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
      input.current?.focus();
    }
  };
  const handleStop = async (discardPending = true) => {
    const res = await onStopAgent?.({ discardPending, scope: "coaching" });
    if (res?.discarded?.text) {
      draftRequest.current = undefined;
      setDraft(res.discarded.text);
      requestAnimationFrame(() => input.current?.focus());
    } else if (res?.stopped) {
      draftRequest.current = undefined;
      requestAnimationFrame(() => input.current?.focus());
    }
  };
  return (
    <div className="learning-grid conversational-learning">
      <Panel className="panel exercise-card">
        {/* The page heading already says "Focused practice"; keep the timing. */}
        <div className="card-topline">
          <span className="text-muted">
            <Target size={14} /> UNTIMED · ABOUT 2–5 MIN
          </span>
        </div>
        <h2>
          {hasExercise ? (
            <CoachText inline sources={evaluation!.research?.sources}>
              {evaluation!.exercise.title}
            </CoachText>
          ) : (
            "Preparing your learning session"
          )}
        </h2>
        {hasExercise ? (
          <CoachText prompt sources={evaluation!.research?.sources}>
            {evaluation!.exercise.prompt}
          </CoachText>
        ) : evaluation?.debriefStatus === "failed" ? (
          <div className="reflection-debrief-status failed" role="status">
            <p className="small">
              {evaluation.debriefError ??
                "Could not prepare the focused exercise right now."}
            </p>
            {!closed && !busy && (
              <Button
                className="button secondary"
                onClick={() => void onAgent("evaluate")}
              >
                Retry exercise
              </Button>
            )}
          </div>
        ) : (
          <p className="small focused-preparing" role="status">
            <LoaderCircle size={16} className="spin" />
            Preparing your focused practice exercise from the reflection…
          </p>
        )}
        {!followup ? (
          closed ? (
            <p className="small">
              You moved on without a focused response. Your assessment is saved.
            </p>
          ) : (
            <>
              <label htmlFor="first-answer" className="field-label">
                Your first response
              </label>
              <Textarea
                id="first-answer"
                className="answer-input"
                placeholder={`Explain your reasoning or write a small ${languageConfig(a.language).profileLabel} snippet…`}
                value={answer}
                maxLength={20000}
                onChange={(e) => setAnswer(e.target.value)}
              />
              <p className="small">
                One independent response, preserved before the conversation
                begins.
              </p>
              <Button
                className="button primary"
                disabled={busy || saving || !answer.trim() || !hasExercise}
                onClick={() =>
                  void safe(async () => {
                    await onMutate({ action: "answer", answer });
                  })
                }
              >
                Save my first response <ArrowRight size={16} />
              </Button>
            </>
          )
        ) : (
          <>
            <span className="stat-label">First response</span>
            <pre className="answer-snapshot">{followup.answer}</pre>
            {followup.feedback &&
              followup.feedback !==
                messages.find(
                  (m) =>
                    m.role === "assistant" && m.replyTo === "first-response",
                )?.text && (
                <details className="earlier-feedback">
                  <summary>
                    Earlier feedback · {followup.outcome?.replaceAll("-", " ")}
                  </summary>
                  <CoachText sources={followup.research?.sources}>
                    {followup.feedback}
                  </CoachText>
                  <ResearchSources research={followup.research} />
                  <AiFeedbackPrompt
                    variant="inline"
                    target={{
                      kind: "coaching-message",
                      attemptId: a.id,
                      messageId: "legacy-feedback",
                    }}
                  />
                  <p className="small">
                    This earlier assessment is preserved. You can discuss or
                    challenge it below.
                  </p>
                </details>
              )}
            <div className="coaching-conversation">
              <div className="conversation-heading">
                <MessageCircle size={16} />
                <h3>Talk it through</h3>
                <span>Ask. Explain. Challenge.</span>
              </div>
              {!messages.length && (
                <p className="small">
                  Cue looks for understanding in your reasoning. You can
                  ask follow-ups or question its interpretation.
                </p>
              )}
              <div
                className="coach-messages"
                aria-label="Coaching conversation"
                aria-live="polite"
                aria-relevant="additions"
              >
                {messages.map((m) => (
                  <article
                    className={`coach-message ${m.role}`}
                    key={m.id}
                    id={`message-${m.id}`}
                    data-report-region={
                      m.role === "assistant" ? "coaching-message" : undefined
                    }
                    data-report-label={
                      m.role === "assistant" ? "Reply from Cue" : undefined
                    }
                    data-report-attempt-id={a.id}
                    data-report-message-id={m.id}
                    data-report-trace-id={m.research?.traceId}
                  >
                    <span className="message-author">
                      {m.role === "assistant" ? (
                        <>
                          <MessagesSquare size={14} /> Cue
                        </>
                      ) : (
                        "You"
                      )}
                    </span>
                    <CoachText sources={m.research?.sources}>
                      {m.text}
                    </CoachText>
                    <ResearchSources research={m.research} />
                    {m.role === "assistant" && (
                      <>
                        <AgentActivity
                          attemptId={a.id}
                          feature="coaching"
                          traceId={m.research?.traceId}
                        />
                        <AiFeedbackPrompt
                          variant="inline"
                          target={{
                            kind: "coaching-message",
                            attemptId: a.id,
                            messageId: m.id,
                          }}
                        />
                      </>
                    )}
                    <SavedCodeContext context={m.editor} />
                  </article>
                ))}
              </div>
              {(busy || pending) && (
                <AgentActivity
                  attemptId={a.id}
                  feature="coaching"
                  active={busy}
                  onStop={() => void handleStop(true)}
                  stopping={stopping}
                />
              )}
              {!closed && (
                <>
                  {!lastCoach && !pending && (
                    busy || stopping ? (
                      <Button
                        type="button"
                        className="button secondary stop-agent"
                        disabled={stopping}
                        onClick={() => void handleStop(false)}
                      >
                        <Square size={14} fill="currentColor" />{" "}
                        {stopping ? "Stopping…" : "Stop"}
                      </Button>
                    ) : (
                      <Button
                        className="button primary"
                        disabled={saving}
                        onClick={() => void onAgent("coach")}
                      >
                        <MessagesSquare size={16} />
                        {followup.feedback
                          ? "Revisit this feedback with Cue"
                          : "Get focused feedback"}
                      </Button>
                    )
                  )}
                  {pending && !busy && (
                    <div className="pending-reply" role="status">
                      <p>
                        Your message is saved. Cue’s reply hasn’t arrived
                        yet.
                      </p>
                      <div className="pending-reply-actions">
                        <Button
                          className="button secondary"
                          disabled={saving || stopping}
                          onClick={() => void onAgent("coach")}
                        >
                          Retry Cue’s reply
                        </Button>
                        <Button
                          className="text-button"
                          disabled={saving || stopping}
                          onClick={() => void handleStop(true)}
                        >
                          Edit turn
                        </Button>
                      </div>
                    </div>
                  )}
                  {started && (
                    <ChatComposer
                      className="coach-composer"
                      id="coach-message"
                      label={
                        sufficient
                          ? "Keep talking, if you’d like"
                          : "Your reply or question"
                      }
                      textareaRef={input}
                      value={draft}
                      onChange={setDraft}
                      onSubmit={() => void send()}
                      maxLength={20000}
                      placeholder="Ask Cue a follow-up or challenge the feedback…"
                      editor={editor}
                      disabled={
                        busy || saving || stopping || Boolean(pending)
                      }
                      submitDisabled={
                        saving || Boolean(pending) || !draft.trim()
                      }
                      working={busy}
                      stopping={stopping}
                      onStop={() => void handleStop(true)}
                      hintVariant="small"
                      hint={
                        <span className="small">
                          {busy
                            ? "Cue is working · Click Stop to interrupt"
                            : "Enter to send · Shift + Enter for a new line"}
                        </span>
                      }
                    />
                  )}
                </>
              )}
            </div>
          </>
        )}
      </Panel>
      <aside className="learning-side">
        <Panel
          className={`panel session-check ${sufficient ? "ready" : ""}`}
          aria-live="polite"
        >
          <span className="stat-label">
            {closed ? "Session ended" : "This session"}
          </span>
          <h3>
            {closed
              ? a.learningExit?.reason === "sufficient"
                ? "Understanding demonstrated"
                : a.learningExit?.reason === "skipped"
                  ? "Coaching skipped"
                  : "You chose to move on"
              : sufficient
                ? "Enough evidence to move on"
                : "Working through the concept"}
          </h3>
          {understanding ? (
            <>
              <CoachText sources={lastCoach?.research?.sources}>
                {understanding.summary}
              </CoachText>
              <ul className="concept-checks">
                {understanding.criteria.map((c, index) => (
                  <li key={index}>
                    <span
                      className={c.status === "demonstrated" ? "met" : "open"}
                    >
                      {c.status === "demonstrated" ? (
                        <CheckCircle2 size={16} />
                      ) : (
                        <MessageCircle size={16} />
                      )}
                      <CoachText inline sources={lastCoach?.research?.sources}>
                        {c.concept}
                      </CoachText>
                    </span>
                    {c.evidence.length > 0 && (
                      <details>
                        <summary>See the evidence</summary>
                        {c.evidence.map((e, i) => (
                          <blockquote key={i}>
                            <p>{e.quote}</p>
                            <cite>
                              {e.messageId === "first-response"
                                ? "Your first response"
                                : "Your conversation response"}
                            </cite>
                          </blockquote>
                        ))}
                      </details>
                    )}
                  </li>
                ))}
              </ul>
              <p className="small">
                {understanding.support === "independent"
                  ? "Evidence from your first response."
                  : understanding.support === "coached"
                    ? "Evidence includes your reasoning during coaching."
                    : "Exploratory evidence; independent recall is unassessed."}{" "}
                A future revisit will check retention.
              </p>
            </>
          ) : (
            <p>
              {closed
                ? "Your recorded work is saved. Moving on does not count as demonstrating this concept."
                : "Explain the idea in your own way. The coach will ask about any real gaps and recognize when you’ve shown enough."}
            </p>
          )}
          <Button
            className={`button ${sufficient || closed ? "primary" : "secondary"} full`}
            disabled={saving && !busy}
            onClick={() => void moveOn()}
          >
            {closed
              ? "Back to today"
              : sufficient
                ? "Move on"
                : started
                  ? "Move on for now"
                  : "Skip coaching"}{" "}
            <ArrowRight size={16} />
          </Button>
          {closed && evaluation && (
            <Button
              className="button secondary full"
              disabled={saving || busy}
              onClick={() =>
                void safe(async () => {
                  await onMutate({ action: "learn" });
                })
              }
            >
              {followup ? "Continue coaching" : "Try focused practice"}
            </Button>
          )}
          {!closed && !sufficient && (
            <p className="small exit-note">
              You can leave whenever you’re ready. This won’t count as a
              completed understanding check.
            </p>
          )}
          {!closed && sufficient && (
            <p className="small exit-note">
              You’re ready for the next activity. More conversation is optional.
            </p>
          )}
        </Panel>
        {closed && (
          <Panel className="panel next-card">
            <span className="stat-label">Next step</span>
            <h3>A problem chosen from your practice</h3>
            <p>
              Return to Today for a timed problem selected using your latest
              evidence.
            </p>
            <Button className="button secondary" onClick={onHome}>
              Choose my next problem <ArrowRight size={16} />
            </Button>
          </Panel>
        )}
        {started && (sufficient || closed) && (
          <AiFeedbackPrompt
            variant="session"
            prompt="How helpful was Cue?"
            target={{ kind: "coaching-session", attemptId: a.id }}
          />
        )}
        <Panel className="panel">
          <span className="stat-label">Focus skill</span>
          <h3>
            {evaluation?.exercise?.skill?.trim() ? (
              <CoachText inline sources={evaluation?.research?.sources}>
                {evaluation.exercise.skill.trim()}
              </CoachText>
            ) : hasExercise ? (
              a.problem.title
            ) : (
              "Synthesizing focus skill…"
            )}
          </h3>
          {evaluation?.gaps?.[0]?.observation ? (
            <CoachText sources={evaluation?.research?.sources}>
              {evaluation.gaps[0].observation}
            </CoachText>
          ) : (
            <p>
              Reinforce a skill from this assessment with a smaller, focused
              question.
            </p>
          )}
        </Panel>
      </aside>
      <SessionFeedbackModal
        opened={feedbackModalOpen}
        title="Before you wrap up"
        prompt="How helpful was Cue?"
        target={{ kind: "coaching-session", attemptId: a.id }}
        confirmLabel="Save & move on"
        skipLabel="Skip & move on"
        onComplete={() => {
          setFeedbackModalOpen(false);
          completeAndExit();
        }}
        onSkip={() => {
          setFeedbackModalOpen(false);
          completeAndExit();
        }}
      />
    </div>
  );
}
