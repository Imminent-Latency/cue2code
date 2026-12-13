"use client";
import { useEffect, useState } from "react";
import { ArrowUpRight } from "lucide-react";
import {
  Anchor,
  Badge,
  Button,
  Checkbox,
  Group,
  Paper,
  SegmentedControl,
  Select,
  Stack,
  Text,
  Title,
} from "@mantine/core";
import { useManagedToast } from "./overlay-toast";
import type { AiAllowance, PlatformContext } from "@/lib/platform/types";
import { AiAllowanceDetails, AllowanceRowsSkeleton } from "./ai-allowance";
import { LoadingRows } from "./ui";
import { api } from "@/lib/browser";
import {
  agentFeatures,
  agentPresets,
  availableTeamProfiles,
  expectationForModel,
  normalizeAuditorFallbackPolicy,
  normalizeBackgroundSettings,
  normalizeDefaultLanguage,
  resolveAuditorFallbackPolicy,
  resolveBackgroundSettings,
  summarizeFeatureSetExpectation,
  type AgentFeature,
  type AgentModel,
  type AgentSettings as Settings,
  type AgentTeamProfile,
  type EvalModelHint,
  type FeatureSetExpectation,
  type QualityTier,
  type SpeedTier,
} from "@/lib/agent-settings";
import type { UsageSummary } from "@/lib/agent-trace-types";

// What each platform preset does, shown as a second line in its menu.
const PRESET_HINTS: Record<string, string> = {
  recommended: "Best Low-effort model per feature, any provider",
  low: "Every feature on the single baseline model",
  balanced: "After medium/high comparison testing",
  optimal: "After medium/high comparison testing",
  thirsty: "After medium/high comparison testing",
  custom: "Choose the model and effort for each feature",
};
// Captions that read better than the shared feature descriptions here.
const FEATURE_CAPTIONS: Partial<Record<string, string>> = {
  reference: "Look up language APIs and syntax during practice.",
};

function ExpectationPills({
  qualityTier,
  qualityLabel,
  speedTier,
  speedLabel,
}: {
  qualityTier: QualityTier;
  qualityLabel: string;
  speedTier?: SpeedTier;
  speedLabel?: string;
}) {
  return (
    <>
      <span className={`eval-pill is-quality-${qualityTier}`}>
        {qualityLabel} quality
      </span>
      {speedTier && speedLabel && (
        <span className={`eval-pill is-speed-${speedTier}`}>{speedLabel}</span>
      )}
    </>
  );
}

export default function AgentSettings({
  policy, onPolicyChange,
  allowance, allowanceNow, loadingAllowance, onRetryAllowance,
  onOpenUsage,
}: {
  policy?: PlatformContext["aiConfiguration"];
  /** The host's reading of this account's AI allowance, when it meters one. */
  allowance?: AiAllowance | null;
  allowanceNow?: number;
  loadingAllowance?: boolean;
  onRetryAllowance?: () => void;
  onPolicyChange?: (policy: NonNullable<PlatformContext["aiConfiguration"]>) => void;
  onOpenUsage?: () => void;
}) {
  const [settings, setSettings] = useState<Settings>();
  const [baseline, setBaseline] = useState<Settings>();
  const [saved, setSaved] = useState("");
  const [models, setModels] = useState<AgentModel[]>([]);
  const [modelHints, setModelHints] = useState<Record<string, EvalModelHint>>({});
  const [usage, setUsage] = useState<UsageSummary>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [loadError, setLoadError] = useState("");
  const [notice, setNotice] = useState("");
  const managed = policy?.mode === "managed";
  async function changeMode(mode: "custom" | "managed", allowManagedFallback: boolean) {
    setBusy(true);
    setError("");
    try {
      const result = await api("/api/agent/settings", { action: "set-ai-preferences", mode, allowManagedFallback });
      onPolicyChange?.(result.aiConfiguration);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save AI preferences.");
    } finally {
      setBusy(false);
    }
  }
  const load = async () => {
    if (managed) return;
    setLoadError("");
    setBusy(true);
    setError("");
    try {
      const [data, usageData] = await Promise.all([
        api("/api/agent/settings"),
        api("/api/diagnostics?usage=1&mode=practice").catch(() => undefined),
      ]);
      setSettings(data.settings);
      setBaseline(data.baseline);
      setSaved(JSON.stringify(data.settings));
      setModels(data.models);
      setModelHints(data.modelHints ?? {});
      if (usageData) setUsage(usageData);
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      if (settings) setError(message);
      else setLoadError(message || "Try again.");
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, [managed]);
  const custom = settings?.preset === "custom";
  type FeatureHintKind = "default" | "auditor" | "reference" | "evaluation";
  const selectHintText = (
    hint: EvalModelHint | undefined,
    kind: FeatureHintKind,
  ): string | undefined => {
    if (!hint) return undefined;
    if (kind === "auditor") return hint.auditorSummaryText ?? hint.summaryText;
    if (kind === "reference") return hint.referenceSummaryText ?? hint.summaryText;
    if (kind === "evaluation") {
      return (
        hint.evaluationSummaryText ??
        hint.debriefSummaryText ??
        hint.ratingSummaryText ??
        hint.summaryText
      );
    }
    return hint.summaryText;
  };
  // Option labels stay the plain model name (what the closed picker shows);
  // the per-role eval benchmark renders as a second line inside the menu.
  const groupedModels = (() => {
    const groups = new Map<string, { value: string; label: string }[]>();
    for (const m of models) {
      const groupName = m.providerLabel ?? "Connected runtime";
      let items = groups.get(groupName);
      if (!items) {
        items = [];
        groups.set(groupName, items);
      }
      items.push({ value: m.model, label: m.name });
    }
    return [...groups.entries()].map(([group, items]) => ({ group, items }));
  })();
  const renderModelOption =
    (featureId: AgentFeature) =>
    ({ option }: { option: { value: string; label: string } }) => {
      const hint = modelHints[option.value];
      const exp = expectationForModel(hint, featureId);
      const kind: FeatureHintKind =
        featureId === "auditor"
          ? "auditor"
          : featureId === "reference"
            ? "reference"
            : featureId === "evaluation"
              ? "evaluation"
              : "default";
      const subText = exp?.metricText ?? selectHintText(hint, kind);
      return (
        <div className="model-option">
          <span className="model-option-name">
            <span>{option.label}</span>
            {exp && (
              <ExpectationPills
                qualityTier={exp.qualityTier}
                qualityLabel={exp.qualityLabel}
                speedTier={exp.speedTier}
                speedLabel={exp.speedLabel}
              />
            )}
          </span>
          {subText && <span className="model-option-hint">{subText}</span>}
        </div>
      );
    };
  const teamProfiles = availableTeamProfiles(models);
  const recommendedProfile = teamProfiles.find((p) => p.recommended);
  const matchesProfile = (profile: AgentTeamProfile) =>
    settings?.preset === "custom" &&
    agentFeatures.every(
      (f) =>
        settings.features[f.id].model === profile.features[f.id].model &&
        settings.features[f.id].effort === profile.features[f.id].effort,
    );
  const activeProfile = teamProfiles.find(matchesProfile);
  const activeProfileExp = activeProfile
    ? summarizeFeatureSetExpectation(activeProfile.features, modelHints)
    : undefined;
  const presetSelectValue =
    settings?.preset === "low"
      ? "low"
      : recommendedProfile && matchesProfile(recommendedProfile)
        ? "recommended"
        : "custom";
  const presetExpectations: Partial<Record<string, FeatureSetExpectation>> = {
    recommended: recommendedProfile
      ? summarizeFeatureSetExpectation(recommendedProfile.features, modelHints)
      : undefined,
    low: baseline
      ? summarizeFeatureSetExpectation(baseline.features, modelHints)
      : undefined,
    custom: settings
      ? summarizeFeatureSetExpectation(settings.features, modelHints)
      : undefined,
  };
  const activePresetExp = presetExpectations[presetSelectValue];
  const applyTeamProfile = (profile: AgentTeamProfile) => {
    if (!settings) return;
    setNotice("");
    setSettings({
      ...settings,
      preset: "custom",
      features: structuredClone(profile.features),
    });
  };
  const save = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const data = await api("/api/agent/settings", settings);
      setSettings(data.settings);
      setSaved(JSON.stringify(data.settings));
      setNotice(
        "Saved. These settings apply to every new session and agent request.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const lockedInput = !custom
    ? {
        input: {
          color: "var(--mantine-color-text)",
          opacity: 0.85,
        },
      }
    : undefined;
  const dirty = !!settings && JSON.stringify(settings) !== saved;
  useManagedToast(
    "agent-settings-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          renderKey: String(busy),
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss settings error",
          onDismiss: () => setError(""),
          content: (
            <>
              <span>Settings unavailable: {error} </span>
              <button
                type="button"
                className="overlay-toast-link"
                disabled={busy}
                onClick={() => void load()}
              >
                Retry
              </button>
            </>
          ),
        }
      : null,
  );
  return (
    <div className="settings-subpage general-settings">
      <Stack gap="md">
        <Paper withBorder className="settings-card settings-rows">
          {policy && (
            <div className="settings-row settings-row-stack">
              <Title order={2} className="settings-row-title">
                AI mode
              </Title>
              <div className="settings-checks">
                <Checkbox
                  classNames={{ description: "settings-check-description" }}
                  label={`Use ${policy.label}`}
                  description="This setting applies to all profiles. Turn it off to choose your own provider for Cue, your coding coach."
                  checked={managed}
                  disabled={busy}
                  onChange={(e) =>
                    void changeMode(
                      e.currentTarget.checked ? "managed" : "custom",
                      policy.allowManagedFallback,
                    )
                  }
                />
                {!managed && (
                  <Checkbox
                    label={`Fall back to ${policy.label} when my provider is unavailable`}
                    checked={policy.allowManagedFallback}
                    disabled={busy}
                    onChange={(e) =>
                      void changeMode("custom", e.currentTarget.checked)
                    }
                  />
                )}
              </div>
            </div>
          )}
          {policy && loadingAllowance && (
            <div className="settings-row settings-row-stack usage-loading" role="status" aria-label="Loading AI usage" aria-busy="true">
              <div className="settings-row-text">
                <Title order={2} className="settings-row-title">Usage</Title>
                <div className="usage-intro-placeholder" aria-hidden="true">
                  <span className="loading-shape" />
                  <span className="loading-shape" />
                </div>
              </div>
              <AllowanceRowsSkeleton />
            </div>
          )}
          {policy && onRetryAllowance && (
            <div className="settings-row">
              <Text className="settings-help" role="status">AI usage is unavailable.</Text>
              <Button size="compact-sm" variant="default" onClick={onRetryAllowance}>Retry</Button>
            </div>
          )}
          {policy && allowance && (
            <div className="settings-row settings-row-stack">
              <div className="settings-row-text">
                <Title order={2} className="settings-row-title">
                  Usage
                </Title>
                <Text className="settings-help">
                  Your {policy.label} allowance is shared across profiles.
                  {!managed && ` Only AI use that falls back to ${policy.label} counts.`}
                  {allowance.preview && " During preview, we track usage without enforcing the limits shown here."}
                </Text>
              </div>
              <AiAllowanceDetails allowance={allowance} now={allowanceNow ?? Date.now()} />
            </div>
          )}
          {!managed && !settings && (loadError ? (
            <div className="settings-row">
              <Text className="settings-help" role="status">Couldn’t load model settings. {loadError}</Text>
              <Button size="compact-sm" variant="default" disabled={busy} onClick={() => void load()}>
                Retry model settings
              </Button>
            </div>
          ) : (
            <LoadingRows label="Loading model settings" rows={1} />
          ))}
          {!managed && settings && (
            <div className="settings-row">
              <div className="settings-row-text">
                <Title order={2} className="settings-row-title">
                  Platform preset
                </Title>
                <Text className="settings-help">
                  How each feature picks its model; Custom lets you choose per
                  feature.
                </Text>
                {activePresetExp && (
                  <Text
                    className="settings-caption"
                    title={`Expected across features: ${activePresetExp.compactText}`}
                  >
                    Expected: {activePresetExp.compactText}
                  </Text>
                )}
              </div>
              <Select
                aria-label="Platform preset"
                className="settings-row-control"
                value={presetSelectValue}
                disabled={busy}
                allowDeselect={false}
                maxDropdownHeight={360}
                comboboxProps={{
                  classNames: {
                    dropdown: "settings-dropdown settings-preset-dropdown",
                  },
                }}
                renderOption={({ option }) => {
                  const hint = PRESET_HINTS[option.value];
                  const exp = presetExpectations[option.value];
                  return (
                    <div className="model-option">
                      <span className="model-option-name">
                        <span>{option.label}</span>
                        {exp && (
                          <ExpectationPills
                            qualityTier={exp.qualityTier}
                            qualityLabel={exp.qualityLabel}
                            speedTier={exp.speedTier}
                            speedLabel={exp.speedLabel}
                          />
                        )}
                      </span>
                      {(exp?.detailText || hint) && (
                        <span className="model-option-hint">
                          {exp?.detailText ?? hint}
                        </span>
                      )}
                    </div>
                  );
                }}
                data={[
                  ...(recommendedProfile
                    ? [
                        {
                          value: "recommended",
                          label: recommendedProfile.label,
                        },
                      ]
                    : []),
                  ...agentPresets.map((p) => ({
                    value: p.value,
                    label:
                      p.value === "low" && recommendedProfile
                        ? "Low (Single baseline)"
                        : p.label,
                    disabled: !p.enabled,
                  })),
                ]}
                onChange={(v) => {
                  setNotice("");
                  if (v === "recommended" && recommendedProfile) {
                    applyTeamProfile(recommendedProfile);
                  }
                  if (v === "low" && baseline) {
                    const nextBg = normalizeBackgroundSettings(
                      settings.background,
                    );
                    const nextLang = normalizeDefaultLanguage(
                      settings.defaultLanguage,
                    );
                    setSettings({
                      ...structuredClone(baseline),
                      ...(nextBg ? { background: nextBg } : {}),
                      ...(nextLang ? { defaultLanguage: nextLang } : {}),
                    });
                  }
                  if (v === "custom")
                    setSettings({ ...settings, preset: "custom" });
                }}
              />
            </div>
          )}
        </Paper>
        {!managed && !settings && !loadError && <LoadingRows rows={6} />}
        {!managed && settings && (
          <>
            <Paper withBorder className="settings-card">
              <div className="settings-card-heading">
                <Title order={3} className="settings-section-title">
                  Background &amp; usage controls
                </Title>
                <Text className="settings-help">
                  On by default for richer coaching. Turn either off to save
                  plan quota or API spend.
                </Text>
              </div>
              <div className="settings-checks">
                <Checkbox
                  classNames={{ description: "settings-check-description" }}
                  label="Background analysis while solving"
                  description="Saves private stretch summaries, documentation lookups, and candidate questions at natural milestones while you code. Test sessions count under Test usage."
                  checked={resolveBackgroundSettings(settings).solvingAnalysis}
                  disabled={busy}
                  onChange={(e) => {
                    setNotice("");
                    const current = resolveBackgroundSettings(settings);
                    const next = normalizeBackgroundSettings({
                      ...current,
                      solvingAnalysis: e.currentTarget.checked,
                    });
                    const { background: _old, ...rest } = settings;
                    setSettings(next ? { ...rest, background: next } : rest);
                  }}
                />
                <Checkbox
                  classNames={{ description: "settings-check-description" }}
                  label="Prepare review during intake"
                  description="Starts the evidence and question review while you fill out the 3-question reflection form, without a throwaway coach reply. Turn off so skipped reflections use zero calls."
                  checked={resolveBackgroundSettings(settings).preIntakeReview}
                  disabled={busy}
                  onChange={(e) => {
                    setNotice("");
                    const current = resolveBackgroundSettings(settings);
                    const next = normalizeBackgroundSettings({
                      ...current,
                      preIntakeReview: e.currentTarget.checked,
                    });
                    const { background: _old, ...rest } = settings;
                    setSettings(next ? { ...rest, background: next } : rest);
                  }}
                />
              </div>
              {usage &&
                (() => {
                  const fiveHour = usage.windows.find(
                    (w) => w.windowKey === "last5h",
                  );
                  const thirtyDay = usage.windows.find(
                    (w) => w.windowKey === "last30d",
                  );
                  if (!fiveHour || !thirtyDay) return null;
                  return (
                    <Text className="settings-caption settings-usage">
                      Practice usage: Last 5h: {fiveHour.calls.toLocaleString()}{" "}
                      calls ({fiveHour.totalTokens.toLocaleString()} tokens) ·
                      Last 30d: {thirtyDay.calls.toLocaleString()} calls (
                      {thirtyDay.totalTokens.toLocaleString()} tokens
                      {thirtyDay.sessions
                        ? `, avg ${thirtyDay.avgCallsPerSession} calls/session`
                        : ""}
                      ). Open{" "}
                      {onOpenUsage ? (
                        <Anchor
                          component="button"
                          className="settings-inline-link"
                          onClick={onOpenUsage}
                        >
                          Agents → Usage
                        </Anchor>
                      ) : (
                        "Agents → Usage"
                      )}{" "}
                      for full feature and stage breakdowns.
                    </Text>
                  );
                })()}
            </Paper>
            <Paper withBorder className="settings-card">
              <div className="settings-card-heading">
                <div className="feature-heading-title">
                  <Title order={3} className="settings-section-title">
                    Feature configuration
                  </Title>
                  <Badge variant="light">
                    {recommendedProfile && matchesProfile(recommendedProfile)
                      ? "Best Balance"
                      : custom
                        ? "Custom controls"
                        : "Set by Low"}
                  </Badge>
                </div>
                <Text className="settings-help">
                  Any discovered model per feature. Changes apply to the next
                  request; a running reply keeps its settings.{" "}
                  <Anchor
                    href="/docs/leaderboards"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="settings-inline-link"
                  >
                    View model leaderboards and evals
                    <ArrowUpRight size={14} className="inline-link-icon" aria-hidden="true" />
                  </Anchor>
                </Text>
              </div>
              <div className="feature-table">
                {teamProfiles.length > 0 && (
                  <div className="feature-row team-profile-row">
                    <div className="feature-row-text">
                      <Title order={4} className="feature-row-title">
                        Team profile
                      </Title>
                      <Text className="settings-caption">
                        {activeProfile
                          ? activeProfile.philosophy
                          : "Eval-tuned pairings at Low effort. Applying one switches to Custom."}
                      </Text>
                      {activeProfileExp && (
                        <Text
                          className="settings-caption"
                          title={`Expected across roles: ${activeProfileExp.compactText}`}
                        >
                          Expected: {activeProfileExp.compactText}
                        </Text>
                      )}
                    </div>
                    <Select
                      aria-label="Team profile"
                      placeholder="Apply a team profile…"
                      value={activeProfile?.id ?? null}
                      disabled={busy}
                      allowDeselect={false}
                      maxDropdownHeight={360}
                      comboboxProps={{
                        classNames: {
                          dropdown: "settings-dropdown settings-model-dropdown",
                        },
                      }}
                      data={teamProfiles.map((profile) => ({
                        value: profile.id,
                        label: profile.label,
                      }))}
                      renderOption={({ option }) => {
                        const profile = teamProfiles.find(
                          (t) => t.id === option.value,
                        );
                        const exp = profile
                          ? summarizeFeatureSetExpectation(
                              profile.features,
                              modelHints,
                            )
                          : undefined;
                        return (
                          <div className="model-option">
                            <span className="model-option-name">
                              <span>{option.label}</span>
                              {profile && (
                                <span className="model-option-tag">
                                  {profile.provider}
                                </span>
                              )}
                              {exp && (
                                <ExpectationPills
                                  qualityTier={exp.qualityTier}
                                  qualityLabel={exp.qualityLabel}
                                  speedTier={exp.speedTier}
                                  speedLabel={exp.speedLabel}
                                />
                              )}
                            </span>
                            {exp?.detailText && (
                              <span className="model-option-hint">
                                {exp.detailText}
                              </span>
                            )}
                            {profile && (
                              <span className="model-option-hint">
                                {profile.philosophy}
                              </span>
                            )}
                          </div>
                        );
                      }}
                      onChange={(v) => {
                        const profile = teamProfiles.find((t) => t.id === v);
                        if (profile) applyTeamProfile(profile);
                      }}
                    />
                    <span />
                  </div>
                )}
                <div className="feature-table-head" aria-hidden="true">
                  <span>Feature</span>
                  <span>Model</span>
                  <span>Reasoning effort</span>
                </div>
                {agentFeatures.map((feature) => {
                  const choice = settings.features[feature.id];
                  const selectedModel = models.find(
                    (m) => m.model === choice.model,
                  );
                  const hint = modelHints[choice.model];
                  const hintKind: FeatureHintKind =
                    feature.id === "auditor"
                      ? "auditor"
                      : feature.id === "reference"
                        ? "reference"
                        : feature.id === "evaluation"
                          ? "evaluation"
                          : "default";
                  const hintText = selectHintText(hint, hintKind);
                  const exp = expectationForModel(hint, feature.id);
                  return (
                    <div key={feature.id} className="feature-row">
                      <div className="feature-row-text">
                        <Title order={4} className="feature-row-title">
                          {feature.label}
                        </Title>
                        <Text className="settings-caption">
                          {FEATURE_CAPTIONS[feature.id] ?? feature.description}
                        </Text>
                      </div>
                      <div className="feature-model">
                        <Select
                          aria-label={`${feature.label} model`}
                          title={selectedModel ? undefined : choice.model}
                          value={choice.model}
                          disabled={!custom || busy}
                          styles={lockedInput}
                          searchable
                          allowDeselect={false}
                          maxDropdownHeight={320}
                          comboboxProps={{
                            classNames: {
                              dropdown:
                                "settings-dropdown settings-model-dropdown",
                            },
                          }}
                          renderOption={renderModelOption(feature.id)}
                          data={[
                            ...groupedModels,
                            ...(!selectedModel
                              ? [
                                  {
                                    group: "Saved selection",
                                    items: [
                                      {
                                        value: choice.model,
                                        label:
                                          choice.model.replace(
                                            /^openai-compat\//,
                                            "",
                                          ) + " (unavailable)",
                                      },
                                    ],
                                  },
                                ]
                              : []),
                          ]}
                          onChange={(v) => {
                            const m = models.find((m) => m.model === v);
                            if (!m) return;
                            setNotice("");
                            setSettings({
                              ...settings,
                              features: {
                                ...settings.features,
                                [feature.id]: {
                                  model: m.model,
                                  effort: m.efforts.includes(choice.effort)
                                    ? choice.effort
                                    : m.efforts.includes("low")
                                      ? "low"
                                      : m.efforts[0],
                                },
                              },
                            });
                          }}
                        />
                        {(exp || hintText || selectedModel) && (
                          <Text
                            className="settings-caption feature-model-hint"
                            title={
                              exp?.rawBenchmark
                                ? `Eval benchmark: ${exp.rawBenchmark}`
                                : exp
                                  ? exp.compactText
                                  : hintText
                                    ? `Eval benchmark: ${hintText}`
                                    : "No local eval benchmark recorded for this model yet"
                            }
                          >
                            {exp
                              ? exp.compactText
                              : hintText
                                ? `Eval: ${hintText}`
                                : "Not benchmarked yet"}
                          </Text>
                        )}
                      </div>
                      <Select
                        aria-label={`${feature.label} reasoning effort`}
                        value={choice.effort}
                        disabled={!custom || busy}
                        styles={lockedInput}
                        allowDeselect={false}
                        comboboxProps={{
                          classNames: { dropdown: "settings-dropdown" },
                        }}
                        data={(selectedModel?.efforts ?? [choice.effort]).map(
                          (v) => ({
                            value: v,
                            label: v.charAt(0).toUpperCase() + v.slice(1),
                          }),
                        )}
                        onChange={(v) => {
                          if (v) {
                            setNotice("");
                            setSettings({
                              ...settings,
                              features: {
                                ...settings.features,
                                [feature.id]: { ...choice, effort: v },
                              },
                            });
                          }
                        }}
                      />
                    </div>
                  );
                })}
                {custom && (
                  <div className="feature-row">
                    <div className="feature-row-text">
                      <Title order={4} className="feature-row-title">
                        Auditor fallback policy
                      </Title>
                      <Text className="settings-caption">
                        Used when a custom setup has no evidence verification
                        model.
                      </Text>
                    </div>
                    <Select
                      aria-label="Auditor fallback policy"
                      value={resolveAuditorFallbackPolicy(settings)}
                      disabled={busy}
                      allowDeselect={false}
                      comboboxProps={{
                        classNames: { dropdown: "settings-dropdown" },
                      }}
                      data={[
                        {
                          value: "match-reflection",
                          label: "Match reflection model (default)",
                        },
                        {
                          value: "baseline",
                          label: "Platform baseline model",
                        },
                      ]}
                      onChange={(v) => {
                        if (v !== "match-reflection" && v !== "baseline") {
                          return;
                        }
                        setNotice("");
                        const nextFallback = normalizeAuditorFallbackPolicy(v);
                        const { auditorFallback: _ignored, ...rest } = settings;
                        setSettings({
                          ...rest,
                          ...(nextFallback ? { auditorFallback: nextFallback } : {}),
                        });
                      }}
                    />
                    <span />
                  </div>
                )}
              </div>
            </Paper>
            {/* Sticky save bar only while there is something to say: unsaved
                changes, or the confirmation after a save. */}
            {(dirty || notice) && (
              <div className="settings-savebar" data-dirty={dirty || undefined}>
                <Text
                  size="sm"
                  role="status"
                  className="settings-savebar-status"
                >
                  {dirty ? "Unsaved changes" : notice}
                </Text>
                <Button onClick={save} loading={busy} disabled={busy || !dirty}>
                  Save settings
                </Button>
              </div>
            )}
          </>
        )}
      </Stack>
    </div>
  );
}
