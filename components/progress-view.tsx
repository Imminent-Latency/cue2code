"use client";
import { useState, type ReactNode } from "react";
import { SegmentedControl } from "@mantine/core";
import {
  LoadingRows,
  PageHeader,
  PageTabPanel,
  PageTabs,
  Panel,
  SectionSwitch,
  StatTile,
} from "./ui";
import { ArrowUpRight, ChevronDown, Target } from "lucide-react";
import {
  ProgressSkillProfile,
  ProgressSkillSummary,
  type RatingsProfileDto,
} from "./skill-profile";
import PracticeHeatmap from "./practice-heatmap";
import { SessionInsightsGrid } from "./session-insights";
import PracticeLibrary, { type SessionOutcome } from "./practice-library";
import CoachText from "./coach-text";
import {
  buildPracticeHeatmap,
  type PracticeInsightsDto,
} from "@/lib/practice-metrics";
import {
  countAnsweredReflectionChains,
  groupAttemptChains,
} from "@/lib/revisit-chain";
import type { AttemptSummary } from "@/lib/types";

// "evidence" is kept as a valid value for deep links; it now opens
// Skills › Evidence instead of a separate tab.
export type ProgressTab =
  "overview" | "skills" | "sessions" | "evidence" | "earlier";
export const PROGRESS_TAB_LABELS: Record<ProgressTab, string> = {
  overview: "Overview",
  skills: "Skills",
  sessions: "Sessions",
  evidence: "Skill evidence",
  earlier: "Earlier practice",
};
type SkillsView = "ratings" | "recall" | "evidence";
export const SKILLS_VIEW_INTRO: Record<SkillsView, string> = {
  ratings:
    "Don't be discouraged by early dips—ratings start at a neutral 1000 baseline and often drop while calibrating and finding weaker domains.",
  recall:
    "Recall naturally dips between sessions so concepts resurface before you forget them.",
  evidence: "Observations, not mastery scores.",
};
const EVIDENCE_BATCH = 8;

const date = (ms: number) =>
  new Date(ms).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
  });

export type ProgressViewProps = {
  state: any;
  tab: ProgressTab;
  loadError?: ReactNode;
  onTabChange: (tab: ProgressTab) => void;
  onOpen: (id: string) => void;
  onRefresh: () => Promise<unknown>;
  onError: (err: unknown) => void;
};

export const evidenceText = (s: any) =>
  !s.hasResponse && s.reflectionStatus === "ready"
    ? "Understanding explained during reflection"
    : s.understanding?.status === "sufficient"
      ? s.understanding.support === "independent"
        ? "Understanding demonstrated in the first response"
        : s.understanding.support === "coached"
          ? "Understanding demonstrated during coaching"
          : "Session understanding demonstrated; independent recall unassessed"
      : s.learningExit?.reason === "skipped"
        ? "Coaching skipped; understanding not checked"
        : s.learningExit?.reason === "manual"
          ? (() => {
              const covered =
                s.reflectionCoveredChecks ?? s.reflectionExplainedChecks ?? 0;
              return !s.hasResponse && covered > 0
                ? `Finished reflection early; ${covered} of 3 topics covered`
                : "Moved on manually; understanding check unfinished";
            })()
          : s.outcome === "independent"
            ? "Demonstrated on the first response"
            : s.outcome === "partial"
              ? "Partially demonstrated; coaching followed"
              : s.outcome === "unassessed"
                ? "Independent recall is not yet assessed"
                : "Needs another focused practice opportunity";

export default function ProgressView({
  state,
  tab,
  loadError,
  onTabChange,
  onOpen,
  onRefresh,
  onError,
}: ProgressViewProps) {
  const attempts: AttemptSummary[] = state?.attempts ?? [];
  const insights = state?.insights as PracticeInsightsDto | undefined;
  const timedOutAttemptIds = new Set(insights?.pacing.timedOutAttemptIds);
  const [sessionOutcome, setSessionOutcome] = useState<SessionOutcome>("all");
  const real = attempts.filter((a) => !a.demonstration);
  const realChains = groupAttemptChains(real);
  const acceptedChains = realChains.filter((c) => c.acceptedInChain);
  const days = buildPracticeHeatmap(real, state?.serverTime).totalActiveDays;
  const followups: any[] = state?.followups ?? [];
  const answeredReflections = countAnsweredReflectionChains(followups, attempts);
  const ratings = state?.ratings as RatingsProfileDto | undefined;
  const activeProfileId: string = state?.profiles?.activeProfileId ?? "default";
  const activeProfileName: string | undefined = state?.profiles?.profiles?.find(
    (p: { id: string; name: string }) => p.id === activeProfileId,
  )?.name;
  // Skills sub-view survives tab switches while Progress stays mounted.
  const [skillsView, setSkillsView] = useState<SkillsView>(
    tab === "evidence" ? "evidence" : "ratings",
  );
  const pageTab: ProgressTab = tab === "evidence" ? "skills" : tab;
  const view: SkillsView = tab === "evidence" ? "evidence" : skillsView;
  const [showAllEvidence, setShowAllEvidence] = useState(false);
  const visibleEvidence = showAllEvidence
    ? followups
    : followups.slice(0, EVIDENCE_BATCH);
  const refresh = async () => {
    await onRefresh();
  };
  return (
    <div className="page-content">
      <PageHeader title="Progress" />
      <PageTabs
        aria-label="Progress sections"
        value={pageTab}
        onChange={onTabChange}
        tabs={[
          { value: "overview", label: PROGRESS_TAB_LABELS.overview },
          { value: "skills", label: PROGRESS_TAB_LABELS.skills },
          {
            value: "sessions",
            label: PROGRESS_TAB_LABELS.sessions,
            count: state ? attempts.length : null,
          },
          {
            value: "earlier",
            label: PROGRESS_TAB_LABELS.earlier,
            count: state ? state.importedHistory?.length ?? 0 : null,
          },
        ]}
      >
        {!state && (
          <PageTabPanel value={pageTab}>
            {loadError ?? (
              <>
                {pageTab === "overview" && (
                  <div className="stats-grid" aria-busy="true">
                    {["Assessments", "Accepted", "Days practiced", "Reflections"].map((label) => (
                      <StatTile
                        key={label}
                        asCard
                        label={label}
                        value={<strong><span className="loading-shape" /></strong>}
                      />
                    ))}
                  </div>
                )}
                {pageTab === "overview" ? (
                  <Panel className="panel practice-heatmap-panel" aria-busy="true">
                    <div className="heatmap-header"><h3>Practice activity</h3></div>
                    <div className="loading-shape activity-placeholder" aria-hidden="true" />
                  </Panel>
                ) : <LoadingRows label="Loading progress" />}
              </>
            )}
          </PageTabPanel>
        )}
        {state && <PageTabPanel value="overview">
          <div className="stats-grid">
            <StatTile asCard label="Assessments" value={realChains.length} />
            <StatTile asCard label="Accepted" value={acceptedChains.length} />
            <StatTile asCard label="Days practiced" value={days} />
            <StatTile
              asCard
              label="Reflections"
              value={answeredReflections}
            />
          </div>
          <PracticeHeatmap
            attempts={attempts}
            now={state?.serverTime}
            onOpen={onOpen}
          />
          {insights && (
            <SessionInsightsGrid
              insights={insights}
              onViewTimedOut={() => {
                setSessionOutcome("timed-out");
                onTabChange("sessions");
              }}
            />
          )}
          {ratings && (
            <ProgressSkillSummary
              ratings={ratings}
              onViewSkills={() => onTabChange("skills")}
            />
          )}
        </PageTabPanel>}
        {state && <PageTabPanel value="skills">
          <div className="progress-skills-toolbar">
            <SectionSwitch
              aria-label="Skills view"
              value={view}
              onChange={(next) => {
                setSkillsView(next);
                if (tab === "evidence") onTabChange("skills");
              }}
              data={[
                { value: "ratings", label: "Ratings" },
                { value: "recall", label: "Recall & retention" },
                {
                  value: "evidence",
                  label: `Evidence (${followups.length})`,
                },
              ]}
            />
            <p className="progress-intro">{SKILLS_VIEW_INTRO[view]}</p>
          </div>
          {view !== "evidence" &&
            (ratings ? (
              <ProgressSkillProfile
                ratings={ratings}
                view={view}
                onOpen={onOpen}
                onRefresh={refresh}
                onError={onError}
              />
            ) : (
              <Panel className="panel empty-skill">
                <Target size={20} />
                <p>Skill ratings are not available for this profile yet.</p>
              </Panel>
            ))}
          {view === "evidence" &&
            (followups.length ? (
              <Panel className="panel evidence-list">
                {visibleEvidence.map((s: any, i: number) => (
                  <div className="evidence-row" key={i}>
                    <div className="evidence-row-main">
                      <h3>
                        <CoachText inline>{s.skill}</CoachText>
                      </h3>
                      <p>{evidenceText(s)}</p>
                    </div>
                    <span className="pill mint">
                      {s.hasResponse ? "Focused recall" : "Session record"}
                    </span>
                    <small>{date(s.date)} · One observation</small>
                  </div>
                ))}
                {followups.length > EVIDENCE_BATCH && (
                  <button
                    type="button"
                    className="earlier-show-all"
                    onClick={() => setShowAllEvidence((v) => !v)}
                  >
                    {showAllEvidence
                      ? "Show fewer"
                      : `Show all ${followups.length} (${followups.length - EVIDENCE_BATCH} more)`}
                  </button>
                )}
              </Panel>
            ) : (
              <Panel className="panel empty-skill">
                <Target size={20} />
                <p>
                  Complete a focused follow-up to start building evidence of
                  recall. Historical coaching notes will stay separate from
                  newly observed performance.
                </p>
              </Panel>
            ))}
        </PageTabPanel>}
        {state && <PageTabPanel value="sessions">
          <PracticeLibrary
            key={`${activeProfileId}:${Boolean(state?.sandboxMode)}`}
            profileName={activeProfileName}
            attempts={attempts}
            outcome={sessionOutcome}
            onOutcomeChange={setSessionOutcome}
            timedOutAttemptIds={timedOutAttemptIds}
            sandboxMode={Boolean(state?.sandboxMode)}
            onOpen={onOpen}
          />
        </PageTabPanel>}
        {state && <PageTabPanel value="earlier">
          <EarlierPractice items={state?.importedHistory ?? []} />
        </PageTabPanel>}
      </PageTabs>
    </div>
  );
}

const FIRST_BATCH = 8;
// Plain-text preview for the clamped row; the expanded view renders Markdown.
const plain = (text: string) =>
  text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^#{1,6}\s+/gm, "")
    .replace(/[*_`~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
const kindLabel = (provenance: string) => {
  const label = provenance.replace(/^Imported\s+/i, "");
  return label.charAt(0).toUpperCase() + label.slice(1);
};

function EarlierPractice({ items }: { items: any[] }) {
  const [kind, setKind] = useState("all");
  const [showAll, setShowAll] = useState(false);
  const [expanded, setExpanded] = useState<Set<string>>(() => new Set());
  const kinds = [...new Set(items.map((s) => String(s.provenance)))];
  const filtered =
    kind === "all" ? items : items.filter((s) => s.provenance === kind);
  const visible = showAll ? filtered : filtered.slice(0, FIRST_BATCH);
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  return (
    <>
      <div className="earlier-toolbar">
        <p className="progress-intro">
          A starting point from your earlier practice · Imported, not new
          assessments.
        </p>
        {kinds.length > 1 && (
          <SegmentedControl
            className="earlier-filter"
            size="xs"
            aria-label="Filter earlier practice"
            value={kind}
            onChange={setKind}
            data={[
              { value: "all", label: `All ${items.length}` },
              ...kinds.map((k) => ({
                value: k,
                label: `${kindLabel(k)} ${items.filter((s) => s.provenance === k).length}`,
              })),
            ]}
          />
        )}
      </div>
      {items.length ? (
        <Panel className="panel earlier-list">
          {visible.map((s) => {
            const open = expanded.has(s.id);
            const bodyId = `earlier-${String(s.id).replace(/[^a-zA-Z0-9_-]/g, "-")}`;
            return (
              <article
                className={open ? "earlier-row open" : "earlier-row"}
                key={s.id}
              >
                <div className="earlier-row-head">
                  <h3>
                    <CoachText inline>{s.skill}</CoachText>
                  </h3>
                  <span className="earlier-row-meta">
                    {s.date ?? "Date unknown"}
                    {s.profile ? ` · ${s.profile}` : ""}
                  </span>
                </div>
                {open ? (
                  <div className="earlier-row-body" id={bodyId}>
                    <CoachText>{s.observation}</CoachText>
                    <CoachText className="earlier-row-support">
                      {s.support}
                    </CoachText>
                  </div>
                ) : (
                  <p className="earlier-row-preview">{plain(s.observation)}</p>
                )}
                <div className="earlier-row-foot">
                  <span className="pill">{kindLabel(s.provenance)}</span>
                  <button
                    type="button"
                    className="earlier-row-toggle"
                    aria-expanded={open}
                    aria-controls={open ? bodyId : undefined}
                    onClick={() => toggle(s.id)}
                  >
                    {open ? "Show less" : "Show details"}
                    <ChevronDown size={14} />
                  </button>
                  <a
                    className="earlier-row-source"
                    href={s.source}
                    target="_blank"
                    rel="noreferrer"
                  >
                    Source notes <ArrowUpRight size={14} />
                  </a>
                </div>
              </article>
            );
          })}
          {filtered.length > FIRST_BATCH && (
            <button
              type="button"
              className="earlier-show-all"
              onClick={() => setShowAll((v) => !v)}
            >
              {showAll
                ? "Show fewer"
                : `Show all ${filtered.length} (${filtered.length - FIRST_BATCH} more)`}
            </button>
          )}
        </Panel>
      ) : (
        <Panel className="panel empty-skill">
          <Target size={20} />
          <p>No earlier practice has been imported on this device.</p>
        </Panel>
      )}
    </>
  );
}
