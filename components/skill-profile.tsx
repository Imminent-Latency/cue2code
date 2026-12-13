"use client";
import { useEffect, useMemo, useState } from "react";
import {
  MultiSelect,
  NumberInput,
  Progress as MantineProgress,
} from "@mantine/core";
import {
  ArrowRight,
  ChevronDown,
  Info,
  RefreshCw,
  ShieldCheck,
  Sliders,
} from "lucide-react";
import { Button, Panel } from "./ui";
import { useManagedToast } from "./overlay-toast";
import { DomainTridecagonChart } from "./domain-tridecagon";
import {
  RatingTrajectoryCard,
  RecallAttentionSection,
} from "./rating-trajectory";
import { api } from "@/lib/browser";
import {
  buildRecallQueue,
  type RatingTrajectoryPoint,
} from "@/lib/practice-metrics";
import {
  DOMAIN_LABELS,
  DOMAINS,
  type DirectorPreferences,
  type DomainId,
} from "@/lib/skill-ratings";

export type RatingsProfileDto = {
  revealed: boolean;
  prescribedCount: number;
  prescribedGradedCount: number;
  calibrationTarget: number;
  revealText: string;
  globalMu: number;
  globalSigma: number;
  consecutiveMisses: number;
  complexityCalibration: {
    time: {
      accurate: number;
      inaccurate: number;
      unsure: number;
      formatted: string;
    };
    space: {
      accurate: number;
      inaccurate: number;
      unsure: number;
      formatted: string;
    };
  };
  domains: Array<{
    id: DomainId;
    label: string;
    implDisplay: number;
    implLatent: number;
    implSigma: number;
    implProvisional: boolean;
    selDisplay: number;
    selLatent: number;
    selSigma: number;
    selProvisional: boolean;
    rusty: boolean;
    implAttempts: number;
    lastDay: number | null;
  }>;
  concepts: Array<{
    order: number;
    slug: string;
    label: string;
    domain: DomainId;
    domainLabel: string;
    minGlobalMu: number;
    state: "unseen" | "probed" | "coached" | "applied";
    stabilityDays: number;
    retrievability: number | null;
    reps: number;
    lapses: number;
    probeCount: number;
  }>;
  trajectory?: RatingTrajectoryPoint[];
  preferences: DirectorPreferences;
  onboarding: {
    startingTier: "foundations" | "interview-prep" | "experienced";
    welcomeDismissed: boolean;
    showWelcomePicker: boolean;
  };
  pendingJobCount: number;
  failedJobCount: number;
  failedJobs: Array<{ attemptId: string; title: string | null }>;
  gate: {
    allowed: boolean;
    reason?: "active-attempt" | "unsettled-checkin" | "active-coaching";
    blockingAttemptId?: string;
    title?: string;
    slug?: string;
    message?: string;
  };
  deferredReflections: Array<{
    attemptId: string;
    title: string;
    slug: string;
    createdAt: number;
  }>;
  catalogSync: {
    catalogCount: number;
    totalNum: number | null;
    nextSkip: number;
    lastCompletedAt: number | null;
    needsRefresh: boolean;
    consecutiveErrors: number;
    backoffUntil: number | null;
  };
};

export function TodayRatingCard({
  ratings,
  onRetryDrain,
  onOpenAttempt,
}: {
  ratings: RatingsProfileDto;
  onRetryDrain: () => Promise<void>;
  onOpenAttempt: (id: string) => void;
}) {
  const [retrying, setRetrying] = useState(false);
  const progressPct = Math.min(
    100,
    Math.round(
      (ratings.prescribedGradedCount / ratings.calibrationTarget) * 100,
    ),
  );
  const remaining = Math.max(0, ratings.calibrationTarget - ratings.prescribedGradedCount);
  const syncedText =
    ratings.catalogSync.totalNum && ratings.catalogSync.lastCompletedAt === null
      ? `Syncing catalog (${ratings.catalogSync.catalogCount}/${ratings.catalogSync.totalNum})`
      : ratings.catalogSync.catalogCount
        ? `${ratings.catalogSync.catalogCount} problems cached`
        : null;

  const failedSessions = ratings.failedJobs;
  useManagedToast(
    "skill-rating-retry",
    ratings.failedJobCount > 0
      ? {
          variant: "warning",
          role: "status",
          contentKey: `rating-retry:${failedSessions.map((job) => job.attemptId).join(",")}`,
          renderKey: JSON.stringify([retrying, failedSessions.map((job) => job.title)]),
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss rating retry notice",
          content: (
            <>
              <span>
                {ratings.failedJobCount} rating update
                {ratings.failedJobCount > 1 ? "s" : ""} couldn’t finish.{" "}
              </span>
              <button
                type="button"
                className="overlay-toast-link"
                disabled={retrying}
                onClick={async () => {
                  setRetrying(true);
                  try {
                    await onRetryDrain();
                  } finally {
                    setRetrying(false);
                  }
                }}
              >
                {retrying ? "Retrying…" : "Retry rating update"}
              </button>
              {failedSessions.length > 0 && (
                <details className="rating-retry-sessions">
                  <summary>Affected sessions</summary>
                  <ul>
                    {failedSessions.map(({ attemptId, title }) => (
                      <li key={attemptId}>
                        {title ? (
                          <button
                            type="button"
                            className="overlay-toast-link"
                            onClick={() => onOpenAttempt(attemptId)}
                          >
                            {title}
                          </button>
                        ) : (
                          <span>Session {attemptId}</span>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </>
          ),
        }
      : null,
  );

  return (
    <Panel className="panel rating-summary-card">
      <div className="section-heading">
        <div>
          <h3>
            {ratings.revealed
              ? "Skill rating"
              : `Rating calibration (${ratings.prescribedGradedCount} of ${ratings.calibrationTarget})`}
          </h3>
        </div>
        {syncedText && <span className="small text-muted">{syncedText}</span>}
      </div>
      {!ratings.revealed ? (
        <>
          <MantineProgress value={progressPct} size="sm" radius="xl" mb="xs" />
          <p className="small">
            {remaining
              ? `Complete ${remaining} more recommended timed ${remaining === 1 ? "session" : "sessions"} to see your skill ratings.`
              : "Your skill ratings will appear here when grading is complete."}
          </p>
        </>
      ) : (
        <div className="mini-stats">
          <div>
            {/* The rating reads once, as the readout: value ± uncertainty. */}
            <strong>{ratings.revealText}</strong>
            <span>Global rating</span>
          </div>
          <div>
            <strong>{ratings.complexityCalibration.time.formatted}</strong>
            <span>Time complexity accuracy</span>
          </div>
          <div>
            <strong>{ratings.complexityCalibration.space.formatted}</strong>
            <span>Space complexity accuracy</span>
          </div>
        </div>
      )}
      {ratings.deferredReflections.length > 0 && (
        <div className="deferred-reflections-list">
          <span className="stat-label">Pending reflections</span>
          {ratings.deferredReflections.map((item) => (
            <Button
              key={item.attemptId}
              className="text-button"
              onClick={() => onOpenAttempt(item.attemptId)}
            >
              Finish reflection: {item.title}
            </Button>
          ))}
        </div>
      )}
    </Panel>
  );
}

// One-line skill model summary for Progress › Overview; detail lives in Skills.
export function ProgressSkillSummary({
  ratings,
  onViewSkills,
}: {
  ratings: RatingsProfileDto;
  onViewSkills: () => void;
}) {
  const queue = useMemo(
    () => buildRecallQueue(ratings.concepts, ratings.domains),
    [ratings.concepts, ratings.domains],
  );
  const { time, space } = ratings.complexityCalibration;
  return (
    <Panel className="panel skill-summary">
      <div className="skill-summary-item">
        <span className="stat-label">Global skill</span>
        <strong>
          {ratings.revealed
            ? ratings.revealText
            : `Calibrating (${ratings.prescribedGradedCount}/${ratings.calibrationTarget})`}
        </strong>
      </div>
      <div className="skill-summary-item" title={time.formatted}>
        <span className="stat-label">Time complexity</span>
        <strong>
          {time.accurate} of {time.accurate + time.inaccurate}{" "}
          <span>accurate</span>
        </strong>
      </div>
      <div className="skill-summary-item" title={space.formatted}>
        <span className="stat-label">Space complexity</span>
        <strong>
          {space.accurate} of {space.accurate + space.inaccurate}{" "}
          <span>accurate</span>
        </strong>
      </div>
      <div className="skill-summary-item">
        <span className="stat-label">Recall queue</span>
        <strong className={queue.needsAttentionCount > 0 ? "is-warn" : ""}>
          {queue.needsAttentionCount > 0
            ? `${queue.needsAttentionCount} need attention`
            : "On track"}
        </strong>
      </div>
      <Button className="text-button skill-summary-link" onClick={onViewSkills}>
        View skills <ArrowRight size={14} />
      </Button>
      <p className="skill-summary-note">
        Early ratings swing and often dip as the model calibrates from 1000 and
        probes weaker domains.
      </p>
    </Panel>
  );
}

export function ProgressSkillProfile({
  ratings,
  view,
  onOpen,
  onRefresh,
  onError,
}: {
  ratings: RatingsProfileDto;
  /** Which Skills sub-view to render; omitted renders everything. */
  view?: "ratings" | "recall";
  onOpen?: (id: string) => void;
  onRefresh: () => Promise<void>;
  onError: (err: unknown) => void;
}) {
  const [focusDomains, setFocusDomains] = useState<string[]>(
    ratings.preferences.focusDomains,
  );
  const [mutedDomains, setMutedDomains] = useState<string[]>(
    ratings.preferences.mutedDomains,
  );
  const [maxMinutes, setMaxMinutes] = useState<number | string>(
    ratings.preferences.maxMinutes ?? "",
  );
  const [saving, setSaving] = useState(false);
  const [activeDomainId, setActiveDomainId] = useState<DomainId | null>(null);

  const prefsSig = `${ratings.preferences.focusDomains.join(",")}|${ratings.preferences.mutedDomains.join(",")}|${ratings.preferences.maxMinutes ?? ""}`;
  useEffect(() => {
    setFocusDomains(ratings.preferences.focusDomains);
    setMutedDomains(ratings.preferences.mutedDomains);
    setMaxMinutes(ratings.preferences.maxMinutes ?? "");
  }, [prefsSig]);

  const domainOptions = DOMAINS.map((id) => ({
    value: id,
    label: DOMAIN_LABELS[id],
  }));

  const savePrefs = async () => {
    setSaving(true);
    try {
      await api("/api/ratings", {
        action: "set-preferences",
        preferences: {
          focusDomains: focusDomains as DomainId[],
          mutedDomains: mutedDomains as DomainId[],
          ...(typeof maxMinutes === "number" && Number.isFinite(maxMinutes)
            ? { maxMinutes }
            : {}),
        },
      });
      await onRefresh();
    } catch (e) {
      onError(e);
    } finally {
      setSaving(false);
    }
  };

  const calibrationPct = Math.min(
    100,
    Math.round(
      (ratings.prescribedGradedCount / Math.max(1, ratings.calibrationTarget)) *
        100,
    ),
  );
  const complexity = (
    label: string,
    bucket: RatingsProfileDto["complexityCalibration"]["time"],
    note: string,
  ) => (
    <Panel className="panel rating-tile" title={bucket.formatted}>
      <span className="stat-label">{label}</span>
      <strong className="rating-tile-value">
        {bucket.accurate} of {bucket.accurate + bucket.inaccurate}
        <span className="rating-tile-unit">accurate</span>
      </strong>
      <p>
        {bucket.unsure} unsure · {note}
      </p>
    </Panel>
  );
  const conceptCounts = (["applied", "coached", "probed", "unseen"] as const)
    .map((state) => ({
      state,
      count: ratings.concepts.filter((c) => c.state === state).length,
    }))
    .filter((x) => x.count > 0);

  const showRatings = view !== "recall";
  const showRecall = view !== "ratings";
  const provisionalCount = ratings.domains.filter(
    (d) => d.implProvisional,
  ).length;

  return (
    <div className="skill-profile-section">
      {showRatings && (
        <>
          <div className="skills-ratings-top">
            <div className="rating-tiles">
              <Panel className="panel rating-tile">
                <span className="stat-label">Global skill</span>
                <strong
                  className={
                    ratings.revealed
                      ? "rating-tile-value"
                      : "rating-tile-value is-status"
                  }
                >
                  {ratings.revealed ? ratings.revealText : "Calibrating"}
                </strong>
                {!ratings.revealed && (
                  <MantineProgress
                    value={calibrationPct}
                    size="xs"
                    radius="xl"
                    className="rating-tile-progress"
                    aria-hidden
                  />
                )}
                <p>
                  {ratings.prescribedGradedCount} prescribed attempts graded
                </p>
              </Panel>
              {complexity(
                "Time complexity",
                ratings.complexityCalibration.time,
                "Separate from domain ratings",
              )}
              {complexity(
                "Space complexity",
                ratings.complexityCalibration.space,
                "Counts exclude unsure answers",
              )}
            </div>
            <RatingTrajectoryCard ratings={ratings} onOpen={onOpen} />
          </div>

          <div className="skills-domain-row">
            <DomainTridecagonChart
              ratings={ratings}
              activeDomainId={activeDomainId}
              onActiveDomainChange={setActiveDomainId}
            />

            <Panel className="panel domain-ratings-panel">
              <div className="section-heading">
                <h3>13 domain ratings</h3>
                {provisionalCount > 0 && (
                  <span>
                    {provisionalCount} of {ratings.domains.length} provisional
                  </span>
                )}
              </div>
              <div className="domain-ratings-table">
                <div className="domain-rating-row is-head" aria-hidden="true">
                  <span>Domain</span>
                  <span>Impl.</span>
                  <span>Select</span>
                </div>
                {ratings.domains.map((d) => (
                  <div
                    key={d.id}
                    className={`domain-rating-row${activeDomainId === d.id ? " is-highlighted" : ""}`}
                    onMouseEnter={() => setActiveDomainId(d.id)}
                    onMouseLeave={() => setActiveDomainId(null)}
                  >
                    <div className="domain-rating-name">
                      <strong title={d.label}>{d.label}</strong>
                      {d.rusty && <span className="pill warn">Rusty</span>}
                      {d.implProvisional && (
                        <small className="domain-rating-flag">
                          Provisional
                        </small>
                      )}
                    </div>
                    <span
                      className="domain-rating-value"
                      aria-label={`Implementation ${ratings.revealed ? d.implDisplay : "hidden"}, plus or minus ${d.implSigma}`}
                    >
                      <strong>{ratings.revealed ? d.implDisplay : "-"}</strong>{" "}
                      <small>±{d.implSigma}</small>
                    </span>
                    <span
                      className="domain-rating-value"
                      aria-label={`Selection ${ratings.revealed ? d.selDisplay : "hidden"}, plus or minus ${d.selSigma}`}
                    >
                      <strong>{ratings.revealed ? d.selDisplay : "-"}</strong>{" "}
                      <small>±{d.selSigma}</small>
                    </span>
                  </div>
                ))}
              </div>
            </Panel>
          </div>

          <Panel className="panel director-prefs-panel">
            <div className="section-heading">
              <h3>
                <Sliders size={16} /> Practice focus &amp; time cap
              </h3>
              <Button
                className="button secondary compact"
                disabled={saving}
                onClick={() => void savePrefs()}
              >
                {saving ? "Saving preferences…" : "Save curriculum preferences"}
              </Button>
            </div>
            <div className="director-prefs-grid">
              <MultiSelect
                label="Focus domains (up to 3)"
                description="The first Growth slot favours these domains."
                placeholder={
                  focusDomains.length ? undefined : "No focus domains"
                }
                data={domainOptions}
                value={focusDomains}
                onChange={(vals) => setFocusDomains(vals.slice(0, 3))}
                maxValues={3}
                clearable
              />
              <MultiSelect
                label="Muted domains"
                description="Keep at least 4 Easy-backed domains active."
                placeholder={
                  mutedDomains.length ? undefined : "No muted domains"
                }
                data={domainOptions}
                value={mutedDomains}
                onChange={setMutedDomains}
                clearable
              />
              <NumberInput
                label="Max session minutes (10–45)"
                description="Filters problem difficulty to fit your clock."
                min={10}
                max={45}
                value={maxMinutes}
                onChange={setMaxMinutes}
                placeholder="No cap"
                allowDecimal={false}
              />
            </div>
          </Panel>

          <details className="ratings-about">
            <summary>
              <Info size={16} aria-hidden="true" />
              About these ratings
            </summary>
            <ul>
              <li>
                <strong>Neutral 1000 ± 220 start:</strong> Every learner begins at
                the same prior, and untouched domains inherit your global
                rating. Early sessions can pull global or domain scores down as
                the model calibrates to your true baseline and uncovers weaker
                areas.
              </li>
              <li>
                <strong>±σ uncertainty &amp; Provisional:</strong> Wide ±σ bands
                mean larger early swings. Domains stay marked{" "}
                <em>Provisional</em> while σ &gt; 80 (roughly your first 6–10
                attempts in that domain) and settle as ±σ narrows.
              </li>
              <li>
                <strong>Targeted challenge, not XP:</strong> Prescribed Growth,
                Consolidation, Probe, and Stretch sessions aim near the edge of
                your current level (~40–60% expected score), so misses and
                short-term dips are normal parts of calibration.
              </li>
              <li>
                <strong>Rusty domains &amp; recall:</strong> After 21 idle days
                a domain&apos;s displayed score takes a temporary rust deduction
                (marked <em>Rusty</em> at 45+ days) that clears once you
                practice it again. Self-picked problems stay practice-only and do
                not move ratings.
              </li>
            </ul>
          </details>
        </>
      )}

      {showRecall && (
        <Panel className="panel concept-panel">
          <RecallAttentionSection ratings={ratings} />
          <details className="concept-details">
            <summary>
              <h3>
                <ShieldCheck size={16} /> Track B Concept Retention (24
                Concepts)
              </h3>
              <span className="concept-summary-counts">
                {conceptCounts.map((x) => `${x.count} ${x.state}`).join(" · ")}
                {" · "}Stability in days
              </span>
              <ChevronDown size={16} className="concept-summary-chevron" />
            </summary>
            <div className="concept-stability-grid">
              {ratings.concepts.map((c) => (
                <div key={c.slug} className="concept-card-mini">
                  <div className="concept-card-head">
                    <strong>{c.label}</strong>
                    <span className="pill">{c.state}</span>
                  </div>
                  <small>
                    {c.domainLabel} · Stability: {c.stabilityDays}d
                    {c.retrievability !== null
                      ? ` · Recall ${Math.round(c.retrievability * 100)}%`
                      : ""}
                  </small>
                </div>
              ))}
            </div>
          </details>
        </Panel>
      )}
    </div>
  );
}
