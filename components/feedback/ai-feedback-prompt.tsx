"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Button, Modal, Textarea } from "@mantine/core";
import {
  Check,
  CheckCircle2,
  MessageSquareHeart,
  MinusCircle,
  ThumbsDown,
  ThumbsUp,
} from "lucide-react";
import { api } from "@/lib/browser";
import {
  FEEDBACK_SENTIMENT_META,
  feedbackSentiments,
  feedbackSubjectKey,
  type AiFeedbackSummary,
  type AiFeedbackTarget,
  type FeedbackSentiment,
} from "@/lib/ai-feedback-types";

const SENTIMENT_ICONS: Record<FeedbackSentiment, typeof ThumbsUp> = {
  great: ThumbsUp,
  good: CheckCircle2,
  mixed: MinusCircle,
  poor: ThumbsDown,
};

type FeedbackContextValue = {
  itemsByKey: Record<string, AiFeedbackSummary>;
  recordSaved: (item: AiFeedbackSummary) => void;
  ensureSubjectKeys: (keys: string[]) => void;
  ensureAttempt: (attemptId: string) => void;
};

const AiFeedbackContext = createContext<FeedbackContextValue>({
  itemsByKey: {},
  recordSaved: () => {},
  ensureSubjectKeys: () => {},
  ensureAttempt: () => {},
});

export function useAiFeedbackLookup() {
  return useContext(AiFeedbackContext);
}

export function AiFeedbackProvider({ children }: { children: ReactNode }) {
  const [itemsByKey, setItemsByKey] = useState<
    Record<string, AiFeedbackSummary>
  >({});
  const fetchedAttempts = useRef(new Set<string>());
  const requestedKeys = useRef(new Set<string>());

  const mergeItems = useCallback((items: AiFeedbackSummary[]) => {
    if (items.length === 0) return;
    setItemsByKey((prev) => {
      const next = { ...prev };
      for (const item of items) {
        next[item.subjectKey] = item;
      }
      return next;
    });
  }, []);

  const recordSaved = useCallback((item: AiFeedbackSummary) => {
    setItemsByKey((prev) => ({ ...prev, [item.subjectKey]: item }));
  }, []);

  const ensureAttempt = useCallback(
    (attemptId: string) => {
      if (!attemptId || fetchedAttempts.current.has(attemptId)) return;
      fetchedAttempts.current.add(attemptId);
      void api(`/api/feedback?attemptId=${encodeURIComponent(attemptId)}`)
        .then((res) => {
          if (Array.isArray(res?.items)) {
            mergeItems(res.items as AiFeedbackSummary[]);
          }
        })
        .catch(() => {
          fetchedAttempts.current.delete(attemptId);
        });
    },
    [mergeItems],
  );

  const ensureSubjectKeys = useCallback(
    (keys: string[]) => {
      const missing = keys.filter((k) => k && !requestedKeys.current.has(k));
      if (missing.length === 0) return;
      for (const k of missing) requestedKeys.current.add(k);
      void api(
        `/api/feedback?subjectKeys=${encodeURIComponent(missing.slice(0, 120).join(","))}`,
      )
        .then((res) => {
          if (res?.bySubjectKey && typeof res.bySubjectKey === "object") {
            mergeItems(Object.values(res.bySubjectKey) as AiFeedbackSummary[]);
          }
        })
        .catch(() => {
          for (const k of missing) requestedKeys.current.delete(k);
        });
    },
    [mergeItems],
  );

  const value = useMemo(
    () => ({
      itemsByKey,
      recordSaved,
      ensureSubjectKeys,
      ensureAttempt,
    }),
    [itemsByKey, recordSaved, ensureSubjectKeys, ensureAttempt],
  );

  return (
    <AiFeedbackContext.Provider value={value}>
      {children}
    </AiFeedbackContext.Provider>
  );
}

export function AiFeedbackPrompt({
  target,
  variant = "inline",
  prompt,
  submitLabel,
  skipLabel,
  className = "",
  onSaved,
  onSkip,
}: {
  target: AiFeedbackTarget;
  variant?: "inline" | "session";
  prompt?: string;
  submitLabel?: string;
  skipLabel?: string;
  className?: string;
  onSaved?: (item: AiFeedbackSummary) => void;
  onSkip?: () => void;
}) {
  const subjectKey = feedbackSubjectKey(target);
  const { itemsByKey, recordSaved, ensureSubjectKeys } = useAiFeedbackLookup();
  const contextSaved = itemsByKey[subjectKey];

  const [localSaved, setLocalSaved] = useState<AiFeedbackSummary>();
  const saved = localSaved ?? contextSaved;

  const [selected, setSelected] = useState<FeedbackSentiment | undefined>(
    saved?.sentiment,
  );
  const [note, setNote] = useState<string>(saved?.note ?? "");
  const [editing, setEditing] = useState<boolean>(!saved);
  const [noteOpen, setNoteOpen] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    ensureSubjectKeys([subjectKey]);
  }, [ensureSubjectKeys, subjectKey]);

  useEffect(() => {
    if (saved) {
      setSelected(saved.sentiment);
      setNote(saved.note);
      if (variant === "session" && !noteOpen) {
        setEditing(false);
      }
    }
  }, [saved, variant, noteOpen]);

  const persist = async (
    nextSentiment: FeedbackSentiment,
    nextNote: string,
    closeAfter = true,
  ) => {
    setSaving(true);
    setError("");
    try {
      const res = await api("/api/feedback", {
        action: "upsert",
        feedback: {
          sentiment: nextSentiment,
          note: nextNote,
          target,
        },
      });
      const item = res.item as AiFeedbackSummary;
      setLocalSaved(item);
      recordSaved(item);
      window.dispatchEvent(new Event("cue2code-ai-feedback-changed"));
      if (closeAfter) {
        setEditing(false);
        setNoteOpen(false);
      }
      onSaved?.(item);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const resolvedPrompt =
    prompt ??
    (variant === "session" ? "How did the coach perform?" : "Was this helpful?");

  if (variant === "session") {
    if (saved && !editing) {
      const meta = FEEDBACK_SENTIMENT_META[saved.sentiment];
      return (
        <div
          className={`ai-feedback-card is-saved ${className}`.trim()}
          data-feedback-subject={subjectKey}
        >
          <div className="ai-feedback-card-head">
            <span className="ai-feedback-saved-label">
              <Check size={14} /> {resolvedPrompt} ·{" "}
              <strong>{meta.label}</strong>
            </span>
            <button
              type="button"
              className="ai-feedback-edit-link"
              onClick={() => {
                setSelected(saved.sentiment);
                setNote(saved.note);
                setEditing(true);
              }}
            >
              Edit
            </button>
          </div>
          {saved.note && <p className="ai-feedback-saved-note">{saved.note}</p>}
        </div>
      );
    }

    return (
      <div
        className={`ai-feedback-card ${className}`.trim()}
        data-feedback-subject={subjectKey}
      >
        <div className="ai-feedback-card-head">
          <span className="ai-feedback-title">
            <MessageSquareHeart size={15} />
            <span>{resolvedPrompt}</span>
          </span>
          {onSkip && skipLabel && (
            <button
              type="button"
              className="ai-feedback-edit-link"
              disabled={saving}
              onClick={onSkip}
            >
              {skipLabel}
            </button>
          )}
        </div>
        <div
          className="ai-feedback-options"
          role="radiogroup"
          aria-label={resolvedPrompt}
        >
          {feedbackSentiments.map((s) => {
            const meta = FEEDBACK_SENTIMENT_META[s];
            const Icon = SENTIMENT_ICONS[s];
            const active = selected === s;
            return (
              <button
                key={s}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={saving}
                data-sentiment={s}
                className={`ai-feedback-pill${active ? " active" : ""} is-${meta.polarity}`}
                onClick={() => setSelected(s)}
              >
                <Icon size={14} />
                <span>{meta.label}</span>
              </button>
            );
          })}
        </div>
        {selected && (
          <div className="ai-feedback-note-form">
            <Textarea
              label="Why did you choose that answer? (optional)"
              placeholder="What worked well, or what missed the mark?"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              autosize
              minRows={2}
              maxRows={5}
              maxLength={4000}
            />
            {error && (
              <p role="alert" className="error-text small">
                {error}
              </p>
            )}
            <div className="ai-feedback-note-actions">
              {onSkip && skipLabel && (
                <Button
                  size="xs"
                  variant="subtle"
                  color="gray"
                  disabled={saving}
                  onClick={onSkip}
                >
                  {skipLabel}
                </Button>
              )}
              <Button
                size="xs"
                loading={saving}
                onClick={() => void persist(selected, note, true)}
              >
                {submitLabel ?? "Save feedback"}
              </Button>
            </div>
          </div>
        )}
      </div>
    );
  }

  // Compact inline rating for individual AI messages / recommendations / lookups
  return (
    <div
      className={`ai-feedback-inline ${className}`.trim()}
      data-feedback-subject={subjectKey}
    >
      {saved && !noteOpen && !editing ? (
        <div className="ai-feedback-inline-row is-saved">
          <span className="ai-feedback-saved-label">
            <Check size={12} />{" "}
            {FEEDBACK_SENTIMENT_META[saved.sentiment].shortLabel}
          </span>
          {saved.note && (
            <span className="ai-feedback-inline-note-preview" title={saved.note}>
              “{saved.note.slice(0, 48)}
              {saved.note.length > 48 ? "…" : ""}”
            </span>
          )}
          <button
            type="button"
            className="ai-feedback-edit-link"
            onClick={() => {
              setSelected(saved.sentiment);
              setNote(saved.note);
              setEditing(true);
              setNoteOpen(true);
            }}
          >
            {saved.note ? "Edit" : "Add why"}
          </button>
        </div>
      ) : (
        <div className="ai-feedback-inline-row">
          <span className="ai-feedback-inline-prompt">{resolvedPrompt}</span>
          <div
            className="ai-feedback-inline-pills"
            role="radiogroup"
            aria-label={resolvedPrompt}
          >
            {feedbackSentiments.map((s) => {
              const meta = FEEDBACK_SENTIMENT_META[s];
              const Icon = SENTIMENT_ICONS[s];
              const active = selected === s;
              return (
                <button
                  key={s}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  disabled={saving}
                  data-sentiment={s}
                  title={meta.label}
                  className={`ai-feedback-pill compact${active ? " active" : ""} is-${meta.polarity}`}
                  onClick={() => {
                    setSelected(s);
                    setNoteOpen(true);
                    setEditing(false);
                    void persist(s, note, false);
                  }}
                >
                  <Icon size={12} />
                  <span>{meta.shortLabel}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
      {noteOpen && selected && (
        <div className="ai-feedback-note-form compact">
          <Textarea
            size="xs"
            label="Why did you choose that answer? (optional)"
            placeholder="Optional note to improve future AI evals…"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            autosize
            minRows={2}
            maxRows={4}
            maxLength={4000}
          />
          {error && (
            <p role="alert" className="error-text small">
              {error}
            </p>
          )}
          <div className="ai-feedback-note-actions">
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              disabled={saving}
              onClick={() => {
                setNoteOpen(false);
                setEditing(false);
              }}
            >
              Done
            </Button>
            <Button
              size="compact-xs"
              loading={saving}
              onClick={() => void persist(selected, note, true)}
            >
              Save note
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SessionFeedbackModal({
  opened,
  title = "Session feedback",
  prompt = "How did the coach perform?",
  target,
  confirmLabel = "Save & continue",
  skipLabel = "Skip & continue",
  onComplete,
  onSkip,
}: {
  opened: boolean;
  title?: string;
  prompt?: string;
  target: AiFeedbackTarget;
  confirmLabel?: string;
  skipLabel?: string;
  onComplete: () => void;
  onSkip: () => void;
}) {
  return (
    <Modal
      opened={opened}
      onClose={onSkip}
      title={title}
      centered
      size="md"
      returnFocus
    >
      <AiFeedbackPrompt
        variant="session"
        prompt={prompt}
        target={target}
        submitLabel={confirmLabel}
        skipLabel={skipLabel}
        onSaved={() => onComplete()}
        onSkip={onSkip}
      />
    </Modal>
  );
}
