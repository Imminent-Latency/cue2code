"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle } from "lucide-react";
import { PromptbookPanel } from "./chat";
import CoachText from "./coach-text";
import { AiFeedbackPrompt } from "./feedback";
import ResearchSources from "./research-sources";
import { api } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import {
  DEFAULT_PROMPTBOOK_THREAD_ID,
  derivePromptbookThreads,
  normalizePromptbookThreadId,
} from "@/lib/promptbook";
import type { AocHelpEntry } from "@/lib/aoc-types";
import type { SystemsCheckPart } from "@/lib/systemscheck-types";
import type { EditorChatBinding } from "./use-editor-chat";
import { SavedCodeContext } from "./chat-code-context";

export default function SystemsCheckHelpChat({
  mission,
  language,
  open,
  entries,
  onChange,
  onClose,
  editor,
  embedded = false,
  part,
  activeFile,
  entryPath,
  sessionId,
  missionSnapshot,
}: {
  mission: number;
  language: LanguageId;
  open: boolean;
  entries: AocHelpEntry[];
  onChange: (entries: AocHelpEntry[]) => void;
  onClose: () => void;
  editor: EditorChatBinding;
  embedded?: boolean;
  part?: number;
  activeFile?: string;
  entryPath?: string;
  sessionId?: string;
  missionSnapshot?: {
    title?: string;
    parts?: SystemsCheckPart[];
    examples?: unknown[];
  };
}) {
  const cfg = languageConfig(language);
  const [draftThreadIds, setDraftThreadIds] = useState<string[]>([]);
  const [activeThreadId, setActiveThreadId] = useState<string>(
    DEFAULT_PROMPTBOOK_THREAD_ID,
  );
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const askAbort = useRef<AbortController | undefined>(undefined);
  const userStopped = useRef(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setDraftThreadIds([]);
    const latest = derivePromptbookThreads(entries)
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    setActiveThreadId(latest?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mission]);

  const threads = derivePromptbookThreads(entries, draftThreadIds);
  const pending = entries.findLast((h) => h.state === "pending");
  const resolvedThreadId = pending
    ? normalizePromptbookThreadId(pending.threadId)
    : threads.some((t) => t.id === activeThreadId)
      ? activeThreadId
      : (threads.at(-1)?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID);
  const visibleEntries = entries.filter(
    (h) => normalizePromptbookThreadId(h.threadId) === resolvedThreadId,
  );

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open, editor.focusRequest]);

  const hasPending = Boolean(pending);
  useEffect(() => {
    if (!hasPending || working) return;
    let cancelled = false;
    const poll = async () => {
      try {
        const res = await api(`/api/systemscheck/help?mission=${mission}`);
        if (!cancelled) onChangeRef.current(res.help);
      } catch {
        /* Ignore polling errors while waiting for active run. */
      }
    };
    void poll();
    const timer = setInterval(() => void poll(), 2000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [mission, hasPending, working]);

  const startNewChat = () => {
    if (working || stopping || !!pending || visibleEntries.length === 0) return;
    const nextId = crypto.randomUUID();
    setDraftThreadIds((prev) =>
      prev.includes(nextId) ? prev : [...prev, nextId],
    );
    setActiveThreadId(nextId);
    setDraft("");
    setError("");
  };

  const ask = async () => {
    const q = draft.trim();
    if (!q || working || stopping || pending) return;
    const id = crypto.randomUUID();
    const threadId = resolvedThreadId;
    const controller = new AbortController();
    askAbort.current = controller;
    userStopped.current = false;
    setWorking(true);
    setError("");
    try {
      const ctx = editor.context();
      const editorCtx = { ...ctx, source: "coached" as const };
      onChange([
        ...entries,
        {
          id,
          threadId,
          language: cfg.id,
          question: q,
          askedAt: Date.now(),
          state: "pending",
          editor: editorCtx,
          ...(part ? { part } : {}),
          ...(activeFile ? { activeFile } : {}),
          ...(entryPath ? { entryPath } : {}),
          ...(sessionId ? { sessionId } : {}),
        },
      ]);
      const res = await api(
        "/api/systemscheck/help",
        {
          action: "ask",
          mission,
          id,
          threadId,
          language: cfg.id,
          question: q,
          editor: editorCtx,
          ...(part ? { part } : {}),
          ...(activeFile ? { activeFile } : {}),
          ...(entryPath ? { entryPath } : {}),
          ...(sessionId ? { sessionId } : {}),
          ...(missionSnapshot ? { missionSnapshot } : {}),
        },
        { signal: controller.signal },
      );
      setDraftThreadIds((prev) =>
        prev.filter(
          (tid) =>
            !(res.help as AocHelpEntry[]).some(
              (h) => normalizePromptbookThreadId(h.threadId) === tid,
            ),
        ),
      );
      onChange(res.help);
      setDraft("");
      editor.clear();
    } catch (e) {
      if (!userStopped.current && !controller.signal.aborted) {
        setError(e instanceof Error ? e.message : String(e));
        try {
          const refreshed = await api(`/api/systemscheck/help?mission=${mission}`);
          onChange(refreshed.help);
        } catch {
          /* Ignore refresh fallback error. */
        }
      }
    } finally {
      if (askAbort.current === controller) askAbort.current = undefined;
      setWorking(false);
    }
  };

  const stop = async () => {
    if (stopping) return;
    userStopped.current = true;
    setStopping(true);
    askAbort.current?.abort();
    try {
      const res = await api("/api/systemscheck/help", { action: "stop", mission });
      onChange(res.help);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  };

  return (
    <PromptbookPanel
      language={language}
      embedded={embedded}
      onClose={onClose}
      threads={threads}
      activeThreadId={resolvedThreadId}
      onSelectThread={(v) => {
        setActiveThreadId(v);
        setError("");
      }}
      onNewChat={startNewChat}
      newChatDisabled={
        working || stopping || !!pending || visibleEntries.length === 0
      }
      threadSwitchDisabled={working || stopping || !!pending}
      note={<span>Untimed · no coaching record or ratings.</span>}
      hasVisibleMessages={visibleEntries.length > 0}
      scrollKey={`${resolvedThreadId}:${visibleEntries.length}:${visibleEntries.at(-1)?.state ?? ""}`}
      error={error}
      draft={draft}
      onDraftChange={setDraft}
      onAsk={() => void ask()}
      onStop={() => void stop()}
      working={working || hasPending}
      stopping={stopping}
      inputDisabled={working || stopping || !!pending}
      submitDisabled={!draft.trim() || !!pending}
      editor={editor}
      textareaRef={input}
      messages={visibleEntries.map((h) => {
        const entryCfg = languageConfig(h.language);
        return (
          <article
            className="java-help-exchange"
            key={h.id}
            data-report-region="systemscheck-reference-help"
            data-report-label={`Systems Check Mission ${mission} Promptbook`}
            data-report-message-id={h.id}
            data-report-trace-id={h.research?.traceId}
          >
            <div className="promptbook-user-row">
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
                      Reference boundary
                    </span>
                  </div>
                )}
                <CoachText sources={h.research?.sources}>{h.answer}</CoachText>
                <ResearchSources research={h.research} />
                <AiFeedbackPrompt
                  variant="inline"
                  target={{
                    kind: "systemscheck-reference-help",
                    mission,
                    messageId: h.id,
                    language: h.language,
                  }}
                />
              </>
            ) : (
              <p className="small aoc-help-state">
                {h.state === "pending" ? (
                  <>
                    <LoaderCircle size={14} className="spin" /> Looking up the{" "}
                    {entryCfg.profileLabel} reference…
                  </>
                ) : h.error === "Stopped by user." ? (
                  "Lookup stopped."
                ) : (
                  h.error || "The lookup did not finish."
                )}
              </p>
            )}
          </article>
        );
      })}
    />
  );
}
