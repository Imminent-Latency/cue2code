"use client";
import { useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Check,
  CheckCircle2,
  Code2,
  Gauge,
  LoaderCircle,
  RotateCcw,
  Target,
  X,
} from "lucide-react";
import { Button, Panel } from "./ui";
import { ConnectionLine } from "./connections-view";
import ProfileSwitcher, { type ProfilesPayloadDto } from "./profile-switcher";
import { api } from "@/lib/browser";
import { languageConfig, type LanguageId } from "@/lib/languages";
import type { BridgeConnection } from "@/lib/leetcode-bridge";
import {
  CATALOG_DIFFICULTY_FLOOR,
  DEFAULT_STARTING_TIER,
  DOMAIN_LABELS,
  DOMAINS,
  STARTING_TIER_BANDS,
  type DomainId,
  type StartingTier,
} from "@/lib/skill-ratings";

const STEPS = [
  { id: 1, label: "Language", optional: false },
  { id: 2, label: "Difficulty", optional: false },
  { id: 3, label: "Preferences", optional: true },
  { id: 4, label: "Ready", optional: false },
] as const;

const TOTAL_STEPS = STEPS.length;

const TIME_CAPS: Array<{ label: string; value?: number }> = [
  { label: "No limit (default)", value: undefined },
  { label: "20 min", value: 20 },
  { label: "30 min", value: 30 },
  { label: "45 min", value: 45 },
];

export type WelcomeOnboardingProps = {
  profileName: string;
  initialLanguage: LanguageId;
  javaStatus: string;
  cppStatus: string;
  connection: BridgeConnection;
  agentStatus: any;
  profiles?: ProfilesPayloadDto;
  disabled?: boolean;
  error?: string;
  notice?: string;
  busyText?: string;
  onDismissError?: () => void;
  onDismissNotice?: () => void;
  onPreviewLanguage: (lang: LanguageId) => void;
  onBridgeAction: () => void;
  onRecheckBridge: () => void;
  onRefreshAgent: () => Promise<void>;
  onSwitchProfile: (profileId: string) => Promise<void>;
  onCreateProfile: (name: string) => Promise<void>;
  onRenameProfile: (profileId: string, name: string) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onComplete: (language: LanguageId) => Promise<void>;
  onError: (err: unknown) => void;
};

export default function WelcomeOnboarding({
  profileName,
  initialLanguage,
  javaStatus,
  cppStatus,
  connection,
  agentStatus,
  profiles,
  disabled = false,
  error,
  notice,
  busyText,
  onDismissError,
  onDismissNotice,
  onPreviewLanguage,
  onBridgeAction,
  onRecheckBridge,
  onRefreshAgent,
  onSwitchProfile,
  onCreateProfile,
  onRenameProfile,
  onDeleteProfile,
  onComplete,
  onError,
}: WelcomeOnboardingProps) {
  const [step, setStep] = useState(1);
  const [language, setLanguage] = useState<LanguageId>(initialLanguage);
  const [startingTier, setStartingTier] = useState<StartingTier>(
    DEFAULT_STARTING_TIER,
  );
  const [focusDomains, setFocusDomains] = useState<DomainId[]>([]);
  const [mutedDomains, setMutedDomains] = useState<DomainId[]>([]);
  const [maxMinutes, setMaxMinutes] = useState<number | undefined>(undefined);
  const [saving, setSaving] = useState<"finish" | "skip" | null>(null);

  const tiers: StartingTier[] = [
    "foundations",
    "interview-prep",
    "experienced",
  ];

  const selectLanguage = (next: LanguageId) => {
    setLanguage(next);
    onPreviewLanguage(next);
  };

  const toggleFocus = (domain: DomainId) => {
    setMutedDomains((prev) => prev.filter((d) => d !== domain));
    setFocusDomains((prev) =>
      prev.includes(domain)
        ? prev.filter((d) => d !== domain)
        : prev.length < 3
          ? [...prev, domain]
          : prev,
    );
  };

  const remainingEasyCount = DOMAINS.filter(
    (d) => CATALOG_DIFFICULTY_FLOOR[d] === 800 && !mutedDomains.includes(d),
  ).length;

  const canMuteDomain = (domain: DomainId) => {
    if (mutedDomains.includes(domain)) return true;
    if (mutedDomains.length >= 9) return false;
    if (CATALOG_DIFFICULTY_FLOOR[domain] === 800 && remainingEasyCount <= 4) {
      return false;
    }
    return true;
  };

  const toggleMuted = (domain: DomainId) => {
    setFocusDomains((prev) => prev.filter((d) => d !== domain));
    setMutedDomains((prev) => {
      if (prev.includes(domain)) return prev.filter((d) => d !== domain);
      const nextRemainingEasy = DOMAINS.filter(
        (d) =>
          CATALOG_DIFFICULTY_FLOOR[d] === 800 &&
          d !== domain &&
          !prev.includes(d),
      ).length;
      if (
        prev.length >= 9 ||
        (CATALOG_DIFFICULTY_FLOOR[domain] === 800 && nextRemainingEasy < 4)
      ) {
        return prev;
      }
      return [...prev, domain];
    });
  };

  const resetPreferences = () => {
    setFocusDomains([]);
    setMutedDomains([]);
    setMaxMinutes(undefined);
  };

  const finishOnboarding = async (mode: "finish" | "skip") => {
    setSaving(mode);
    try {
      await api("/api/ratings", {
        action: "set-onboarding",
        startingTier: mode === "skip" ? DEFAULT_STARTING_TIER : startingTier,
        language,
        ...(mode === "finish"
          ? {
              preferences: {
                focusDomains,
                mutedDomains,
                ...(maxMinutes ? { maxMinutes } : {}),
              },
            }
          : {}),
        welcomeDismissed: true,
      });
      await onComplete(language);
    } catch (e) {
      onError(e);
    } finally {
      setSaving(null);
    }
  };

  const busy = disabled || saving !== null;
  const langCfg = languageConfig(language);
  const tierCfg = STARTING_TIER_BANDS[startingTier];
  const hasCustomPrefs =
    focusDomains.length > 0 ||
    mutedDomains.length > 0 ||
    maxMinutes !== undefined;
  const needsConnectionSetup = !connection.isSignedIn || !agentStatus?.signedIn;

  return (
    <div className="onboarding-shell">
      <header className="onboarding-topbar">
        <div className="onboarding-brand">
          <span className="brand-mark">
            <Code2 size={22} />
          </span>
          <span>
            duoleet<span className="brand-light">code</span>
          </span>
        </div>

        <nav
          className="onboarding-progress"
          aria-label={`Onboarding step ${step} of ${TOTAL_STEPS}`}
        >
          <div className="onboarding-step-nav">
            {STEPS.map((s) => {
              const done = s.id < step;
              const active = s.id === step;
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={busy || !done}
                  onClick={() => done && setStep(s.id)}
                  className={
                    active
                      ? "onboarding-step-item active"
                      : done
                        ? "onboarding-step-item done"
                        : "onboarding-step-item"
                  }
                  aria-current={active ? "step" : undefined}
                >
                  <span className="onboarding-step-num">
                    {done ? <Check size={11} /> : s.id}
                  </span>
                  <span className="onboarding-step-label">{s.label}</span>
                  {s.optional && (
                    <span className="onboarding-step-opt">Optional</span>
                  )}
                </button>
              );
            })}
          </div>
          <span className="onboarding-step-compact small">
            Step {step} of {TOTAL_STEPS} · {STEPS[step - 1].label}
            {STEPS[step - 1].optional ? " (Optional)" : ""}
          </span>
        </nav>

        <div className="onboarding-topbar-actions">
          <ProfileSwitcher
            profiles={profiles}
            variant="pill"
            disabled={busy}
            onSwitch={onSwitchProfile}
            onCreate={onCreateProfile}
            onRename={onRenameProfile}
            onDelete={onDeleteProfile}
            onError={onError}
          />
          <Button
            className="text-button"
            disabled={busy}
            onClick={() => void finishOnboarding("skip")}
          >
            {saving === "skip" ? "Skipping…" : "Skip setup"}
          </Button>
        </div>
      </header>

      {(error || notice || busyText) && (
        <div className="onboarding-feedback">
          {error && (
            <div role="alert" className="banner error">
              <span>{error}</span>
              {onDismissError && (
                <Button aria-label="Dismiss error" onClick={onDismissError}>
                  <X size={16} />
                </Button>
              )}
            </div>
          )}
          {notice && (
            <div role="status" className="banner">
              <CheckCircle2 size={17} />
              <span>{notice}</span>
              {onDismissNotice && (
                <Button
                  aria-label="Dismiss notification"
                  onClick={onDismissNotice}
                >
                  <X size={16} />
                </Button>
              )}
            </div>
          )}
          {busyText && (
            <div className="working" role="status">
              <LoaderCircle className="spin" size={15} />
              {busyText}…
            </div>
          )}
        </div>
      )}

      <main className="onboarding-stage">
        <Panel className="panel onboarding-card">
          {step === 1 && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <span className="pill mint">Profile · {profileName}</span>
                <h1>Practice language</h1>
                <p>Change anytime in Settings.</p>
              </div>
              <div className="onboarding-option-grid two-col">
                {(["java", "cpp"] as const).map((langId) => {
                  const cfg = languageConfig(langId);
                  const selected = language === langId;
                  const readyStatus =
                    langId === "java" ? javaStatus : cppStatus;
                  const isReady =
                    langId === "java"
                      ? javaStatus === "Java ready"
                      : cppStatus === "C++26 ready";
                  return (
                    <button
                      key={langId}
                      type="button"
                      className={
                        selected
                          ? "onboarding-option-card selected"
                          : "onboarding-option-card"
                      }
                      onClick={() => selectLanguage(langId)}
                    >
                      <div className="onboarding-option-top">
                        <strong>{cfg.label}</strong>
                        {selected && (
                          <span className="pill mint">
                            <Check size={12} /> Selected
                          </span>
                        )}
                      </div>
                      <p>
                        {langId === "java"
                          ? "Browser JVM · Zero local setup"
                          : "Local clangd LSP · -std=c++26"}
                      </p>
                      <div className="onboarding-option-meta">
                        <span className={isReady ? "status-ready" : ""}>
                          {readyStatus}
                        </span>
                        <span>{cfg.filename}</span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 2 && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <span className="pill mint">Step 2 · Starting point</span>
                <h1>Starting difficulty</h1>
                <p>Sets your first session. Rating calibrates over 4 sessions.</p>
              </div>
              <div className="onboarding-option-grid three-col">
                {tiers.map((tier) => {
                  const cfg = STARTING_TIER_BANDS[tier];
                  const selected = startingTier === tier;
                  const isDefault = tier === DEFAULT_STARTING_TIER;
                  return (
                    <button
                      key={tier}
                      type="button"
                      className={
                        selected
                          ? "onboarding-option-card selected"
                          : "onboarding-option-card"
                      }
                      onClick={() => setStartingTier(tier)}
                    >
                      <div className="onboarding-option-top">
                        <strong>{cfg.label}</strong>
                        {selected ? (
                          <span className="pill mint">
                            <Check size={12} /> Selected
                          </span>
                        ) : (
                          isDefault && (
                            <span className="onboarding-badge default">
                              Default
                            </span>
                          )
                        )}
                      </div>
                      <p>{cfg.description}</p>
                      <div className="onboarding-option-meta">
                        <span>
                          Band {cfg.band[0]}–{cfg.band[1]}
                        </span>
                        <span>
                          {cfg.minutes[0]}–{cfg.minutes[1]} min
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {step === 3 && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <span className="onboarding-badge optional">
                  Optional · Skip anytime
                </span>
                <div className="onboarding-title-row">
                  <h1>Focus &amp; pacing</h1>
                </div>
                <p>Skip to stay balanced across all 13 topics.</p>
              </div>

              <div className="onboarding-pref-group">
                <div className="onboarding-pref-heading">
                  <Target size={16} />
                  <strong>Focus topics</strong>
                  <span className="onboarding-badge optional">Optional</span>
                  <div className="onboarding-pref-status">
                    {focusDomains.length > 0 ? (
                      <>
                        <span className="small">
                          {focusDomains.length} / 3 selected
                        </span>
                        <Button
                          className="text-button"
                          onClick={() => setFocusDomains([])}
                        >
                          Clear
                        </Button>
                      </>
                    ) : (
                      <span className="small">Balanced (default)</span>
                    )}
                  </div>
                </div>
                <div className="onboarding-topic-grid">
                  {DOMAINS.map((domain) => {
                    const active = focusDomains.includes(domain);
                    const disabledChip = !active && focusDomains.length >= 3;
                    return (
                      <button
                        key={domain}
                        type="button"
                        className={
                          active
                            ? "onboarding-topic-chip active"
                            : "onboarding-topic-chip"
                        }
                        disabled={disabledChip}
                        onClick={() => toggleFocus(domain)}
                      >
                        {active && <Check size={13} />}
                        {DOMAIN_LABELS[domain]}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="onboarding-pref-group">
                <div className="onboarding-pref-heading">
                  <Gauge size={16} />
                  <strong>Max session length</strong>
                  <span className="onboarding-badge optional">Optional</span>
                </div>
                <div className="onboarding-topic-grid">
                  {TIME_CAPS.map((opt) => {
                    const active = maxMinutes === opt.value;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        className={
                          active
                            ? "onboarding-topic-chip active"
                            : "onboarding-topic-chip"
                        }
                        onClick={() => setMaxMinutes(opt.value)}
                      >
                        {active && <Check size={13} />}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <details className="onboarding-mute-details">
                <summary>
                  <span>Mute topics</span>
                  <span className="onboarding-badge optional">Optional</span>
                  <small className="onboarding-mute-count">
                    {mutedDomains.length
                      ? `${mutedDomains.length} muted`
                      : "None"}
                  </small>
                </summary>
                <p className="small">
                  4 foundational domains stay active for calibration.
                </p>
                <div className="onboarding-topic-grid">
                  {DOMAINS.map((domain) => {
                    const muted = mutedDomains.includes(domain);
                    const disabledChip = !canMuteDomain(domain);
                    return (
                      <button
                        key={domain}
                        type="button"
                        className={
                          muted
                            ? "onboarding-topic-chip muted"
                            : "onboarding-topic-chip"
                        }
                        disabled={disabledChip}
                        onClick={() => toggleMuted(domain)}
                      >
                        {DOMAIN_LABELS[domain]}
                      </button>
                    );
                  })}
                </div>
              </details>
            </div>
          )}

          {step === 4 && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <span className="pill mint">Ready to start</span>
                <h1>Review your setup</h1>
                <p>Saved to {profileName}. Edit anything later.</p>
              </div>

              <div className="onboarding-summary">
                <div>
                  <small>PROFILE</small>
                  <strong>{profileName}</strong>
                </div>
                <div>
                  <div className="onboarding-summary-head">
                    <small>LANGUAGE</small>
                    <Button
                      className="text-button"
                      disabled={busy}
                      onClick={() => setStep(1)}
                    >
                      Edit
                    </Button>
                  </div>
                  <strong>{langCfg.label}</strong>
                </div>
                <div>
                  <div className="onboarding-summary-head">
                    <small>DIFFICULTY</small>
                    <Button
                      className="text-button"
                      disabled={busy}
                      onClick={() => setStep(2)}
                    >
                      Edit
                    </Button>
                  </div>
                  <strong>{tierCfg.label}</strong>
                </div>
                <div>
                  <div className="onboarding-summary-head">
                    <small>TIME CAP</small>
                    <Button
                      className="text-button"
                      disabled={busy}
                      onClick={() => setStep(3)}
                    >
                      Edit
                    </Button>
                  </div>
                  <strong>
                    {maxMinutes ? `${maxMinutes} min max` : "No limit"}
                  </strong>
                </div>
                <div>
                  <div className="onboarding-summary-head">
                    <small>FOCUS</small>
                    <Button
                      className="text-button"
                      disabled={busy}
                      onClick={() => setStep(3)}
                    >
                      Edit
                    </Button>
                  </div>
                  <strong>
                    {focusDomains.length
                      ? focusDomains.map((d) => DOMAIN_LABELS[d]).join(", ")
                      : "Balanced (all 13)"}
                  </strong>
                </div>
                {mutedDomains.length > 0 && (
                  <div>
                    <div className="onboarding-summary-head">
                      <small>MUTED</small>
                      <Button
                        className="text-button"
                        disabled={busy}
                        onClick={() => setStep(3)}
                      >
                        Edit
                      </Button>
                    </div>
                    <strong>{mutedDomains.length} muted</strong>
                  </div>
                )}
              </div>

              <div className="onboarding-connections">
                <div className="onboarding-connections-head">
                  <strong>Connections</strong>
                  {needsConnectionSetup && (
                    <span className="onboarding-badge optional">
                      Optional for now
                    </span>
                  )}
                </div>
                <div className="onboarding-connection-row">
                  <ConnectionLine
                    ok={connection.isSignedIn}
                    tone={
                      connection.isSignedIn
                        ? "ok"
                        : connection.bridgeReachable
                          ? "warn"
                          : "pending"
                    }
                    label={connection.label}
                    detail={
                      connection.isSignedIn
                        ? connection.detail
                        : "Connect later in Settings → Connections."
                    }
                  />
                  {!connection.isSignedIn && (
                    <div className="connection-actions">
                      <Button
                        className="button secondary compact"
                        disabled={busy}
                        onClick={onBridgeAction}
                      >
                        {connection.actionLabel}
                        {connection.externalUrl && <ArrowUpRight size={14} />}
                      </Button>
                      {connection.externalUrl && (
                        <Button
                          className="button secondary compact"
                          disabled={busy}
                          onClick={onRecheckBridge}
                        >
                          <RotateCcw size={13} /> Recheck
                        </Button>
                      )}
                    </div>
                  )}
                </div>

                <div className="onboarding-connection-row">
                  <ConnectionLine
                    ok={!!agentStatus?.signedIn}
                    label="AI runtime"
                    detail={
                      agentStatus?.signedIn
                        ? `Connected (${agentStatus.provider || "Local AI"})`
                        : "Optional — local practice works without AI."
                    }
                  />
                  {!agentStatus?.signedIn && (
                    <div className="connection-actions">
                      <Button
                        className="button secondary compact"
                        disabled={busy}
                        onClick={() => void onRefreshAgent()}
                      >
                        Sign in / refresh
                      </Button>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          <div className="onboarding-footer">
            <div>
              {step > 1 && (
                <Button
                  className="button secondary"
                  disabled={busy}
                  onClick={() => setStep((s) => Math.max(1, s - 1))}
                >
                  <ArrowLeft size={16} /> Back
                </Button>
              )}
            </div>
            <div className="onboarding-footer-right">
              {step === 3 && hasCustomPrefs && (
                <Button
                  className="text-button"
                  disabled={busy}
                  onClick={resetPreferences}
                >
                  Reset
                </Button>
              )}
              {step < TOTAL_STEPS ? (
                <Button
                  className="button primary"
                  disabled={busy}
                  onClick={() => setStep((s) => Math.min(TOTAL_STEPS, s + 1))}
                >
                  {step === 3 && !hasCustomPrefs
                    ? "Skip — keep defaults"
                    : "Continue"}{" "}
                  <ArrowRight size={16} />
                </Button>
              ) : (
                <Button
                  className="button primary"
                  disabled={busy}
                  onClick={() => void finishOnboarding("finish")}
                >
                  {saving === "finish" ? "Saving profile…" : "Start practicing"}{" "}
                  <ArrowRight size={16} />
                </Button>
              )}
            </div>
          </div>
        </Panel>
      </main>
    </div>
  );
}
