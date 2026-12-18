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
  removeSaved: (subjectKey: string) => void;
  ensureSubjectKeys: (keys: string[]) => void;
  ensureAttempt: (attemptId: string) => void;
  reset: () => void;
};

const AiFeedbackContext = createContext<FeedbackContextValue>({
  itemsByKey: {},
  recordSaved: () => {},
  removeSaved: () => {},
  ensureSubjectKeys: () => {},
  ensureAttempt: () => {},
  reset: () => {},
});

export function useAiFeedbackLookup() {
  return useContext(AiFeedbackContext);
}

export function resolveInlineFeedbackMode({
  hasSaved,
  editing,
  noteOpen,
}: {
  hasSaved: boolean;
  editing: boolean;
  noteOpen: boolean;
}): "saved-summary" | "rating-bar" {
  return hasSaved && !editing && !noteOpen ? "saved-summary" : "rating-bar";
}

export function AiFeedbackProvider({
  children,
  initialItems = {},
}: {
  children?: ReactNode;
  initialItems?: Record<string, AiFeedbackSummary>;
}) {
  const [itemsByKey, setItemsByKey] =
    useState<Record<string, AiFeedbackSummary>>(initialItems);
  const [epoch, setEpoch] = useState(0);
  const generationRef = useRef(0);
  const fetchedAttempts = useRef(new Set<string>());
  const requestedKeys = useRef(new Set<string>(Object.keys(initialItems)));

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

  const removeSaved = useCallback((subjectKey: string) => {
    setItemsByKey((prev) => {
      if (!(subjectKey in prev)) return prev;
      const next = { ...prev };
      delete next[subjectKey];
      return next;
    });
  }, []);

  const reset = useCallback(() => {
    generationRef.current += 1;
    fetchedAttempts.current.clear();
    requestedKeys.current.clear();
    setItemsByKey({});
    setEpoch((e) => e + 1);
  }, []);

  const ensureAttempt = useCallback(
    (attemptId: string) => {
      // epoch in deps ensures mounted prompts re-fetch after profile reset.
      void epoch;
      if (!attemptId || fetchedAttempts.current.has(attemptId)) return;
      const gen = generationRef.current;
      fetchedAttempts.current.add(attemptId);
      void api(`/api/feedback?attemptId=${encodeURIComponent(attemptId)}`)
        .then((res) => {
          if (gen !== generationRef.current) return;
          if (Array.isArray(res?.items)) {
            mergeItems(res.items as AiFeedbackSummary[]);
          }
        })
        .catch(() => {
          if (gen === generationRef.current) {
            fetchedAttempts.current.delete(attemptId);
          }
        });
    },
    [mergeItems, epoch],
  );

  const ensureSubjectKeys = useCallback(
    (keys: string[]) => {
      void epoch;
      const missing = keys.filter((k) => k && !requestedKeys.current.has(k));
      if (missing.length === 0) return;
      const gen = generationRef.current;
      for (const k of missing) requestedKeys.current.add(k);
      void api(
        `/api/feedback?subjectKeys=${encodeURIComponent(missing.slice(0, 120).join(","))}`,
      )
        .then((res) => {
          if (gen !== generationRef.current) return;
          if (res?.bySubjectKey && typeof res.bySubjectKey === "object") {
            mergeItems(Object.values(res.bySubjectKey) as AiFeedbackSummary[]);
          }
        })
        .catch(() => {
          if (gen === generationRef.current) {
            for (const k of missing) requestedKeys.current.delete(k);
          }
        });
    },
    [mergeItems, epoch],
  );

  const value = useMemo(
    () => ({
      itemsByKey,
      recordSaved,
      removeSaved,
      ensureSubjectKeys,
      ensureAttempt,
      reset,
    }),
    [itemsByKey, recordSaved, removeSaved, ensureSubjectKeys, ensureAttempt, reset],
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
  const { itemsByKey, recordSaved, removeSaved, ensureSubjectKeys } =
    useAiFeedbackLookup();
  const contextSaved = itemsByKey[subjectKey];

  const [localSaved, setLocalSaved] = useState<AiFeedbackSummary>();
  const saved =
    (localSaved?.subjectKey === subjectKey ? localSaved : undefined) ??
    contextSaved;

  const [selected, setSelected] = useState<FeedbackSentiment | undefined>(
    saved?.sentiment,
  );
  const [note, setNote] = useState<string>(saved?.note ?? "");
  // Tracks user-initiated editing only so async saved-state hydration collapses immediately.
  const [editing, setEditing] = useState<boolean>(false);
  const [noteOpen, setNoteOpen] = useState<boolean>(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const persistSeqRef = useRef(0);
  const prevSubjectKeyRef = useRef(subjectKey);

  useEffect(() => {
    if (prevSubjectKeyRef.current === subjectKey) return;
    prevSubjectKeyRef.current = subjectKey;
    persistSeqRef.current += 1;
    setLocalSaved(undefined);
    setEditing(false);
    setNoteOpen(false);
    setSaving(false);
    setError("");
    setSelected(contextSaved?.sentiment);
    setNote(contextSaved?.note ?? "");
  }, [subjectKey, contextSaved]);

  useEffect(() => {
    ensureSubjectKeys([subjectKey]);
  }, [ensureSubjectKeys, subjectKey]);

  useEffect(() => {
    if (saved && !editing && !noteOpen) {
      setSelected(saved.sentiment);
      setNote(saved.note);
    } else if (!saved && !editing && !noteOpen && !saving) {
      setSelected(undefined);
      setNote("");
    }
  }, [saved, editing, noteOpen, saving]);

  const persist = async (
    nextSentiment: FeedbackSentiment,
    nextNote: string,
    closeAfter = true,
  ) => {
    const seq = ++persistSeqRef.current;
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
      if (seq !== persistSeqRef.current) return;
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
      if (seq === persistSeqRef.current) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (seq === persistSeqRef.current) {
        setSaving(false);
      }
    }
  };

  const cancelInline = () => {
    setNoteOpen(false);
    setEditing(false);
    setError("");
    setSelected(saved?.sentiment);
    setNote(saved?.note ?? "");
  };

  const removeRating = async () => {
    if (saving) return;
    const seq = ++persistSeqRef.current;
    setSaving(true);
    setError("");
    try {
      await api("/api/feedback", {
        action: "delete",
        target,
      });
      if (seq !== persistSeqRef.current) return;
      setLocalSaved(undefined);
      removeSaved(subjectKey);
      setSelected(undefined);
      setNote("");
      setEditing(false);
      setNoteOpen(false);
      window.dispatchEvent(new Event("cue2code-ai-feedback-changed"));
    } catch (e) {
      if (seq === persistSeqRef.current) {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      if (seq === persistSeqRef.current) {
        setSaving(false);
      }
    }
  };

  const resolvedPrompt =
    prompt ??
    (variant === "session" ? "How helpful was Cue?" : "Was this helpful?");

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
            <MessageSquareHeart size={16} />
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
  const inlineMode = resolveInlineFeedbackMode({
    hasSaved: Boolean(saved),
    editing,
    noteOpen,
  });
  return (
    <div
      className={`ai-feedback-inline ${className}`.trim()}
      data-feedback-subject={subjectKey}
    >
      {inlineMode === "saved-summary" && saved ? (
        <div className="ai-feedback-inline-row is-saved">
          <span className="ai-feedback-saved-label">
            <Check size={14} />{" "}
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
                    setError("");
                  }}
                >
                  {meta.shortLabel}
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
            {saved && (
              <Button
                size="compact-xs"
                variant="subtle"
                color="red"
                disabled={saving}
                onClick={() => void removeRating()}
              >
                Remove
              </Button>
            )}
            <Button
              size="compact-xs"
              variant="subtle"
              color="gray"
              disabled={saving}
              onClick={cancelInline}
            >
              Cancel
            </Button>
            <Button
              size="compact-xs"
              loading={saving}
              onClick={() => void persist(selected, note, true)}
            >
              Save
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
  prompt = "How helpful was Cue?",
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
