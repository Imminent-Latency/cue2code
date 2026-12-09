/// <reference lib="webworker" />

const ctx = self as DedicatedWorkerGlobalScope;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

let workspace: any = null;
let PositionCtor: any = null;
let ruffWorkspace: any = null;
const fileHandles = new Map<string, any>();

const readyPromise = (async () => {
  const ty = await dynamicImport("/runtimes/python/ty/ty_wasm.js");
  await ty.default("/runtimes/python/ty/ty_wasm_bg.wasm");
  PositionCtor = ty.Position;
  workspace = new ty.Workspace("/", ty.PositionEncoding.Utf16, {});

  try {
    const ruff = await dynamicImport("/runtimes/python/ruff/ruff_wasm.js");
    await ruff.default("/runtimes/python/ruff/ruff_wasm_bg.wasm");
    ruffWorkspace = new ruff.Workspace(
      ruff.Workspace.defaultSettings(),
      ruff.PositionEncoding.Utf16,
    );
  } catch {
    ruffWorkspace = null;
  }
})();

function normalizePyPath(rawPath: string): string {
  const clean = rawPath.replace(/^\/+/, "");
  return `/${clean || "solution.py"}`;
}

function syncFile(rawPath: string, content: string) {
  const path = normalizePyPath(rawPath);
  let handle = fileHandles.get(path);
  if (!handle) {
    handle = workspace.openFile(path, content);
    fileHandles.set(path, handle);
  } else {
    workspace.updateFile(handle, content);
  }
  return { path, handle };
}

function mapRuffLocation(
  ruffDiag: any,
): { start: { line: number; character: number }; end: { line: number; character: number } } | null {
  const loc = ruffDiag?.start_location;
  const end = ruffDiag?.end_location ?? loc;
  if (!loc) return null;
  return {
    start: {
      line: Math.max(0, Number(loc.row ?? 1) - 1),
      character: Math.max(0, Number(loc.column ?? 1) - 1),
    },
    end: {
      line: Math.max(0, Number(end.row ?? loc.row ?? 1) - 1),
      character: Math.max(0, Number(end.column ?? loc.column ?? 1) - 1),
    },
  };
}

ctx.onmessage = async (event: MessageEvent) => {
  const msg = event.data;
  try {
    await readyPromise;

    if (msg.type === "init" || msg.type === "ping") {
      ctx.postMessage({ id: msg.id, ok: true, result: { ready: true, ruff: Boolean(ruffWorkspace) } });
      return;
    }

    if (msg.type === "diagnostics") {
      const workspaceFiles = (msg.workspaceFiles ?? {}) as Record<string, string>;
      for (const [p, body] of Object.entries(workspaceFiles)) {
        syncFile(p, body);
      }
      const { handle } = syncFile(msg.path || "/solution.py", String(msg.content ?? ""));
      const diagnostics: any[] = [];
      for (const d of workspace.checkFile(handle)) {
        const range = d.toRange(workspace);
        const sev = d.severity();
        diagnostics.push({
          code: d.id(),
          severity: sev >= 2 ? 1 : 2,
          message: d.message(),
          range: {
            start: { line: range.start.line, character: range.start.column },
            end: { line: range.end.line, character: range.end.column },
          },
        });
        d.free();
      }
      if (ruffWorkspace && typeof msg.content === "string") {
        try {
          const ruffList = ruffWorkspace.check(msg.content);
          if (Array.isArray(ruffList)) {
            for (const item of ruffList) {
              if (!item || (item.code !== null && !String(item.code).startsWith("F"))) {
                continue;
              }
              const range = mapRuffLocation(item);
              if (!range) continue;
              diagnostics.push({
                code: item.code ?? "invalid-syntax",
                severity: item.code === null || item.code === "F821" ? 1 : 2,
                message: String(item.message ?? "Python lint issue"),
                range,
              });
            }
          }
        } catch {
          /* Non-fatal ruff failure */
        }
      }
      ctx.postMessage({ id: msg.id, ok: true, result: { diagnostics } });
      return;
    }

    if (msg.type === "completion") {
      const { handle } = syncFile(msg.path || "/solution.py", String(msg.content ?? ""));
      // Position is 1-indexed in ty_wasm and consumed by value inside wasm-bindgen.
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const rawItems = workspace.completions(handle, pos);
      const items = rawItems.map((c: any) => {
        const out = { label: c.name, kind: c.kind, detail: c.detail };
        c.free();
        return out;
      });
      ctx.postMessage({ id: msg.id, ok: true, result: { items } });
      return;
    }

    if (msg.type === "inspect") {
      const { handle } = syncFile(msg.path || "/solution.py", String(msg.content ?? ""));
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const h = workspace.hover(handle, pos);
      const markdown = h ? String(h.markdown ?? "") : "";
      if (h) h.free();
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: { hover: markdown ? { contents: [{ value: markdown }] } : null },
      });
      return;
    }

    ctx.postMessage({ id: msg.id, ok: false, error: `Unknown python-lsp message: ${msg.type}` });
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export {};
