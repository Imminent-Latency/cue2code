"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Badge } from "@mantine/core";
import {
  AlertTriangle,
  ArrowRight,
  ArrowUpRight,
  Calendar,
  CheckCircle2,
  Code2,
  LoaderCircle,
  Lock,
  RefreshCw,
  RotateCcw,
  Snowflake,
  Star,
} from "lucide-react";
import { Button, EmptyState, PageHeader, Panel } from "./ui";
import { useManagedToast } from "./overlay-toast";
import AocWorkbench from "./aoc-workbench";
import { api, bridge } from "@/lib/browser";
import { hydrateAocDayFromCache } from "@/lib/client-problem-cache";
import { canOpenAoc, type AocConnection } from "@/lib/aoc-bridge";
import {
  AOC_YEAR,
  defaultAocCalendar,
  type AocCalendar,
  type AocDayRecord,
  type AocDaySummary,
  type AocProjectSnapshot,
  type AocToolchainStatus,
} from "@/lib/aoc-types";
import { languageConfig, type LanguageId } from "@/lib/languages";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function formatCountdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rem = s % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:${String(rem).padStart(2, "0")}`;
}

type AocViewProps = {
  connection: AocConnection;
  activeDayNumber?: number;
  embedded?: boolean;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onOpenExtensionSetup: () => void;
  onActiveDayChange: (day: number | null) => void;
  onLanguageChange?: (language: LanguageId) => void;
};

export default function AocView(props: AocViewProps) {
  const { connection, embedded = false, onOpenExtensionSetup, onRecheckBridge } = props;
  if (canOpenAoc(connection)) return <AocCalendarView {...props} />;
  const checking = connection.kind === "checking";
  const missing = connection.kind === "extension-missing";
  const gatePanel = (
    <Panel className="panel">
      <EmptyState
        icon={checking ? <LoaderCircle className="spin" size={20} /> : <Snowflake size={20} />}
        action={checking ? undefined : (
          <div className="connection-actions">
            <Button className="button primary" onClick={onOpenExtensionSetup}>
              Open extension setup <ArrowRight size={14} />
            </Button>
            <Button className="button secondary" onClick={onRecheckBridge}>
              Check again <RotateCcw size={14} />
            </Button>
          </div>
        )}
      >
        <span>
          {checking ? "Checking for Cue2Code Bridge…" : missing
            ? "Install Cue2Code Bridge to browse Advent of Code puzzles. Sign in is only needed for personal inputs and answer submissions."
            : connection.detail}
        </span>
      </EmptyState>
    </Panel>
  );
  if (embedded) return gatePanel;
  return (
    <div className="page-content aoc-page">
      <PageHeader title="Advent of Code" description="An annual advent calendar of small programming puzzles by Eric Wastl." />
      {gatePanel}
    </div>
  );
}

function AocCalendarView({
  connection, activeDayNumber, embedded = false, onBridgeAction, onActiveDayChange, onLanguageChange,
}: AocViewProps) {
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
    filesystemProjects: boolean;
    starters: Record<LanguageId, string>;
    projects: Record<LanguageId, AocProjectSnapshot>;
  } | null>(null);
  const activeDayRef = useRef<number | null>(null);
  activeDayRef.current = activeDay?.record.day ?? null;
  const openingDayRef = useRef<number | null>(null);
  openingDayRef.current = openingDay;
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
    async () => {
      setSyncing(true);
      setError("");
      try {
        const calendar = await bridge("aocCalendar", { year: AOC_YEAR });
        const saved = await api("/api/aoc", { action: "save-calendar", calendar });
        setCalendar(saved.calendar);
        setSummaries(saved.days ?? []);
      } catch (e) {
        setError(errorText(e));
      } finally {
        setSyncing(false);
      }
    },
    [],
  );

  const lastAutoSync = useRef<boolean | undefined>(undefined);
  // Attempt once per sign-in state. The sync button can always retry.
  useEffect(() => {
    if (loading || activeDay) return;
    const stale =
      !calendar.fetchedAt || Date.now() - calendar.fetchedAt > 60_000;
    const authMismatch =
      connection.isSignedIn !== calendar.isSignedIn;
    if ((stale || authMismatch) && lastAutoSync.current !== connection.isSignedIn) {
      lastAutoSync.current = connection.isSignedIn;
      void syncCalendar();
    }
  }, [loading, activeDay, connection.isSignedIn, calendar.fetchedAt, calendar.isSignedIn, syncCalendar]);

  const openDay = useCallback(
    async (dayNum: number, notifyRoute = true) => {
      if (openingDayRef.current === dayNum) return;
      openingDayRef.current = dayNum;
      setOpeningDay(dayNum);
      setError("");
      try {
        const data = await api(`/api/aoc/day/${dayNum}`);
        const hydratedDay = await hydrateAocDayFromCache(data.day);
        setActiveDay({
          record: hydratedDay,
          filesystemProjects: data.filesystemProjects,
          starters: data.starters,
          projects: data.projects,
        });
        if (notifyRoute) {
          onActiveDayChange(dayNum);
        }
      } catch (e) {
        setError(errorText(e));
        if (!notifyRoute) {
          onActiveDayChange(null);
        }
      } finally {
        if (openingDayRef.current === dayNum) {
          openingDayRef.current = null;
        }
        setOpeningDay(null);
      }
    },
    [onActiveDayChange],
  );

  useEffect(() => {
    if (activeDayNumber === undefined) {
      if (activeDayRef.current !== null) {
        setActiveDay(null);
        void loadLocal();
      }
      return;
    }
    if (
      activeDayRef.current !== activeDayNumber &&
      openingDayRef.current !== activeDayNumber
    ) {
      void openDay(activeDayNumber, false);
    }
  }, [activeDayNumber, openDay, loadLocal]);

  const handleRefreshToolchain = useCallback(async () => {
    try {
      const res = await api("/api/aoc/run", { action: "toolchain" });
      setToolchain(res.toolchain);
    } catch {
      /* Ignore probe failures. */
    }
  }, []);

  useManagedToast(
    "aoc-view-error",
    !activeDay && error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss AoC error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );

  // Opening /aoc/day/N directly: the shell is already in its full-height session layout, so show a
  // loading state there instead of flashing the calendar without its sidebar.
  if (!activeDay && activeDayNumber !== undefined) {
    return (
      <div className="aoc-day-loading">
        <EmptyState icon={<LoaderCircle className="spin" size={20} />}>
          Opening Day {activeDayNumber}…
        </EmptyState>
      </div>
    );
  }

  if (activeDay) {
    return (
      <AocWorkbench
        initialDay={activeDay.record}
        starters={activeDay.starters}
        initialProjects={activeDay.projects}
        filesystemProjects={activeDay.filesystemProjects}
        connection={connection}
        toolchain={toolchain}
        onBack={() => {
          setActiveDay(null);
          onActiveDayChange(null);
          void loadLocal();
        }}
        onSyncBridgeAction={onBridgeAction}
        onRefreshToolchain={handleRefreshToolchain}
        onLanguageChange={onLanguageChange}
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
              hasPart2: Boolean(updated.part2Html || updated.hasPart2),
              hasInput: Boolean(updated.puzzleInput || updated.hasPuzzleInput),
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

  const toolbarBar = (
    <div className="sc-manifest-bar">
      <div className="sc-manifest-meta">
        <span>
          An annual advent calendar of small programming puzzles by Eric Wastl.
          {!connection.isSignedIn &&
            " Sign in for your personal input, stars and answer submissions."}
        </span>{" "}
        <a
          className="aoc-site-link"
          href={`https://adventofcode.com/${AOC_YEAR}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          adventofcode.com/{AOC_YEAR} <ArrowUpRight size={14} />
        </a>
      </div>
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
          onClick={() => void syncCalendar()}
        >
          <RefreshCw size={14} className={syncing ? "spin" : undefined} /> Sync
          calendar
        </Button>
        {connection.kind !== "ready" && (
          <Button className="button primary" onClick={onBridgeAction}>
            {connection.actionLabel}
            {connection.externalUrl ? (
              <ArrowUpRight size={16} />
            ) : (
              <RotateCcw size={16} />
            )}
          </Button>
        )}
      </div>
    </div>
  );

  const calendarGrid = loading ? (
    <EmptyState icon={<LoaderCircle className="spin" size={20} />}>
      Loading Advent of Code 2026…
    </EmptyState>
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
          isLocked && calendar.nextUnlockDay === d.day ? "next" : "",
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
                <Calendar size={14} /> Day {d.day}
              </span>
              <span className="aoc-stars" aria-label={`${stars} of 2 stars`}>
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

            <strong className="aoc-day-title" suppressHydrationWarning>
              {openingDay === d.day ? (
                <>
                  <LoaderCircle size={14} className="spin" /> Opening…
                </>
              ) : isLocked ? (
                calendar.nextUnlockDay === d.day && remainingEta !== undefined ? (
                  <span className="aoc-unlock-countdown">
                    <span className="aoc-unlock-label">Unlocks in</span>
                    <span className="aoc-unlock-time">
                      {formatCountdown(remainingEta)}
                    </span>
                  </span>
                ) : (
                  "Locked"
                )
              ) : title !== `Day ${d.day}` ? (
                title
              ) : (
                "Open puzzle"
              )}
            </strong>

            <div className="aoc-day-card-foot">
              {summary?.hasInput && (
                <span className="aoc-mini-pill">
                  <CheckCircle2 size={14} /> Input
                </span>
              )}
              {summary?.hasCode && summary.lastLanguage && (
                <span className="aoc-mini-pill">
                  <Code2 size={14} /> {languageConfig(summary.lastLanguage).label}
                </span>
              )}
              {!isLocked && !summary?.hasCode && (
                <span className="aoc-mini-pill muted">
                  {stars === 2
                    ? "Solved"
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
  );

  if (embedded) {
    return (
      <div className="sc-embedded">
        {toolbarBar}
        {calendarGrid}
      </div>
    );
  }

  return (
    <div className="page-content aoc-page">
      <PageHeader
        title="Advent of Code 2026"
        description={
          <>
            An annual advent calendar of small programming puzzles by Eric Wastl.
            {!connection.isSignedIn &&
              " Sign in for your personal input, stars and answer submissions."}{" "}
            <a
              className="aoc-site-link"
              href={`https://adventofcode.com/${AOC_YEAR}`}
              target="_blank"
              rel="noopener noreferrer"
            >
              adventofcode.com/{AOC_YEAR} <ArrowUpRight size={14} />
            </a>
          </>
        }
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
              onClick={() => void syncCalendar()}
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
                  <ArrowUpRight size={16} />
                ) : (
                  <RotateCcw size={16} />
                )}
              </Button>
            )}
          </div>
        }
      />
      {calendarGrid}
    </div>
  );
}
