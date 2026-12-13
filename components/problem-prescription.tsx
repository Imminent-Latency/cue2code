"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Code2,
  Eye,
  LoaderCircle,
  RefreshCw,
  Timer,
} from "lucide-react";
import { Button, Panel } from "./ui";
import CoachText from "./coach-text";
import { AiFeedbackPrompt } from "./feedback";
import PrescriptionCoachDrawer from "./prescription-coach";
import type { RatingsProfileDto } from "./skill-profile";
import { api, bridge } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import type {
  Prescription,
  PrescriptionStatus,
} from "@/lib/prescription-types";
import {
  DOMAIN_LABELS,
  type PrescriptionIntent,
  type PrescriptionOverrideInput,
} from "@/lib/skill-ratings";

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

export function useProblemPrescription(
  enabled: boolean,
  revision: number | undefined,
  connected: boolean,
  signedIn: boolean,
  language: LanguageId = "java",
  isPremium = false,
  profileId = "default",
) {
  const [status, setStatus] = useState<PrescriptionStatus>({});
  const [error, setError] = useState("");
  const [starting, setStarting] = useState(false);
  const automatic = useRef<string | undefined>(undefined);
  const handled = useRef(new Set<string>());
  useEffect(() => {
    setStatus({});
    setError("");
    automatic.current = undefined;
    handled.current.clear();
  }, [profileId]);
  const start = useCallback(
    async (another = false, override?: PrescriptionOverrideInput) => {
      setError("");
      setStarting(true);
      try {
        setStatus(
          await api("/api/prescription", {
            action: "start",
            another,
            language,
            isPremium,
            ...(override ? { override } : {}),
          }),
        );
      } catch (e) {
        setError(e instanceof Error ? e.message : String(e));
      } finally {
        setStarting(false);
      }
    },
    [language, isPremium],
  );
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void api(`/api/prescription?language=${language}&isPremium=${isPremium}`)
      .then((data: PrescriptionStatus) => {
        if (!live) return;
        setStatus(data);
        const key = `${profileId}:${revision}:${language}:${isPremium}`;
        if (
          !data.prescription &&
          data.job?.state !== "running" &&
          connected &&
          signedIn &&
          automatic.current !== key
        ) {
          automatic.current = key;
          void start();
        }
      })
      .catch((e) => {
        if (live) setError(String(e.message ?? e));
      });
    return () => {
      live = false;
    };
  }, [
    enabled,
    revision,
    connected,
    signedIn,
    language,
    isPremium,
    profileId,
    start,
  ]);

  // Runs at workspace level, so browsing other app views doesn't interrupt catalog tools.
  useEffect(() => {
    if (status.job?.state !== "running") return;
    let live = true;
    let timer: ReturnType<typeof setTimeout>;
    const poll = async () => {
      try {
        const data: PrescriptionStatus = await api(
          `/api/prescription?language=${language}&isPremium=${isPremium}`,
        );
        if (!live) return;
        setStatus(data);
        for (const request of data.job?.requests ?? []) {
          if (handled.current.has(request.id)) continue;
          handled.current.add(request.id);
          try {
            if (!["list", "problem"].includes(request.op))
              throw new Error("Unsupported catalog operation.");
            const response = await bridge(request.op, request.args);
            await api("/api/prescription", {
              action: "catalog-result",
              jobId: data.job!.id,
              requestId: request.id,
              data: response,
            });
          } catch (e) {
            try {
              await api("/api/prescription", {
                action: "catalog-result",
                jobId: data.job!.id,
                requestId: request.id,
                error: String(e instanceof Error ? e.message : e).slice(
                  0,
                  2000,
                ),
              });
            } catch {
              handled.current.delete(request.id);
            }
          }
        }
        if (live && data.job?.state === "running")
          timer = setTimeout(poll, 900);
      } catch (e) {
        if (live) {
          setError(String(e instanceof Error ? e.message : e));
          timer = setTimeout(poll, 2500);
        }
      }
    };
    void poll();
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [status.job?.id, status.job?.state, language, isPremium]);
  return {
    status,
    setStatus,
    error: error || status.job?.error || "",
    busy: starting || status.job?.state === "running",
    start,
  };
}

export default function ProblemPrescription({
  controller,
  language = "java",
  isPremium = false,
  continuation,
  gate,
  ready,
  bridgeConnection,
  agentSignedIn,
  disabled,
  onOpen,
  onChoose,
  onOpenDemo,
  onBrowse,
  onConnect,
  onBridgeAction,
}: {
  controller: ReturnType<typeof useProblemPrescription>;
  language?: LanguageId;
  isPremium?: boolean;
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
  onOpen: (id: string) => void;
  onChoose: (
    slug: string,
    minutes: number,
    prescription?: Prescription,
  ) => void;
  onOpenDemo: () => void;
  onBrowse: () => void;
  onConnect: () => void;
  onBridgeAction?: () => void;
}) {
  const { status, setStatus, error, busy, start } = controller;
  const p = status.prescription;
  const cfg = languageConfig(p?.language ?? language);
  const loading = busy && !continuation;
  const [spoilerRevealedId, setSpoilerRevealedId] = useState<string | null>(
    null,
  );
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

  const disconnected = bridgeConnection && !bridgeConnection.isSignedIn &&
    bridgeConnection.kind !== "checking";
  const offerDemo = disconnected && !p && !loading;
  const problem = `a timed ${cfg.shortLabel} problem`;
  const description = bridgeConnection?.kind === "checking"
    ? "Checking your LeetCode connection…"
    : bridgeConnection?.kind === "extension-missing"
      ? `Set up Cue2Code Bridge to choose ${problem} from LeetCode, or try the demo without the extension.`
      : bridgeConnection?.kind === "signed-out"
        ? `Sign in to LeetCode for ${problem}, or try the demo without signing in.`
        : disconnected
          ? `Check your LeetCode connection for ${problem}, or try the demo now.`
          : `Choose ${problem} from LeetCode.`;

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
    <Panel
      className={
        "recommendation-card prescription-card" +
        // Reserve hero height only where content will swap in (loading →
        // prescription); continuations and connect prompts stay compact.
        (continuation || (!ready && !p && !loading) ? " is-static" : "")
      }
      data-report-region={p ? "prescription" : undefined}
      data-report-label={p ? `Recommendation: ${p.title}` : "Today's problem"}
      data-report-prescription-id={p?.id}
      data-report-trace-id={p?.traceId}
    >
      {continuation?.gateReason === "unsettled-checkin" && (
        <div className="card-topline">
          <span className="pill warn">Check-in required</span>
        </div>
      )}
      <h2>
        {continuation?.title ??
          (loading
            ? "Choosing your next challenge"
            : (p?.title ?? "Next problem"))}
      </h2>
      {!continuation && !loading && p?.reason ? (
        <CoachText className="recommendation-description">{p.reason}</CoachText>
      ) : (
        <p className="recommendation-description">
          {continuation?.reason ??
            (loading
              ? // The live stage is shown in the status line below.
                "Matching your skill profile with a timed problem from LeetCode."
              : description)}
        </p>
      )}
      {!continuation && !loading && p?.overrideWarning && (
        <p className="prescription-warning">{p.overrideWarning}</p>
      )}
      {loading ? (
        <>
          <p className="prescription-status" role="status">
            <LoaderCircle className="spin" size={16} />{" "}
            {status.job?.stage ?? "Starting your problem search"}…
          </p>
          <div className="prescription-skeleton" aria-hidden="true">
            <span />
            <span />
          </div>
        </>
      ) : (
        !continuation &&
        p && (
          <>
            <div className="activity-meta">
              <span>
                <Code2 size={16} /> {cfg.shortLabel} · {p.difficulty}
              </span>
              <span>
                <Timer size={16} /> {p.minutes} min suggested
              </span>
              {p.kind === "revisit" && <span>Useful revisit</span>}
            </div>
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
                <p>
                  Chosen using your skill trajectory and saved evidence. You can
                  correct observations in Coach memory.
                </p>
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
                <p className="small">
                  {p.model} · {p.effort} effort · {cfg.shortLabel} and access
                  checked on LeetCode
                </p>
              </details>
            ) : (
              <div className="prescription-spoiler-gate">
                <span className="prescription-spoiler-text">
                  Pattern selection challenge: target domain is hidden so you
                  choose the strategy yourself.
                </span>
                <Button
                  className="text-button"
                  onClick={() => void revealSpoiler()}
                >
                  <Eye size={14} /> Reveal why this was chosen (disables Pattern
                  Selection rating)
                </Button>
              </div>
            )}
            <AiFeedbackPrompt
              variant="inline"
              prompt="How is this recommendation?"
              target={{ kind: "prescription", prescriptionId: p.id }}
            />
          </>
        )
      )}
      {!continuation && error && (
        <p role="alert" className="prescription-error">
          {error}
        </p>
      )}
      {!continuation && !loading && !p && bridgeConnection?.isSignedIn && !agentSignedIn && (
        <p className="prescription-hint">
          Set up AI to get a recommendation, or browse problems yourself.
        </p>
      )}
      <div className="recommendation-footer">
        {continuation ? (
          <Button
            className="button primary"
            disabled={disabled}
            onClick={() => onOpen(continuation.basedOn)}
          >
            {gate?.reason === "unsettled-checkin"
              ? "Finish your quick check-in"
              : "Continue your session"}{" "}
            <ArrowRight size={16} />
          </Button>
        ) : p && !loading && bridgeConnection?.isSignedIn ? (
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
            Prepare session <ArrowRight size={16} />
          </Button>
        ) : (
          !loading && (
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
                    : "Open connection settings"}{" "}
              {needsLeetCodeLogin ? (
                <ArrowUpRight size={16} />
              ) : (
                <ArrowRight size={16} />
              )}
            </Button>
          )
        )}
        {!continuation && (
          <div className="prescription-actions">
            {offerDemo && (
              <Button className="button secondary" disabled={disabled} onClick={onOpenDemo}>
                Try demo exercise
              </Button>
            )}
            {p && (
              <Button
                className="text-button"
                disabled={loading || disabled || !ready}
                onClick={() => void start(true)}
              >
                <RefreshCw size={14} /> Choose another
              </Button>
            )}
            {(!offerDemo || bridgeConnection.kind !== "extension-missing") && (
              <Button className="text-button" disabled={disabled} onClick={onBrowse}>
                <BookOpen size={14} /> Browse problems
              </Button>
            )}
            {ready && (
              <PrescriptionCoachDrawer
                language={language}
                isPremium={isPremium}
                currentSlug={p?.slug}
                disabled={loading || disabled}
                onQuickOverride={async (ov) => {
                  await start(false, ov);
                }}
                onCoachApplied={(nextStatus) => {
                  if (nextStatus) setStatus(nextStatus);
                }}
              />
            )}
            {/* Retrying after an error is the primary button ("Choose my next
                problem") or "Choose another"; no separate "Try again". */}
          </div>
        )}
      </div>
    </Panel>
  );
}
