"use client";
import { useEffect, useRef, useState } from "react";
import { Button } from "./ui";
import { PromptbookPanel } from "./chat";
import CoachText from "./coach-text";
import { AiFeedbackPrompt, useAiFeedbackLookup } from "./feedback";
import AgentActivity from "./agent-activity";
import ResearchSources from "./research-sources";
import { api } from "@/lib/browser";
import { migrateLegacyDuoStorage } from "@/lib/browser-data";
import { languageConfig, type LanguageId } from "@/lib/languages";
import {
  DEFAULT_PROMPTBOOK_THREAD_ID,
  derivePromptbookThreads,
  normalizePromptbookThreadId,
} from "@/lib/promptbook";
import type { JavaHelp, EvidenceEvent, Problem } from "@/lib/types";
import type { EditorChatBinding } from "./use-editor-chat";
import { SavedCodeContext } from "./chat-code-context";
export type RecordHelp = (
  id: string,
  stage: "request" | "response",
  detail: string,
) => Promise<EvidenceEvent>;

export function JavaHelpLog({
  attemptId,
  entries,
  onJump,
  language = "java",
  showThreadTags = Boolean(onJump),
}: {
  attemptId?: string;
  entries: JavaHelp[];
  onJump?: (h: JavaHelp) => void;
  language?: LanguageId;
  showThreadTags?: boolean;
}) {
  const cfg = languageConfig(language);
  const { ensureAttempt } = useAiFeedbackLookup();
  useEffect(() => {
    if (attemptId) ensureAttempt(attemptId);
  }, [ensureAttempt, attemptId]);
  const threads = showThreadTags ? derivePromptbookThreads(entries) : [];
  const threadIndexById =
    threads.length > 1
      ? new Map(threads.map((t) => [t.id, t.index]))
      : undefined;
  return (
    <>
      {entries.map((h) => {
        const threadNum = threadIndexById?.get(
          normalizePromptbookThreadId(h.threadId),
        );
        return (
        <article
          className="java-help-exchange"
          key={h.id}
          data-report-region="reference-help"
          data-report-label="Cue lookup"
          data-report-attempt-id={attemptId}
          data-report-message-id={h.id}
          data-report-trace-id={h.research?.traceId}
        >
          <div className="promptbook-user-row">
            {threadNum && (
              <span className="promptbook-meta-tag">Chat {threadNum}</span>
            )}
            <div className="promptbook-user-bubble">
              <CoachText>{h.question}</CoachText>
              <SavedCodeContext context={h.editor} />
            </div>
          </div>
          {h.answer ? (
            <>
              {h.kind === "redirect" && (
                <div className="promptbook-redirect-row">
                  <span className="promptbook-redirect-note">
                    Coaching deferred
                  </span>
                </div>
              )}
              <CoachText sources={h.research?.sources}>{h.answer}</CoachText>
              <ResearchSources research={h.research} />
              {attemptId && (
                <>
                  <AgentActivity
                    attemptId={attemptId}
                    feature="java-help"
                    traceId={h.research?.traceId}
                    subjectId={h.id}
                  />
                  <AiFeedbackPrompt
                    variant="inline"
                    target={{
                      kind: "reference-help",
                      attemptId,
                      messageId: h.id,
                    }}
                  />
                </>
              )}
              {!!h.sources?.length && !h.research && (
                <div className="java-help-sources">
                  {h.sources.map((url, i) => (
                    <a
                      key={url}
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer"
                    >
                      {cfg.shortLabel} documentation
                      {h.sources!.length > 1 ? ` ${i + 1}` : ""}
                    </a>
                  ))}
                </div>
              )}
            </>
          ) : (
            <p className="small">
              {onJump
                ? "No answer was delivered during this assessment."
                : h.state === "pending"
                  ? `Looking up the ${cfg.profileLabel} reference…`
                  : h.state === "failed"
                    ? h.error === "Stopped by user."
                      ? "Lookup stopped."
                      : "The lookup did not finish. Your question is saved."
                    : "Reply ready to open."}
            </p>
          )}
          {onJump && (
            <Button className="text-button" onClick={() => onJump(h)}>
              Jump to this lookup
            </Button>
          )}
        </article>
        );
      })}
    </>
  );
}
export default function JavaHelpChat({
  attemptId,
  initial,
  open,
  disabled,
  onRecord,
  onClose,
  editor,
  language = "java",
  problemSnapshot,
  embedded = false,
}: {
  attemptId: string;
  initial: JavaHelp[];
  open: boolean;
  disabled: boolean;
  onRecord: RecordHelp;
  onClose: () => void;
  editor: EditorChatBinding;
  language?: LanguageId;
  problemSnapshot?: Problem;
  embedded?: boolean;
}) {
  const cfg = languageConfig(language);
  const [entries, setEntries] = useState(initial);
  const [draftThreadIds, setDraftThreadIds] = useState<string[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>(() => {
    const latest = derivePromptbookThreads(initial)
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    return latest?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID;
  });
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const askAbort = useRef<AbortController | undefined>(undefined);
  const userStopped = useRef(false);
  const [localRequest, setLocalRequest] = useState<{
    id: string;
    threadId?: string;
    question: string;
    seq?: number;
    editor?: JavaHelp["editor"];
  }>();
  const attemptedDelivery = useRef(new Set<string>());
  const delivery = useRef(false);
  const enabled = useRef(false);
  enabled.current = open && !disabled;
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    setDraftThreadIds([]);
    const latest = derivePromptbookThreads(initial)
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    setActiveThreadId(latest?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attemptId]);

  const threads = derivePromptbookThreads(entries, draftThreadIds);
  const pending = entries.findLast((h) => h.state === "pending");
  const ready = entries.find((h) => h.state === "ready" && !h.deliveredAt);
  const inFlightEntry = pending ?? ready;
  const pinnedThreadId = inFlightEntry
    ? normalizePromptbookThreadId(inFlightEntry.threadId)
    : localRequest
      ? normalizePromptbookThreadId(localRequest.threadId)
      : undefined;
  const resolvedThreadId =
    pinnedThreadId && threads.some((t) => t.id === pinnedThreadId)
      ? pinnedThreadId
      : threads.some((t) => t.id === activeThreadId)
        ? activeThreadId
        : (threads.at(-1)?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID);
  const visibleEntries = entries.filter(
    (h) => normalizePromptbookThreadId(h.threadId) === resolvedThreadId,
  );
  const failed =
    visibleEntries.at(-1)?.state === "failed"
      ? visibleEntries.at(-1)
      : undefined;
  const busyThreadSwitch =
    working || stopping || !!pending || !!localRequest || !!ready;

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open, editor.focusRequest]);
  const key = `c2c-java-help-${attemptId}`;
  const remember = (value: typeof localRequest) => {
    setLocalRequest(value);
    try {
      if (value) localStorage.setItem(key, JSON.stringify(value));
      else localStorage.removeItem(key);
    } catch {}
  };
  const refresh = async () => {
    const r = await api(`/api/java-help?id=${attemptId}`);
    setEntries(r.help);
    return r.help as JavaHelp[];
  };
  useEffect(() => {
    migrateLegacyDuoStorage();
    try {
      const saved = JSON.parse(localStorage.getItem(key) ?? "null");
      if (saved?.id && saved.question) setLocalRequest(saved);
    } catch {}
  }, [key]);
  useEffect(() => {
    if (!open) return;
    void refresh().catch((e) => setError(e.message));
    const timer = setInterval(() => void refresh().catch(() => {}), 2000);
    return () => clearInterval(timer);
  }, [open, attemptId]);
  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [visibleEntries.length, visibleEntries.at(-1)?.deliveredAt, resolvedThreadId]);
  const showReply = async (h: JavaHelp) => {
    if (!enabled.current || delivery.current) return;
    delivery.current = true;
    attemptedDelivery.current.add(h.id);
    try {
      const e = await onRecord(
        h.id,
        "response",
        `${cfg.profileLabel} reference reply requested for display`,
      );
      if (!enabled.current) return;
      const r = await api("/api/java-help", {
        action: "deliver",
        attemptId,
        id: h.id,
        seq: e.seq,
      });
      setEntries(r.help);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      delivery.current = false;
    }
  };
  useEffect(() => {
    const ready = entries.find(
      (h) =>
        h.state === "ready" &&
        !h.deliveredAt &&
        !attemptedDelivery.current.has(h.id),
    );
    if (ready && open && !disabled) void showReply(ready);
    if (
      localRequest &&
      entries.some((h) => h.id === localRequest.id && h.state === "ready")
    )
      remember(undefined);
  }, [entries, open, disabled]);
  const startNewChat = () => {
    if (disabled || busyThreadSwitch || visibleEntries.length === 0) return;
    const nextId = crypto.randomUUID();
    setDraftThreadIds((prev) =>
      prev.includes(nextId) ? prev : [...prev, nextId],
    );
    setActiveThreadId(nextId);
    setDraft("");
    setError("");
  };

  const ask = async (retry?: JavaHelp) => {
    if (working || stopping || !enabled.current) return;
    let request = retry
      ? {
          id: retry.id,
          threadId: normalizePromptbookThreadId(retry.threadId),
          question: retry.question,
          seq: retry.requestSeq,
          editor: retry.editor,
        }
      : (localRequest ?? {
          id: crypto.randomUUID(),
          threadId: resolvedThreadId,
          question: draft.trim(),
          seq: undefined,
          editor: undefined as JavaHelp["editor"],
        });
    if (!request.question) return;
    const targetThreadId = normalizePromptbookThreadId(
      request.threadId ?? resolvedThreadId,
    );
    request = { ...request, threadId: targetThreadId };
    const controller = new AbortController();
    askAbort.current = controller;
    userStopped.current = false;
    setWorking(true);
    setError("");
    remember(request);
    try {
      if (!request.seq) {
        const context = editor.context();
        const event = await onRecord(
          request.id,
          "request",
          `Java help: ${request.question.slice(0, 2800)}`,
        );
        request = {
          ...request,
          seq: event.seq,
          editor: { ...context, source: "recording", seq: event.seq },
        };
        remember(request);
      }
      if (!enabled.current || controller.signal.aborted) return;
      const response = await api(
        "/api/java-help",
        {
          action: "ask",
          attemptId,
          ...request,
          ...(problemSnapshot?.content ? { problemSnapshot } : {}),
        },
        { signal: controller.signal },
      );
      setDraftThreadIds((prev) =>
        prev.filter(
          (tid) =>
            !(response.help as JavaHelp[]).some(
              (h) => normalizePromptbookThreadId(h.threadId) === tid,
            ),
        ),
      );
      setEntries(response.help);
      setDraft("");
      editor.clear();
      remember(undefined);
    } catch (e) {
      if (!userStopped.current && !controller.signal.aborted) {
        setError(e instanceof Error ? e.message : String(e));
        await refresh().catch(() => {});
      }
    } finally {
      if (askAbort.current === controller) askAbort.current = undefined;
      setWorking(false);
    }
  };
  const stop = async () => {
    if (stopping) return;
    const prevQuestion =
      localRequest?.question ?? pending?.question ?? draft;
    userStopped.current = true;
    setStopping(true);
    askAbort.current?.abort();
    try {
      const res = await api("/api/java-help", {
        action: "stop",
        attemptId,
      });
      setEntries(res.help);
      remember(undefined);
      setError("");
      if (prevQuestion) setDraft(prevQuestion);
      requestAnimationFrame(() => input.current?.focus());
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  };

  const blocked =
    disabled || working || stopping || !!pending || !!localRequest || !!ready;

  return (
    <PromptbookPanel
      language={cfg.id}
      embedded={embedded}
      onClose={onClose}
      threads={threads}
      activeThreadId={resolvedThreadId}
      onSelectThread={(v) => {
        setActiveThreadId(v);
        setError("");
      }}
      onNewChat={startNewChat}
      newChatDisabled={disabled || busyThreadSwitch || visibleEntries.length === 0}
      threadSwitchDisabled={busyThreadSwitch}
      note="Timer keeps running · chats are saved with this attempt."
      hasVisibleMessages={visibleEntries.length > 0}
      scrollKey={`${resolvedThreadId}:${visibleEntries.length}:${visibleEntries.at(-1)?.deliveredAt ?? ""}`}
      error={error}
      draft={draft}
      onDraftChange={setDraft}
      onAsk={() => void ask()}
      onStop={() => void stop()}
      working={working}
      stopping={stopping}
      inputDisabled={blocked}
      submitDisabled={blocked || !draft.trim()}
      placeholder={
        disabled
          ? "Resume the timer to ask a question"
          : `Ask about ${cfg.profileLabel} APIs or syntax…`
      }
      editor={editor}
      textareaRef={input}
      messages={
        <JavaHelpLog
          attemptId={attemptId}
          entries={visibleEntries}
          language={cfg.id}
          showThreadTags={false}
        />
      }
      afterMessages={
        <>
          {(working || pending) && (
            <AgentActivity
              attemptId={attemptId}
              feature="java-help"
              active={working}
              subjectId={localRequest?.id ?? pending?.id}
              onStop={() => void stop()}
              stopping={stopping}
            />
          )}
          {ready && (
            <Button
              className="button secondary"
              disabled={disabled}
              onClick={() => void showReply(ready)}
            >
              Open reply
            </Button>
          )}
          {(pending || failed || localRequest) && !working && (
            <Button
              className="button secondary"
              disabled={disabled}
              onClick={() =>
                void ask(pending ?? (localRequest ? undefined : failed))
              }
            >
              Retry saved question
            </Button>
          )}
          {localRequest && !working && !pending && !ready && (
            <Button
              className="text-button"
              disabled={disabled}
              onClick={() => {
                remember(undefined);
                setDraft("");
                setError("");
              }}
            >
              Ask a different question
            </Button>
          )}
        </>
      }
    />
  );
}
