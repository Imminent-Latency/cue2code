"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Badge,
  Button as MantineButton,
  Group,
  Select,
  TextInput,
} from "@mantine/core";
import {
  ArrowDownToLine,
  ArrowUpRight,
  ChevronRight,
  History,
  Search,
  ShieldCheck,
} from "lucide-react";
import { api } from "@/lib/browser";
import {
  hydrateProblemFromCache,
  preserveHydratedProblem,
} from "@/lib/client-problem-cache";
import { replay } from "@/lib/recording";
import { timeAtSequence } from "@/lib/reflection";
import { groupAttemptChains } from "@/lib/revisit-chain";
import { buildTimelineProjection } from "@/lib/timeline-markers";
import { languageConfig } from "@/lib/languages";
import type { Attempt, AttemptSummary } from "@/lib/types";
import { Button, EmptyState, Panel, SectionSwitch } from "./ui";
import CoachText from "./coach-text";
import ResearchSources from "./research-sources";
import { formatTimecode } from "@/lib/timecode";
import { JudgeResults } from "./test-workbench";
import {
  TimelineInspectorCard,
  TimelineOverlayTrack,
  useAttemptReviewFlags,
} from "./timeline-markers";

type Preview = {
  preparedAt: string;
  rows: {
    key: string;
    kind: string;
    title: string;
    source: string;
    date: string | null;
    summary: string;
    available: boolean;
    existingEvidence?: number;
  }[];
  sources: { title: string; url: string }[];
  fluency: {
    skill: string;
    title: string;
    source: string;
    support: string;
    observation: string;
  }[];
};
const sourceUrl = (url: string) =>
  /^https:\/\/chatgpt\.com\/space\/page_[a-f0-9]+$/.test(url) ? url : undefined;
const when = (value: number) =>
  new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
/** What people read for a session phase; the workspace tab title uses the same names. */
export const SESSION_PHASE_LABELS: Record<Attempt["phase"], string> = {
  active: "Coding",
  paused: "Paused",
  review: "Review",
  learn: "Focused practice",
  complete: "Completed",
};
const kindNames: Record<string, string> = {
  coding: "Coding",
  repository: "Repository",
  "system-design": "System design",
  recall: "Pocket recall",
};
const ROW_BATCH = 15;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export type SessionOutcome = "all" | "accepted" | "pending" | "other" | "timed-out";

export default function PracticeLibrary({
  attempts,
  outcome,
  onOutcomeChange,
  timedOutAttemptIds,
  sandboxMode,
  profileName,
  onOpen,
}: {
  attempts: AttemptSummary[];
  outcome: SessionOutcome;
  onOutcomeChange: (outcome: SessionOutcome) => void;
  timedOutAttemptIds: ReadonlySet<string>;
  sandboxMode: boolean;
  profileName?: string;
  onOpen: (id: string) => void;
}) {
  const [tab, setTab] = useState<string | null>(
    sandboxMode ? "sandbox" : "practice",
  );
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Attempt>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [backup, setBackup] = useState<{ at: number } | null>();
  const [showAll, setShowAll] = useState(false);
  useEffect(() => {
    if (!sandboxMode)
      void api("/api/library")
        .then((result) => setBackup(result.backup))
        .catch((e) => setError(errorText(e)));
  }, [sandboxMode]);
  const grouped = useMemo(
    () =>
      groupAttemptChains(
        attempts.filter((a) => Boolean(a.demonstration) === (tab === "sandbox")),
      ),
    [attempts, tab],
  );
  const rows = grouped.filter(
    (g) =>
      g.latest.title.toLowerCase().includes(query.trim().toLowerCase()) &&
      (outcome === "all" ||
        (outcome === "accepted" && g.acceptedInChain) ||
        (outcome === "pending" &&
          ["active", "paused", "review", "learn"].includes(g.latest.phase)) ||
        (outcome === "other" && !g.acceptedInChain) ||
        (outcome === "timed-out" &&
          g.rounds.some((r) => timedOutAttemptIds.has(r.id)))),
  );
  const open = async (a: AttemptSummary) => {
    if (a.phase === "active" || a.phase === "paused") return onOpen(a.id);
    setLoading(true);
    setError("");
    try {
      const { attempt: raw } = await api("/api/attempts/" + a.id);
      const problem = await hydrateProblemFromCache(raw.problem);
      setSelected(problem === raw.problem ? raw : { ...raw, problem });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  const takeBackup = async () => {
    setLoading(true);
    setError("");
    try {
      setBackup((await api("/api/library", { action: "backup" })).backup);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  if (selected)
    return (
      <SavedSession
        attempt={selected}
        onUpdated={(updated) =>
          setSelected((prev) => {
            const problem = preserveHydratedProblem(
              updated.problem,
              prev?.problem,
            );
            return problem === updated.problem ? updated : { ...updated, problem };
          })
        }
        onBack={() => setSelected(undefined)}
        onContinue={() => onOpen(selected.id)}
      />
    );
  return (
    <section className="library-section">
      {error && (
        <p role="alert" className="error-text">
          {error}
        </p>
      )}
      <div className="library-toolbar">
        {!sandboxMode && (
          <SectionSwitch
            aria-label="Session type"
            value={tab ?? "practice"}
            onChange={(next) => {
              if (next !== "practice" && outcome === "timed-out") onOutcomeChange("all");
              setTab(next);
            }}
            data={[
              { value: "practice", label: "Practice" },
              { value: "sandbox", label: "Test sessions" },
              { value: "preview", label: "Pages import preview" },
            ]}
          />
        )}
        {tab !== "preview" && (
          <div className="library-filters">
            <TextInput
              aria-label="Search sessions"
              placeholder="Search by problem name"
              leftSection={<Search size={16} />}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
            <Select
              aria-label="Filter sessions"
              value={outcome}
              onChange={(v) => onOutcomeChange((v ?? "all") as SessionOutcome)}
              allowDeselect={false}
              data={[
                { value: "all", label: "All sessions" },
                { value: "accepted", label: "Accepted" },
                { value: "other", label: "No acceptance recorded" },
                { value: "pending", label: "In progress or review" },
                ...(tab === "practice"
                  ? [{ value: "timed-out", label: "Timed out" }]
                  : []),
              ]}
            />
          </div>
        )}
      </div>
      {tab === "preview" ? (
        <ImportPreview />
      ) : (
        <>
          {tab === "sandbox" && (
            <p className="library-note">
              Test sessions are kept in a separate database and excluded from
              your practice totals.
            </p>
          )}
          <Panel className="panel history-list">
            {(showAll ? rows : rows.slice(0, ROW_BATCH)).map((g) => {
              const a = g.latest;
              const totalEvents = g.rounds.reduce((sum, r) => sum + r.events, 0);
              const anyTimedOut = g.rounds.some((r) =>
                timedOutAttemptIds.has(r.id),
              );
              return (
                <Button
                  className="history-row"
                  key={g.rootId}
                  disabled={loading}
                  onClick={() => void open(a)}
                >
                  <span className="history-icon">
                    <History size={16} />
                  </span>
                  <div>
                    <strong>{a.title}</strong>
                    <p>
                      {languageConfig(a.language).shortLabel} ·{" "}
                      {when(a.createdAt)} · {Math.round(a.budgetMs / 60000)} min
                      budget · {totalEvents} events
                    </p>
                  </div>
                  <span
                    className={
                      g.displayVerdict === "Accepted" ? "positive" : ""
                    }
                  >
                    {g.displayVerdict}
                  </span>
                  <span className="history-session-status">
                    <span className="pill">
                      {SESSION_PHASE_LABELS[a.phase] ?? a.phase}
                    </span>
                    {g.roundCount > 1 && (
                      <span className="pill">{g.roundCount} rounds</span>
                    )}
                    {anyTimedOut && <span className="pill warn">Timed out</span>}
                  </span>
                  <ChevronRight size={16} />
                </Button>
              );
            })}
            {rows.length > ROW_BATCH && (
              <button
                type="button"
                className="library-more"
                onClick={() => setShowAll((v) => !v)}
              >
                {showAll
                  ? "Show fewer sessions"
                  : `Show all ${rows.length} sessions (${rows.length - ROW_BATCH} more)`}
              </button>
            )}
            {!rows.length && (
              <EmptyState
                icon={<History size={20} />}
                title="No matching sessions"
                description="Saved sessions will appear here."
              />
            )}
          </Panel>
        </>
      )}
      {!sandboxMode && tab === "practice" && (
        <Panel className="panel library-storage">
          <div>
            <h3>
              <ShieldCheck size={16} /> Practice backups
              {profileName ? ` · ${profileName}` : ""}
            </h3>
            <p>
              {backup
                ? "Last verified snapshot: " + when(backup.at)
                : "No snapshot recorded yet."}
            </p>
          </div>
          <Group gap="sm">
            <Button
              className="button secondary"
              onClick={() => void takeBackup()}
              disabled={loading}
            >
              Back up now
            </Button>
            <MantineButton
              component="a"
              variant="default"
              size="sm"
              href="/api/library?kind=export"
              download
              leftSection={<ArrowDownToLine size={16} />}
            >
              Export JSON
            </MantineButton>
          </Group>
        </Panel>
      )}
    </section>
  );
}

function ImportPreview() {
  const [data, setData] = useState<Preview | null>();
  const [error, setError] = useState("");
  useEffect(() => {
    let current = true;
    void api("/api/library?kind=preview")
      .then((result) => {
        if (current) setData(result.preview);
      })
      .catch((e) => {
        if (current) setError(errorText(e));
      });
    return () => {
      current = false;
    };
  }, []);
  if (error)
    return (
      <p role="alert" className="error-text">
        {error}
      </p>
    );
  if (data === undefined)
    return (
      <Panel className="panel library-preview-empty">
        <p role="status">Loading import preview…</p>
      </Panel>
    );
  if (!data)
    return (
      <Panel className="panel library-preview-empty">
        <p>No Pages import preview has been staged on this device.</p>
      </Panel>
    );
  return (
    <div className="library-preview">
      <Panel className="panel">
        <Badge variant="light">Preview only</Badge>
        <h3>{data.rows.length} proposed historical sessions</h3>
        <p>
          These records are not in your library. A future import will keep the
          original Pages links, mark these as imported, and leave missing
          replay, code, and timing unknown.
        </p>
        <Group gap="sm">
          {data.sources.map((s) => (
            <a
              className="text-button"
              key={s.url}
              href={sourceUrl(s.url)}
              target="_blank"
              rel="noreferrer"
            >
              {s.title} <ArrowUpRight size={14} />
            </a>
          ))}
        </Group>
      </Panel>
      <div className="library-preview-grid">
        {data.rows.map((r) => (
          <Panel className="panel" key={r.key}>
            <span className="small text-muted">
              {kindNames[r.kind] ?? r.kind} · {r.date ?? "Date unknown"}
            </span>
            <h3>
              <CoachText inline>{r.title}</CoachText>
            </h3>
            <CoachText>{r.summary}</CoachText>
            {!r.available && (
              <p>Full source unavailable; needs review before importing.</p>
            )}
            {!!r.existingEvidence && (
              <p className="small">
                {r.existingEvidence} observations already in Cue2Code; reuse
                their evidence links.
              </p>
            )}
            <a
              className="text-button"
              href={sourceUrl(r.source)}
              target="_blank"
              rel="noreferrer"
            >
              Original Page <ArrowUpRight size={14} />
            </a>
          </Panel>
        ))}
      </div>
      <Panel className="panel">
        <h3>{data.fluency.length} linked fluency observations</h3>
        <p>
          These are evidence from existing sessions, not additional attempts.
        </p>
        {data.fluency.map((f, i) => (
          <details className="library-evidence" key={i}>
            <summary>
              <CoachText inline>{f.skill}</CoachText> ·{" "}
              <CoachText inline>{f.support}</CoachText>
            </summary>
            <CoachText>{f.observation}</CoachText>
            <a
              className="text-button"
              href={sourceUrl(f.source)}
              target="_blank"
              rel="noreferrer"
            >
              {f.title} <ArrowUpRight size={14} />
            </a>
          </details>
        ))}
      </Panel>
    </div>
  );
}

export function SavedSession({
  attempt: a,
  onUpdated,
  onBack,
  onContinue,
  readOnly = false,
}: {
  attempt: Attempt;
  onUpdated: (attempt: Attempt) => void;
  onBack: () => void;
  onContinue: () => void;
  readOnly?: boolean;
}) {
  const [seq, setSeq] = useState(a.lastSeq);
  const [selectedTimelineId, setSelectedTimelineId] = useState<string>();
  const [view, setView] = useState<"recording" | "judge" | "coaching">(
    "recording",
  );
  const reviewFlags = useAttemptReviewFlags(a.id, !readOnly);
  const timeline = useMemo(
    () => buildTimelineProjection(a, a.evaluations.at(-1), reviewFlags),
    [a, reviewFlags],
  );
  const selectedTimelineItem = useMemo(
    () => timeline.chronologicalItems.find((x) => x.id === selectedTimelineId),
    [timeline.chronologicalItems, selectedTimelineId],
  );
  const activeMs =
    a.endedAt === undefined
      ? undefined
      : Math.max(
          0,
          a.endedAt -
            a.createdAt -
            a.pauses.reduce(
              (total, p) =>
                total +
                Math.max(
                  0,
                  Math.min(p.end ?? a.endedAt!, a.endedAt!) - p.start,
                ),
              0,
            ),
        );
  const minutes =
    activeMs === undefined
      ? "Active time unavailable"
      : `${formatTimecode(activeMs, { floor: true })} active`;
  const next = a.followup?.next;
  const reflection = a.reflection?.messages ?? [];
  const focused = a.followup?.messages ?? [];
  const help = a.javaHelp?.filter((h) => h.deliveredAt) ?? [];
  return (
    <section className="library-record">
      <div className="section-heading">
        <Button className="text-button" onClick={onBack}>
          ← Back to library
        </Button>
        {!readOnly && (
          <Button className="button secondary" onClick={onContinue}>
            {a.phase === "complete"
              ? "Open review workspace"
              : "Continue review"}
          </Button>
        )}
        {readOnly && <Badge variant="light">Saved snapshot · read only</Badge>}
      </div>
      <h2>{a.problem.title}</h2>
      <p>
        {languageConfig(a.language).profileLabel} · {when(a.createdAt)} ·{" "}
        {minutes} · {a.demonstration ? "Test session" : "Recorded practice"}
      </p>
      <SectionSwitch
        aria-label="Saved session view"
        value={view}
        onChange={setView}
        data={[
          { value: "recording", label: "Recording" },
          { value: "judge", label: `Judge results (${a.jobs.length})` },
          { value: "coaching", label: "Coaching" },
        ]}
      />
      {view === "recording" && (
        <Panel className="panel">
          <h3>
            {seq === a.lastSeq
              ? a.sealed
                ? "Sealed independent solution"
                : "Latest saved solution"
              : "Replay snapshot"}
          </h3>
          {a.lastSeq > 0 && (
            <label className="library-range">
              Replay event {seq} / {a.lastSeq}
              <input
                type="range"
                min={0}
                max={a.lastSeq}
                value={seq}
                onChange={(e) => setSeq(Number(e.target.value))}
              />
            </label>
          )}
          <TimelineOverlayTrack
            projection={timeline}
            playheadPct={
              timeline.totalMs > 0
                ? (timeAtSequence(a, seq) / timeline.totalMs) * 100
                : a.lastSeq > 0
                  ? (seq / a.lastSeq) * 100
                  : 0
            }
            selectedId={selectedTimelineId}
            onSelect={(item) => {
              setSelectedTimelineId(item.id);
              setSeq(item.pauseSeq ?? item.endSeq);
            }}
          />
          {selectedTimelineItem && (
            <TimelineInspectorCard
              attempt={a}
              item={selectedTimelineItem}
              items={timeline.chronologicalItems}
              onSelectItem={(item) => {
                setSelectedTimelineId(item.id);
                setSeq(item.pauseSeq ?? item.endSeq);
              }}
              onJumpSeq={(targetSeq) =>
                setSeq(Math.max(0, Math.min(a.lastSeq, targetSeq)))
              }
              onClose={() => setSelectedTimelineId(undefined)}
            />
          )}
          <pre className="library-code">
            {seq === a.lastSeq ? a.source : replay(a, seq)}
          </pre>
          {readOnly ? (
            <details className="library-evidence">
              <summary>Work segments ({a.workSegments?.length ?? 0})</summary>
              {a.workSegments?.map((segment) => (
                <p key={segment.id}>
                  {segment.kind === "assessment"
                    ? `${when(segment.startedAt)} → ${segment.endedAt ? when(segment.endedAt) : "In progress at capture"}`
                    : `${segment.date} · ${segment.minutes ?? "Unspecified"} minutes · ${segment.note ?? ""}`}
                </p>
              ))}
            </details>
          ) : (
            <WorkSegmentLog attempt={a} onUpdated={onUpdated} />
          )}
          {!!a.annotations.length && (
            <details className="library-evidence">
              <summary>Recorded annotations ({a.annotations.length})</summary>
              {a.annotations.map((n) => (
                <p key={n.id}>
                  Event {n.seq}: {n.comment || n.judgement}
                </p>
              ))}
            </details>
          )}
        </Panel>
      )}
      {view === "judge" && (
        <Panel className="panel">
          {a.jobs.length ? (
            <JudgeResults jobs={a.jobs} problem={a.problem} />
          ) : (
            <p>No runs or submissions recorded.</p>
          )}
          {a.jobs.map((j, i) => (
            <details className="library-evidence" key={j.id}>
              <summary>
                {j.kind === "run" ? "Run" : "Submission"} {i + 1} ·{" "}
                {j.summary?.verdict ?? j.state} · event {j.seq} · exact code
              </summary>
              <pre className="library-code">{j.source}</pre>
            </details>
          ))}
        </Panel>
      )}
      {view === "coaching" && (
        <Panel className="panel library-transcript">
          {a.evaluations.length > 0 && (
            <>
              <h3>Saved feedback</h3>
              {a.evaluations.map((e, i) => (
                <details
                  className="library-evidence"
                  key={i}
                  open={i === a.evaluations.length - 1}
                >
                  <summary>
                    Review {i + 1} · {when(e.createdAt)}
                  </summary>
                  <CoachText sources={e.research?.sources}>
                    {e.summary}
                  </CoachText>
                  {[...e.strengths, ...e.gaps].map((f, n) => (
                    <p key={n}>
                      <strong>
                        <CoachText inline sources={e.research?.sources}>
                          {f.skill}
                        </CoachText>
                        :
                      </strong>{" "}
                      <CoachText inline sources={e.research?.sources}>
                        {f.observation}
                      </CoachText>
                    </p>
                  ))}
                  <ResearchSources research={e.research} />
                </details>
              ))}
            </>
          )}
          {a.reflection?.intake && (
            <>
              <h3>First reflection answers</h3>
              <p>
                Familiarity: {a.reflection.intake.familiarity} · Space:{" "}
                {a.reflection.intake.spaceComplexity} · Time:{" "}
                {a.reflection.intake.timeComplexity}
              </p>
            </>
          )}
          {reflection.length > 0 && <h3>Reflection conversation</h3>}
          {reflection.map((m) => (
            <div className="library-message" key={m.id}>
              <strong>{m.role === "user" ? "You" : "Cue"}</strong>{" "}
              <small>{when(m.createdAt)}</small>
              <CoachText sources={m.research?.sources}>{m.text}</CoachText>
              <ResearchSources research={m.research} />
            </div>
          ))}
          {a.followup && (
            <>
              <h3>Focused practice</h3>
              <div className="library-message">
                <strong>Your first response</strong>
                <CoachText>{a.followup.answer}</CoachText>
              </div>
              {a.followup.feedback && (
                <div className="library-message">
                  <strong>Initial feedback</strong>
                  <CoachText sources={a.followup.research?.sources}>
                    {a.followup.feedback}
                  </CoachText>
                  <ResearchSources research={a.followup.research} />
                </div>
              )}
              {focused.map((m) => (
                <div className="library-message" key={m.id}>
                  <strong>{m.role === "user" ? "You" : "Cue"}</strong>{" "}
                  <small>{when(m.createdAt)}</small>
                  <CoachText sources={m.research?.sources}>{m.text}</CoachText>
                  <ResearchSources research={m.research} />
                </div>
              ))}
              {a.followup.coachedCode !== undefined && (
                <details className="library-evidence">
                  <summary>Coached solution</summary>
                  <pre className="library-code">{a.followup.coachedCode}</pre>
                </details>
              )}
            </>
          )}
          {!!help.length && <h3>Cue lookups during the assessment</h3>}
          {help.map((h) => (
            <div className="library-message" key={h.id}>
              <strong>{h.question}</strong>
              <CoachText sources={h.research?.sources}>
                {h.answer ?? ""}
              </CoachText>
              <ResearchSources research={h.research} />
            </div>
          ))}
          {next && (
            <>
              <h3>
                Next practice:{" "}
                <CoachText inline sources={next.research?.sources}>
                  {next.title}
                </CoachText>
              </h3>
              <CoachText sources={next.research?.sources}>
                {next.reason}
              </CoachText>
              <ResearchSources research={next.research} />
            </>
          )}
          {!a.evaluations.length &&
            !a.reflection?.intake &&
            !reflection.length &&
            !a.followup &&
            !help.length && <p>No coaching or reflection recorded.</p>}
        </Panel>
      )}
    </section>
  );
}

function WorkSegmentLog({
  attempt,
  onUpdated,
}: {
  attempt: Attempt;
  onUpdated: (attempt: Attempt) => void;
}) {
  const segments = attempt.workSegments ?? [];
  const [day, setDay] = useState("");
  const [minutes, setMinutes] = useState("");
  const [note, setNote] = useState("");
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const request = useRef<{ key: string; id: string } | undefined>(undefined);
  return (
    <details className="library-evidence">
      <summary>Work segments ({segments.length})</summary>
      <ul>
        {segments.map((s) => (
          <li key={s.id}>
            {s.kind === "assessment" ? (
              <>
                Timed assessment · {when(s.startedAt)}
                {s.endedAt === null ? "" : " → " + when(s.endedAt)}
                {s.endReason === "pause" ? " · Paused" : ""}
              </>
            ) : (
              <>
                Logged continuation · {s.date} ·{" "}
                {s.minutes === undefined
                  ? "Time unrecorded"
                  : s.minutes + " min reported"}
                {s.note && <p>{s.note}</p>}
              </>
            )}
          </li>
        ))}
      </ul>
      {attempt.endedAt !== undefined && (
        <form
          className="library-filters"
          onSubmit={async (e) => {
            e.preventDefault();
            if (saving || !day) return;
            setSaving(true);
            setMessage("");
            const segment = {
              date: day,
              minutes: minutes ? Number(minutes) : undefined,
              note: note.trim() || undefined,
            };
            const key = JSON.stringify(segment);
            if (request.current?.key !== key)
              request.current = { key, id: crypto.randomUUID() };
            try {
              const result = await api("/api/attempts/" + attempt.id, {
                action: "record-continuation",
                segment: { ...segment, id: request.current.id },
              });
              onUpdated(result.attempt);
              request.current = undefined;
              setDay("");
              setMinutes("");
              setNote("");
              setMessage("Continuation saved.");
            } catch (error) {
              setMessage(errorText(error));
            } finally {
              setSaving(false);
            }
          }}
        >
          <TextInput
            type="date"
            label="Continuation date"
            required
            value={day}
            onChange={(e) => setDay(e.target.value)}
            disabled={saving}
          />
          <TextInput
            type="number"
            label="Minutes (optional)"
            min={1}
            max={1440}
            step={1}
            value={minutes}
            onChange={(e) => setMinutes(e.target.value)}
            disabled={saving}
          />
          <TextInput
            label="Note (optional)"
            maxLength={1000}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            disabled={saving}
          />
          <Button
            type="submit"
            className="button secondary"
            disabled={saving || !day}
          >
            Log continuation
          </Button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </details>
  );
}
