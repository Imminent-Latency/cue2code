"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { WorkbenchExtension, WorkbenchExtensionContext } from "@cue2code/workbench";
import { createPolicyGatedEditorTools } from "../editor-tools";
import {
  DirectBrowserByokProvider,
  type AgentProvider,
  type AgentTurnMessage,
} from "../providers";

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

const FILE_LINE_RE = /([A-Za-z0-9_./-]+\.(?:java|cpp|cc|py|js|ts|rs)):(\d+)/g;

function AssistantPane({
  ctx,
  initialProvider,
}: {
  ctx: WorkbenchExtensionContext;
  initialProvider?: AgentProvider;
}) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [byokUrl, setByokUrl] = useState("http://127.0.0.1:11434/v1");
  const [byokModel, setByokModel] = useState("qwen2.5-coder:7b");
  const [byokKey, setByokKey] = useState("");

  const activeDoc = ctx.editor.getActiveDocument();
  const canEdit = ctx.policy.can("editCode");

  const handleSend = async () => {
    const prompt = draft.trim();
    if (!prompt || busy) return;
    setError("");
    setDraft("");

    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      role: "user",
      content: prompt,
    };
    const asstId = `a-${Date.now() + 1}`;
    setMessages((prev) => [...prev, userMsg, { id: asstId, role: "assistant", content: "" }]);
    setBusy(true);

    try {
      const provider =
        initialProvider ??
        new DirectBrowserByokProvider({
          baseUrl: byokUrl,
          apiKey: byokKey || undefined,
          defaultModel: byokModel,
        });
      const tools = createPolicyGatedEditorTools(ctx, ctx.policy);
      const history: AgentTurnMessage[] = [
        ...messages.map((m) => ({ role: m.role, content: m.content })),
        { role: "user", content: prompt },
      ];
      const docPrefix = activeDoc
        ? `Active file: ${activeDoc.filePath ?? "untitled"} (${activeDoc.language}).`
        : "";
      await provider.runTurn(
        {
          systemPrompt: `You are an in-editor coding assistant. ${docPrefix}`,
          messages: history,
          tools: tools.map((t) => t.spec),
          onTool: async (name, args) => {
            const match = tools.find((t) => t.spec.name === name);
            if (!match) return { error: `Unknown tool: ${name}` };
            return match.execute(args);
          },
        },
        (ev) => {
          if (ev.kind === "delta") {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === asstId ? { ...m, content: m.content + ev.text } : m,
              ),
            );
          }
        },
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const renderMessageContent = (content: string) => {
    const parts: React.ReactNode[] = [];
    let last = 0;
    for (const m of content.matchAll(FILE_LINE_RE)) {
      const idx = m.index ?? 0;
      if (idx > last) parts.push(content.slice(last, idx));
      const fPath = m[1]!;
      const lineNum = Number(m[2]!);
      parts.push(
        <button
          key={`${idx}:${fPath}:${lineNum}`}
          type="button"
          onClick={() => {
            ctx.workspace.openFile(fPath);
            ctx.editor.revealRange({ startLine: lineNum, startColumn: 1 });
          }}
          style={{
            background: "var(--wb-accent-soft)",
            color: "var(--wb-accent)",
            border: 0,
            borderRadius: 3,
            padding: "0 4px",
            cursor: "pointer",
            fontSize: 12,
          }}
        >
          {m[0]}
        </button>,
      );
      last = idx + m[0].length;
    }
    if (last < content.length) parts.push(content.slice(last));
    return parts;
  };

  return (
    <div className="wb-ext-pane" aria-label="AI Assistant">
      {!initialProvider && (
        <details style={{ fontSize: 11, color: "var(--wb-muted)" }}>
          <summary style={{ cursor: "pointer" }}>
            Endpoint: {byokModel} @ {byokUrl}
          </summary>
          <div style={{ display: "flex", flexDirection: "column", gap: 4, marginTop: 6 }}>
            <input
              aria-label="OpenAI-compatible Base URL"
              value={byokUrl}
              onChange={(e) => setByokUrl(e.target.value)}
              placeholder="Base URL"
            />
            <input
              aria-label="Model ID"
              value={byokModel}
              onChange={(e) => setByokModel(e.target.value)}
              placeholder="Model"
            />
            <input
              aria-label="API Key (optional)"
              type="password"
              value={byokKey}
              onChange={(e) => setByokKey(e.target.value)}
              placeholder="API Key (stored in memory only)"
            />
          </div>
        </details>
      )}
      <div style={{ fontSize: 11, color: "var(--wb-muted)" }}>
        Context: {activeDoc?.filePath ?? "none"} · {canEdit ? "Read + Edit enabled" : "Read-only policy"}
      </div>
      <div style={{ flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 8 }}>
        {messages.map((m) => (
          <div
            key={m.id}
            style={{
              padding: "6px 8px",
              borderRadius: 4,
              background: m.role === "user" ? "rgba(255,255,255,0.05)" : "#0d1418",
              whiteSpace: "pre-wrap",
              fontSize: 12,
            }}
          >
            <strong style={{ color: "var(--wb-accent)", marginRight: 6 }}>
              {m.role === "user" ? "You" : "Assistant"}
            </strong>
            {renderMessageContent(m.content)}
          </div>
        ))}
        {error && <div style={{ color: "var(--wb-danger)", fontSize: 12 }}>{error}</div>}
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
        style={{ display: "flex", gap: 6 }}
      >
        <input
          type="text"
          aria-label="Ask AI Assistant"
          placeholder="Ask about your code…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={busy}
          style={{
            flex: 1,
            background: "#0d1418",
            color: "var(--wb-text)",
            border: "1px solid var(--wb-border)",
            borderRadius: 4,
            padding: "5px 8px",
            fontSize: 12,
          }}
        />
        <button type="submit" disabled={busy || !draft.trim()}>
          {busy ? "…" : "Send"}
        </button>
      </form>
    </div>
  );
}

export function createAiAssistantExtension(
  options: { provider?: AgentProvider; defaultCollapsed?: boolean } = {},
): WorkbenchExtension {
  return {
    id: "builtin.ai-assistant",
    name: "AI Assistant",
    requires: ["aiAssist"],
    activate(ctx) {
      const paneSub = ctx.ui.registerDockPane({
        id: "ai-assistant",
        title: "AI Assistant",
        icon: <Sparkles size={14} />,
        defaultZone: "right",
        defaultCollapsed: options.defaultCollapsed ?? true,
        render: () => (
          <AssistantPane ctx={ctx} initialProvider={options.provider} />
        ),
      });
      const cmdSub = ctx.ui.registerCommand({
        id: "agents.assistant.open",
        title: "Open AI Assistant",
        category: "AI",
        run: () => ctx.ui.openPane("ai-assistant"),
      });
      return () => {
        paneSub();
        cmdSub();
      };
    },
  };
}
