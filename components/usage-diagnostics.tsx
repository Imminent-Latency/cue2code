"use client";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Select, Table } from "@mantine/core";
import { Info, RefreshCw } from "lucide-react";
import { SectionSwitch } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import {
  formatCompactTokens,
  tokenComposition,
} from "@/lib/agent-workflow-graph";
import type {
  UsageBucket,
  UsageSummary,
  UsageWindowKey,
  UsageWindowSummary,
} from "@/lib/agent-trace-types";

const fmt = (n: number) => n.toLocaleString();
const fmtDuration = (ms: number) =>
  ms < 1000
    ? `${ms}ms`
    : ms < 60_000
      ? `${(ms / 1000).toFixed(1)}s`
      : `${(ms / 60_000).toFixed(1)}m`;

type UsageDimension = "feature" | "stage" | "model";

const DIMENSIONS: Record<UsageDimension, { title: string; subtitle: string }> =
  {
    feature: {
      title: "By user-facing feature",
      subtitle:
        "See how much usage goes to background solving analysis, pre-intake review, live chat, and Promptbook.",
    },
    stage: {
      title: "By internal agent stage",
      subtitle:
        "See which harness stages account for calls, tokens, and latency.",
    },
    model: {
      title: "By model",
      subtitle:
        "Compare call volume, token consumption, and cumulative runtime across models.",
    },
  };

function BucketTable({
  rows,
  windowTotalTokens,
}: {
  rows: UsageBucket[];
  windowTotalTokens: number;
}) {
  if (rows.length === 0)
    return (
      <p className="usage-empty">
        No completed model calls recorded in this window yet.
      </p>
    );
  return (
    <div className="usage-table-scroll">
      <Table
        className="usage-table"
        striped
        highlightOnHover
        verticalSpacing={6}
        horizontalSpacing="sm"
      >
        <colgroup>
          <col />
          <col className="usage-col-calls" />
          <col className="usage-col-num" />
          <col className="usage-col-share" />
          <col className="usage-col-num" />
          <col className="usage-col-wide" />
          <col className="usage-col-wide" />
          <col className="usage-col-time" />
          <col className="usage-col-time" />
        </colgroup>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Name</Table.Th>
            <Table.Th ta="right">Calls</Table.Th>
            <Table.Th ta="right">Total tokens</Table.Th>
            <Table.Th>Share</Table.Th>
            <Table.Th ta="right">Uncached in</Table.Th>
            <Table.Th ta="right">Cache hit</Table.Th>
            <Table.Th ta="right">Output (reasoning)</Table.Th>
            <Table.Th ta="right">Time</Table.Th>
            <Table.Th ta="right">Avg / call</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {rows.map((r) => {
            const share =
              windowTotalTokens > 0
                ? Math.round((r.totalTokens / windowTotalTokens) * 100)
                : 0;
            const clampedCached = Math.min(
              r.inputTokens,
              Math.max(0, r.cachedInputTokens),
            );
            const uncachedIn = Math.max(0, r.inputTokens - clampedCached);
            const cachePct =
              r.inputTokens > 0 && clampedCached > 0
                ? Math.min(100, Math.round((clampedCached / r.inputTokens) * 100))
                : 0;
            return (
              <Table.Tr key={r.key}>
                <Table.Td>
                  <span className="usage-name">{r.label}</span>
                  {r.failedCalls > 0 && (
                    <Badge
                      ml="xs"
                      color="red"
                      variant="light"
                      size="sm"
                      className="diag-status"
                    >
                      {r.failedCalls} failed
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td ta="right">{fmt(r.calls)}</Table.Td>
                <Table.Td ta="right">{fmt(r.totalTokens)}</Table.Td>
                <Table.Td>
                  <span className="usage-share-cell">
                    <span className="usage-share-track" aria-hidden="true">
                      <span
                        className="usage-share-fill"
                        style={{ width: `${Math.max(2, share)}%` }}
                      />
                    </span>
                    <span className="usage-share-pct">{share}%</span>
                  </span>
                </Table.Td>
                <Table.Td ta="right">{fmt(uncachedIn)}</Table.Td>
                <Table.Td ta="right">
                  {fmt(r.cachedInputTokens)}
                  {cachePct > 0 && (
                    <span className="usage-sub"> ({cachePct}%)</span>
                  )}
                </Table.Td>
                <Table.Td ta="right">
                  {fmt(r.outputTokens)}
                  {r.reasoningTokens > 0 && (
                    <span className="usage-sub">
                      {" "}
                      ({fmt(r.reasoningTokens)})
                    </span>
                  )}
                </Table.Td>
                <Table.Td ta="right">{fmtDuration(r.durationMs)}</Table.Td>
                <Table.Td ta="right">
                  {fmtDuration(
                    r.calls ? Math.round(r.durationMs / r.calls) : 0,
                  )}
                </Table.Td>
              </Table.Tr>
            );
          })}
        </Table.Tbody>
      </Table>
    </div>
  );
}

function Stat({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="usage-stat">
      <span className="usage-stat-label">{label}</span>
      <strong className="usage-stat-value">{value}</strong>
      <span className="usage-stat-detail">{detail}</span>
    </div>
  );
}

function TokenMix({ current }: { current: UsageWindowSummary }) {
  const comp = tokenComposition(current);
  const segments = [
    {
      cls: "seg-uncached",
      label: "Uncached input",
      tooltip: "Uncached input",
      tokens: comp.uncachedInputTokens,
      pct: comp.uncachedInputPct,
    },
    {
      cls: "seg-cached",
      label: "Cached input",
      tooltip: "Cached input",
      tokens: comp.cachedInputTokens,
      pct: comp.cachedInputPct,
    },
    {
      cls: "seg-output",
      label: "Output",
      tooltip: "Visible output",
      tokens: comp.visibleOutputTokens,
      pct: comp.visibleOutputPct,
    },
    {
      cls: "seg-reasoning",
      label: "Reasoning",
      tooltip: "Reasoning output",
      tokens: comp.reasoningTokens,
      pct: comp.reasoningPct,
    },
  ];
  return (
    <section className="usage-panel usage-mix">
      <div className="usage-mix-main">
        <div className="usage-panel-heading">
          <h3>Token &amp; reliability profile</h3>
          <p>
            Input cache efficiency, reasoning share, and call success across{" "}
            {current.label.toLowerCase()}.
          </p>
        </div>
        <div
          className="usage-token-bar"
          role="img"
          aria-label={`Token mix: ${comp.uncachedInputPct}% uncached input, ${comp.cachedInputPct}% cached input, ${comp.visibleOutputPct}% visible output, ${comp.reasoningPct}% reasoning`}
        >
          {segments.map((s) =>
            s.pct > 0 ? (
              <span
                key={s.cls}
                className={`usage-seg ${s.cls}`}
                style={{ width: `${s.pct}%` }}
                title={`${s.tooltip}: ${fmt(s.tokens)} (${s.pct}%)`}
              />
            ) : null,
          )}
        </div>
        <div className="usage-token-legend">
          {segments.map((s) => (
            <span key={s.cls}>
              <i className={s.cls} /> {s.label}{" "}
              <strong>{formatCompactTokens(s.tokens)}</strong>
            </span>
          ))}
        </div>
      </div>
      <div className="usage-ratio-strip">
        <div>
          <span>Cache hit</span>
          <strong>{comp.cacheHitRate}%</strong>
        </div>
        <div>
          <span>Call success</span>
          <strong>{comp.successRate}%</strong>
        </div>
        <div>
          <span>Avg latency / call</span>
          <strong>{fmtDuration(comp.avgDurationMs)}</strong>
        </div>
      </div>
    </section>
  );
}

export default function UsageDiagnostics() {
  const [mode, setMode] = useState<"practice" | "test" | "all">("practice");
  const [windowKey, setWindowKey] = useState<UsageWindowKey>("last5h");
  const [dimension, setDimension] = useState<UsageDimension>("feature");
  const [summary, setSummary] = useState<UsageSummary>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setBusy(true);
    setError("");
    try {
      setSummary(await api(`/api/diagnostics?usage=1&mode=${mode}`));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }, [mode]);

  useEffect(() => {
    void load();
  }, [load]);

  const current =
    summary?.windows.find((w) => w.windowKey === windowKey) ??
    summary?.windows[0];

  useManagedToast(
    "usage-diag-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss usage error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  const rows = current
    ? dimension === "feature"
      ? current.byFeature
      : dimension === "stage"
        ? current.byStage
        : (current.byModel ?? [])
    : [];

  return (
    <div className="diag-view">
      <div className="diag-toolbar">
        <div className="diag-filter-row" role="group" aria-label="Filter usage">
          <Select
            aria-label="Usage time window"
            className="diag-filter"
            value={windowKey}
            allowDeselect={false}
            onChange={(v) => v && setWindowKey(v as UsageWindowKey)}
            data={[
              { label: "Last 5 hours", value: "last5h" },
              { label: "Last 24 hours", value: "last24h" },
              { label: "Last 7 days", value: "last7d" },
              { label: "Last 30 days", value: "last30d" },
              { label: "All recorded", value: "allTime" },
            ]}
          />
          <Select
            aria-label="Usage session mode"
            className="diag-filter"
            value={mode}
            allowDeselect={false}
            onChange={(v) => v && setMode(v as "practice" | "test" | "all")}
            data={[
              { label: "Practice", value: "practice" },
              { label: "Test", value: "test" },
              { label: "All modes", value: "all" },
            ]}
          />
        </div>
        <div className="diag-filters">
          <Button
            variant="default"
            leftSection={<RefreshCw size={14} />}
            onClick={load}
            loading={busy}
          >
            Refresh
          </Button>
        </div>
      </div>

      {!current && !error && (
        <p className="diag-empty-line">
          {busy ? "Loading usage…" : "No usage recorded yet."}
        </p>
      )}

      {current &&
        (() => {
          const comp = tokenComposition(current);
          return (
            <>
              <div className="usage-stats">
                <Stat
                  label={`Calls (${current.label})`}
                  value={fmt(current.calls)}
                  detail={`${fmt(current.succeededCalls)} succeeded${
                    current.failedCalls > 0
                      ? ` · ${fmt(current.failedCalls)} failed`
                      : ""
                  }`}
                />
                <Stat
                  label="Total tokens"
                  value={fmt(current.totalTokens)}
                  detail={`${fmt(comp.uncachedInputTokens)} in · ${fmt(comp.cachedInputTokens)} cached · ${fmt(current.outputTokens)} out`}
                />
                <Stat
                  label="Average per session"
                  value={
                    current.sessions ? `${current.avgCallsPerSession} calls` : "—"
                  }
                  detail={
                    current.sessions
                      ? `${fmt(current.avgTokensPerSession)} tokens · ${fmt(current.sessions)} session${current.sessions === 1 ? "" : "s"}`
                      : "No session-linked calls in window"
                  }
                />
                <Stat
                  label="Cumulative runtime"
                  value={fmtDuration(current.durationMs)}
                  detail={`${comp.cacheHitRate}% cache hit · ${fmt(current.reasoningTokens)} reasoning`}
                />
              </div>

              {current.calls > 0 && <TokenMix current={current} />}

              <section className="usage-panel">
                <div className="usage-breakdown-head">
                  <div className="usage-panel-heading">
                    <h3>{DIMENSIONS[dimension].title}</h3>
                    <p>{DIMENSIONS[dimension].subtitle}</p>
                  </div>
                  <SectionSwitch
                    aria-label="Usage share dimension"
                    value={dimension}
                    onChange={setDimension}
                    data={[
                      { value: "feature", label: "By feature" },
                      { value: "stage", label: "By stage" },
                      { value: "model", label: "By model" },
                    ]}
                  />
                </div>
                <BucketTable rows={rows} windowTotalTokens={current.totalTokens} />
              </section>
            </>
          );
        })()}
      <div className="diagnostic-storage">
        <details className="diagnostic-storage-about">
          <summary>
            <Info size={15} aria-hidden="true" />
            About these totals
          </summary>
          <p>
            Compact token and call totals across rolling plan windows. Clearing
            raw diagnostic logs preserves these usage totals. Uncached in excludes
            cache-hit input tokens (total tokens = uncached in + cache hit +
            output; reasoning is included in output).
          </p>
        </details>
      </div>
    </div>
  );
}
