"use client";

import { useState } from "react";
import { Bot } from "lucide-react";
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
          systemPrompt: `You are Cue4Code, an in-editor coding assistant. ${docPrefix}`,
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
          className="wb-ai-ref"
          title={`Open ${fPath} at line ${lineNum}`}
        >
          {m[0]}
        </button>,
      );
      last = idx + m[0].length;
    }
    if (last < content.length) parts.push(content.slice(last));
    return parts;
  };

  const endpointHost = (() => {
    try {
      return new URL(byokUrl).host;
    } catch {
      return byokUrl;
    }
  })();
  const visibleMessages = messages.filter(
    (m) => m.role === "user" || m.content.length > 0,
  );
  const waiting =
    busy && messages.length > 0 && messages[messages.length - 1]!.content === "";
  const errorText =
    error && !initialProvider && /failed to fetch|networkerror|load failed/i.test(error)
      ? `Could not reach ${byokUrl}. Check that the server is running, or change the endpoint above.`
      : error;

  return (
    <div className="wb-ext-pane wb-ai-pane" aria-label="Cue4Code">
      {!initialProvider && (
        <details className="wb-ai-endpoint">
          <summary title={`${byokModel} at ${byokUrl}`}>
            {byokModel} · {endpointHost}
          </summary>
          <div className="wb-ai-endpoint-fields">
            <input
              aria-label="OpenAI-compatible base URL"
              className="wb-ext-input"
              value={byokUrl}
              onChange={(e) => setByokUrl(e.target.value)}
              placeholder="Base URL"
            />
            <input
              aria-label="Model ID"
              className="wb-ext-input"
              value={byokModel}
              onChange={(e) => setByokModel(e.target.value)}
              placeholder="Model"
            />
            <input
              aria-label="API key (optional)"
              className="wb-ext-input"
              type="password"
              value={byokKey}
              onChange={(e) => setByokKey(e.target.value)}
              placeholder="API key (stored in memory only)"
            />
          </div>
        </details>
      )}
      <p
        className="wb-ext-meta"
        title={
          canEdit
            ? "Cue4Code can read and edit files"
            : "Cue4Code can only read files"
        }
      >
        Context: {activeDoc?.filePath ?? "no file"} ·{" "}
        {canEdit ? "can read and edit" : "read-only"}
      </p>
      <div className="wb-ai-thread" aria-live="polite">
        {visibleMessages.length === 0 && !error ? (
          <p
            className="wb-ext-empty wb-ai-empty"
            title="File references in replies, such as main.js:2, open in the editor"
          >
            Ask Cue4Code about the open file.
          </p>
        ) : (
          visibleMessages.map((m) => (
            <div key={m.id} className={`wb-ai-msg ${m.role}`}>
              {renderMessageContent(m.content)}
            </div>
          ))
        )}
        {waiting && <div className="wb-ai-msg pending">Thinking…</div>}
        {errorText && (
          <div className="wb-ai-error" role="alert">
            {errorText}
          </div>
        )}
      </div>
      <form
        className="wb-ai-composer"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSend();
        }}
      >
        <input
          type="text"
          className="wb-ext-input"
          aria-label="Ask Cue4Code"
          placeholder="Ask Cue4Code about your code…"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={busy}
        />
        <button
          type="submit"
          className="wb-ext-btn primary"
          disabled={busy || !draft.trim()}
        >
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
    name: "Cue4Code",
    requires: ["aiAssist"],
    activate(ctx) {
      const paneSub = ctx.ui.registerDockPane({
        id: "ai-assistant",
        title: "Cue4Code",
        icon: <Bot size={14} />,
        defaultZone: "right",
        defaultCollapsed: options.defaultCollapsed ?? true,
        render: () => (
          <AssistantPane ctx={ctx} initialProvider={options.provider} />
        ),
      });
      const cmdSub = ctx.ui.registerCommand({
        id: "agents.assistant.open",
        title: "Open Cue4Code",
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
