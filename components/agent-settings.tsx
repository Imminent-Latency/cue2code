"use client";
import { useEffect, useState } from "react";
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
import { api } from "@/lib/browser";
import {
  agentFeatures,
  agentPresets,
  availableTeamProfiles,
  normalizeAuditorFallbackPolicy,
  normalizeBackgroundSettings,
  normalizeDefaultLanguage,
  resolveAuditorFallbackPolicy,
  resolveBackgroundSettings,
  type AgentModel,
  type AgentSettings as Settings,
  type AgentTeamProfile,
  type EvalModelHint,
} from "@/lib/agent-settings";
import type { LanguageId } from "@/lib/languages";
import type { UsageSummary } from "@/lib/agent-trace-types";

export default function AgentSettings({
  language = "java",
  profileName,
  onLanguageChange,
  onOpenUsage,
}: {
  language?: LanguageId;
  profileName?: string;
  onLanguageChange?: (lang: LanguageId) => Promise<void> | void;
  onOpenUsage?: () => void;
} = {}) {
  const [settings, setSettings] = useState<Settings>();
  const [baseline, setBaseline] = useState<Settings>();
  const [saved, setSaved] = useState("");
  const [models, setModels] = useState<AgentModel[]>([]);
  const [modelHints, setModelHints] = useState<Record<string, EvalModelHint>>({});
  const [usage, setUsage] = useState<UsageSummary>();
  const [busy, setBusy] = useState(false);
  const [langBusy, setLangBusy] = useState(false);
  const [langNotice, setLangNotice] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = async () => {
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
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  useEffect(() => {
    void load();
  }, []);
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
  const buildGroupedModels = (kind: FeatureHintKind) => {
    const groups = new Map<string, { value: string; label: string }[]>();
    for (const m of models) {
      const groupName = m.providerLabel ?? "Connected runtime";
      let items = groups.get(groupName);
      if (!items) {
        items = [];
        groups.set(groupName, items);
      }
      const hint = modelHints[m.model];
      const hintLabel = selectHintText(hint, kind);
      items.push({
        value: m.model,
        label: hintLabel ? `${m.name} (${hintLabel})` : m.name,
      });
    }
    return [...groups.entries()].map(([group, items]) => ({ group, items }));
  };
  const groupedModels = buildGroupedModels("default");
  const groupedAuditorModels = buildGroupedModels("auditor");
  const groupedReferenceModels = buildGroupedModels("reference");
  const groupedEvaluationModels = buildGroupedModels("evaluation");
  const teamProfiles = availableTeamProfiles(models);
  const recommendedProfile = teamProfiles.find((p) => p.recommended);
  const matchesProfile = (profile: AgentTeamProfile) =>
    settings?.preset === "custom" &&
    agentFeatures.every(
      (f) =>
        settings.features[f.id].model === profile.features[f.id].model &&
        settings.features[f.id].effort === profile.features[f.id].effort,
    );
  const presetSelectValue =
    settings?.preset === "low"
      ? "low"
      : recommendedProfile && matchesProfile(recommendedProfile)
        ? "recommended"
        : "custom";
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
  const handleLanguageChange = async (value: LanguageId) => {
    setLangBusy(true);
    setLangNotice("");
    setError("");
    try {
      await onLanguageChange?.(value);
      setLangNotice(
        profileName
          ? `Practice language updated for ${profileName}.`
          : "Practice language updated.",
      );
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLangBusy(false);
    }
  };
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
      <p className="subpage-description">
        Profile language and AI learning team preferences. Custom gives you
        control over each feature.
      </p>
      <Stack gap="md">
        <Paper withBorder className="settings-card settings-rows">
          <div className="settings-row">
            <div className="settings-row-text">
              <Title order={2} className="settings-row-title">
                Practice language
              </Title>
              <Text className="settings-help">
                Used across new assessments, daily problem recommendations, and
                editor checks{profileName ? ` for ${profileName}` : ""}.
              </Text>
              {langNotice && (
                <Text className="settings-caption" role="status">
                  {langNotice}
                </Text>
              )}
            </div>
            <SegmentedControl
              aria-label="Practice language"
              value={language}
              disabled={langBusy}
              data={[
                { value: "java", label: "Java 25" },
                { value: "cpp", label: "C++26" },
              ]}
              onChange={(value) => {
                void handleLanguageChange(value as LanguageId);
              }}
            />
          </div>
          {!settings && !error && (
            <div className="settings-row">
              <Text className="settings-help">Loading settings…</Text>
            </div>
          )}
          {settings && (
            <div className="settings-row">
              <div className="settings-row-text">
                <Title order={2} className="settings-row-title">
                  Platform preset
                </Title>
                <Text className="settings-help">
                  Best Balance (Default) routes each feature to the top Low-effort
                  model across connected providers; Low pins every feature to the
                  single baseline model. Balanced, Optimal, and Thirsty follow
                  after medium/high comparison testing.
                </Text>
              </div>
              <Select
                aria-label="Platform preset"
                className="settings-row-control"
                value={presetSelectValue}
                disabled={busy}
                allowDeselect={false}
                comboboxProps={{
                  classNames: { dropdown: "settings-dropdown" },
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
        {settings && (
          <>
            <Paper withBorder className="settings-card">
              <div className="settings-card-heading">
                <Title order={3} className="settings-section-title">
                  Background &amp; usage controls
                </Title>
                <Text className="settings-help">
                  On by default for faster, richer coaching. Turn either off to
                  conserve plan quota or API spend.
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
              {teamProfiles.length > 0 && (
                <>
                  {/* Each profile's own caption names its model pairing. */}
                  <div className="settings-card-heading">
                    <Title order={3} className="settings-section-title">
                      Role-paired team profiles (Low effort)
                    </Title>
                  </div>
                  <div className="team-profiles">
                    {teamProfiles.map((profile) => {
                      const active = matchesProfile(profile);
                      return (
                        <div
                          key={profile.id}
                          className="team-profile"
                          data-active={active || undefined}
                        >
                          <div className="team-profile-text">
                            <div className="team-profile-title">
                              <Text fw={600} className="team-profile-name">
                                {profile.label}
                              </Text>
                              {profile.recommended && (
                                <Badge variant="light" color="blue">
                                  Recommended
                                </Badge>
                              )}
                              <Badge
                                variant="light"
                                color={active ? "teal" : "gray"}
                              >
                                {active ? "Active" : profile.provider}
                              </Badge>
                            </div>
                            <Text className="settings-caption">
                              {profile.philosophy}
                            </Text>
                          </div>
                          {!active && (
                            <Button
                              size="xs"
                              variant="default"
                              className="team-profile-action"
                              disabled={busy}
                              onClick={() => applyTeamProfile(profile)}
                            >
                              {`Use ${profile.label}`}
                            </Button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
              <div
                className={
                  teamProfiles.length > 0
                    ? "settings-card-heading feature-heading divided"
                    : "settings-card-heading feature-heading"
                }
              >
                <div>
                  <Title order={3} className="settings-section-title">
                    Feature configuration
                  </Title>
                  <Text className="settings-help">
                    Mix any discovered Codex, Claude, Antigravity (Gemini), or
                    OpenAI-compatible model per feature. Changes apply to the
                    next request; a running reply keeps its settings.
                  </Text>
                </div>
                <Badge variant="light">
                  {recommendedProfile && matchesProfile(recommendedProfile)
                    ? "Best Balance"
                    : custom
                      ? "Custom controls"
                      : "Set by Low"}
                </Badge>
              </div>
              <div className="feature-table">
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
                  const selectGroups =
                    hintKind === "auditor"
                      ? groupedAuditorModels
                      : hintKind === "reference"
                        ? groupedReferenceModels
                        : hintKind === "evaluation"
                          ? groupedEvaluationModels
                          : groupedModels;
                  return (
                    <div key={feature.id} className="feature-row">
                      <div className="feature-row-text">
                        <Title order={4} className="feature-row-title">
                          {feature.label}
                        </Title>
                        <Text className="settings-caption">
                          {feature.description}
                        </Text>
                        {hintText && (
                          <Text className="settings-caption">
                            {`Eval benchmark: ${hintText}`}
                          </Text>
                        )}
                      </div>
                      <Select
                        aria-label={`${feature.label} model`}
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
                        data={[
                          ...selectGroups,
                          ...(!selectedModel
                            ? [
                                {
                                  group: "Saved selection",
                                  items: [
                                    {
                                      value: choice.model,
                                      label: choice.model + " (unavailable)",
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
                        Fallback if a custom configuration omits an explicit
                        evidence verification model.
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
