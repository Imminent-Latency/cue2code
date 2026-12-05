"use client";

import type { ReactNode, RefObject } from "react";
import { Send, Square } from "lucide-react";
import { Button, Textarea } from "../ui";
import { ChatCodeContext } from "../chat-code-context";
import type { EditorChatBinding } from "../use-editor-chat";

export function ChatComposer({
  value,
  onChange,
  onSubmit,
  textareaRef,
  id,
  label,
  ariaLabel,
  placeholder,
  rows,
  maxLength = 5000,
  className = "reflection-composer",
  editor,
  onAttachEditor,
  disabled = false,
  submitDisabled,
  working = false,
  stopping = false,
  onStop,
  hint = "Enter to send · Shift+Enter for a new line",
  hintVariant = "span",
  submitLabel = "Send",
  submitIcon,
  actionSlot,
}: {
  value: string;
  onChange: (value: string) => void;
  onSubmit: () => void;
  textareaRef?: RefObject<HTMLTextAreaElement | null>;
  id?: string;
  label?: ReactNode;
  ariaLabel?: string;
  placeholder: string;
  rows?: number;
  maxLength?: number;
  className?: string;
  editor?: EditorChatBinding;
  onAttachEditor?: () => void;
  disabled?: boolean;
  submitDisabled?: boolean;
  working?: boolean;
  stopping?: boolean;
  onStop?: () => void;
  hint?: ReactNode;
  hintVariant?: "span" | "small";
  submitLabel?: ReactNode;
  submitIcon?: ReactNode;
  actionSlot?: ReactNode;
}) {
  const effectiveSubmitDisabled = submitDisabled ?? (disabled || !value.trim());

  return (
    <form
      className={className}
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {label && id && <label htmlFor={id}>{label}</label>}
      {label && !id && label}
      {editor && (
        <ChatCodeContext
          current={editor.current}
          selection={editor.selection}
          onAttach={onAttachEditor ?? (() => editor.attach())}
          onRemove={editor.clear}
        />
      )}
      <Textarea
        ref={textareaRef}
        id={id}
        aria-label={ariaLabel}
        placeholder={placeholder}
        value={value}
        rows={rows}
        maxLength={maxLength}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (
            e.key === "Enter" &&
            !e.shiftKey &&
            !e.nativeEvent.isComposing
          ) {
            e.preventDefault();
            onSubmit();
          }
        }}
      />
      <div>
        {hintVariant === "small" ? (
          <small>{hint}</small>
        ) : (
          <span>{hint}</span>
        )}
        {actionSlot !== undefined ? (
          actionSlot
        ) : working || stopping ? (
          <Button
            type="button"
            className="button secondary stop-agent"
            disabled={stopping}
            onClick={onStop}
          >
            <Square size={12} fill="currentColor" />{" "}
            {stopping ? "Stopping…" : "Stop"}
          </Button>
        ) : (
          <Button
            type="submit"
            className="button primary"
            disabled={effectiveSubmitDisabled}
          >
            {submitIcon ?? <Send size={14} />} {submitLabel}
          </Button>
        )}
      </div>
    </form>
  );
}
