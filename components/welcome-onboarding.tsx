"use client";
import { useState, type ReactNode } from "react";
import {
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronRight,
  Gauge,
  LoaderCircle,
  RotateCcw,
  Target,
  X,
} from "lucide-react";
import { Switch } from "@mantine/core";
import { useEditorPreferences } from "@cue2code/workbench/ext/settings";
import { Button, Panel } from "./ui";
import { BrandIcon } from "./brand-icon";
import { ReportProblemButton } from "./report-problem";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { ConnectionLine } from "./connections-view";
import { OnboardingIdeStep } from "./onboarding-ide-step";
import {
  ONBOARDING_EDITOR_SUBSTEPS,
  ONBOARDING_STEPS,
  hasCustomEditorPreferences,
  summarizeEditorPreferences,
} from "@/lib/onboarding-ide";
import {
  ExtensionSetupStage,
  ExtensionStageTrail,
  extensionStoreUrl,
  useExtensionSetupWatch,
} from "./extension-setup";
import ProfileSwitcher, { type ProfilesPayloadDto } from "./profile-switcher";
import { api } from "@/lib/browser";
import {
  ALL_LANGUAGE_IDS,
  languageConfig,
  type LanguageId,
} from "@/lib/languages";
import { engineReadyForLanguage } from "@/lib/browser-lsp";
import { classifyRuntimeWarmth } from "@/lib/runtime-status";
import type { AocConnection } from "@/lib/aoc-bridge";
import type { LocalAcpConnection } from "@/lib/local-acp-bridge";
import type { LocalOllamaConnection } from "@/lib/local-ollama-bridge";
import type { SystemsCheckConnection } from "@/lib/systemscheck-bridge";
import {
  deriveExtensionSetup,
  EXTENSION_SETUP_STAGES,
  type ExtensionSiteId,
} from "@/lib/extension-setup";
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

const STEPS = ONBOARDING_STEPS;

const TOTAL_STEPS = STEPS.length;
const EDITOR_STEP = 2;
const DIFFICULTY_STEP = 3;
const PREFERENCES_STEP = 4;
const EXTENSION_STEP = 5;
const READY_STEP = 6;

const TIME_CAPS: Array<{ label: string; value?: number }> = [
  { label: "No limit (default)", value: undefined },
  { label: "20 min", value: 20 },
  { label: "30 min", value: 30 },
  { label: "45 min", value: 45 },
];

export type WelcomeOnboardingProps = {
  showAccountSettings?: boolean;
  /** A host's account entries for the profile menu. They take the place of the account link. */
  accountMenu?: ReactNode;
  profileName: string;
  initialLanguage: LanguageId;
  javaStatus: string;
  cppStatus: string;
  engineStatuses?: Partial<Record<LanguageId, { state: string; detail: string }>>;
  connection: BridgeConnection;
  aocConnection?: AocConnection;
  systemsCheckConnection?: SystemsCheckConnection;
  localOllamaConnection?: LocalOllamaConnection;
  localAcpConnection?: LocalAcpConnection;
  agentStatus: any;
  profiles?: ProfilesPayloadDto;
  disabled?: boolean;
  error?: string;
  notice?: string;
  busyText?: string;
  onDismissError?: () => void;
  onDismissNotice?: () => void;
  onPreviewLanguage: (lang: LanguageId) => void;
  /** Checks the extension and both sites again, with feedback. */
  onExtensionCheck: () => void;
  /** Quiet re-check of one site while the extension step is on screen. */
  onExtensionWatch: (site: ExtensionSiteId) => void;
  onExtensionSignIn: (site: ExtensionSiteId) => void;
  onRefreshAgent: () => Promise<void>;
  onSwitchProfile: (profileId: string) => Promise<void>;
  onCreateProfile: (name: string) => Promise<void>;
  onRenameProfile: (profileId: string, name: string) => Promise<void>;
  onDeleteProfile: (profileId: string) => Promise<void>;
  onComplete: (
    language: LanguageId,
    options?: { startTour?: boolean },
  ) => Promise<void>;
  onError: (err: unknown) => void;
};

export default function WelcomeOnboarding({
  showAccountSettings,
  accountMenu,
  profileName,
  initialLanguage,
  javaStatus,
  cppStatus,
  engineStatuses,
  connection,
  aocConnection,
  systemsCheckConnection,
  localOllamaConnection,
  localAcpConnection,
  agentStatus,
  profiles,
  disabled = false,
  error,
  notice,
  busyText,
  onDismissError,
  onDismissNotice,
  onPreviewLanguage,
  onExtensionCheck,
  onExtensionWatch,
  onExtensionSignIn,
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
  const [managingExtensionAccess, setManagingExtensionAccess] = useState(false);
  const [editorPrefs, setEditorPrefs, resetEditorPrefs] = useEditorPreferences();
  const [editorSubstepIndex, setEditorSubstepIndex] = useState(0);
  const [startTour, setStartTour] = useState(true);
  // The extension step shows whichever setup stage is next and moves on as the
  // extension reports progress.
  const extension = deriveExtensionSetup(
    connection,
    aocConnection,
    systemsCheckConnection,
    localOllamaConnection,
    localAcpConnection,
  );
  const effectiveExtensionStageId =
    managingExtensionAccess &&
    extension.done.install &&
    extension.sites.some(
      (s) => s.access !== "granted" && s.access !== "unsupported",
    )
      ? "access"
      : extension.stage;
  const extensionStage =
    EXTENSION_SETUP_STAGES.find((s) => s.id === effectiveExtensionStageId) ??
    EXTENSION_SETUP_STAGES[0];
  useExtensionSetupWatch(extension, onExtensionWatch, step === EXTENSION_STEP);

  useManagedToast(
    "onboarding-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: Boolean(onDismissError),
          dismissLabel: "Dismiss error",
          onDismiss: onDismissError,
          content: error,
        }
      : null,
  );
  useManagedToast(
    "onboarding-notice",
    notice
      ? {
          variant: "success",
          role: "status",
          contentKey: notice,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: Boolean(onDismissNotice),
          dismissLabel: "Dismiss notification",
          onDismiss: onDismissNotice,
          content: notice,
        }
      : null,
  );
  useManagedToast(
    "onboarding-busy",
    busyText
      ? {
          variant: "working",
          role: "status",
          contentKey: busyText,
          durationMs: null,
          dismissible: false,
          icon: <LoaderCircle className="spin" size={16} />,
          content: `${busyText}…`,
        }
      : null,
  );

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
      await onComplete(language, {
        startTour: mode === "finish" && startTour,
      });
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
  const hasCustomEditor = hasCustomEditorPreferences(editorPrefs);

  const accountLink = Boolean(showAccountSettings) && accountMenu == null;

  const currentEditorSubstep =
    ONBOARDING_EDITOR_SUBSTEPS[editorSubstepIndex] ??
    ONBOARDING_EDITOR_SUBSTEPS[0];

  const handleBack = () => {
    if (step === EDITOR_STEP && editorSubstepIndex > 0) {
      setEditorSubstepIndex((idx) => Math.max(0, idx - 1));
      return;
    }
    if (step === DIFFICULTY_STEP) {
      setEditorSubstepIndex(ONBOARDING_EDITOR_SUBSTEPS.length - 1);
      setStep(EDITOR_STEP);
      return;
    }
    setStep((s) => Math.max(1, s - 1));
  };

  const handleContinue = () => {
    if (step === 1) {
      setEditorSubstepIndex(0);
      setStep(EDITOR_STEP);
      return;
    }
    if (
      step === EDITOR_STEP &&
      editorSubstepIndex < ONBOARDING_EDITOR_SUBSTEPS.length - 1
    ) {
      setEditorSubstepIndex((idx) =>
        Math.min(ONBOARDING_EDITOR_SUBSTEPS.length - 1, idx + 1),
      );
      return;
    }
    setStep((s) => Math.min(TOTAL_STEPS, s + 1));
  };

  return (
    <div className="onboarding-shell">
      <header
        className={`onboarding-topbar${accountLink ? " with-account" : ""}`}
      >
        <div className="onboarding-brand">
          <BrandIcon />
          <span>
            cue2<span className="brand-light">code</span>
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
                  onClick={() => {
                    if (!done) return;
                    if (s.id === EDITOR_STEP) setEditorSubstepIndex(0);
                    setStep(s.id);
                  }}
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
                    {done ? <Check size={14} /> : s.id}
                  </span>
                  <span className="onboarding-step-label">{s.label}</span>
                </button>
              );
            })}
          </div>
          <span className="onboarding-step-compact small">
            Step {step} of {TOTAL_STEPS} · {STEPS[step - 1].label}
          </span>
        </nav>

        <div className="onboarding-topbar-actions">
          {accountLink && (
            <a className="text-button" href="/settings/account">
              Account settings
            </a>
          )}
          <ReportProblemButton compact />
          <ProfileSwitcher
            profiles={profiles}
            variant="pill"
            menuExtras={accountMenu ?? undefined}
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

      <main
        className={
          step === EDITOR_STEP
            ? "onboarding-stage onboarding-stage-wide"
            : "onboarding-stage"
        }
      >
        <Panel
          className={
            step === EDITOR_STEP
              ? "panel onboarding-card onboarding-card-wide"
              : "panel onboarding-card"
          }
        >
          {step === 1 && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <h1>Practice language</h1>
                <p>
                  For profile <strong>{profileName}</strong>. Change anytime in
                  Settings.
                </p>
              </div>
              <div className="onboarding-option-grid two-col">
                {ALL_LANGUAGE_IDS.map((langId) => {
                  const cfg = languageConfig(langId);
                  const selected = language === langId;
                  const rawStatus =
                    engineStatuses?.[langId]?.state ??
                    (langId === "java"
                      ? javaStatus
                      : langId === "cpp"
                        ? cppStatus
                        : "Not loaded");
                  const warmth = classifyRuntimeWarmth(langId, rawStatus);
                  const readyStatus =
                    warmth.kind === "built-in"
                      ? "Built-in"
                      : warmth.kind === "warm"
                        ? "Warmed up"
                        : warmth.kind === "cold" || warmth.kind === "sleeping"
                          ? "Warms on first use"
                          : warmth.label;
                  const isReady = engineReadyForLanguage(langId, rawStatus);
                  return (
                    <button
                      key={langId}
                      type="button"
                      aria-pressed={selected}
                      className={
                        selected
                          ? "onboarding-option-card selected"
                          : "onboarding-option-card"
                      }
                      onClick={() => selectLanguage(langId)}
                    >
                      <div className="onboarding-option-top">
                        {/* profileLabel carries the version/edition; a second
                            line repeated the name for most languages. */}
                        <strong>{cfg.profileLabel}</strong>
                        {selected && (
                          <span
                            className="onboarding-option-check"
                            title="Selected"
                          >
                            <Check size={14} />
                          </span>
                        )}
                      </div>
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

          {step === EDITOR_STEP && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <h1>{currentEditorSubstep.title}</h1>
                <p>{currentEditorSubstep.description}</p>
              </div>
              <OnboardingIdeStep
                language={language}
                prefs={editorPrefs}
                setPrefs={setEditorPrefs}
                substep={currentEditorSubstep.id}
                onSubstepChange={(nextId) => {
                  const idx = ONBOARDING_EDITOR_SUBSTEPS.findIndex(
                    (s) => s.id === nextId,
                  );
                  if (idx >= 0) setEditorSubstepIndex(idx);
                }}
              />
            </div>
          )}

          {step === DIFFICULTY_STEP && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <h1>Starting difficulty</h1>
                <p>
                  Sets your first session. Rating calibrates over 4 sessions.
                </p>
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
                      aria-pressed={selected}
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
                          <span
                            className="onboarding-option-check"
                            title="Selected"
                          >
                            <Check size={14} />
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

          {step === PREFERENCES_STEP && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <h1>Focus &amp; pacing</h1>
                <p>Skip to stay balanced across all 13 topics.</p>
              </div>

              <div className="onboarding-pref-group">
                <div className="onboarding-pref-heading">
                  <Target size={16} />
                  <strong>Focus topics</strong>
                  <span className="small">Up to 3</span>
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
                        aria-pressed={active}
                        className={
                          active
                            ? "onboarding-topic-chip active"
                            : "onboarding-topic-chip"
                        }
                        disabled={disabledChip}
                        onClick={() => toggleFocus(domain)}
                      >
                        {active && <Check size={14} />}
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
                </div>
                <div className="onboarding-topic-grid">
                  {TIME_CAPS.map((opt) => {
                    const active = maxMinutes === opt.value;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        aria-pressed={active}
                        className={
                          active
                            ? "onboarding-topic-chip active"
                            : "onboarding-topic-chip"
                        }
                        onClick={() => setMaxMinutes(opt.value)}
                      >
                        {active && <Check size={14} />}
                        {opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <details className="onboarding-mute-details">
                <summary>
                  <ChevronRight
                    size={14}
                    className="onboarding-mute-chevron"
                    aria-hidden="true"
                  />
                  <span>Mute topics</span>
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
                        aria-pressed={muted}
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

          {step === EXTENSION_STEP && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <h1>Browser extension</h1>
                <p>
                  Cue2Code Bridge lets this page reach LeetCode through your
                  browser. Puzzle sites and local AI are optional. Your logins
                  stay in the browser. Set it up now, or later from Settings.
                </p>
              </div>

              <section
                className="extension-step-stage"
                aria-labelledby="onboarding-extension-stage"
              >
                <ExtensionStageTrail
                  setup={extension}
                  current={extensionStage.id}
                />
                <h2
                  id="onboarding-extension-stage"
                  className="extension-step-heading"
                >
                  {extensionStage.title}
                </h2>
                <ExtensionSetupStage
                  stage={extensionStage.id}
                  setup={extension}
                  busy={busy}
                  storeUrl={extensionStoreUrl()}
                  onSignIn={onExtensionSignIn}
                  onAddMore={() => setManagingExtensionAccess(true)}
                />
                {managingExtensionAccess &&
                  extension.done.access &&
                  effectiveExtensionStageId === "access" && (
                    <div className="connection-actions">
                      <Button
                        className="button secondary compact"
                        onClick={() => setManagingExtensionAccess(false)}
                      >
                        <ArrowLeft size={14} /> Back to sign-in
                      </Button>
                    </div>
                  )}
              </section>
            </div>
          )}

          {step === READY_STEP && (
            <div className="onboarding-step">
              <div className="onboarding-step-header">
                <h1>Review your setup</h1>
                <p>Saved to {profileName}. Edit anything later.</p>
              </div>

              {/* One row per setting: label · value · Edit (jumps back to
                  the step that owns it). */}
              <dl className="onboarding-summary">
                {(
                  [
                    { label: "Profile", value: profileName },
                    { label: "Language", value: langCfg.label, step: 1 },
                    {
                      label: "Editor",
                      value: summarizeEditorPreferences(editorPrefs, language),
                      step: EDITOR_STEP,
                    },
                    {
                      label: "Difficulty",
                      value: tierCfg.label,
                      step: DIFFICULTY_STEP,
                    },
                    {
                      label: "Time cap",
                      value: maxMinutes ? `${maxMinutes} min max` : "No limit",
                      step: PREFERENCES_STEP,
                    },
                    {
                      label: "Focus",
                      value: focusDomains.length
                        ? focusDomains.map((d) => DOMAIN_LABELS[d]).join(", ")
                        : "Balanced (all 13)",
                      step: PREFERENCES_STEP,
                    },
                    ...(mutedDomains.length > 0
                      ? [
                          {
                            label: "Muted",
                            value: `${mutedDomains.length} muted`,
                            step: PREFERENCES_STEP,
                          },
                        ]
                      : []),
                    {
                      label: "Extension",
                      value: extension.summary,
                      step: EXTENSION_STEP,
                    },
                  ] as Array<{ label: string; value: string; step?: number }>
                ).map((row) => (
                  <div key={row.label} className="onboarding-summary-row">
                    <dt>{row.label}</dt>
                    <dd>{row.value}</dd>
                    {row.step ? (
                      <Button
                        className="text-button"
                        disabled={busy}
                        aria-label={`Edit ${row.label.toLowerCase()}`}
                        onClick={() => {
                        if (row.step === EDITOR_STEP) setEditorSubstepIndex(0);
                        setStep(row.step!);
                      }}
                      >
                        Edit
                      </Button>
                    ) : (
                      <span />
                    )}
                  </div>
                ))}
              </dl>

              <div className="onboarding-connections">
                <div className="onboarding-connections-head">
                  <strong>Connections</strong>
                </div>
                <div className="onboarding-connection-list">
                  <div className="onboarding-connection-row">
                    <ConnectionLine
                      ok={!!agentStatus?.signedIn}
                      label="AI runtime"
                      detail={
                        agentStatus?.signedIn
                          ? `Connected (${agentStatus.provider || "Local AI"})`
                          : "Local practice works without AI."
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

              <div className="onboarding-tour-toggle">
                <Switch
                  size="sm"
                  label="Start a quick guided tour after setup"
                  description="Walks through Today, Progress, Puzzles, the Web IDE, and Settings."
                  checked={startTour}
                  disabled={busy}
                  onChange={(e) => setStartTour(e.currentTarget.checked)}
                />
              </div>
            </div>
          )}

          <div className="onboarding-footer">
            <div>
              {step > 1 && (
                <Button
                  className="button secondary"
                  disabled={busy}
                  onClick={handleBack}
                >
                  <ArrowLeft size={16} /> Back
                </Button>
              )}
            </div>
            <div className="onboarding-footer-right">
              {step === EDITOR_STEP && hasCustomEditor && (
                <Button
                  className="text-button"
                  disabled={busy}
                  onClick={resetEditorPrefs}
                >
                  Reset
                </Button>
              )}
              {step === EDITOR_STEP &&
                editorSubstepIndex < ONBOARDING_EDITOR_SUBSTEPS.length - 1 && (
                  <Button
                    className="text-button"
                    disabled={busy}
                    onClick={() => setStep(DIFFICULTY_STEP)}
                  >
                    Skip editor
                  </Button>
                )}
              {step === PREFERENCES_STEP && hasCustomPrefs && (
                <Button
                  className="text-button"
                  disabled={busy}
                  onClick={resetPreferences}
                >
                  Reset
                </Button>
              )}
              {step === EXTENSION_STEP && (
                <Button
                  className="button secondary"
                  disabled={busy}
                  onClick={onExtensionCheck}
                >
                  Check again <RotateCcw size={16} />
                </Button>
              )}
              {step < TOTAL_STEPS ? (
                <Button
                  // Leaving the extension step unfinished is allowed, not
                  // encouraged: the step's own actions stay the filled buttons.
                  className={
                    step === EXTENSION_STEP && !extension.complete
                      ? "button secondary"
                      : "button primary"
                  }
                  disabled={busy}
                  onClick={handleContinue}
                >
                  {step === EDITOR_STEP &&
                  editorSubstepIndex ===
                    ONBOARDING_EDITOR_SUBSTEPS.length - 1 &&
                  !hasCustomEditor
                    ? "Skip — keep defaults"
                    : step === PREFERENCES_STEP && !hasCustomPrefs
                      ? "Skip — keep defaults"
                      : step === EXTENSION_STEP && !extension.done.install
                        ? "Skip — set up later"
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
