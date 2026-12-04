"use client";

import { useCallback, useEffect, useState } from "react";
import { Badge } from "@mantine/core";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Code2,
  ExternalLink,
  LoaderCircle,
  Lock,
  RefreshCw,
  RotateCcw,
  Snowflake,
  Sparkles,
  Star,
} from "lucide-react";
import { Button, PageHeader, Panel } from "./ui";
import AocWorkbench from "./aoc-workbench";
import { api, bridge } from "@/lib/browser";
import type { AocConnection } from "@/lib/aoc-bridge";
import {
  AOC_YEAR,
  defaultAocCalendar,
  type AocCalendar,
  type AocDayRecord,
  type AocDaySummary,
  type AocToolchainStatus,
} from "@/lib/aoc-types";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

export default function AocView({
  connection,
  onBridgeAction,
  onRecheckBridge,
  onOpenConnections,
  onActiveDayChange,
}: {
  connection: AocConnection;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onOpenConnections: () => void;
  onActiveDayChange: (open: boolean) => void;
}) {
  const [calendar, setCalendar] = useState<AocCalendar>(() =>
    defaultAocCalendar(),
  );
  const [summaries, setSummaries] = useState<AocDaySummary[]>([]);
  const [toolchain, setToolchain] = useState<AocToolchainStatus>();
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [openingDay, setOpeningDay] = useState<number | null>(null);
  const [activeDay, setActiveDay] = useState<{
    record: AocDayRecord;
    starters: { java: string; cpp: string };
  } | null>(null);
  const [error, setError] = useState("");
  const [tickNow, setTickNow] = useState(Date.now());

  useEffect(() => {
    const id = setInterval(() => setTickNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const loadLocal = useCallback(async () => {
    try {
      const data = await api("/api/aoc");
      setCalendar(data.calendar ?? defaultAocCalendar());
      setSummaries(data.days ?? []);
      setToolchain(data.toolchain);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadLocal();
  }, [loadLocal]);

  const syncCalendar = useCallback(
    async (force = true) => {
      setSyncing(true);
      setError("");
      try {
        if (connection.kind === "ready") {
          const fetched = await bridge("aocCalendar", { year: AOC_YEAR });
          const saved = await api("/api/aoc", {
            action: "save-calendar",
            calendar: fetched,
          });
          setCalendar(saved.calendar);
          setSummaries(saved.days ?? []);
        } else {
          const saved = await api("/api/aoc", {
            action: "fetch-public-calendar",
            force,
          });
          setCalendar(saved.calendar);
          setSummaries(saved.days ?? []);
        }
      } catch (e) {
        setError(errorText(e));
      } finally {
        setSyncing(false);
      }
    },
    [connection.kind],
  );

  // Sync automatically on first visit or when bridge finishes signing in.
  useEffect(() => {
    if (loading || activeDay) return;
    const stale =
      !calendar.fetchedAt || Date.now() - calendar.fetchedAt > 60_000;
    const authMismatch =
      connection.kind === "ready" && !calendar.isSignedIn;
    if (stale || authMismatch) {
      void syncCalendar(false);
    }
  }, [loading, activeDay, connection.kind, calendar.fetchedAt, calendar.isSignedIn, syncCalendar]);

  const openDay = async (dayNum: number) => {
    setOpeningDay(dayNum);
    setError("");
    try {
      const data = await api(`/api/aoc/day/${dayNum}`);
      setActiveDay({ record: data.day, starters: data.starters });
      onActiveDayChange(true);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setOpeningDay(null);
    }
  };

  const handleRefreshToolchain = useCallback(async () => {
    try {
      const res = await api("/api/aoc/run", { action: "toolchain" });
      setToolchain(res.toolchain);
    } catch {
      /* Ignore probe failures. */
    }
  }, []);

  if (activeDay) {
    return (
      <AocWorkbench
        initialDay={activeDay.record}
        starters={activeDay.starters}
        connection={connection}
        toolchain={toolchain}
        onBack={() => {
          setActiveDay(null);
          onActiveDayChange(false);
          void loadLocal();
        }}
        onSyncBridgeAction={onBridgeAction}
        onRefreshToolchain={handleRefreshToolchain}
        onDayUpdated={(updated) => {
          setActiveDay((prev) =>
            prev ? { ...prev, record: updated } : prev,
          );
          setSummaries((prev) => {
            const exists = prev.some((s) => s.day === updated.day);
            const nextSummary: AocDaySummary = {
              day: updated.day,
              title: updated.title,
              stars: updated.stars,
              hasPart2: Boolean(updated.part2Html),
              hasInput: Boolean(updated.puzzleInput),
              hasCode: true,
              runCount: updated.runs.length,
              lastLanguage: updated.activeLanguage,
            };
            return exists
              ? prev.map((s) => (s.day === updated.day ? nextSummary : s))
              : [...prev, nextSummary];
          });
        }}
      />
    );
  }

  const maxStars = calendar.totalDays * 2;
  const computedTotalStars = calendar.days.reduce((acc, d) => {
    const localStars = summaries.find((s) => s.day === d.day)?.stars ?? 0;
    return acc + Math.max(d.stars, localStars);
  }, 0);
  const displayedStars = Math.max(calendar.totalStars, computedTotalStars);

  const etaElapsed = calendar.fetchedAt
    ? Math.max(0, Math.floor((tickNow - calendar.fetchedAt) / 1000))
    : 0;
  const remainingEta =
    calendar.nextUnlockEtaSeconds !== undefined
      ? Math.max(0, calendar.nextUnlockEtaSeconds - etaElapsed)
      : undefined;

  return (
    <div className="page-content aoc-page">
      <PageHeader
        title="Advent of Code 2026"
        description="A fun, untimed winter puzzle workbench — solve locally in Java 25 or C++26, separate from ratings and prescriptions."
        actions={
          <div className="aoc-header-actions">
            <div className="aoc-star-counter" title="Total stars earned in 2026">
              <Star size={16} fill="currentColor" className="aoc-star-earned" />
              <strong>
                {displayedStars} / {maxStars}
              </strong>
            </div>
            <Button
              className="button secondary"
              disabled={syncing}
              onClick={() => void syncCalendar(true)}
            >
              <RefreshCw
                size={14}
                className={syncing ? "spin" : undefined}
              />{" "}
              Sync calendar
            </Button>
            {connection.kind !== "ready" && (
              <Button className="button primary" onClick={onBridgeAction}>
                {connection.actionLabel}
                {connection.externalUrl ? (
                  <ArrowUpRight size={15} />
                ) : (
                  <ArrowRight size={15} />
                )}
              </Button>
            )}
          </div>
        }
      />

      {error && (
        <div role="alert" className="banner error aoc-banner">
          <span>{error}</span>
          <Button className="text-button" onClick={() => setError("")}>
            Dismiss
          </Button>
        </div>
      )}

      <Panel className="panel aoc-status-strip">
        <div className="aoc-status-left">
          <Snowflake size={18} className="aoc-snowflake-icon" />
          <div>
            <strong>
              {connection.kind === "ready"
                ? connection.label
                : "Public mode · Sign in for personal puzzle inputs & star submission"}
            </strong>
            <p className="small">
              {connection.kind === "ready"
                ? connection.detail
                : connection.detail}
            </p>
          </div>
        </div>
        <div className="aoc-status-right">
          <div className="aoc-toolchain-chips">
            <Badge
              variant="light"
              color={toolchain?.java.available ? "mint" : "gray"}
            >
              {toolchain?.java.available
                ? `Java ${toolchain.java.major ?? ""} Local`
                : "Java unavailable"}
            </Badge>
            <Badge
              variant="light"
              color={toolchain?.cpp.available ? "mint" : "gray"}
            >
              {toolchain?.cpp.available ? "C++26 Local" : "C++26 unavailable"}
            </Badge>
          </div>
          {connection.kind !== "ready" && (
            <div className="aoc-inline-actions">
              <Button
                className="button ghost compact"
                onClick={onRecheckBridge}
              >
                <RotateCcw size={13} /> Check bridge
              </Button>
              <Button
                className="button ghost compact"
                onClick={onOpenConnections}
              >
                Connections
              </Button>
            </div>
          )}
        </div>
      </Panel>

      <div className="aoc-meta-row">
        <span className="small">
          <Sparkles size={13} /> Untimed · Runs locally on this machine ·
          Excluded from prescriptions, skill ratings & reflections
        </span>
        <span className="small">
          {calendar.nextUnlockDay && remainingEta !== undefined && remainingEta > 0
            ? `Day ${calendar.nextUnlockDay} unlocks in ${formatCountdown(remainingEta)}`
            : ""}
          {" · "}
          <a
            href={`https://adventofcode.com/${AOC_YEAR}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            adventofcode.com/{AOC_YEAR} <ExternalLink size={11} />
          </a>
        </span>
      </div>

      {loading ? (
        <div className="empty-state">
          <LoaderCircle className="spin" size={20} /> Loading Advent of Code
          2026…
        </div>
      ) : (
        <div className="aoc-calendar-grid">
          {calendar.days.map((d) => {
            const summary = summaries.find((s) => s.day === d.day);
            const stars = Math.max(d.stars, summary?.stars ?? 0) as 0 | 1 | 2;
            const title = summary?.title ?? `Day ${d.day}`;
            const isLocked = !d.unlocked && !summary;
            const cardClass = [
              "aoc-day-card",
              isLocked ? "locked" : "unlocked",
              stars === 2 ? "complete" : stars === 1 ? "partial" : "",
            ]
              .filter(Boolean)
              .join(" ");

            return (
              <button
                key={d.day}
                type="button"
                className={cardClass}
                disabled={isLocked || openingDay !== null}
                onClick={() => void openDay(d.day)}
              >
                <div className="aoc-day-card-top">
                  <span className="aoc-day-number">
                    <Calendar size={13} /> Day {d.day}
                  </span>
                  <span
                    className="aoc-stars"
                    aria-label={`${stars} of 2 stars`}
                  >
                    {isLocked ? (
                      <Lock size={14} className="aoc-star-empty" />
                    ) : (
                      <>
                        <Star
                          size={14}
                          fill={stars >= 1 ? "currentColor" : "none"}
                          className={
                            stars >= 1 ? "aoc-star-earned" : "aoc-star-empty"
                          }
                        />
                        <Star
                          size={14}
                          fill={stars >= 2 ? "currentColor" : "none"}
                          className={
                            stars >= 2 ? "aoc-star-earned" : "aoc-star-empty"
                          }
                        />
                      </>
                    )}
                  </span>
                </div>

                <strong className="aoc-day-title">
                  {openingDay === d.day ? (
                    <>
                      <LoaderCircle size={14} className="spin" /> Opening…
                    </>
                  ) : isLocked ? (
                    calendar.nextUnlockDay === d.day &&
                    remainingEta !== undefined
                      ? `Unlocks in ${formatCountdown(remainingEta)}`
                      : "Locked"
                  ) : title !== `Day ${d.day}` ? (
                    title
                  ) : (
                    "Open puzzle"
                  )}
                </strong>

                <div className="aoc-day-card-foot">
                  {summary?.hasInput && (
                    <span className="aoc-mini-pill">
                      <CheckCircle2 size={11} /> Input
                    </span>
                  )}
                  {summary?.hasCode && summary.lastLanguage && (
                    <span className="aoc-mini-pill">
                      <Code2 size={11} />{" "}
                      {summary.lastLanguage === "cpp" ? "C++26" : "Java 25"}
                    </span>
                  )}
                  {!isLocked && !summary?.hasCode && (
                    <span className="aoc-mini-pill muted">
                      {stars === 2
                        ? "Solved ★★"
                        : stars === 1
                          ? "Part 2 ready"
                          : "Ready to solve"}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
