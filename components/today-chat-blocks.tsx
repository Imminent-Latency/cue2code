"use client";
import { useMemo, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  Check,
  Code2,
  Eye,
  RefreshCw,
  SlidersHorizontal,
  Timer,
  X,
} from "lucide-react";
import { Progress as MantineProgress } from "@mantine/core";
import { Button } from "./ui";
import CoachText from "./coach-text";
import CueThinkingActivity from "./cue-thinking";
import { AiFeedbackPrompt } from "./feedback";
import type { useProblemPrescription } from "./problem-prescription";
import type { RatingsProfileDto } from "./skill-profile";
import { api } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import { buildRecallQueue } from "@/lib/practice-metrics";
import type { Prescription } from "@/lib/prescription-types";
import {
  DOMAIN_LABELS,
  type DomainId,
  type PrescriptionIntent,
  type PrescriptionOverrideInput,
} from "@/lib/skill-ratings";
import type {
  TodayChallengeSnapshot,
  TodayChatBlock,
  TodayQuickAction,
  TodayRatingSnapshotFocus,
} from "@/lib/today-chat-types";

const SLOT_KIND_LABELS: Record<PrescriptionIntent["slotKind"], string> = {
  onboarding: "Baseline calibration",
  breadth: "Breadth",
  growth: "Growth",
  consolidation: "Consolidation",
  "concept-probe": "Concept check",
  "easy-reinforcement": "Fluency reinforcement",
  stretch: "Stretch",
};

function emptyEvidenceMessage(intent?: Prescription["intent"]) {
  if (intent?.slotKind === "breadth") {
    return "Exploring a new or lightly practiced domain to widen your skill profile.";
  }
  if (!intent || intent.slotKind === "onboarding") {
    return "Calibrating your ratings with a clean independent challenge.";
  }
  return "Selected from your skill trajectory without tying it to an unrelated past session.";
}

export type RecentAttemptItem = {
  id: string;
  title: string;
  difficulty: string;
  verdict?: string | null;
  createdAt: number;
};

export function TodayChallengeBlock({
  isLive,
  snapshot,
  controller,
  language,
  continuation,
  gate,
  ready,
  bridgeConnection,
  agentSignedIn,
  disabled,
  tourTarget = false,
  onOpen,
  onChoose,
  onOpenDemo,
  onConnect,
  onBridgeAction,
}: {
  isLive: boolean;
  snapshot?: TodayChallengeSnapshot;
  controller: ReturnType<typeof useProblemPrescription>;
  language: LanguageId;
  continuation?: {
    title: string;
    reason: string;
    basedOn: string;
    gateReason?: string;
  } | null;
  gate?: RatingsProfileDto["gate"];
  ready: boolean;
  bridgeConnection?: BridgeConnection;
  agentSignedIn?: boolean;
  disabled: boolean;
  tourTarget?: boolean;
  onOpen: (id: string) => void;
  onChoose: (
    slug: string,
    minutes: number,
    prescription?: Prescription,
  ) => void;
  onOpenDemo: () => void;
  onConnect: () => void;
  onBridgeAction?: () => void;
}) {
  const [spoilerRevealedId, setSpoilerRevealedId] = useState<string | null>(null);
  const { status, setStatus, error, busy, start } = controller;

  if (!isLive) {
    return (
      <div className="today-chat-card today-chat-card-archived">
        <div className="today-chat-card-row">
          <div className="today-chat-card-meta">
            <strong>{snapshot?.title ?? "Earlier challenge recommendation"}</strong>
            {snapshot && (
              <span className="small text-muted">
                {snapshot.difficulty} · {snapshot.minutes} min
              </span>
            )}
          </div>
          <span className="pill">Superseded below</span>
        </div>
      </div>
    );
  }

  const p = status.prescription;
  const cfg = languageConfig(p?.language ?? language);
  const loading = busy && !continuation;
  if (loading) {
    const activeStep = status.job?.steps?.findLast((s) => s.state === "running");
    const headline =
      activeStep?.label ??
      status.job?.stage ??
      `Finding a ${cfg.shortLabel} challenge for you`;
    return (
      <CueThinkingActivity
        label={headline}
        startedAt={status.job?.startedAt}
        steps={status.job?.steps}
        active
        tourTarget={tourTarget}
        reportRegion="prescription"
        reportLabel="Choosing today's problem"
        ariaLabel={`Cue is choosing your next ${cfg.shortLabel} challenge`}
      />
    );
  }
  const isSelectionTarget = p?.intent?.targetFacet === "selection";
  const spoilerUnlocked =
    !isSelectionTarget ||
    Boolean(p?.selectionSpoilerRevealed) ||
    spoilerRevealedId === p?.id;
  const needsLeetCodeLogin =
    !ready &&
    agentSignedIn !== false &&
    (bridgeConnection?.kind === "signed-out" ||
      bridgeConnection?.kind === "verification-required");
  const disconnected =
    bridgeConnection &&
    !bridgeConnection.isSignedIn &&
    bridgeConnection.kind !== "checking";
  const offerDemo = disconnected && !p;

  const revealSpoiler = async () => {
    if (!p) return;
    setSpoilerRevealedId(p.id);
    setStatus((curr) =>
      curr.prescription?.id === p.id
        ? {
            ...curr,
            prescription: {
              ...curr.prescription,
              selectionSpoilerRevealed: true,
            },
          }
        : curr,
    );
    await api("/api/prescription", {
      action: "reveal-spoiler",
      prescriptionId: p.id,
    }).catch(() => {});
  };

  return (
    <div
      className="today-chat-card today-chat-challenge-card"
      {...(tourTarget ? { "data-tour": "today-challenge" } : {})}
      data-report-region={p ? "prescription" : undefined}
      data-report-label={p ? `Recommendation: ${p.title}` : "Today's problem"}
      data-report-prescription-id={p?.id}
      data-report-trace-id={p?.traceId}
    >
      <div className="today-chat-card-topline">
        <span className="today-chat-card-kicker">
          {continuation
            ? gate?.reason === "unsettled-checkin"
              ? "Check-in required"
              : "In progress"
            : p?.kind === "revisit"
              ? "Revisit challenge"
              : "Today's challenge"}
        </span>
        {!continuation && p && (
          <div className="today-chat-card-badges">
            <span>
              <Code2 size={14} /> {cfg.shortLabel} · {p.difficulty}
            </span>
            <span>
              <Timer size={14} /> {p.minutes} min
            </span>
          </div>
        )}
      </div>

      <h3>{continuation?.title ?? (p?.title ?? "Next problem")}</h3>

      {!continuation && p?.reason ? (
        <CoachText className="today-chat-card-body">{p.reason}</CoachText>
      ) : (
        <p className="today-chat-card-body">
          {continuation?.reason ??
            `Choose a timed ${cfg.shortLabel} problem from LeetCode.`}
        </p>
      )}

      {!continuation && p?.overrideWarning && (
        <p className="prescription-warning">{p.overrideWarning}</p>
      )}

      {!continuation && p && (
        <>
          {spoilerUnlocked ? (
            <details className="prescription-evidence">
              <summary>Why this problem?</summary>
              {p.intent && (
                <p>
                  <strong>{SLOT_KIND_LABELS[p.intent.slotKind]}</strong> ·{" "}
                  {DOMAIN_LABELS[p.intent.targetDomain]} ·{" "}
                  {p.intent.targetFacet === "selection"
                    ? "Pattern selection"
                    : "Implementation"}
                </p>
              )}
              {p.evidence.map((e) => (
                <div key={e.id} className="prescription-observation">
                  <div className="prescription-observation-head">
                    <strong>{e.skill}</strong>
                    {e.source && (
                      <span className="prescription-observation-source">
                        {e.attemptId
                          ? `From past session: ${e.source}`
                          : `From ${e.source}`}
                      </span>
                    )}
                  </div>
                  <CoachText>{e.observation}</CoachText>
                  <p className="small">{e.support}</p>
                  {e.correction && <p>Your correction: {e.correction}</p>}
                  {e.url && /^https?:\/\//.test(e.url) ? (
                    <a href={e.url} target="_blank" rel="noreferrer">
                      Open source · {e.source}
                    </a>
                  ) : e.attemptId ? (
                    <Button
                      className="text-button"
                      onClick={() => onOpen(e.attemptId!)}
                    >
                      {e.source
                        ? `View recorded attempt · ${e.source}`
                        : "View recorded attempt"}
                    </Button>
                  ) : null}
                </div>
              ))}
              {!p.evidence.length && <p>{emptyEvidenceMessage(p.intent)}</p>}
            </details>
          ) : (
            <div className="prescription-spoiler-gate">
              <span className="prescription-spoiler-text">
                Pattern selection challenge: target domain stays hidden until you solve or reveal.
              </span>
              <Button
                className="text-button"
                onClick={() => void revealSpoiler()}
              >
                <Eye size={14} /> Reveal why this was chosen
              </Button>
            </div>
          )}
          <AiFeedbackPrompt
            variant="inline"
            prompt="How is this recommendation?"
            target={{ kind: "prescription", prescriptionId: p.id }}
          />
        </>
      )}

      {!continuation && error && (
        <p role="alert" className="prescription-error">
          {error}
        </p>
      )}

      <div className="today-chat-card-footer">
        {continuation ? (
          <Button
            className="button primary"
            disabled={disabled}
            onClick={() => onOpen(continuation.basedOn)}
          >
            {gate?.reason === "unsettled-checkin"
              ? "Finish your quick check-in"
              : "Continue your session"}{" "}
            <ArrowRight size={14} />
          </Button>
        ) : p && bridgeConnection?.isSignedIn ? (
          <Button
            className="button primary"
            disabled={disabled}
            onClick={() =>
              onChoose(p.slug, p.minutes, {
                ...p,
                selectionSpoilerRevealed: Boolean(
                  p.selectionSpoilerRevealed || spoilerRevealedId === p.id,
                ),
              })
            }
          >
            Prepare session <ArrowRight size={14} />
          </Button>
        ) : (
          <Button
            className="button primary"
            disabled={disabled}
            onClick={() =>
              ready
                ? void start()
                : needsLeetCodeLogin && onBridgeAction
                  ? onBridgeAction()
                  : onConnect()
            }
          >
            {ready
              ? "Choose my next problem"
              : needsLeetCodeLogin
                ? bridgeConnection?.actionLabel
                : bridgeConnection?.isSignedIn
                  ? "Open AI settings"
                  : "Set up Cue2Code Bridge"}{" "}
            {needsLeetCodeLogin ? (
              <ArrowUpRight size={14} />
            ) : (
              <ArrowRight size={14} />
            )}
          </Button>
        )}

        {!continuation && (
          <div className="today-chat-card-secondary">
            {offerDemo && (
              <Button className="button secondary" disabled={disabled} onClick={onOpenDemo}>
                Try demo exercise
              </Button>
            )}
            {p && (
              <Button
                className="text-button"
                disabled={disabled || !ready}
                onClick={() => void start(true)}
              >
                <RefreshCw size={14} /> Choose another
              </Button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export function TodaySetupBlockerBlock({
  bridgeConnection,
  agentSignedIn,
  disabled,
  tourTarget = false,
  onOpenDemo,
  onConnect,
  onBridgeAction,
}: {
  bridgeConnection?: BridgeConnection;
  agentSignedIn?: boolean;
  disabled: boolean;
  tourTarget?: boolean;
  onOpenDemo: () => void;
  onConnect: () => void;
  onBridgeAction?: () => void;
}) {
  const needsLeetCodeLogin =
    agentSignedIn !== false &&
    (bridgeConnection?.kind === "signed-out" ||
      bridgeConnection?.kind === "verification-required");
  const primaryLabel = needsLeetCodeLogin
    ? bridgeConnection?.actionLabel || "Sign in to LeetCode"
    : bridgeConnection?.isSignedIn
      ? "Open AI settings"
      : "Set up Cue2Code Bridge";
  const detail =
    bridgeConnection?.kind === "checking"
      ? "Checking your LeetCode browser connection…"
      : bridgeConnection?.kind === "extension-missing"
        ? "Connect Cue2Code Bridge to prescribe timed LeetCode problems, or run the built-in demo."
        : bridgeConnection?.kind === "signed-out"
          ? "Sign in to LeetCode for prescribed challenges, or try the demo right away."
          : bridgeConnection?.isSignedIn
            ? "Connect an AI provider in Settings → AI to start problem search and chat with Cue."
            : "Finish your connection setup to load today's LeetCode problem.";

  return (
    <div
      className="today-chat-card today-chat-setup-card"
      {...(tourTarget ? { "data-tour": "today-challenge" } : {})}
    >
      <div className="today-chat-card-topline">
        <span className="today-chat-card-kicker">Connection setup</span>
      </div>
      <h3>Finish setup or try the demo</h3>
      <p className="today-chat-card-body">{detail}</p>
      <div className="today-chat-card-footer">
        <Button
          className="button primary"
          disabled={disabled}
          onClick={() =>
            needsLeetCodeLogin && onBridgeAction ? onBridgeAction() : onConnect()
          }
        >
          {primaryLabel}{" "}
          {needsLeetCodeLogin ? <ArrowUpRight size={14} /> : <ArrowRight size={14} />}
        </Button>
        <div className="today-chat-card-secondary">
          <Button className="button secondary" disabled={disabled} onClick={onOpenDemo}>
            Try demo exercise
          </Button>
        </div>
      </div>
    </div>
  );
}

export function TodayRatingSnapshotBlock({
  focus,
  highlightDomains,
  ratings,
  completedCount,
  answeredReflections,
  recentAttempts,
  disabled,
  onOverride,
  onOpen,
  onViewProgress,
  onRetryDrain,
}: {
  focus: TodayRatingSnapshotFocus;
  highlightDomains?: DomainId[];
  ratings?: RatingsProfileDto;
  completedCount: number;
  answeredReflections: number;
  recentAttempts: RecentAttemptItem[];
  disabled: boolean;
  onOverride: (override: PrescriptionOverrideInput) => Promise<void>;
  onOpen: (id: string) => void;
  onViewProgress: () => void;
  onRetryDrain: () => Promise<void>;
}) {
  const recallQueue = useMemo(
    () => (ratings ? buildRecallQueue(ratings.concepts, ratings.domains) : null),
    [ratings],
  );

  if (!ratings) {
    return (
      <div className="today-chat-card today-chat-rating-card">
        <div className="today-chat-card-topline">
          <span className="today-chat-card-kicker">Skill &amp; progress</span>
        </div>
        <div className="today-chat-stat-row">
          <div>
            <strong>{completedCount}</strong>
            <span>assessments finished</span>
          </div>
          <div>
            <strong>{answeredReflections}</strong>
            <span>reflections answered</span>
          </div>
        </div>
        <div className="today-chat-card-footer">
          <Button className="text-button" onClick={onViewProgress}>
            Open Progress <ArrowRight size={14} />
          </Button>
        </div>
      </div>
    );
  }

  const domainById = new Map(ratings.domains.map((d) => [d.id, d]));
  const highlighted = (highlightDomains ?? [])
    .map((id) => domainById.get(id))
    .filter((d): d is NonNullable<typeof d> => Boolean(d));
  const sortedAsc = [...ratings.domains].sort((a, b) => a.implDisplay - b.implDisplay);
  const weakList = (highlighted.length ? highlighted : sortedAsc).slice(0, 4);
  const strongest = [...ratings.domains].sort((a, b) => b.implDisplay - a.implDisplay)[0];
  const weakest = sortedAsc[0];
  const calPct = Math.min(
    100,
    Math.round(
      (ratings.prescribedGradedCount / Math.max(1, ratings.calibrationTarget)) * 100,
    ),
  );

  return (
    <div className="today-chat-card today-chat-rating-card">
      <div className="today-chat-card-topline">
        <span className="today-chat-card-kicker">
          {focus === "weakest"
            ? "Focus & rusty domains"
            : focus === "recall"
              ? "Concept recall queue"
              : focus === "recent"
                ? "Recent sessions"
                : "Skill profile"}
        </span>
        <span className="small text-muted">
          {ratings.revealed
            ? `Overall ${Math.round(ratings.globalMu)} ± ${Math.round(ratings.globalSigma)}`
            : `Calibrating (${ratings.prescribedGradedCount}/${ratings.calibrationTarget})`}
        </span>
      </div>

      {focus === "overview" && (
        <>
          {!ratings.revealed && (
            <div className="today-chat-calibration">
              <MantineProgress value={calPct} size="sm" aria-label="Calibration progress" />
              <span className="small text-muted">{ratings.revealText}</span>
            </div>
          )}
          <div className="today-chat-stat-row">
            <div>
              <strong>{completedCount}</strong>
              <span>assessments</span>
            </div>
            <div>
              <strong>{answeredReflections}</strong>
              <span>reflections</span>
            </div>
            {strongest && (
              <div>
                <strong>{strongest.label}</strong>
                <span>strongest ({Math.round(strongest.implDisplay)})</span>
              </div>
            )}
            {weakest && (
              <div>
                <strong>{weakest.label}</strong>
                <span>growth area ({Math.round(weakest.implDisplay)})</span>
              </div>
            )}
          </div>
        </>
      )}

      {focus === "weakest" && (
        <ul className="today-chat-domain-list">
          {weakList.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.label}</strong>
                <span className="small text-muted">
                  Impl {Math.round(d.implDisplay)} · Sel {Math.round(d.selDisplay)}
                  {d.rusty ? " · Rusty" : ""}
                </span>
              </div>
              <Button
                className="text-button"
                disabled={disabled}
                onClick={() => void onOverride({ domainOverride: d.id })}
              >
                Practice <ArrowRight size={14} />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {focus === "recall" && recallQueue && (
        <ul className="today-chat-domain-list">
          {(recallQueue.attentionItems.length
            ? recallQueue.attentionItems.slice(0, 4)
            : ratings.concepts.slice(0, 4).map((c) => ({
                ...c,
                urgencyLabel: c.state === "unseen" ? "Unseen" : "Tracked",
              }))
          ).map((c) => (
            <li key={c.slug}>
              <div>
                <strong>{c.label}</strong>
                <span className="small text-muted">
                  {c.domainLabel} · {c.urgencyLabel}
                  {c.retrievability !== null ? ` · ${Math.round(c.retrievability * 100)}%` : ""}
                </span>
              </div>
              <Button
                className="text-button"
                disabled={disabled}
                onClick={() => void onOverride({ domainOverride: c.domain })}
              >
                Practice <ArrowRight size={14} />
              </Button>
            </li>
          ))}
        </ul>
      )}

      {focus === "recent" && (
        <ul className="today-chat-domain-list">
          {recentAttempts.length ? (
            recentAttempts.slice(0, 4).map((a) => (
              <li key={a.id}>
                <div>
                  <strong>{a.title}</strong>
                  <span className="small text-muted">
                    {a.difficulty}
                    {a.verdict ? ` · ${a.verdict}` : ""} ·{" "}
                    {new Date(a.createdAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}
                  </span>
                </div>
                <Button className="text-button" onClick={() => onOpen(a.id)}>
                  Open <ArrowRight size={14} />
                </Button>
              </li>
            ))
          ) : (
            <li className="small text-muted">No completed sessions yet.</li>
          )}
        </ul>
      )}

      {ratings.failedJobCount > 0 && (
        <div className="today-chat-rating-retry">
          <span className="small">
            {ratings.failedJobCount} rating evaluation{ratings.failedJobCount > 1 ? "s" : ""} failed.
          </span>
          <Button className="text-button" disabled={disabled} onClick={() => void onRetryDrain()}>
            Retry evaluation
          </Button>
        </div>
      )}

      <div className="today-chat-card-footer">
        <Button className="text-button" onClick={onViewProgress}>
          View full Progress <ArrowRight size={14} />
        </Button>
      </div>
    </div>
  );
}

export function TodayPreferenceProposalBlock({
  block,
  busy,
  onResolve,
}: {
  block: Extract<TodayChatBlock, { type: "preference-proposal" }>;
  busy: boolean;
  onResolve: (proposalId: string, decision: "apply" | "dismiss") => Promise<void>;
}) {
  return (
    <div
      className={`today-chat-card today-chat-proposal-card status-${block.status}`}
    >
      <div className="today-chat-card-topline">
        <span className="today-chat-card-kicker">
          <SlidersHorizontal size={14} /> Planning preference
        </span>
        {block.status !== "pending" && (
          <span className={`pill ${block.status === "applied" ? "ok" : ""}`}>
            {block.status === "applied" ? "Applied to your plan" : "Dismissed"}
          </span>
        )}
      </div>
      <p className="today-chat-card-body">{block.summary}</p>
      <div className="today-chat-proposal-tags">
        {block.focusDomains?.length ? (
          <span className="pill">
            Focus: {block.focusDomains.map((d) => DOMAIN_LABELS[d]).join(", ")}
          </span>
        ) : null}
        {block.mutedDomains?.length ? (
          <span className="pill">
            Mute: {block.mutedDomains.map((d) => DOMAIN_LABELS[d]).join(", ")}
          </span>
        ) : null}
        {block.maxMinutes !== undefined ? (
          <span className="pill">Max {block.maxMinutes} min</span>
        ) : null}
        {block.freeTextPreference ? (
          <span className="small text-muted">“{block.freeTextPreference}”</span>
        ) : null}
      </div>
      {block.status === "pending" && (
        <div className="today-chat-card-footer">
          <Button
            className="button primary compact"
            disabled={busy}
            onClick={() => void onResolve(block.proposalId, "apply")}
          >
            <Check size={14} /> Apply preference
          </Button>
          <Button
            className="text-button"
            disabled={busy}
            onClick={() => void onResolve(block.proposalId, "dismiss")}
          >
            <X size={14} /> Dismiss
          </Button>
        </div>
      )}
    </div>
  );
}

export function TodayActionRowBlock({
  actions,
  disabled,
  onAction,
}: {
  actions: TodayQuickAction[];
  disabled: boolean;
  onAction: (action: TodayQuickAction) => void;
}) {
  return (
    <div className="today-chat-actions" role="group" aria-label="Quick actions from Cue">
      {actions.map((action, index) => (
        <button
          key={`${action.kind}-${action.label}-${index}`}
          type="button"
          className="today-chat-action-pill"
          disabled={disabled}
          onClick={() => onAction(action)}
        >
          <span>{action.label}</span>
          {action.kind === "navigate" && (
            <ArrowRight size={14} aria-hidden="true" />
          )}
        </button>
      ))}
    </div>
  );
}
