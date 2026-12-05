"use client";

import { useEffect, useState } from "react";
import {
  Badge,
  Button,
  Group,
  Paper,
  PasswordInput,
  Stack,
  Switch,
  Text,
  TextInput,
} from "@mantine/core";
import { KeyRound, Plus, RefreshCw, Trash2 } from "lucide-react";
import { DEFAULT_TOAST_DURATION_MS, useManagedToast } from "./overlay-toast";
import { api } from "@/lib/browser";
import type { PublicOpenAiCompatProvider } from "@/lib/openai-compat-store";
import { Panel } from "./ui";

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
  onProvidersChanged,
}: {
  onProvidersChanged?: () => void;
}) {
  const [providers, setProviders] = useState<PublicOpenAiCompatProvider[]>([]);
  const [drafts, setDrafts] = useState<Record<string, DraftState>>({});
  const [tests, setTests] = useState<Record<string, TestState>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [showCustomForm, setShowCustomForm] = useState(false);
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

  const readyCount = providers.filter((p) => p.enabled && p.hasApiKey).length;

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

  return (
    <Panel className="panel connection-card">
      <span className="connection-icon" aria-hidden="true">
        <KeyRound size={18} />
      </span>
      <div className="connection-main">
        <h2>OpenAI-compatible providers</h2>
        <p>
          Ollama Cloud, OpenRouter, local Ollama, or custom HTTP APIs using the
          OpenAI Chat Completions standard. Keys stay local in{" "}
          <code>.local/openai-providers.json</code> (mode 0600) or env vars.
        </p>
      </div>
      <div className="connection-status">
        <p className="connection-note">
          {loading
            ? "Loading provider config…"
            : `${readyCount} active API provider${readyCount === 1 ? "" : "s"} configured`}
        </p>
      </div>
      <div className="connection-actions">
        <Button
          className="button secondary"
          onClick={() => setShowCustomForm((v) => !v)}
        >
          <Plus size={15} /> Add custom endpoint
        </Button>
      </div>
      <div className="connection-setup">
        <Stack gap="sm">
          {showCustomForm && (
            <Paper withBorder p="sm" radius="md">
              <Stack gap="xs">
                <Text fw={600} size="sm">
                  New OpenAI-compatible endpoint
                </Text>
                <Group grow align="flex-start">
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
                </Group>
                <TextInput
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
                <Group grow align="flex-start">
                  <PasswordInput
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
                </Group>
                <Group justify="flex-end">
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
                </Group>
              </Stack>
            </Paper>
          )}
          {providers.map((p) => {
            const draft = drafts[p.id] ?? makeDraft(p);
            const testResult = tests[p.id];
            const isBusy = busyId === p.id;
            return (
              <Paper key={p.id} withBorder p="sm" radius="md">
                <Stack gap="xs">
                  <Group justify="space-between" wrap="wrap">
                    <Group gap="xs">
                      <Text fw={600} size="sm">
                        {p.name}
                      </Text>
                      <Badge
                        size="xs"
                        variant="light"
                        color={
                          !p.apiKeyRequired || p.hasApiKey ? "teal" : "gray"
                        }
                      >
                        {p.apiKeySource === "env" && p.envVarName
                          ? `Env key (${p.envVarName})`
                          : p.apiKeySource === "saved"
                            ? `Saved key (${p.apiKeyPreview ?? "••••"})`
                            : p.apiKeyRequired
                              ? `Needs key${p.envVarName ? ` (${p.envVarName})` : ""}`
                              : "No key needed"}
                      </Badge>
                    </Group>
                    <Switch
                      label="Enabled"
                      size="xs"
                      checked={draft.enabled}
                      onChange={(e) =>
                        updateDraft(p.id, { enabled: e.currentTarget.checked })
                      }
                    />
                  </Group>
                  <Group grow align="flex-start">
                    <TextInput
                      label="Base URL"
                      size="xs"
                      value={draft.baseUrl}
                      onChange={(e) =>
                        updateDraft(p.id, { baseUrl: e.currentTarget.value })
                      }
                    />
                    <PasswordInput
                      label="API key (leave blank to keep existing)"
                      size="xs"
                      placeholder={
                        p.hasApiKey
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
                  </Group>
                  <TextInput
                    label="Pinned model IDs (comma-separated, optional)"
                    size="xs"
                    placeholder={
                      p.id === "ollama-cloud"
                        ? "e.g. qwen3-coder:480b, deepseek-v3.1:671b, gemma4:31b"
                        : p.id === "openrouter"
                          ? "e.g. openai/gpt-4o-mini, anthropic/claude-sonnet-4.5"
                          : "e.g. qwen3:32b"
                    }
                    value={draft.modelsText}
                    onChange={(e) =>
                      updateDraft(p.id, { modelsText: e.currentTarget.value })
                    }
                  />
                  {testResult && (
                    <Stack gap={4}>
                      <Text size="xs" c={testResult.ok ? "teal" : "red"}>
                        {testResult.detail}
                      </Text>
                      {testResult.models.length > 0 && (
                        <Group gap={6} wrap="wrap">
                          {testResult.models.slice(0, 16).map((m) => (
                            <Button
                              key={m}
                              size="compact-xs"
                              variant="light"
                              onClick={() => appendDiscoveredModel(p.id, m)}
                            >
                              + {m}
                            </Button>
                          ))}
                        </Group>
                      )}
                    </Stack>
                  )}
                  <Group justify="space-between" wrap="wrap">
                    <Group gap="xs">
                      <Button
                        size="compact-sm"
                        className="button secondary"
                        disabled={isBusy}
                        onClick={() => void testProvider(p)}
                      >
                        <RefreshCw size={13} /> Test & list models
                      </Button>
                      {p.apiKeySource === "saved" && !draft.clearApiKey && (
                        <Button
                          size="compact-sm"
                          variant="subtle"
                          color="gray"
                          disabled={isBusy}
                          onClick={() =>
                            updateDraft(p.id, { apiKey: "", clearApiKey: true })
                          }
                        >
                          Clear saved key
                        </Button>
                      )}
                      {!p.builtIn && (
                        <Button
                          size="compact-sm"
                          variant="subtle"
                          color="red"
                          disabled={isBusy}
                          onClick={() => void deleteProvider(p.id)}
                        >
                          <Trash2 size={13} /> Remove
                        </Button>
                      )}
                    </Group>
                    <Button
                      size="compact-sm"
                      className="button primary"
                      disabled={isBusy}
                      onClick={() => void saveProvider(p)}
                    >
                      Save
                    </Button>
                  </Group>
                </Stack>
              </Paper>
            );
          })}
        </Stack>
      </div>
    </Panel>
  );
}
