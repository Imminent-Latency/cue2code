"use client";

import { useEffect, useRef, type ReactNode, type RefObject } from "react";
import { Select } from "@mantine/core";
import { BookMarked, Plus, X } from "lucide-react";
import { Button } from "../ui";
import { ChatComposer } from "./chat-composer";
import { languageConfig, type LanguageId } from "@/lib/languages";
import {
  PROMPTBOOK_NAME,
  promptbookThreadLabel,
  type PromptbookThreadSummary,
} from "@/lib/promptbook";
import type { EditorChatBinding } from "../use-editor-chat";

const NEW_CHAT_OPTION_VALUE = "__promptbook_new_chat__";

export function PromptbookPanel({
  language,
  embedded = false,
  onClose,
  threads,
  activeThreadId,
  onSelectThread,
  onNewChat,
  newChatDisabled = false,
  threadSwitchDisabled = false,
  barActions,
  note,
  hasVisibleMessages,
  messages,
  afterMessages,
  scrollKey,
  error,
  draft,
  onDraftChange,
  onAsk,
  onStop,
  working = false,
  stopping = false,
  inputDisabled = false,
  submitDisabled = false,
  placeholder,
  editor,
  textareaRef: externalTextareaRef,
}: {
  language: LanguageId;
  embedded?: boolean;
  onClose: () => void;
  threads: PromptbookThreadSummary[];
  activeThreadId: string;
  onSelectThread: (threadId: string) => void;
  onNewChat: () => void;
  newChatDisabled?: boolean;
  threadSwitchDisabled?: boolean;
  barActions?: ReactNode;
  note?: ReactNode;
  hasVisibleMessages: boolean;
  messages: ReactNode;
  afterMessages?: ReactNode;
  scrollKey?: string | number;
  error?: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onAsk: () => void;
  onStop: () => void;
  working?: boolean;
  stopping?: boolean;
  inputDisabled?: boolean;
  submitDisabled?: boolean;
  placeholder?: string;
  editor: EditorChatBinding;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
}) {
  const cfg = languageConfig(language);
  const bottom = useRef<HTMLDivElement>(null);
  const fallbackRef = useRef<HTMLTextAreaElement>(null);
  const inputRef = externalTextareaRef ?? fallbackRef;
  const activeThread = threads.find((t) => t.id === activeThreadId);
  const hasDraftThread = threads.some((t) => t.isDraft);
  // "New chat" leads the list so it stays visible when many threads scroll.
  const selectData = [
    ...(!hasDraftThread
      ? [
          {
            value: NEW_CHAT_OPTION_VALUE,
            label: "New chat",
            disabled: newChatDisabled,
          },
        ]
      : []),
    ...threads.map((t) => ({
      value: t.id,
      label: promptbookThreadLabel(t),
    })),
  ];

  useEffect(() => {
    bottom.current?.scrollIntoView({ block: "nearest" });
  }, [scrollKey]);

  return (
    <aside className="java-help-chat" aria-label={PROMPTBOOK_NAME}>
      {!embedded && (
        <div className="reflection-chat-heading">
          <BookMarked size={17} />
          <strong>{PROMPTBOOK_NAME}</strong>
          <Button
            className="icon-button"
            aria-label={`Close ${PROMPTBOOK_NAME}`}
            onClick={onClose}
          >
            <X size={16} />
          </Button>
        </div>
      )}
      <div className="promptbook-bar">
        <Select
          aria-label="Promptbook chat"
          className="promptbook-thread-select"
          size="xs"
          allowDeselect={false}
          disabled={threadSwitchDisabled}
          value={activeThreadId}
          onChange={(v) => {
            if (!v) return;
            if (v === NEW_CHAT_OPTION_VALUE) {
              if (!newChatDisabled) onNewChat();
            } else {
              onSelectThread(v);
            }
            requestAnimationFrame(() => inputRef.current?.focus());
          }}
          data={selectData}
          renderOption={({ option }) =>
            option.value === NEW_CHAT_OPTION_VALUE ? (
              <span className="promptbook-new-chat-option">
                <Plus size={13} />
                <span>{option.label}</span>
              </span>
            ) : (
              <span className="promptbook-thread-option" title={option.label}>
                {option.label}
              </span>
            )
          }
          title={activeThread && promptbookThreadLabel(activeThread)}
          maxDropdownHeight={320}
          comboboxProps={{
            withinPortal: true,
            width: "target",
            position: "bottom-start",
          }}
        />
        {barActions && <div className="promptbook-bar-actions">{barActions}</div>}
      </div>
      {note && <div className="java-help-note">{note}</div>}
      <div className="java-help-messages">
        {!hasVisibleMessages && (
          <div className="reflection-empty">
            <p>
              Ask about a {cfg.profileLabel}{" "}
              {cfg.id === "cpp"
                ? "API, header, syntax rule, or compiler message."
                : "API, import, syntax rule, or compiler message."}
            </p>
            <small>
              Try “{cfg.examplePrompt}” Your cursor line and any attached
              selection are included. Start a new chat anytime for a fresh
              context.
            </small>
          </div>
        )}
        {messages}
        {afterMessages}
        <div ref={bottom} />
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
      </div>
      <ChatComposer
        textareaRef={inputRef}
        ariaLabel={`Ask about ${cfg.shortLabel}`}
        placeholder={placeholder ?? `Ask about ${cfg.profileLabel} APIs or syntax…`}
        value={draft}
        onChange={onDraftChange}
        onSubmit={onAsk}
        maxLength={5000}
        editor={editor}
        disabled={inputDisabled}
        submitDisabled={submitDisabled}
        working={working}
        stopping={stopping}
        onStop={onStop}
        hint={
          working
            ? "Looking up reference · Click Stop to interrupt"
            : "Enter to send · Shift+Enter for a new line"
        }
        submitLabel="Ask"
      />
    </aside>
  );
}
