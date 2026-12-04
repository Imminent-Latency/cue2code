"use client";

import { useEffect, useRef, useState } from "react";
import { Button, Textarea } from "./ui";
import {
  LoaderCircle,
  MessageCircle,
  Send,
  Square,
  Trash2,
  X,
} from "lucide-react";
import CoachText from "./coach-text";
import ResearchSources from "./research-sources";
import { api } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import type { AocHelpEntry } from "@/lib/aoc-types";
import type { EditorChatBinding } from "./use-editor-chat";
import { ChatCodeContext, SavedCodeContext } from "./chat-code-context";

export default function AocHelpChat({
  day,
  language,
  open,
  entries,
  onChange,
  onClose,
  editor,
  embedded = false,
}: {
  day: number;
  language: LanguageId;
  open: boolean;
  entries: AocHelpEntry[];
  onChange: (entries: AocHelpEntry[]) => void;
  onClose: () => void;
  editor: EditorChatBinding;
  embedded?: boolean;
}) {
  const cfg = languageConfig(language);
  const [draft, setDraft] = useState("");
  const [working, setWorking] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const askAbort = useRef<AbortController | undefined>(undefined);
  const userStopped = useRef(false);
  const bottom = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (open) input.current?.focus();
  }, [open, editor.focusRequest]);

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [entries.length, entries.at(-1)?.state]);

  const pending = entries.findLast((h) => h.state === "pending");

  const ask = async () => {
    const q = draft.trim();
    if (!q || working || stopping || pending) return;
    const id = crypto.randomUUID();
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
          language: cfg.id,
          question: q,
          askedAt: Date.now(),
          state: "pending",
          editor: editorCtx,
        },
      ]);
      const res = await api(
        "/api/aoc/help",
        {
          action: "ask",
          day,
          id,
          language: cfg.id,
          question: q,
          editor: editorCtx,
        },
        { signal: controller.signal },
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
    if (working || stopping) return;
    try {
      const res = await api("/api/aoc/help", { action: "clear", day });
      onChange(res.help);
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  return (
    <aside
      className="java-help-chat"
      aria-label={`${cfg.shortLabel} reference chat`}
    >
      {!embedded && (
        <div className="reflection-chat-heading">
          <MessageCircle size={17} />
          <strong>{cfg.helpLabel}</strong>
          <div className="aoc-help-heading-actions">
            {entries.length > 0 && (
              <Button
                className="icon-button"
                aria-label="Clear reference thread"
                title="Clear thread"
                disabled={working || stopping}
                onClick={() => void clear()}
              >
                <Trash2 size={14} />
              </Button>
            )}
            <Button
              className="icon-button"
              aria-label={`Close ${cfg.helpLabel}`}
              onClick={onClose}
            >
              <X size={16} />
            </Button>
          </div>
        </div>
      )}
      <div className="java-help-note">
        <span>
          {cfg.profileLabel} API & syntax reference · Untimed AoC workspace (no
          coaching record or ratings).
        </span>
        {embedded && entries.length > 0 && (
          <Button
            className="button ghost compact"
            aria-label="Clear reference thread"
            title="Clear thread"
            disabled={working || stopping}
            onClick={() => void clear()}
          >
            <Trash2 size={12} /> Clear
          </Button>
        )}
      </div>
      <div className="java-help-messages">
        {!entries.length && (
          <div className="reflection-empty">
            <p>
              Ask about a {cfg.profileLabel}{" "}
              {cfg.id === "cpp"
                ? "API, header, syntax rule, or compiler message."
                : "API, import, syntax rule, or compiler message."}
            </p>
            <small>
              Try “{cfg.examplePrompt}” Your cursor line and any attached
              selection are included.
            </small>
          </div>
        )}
        {entries.map((h) => {
          const entryCfg = languageConfig(h.language);
          return (
            <article className="java-help-exchange" key={h.id}>
              <span className="reflection-speaker">
                You · {entryCfg.profileLabel} reference
              </span>
              <CoachText>{h.question}</CoachText>
              <SavedCodeContext context={h.editor} />
              {h.answer ? (
                <>
                  <span className="reflection-speaker">
                    {entryCfg.helpLabel}
                    {h.kind === "redirect" ? " · Reference boundary" : ""}
                  </span>
                  <CoachText sources={h.research?.sources}>{h.answer}</CoachText>
                  <ResearchSources research={h.research} />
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
        <div ref={bottom} />
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
      </div>
      <form
        className="reflection-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void ask();
        }}
      >
        <ChatCodeContext
          current={editor.current}
          selection={editor.selection}
          onAttach={() => editor.attach()}
          onRemove={editor.clear}
        />
        <Textarea
          ref={input}
          aria-label={`Ask about ${cfg.shortLabel}`}
          placeholder={`Ask about ${cfg.profileLabel} APIs or syntax…`}
          value={draft}
          maxLength={5000}
          disabled={working || stopping || !!pending}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={(e) => {
            if (
              e.key === "Enter" &&
              !e.shiftKey &&
              !e.nativeEvent.isComposing
            ) {
              e.preventDefault();
              void ask();
            }
          }}
        />
        <div>
          <span>
            {working
              ? "Looking up reference · Click Stop to interrupt"
              : "Enter to send · Shift+Enter for a new line"}
          </span>
          {working || stopping ? (
            <Button
              type="button"
              className="button secondary stop-agent"
              disabled={stopping}
              onClick={() => void stop()}
            >
              <Square size={12} fill="currentColor" />{" "}
              {stopping ? "Stopping…" : "Stop"}
            </Button>
          ) : (
            <Button
              type="submit"
              className="button primary"
              disabled={!draft.trim() || !!pending}
            >
              <Send size={14} /> Ask
            </Button>
          )}
        </div>
      </form>
    </aside>
  );
}
