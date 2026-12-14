"use client";

import { useEffect, useState } from "react";
import {
  Button as MantineButton,
  PasswordInput,
  Switch,
  TextInput,
} from "@mantine/core";
import { ChevronRight, KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import type { PublicOpenAiCompatProvider } from "@/lib/openai-compat-store";
import type { LocalOllamaConnection } from "@/lib/local-ollama-bridge";
import { Button, Panel } from "./ui";
import { ConnectionLine } from "./connections-view";

type DraftState = {
  name: string;
  baseUrl: string;
  enabled: boolean;
  apiKey: string;
  clearApiKey: boolean;
  modelsText: string;
};

type TestState = {
  ok: boolean;
  detail: string;
  models: string[];
};

function keyStatus(p: PublicOpenAiCompatProvider): {
  label: string;
  ok: boolean;
} {
  if (p.apiKeySource === "env" && p.envVarName)
    return { label: `Env key · ${p.envVarName}`, ok: true };
  if (p.apiKeySource === "saved")
    return { label: `Saved key · ${p.apiKeyPreview ?? "••••"}`, ok: true };
  if (p.apiKeyRequired)
    return {
      label: p.envVarName ? `Needs key · ${p.envVarName}` : "Needs key",
      ok: false,
    };
  return { label: "No key needed", ok: true };
}

function hostOf(url: string): string {
  try {
    const u = new URL(url);
    return u.host + (u.pathname === "/" ? "" : u.pathname);
  } catch {
    return url;
  }
}

function makeDraft(p: PublicOpenAiCompatProvider): DraftState {
  return {
    name: p.name,
    baseUrl: p.baseUrl,
    enabled: p.enabled,
    apiKey: "",
    clearApiKey: false,
    modelsText: p.models.join(", "),
  };
}

export default function OpenAiProvidersCard({
  localOllamaConnection,
  onProvidersChanged,
  onOpenExtensionSetup,
  onRecheckExtension,
}: {
  localOllamaConnection?: LocalOllamaConnection;
  onProvidersChanged?: () => void;
  onOpenExtensionSetup?: () => void;
  onRecheckExtension?: () => void;
}) {
  const [providers, setProviders] = useState<PublicOpenAiCompatProvider[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showCustomForm, setShowCustomForm] = useState(false);
  // Presentational only: which provider row is expanded to its form.
  const [openId, setOpenId] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState({
    id: "",
    name: "",
    baseUrl: "",
    apiKey: "",
    modelsText: "",
  });

  const applyList = (list: PublicOpenAiCompatProvider[]) => {
    setProviders(list);
    setDrafts(Object.fromEntries(list.map((p) => [p.id, makeDraft(p)])));
  };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const data = await api("/api/agent/providers");
      applyList(data.providers ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const updateDraft = (id: string, patch: Partial<DraftState>) => {
    setDrafts((prev) => ({
      ...prev,
      [id]: { ...(prev[id] ?? { name: "", baseUrl: "", enabled: false, apiKey: "", clearApiKey: false, modelsText: "" }), ...patch },
    }));
  };

  const saveProvider = async (p: PublicOpenAiCompatProvider) => {
    const draft = drafts[p.id];
    if (!draft) return;
    setBusyId(p.id);
    setError("");
    setNotice("");
    try {
      const models = draft.modelsText
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean);
      const data = await api("/api/agent/providers", {
        action: "save",
        provider: {
          id: p.id,
          name: draft.name.trim() || p.name,
          baseUrl: draft.baseUrl.trim(),
          enabled: draft.enabled,
          ...(draft.apiKey.trim() ? { apiKey: draft.apiKey.trim() } : {}),
          ...(draft.clearApiKey ? { clearApiKey: true } : {}),
          ...(models.length ? { models } : {}),
          structuredOutputs: p.structuredOutputs,
        },
      });
      applyList(data.providers ?? []);
      setNotice(`Saved ${draft.name.trim() || p.name}.`);
      onProvidersChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const testProvider = async (p: PublicOpenAiCompatProvider) => {
    setBusyId(p.id);
    setError("");
    setNotice("");
    try {
      const res = await api("/api/agent/providers", {
        action: "test",
        id: p.id,
      });
      setTests((prev) => ({ ...prev, [p.id]: res }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const deleteProvider = async (id: string) => {
    setBusyId(id);
    setError("");
    setNotice("");
    try {
      const data = await api("/api/agent/providers", {
        action: "delete",
        id,
      });
      applyList(data.providers ?? []);
      setNotice("Provider configuration removed.");
      onProvidersChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const createCustom = async () => {
    setBusyId("custom-new");
    setError("");
    setNotice("");
    try {
      const models = customDraft.modelsText
        .split(",")
        .map((m) => m.trim())
        .filter(Boolean);
      const data = await api("/api/agent/providers", {
        action: "save",
        provider: {
          id: customDraft.id.trim().toLowerCase(),
          name: customDraft.name.trim(),
          baseUrl: customDraft.baseUrl.trim(),
          enabled: true,
          ...(customDraft.apiKey.trim()
            ? { apiKey: customDraft.apiKey.trim() }
            : {}),
          ...(models.length ? { models } : {}),
        },
      });
      applyList(data.providers ?? []);
      setCustomDraft({ id: "", name: "", baseUrl: "", apiKey: "", modelsText: "" });
      setShowCustomForm(false);
      setNotice("Custom OpenAI-compatible provider saved.");
      onProvidersChanged?.();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusyId(null);
    }
  };

  const appendDiscoveredModel = (providerId: string, modelId: string) => {
    const draft = drafts[providerId];
    if (!draft) return;
    const existing = draft.modelsText
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (existing.includes(modelId)) return;
    updateDraft(providerId, {
      modelsText: [...existing, modelId].join(", "),
    });
  };

  // Ready = enabled and either holds a key or needs none (local Ollama).
  const readyCount = providers.filter(
    (p) => p.enabled && (p.hasApiKey || !p.apiKeyRequired),
  ).length;

  useManagedToast(
    "openai-providers-error",
    error
      ? {
          variant: "error",
          role: "alert",
          contentKey: error,
          durationMs: null,
          dismissible: true,
          dismissLabel: "Dismiss provider error",
          onDismiss: () => setError(""),
          content: error,
        }
      : null,
  );
  useManagedToast(
    "openai-providers-notice",
    notice
      ? {
          variant: "success",
          role: "status",
          contentKey: notice,
          durationMs: DEFAULT_TOAST_DURATION_MS,
          dismissible: true,
          dismissLabel: "Dismiss provider notice",
          onDismiss: () => setNotice(""),
          content: notice,
        }
      : null,
  );

  const enabledCount = providers.filter((p) => p.enabled).length;
  const isDirty = (p: PublicOpenAiCompatProvider, d: DraftState) =>
    d.enabled !== p.enabled ||
    d.baseUrl.trim() !== p.baseUrl ||
    d.apiKey.trim() !== "" ||
    d.clearApiKey ||
    d.modelsText !== p.models.join(", ");

  return (
    <Panel className="panel connection-card provider-card">
      <span className="connection-icon" aria-hidden="true">
        <KeyRound size={16} />
      </span>
      <div className="connection-main">
        <h2>OpenAI-compatible providers</h2>
        <p>Ollama, OpenRouter, or any Chat Completions API.</p>
      </div>
      <div className="connection-status">
        {loading ? (
          <p className="connection-note">Loading provider config…</p>
        ) : (
          <ConnectionLine
            ok={readyCount > 0}
            label={`${readyCount} of ${providers.length} provider${providers.length === 1 ? "" : "s"} ready`}
            detail={
              readyCount > 0
                ? `${enabledCount} enabled · models available in AI settings`
                : "Enable a provider with a key to add its models"
            }
          />
        )}
      </div>
      <div className="connection-actions">
        <Button
          className="button secondary"
          aria-expanded={showCustomForm}
          onClick={() => setShowCustomForm((v) => !v)}
        >
          <Plus size={16} /> Add endpoint
        </Button>
      </div>
      {(showCustomForm || providers.length > 0) && (
      <div className="connection-setup provider-setup">
        {showCustomForm && (
          <div className="provider-form provider-new">
            <h3 className="provider-form-title">New OpenAI-compatible endpoint</h3>
            <div className="provider-fields">
              <TextInput
                label="Provider slug"
                placeholder="together"
                value={customDraft.id}
                onChange={(e) =>
                  setCustomDraft((d) => ({ ...d, id: e.currentTarget.value }))
                }
              />
              <TextInput
                label="Display name"
                placeholder="Together AI"
                value={customDraft.name}
                onChange={(e) =>
                  setCustomDraft((d) => ({ ...d, name: e.currentTarget.value }))
                }
              />
              <TextInput
                className="provider-field-wide"
                label="Base URL (ending before /chat/completions)"
                placeholder="https://api.together.xyz/v1"
                value={customDraft.baseUrl}
                onChange={(e) =>
                  setCustomDraft((d) => ({
                    ...d,
                    baseUrl: e.currentTarget.value,
                  }))
                }
              />
              <PasswordInput
                data-report-redact="block"
                label="API key (optional)"
                placeholder="sk-..."
                value={customDraft.apiKey}
                onChange={(e) =>
                  setCustomDraft((d) => ({
                    ...d,
                    apiKey: e.currentTarget.value,
                  }))
                }
              />
              <TextInput
                label="Pinned model IDs (comma-separated, optional)"
                placeholder="Qwen/Qwen3-Coder-480B-A35B-Instruct-FP8"
                value={customDraft.modelsText}
                onChange={(e) =>
                  setCustomDraft((d) => ({
                    ...d,
                    modelsText: e.currentTarget.value,
                  }))
                }
              />
            </div>
            <div className="provider-form-actions">
              <Button
                className="button secondary"
                onClick={() => setShowCustomForm(false)}
              >
                Cancel
              </Button>
              <Button
                className="button primary"
                disabled={busyId === "custom-new"}
                onClick={() => void createCustom()}
              >
                Save endpoint
              </Button>
            </div>
          </div>
        )}
        {providers.length > 0 && (
          <ul className="provider-list" aria-label="OpenAI-compatible providers">
            {providers.map((p) => {
              const draft = drafts[p.id] ?? makeDraft(p);
              const testResult = tests[p.id];
              const isBusy = busyId === p.id;
              const open = openId === p.id;
              const key = keyStatus(p);
              const dirty = isDirty(p, draft);
              const pinned = p.models.length;
              const formId = `provider-form-${p.id}`;
              const needsExtension =
                p.requiresExtension ||
                /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(
                  draft.baseUrl.trim(),
                );
              const extensionReady = localOllamaConnection?.kind === "ready";
              const extensionMissing =
                needsExtension &&
                localOllamaConnection &&
                localOllamaConnection.kind !== "ready" &&
                localOllamaConnection.kind !== "checking";
              return (
                <li
                  key={p.id}
                  className="provider-row"
                  data-open={open || undefined}
                >
                  <div className="provider-row-head">
                    <button
                      type="button"
                      className="provider-row-toggle"
                      aria-expanded={open}
                      aria-controls={formId}
                      onClick={() => setOpenId(open ? null : p.id)}
                    >
                      <ChevronRight
                        size={16}
                        className="provider-row-chevron"
                        aria-hidden="true"
                      />
                      <span className="provider-row-name">{p.name}</span>
                      <span className="provider-row-url" title={p.baseUrl}>
                        {hostOf(p.baseUrl)}
                      </span>
                    </button>
                    <span
                      className="provider-key"
                      data-report-redact="block"
                      data-ok={
                        (key.ok && (!needsExtension || !extensionMissing)) ||
                        undefined
                      }
                      title={
                        needsExtension
                          ? extensionMissing
                            ? "Requires Cue2Code Bridge"
                            : `${key.label} · via Cue2Code Bridge`
                          : key.label
                      }
                    >
                      {needsExtension
                        ? extensionMissing
                          ? "Extension required"
                          : extensionReady
                            ? `${key.label} · via extension`
                            : `${key.label} · extension`
                        : key.label}
                    </span>
                    <span className="provider-row-models">
                      {dirty
                        ? "Unsaved changes"
                        : pinned
                          ? `${pinned} pinned model${pinned === 1 ? "" : "s"}`
                          : "Auto model list"}
                    </span>
                    <Switch
                      aria-label={`Enable ${p.name}`}
                      size="sm"
                      checked={draft.enabled}
                      onChange={(e) => {
                        updateDraft(p.id, { enabled: e.currentTarget.checked });
                        setOpenId(p.id);
                      }}
                    />
                  </div>
                  {open && (
                    <div className="provider-form" id={formId}>
                      {needsExtension && (
                        <div className="inline-notice provider-extension-notice">
                          <span>
                            {extensionReady ? (
                              <>
                                Connects through <strong>Cue2Code Bridge</strong>{" "}
                                {localOllamaConnection?.version
                                  ? `(v${localOllamaConnection.version}) `
                                  : ""}
                                so this endpoint works in both local and hosted sessions.
                              </>
                            ) : (
                              <>
                                <strong>Cue2Code Bridge</strong> extension is required to
                                reach localhost endpoints such as Local Ollama in both local
                                and hosted sessions.{" "}
                                {localOllamaConnection?.detail ??
                                  "Install the extension and allow Local Ollama access."}
                              </>
                            )}
                          </span>
                          {!extensionReady && (onOpenExtensionSetup || onRecheckExtension) && (
                            <div className="connection-actions">
                              {onOpenExtensionSetup && (
                                <Button
                                  className="button secondary compact"
                                  onClick={onOpenExtensionSetup}
                                >
                                  Open extension setup
                                </Button>
                              )}
                              {onRecheckExtension && (
                                <Button
                                  className="button secondary compact"
                                  onClick={onRecheckExtension}
                                >
                                  Check again
                                </Button>
                              )}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="provider-fields">
                        <TextInput
                          label="Base URL"
                          value={draft.baseUrl}
                          onChange={(e) =>
                            updateDraft(p.id, { baseUrl: e.currentTarget.value })
                          }
                        />
                        <PasswordInput
                          data-report-redact="block"
                          label="API key (leave blank to keep existing)"
                          placeholder={
                            draft.clearApiKey
                              ? "Saved key will be cleared on save"
                              : p.hasApiKey
                                ? `Current: ${p.apiKeyPreview ?? "configured"}`
                                : p.envVarName
                                  ? `Paste key or export ${p.envVarName}`
                                  : "Optional bearer token"
                          }
                          value={draft.apiKey}
                          onChange={(e) =>
                            updateDraft(p.id, {
                              apiKey: e.currentTarget.value,
                              clearApiKey: false,
                            })
                          }
                        />
                        <TextInput
                          className="provider-field-wide"
                          label="Pinned model IDs (comma-separated, optional)"
                          placeholder={
                            p.id === "ollama-cloud"
                              ? "e.g. qwen3-coder:480b, deepseek-v3.1:671b, gemma4:31b"
                              : p.id === "openrouter"
                                ? "e.g. openai/gpt-4o-mini, anthropic/claude-sonnet-4.5"
                                : "e.g. qwen3:32b"
                          }
                          value={draft.modelsText}
                          onChange={(e) =>
                            updateDraft(p.id, {
                              modelsText: e.currentTarget.value,
                            })
                          }
                        />
                      </div>
                      {testResult && (
                        <div
                          className="provider-test"
                          data-ok={testResult.ok || undefined}
                          role="status"
                        >
                          <p className="provider-test-detail">
                            {testResult.detail}
                          </p>
                          {testResult.models.length > 0 && (
                            <div className="provider-test-models">
                              <span className="provider-test-hint">
                                Add to pinned:
                              </span>
                              {testResult.models.slice(0, 16).map((m) => (
                                <MantineButton
                                  key={m}
                                  size="compact-sm"
                                  variant="light"
                                  className="provider-chip"
                                  onClick={() => appendDiscoveredModel(p.id, m)}
                                >
                                  + {m}
                                </MantineButton>
                              ))}
                            </div>
                          )}
                        </div>
                      )}
                      <div className="provider-form-actions">
                        <Button
                          className="button secondary"
                          disabled={isBusy}
                          onClick={() => void testProvider(p)}
                        >
                          <RefreshCw size={14} /> Test & list models
                        </Button>
                        {p.apiKeySource === "saved" && !draft.clearApiKey && (
                          <Button
                            className="button"
                            disabled={isBusy}
                            onClick={() =>
                              updateDraft(p.id, { apiKey: "", clearApiKey: true })
                            }
                          >
                            Clear saved key
                          </Button>
                        )}
                        {!p.builtIn && (
                          <MantineButton
                            variant="subtle"
                            color="red"
                            className="provider-remove"
                            disabled={isBusy}
                            leftSection={<Trash2 size={14} />}
                            onClick={() => void deleteProvider(p.id)}
                          >
                            Remove
                          </MantineButton>
                        )}
                        <Button
                          className="button primary provider-save"
                          disabled={isBusy}
                          onClick={() => void saveProvider(p)}
                        >
                          Save
                        </Button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        <p className="provider-footnote">
          Localhost endpoints (including Local Ollama) connect through Cue2Code
          Bridge in both local and hosted sessions. Remote endpoints (Ollama Cloud,
          OpenRouter, remote HTTPS) connect directly without the extension. Keys
          stay local in <code>.local/openai-providers.json</code> (mode 0600) or
          env vars.
        </p>
      </div>
      )}
    </Panel>
  );
}
