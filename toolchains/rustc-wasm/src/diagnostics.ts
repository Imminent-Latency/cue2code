/**
 * Structured parser for `rustc --error-format=json` and `riwl-timing` output.
 */

export type RustDiagnosticRange = {
  start: { line: number; character: number };
  end: { line: number; character: number };
};

export type RustDiagnostic = {
  severity: 1 | 2 | 3 | 4;
  message: string;
  code: string | null;
  rendered: string;
  range: RustDiagnosticRange;
};

export type ParsedRustcDiagnostics = {
  diagnostics: RustDiagnostic[];
  linkPhases: Record<string, number> | null;
  cleanedLog: string;
};

const ANSI_RE = /\x1b\[[0-9;]*m/g;
const RIWL_TIMING_RE = /^.*riwl-timing:\s*([^\n]+)\n?/gm;
const CLIF2WASM_UNIMPL_RE = /wasm emission failed:.*unimplemented/i;

function remapWorkPath(text: string, workPath: string, alias: string): string {
  return workPath ? text.replaceAll(workPath, alias) : text;
}

/**
 * Parse `rustc --error-format=json` lines and optional `riwl-timing` telemetry from stderr logs.
 */
export function parseRustcJsonDiagnostics(
  rawLog: string,
  opts: { workPath?: string; entryAlias?: string } = {},
): ParsedRustcDiagnostics {
  const workPath = opts.workPath ?? "/work/main.rs";
  const alias = opts.entryAlias ?? "main.rs";

  let linkPhases: Record<string, number> | null = null;
  const cleanedLog = rawLog.replace(RIWL_TIMING_RE, (_m, kvList: string) => {
    const parsed: Record<string, number> = {};
    for (const part of kvList.trim().split(/\s+/)) {
      const eq = part.indexOf("=");
      if (eq > 0) {
        const val = Number(part.slice(eq + 1));
        if (Number.isFinite(val)) parsed[part.slice(0, eq)] = val;
      }
    }
    linkPhases = parsed;
    return "";
  });

  const diagnostics: RustDiagnostic[] = [];
  for (const line of cleanedLog.split(/\r?\n/)) {
    if (!line.startsWith("{")) continue;
    let d: any;
    try {
      d = JSON.parse(line);
    } catch {
      continue;
    }
    if (d?.$message_type !== "diagnostic") continue;
    if (d.level !== "error" && d.level !== "warning" && d.level !== "error: internal compiler error") {
      continue;
    }

    const spans: any[] = Array.isArray(d.spans) ? d.spans : [];
    const sp = spans.find((s) => s?.is_primary) ?? spans[0] ?? null;
    const startLine = Math.max(0, Number(sp?.line_start ?? 1) - 1);
    const startChar = Math.max(0, Number(sp?.column_start ?? 1) - 1);
    const endLine = Math.max(startLine, Number(sp?.line_end ?? sp?.line_start ?? 1) - 1);
    const rawEndChar = Number(sp?.column_end ?? sp?.column_start ?? 1) - 1;
    const endChar =
      endLine === startLine
        ? Math.max(startChar + 1, rawEndChar)
        : Math.max(0, rawEndChar);

    const rendered = remapWorkPath(
      String(d.rendered ?? d.message ?? "").replace(ANSI_RE, "").trimEnd(),
      workPath,
      alias,
    );
    const message = remapWorkPath(String(d.message ?? rendered), workPath, alias);

    diagnostics.push({
      severity: d.level === "warning" ? 2 : 1,
      message,
      code: d.code?.code ? String(d.code.code) : null,
      rendered,
      range: {
        start: { line: startLine, character: startChar },
        end: { line: endLine, character: endChar },
      },
    });
  }

  return { diagnostics, linkPhases, cleanedLog };
}

/**
 * Format user-friendly compile errors from parsed `rustc` diagnostics or raw trap logs.
 */
export function formatRustCompileError(
  parsed: ParsedRustcDiagnostics,
  exitCode: number | null,
  opts: { workPath?: string; entryAlias?: string } = {},
): string {
  const workPath = opts.workPath ?? "/work/main.rs";
  const alias = opts.entryAlias ?? "main.rs";

  const errorText = parsed.diagnostics
    .filter((d) => d.severity === 1)
    .map((d) => d.rendered || d.message)
    .join("\n\n");

  const nonJsonLines = parsed.cleanedLog
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith("{"))
    .join("\n")
    .trim();

  const body =
    errorText ||
    remapWorkPath(nonJsonLines, workPath, alias) ||
    `rustc exited with code ${exitCode ?? 1}`;

  if (CLIF2WASM_UNIMPL_RE.test(body)) {
    return `${body}\n\nNote: Browser rustc-wasm's Cranelift WASM backend (clif2wasm) hit an unimplemented lowering instruction (commonly triggered by narrow integer ops such as u8::parse). Switch to Local (rustc) or use i32/u32 integer widths in browser mode.`;
  }

  return body;
}
