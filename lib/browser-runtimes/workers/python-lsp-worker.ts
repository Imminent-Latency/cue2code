/// <reference lib="webworker" />
import { fetchCachedRuntimeAsset, workerRuntimeAssetUrl } from "../asset-cache";

const ctx = self as DedicatedWorkerGlobalScope;

const dynamicImport = (url: string): Promise<any> =>
  Function("u", "return import(u)")(url);

let workspace: any = null;
let PositionCtor: any = null;
let RangeCtor: any = null;
let ruffWorkspace: any = null;
const fileHandles = new Map<string, any>();
const builtinHandles = new Map<string, any>();

function normalizePyPath(rawPath: string): string {
  const clean = rawPath.replace(/^\/+/, "");
  return `/${clean || "solution.py"}`;
}

const readyPromise = (async () => {
  const tyJsUrl = workerRuntimeAssetUrl("/runtimes/python/ty/ty_wasm.js");
  const tyWasmUrl = workerRuntimeAssetUrl("/runtimes/python/ty/ty_wasm_bg.wasm");
  const sortedUrl = workerRuntimeAssetUrl(
    "/runtimes/python/sortedcontainers-files.json",
  );
  const ruffJsUrl = workerRuntimeAssetUrl("/runtimes/python/ruff/ruff_wasm.js");
  const ruffWasmUrl = workerRuntimeAssetUrl(
    "/runtimes/python/ruff/ruff_wasm_bg.wasm",
  );
  const ty = await dynamicImport(tyJsUrl);
  await ty.default({ module_or_path: fetchCachedRuntimeAsset(tyWasmUrl) });
  PositionCtor = ty.Position;
  RangeCtor = ty.Range;
  workspace = new ty.Workspace("/", ty.PositionEncoding.Utf16, {});

  try {
    const res = await fetchCachedRuntimeAsset(sortedUrl);
    if (res.ok) {
      const scFiles = (await res.json()) as Record<string, string>;
      for (const [rel, body] of Object.entries(scFiles)) {
        const norm = normalizePyPath(rel);
        builtinHandles.set(norm, workspace.openFile(norm, String(body)));
      }
    }
  } catch {
    /* Non-fatal if sortedcontainers stubs cannot be loaded */
  }

  try {
    const ruff = await dynamicImport(ruffJsUrl);
    await ruff.default({ module_or_path: fetchCachedRuntimeAsset(ruffWasmUrl) });
    ruffWorkspace = new ruff.Workspace(
      ruff.Workspace.defaultSettings(),
      ruff.PositionEncoding.Utf16,
    );
  } catch {
    ruffWorkspace = null;
  }
})();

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

function syncWorkspaceFiles(
  activePathRaw: string | undefined,
  activeContent: string,
  workspaceFiles?: Record<string, string>,
) {
  const activePath = normalizePyPath(activePathRaw || "/solution.py");
  if (workspaceFiles) {
    const activePaths = new Set<string>([activePath]);
    for (const p of Object.keys(workspaceFiles)) {
      activePaths.add(normalizePyPath(p));
    }
    for (const [p, handle] of fileHandles.entries()) {
      if (!activePaths.has(p) && !builtinHandles.has(p)) {
        workspace.closeFile(handle);
        fileHandles.delete(p);
      }
    }
    for (const [p, body] of Object.entries(workspaceFiles)) {
      if (normalizePyPath(p) !== activePath) {
        syncFile(p, body);
      }
    }
  }
  return syncFile(activePath, activeContent);
}

function safeFree(obj: any) {
  if (obj && typeof obj === "object" && obj.__wbg_ptr) {
    obj.free?.();
  }
}

function toZeroBasedPosition(p: any) {
  return {
    line: Math.max(0, Number(p?.line ?? 1) - 1),
    character: Math.max(0, Number(p?.column ?? 1) - 1),
  };
}

function toZeroBasedRange(r: any) {
  const startPos = r?.start;
  const endPos = r?.end;
  const out = {
    start: toZeroBasedPosition(startPos),
    end: toZeroBasedPosition(endPos),
  };
  safeFree(startPos);
  safeFree(endPos);
  return out;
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

function rangesOverlap(a: any, b: any): boolean {
  if (!a?.start || !b?.start) return false;
  if (a.end.line < b.start.line || b.end.line < a.start.line) return false;
  if (a.end.line === b.start.line && a.end.character < b.start.character) return false;
  if (b.end.line === a.start.line && b.end.character < a.start.character) return false;
  return true;
}

function mapLocationLinks(links: any[]) {
  return links.map((link: any) => {
    const sel = link.selection_range ?? link.full_range;
    const mapped = {
      uri: String(link.path ?? ""),
      range: toZeroBasedRange(sel),
    };
    safeFree(sel);
    safeFree(link);
    return mapped;
  });
}

function freeTextEdits(rawEdits: any[]) {
  return rawEdits.map((e: any) => {
    const range = e.range;
    const mapped = {
      range: toZeroBasedRange(range),
      newText: String(e.new_text ?? ""),
    };
    safeFree(range);
    safeFree(e);
    return mapped;
  });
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
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const diagnostics: any[] = [];
      for (const d of workspace.checkFile(handle)) {
        const range = d.toRange(workspace);
        if (!range) {
          d.free();
          continue;
        }
        const sev = d.severity();
        diagnostics.push({
          code: d.id(),
          severity: sev >= 2 ? 1 : 2,
          message: d.message(),
          range: toZeroBasedRange(range),
        });
        range.free?.();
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
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const rawItems = workspace.completions(handle, pos);
      const items = rawItems.map((c: any) => {
        const rawEdits = Array.isArray(c.additional_text_edits)
          ? c.additional_text_edits
          : undefined;
        const additionalTextEdits = rawEdits ? freeTextEdits(rawEdits) : undefined;
        const detail =
          c.detail ?? (c.module_name ? `from ${c.module_name}` : undefined);
        const out = {
          label: c.name,
          kind: typeof c.kind === "number" ? c.kind + 1 : 1,
          ...(detail ? { detail } : {}),
          ...(c.documentation ? { documentation: c.documentation } : {}),
          ...(c.insert_text ? { insertText: c.insert_text } : {}),
          ...(additionalTextEdits && additionalTextEdits.length > 0
            ? { additionalTextEdits }
            : {}),
        };
        safeFree(c);
        return out;
      });
      safeFree(pos);
      ctx.postMessage({ id: msg.id, ok: true, result: { items } });
      return;
    }

    if (msg.type === "hover" || msg.type === "inspect") {
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const h = workspace.hover(handle, pos);
      const markdown = h ? String(h.markdown ?? "") : "";
      const hRange = h?.range;
      const range = hRange ? toZeroBasedRange(hRange) : undefined;
      safeFree(hRange);
      safeFree(h);
      safeFree(pos);
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: {
          hover: markdown
            ? { contents: [{ value: markdown }], ...(range ? { range } : {}) }
            : null,
        },
      });
      return;
    }

    if (msg.type === "signatureHelp") {
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const sigHelp = workspace.signatureHelp(handle, pos);
      safeFree(pos);
      if (!sigHelp) {
        ctx.postMessage({ id: msg.id, ok: true, result: null });
        return;
      }
      const activeSignature = Number(sigHelp.active_signature ?? 0);
      const rawSigs = Array.isArray(sigHelp.signatures) ? sigHelp.signatures : [];
      let activeParameter = 0;
      const signatures = rawSigs.map((s: any, idx: number) => {
        if (idx === activeSignature && typeof s.active_parameter === "number") {
          activeParameter = s.active_parameter;
        }
        const params = Array.isArray(s.parameters)
          ? s.parameters.map((p: any) => {
              const out = {
                label: String(p.label ?? ""),
                ...(p.documentation ? { documentation: String(p.documentation) } : {}),
              };
              safeFree(p);
              return out;
            })
          : [];
        const out = {
          label: String(s.label ?? ""),
          ...(s.documentation ? { documentation: String(s.documentation) } : {}),
          parameters: params,
        };
        safeFree(s);
        return out;
      });
      safeFree(sigHelp);
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result:
          signatures.length > 0
            ? { signatures, activeSignature, activeParameter }
            : null,
      });
      return;
    }

    if (msg.type === "definition" || msg.type === "references") {
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const links =
        msg.type === "definition"
          ? workspace.gotoDefinition(handle, pos)
          : workspace.gotoReferences(handle, pos);
      safeFree(pos);
      const mapped = Array.isArray(links) ? mapLocationLinks(links) : [];
      ctx.postMessage({ id: msg.id, ok: true, result: mapped });
      return;
    }

    if (msg.type === "inlayHints") {
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const r = msg.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
      const startPos = new PositionCtor((r.start?.line ?? 0) + 1, (r.start?.character ?? 0) + 1);
      const endPos = new PositionCtor((r.end?.line ?? 0) + 1, (r.end?.character ?? 0) + 1);
      const wasmRange = new RangeCtor(startPos, endPos);
      const rawHints = workspace.inlayHints(handle, wasmRange);
      safeFree(wasmRange);
      const hints = Array.isArray(rawHints)
        ? rawHints.map((h: any) => {
            const parts = Array.isArray(h.label) ? h.label : [];
            const label = parts
              .map((p: any) => {
                const txt = String(p.label ?? "");
                safeFree(p);
                return txt;
              })
              .join("");
            const hPos = h.position;
            const out = {
              position: toZeroBasedPosition(hPos),
              label,
              ...(typeof h.kind === "number" ? { kind: h.kind } : {}),
            };
            safeFree(hPos);
            safeFree(h);
            return out;
          })
        : [];
      ctx.postMessage({ id: msg.id, ok: true, result: hints });
      return;
    }

    if (msg.type === "prepareRename") {
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const range = workspace.prepareRename(handle, pos);
      safeFree(pos);
      if (!range) {
        ctx.postMessage({ id: msg.id, ok: true, result: null });
        return;
      }
      const mapped = toZeroBasedRange(range);
      safeFree(range);
      ctx.postMessage({ id: msg.id, ok: true, result: { range: mapped } });
      return;
    }

    if (msg.type === "rename") {
      const { handle } = syncWorkspaceFiles(
        msg.path,
        String(msg.content ?? ""),
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const pos = new PositionCtor((msg.line ?? 0) + 1, (msg.character ?? 0) + 1);
      const rawEdits = workspace.rename(handle, pos, String(msg.newName ?? ""));
      safeFree(pos);
      const edits = Array.isArray(rawEdits)
        ? rawEdits.map((e: any) => {
            const eRange = e.range;
            const mapped = {
              uri: String(e.path ?? ""),
              range: toZeroBasedRange(eRange),
              newText: String(e.new_text ?? ""),
            };
            safeFree(eRange);
            safeFree(e);
            return mapped;
          })
        : [];
      ctx.postMessage({ id: msg.id, ok: true, result: { edits } });
      return;
    }

    if (msg.type === "codeActions") {
      const content = String(msg.content ?? "");
      const { handle } = syncWorkspaceFiles(
        msg.path,
        content,
        msg.workspaceFiles as Record<string, string> | undefined,
      );
      const reqRange = msg.range ?? { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } };
      const actions: Array<{ title: string; kind: string; edits: any[] }> = [];

      for (const d of workspace.checkFile(handle)) {
        const range = d.toRange(workspace);
        const mappedRange = range ? toZeroBasedRange(range) : null;
        if (mappedRange && rangesOverlap(mappedRange, reqRange)) {
          const caList = workspace.codeActions(handle, d);
          if (Array.isArray(caList)) {
            for (const ca of caList) {
              const edits = Array.isArray(ca.edits) ? freeTextEdits(ca.edits) : [];
              if (edits.length > 0) {
                actions.push({
                  title: String(ca.title ?? "Apply fix"),
                  kind: "quickfix",
                  edits,
                });
              }
              ca.free?.();
            }
          }
        }
        range?.free?.();
        d.free();
      }

      if (ruffWorkspace && content) {
        try {
          const ruffList = ruffWorkspace.check(content);
          if (Array.isArray(ruffList)) {
            for (const item of ruffList) {
              const fix = item?.fix;
              const diagRange = mapRuffLocation(item);
              if (!fix || !diagRange || !rangesOverlap(diagRange, reqRange)) continue;
              const edits = Array.isArray(fix.edits)
                ? fix.edits.map((e: any) => ({
                    range: {
                      start: {
                        line: Math.max(0, Number(e.location?.row ?? 1) - 1),
                        character: Math.max(0, Number(e.location?.column ?? 1) - 1),
                      },
                      end: {
                        line: Math.max(0, Number(e.end_location?.row ?? 1) - 1),
                        character: Math.max(0, Number(e.end_location?.column ?? 1) - 1),
                      },
                    },
                    newText: String(e.content ?? ""),
                  }))
                : [];
              if (edits.length > 0) {
                actions.push({
                  title: String(fix.message || `Fix ${item.code ?? "lint"}`),
                  kind: "quickfix",
                  edits,
                });
              }
            }
          }
        } catch {
          /* non-fatal ruff fix error */
        }
      }

      ctx.postMessage({ id: msg.id, ok: true, result: actions });
      return;
    }

    if (msg.type === "format") {
      const content = String(msg.content ?? "");
      let formatted: string | null = null;
      if (ruffWorkspace) {
        try {
          formatted = String(ruffWorkspace.format(content));
        } catch {
          formatted = null;
        }
      }
      if (formatted === null) {
        try {
          const { handle } = syncWorkspaceFiles(
            msg.path,
            content,
            msg.workspaceFiles as Record<string, string> | undefined,
          );
          const maybe = workspace.format(handle);
          if (typeof maybe === "string") formatted = maybe;
        } catch {
          formatted = null;
        }
      }
      if (formatted === null || formatted === content) {
        ctx.postMessage({ id: msg.id, ok: true, result: [] });
        return;
      }
      const lines = content.split("\n");
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: [
          {
            range: {
              start: { line: 0, character: 0 },
              end: {
                line: Math.max(0, lines.length - 1),
                character: (lines[lines.length - 1] ?? "").length,
              },
            },
            newText: formatted,
          },
        ],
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
