import { useCallback, useEffect, useLayoutEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  a2aRpcChangesOrigin,
  randomId,
  type A2aAgentTarget,
  type AcpDiscoveryResult,
  type AgentAuthConfig,
} from "@cue2code/page-tools";
import { APPEARANCE_CSS, AppearanceControls } from "./appearance";
import { sendBg } from "./bg-client";
import { getChromeApi } from "./chrome-types";
import { Field } from "./field";
import { PreviewSettingsCard } from "./preview-settings";
import {
  EXTENSION_ID,
  EXTENSION_NAME,
  NATIVE_HOST_NAME,
} from "./manifest-data.mjs";
import type {
  BgRequest,
  DiscoverA2aResponse,
  ExtensionStorageState,
  OriginWorkspaceMap,
  WorkspaceValidationResult,
} from "./protocol";
import type { CommentSite, SavedSiteSummary } from "./state-store";
import { DEFAULT_THEME_ID, THEME_CSS } from "./themes";
import { TOOLTIP_CSS, TooltipLayer, tip } from "./tooltip";
import { siteOrigin } from "./saved-comments";
import { useUiPrefs } from "./ui-prefs";

const OPTIONS_STYLE = `
${THEME_CSS}
${APPEARANCE_CSS}
${TOOLTIP_CSS}
body {
  margin: 0;
  background: var(--pt-bg);
  color: var(--pt-text);
  font-family: ui-sans-serif, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
  font-size: 14px;
  line-height: 1.5;
}
.wrap {
  max-width: 780px;
  margin: 0 auto;
  padding: 28px 20px 60px;
  display: flex;
  flex-direction: column;
  gap: 20px;
}
h1 { margin: 0; font-size: 20px; font-weight: 600; }
h2 { margin: 0 0 8px; font-size: 15px; font-weight: 600; }
p.sub { margin: 4px 0 0; color: var(--pt-muted); font-size: 13px; }
.card {
  background: var(--pt-panel);
  border: 1px solid var(--pt-line);
  border-radius: 10px;
  padding: 16px;
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.input {
  flex: 1;
  min-width: 180px;
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  border-radius: 6px;
  color: var(--pt-text);
  padding: 7px 10px;
  font: inherit;
  font-size: 13px;
}
.input.mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }
.input:focus { outline: none; border-color: var(--pt-accent); }
.btn {
  background: var(--pt-hover);
  color: var(--pt-text);
  border: 1px solid var(--pt-line-strong);
  border-radius: 6px;
  padding: 6px 12px;
  font: inherit;
  font-size: 12.5px;
  font-weight: 500;
  cursor: pointer;
}
.btn:hover:not(:disabled) { background: var(--pt-active); }
.btn.primary { background: var(--pt-accent); color: var(--pt-accent-ink); border-color: var(--pt-accent); font-weight: 600; }
.btn.primary:hover:not(:disabled) { background: var(--pt-accent); opacity: 0.92; }
.btn.danger { color: var(--pt-danger); border-color: var(--pt-danger-line); }
.list { margin: 0; padding: 0; list-style: none; display: flex; flex-direction: column; gap: 8px; }
.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  padding: 8px 10px;
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  border-radius: 6px;
}
.meta { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.meta code { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: var(--pt-accent); overflow-wrap: anywhere; }
.muted { color: var(--pt-muted); font-size: 12.5px; }
.ok { color: var(--pt-accent); font-size: 12.5px; }
.err { color: var(--pt-danger); font-size: 12.5px; }
.badge {
  display: inline-flex;
  align-items: center;
  padding: 2px 7px;
  border-radius: 999px;
  font-size: 11px;
  font-weight: 500;
  background: var(--pt-accent-soft);
  color: var(--pt-accent);
  border: 1px solid var(--pt-accent-line);
}
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(220px, 1fr));
  gap: 8px;
}
.field {
  display: flex;
  flex-direction: column;
  gap: 4px;
}
.field-head {
  display: flex;
  align-items: center;
  gap: 2px;
  min-height: 24px;
}
.field > span,
.field-head > label {
  font-size: 12px;
  color: var(--pt-muted);
}
.project {
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  border-radius: 6px;
  padding: 8px 10px;
}
.project > :not(summary) { margin-top: 10px; }
.project .input { background: var(--pt-panel); }
.project > summary { display: flex; justify-content: space-between; gap: 12px; cursor: pointer; }
.project > summary code { font-size: 12px; color: var(--pt-accent); overflow-wrap: anywhere; }
.project > summary .muted { white-space: nowrap; }
pre.cmd {
  margin: 0;
  padding: 10px 12px;
  background: var(--pt-well);
  border: 1px solid var(--pt-line);
  border-radius: 6px;
  color: var(--pt-accent);
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: 12px;
  overflow-x: auto;
}
`;

function formatBytes(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.ceil(bytes / 1024)} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function SavedDataCard() {
  /** `null` until loaded. */
  const [sites, setSites] = useState<SavedSiteSummary[] | null>(null);
  const [error, setError] = useState("");
  /** What the next click deletes: a site's key, "all", or nothing yet. */
  const [asking, setAsking] = useState("");

  const run = useCallback(async (req: BgRequest) => {
    try {
      setSites(await sendBg<SavedSiteSummary[]>(req));
      setError("");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load saved comments and chats.");
    }
  }, []);

  useEffect(() => {
    void run({ type: "get_saved_sites" });
  }, [run]);

  const deleteButton = (key: string, label: string, site?: CommentSite) => (
    <button
      type="button"
      className="btn danger"
      onBlur={() => setAsking("")}
      onClick={(e) => {
        // The second half of a double-click is not an answer to the question.
        if (e.detail > 1) return;
        setAsking(asking === key ? "" : key);
        if (asking === key) void run({ type: "clear_saved", ...(site ? { site } : {}) });
      }}
    >
      {asking === key ? "Click again to delete" : label}
    </button>
  );

  return (
    <section className="card">
      <div className="row" style={{ justifyContent: "space-between" }}>
        <h2>Saved comments and chats</h2>
        {sites && sites.length > 0 && deleteButton("all", "Delete everything")}
      </div>
      <p className="muted">
        Comments and chats stay on this computer until you delete them. Pictures are removed 30
        days after they are sent. Websites cannot read any of it, and nothing is saved in
        incognito windows. Agents keep their own copy of a chat, which this does not delete.
        Separate copies of a project also stay on disk.
      </p>
      {error && <p className="err">{error}</p>}
      {sites?.length === 0 && <p className="muted">Nothing saved yet.</p>}
      {sites && sites.length > 0 && (
        <ul className="list">
          {sites.map(({ origin, folder, comments, marks, pictureBytes, chats }) => {
            const key = JSON.stringify([origin, folder]);
            return (
              <li key={key} className="item">
                <div className="meta">
                  <strong>{origin}</strong>
                  {folder && <code>{folder}</code>}
                  <span className="muted">
                    {[
                      comments > 0 && `${comments} ${comments === 1 ? "comment" : "comments"}`,
                      marks > 0 && `${marks} ${marks === 1 ? "mark" : "marks"}`,
                      pictureBytes > 0 && `${formatBytes(pictureBytes)} of pictures`,
                      chats > 0 && `${chats} ${chats === 1 ? "chat" : "chats"}`,
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </div>
                {deleteButton(key, "Delete", { origin, folder })}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function OptionsApp() {
  const { prefs, savePrefs } = useUiPrefs();
  const theme = prefs?.theme ?? DEFAULT_THEME_ID;
  useLayoutEffect(() => {
    document.documentElement.dataset.ptTheme = theme;
  }, [theme]);

  const [workspaces, setWorkspaces] = useState<OriginWorkspaceMap>({});
  const [a2aTargets, setA2aTargets] = useState<A2aAgentTarget[]>([]);
  const [a2aAuthKinds, setA2aAuthKinds] = useState<
    Record<string, "bearer" | "header">
  >({});
  const [acp, setAcp] = useState<AcpDiscoveryResult | null>(null);
  const [newOrigin, setNewOrigin] = useState("http://localhost:3000");
  const [newCwd, setNewCwd] = useState("");
  const [statusMsg, setStatusMsg] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [loading, setLoading] = useState(true);

  // Extension-isolated A2A form (safe place for bearer tokens and auth headers)
  const [a2aUrl, setA2aUrl] = useState("");
  const [a2aName, setA2aName] = useState("");
  const [a2aAuthKind, setA2aAuthKind] = useState<"none" | "bearer" | "header">(
    "none",
  );
  const [a2aHeaderName, setA2aHeaderName] = useState("X-API-Key");
  const [a2aSecret, setA2aSecret] = useState("");
  const [a2aBusy, setA2aBusy] = useState(false);
  const [a2aStatus, setA2aStatus] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const [a2aReview, setA2aReview] = useState<(A2aAgentTarget & { rpcUrl: string }) | null>(null);
  const a2aFieldsLocked = a2aBusy || a2aReview !== null;

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [storage, acpRes] = await Promise.all([
        sendBg<ExtensionStorageState>({ type: "get_storage_state" }),
        sendBg<AcpDiscoveryResult>({ type: "discover_acp" }),
      ]);
      setWorkspaces(storage.workspaces);
      setA2aTargets(storage.a2aTargets);
      setA2aAuthKinds(storage.a2aAuthKinds ?? {});
      setAcp(acpRes);
    } catch (err) {
      setStatusMsg({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not load settings.",
      });
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const handleAddWorkspace = async () => {
    setStatusMsg(null);
    const normalizedOrigin = siteOrigin(newOrigin.trim());
    if (!normalizedOrigin) {
      setStatusMsg({ kind: "err", text: "Enter a valid origin URL (e.g. http://localhost:3000)." });
      return;
    }
    const cwd = newCwd.trim();
    if (!cwd) {
      setStatusMsg({ kind: "err", text: "Enter a local directory path." });
      return;
    }
    let resolved = cwd;
    if (acp?.available) {
      const check = await sendBg<WorkspaceValidationResult>({
        type: "validate_workspace",
        cwd,
      });
      if (!check.ok) {
        setStatusMsg({ kind: "err", text: check.error ?? "Invalid directory." });
        return;
      }
      if (check.resolvedCwd) resolved = check.resolvedCwd;
    }
    const updated = await sendBg<{ workspaces: OriginWorkspaceMap }>({
      type: "set_origin_workspace",
      origin: normalizedOrigin,
      cwd: resolved,
    });
    setWorkspaces(updated.workspaces);
    setNewCwd("");
    setStatusMsg({ kind: "ok", text: `Saved ${normalizedOrigin} -> ${resolved}` });
  };

  const handleDeleteWorkspace = async (origin: string) => {
    const updated = await sendBg<{ workspaces: OriginWorkspaceMap }>({
      type: "delete_origin_workspace",
      origin,
    });
    setWorkspaces(updated.workspaces);
  };

  const buildAuthConfig = (): AgentAuthConfig | undefined => {
    if (a2aAuthKind === "bearer" && a2aSecret.trim()) {
      return { kind: "bearer", token: a2aSecret.trim() };
    }
    if (a2aAuthKind === "header" && a2aHeaderName.trim() && a2aSecret.trim()) {
      return {
        kind: "header",
        headerName: a2aHeaderName.trim(),
        value: a2aSecret.trim(),
      };
    }
    return undefined;
  };

  const persistA2a = async (target: A2aAgentTarget, confirmedRpcUrl?: string) => {
    await sendBg({ type: "add_a2a_target", target, ...(confirmedRpcUrl ? { confirmedRpcUrl } : {}) });
    const storage = await sendBg<ExtensionStorageState>({
      type: "get_storage_state",
    });
    setA2aTargets(storage.a2aTargets);
    setA2aAuthKinds(storage.a2aAuthKinds ?? {});
    setA2aUrl("");
    setA2aName("");
    setA2aSecret("");
    setA2aAuthKind("none");
    setA2aReview(null);
    setA2aStatus({ kind: "ok", text: `Saved ${target.name}.` });
  };

  const handleDiscoverA2a = async () => {
    const trimmed = a2aUrl.trim();
    if (!trimmed) {
      setA2aStatus({ kind: "err", text: "Enter an A2A agent URL." });
      return;
    }
    setA2aBusy(true);
    setA2aStatus(null);
    try {
      if (a2aReview) {
        await persistA2a(a2aReview, a2aReview.rpcUrl);
        return;
      }
      const auth = buildAuthConfig();
      const { card } = await sendBg<DiscoverA2aResponse>({
        type: "discover_a2a",
        url: trimmed,
        ...(auth ? { auth } : {}),
      });
      const target = {
        id: `a2a:${randomId()}`,
        protocol: "a2a",
        name: a2aName.trim() || card.name,
        url: trimmed,
        rpcUrl: card.rpcUrl,
        ...(card.protocolVersion ? { protocolVersion: card.protocolVersion } : {}),
        transportMode: "direct",
        ...(auth ? { auth } : {}),
        ...(card.description ? { description: card.description } : {}),
        streaming: card.streaming,
        ...(card.skills.length > 0 ? { skills: card.skills } : {}),
      } satisfies A2aAgentTarget;
      if (a2aRpcChangesOrigin(target.url, target.rpcUrl)) {
        setA2aReview(target);
        return;
      }
      await persistA2a(target);
    } catch (err) {
      setA2aStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not add this agent.",
      });
    } finally {
      setA2aBusy(false);
    }
  };

  const handleAddA2aWithoutCard = async () => {
    const trimmed = a2aUrl.trim();
    if (!trimmed) {
      setA2aStatus({ kind: "err", text: "Enter an A2A agent URL." });
      return;
    }
    setA2aStatus(null);
    const auth = buildAuthConfig();
    let fallbackName = a2aName.trim();
    if (!fallbackName) {
      try {
        fallbackName = new URL(trimmed).host;
      } catch {
        fallbackName = "A2A Agent";
      }
    }
    try {
      await persistA2a({
        id: `a2a:${randomId()}`,
        protocol: "a2a",
        name: fallbackName,
        url: trimmed,
        rpcUrl: trimmed,
        transportMode: "direct",
        ...(auth ? { auth } : {}),
        streaming: true,
      });
    } catch (err) {
      setA2aStatus({
        kind: "err",
        text: err instanceof Error ? err.message : "Could not save A2A agent.",
      });
    }
  };

  const handleDeleteA2a = async (id: string) => {
    await sendBg({ type: "remove_a2a_target", id });
    const storage = await sendBg<ExtensionStorageState>({
      type: "get_storage_state",
    });
    setA2aTargets(storage.a2aTargets);
    setA2aAuthKinds(storage.a2aAuthKinds ?? {});
  };

  const workspaceEntries = Object.entries(workspaces).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const runtimeId = getChromeApi().runtime.id ?? EXTENSION_ID;

  return (
    <main className="wrap">
      <style>{OPTIONS_STYLE}</style>
      <TooltipLayer root={document} />
      <header>
        <h1>{EXTENSION_NAME}</h1>
        <p className="sub">
          Toggle on any tab via the toolbar icon or <code>Alt+Shift+P</code>. Extension ID:{" "}
          <code>{runtimeId}</code>
        </p>
      </header>

      {prefs && (
        <section className="card">
          <h2>Theme and layout</h2>
          <p className="muted">
            Changes apply right away to every tab where the tools are open.
          </p>
          <AppearanceControls prefs={prefs} onChange={savePrefs} />
        </section>
      )}

      <SavedDataCard />

      <section className="card">
        <div className="row" style={{ justifyContent: "space-between" }}>
          <h2>Local ACP Native Messaging Host</h2>
          <button type="button" className="btn" onClick={() => void refresh()}>
            {loading ? "Checking…" : "Re-check"}
          </button>
        </div>
        {acp?.available ? (
          <>
            <p className="ok">
              Connected to <code>{NATIVE_HOST_NAME}</code>
            </p>
            <ul className="list">
              {acp.providers.map((p) => (
                <li key={p.id} className="item">
                  <div className="meta">
                    <strong>{p.label}</strong>
                    <span className="muted">{p.detail}</span>
                  </div>
                  <span className={p.installed ? "ok" : "muted"}>
                    {p.installed ? "Installed" : "Not found"}
                  </span>
                </li>
              ))}
            </ul>
            {prefs && (
              <Field
                label="Default agent for new chats"
                help="Already chosen when you start a new chat. You can still pick another one there."
              >
                {(id) => (
                  <select
                    id={id}
                    className="input"
                    value={prefs.defaultAgent ?? ""}
                    onChange={(e) => savePrefs({ defaultAgent: e.currentTarget.value })}
                  >
                    <option value="">First installed agent</option>
                    {acp.providers
                      .filter((p) => p.installed || p.id === prefs.defaultAgent)
                      .map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.installed ? p.label : `${p.label} (not found)`}
                        </option>
                      ))}
                  </select>
                )}
              </Field>
            )}
          </>
        ) : (
          <>
            <p className="err">
              {acp?.reason ?? "Native Messaging host is not connected."}
            </p>
            <p className="muted">
              Install once for your browser profile (supports <code>--browser chrome|arc|brave|edge|chromium|dia|chrome-testing</code>):
            </p>
            <pre className="cmd">npm run page-tools:host:install</pre>
          </>
        )}
      </section>

      <section className="card">
        <h2>Project Workspaces by Origin</h2>
        <p className="muted">
          Map each local dev server origin to its repository directory so local ACP agents edit the right codebase automatically.
        </p>
        <div className="row">
          <input
            type="url"
            className="input mono"
            placeholder="http://localhost:3000"
            value={newOrigin}
            onChange={(e) => setNewOrigin(e.currentTarget.value)}
          />
          <input
            type="text"
            className="input mono"
            placeholder="/Users/you/workspaces/my-project"
            value={newCwd}
            onChange={(e) => setNewCwd(e.currentTarget.value)}
          />
          <button
            type="button"
            className="btn primary"
            onClick={() => void handleAddWorkspace()}
          >
            Add mapping
          </button>
        </div>
        {statusMsg && (
          <p className={statusMsg.kind === "ok" ? "ok" : "err"}>
            {statusMsg.text}
          </p>
        )}
        {workspaceEntries.length === 0 ? (
          <p className="muted">No per-origin workspace mappings saved yet.</p>
        ) : (
          <ul className="list">
            {workspaceEntries.map(([origin, cwd]) => (
              <li key={origin} className="item">
                <div className="meta">
                  <strong>{origin}</strong>
                  <code>{cwd}</code>
                </div>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => void handleDeleteWorkspace(origin)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      <PreviewSettingsCard
        projects={Object.values(workspaces)}
      />

      <section className="card">
        <h2>Saved A2A Agents</h2>
        <p className="muted">
          Add local or cloud A2A endpoints here. Credentials entered on this extension-owned page are isolated from inspected websites, kept only in <code>chrome.storage.session</code>, and never returned to page content scripts.
        </p>
        <div className="grid">
          <Field
            label="A2A Agent URL"
            help="The address of an agent that speaks the A2A protocol, on this computer or online. It gets everything you send."
          >
            {(id) => (
              <input
                id={id}
                type="url"
                className="input mono"
                placeholder="http://127.0.0.1:41241 or https://agent.example.com"
                disabled={a2aFieldsLocked}
                value={a2aUrl}
                onChange={(e) => setA2aUrl(e.currentTarget.value)}
              />
            )}
          </Field>
          <Field
            label="Display name (optional)"
            help="What the agent is called in the tools. Leave it empty to use the agent's own name."
          >
            {(id) => (
              <input
                id={id}
                type="text"
                className="input"
                placeholder="Auto from Agent Card"
                disabled={a2aFieldsLocked}
                value={a2aName}
                onChange={(e) => setA2aName(e.currentTarget.value)}
              />
            )}
          </Field>
          <Field
            label="Auth"
            help="How the agent knows it is you. Use a bearer token for most hosted agents, or a custom header when it asks for an API key in one."
          >
            {(id) => (
              <select
                id={id}
                className="input"
                disabled={a2aFieldsLocked}
                value={a2aAuthKind}
                onChange={(e) =>
                  setA2aAuthKind(
                    e.currentTarget.value as "none" | "bearer" | "header",
                  )
                }
              >
                <option value="none">None</option>
                <option value="bearer">Bearer token</option>
                <option value="header">Custom header</option>
              </select>
            )}
          </Field>
        </div>
        {a2aAuthKind !== "none" && (
          <div className="grid">
            {a2aAuthKind === "header" && (
              <label className="field">
                <span>Header name</span>
                <input
                  type="text"
                  className="input mono"
                  disabled={a2aFieldsLocked}
                  value={a2aHeaderName}
                  onChange={(e) => setA2aHeaderName(e.currentTarget.value)}
                />
              </label>
            )}
            <label className="field">
              <span>
                {a2aAuthKind === "bearer" ? "Bearer token" : "Header value"}
              </span>
              <input
                type="password"
                className="input mono"
                autoComplete="off"
                placeholder="Session-only (cleared on browser restart)"
                disabled={a2aFieldsLocked}
                value={a2aSecret}
                onChange={(e) => setA2aSecret(e.currentTarget.value)}
              />
            </label>
          </div>
        )}
        {a2aReview && (
          <p role="alert" style={{ overflowWrap: "anywhere" }}>
            This agent card lists a different destination. Messages, comments,
            and pictures will go to <code>{a2aReview.rpcUrl}</code>.
          </p>
        )}
        <div className="row">
          {a2aReview ? (
            <>
              <button
                key="confirm-a2a"
                type="button"
                className="btn primary"
                disabled={a2aBusy}
                onClick={() => void handleDiscoverA2a()}
                {...tip("Confirm & Add", "Saves this agent with the message destination shown above.")}
              >
                {a2aBusy ? "Saving…" : "Confirm & Add"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={a2aBusy}
                onClick={() => {
                  setA2aReview(null);
                  setA2aStatus(null);
                }}
                {...tip("Cancel", "Go back without saving this agent.")}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                key="discover-a2a"
                type="button"
                className="btn primary"
                disabled={a2aBusy}
                onClick={() => void handleDiscoverA2a()}
                {...tip("Discover & Add", "Asks the agent for its name and abilities first, then saves it.")}
              >
                {a2aBusy ? "Discovering…" : "Discover & Add"}
              </button>
              <button
                type="button"
                className="btn"
                disabled={a2aBusy}
                onClick={() => void handleAddA2aWithoutCard()}
                {...tip("Add without card", "Saves the address as it is, for agents that do not describe themselves.")}
              >
                Add without card
              </button>
            </>
          )}
        </div>
        {a2aStatus && (
          <p className={a2aStatus.kind === "ok" ? "ok" : "err"}>
            {a2aStatus.text}
          </p>
        )}
        {a2aTargets.length === 0 ? (
          <p className="muted">No saved A2A endpoints yet.</p>
        ) : (
          <ul className="list">
            {a2aTargets.map((target) => (
              <li key={target.id} className="item">
                <div className="meta">
                  <div className="row">
                    <strong>{target.name}</strong>
                    {a2aAuthKinds[target.id] && (
                      <span className="badge">
                        {a2aAuthKinds[target.id] === "bearer"
                          ? "Bearer auth"
                          : "Header auth"}
                      </span>
                    )}
                  </div>
                  <code>{target.url}</code>
                  {target.rpcUrl && target.rpcUrl !== target.url && (
                    <span style={{ overflowWrap: "anywhere" }}>Sends to <code>{target.rpcUrl}</code></span>
                  )}
                </div>
                <button
                  type="button"
                  className="btn danger"
                  onClick={() => void handleDeleteA2a(target.id)}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}

const mount = document.getElementById("root");
if (mount) {
  createRoot(mount).render(<OptionsApp />);
}
