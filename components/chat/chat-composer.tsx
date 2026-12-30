"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  type ReactNode,
  type RefObject,
} from "react";
import { Send, Square } from "lucide-react";
import { Button, Textarea } from "../ui";
import { ChatCodeContext } from "../chat-code-context";
import type { EditorChatBinding } from "../use-editor-chat";
import { computeComposerHeight } from "./composer-sizing";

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
  submitAriaLabel,
  submitClassName = "button primary",
  hideSubmitWhenEmpty = false,
  leftControls,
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
  submitAriaLabel?: string;
  submitClassName?: string;
  hideSubmitWhenEmpty?: boolean;
  leftControls?: ReactNode;
  actionSlot?: ReactNode;
}) {
  const hasText = value.trim().length > 0;
  const effectiveSubmitDisabled = submitDisabled ?? (disabled || !hasText);
  const showSubmitButton = !hideSubmitWhenEmpty || hasText;
  // Narrow hosts may ellipsise the hint; the title recovers the full text.
  const hintTitle = typeof hint === "string" ? hint : undefined;
  const formRef = useRef<HTMLFormElement | null>(null);
  const localTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const setTextareaNode = useCallback(
    (node: HTMLTextAreaElement | null) => {
      localTextareaRef.current = node;
      if (textareaRef) {
        textareaRef.current = node;
      }
    },
    [textareaRef],
  );

  const syncHeight = useCallback(() => {
    const el = localTextareaRef.current;
    const form = formRef.current;
    if (!el || !form) return;

    const cs = window.getComputedStyle(el);
    const borderY =
      (parseFloat(cs.borderTopWidth) || 0) +
      (parseFloat(cs.borderBottomWidth) || 0);
    const paddingY =
      (parseFloat(cs.paddingTop) || 0) +
      (parseFloat(cs.paddingBottom) || 0);
    const fontSize = parseFloat(cs.fontSize) || 13;
    const lineHeight = parseFloat(cs.lineHeight) || fontSize * 1.7;
    const cssMinHeight = parseFloat(cs.minHeight) || 0;
    const minRows = rows ?? 2;
    const minHeight = Math.max(
      cssMinHeight,
      Math.ceil(lineHeight * minRows + paddingY + borderY),
    );

    const container = form.closest<HTMLElement>(
      ".reflection-conversation, .java-help-chat, .today-chat-shell",
    );
    const containerHeight =
      container && container.clientHeight > 0
        ? container.clientHeight
        : window.innerHeight;
    const chromeHeight = container
      ? Math.max(0, form.offsetHeight - el.offsetHeight)
      : 0;
    const scroller = container
      ? (container.querySelector<HTMLElement>(".today-chat-thread") ??
        (form.previousElementSibling as HTMLElement | null))
      : null;
    const wasAtBottom = Boolean(
      scroller &&
        scroller.scrollHeight > scroller.clientHeight &&
        scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 24,
    );
    const prevHeight = el.offsetHeight;

    el.style.height = "0px";
    el.style.overflowY = "hidden";
    const scrollHeight = el.scrollHeight;

    const { height, maxHeight, overflowY } = computeComposerHeight({
      scrollHeight,
      borderY,
      minHeight,
      containerHeight,
      chromeHeight,
    });
    el.style.maxHeight = `${maxHeight}px`;
    el.style.height = `${height}px`;
    el.style.overflowY = overflowY;

    if (wasAtBottom && scroller && height > prevHeight) {
      scroller.scrollTop = scroller.scrollHeight;
    }
  }, [rows]);

  useLayoutEffect(() => {
    syncHeight();
  }, [
    syncHeight,
    value,
    editor?.current?.cursor.line,
    editor?.selection?.text,
  ]);

  useEffect(() => {
    window.addEventListener("resize", syncHeight);
    const el = localTextareaRef.current;
    const form = formRef.current;
    const container =
      form?.closest<HTMLElement>(
        ".reflection-conversation, .java-help-chat, .today-chat-shell",
      ) ?? null;
    let observer: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined" && el) {
      let lastContainerHeight = container?.clientHeight ?? 0;
      let lastWidth = el.clientWidth;
      observer = new ResizeObserver(() => {
        const nextContainerHeight = container?.clientHeight ?? 0;
        const nextWidth = el.clientWidth;
        if (
          nextContainerHeight !== lastContainerHeight ||
          nextWidth !== lastWidth
        ) {
          lastContainerHeight = nextContainerHeight;
          lastWidth = nextWidth;
          syncHeight();
        }
      });
      observer.observe(el);
      if (container) observer.observe(container);
    }
    return () => {
      window.removeEventListener("resize", syncHeight);
      observer?.disconnect();
    };
  }, [syncHeight]);

  return (
    <form
      ref={formRef}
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
        ref={setTextareaNode}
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
            if (!effectiveSubmitDisabled) {
              onSubmit();
            }
          }
        }}
      />
      <div className="chat-composer-controls">
        <div className="chat-composer-controls-left">
          {leftControls}
          {hint ? (
            hintVariant === "small" ? (
              <small title={hintTitle}>{hint}</small>
            ) : (
              <span title={hintTitle}>{hint}</span>
            )
          ) : null}
        </div>
        {actionSlot !== undefined ? (
          actionSlot
        ) : working || stopping ? (
          <Button
            type="button"
            className="button secondary stop-agent"
            disabled={stopping}
            onClick={onStop}
          >
            <Square size={14} fill="currentColor" />{" "}
            {stopping ? "Stopping…" : "Stop"}
          </Button>
        ) : showSubmitButton ? (
          <Button
            type="submit"
            className={submitClassName}
            aria-label={submitAriaLabel}
            disabled={effectiveSubmitDisabled}
          >
            {submitIcon ?? <Send size={14} />}
            {submitLabel !== null && submitLabel !== "" ? (
              <> {submitLabel}</>
            ) : null}
          </Button>
        ) : null}
      </div>
    </form>
  );
}
