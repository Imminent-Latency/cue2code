"use client";

import { useEffect, useRef, useState } from "react";
import { LoaderCircle, Trash2 } from "lucide-react";
import { Button } from "./ui";
import { PromptbookPanel } from "./chat";
import CoachText from "./coach-text";
import { AiFeedbackPrompt } from "./feedback";
import ResearchSources from "./research-sources";
import { api } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import {
  DEFAULT_PROMPTBOOK_THREAD_ID,
  PROMPTBOOK_NAME,
  derivePromptbookThreads,
  normalizePromptbookThreadId,
} from "@/lib/promptbook";
import type { AocHelpEntry } from "@/lib/aoc-types";
import type { EditorChatBinding } from "./use-editor-chat";
import { SavedCodeContext } from "./chat-code-context";

export default function AocHelpChat({
  day,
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
}: {
  day: number;
  language: LanguageId;
  open: boolean;
  entries: AocHelpEntry[];
  onChange: (entries: AocHelpEntry[]) => void;
  onClose: () => void;
  editor: EditorChatBinding;
  embedded?: boolean;
  part?: 1 | 2;
  activeFile?: string;
  entryPath?: string;
  sessionId?: string;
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

  useEffect(() => {
    setDraftThreadIds([]);
    const latest = derivePromptbookThreads(entries)
      .slice()
      .sort((a, b) => b.updatedAt - a.updatedAt)[0];
    setActiveThreadId(latest?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID);
    setError("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day]);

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
        "/api/aoc/help",
        {
          action: "ask",
          day,
          id,
          threadId,
          language: cfg.id,
          question: q,
          editor: editorCtx,
          ...(part ? { part } : {}),
          ...(activeFile ? { activeFile } : {}),
          ...(entryPath ? { entryPath } : {}),
          ...(sessionId ? { sessionId } : {}),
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
          const refreshed = await api(`/api/aoc/help?day=${day}`);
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
      const res = await api("/api/aoc/help", { action: "stop", day });
      onChange(res.help);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setStopping(false);
    }
  };

  const clear = async () => {
    if (working || stopping || !!pending) return;
    try {
      const res = await api("/api/aoc/help", {
        action: "clear",
        day,
        threadId: resolvedThreadId,
        ...(sessionId ? { sessionId } : {}),
      });
      setDraftThreadIds((prev) => prev.filter((id) => id !== resolvedThreadId));
      onChange(res.help);
      const remainingThreads = derivePromptbookThreads(res.help);
      setActiveThreadId(
        remainingThreads.at(-1)?.id ?? DEFAULT_PROMPTBOOK_THREAD_ID,
      );
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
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
      barActions={
        visibleEntries.length > 0 ? (
          <Button
            className="button ghost compact"
            aria-label="Clear chat"
            title="Clear current chat (history remains archived)"
            disabled={working || stopping || !!pending}
            onClick={() => void clear()}
          >
            <Trash2 size={12} /> Clear
          </Button>
        ) : undefined
      }
      note={
        <span>
          {cfg.profileLabel} API & syntax reference · Untimed AoC workspace (no
          coaching record or ratings).
        </span>
      }
      hasVisibleMessages={visibleEntries.length > 0}
      scrollKey={`${resolvedThreadId}:${visibleEntries.length}:${visibleEntries.at(-1)?.state ?? ""}`}
      error={error}
      draft={draft}
      onDraftChange={setDraft}
      onAsk={() => void ask()}
      onStop={() => void stop()}
      working={working}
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
            data-report-region="aoc-reference-help"
            data-report-label={`AoC Day ${day} Promptbook`}
            data-report-aoc-day={day}
            data-report-message-id={h.id}
            data-report-trace-id={h.research?.traceId}
          >
            <span className="reflection-speaker">
              You · {entryCfg.profileLabel} reference
            </span>
            <CoachText>{h.question}</CoachText>
            <SavedCodeContext context={h.editor} />
            {h.answer ? (
              <>
                <span className="reflection-speaker">
                  {PROMPTBOOK_NAME}
                  {h.kind === "redirect" ? " · Reference boundary" : ""}
                </span>
                <CoachText sources={h.research?.sources}>{h.answer}</CoachText>
                <ResearchSources research={h.research} />
                <AiFeedbackPrompt
                  variant="inline"
                  target={{
                    kind: "aoc-reference-help",
                    day,
                    messageId: h.id,
                    language: h.language,
                  }}
                />
              </>
            ) : (
              <p className="small aoc-help-state">
                {h.state === "pending" ? (
                  <>
                    <LoaderCircle size={13} className="spin" /> Looking up the{" "}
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
