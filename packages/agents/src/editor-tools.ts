import type { ExtensionPolicy, WorkbenchExtensionContext } from "@cue2code/workbench";
import type { BridgeToolSpec } from "./bridge";

export type PolicyGatedEditorTool = {
  spec: BridgeToolSpec;
  execute: (args: Record<string, unknown>) => Promise<unknown>;
};

export function createPolicyGatedEditorTools(
  ctx: WorkbenchExtensionContext,
  policy: ExtensionPolicy = ctx.policy,
): PolicyGatedEditorTool[] {
  const deny = (capability: string) => ({
    denied: true,
    error: `Capability "${capability}" is disabled in "${policy.mode}" workbench mode.`,
  });

  const tools: PolicyGatedEditorTool[] = [
    {
      spec: {
        name: "list_files",
        description: "List all file paths currently present in the workspace.",
        inputSchema: { type: "object", properties: {} },
      },
      execute: async () => {
        if (!policy.can("readCode")) return deny("readCode");
        const files = await ctx.workspace.listFiles();
        return { files: Object.keys(files).sort() };
      },
    },
    {
      spec: {
        name: "read_file",
        description:
          "Read the text contents of a workspace file (or the active file if path is omitted).",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string" },
          },
        },
      },
      execute: async (args) => {
        if (!policy.can("readCode")) return deny("readCode");
        const target =
          typeof args.path === "string" && args.path.trim()
            ? args.path.trim()
            : ctx.workspace.getActiveFile();
        if (!target) {
          const activeDoc = ctx.editor.getActiveDocument();
          if (!activeDoc) return { error: "No active file." };
          return {
            path: activeDoc.filePath ?? "untitled",
            content: activeDoc.content,
          };
        }
        const vfs = ctx.workspace.getFileSystem();
        if (vfs) {
          try {
            const content = await vfs.readFile(target);
            return { path: target, content };
          } catch {
            /* fall back to workspace.listFiles */
          }
        }
        const files = await ctx.workspace.listFiles();
        if (!(target in files)) return { error: `File not found: ${target}` };
        return { path: target, content: files[target] };
      },
    },
    {
      spec: {
        name: "get_diagnostics",
        description: "Inspect current syntax/type diagnostics for the active editor.",
        inputSchema: { type: "object", properties: {} },
      },
      execute: async () => {
        if (!policy.can("readCode")) return deny("readCode");
        const doc = ctx.editor.getActiveDocument();
        const registry = ctx.intellisense.getRegistry();
        if (!doc) return { diagnostics: [] };
        const engine = registry.getEngine(doc.language);
        return engine.request("diagnostics", {
          text: doc.content,
          filePath: doc.filePath,
        });
      },
    },
    {
      spec: {
        name: "reveal_range",
        description: "Reveal and focus a line range in the editor.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string" },
            startLine: { type: "number" },
            endLine: { type: "number" },
          },
          required: ["startLine"],
        },
      },
      execute: async (args) => {
        const startLine = Math.max(1, Number(args.startLine ?? 1));
        const endLine = Math.max(startLine, Number(args.endLine ?? startLine));
        const targetPath =
          typeof args.path === "string" && args.path.trim()
            ? args.path.trim()
            : ctx.workspace.getActiveFile();
        if (targetPath && targetPath !== ctx.workspace.getActiveFile()) {
          ctx.workspace.openFile(targetPath);
        }
        ctx.editor.revealRange({
          startLine,
          startColumn: 1,
          endLine,
          endColumn: 1,
        });
        return { ok: true, path: targetPath, startLine, endLine };
      },
    },
    {
      spec: {
        name: "inspect_symbol",
        description: "Query IntelliSense hover documentation at a 0-based line/character.",
        inputSchema: {
          type: "object",
          properties: {
            line: { type: "number" },
            character: { type: "number" },
          },
          required: ["line", "character"],
        },
      },
      execute: async (args) => {
        if (!policy.can("readCode")) return deny("readCode");
        const doc = ctx.editor.getActiveDocument();
        if (!doc) return { available: false };
        return ctx.intellisense.inspectSymbol(doc.language, {
          text: doc.content,
          position: { line: Number(args.line ?? 0), character: Number(args.character ?? 0) },
          filePath: doc.filePath,
        });
      },
    },
    {
      spec: {
        name: "open_diff",
        description:
          "Open a virtual diff preview comparing original code with a proposed replacement.",
        inputSchema: {
          type: "object",
          properties: {
            title: { type: "string" },
            original: { type: "string" },
            modified: { type: "string" },
            language: { type: "string" },
          },
          required: ["original", "modified"],
        },
      },
      execute: async (args) => {
        if (!policy.can("virtualTabs") || !policy.can("aiAssist")) {
          return deny("virtualTabs");
        }
        const doc = ctx.editor.getActiveDocument();
        ctx.editor.openDiff({
          title: String(args.title ?? "Proposed Diff"),
          original: String(args.original ?? ""),
          modified: String(args.modified ?? ""),
          language: String(args.language ?? doc?.language ?? "plaintext"),
        });
        return { ok: true };
      },
    },
    {
      spec: {
        name: "apply_edits",
        description: "Apply targeted range edits to the active file in the workspace.",
        inputSchema: {
          type: "object",
          properties: {
            path: { type: "string" },
            edits: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  startLineNumber: { type: "number" },
                  startColumn: { type: "number" },
                  endLineNumber: { type: "number" },
                  endColumn: { type: "number" },
                  text: { type: "string" },
                },
                required: [
                  "startLineNumber",
                  "startColumn",
                  "endLineNumber",
                  "endColumn",
                  "text",
                ],
              },
            },
          },
          required: ["edits"],
        },
      },
      execute: async (args) => {
        if (!policy.can("editCode") || !policy.can("aiAssist")) {
          return deny("editCode");
        }
        const edits = Array.isArray(args.edits) ? args.edits : [];
        if (typeof args.path === "string" && args.path.trim()) {
          ctx.workspace.openFile(args.path.trim());
        }
        ctx.editor.applyEdits(
          edits.map((e: any) => ({
            startLine: Number(e.startLineNumber ?? e.startLine ?? 1),
            startColumn: Number(e.startColumn ?? 1),
            endLine: Number(e.endLineNumber ?? e.endLine ?? 1),
            endColumn: Number(e.endColumn ?? 1),
            text: String(e.text ?? ""),
          })),
        );
        return { ok: true, applied: edits.length };
      },
    },
  ];

  return tools;
}
