"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Group, Select } from "@mantine/core";
import { Check, Copy, Download, Info, RefreshCw } from "lucide-react";
import {
  formatAnnotationsForAgent,
  formatSourceLocation,
  type PageAnnotation,
} from "@cue2code/page-tools";
import CoachText from "./coach-text";
import { useManagedToast } from "./overlay-toast";
import { LoadingRows } from "./ui";
import { api } from "@/lib/browser";
import { computeHighlightPercentBox } from "@/lib/page-inspector";
import type { ResearchSource } from "@/lib/research-types";
import type { ReviewFlag, ReviewFlagSummary } from "@/lib/review-flag-types";
export default function ReviewFlags({
  initialId,
  onSelect,
}: {
  initialId?: string;
  onSelect?: (id: string) => void;
}) {
  const [flags, setFlags] = useState<ReviewFlagSummary[]>([]),
    [total, setTotal] = useState(0),
    [selected, setSelected] = useState(initialId ?? "");
  useEffect(() => {
    setSelected(initialId ?? "");
  }, [initialId]);
  const [detail, setDetail] = useState<ReviewFlag>(),
    [status, setStatus] = useState(""),
    [offset, setOffset] = useState(0),
    [loadingList, setLoadingList] = useState(true),
    [loadingDetail, setLoadingDetail] = useState(Boolean(initialId)),
    [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [copiedAgent, setCopiedAgent] = useState(false);
  const load = useCallback(async () => {
    setLoadingList(true);
    try {
      const d = await api(
        `/api/review-flags?offset=${offset}${status ? `&status=${status}` : ""}`,
      );
      setFlags(d.flags);
      setTotal(d.total);
    } finally {
      setLoadingList(false);
    }
  }, [status, offset]);
  useEffect(() => {
    const refresh = () => {
      void load().catch((e) => setError(e.message));
    };
    refresh();
    window.addEventListener("c2c-review-flags-changed", refresh);
    return () =>
      window.removeEventListener("c2c-review-flags-changed", refresh);
  }, [load]);
  useEffect(() => {
    let live = true;
    setDetail(undefined);
    setError("");
    if (selected) {
      setLoadingDetail(true);
      void api(`/api/review-flags?id=${selected}`)
        .then((d) => {
          if (live) setDetail(d);
        })
        .catch((e) => {
          if (live) setError(e.message);
        })
        .finally(() => {
          if (live) setLoadingDetail(false);
        });
    } else {
      setLoadingDetail(false);
    }
    return () => {
      live = false;
    };
  }, [selected]);
  async function update() {
    if (!detail) return;
    setBusy(true);
    try {
      setDetail(
        await api("/api/review-flags", {
          action: "status",
          id: detail.id,
          status: detail.status === "open" ? "resolved" : "open",
        }),
      );
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }
  function download() {
    if (!detail) return;
    const { bundle, ...flag } = detail;
    const url = URL.createObjectURL(
      new Blob([JSON.stringify({ ...bundle, flag }, null, 2)], {
        type: "application/json",
      }),
    );
    const a = document.createElement("a");
    a.href = url;
    a.download = `cue2code-review-${detail.id}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const captured = detail?.bundle.context as
    | {
        visibleSource?: string;
        selectedItem?: {
          text?: string;
          answer?: string;
          summary?: string;
          research?: { sources?: ResearchSource[] };
        };
        prescription?: { reason: string };
        url?: string;
        viewport?: { width: number; height: number };
        selectedElement?: {
          label: string;
          selector: string;
          rect: { x: number; y: number; width: number; height: number };
          componentPath?: string[];
          sourceLocation?: {
            filePath: string;
            line?: number;
            column?: number;
            componentName?: string;
          };
          textSnippet?: string;
        };
        annotations?: Array<{
          id: string;
          number: number;
          comment: string;
          url: string;
          point: { xPct: number; yPct: number; clientX?: number; clientY?: number };
          element?: {
            label: string;
            selector: string;
            tagName: string;
            rect: { x: number; y: number; width: number; height: number };
            componentName?: string;
            componentPath?: string[];
            sourceLocation?: {
              filePath: string;
              line?: number;
              column?: number;
              componentName?: string;
            };
            textSnippet?: string;
          };
        }>;
      }
    | undefined;
  const pageTarget =
    detail?.bundle.target.kind === "page-report"
      ? detail.bundle.target
      : undefined;
  const reportElement = pageTarget?.selectedElement ?? captured?.selectedElement;
  const reportAnnotations = pageTarget?.annotations ?? captured?.annotations ?? [];
  const reportViewport = pageTarget?.viewport ?? captured?.viewport;
  const reportElementSource = formatSourceLocation(reportElement?.sourceLocation);
  const highlightBox =
    reportElement && reportViewport
      ? computeHighlightPercentBox(reportElement.rect, reportViewport)
      : null;
  const capturedText =
    captured?.selectedItem?.text ??
    captured?.selectedItem?.answer ??
    captured?.selectedItem?.summary ??
    captured?.prescription?.reason ??
    reportElement?.textSnippet;
  useManagedToast(
    "review-flags-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss review flags error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );
  return (
    <section className="diagnostics-page diag-view">
      <div className="diag-toolbar">
        <div className="diag-filter-row" role="group" aria-label="Filter reports">
          <Select
            aria-label="Show"
            className="diag-filter"
            data={[
              { value: "", label: "All reports" },
              { value: "open", label: "Open" },
              { value: "resolved", label: "Reviewed" },
            ]}
            value={status}
            allowDeselect={false}
            onChange={(v) => {
              setStatus(v ?? "");
              setOffset(0);
            }}
          />
        </div>
        <div className="diag-filters">
          <Button
            variant="default"
            leftSection={<RefreshCw size={16} />}
            onClick={() => void load().catch((e) => setError(e.message))}
          >
            Refresh
          </Button>
        </div>
      </div>
      <div
        className={`diagnostics-grid${!flags.length && !selected ? " is-empty" : ""}`}
      >
        <aside className="diagnostic-list" aria-label="Problem reports" aria-busy={loadingList || undefined}>
          <p className="diagnostic-count">
            {loadingList && !flags.length ? (
              <span className="loading-shape" style={{ width: 120 }} aria-hidden="true" />
            ) : (
              `${total} ${total === 1 ? "report" : "reports"} · newest first`
            )}
          </p>
          <div className="diagnostic-list-body">
            {loadingList && !flags.length ? (
              <LoadingRows label="Loading reports" rows={3} />
            ) : !flags.length ? (
              <p className="diag-empty-line">
                {status
                  ? `No ${status === "open" ? "open" : "reviewed"} reports.`
                  : "Use “Feedback” at the top of any page to report a problem or suggest a feature."}
              </p>
            ) : null}
            {flags.map((f) => (
              <button
                type="button"
                className={`diagnostic-run ${selected === f.id ? "selected" : ""}`}
                aria-current={selected === f.id ? "true" : undefined}
                key={f.id}
                title={`${f.title} · ${f.category} · ${f.mode} · ${new Date(f.createdAt).toLocaleString()}`}
                onClick={() => {
                  setSelected(f.id);
                  onSelect?.(f.id);
                }}
              >
                <span className="diagnostic-run-head">
                  <strong>{f.title}</strong>
                  <Badge
                    size="xs"
                    variant="light"
                    className="diag-status"
                    color={f.status === "resolved" ? "teal" : "yellow"}
                  >
                    {f.status === "resolved" ? "Reviewed" : "Open"}
                  </Badge>
                </span>
                <small className="diagnostic-run-meta">
                  {f.category} · {f.mode} ·{" "}
                  {new Date(f.createdAt).toLocaleString(undefined, {
                    month: "short",
                    day: "numeric",
                    hour: "numeric",
                    minute: "2-digit",
                  })}
                </small>
                {f.note && (
                  <span className="review-flag-row-note">
                    {f.note}
                  </span>
                )}
              </button>
            ))}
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
        {(flags.length > 0 || selected) && (
          <article className="diagnostic-detail" aria-label="Report details" aria-busy={loadingDetail || undefined}>
            {!detail ? (
              loadingDetail ? (
                <LoadingRows label="Loading report" rows={4} />
              ) : (
                <p className="diag-detail-empty">
                  Select a report to inspect its preserved context.
                </p>
              )
            ) : (
              <>
                <div className="diag-detail-head">
                  <h3>{detail.title}</h3>
                  <Badge
                    size="sm"
                    variant="light"
                    className="diag-status"
                    color={detail.status === "open" ? "yellow" : "teal"}
                  >
                    {detail.status === "open" ? "Open" : "Reviewed"}
                  </Badge>
                </div>
                <p className="diag-detail-meta">
                  {detail.category} · {detail.mode} ·{" "}
                  {new Date(detail.createdAt).toLocaleString()}
                </p>
                <p className="review-flag-note">
                  {detail.note || "No note added."}
                </p>
                <p className="diag-detail-usage">{detail.bundle.traceNote}</p>
                <Group gap="xs" className="diag-detail-actions">
                  {(reportAnnotations.length > 0 || reportElement) && (
                    <Button
                      variant="default"
                      size="xs"
                      leftSection={
                        copiedAgent ? <Check size={14} /> : <Copy size={14} />
                      }
                      onClick={() => {
                        const md = formatAnnotationsForAgent({
                          url: pageTarget?.url ?? captured?.url,
                          pageTitle: pageTarget?.pageTitle,
                          viewport: reportViewport,
                          summaryNote: detail.note,
                          selectedElement: reportElement
                            ? {
                                label: reportElement.label,
                                selector: reportElement.selector,
                                tagName:
                                  "tagName" in reportElement &&
                                  typeof reportElement.tagName === "string"
                                    ? reportElement.tagName
                                    : "element",
                                rect: reportElement.rect,
                                componentPath: reportElement.componentPath,
                                sourceLocation: reportElement.sourceLocation,
                              }
                            : undefined,
                          annotations: reportAnnotations.map(
                            (ann): PageAnnotation => ({
                              id: ann.id,
                              number: ann.number,
                              comment: ann.comment,
                              url: ann.url,
                              point: {
                                xPct: ann.point.xPct,
                                yPct: ann.point.yPct,
                                clientX: ann.point.clientX ?? 0,
                                clientY: ann.point.clientY ?? 0,
                                pageX: ann.point.clientX ?? 0,
                                pageY: ann.point.clientY ?? 0,
                              },
                              element: ann.element,
                              createdAt: detail.createdAt,
                              updatedAt: detail.createdAt,
                            }),
                          ),
                        });
                        try {
                          void navigator.clipboard?.writeText(md);
                        } catch {
                          /* Ignore clipboard restriction. */
                        }
                        setCopiedAgent(true);
                        setTimeout(() => setCopiedAgent(false), 1600);
                      }}
                    >
                      {copiedAgent ? "Copied" : "Copy for agent"}
                    </Button>
                  )}
                  <Button
                    variant="default"
                    size="xs"
                    leftSection={<Download size={14} />}
                    onClick={download}
                  >
                    Download review bundle
                  </Button>
                  <Button
                    variant="light"
                    size="xs"
                    loading={busy}
                    onClick={() => void update()}
                  >
                    {detail.status === "open" ? "Mark reviewed" : "Reopen"}
                  </Button>
                </Group>
                {detail.hasScreenshot && (
                  <div className="report-screenshot-frame detail">
                    {/* The stage is exactly the image's size, so the
                        percentage highlight lines up however it is scaled. */}
                    <div className="review-captured-shot">
                      <img
                        src={`/api/review-flags?screenshot=${encodeURIComponent(detail.id)}`}
                        alt="Captured page screenshot"
                        className="report-screenshot-img"
                      />
                      {highlightBox && (
                        <div
                          className="report-screenshot-box"
                          style={{
                            left: `${highlightBox.leftPct}%`,
                            top: `${highlightBox.topPct}%`,
                            width: `${highlightBox.widthPct}%`,
                            height: `${highlightBox.heightPct}%`,
                          }}
                        />
                      )}
                      {reportAnnotations.map((ann) => (
                        <span
                          key={ann.id}
                          className="report-screenshot-pin"
                          style={{
                            left: `${ann.point.xPct}%`,
                            top: `${ann.point.yPct}%`,
                          }}
                          title={`#${ann.number}: ${ann.comment}`}
                        >
                          {ann.number}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {reportElement && (
                  <p className="diag-detail-meta review-captured-selector">
                    Selected area: <strong>{reportElement.label}</strong>
                    {reportElementSource ? (
                      <>
                        {" "}
                        · <code>{reportElementSource}</code>
                      </>
                    ) : null}
                    {reportElement.componentPath?.length ? (
                      <> · {reportElement.componentPath.join(" › ")}</>
                    ) : null}{" "}
                    (<code>{reportElement.selector}</code>)
                  </p>
                )}
                {reportAnnotations.length > 0 && (
                  <div className="review-captured-message">
                    <h4>Pinned comments ({reportAnnotations.length})</h4>
                    <ul className="review-annotations-list">
                      {reportAnnotations.map((ann) => {
                        const src = formatSourceLocation(
                          ann.element?.sourceLocation,
                        );
                        return (
                          <li key={ann.id} className="review-annotation-item">
                            <span className="report-pin-badge">#{ann.number}</span>
                            <div className="review-annotation-body">
                              <div className="review-annotation-head">
                                <strong>{ann.element?.label ?? "Page note"}</strong>
                                {src && <code>{src}</code>}
                              </div>
                              <p>{ann.comment.trim() || "(no comment text)"}</p>
                              {ann.element && (
                                <div className="review-annotation-meta">
                                  {ann.element.componentPath?.length ? (
                                    <span>
                                      {ann.element.componentPath.join(" › ")}
                                    </span>
                                  ) : null}
                                  <code>{ann.element.selector}</code>
                                </div>
                              )}
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}
                {capturedText && (
                  <div className="review-captured-message">
                    <h4>Captured content</h4>
                    <CoachText sources={captured?.selectedItem?.research?.sources}>
                      {capturedText}
                    </CoachText>
                  </div>
                )}
                {captured?.visibleSource !== undefined && (
                  <details className="diagnostic-event">
                    <summary>Captured solution</summary>
                    <pre>{captured.visibleSource}</pre>
                  </details>
                )}
                <details className="diagnostic-event">
                  <summary>Captured item, solution & conversation</summary>
                  <pre>
                    {JSON.stringify(
                      {
                        target: detail.bundle.target,
                        context: detail.bundle.context,
                      },
                      null,
                      2,
                    )}
                  </pre>
                </details>
                <details className="diagnostic-event">
                  <summary>Agent settings at capture</summary>
                  <pre>
                    {JSON.stringify(detail.bundle.settingsAtCapture, null, 2)}
                  </pre>
                </details>
                {detail.traceState === "captured" && (
                  <details className="diagnostic-event">
                    <summary>
                      Preserved traces · {detail.traceCount} runs
                    </summary>
                    <pre>{JSON.stringify(detail.bundle.traces, null, 2)}</pre>
                  </details>
                )}
              </>
            )}
          </article>
        )}
      </div>
      <div className="diagnostic-storage">
        <details className="diagnostic-storage-about">
          <summary>
            <Info size={16} aria-hidden="true" />
            About these reports
          </summary>
          <p>
            Your notes and captured context stay here until you revisit them.
            Copies of traces are kept even after normal diagnostic logs expire
            or are cleared.
          </p>
          <p>
            These are product feedback, separate from coach memory and skill
            evidence. They are not included in practice snapshots; download a
            review bundle to keep a portable copy.
          </p>
        </details>
      </div>
    </section>
  );
}
