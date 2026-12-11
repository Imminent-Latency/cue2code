"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Group, Select } from "@mantine/core";
import { Download, Info, RefreshCw } from "lucide-react";
import CoachText from "../coach-text";
import { useManagedToast } from "../overlay-toast";
import { StatTile } from "../ui";
import { api } from "@/lib/browser";
import type { ResearchSource } from "@/lib/research-types";
import {
  FEEDBACK_KIND_LABELS,
  FEEDBACK_SENTIMENT_META,
  feedbackInteractionKinds,
  feedbackSentiments,
  type AiFeedbackRecord,
  type AiFeedbackSummary,
  type FeedbackInteractionKind,
  type FeedbackSentiment,
} from "@/lib/ai-feedback-types";

export default function AiFeedbackView() {
  const [items, setItems] = useState<AiFeedbackSummary[]>([]);
  const [total, setTotal] = useState(0);
  const [countsBySentiment, setCountsBySentiment] = useState<
    Record<FeedbackSentiment, number>
  >({ great: 0, good: 0, mixed: 0, poor: 0 });
  const [kindFilter, setKindFilter] = useState("");
  const [sentimentFilter, setSentimentFilter] = useState("");
  const [offset, setOffset] = useState(0);
  const [selectedId, setSelectedId] = useState("");
  const [detail, setDetail] = useState<AiFeedbackRecord>();
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    const qs = new URLSearchParams({ offset: String(offset) });
    if (kindFilter) qs.set("kind", kindFilter);
    if (sentimentFilter) qs.set("sentiment", sentimentFilter);
    const data = await api(`/api/feedback?${qs.toString()}`);
    setItems(data.items ?? []);
    setTotal(data.total ?? 0);
    if (data.countsBySentiment) setCountsBySentiment(data.countsBySentiment);
  }, [offset, kindFilter, sentimentFilter]);

  useEffect(() => {
    const refresh = () => {
      void load().catch((e) => setError(e instanceof Error ? e.message : String(e)));
    };
    refresh();
    window.addEventListener("cue2code-ai-feedback-changed", refresh);
    return () =>
      window.removeEventListener("cue2code-ai-feedback-changed", refresh);
  }, [load]);

  useEffect(() => {
    let live = true;
    setDetail(undefined);
    if (!selectedId) return;
    void api(`/api/feedback?id=${encodeURIComponent(selectedId)}`)
      .then((d) => {
        if (live) setDetail(d as AiFeedbackRecord);
      })
      .catch((e) => {
        if (live) setError(e instanceof Error ? e.message : String(e));
      });
    return () => {
      live = false;
    };
  }, [selectedId]);

  useManagedToast(
    "ai-feedback-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss feedback error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  const exportUrl = (() => {
    const qs = new URLSearchParams({ format: "jsonl" });
    if (kindFilter) qs.set("kind", kindFilter);
    if (sentimentFilter) qs.set("sentiment", sentimentFilter);
    return `/api/feedback?${qs.toString()}`;
  })();

  const ctx = detail?.bundle.context as
    | {
        selectedMessage?: { text?: string; research?: { sources?: ResearchSource[] } };
        entry?: {
          question?: string | { id?: string; question?: string };
          answer?: string;
          verdict?: { answer?: string };
          research?: { sources?: ResearchSource[] };
        };
        questionReview?: {
          coachNote?: string;
          questions?: unknown[];
          revision?: number;
          sources?: ResearchSource[];
        };
        prescription?: { reason?: string; title?: string };
        coachReply?: string;
        userMessage?: string;
        evaluation?: { summary?: string; research?: { sources?: ResearchSource[] } };
        followup?: { answer?: string; feedback?: string; research?: { sources?: ResearchSource[] } };
      }
    | undefined;

  const entryPreview = ctx?.entry
    ? typeof ctx.entry.question === "string"
      ? ctx.entry.answer
      : ctx.entry.question && typeof ctx.entry.question === "object"
        ? `**${ctx.entry.question.question ?? ""}**\n\n${ctx.entry.verdict?.answer ?? ""}`.trim()
        : ctx.entry.answer ?? ctx.entry.verdict?.answer
    : undefined;

  const previewText =
    ctx?.selectedMessage?.text ??
    entryPreview ??
    ctx?.questionReview?.coachNote ??
    ctx?.coachReply ??
    ctx?.prescription?.reason ??
    ctx?.evaluation?.summary ??
    ctx?.followup?.feedback;
  const previewSources =
    ctx?.selectedMessage?.research?.sources ??
    ctx?.entry?.research?.sources ??
    ctx?.questionReview?.sources ??
    ctx?.evaluation?.research?.sources ??
    ctx?.followup?.research?.sources;

  const positiveCount = countsBySentiment.great + countsBySentiment.good;
  const negativeCount = countsBySentiment.mixed + countsBySentiment.poor;

  const ratedCount = positiveCount + negativeCount;

  return (
    <section className="diagnostics-page diag-view ai-feedback-view">
      <div className="ai-feedback-stats-row" aria-label="All ratings by sentiment">
        {feedbackSentiments.map((s) => (
          <StatTile
            key={s}
            className={`ai-feedback-stat is-${FEEDBACK_SENTIMENT_META[s].polarity}`}
            label={FEEDBACK_SENTIMENT_META[s].label}
            value={countsBySentiment[s]}
          />
        ))}
        <StatTile
          className="ai-feedback-stat is-rate"
          label="Positive rate"
          value={
            ratedCount > 0
              ? `${Math.round((positiveCount / ratedCount) * 100)}%`
              : "—"
          }
        />
      </div>

      <div className="diag-toolbar">
        <div className="diag-filter-row" role="group" aria-label="Filter ratings">
          <Select
            aria-label="Filter by interaction type"
            className="diag-filter diag-filter-wide"
            value={kindFilter}
            allowDeselect={false}
            data={[
              { value: "", label: "All interactions" },
              ...feedbackInteractionKinds.map((k) => ({
                value: k,
                label: FEEDBACK_KIND_LABELS[k],
              })),
            ]}
            onChange={(v) => {
              setKindFilter(v ?? "");
              setOffset(0);
            }}
          />
          <Select
            aria-label="Filter by sentiment"
            className="diag-filter"
            value={sentimentFilter}
            allowDeselect={false}
            data={[
              { value: "", label: "All ratings" },
              ...feedbackSentiments.map((s) => ({
                value: s,
                label: FEEDBACK_SENTIMENT_META[s].label,
              })),
            ]}
            onChange={(v) => {
              setSentimentFilter(v ?? "");
              setOffset(0);
            }}
          />
        </div>
        <div className="diag-filters">
          <Button
            variant="default"
            leftSection={<RefreshCw size={16} />}
            onClick={() =>
              void load().catch((e) =>
                setError(e instanceof Error ? e.message : String(e)),
              )
            }
          >
            Refresh
          </Button>
          <Button
            component="a"
            href={exportUrl}
            download="cue2code-ai-feedback.jsonl"
            variant="default"
            leftSection={<Download size={16} />}
          >
            Export JSONL
          </Button>
        </div>
      </div>

      <div
        className={`diagnostics-grid${!items.length && !selectedId ? " is-empty" : ""}`}
      >
        <aside className="diagnostic-list" aria-label="AI feedback entries">
          <p className="diagnostic-count">
            {total} {total === 1 ? "rating" : "ratings"} · newest first
          </p>
          <div className="diagnostic-list-body">
            {!items.length && (
              <p className="diag-empty-line">
                {kindFilter || sentimentFilter
                  ? "No ratings match these filters."
                  : "Rate any coach reply, Promptbook lookup, or end-of-session check to build your human feedback dataset."}
              </p>
            )}
            {items.map((item) => {
              const meta = FEEDBACK_SENTIMENT_META[item.sentiment];
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`diagnostic-run ${selectedId === item.id ? "selected" : ""}`}
                  aria-current={selectedId === item.id ? "true" : undefined}
                  title={`${item.title} · ${meta.label} · ${FEEDBACK_KIND_LABELS[item.kind as FeedbackInteractionKind]} · ${item.mode} · ${new Date(item.updatedAt).toLocaleString()}`}
                  onClick={() => setSelectedId(item.id)}
                >
                  <span className="diagnostic-run-head">
                    <strong>{item.title}</strong>
                    <Badge
                      size="xs"
                      variant="light"
                      className="diag-status"
                      color={meta.polarity === "positive" ? "teal" : "orange"}
                    >
                      {meta.shortLabel}
                    </Badge>
                  </span>
                  <small className="diagnostic-run-meta">
                    {FEEDBACK_KIND_LABELS[item.kind as FeedbackInteractionKind]} ·{" "}
                    {item.mode} ·{" "}
                    {new Date(item.updatedAt).toLocaleString(undefined, {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                  </small>
                  {item.note && (
                    <span className="review-flag-row-note">
                      {item.note}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          {(offset > 0 || offset + 50 < total) && (
            <Group justify="space-between" className="diagnostic-list-footer">
              <Button
                variant="subtle"
                size="xs"
                disabled={!offset}
                onClick={() => setOffset(Math.max(0, offset - 50))}
              >
                Previous
              </Button>
              <Button
                variant="subtle"
                size="xs"
                disabled={offset + 50 >= total}
                onClick={() => setOffset(offset + 50)}
              >
                Next
              </Button>
            </Group>
          )}
        </aside>

        {(items.length > 0 || selectedId) && (
          <article className="diagnostic-detail" aria-label="Feedback details">
            {!detail ? (
              <p className="diag-detail-empty">
                {selectedId
                  ? "Loading feedback…"
                  : "Select a rating to inspect its context and trace."}
              </p>
            ) : (
              <>
                <div className="diag-detail-head">
                  <h3>{detail.title}</h3>
                  <Badge
                    size="sm"
                    variant="light"
                    className="diag-status"
                    color={
                      detail.polarity === "positive" ? "teal" : "orange"
                    }
                  >
                    {FEEDBACK_SENTIMENT_META[detail.sentiment].label} (
                    {detail.score}/4)
                  </Badge>
                </div>
                <p className="diag-detail-meta">
                  {FEEDBACK_KIND_LABELS[detail.kind]} · {detail.mode}
                  {detail.model ? ` · ${detail.model}` : ""}
                  {detail.effort ? ` (${detail.effort})` : ""} ·{" "}
                  {new Date(detail.updatedAt).toLocaleString()}
                </p>
                <p className="review-flag-note">
                  {detail.note || "No written explanation added."}
                </p>
                <p className="diag-detail-usage">{detail.bundle.traceNote}</p>
                {previewText && (
                  <div className="review-captured-message">
                    <h4>AI output</h4>
                    <CoachText sources={previewSources}>{previewText}</CoachText>
                  </div>
                )}
                <details className="diagnostic-event">
                  <summary>Inspect captured eval context JSON</summary>
                  <pre className="diagnostic-json">
                    {JSON.stringify(detail.bundle, null, 2)}
                  </pre>
                </details>
              </>
            )}
          </article>
        )}
      </div>
      <div className="diagnostic-storage">
        <details className="diagnostic-storage-about">
          <summary>
            <Info size={16} aria-hidden="true" />
            About this dataset
          </summary>
          <p>
            Human sentiment ratings and written explanations across coaching,
            reflection, Promptbook lookups, and problem recommendations. Each
            rating keeps its own copy of the AI output, settings, and trace.
            Export JSONL downloads the ratings that match the current filters.
          </p>
        </details>
      </div>
    </section>
  );
}
