import type { ElementSourceLocation } from "./types";

const IGNORED_OWNER_COMPONENTS = new Set([
  "Fragment",
  "Suspense",
  "Provider",
  "Consumer",
  "Context",
  "Portal",
  "Slot",
  "Box",
  "Polymorphic",
  "ForwardRef",
  "Memo",
  "Anonymous",
  "InnerLayoutRouter",
  "OuterLayoutRouter",
  "RenderFromTemplateContext",
  "ScrollAndFocusHandler",
  "RedirectBoundary",
  "NotFoundBoundary",
  "ErrorBoundary",
  "HotReload",
  "AppRouter",
  "Router",
  "FocusTrap",
  "Transition",
  "SegmentViewNode",
  "Page",
  "Layout",
  "RootLayout",
]);

const IGNORED_STACK_FRAMES = new Set([
  "jsxDEV",
  "exports.jsxDEV",
  "react_stack_top_frame",
  "react_stack_bottom_frame",
  "react-stack-top-frame",
  "fakeJSXCallSite",
]);

const REPO_ANCHOR_RE =
  /(?:^|\/)((?:app|src|components|packages|lib|pages|views|features|modules|ui|toolchains|e2e|tests)\/.+)$/;

const ABS_USER_PREFIX_RE =
  /^(?:\/Users\/[^/]+\/|\/home\/[^/]+\/|[A-Za-z]:\/Users\/[^/]+\/)/;

const VLQ_CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const VLQ_DECODE = new Int16Array(128).fill(-1);
for (let i = 0; i < VLQ_CHARS.length; i++) {
  VLQ_DECODE[VLQ_CHARS.charCodeAt(i)] = i;
}

type FiberLike = {
  type?: unknown;
  return?: FiberLike | null;
  _debugOwner?: FiberLike | null;
  _debugSource?: {
    fileName?: unknown;
    lineNumber?: unknown;
    columnNumber?: unknown;
  } | null;
  _debugStack?: {
    stack?: unknown;
  } | null;
};

export type StackFrame = {
  fn?: string;
  url: string;
  line: number;
  column: number;
};

export function normalizeSourcePath(raw: string): string {
  if (!raw) return "";
  let s = raw.trim();
  s = s.replace(/^about:\/\/React\/Server\/file:\/\//i, "");
  s = s.replace(/^file:\/\//i, "");
  s = s.replace(/^webpack:\/\/[^/]*\//i, "");
  s = s.replace(/^webpack:\/\/\/?/i, "");
  s = s.replace(/^turbopack:\/\/\/\[project\]\//i, "");
  s = s.replace(/^turbopack:\/\/\/?/i, "");
  s = s.replace(/[?#].*$/, "");
  s = s.replace(/\\/g, "/");
  s = s.replace(/^\.\//, "");
  try {
    if (/%[0-9A-Fa-f]{2}/.test(s)) {
      s = decodeURIComponent(s);
    }
  } catch {
    /* Leave undecodable sequences intact. */
  }
  s = s.replace(/\\/g, "/");

  if (ABS_USER_PREFIX_RE.test(s)) {
    const anchored = REPO_ANCHOR_RE.exec(s);
    if (anchored?.[1]) {
      return anchored[1];
    }
    const stripped = s.replace(ABS_USER_PREFIX_RE, "");
    const parts = stripped.split("/").filter(Boolean);
    if (parts.length > 2) {
      return parts.slice(2).join("/");
    }
    return stripped;
  }

  return s;
}

function extractFiberName(type: unknown): string | undefined {
  if (!type) return undefined;
  if (typeof type === "function") {
    const fn = type as { displayName?: unknown; name?: unknown };
    const name =
      typeof fn.displayName === "string"
        ? fn.displayName
        : typeof fn.name === "string"
          ? fn.name
          : undefined;
    return name || undefined;
  }
  if (typeof type === "object") {
    const obj = type as {
      displayName?: unknown;
      render?: unknown;
      type?: unknown;
    };
    if (typeof obj.displayName === "string" && obj.displayName) {
      return obj.displayName;
    }
    if (obj.render) return extractFiberName(obj.render);
    if (obj.type) return extractFiberName(obj.type);
  }
  return undefined;
}

function isUsefulOwnerName(name: string | undefined): name is string {
  if (!name) return false;
  const trimmed = name.trim();
  if (trimmed.length <= 2) return false;
  if (trimmed.startsWith("_") || trimmed.startsWith("$")) return false;
  if (trimmed.startsWith("@mantine/") || trimmed.includes("node_modules")) {
    return false;
  }
  if (IGNORED_OWNER_COMPONENTS.has(trimmed)) return false;
  return true;
}

function getElementFiber(element: Element): FiberLike | null {
  try {
    const record = element as unknown as Record<string, unknown>;
    for (const key of Object.keys(record)) {
      if (key.startsWith("__reactFiber$")) {
        return (record[key] as FiberLike | null) ?? null;
      }
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Extracts outer-to-inner React user component ancestry owning `element`.
 * Prefers `_debugOwner` (dev builds) and falls back to `.return`.
 */
export function extractReactComponentPath(
  element: Element,
  maxDepth = 16,
): string[] {
  try {
    const start = getElementFiber(element);
    if (!start) return [];

    const hasDebugOwner = Boolean(start._debugOwner);
    const collected: string[] = [];
    let cur: FiberLike | null | undefined = hasDebugOwner
      ? start._debugOwner
      : start.return;
    let steps = 0;

    while (cur && steps < maxDepth) {
      const name = typeof cur.type === "string" ? undefined : extractFiberName(cur.type);
      if (isUsefulOwnerName(name)) {
        if (collected[collected.length - 1] !== name.trim()) {
          collected.push(name.trim());
        }
      }
      cur = hasDebugOwner ? cur._debugOwner : cur.return;
      steps++;
    }

    return collected.reverse();
  } catch {
    return [];
  }
}

function parseSourceAttr(raw: string): ElementSourceLocation | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const match = /^(.*?)(?::(\d+)(?::(\d+))?)?$/.exec(trimmed);
  if (!match?.[1]) return undefined;
  const filePath = normalizeSourcePath(match[1]);
  if (!filePath) return undefined;
  const line = match[2] ? Number.parseInt(match[2], 10) : undefined;
  const column = match[3] ? Number.parseInt(match[3], 10) : undefined;
  return {
    filePath,
    ...(line && Number.isFinite(line) && line > 0 ? { line } : {}),
    ...(column && Number.isFinite(column) && column > 0 ? { column } : {}),
  };
}

/**
 * Synchronous source location lookup via explicit `data-page-tool-source`
 * attribute or React 18 `_debugSource` metadata.
 */
export function extractSyncSourceLocation(
  element: Element,
): ElementSourceLocation | undefined {
  const attr = element.getAttribute?.("data-page-tool-source");
  if (attr) {
    const parsed = parseSourceAttr(attr);
    if (parsed) return parsed;
  }

  try {
    let cur: FiberLike | null | undefined = getElementFiber(element);
    let steps = 0;
    while (cur && steps < 12) {
      const ds = cur._debugSource;
      if (ds && typeof ds.fileName === "string" && ds.fileName.trim()) {
        const filePath = normalizeSourcePath(ds.fileName);
        if (filePath && !filePath.includes("node_modules")) {
          const line =
            typeof ds.lineNumber === "number" && ds.lineNumber > 0
              ? Math.floor(ds.lineNumber)
              : undefined;
          const column =
            typeof ds.columnNumber === "number" && ds.columnNumber > 0
              ? Math.floor(ds.columnNumber)
              : undefined;
          const ownerName =
            typeof cur.type === "string"
              ? extractFiberName(cur._debugOwner?.type)
              : extractFiberName(cur.type);
          return {
            filePath,
            ...(line ? { line } : {}),
            ...(column ? { column } : {}),
            ...(isUsefulOwnerName(ownerName) ? { componentName: ownerName } : {}),
          };
        }
      }
      cur = cur._debugOwner ?? null;
      steps++;
    }
  } catch {
    return undefined;
  }

  return undefined;
}

export function parseDebugStackFrames(stack: string): StackFrame[] {
  const frames: StackFrame[] = [];
  if (!stack) return frames;

  for (const rawLine of stack.split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("Error")) continue;

    // V8: "at Fn (url:line:col)" or "at url:line:col"
    const v8Named = /^at\s+([^\s(]+)\s+\((.+):(\d+):(\d+)\)$/.exec(line);
    if (v8Named) {
      const fn = v8Named[1]!;
      if (IGNORED_STACK_FRAMES.has(fn)) continue;
      frames.push({
        fn,
        url: v8Named[2]!,
        line: Number.parseInt(v8Named[3]!, 10),
        column: Number.parseInt(v8Named[4]!, 10),
      });
      continue;
    }

    const v8Anon = /^at\s+((?:https?:\/\/|about:\/\/|file:\/\/|webpack:\/\/|turbopack:\/\/).+):(\d+):(\d+)$/.exec(
      line,
    );
    if (v8Anon) {
      frames.push({
        url: v8Anon[1]!,
        line: Number.parseInt(v8Anon[2]!, 10),
        column: Number.parseInt(v8Anon[3]!, 10),
      });
      continue;
    }

    // Firefox / Safari: "Fn@url:line:col"
    const gecko = /^([^@]*)@(.+):(\d+):(\d+)$/.exec(line);
    if (gecko) {
      const fn = gecko[1]?.trim() || undefined;
      if (fn && IGNORED_STACK_FRAMES.has(fn)) continue;
      frames.push({
        ...(fn ? { fn } : {}),
        url: gecko[2]!,
        line: Number.parseInt(gecko[3]!, 10),
        column: Number.parseInt(gecko[4]!, 10),
      });
    }
  }

  return frames;
}

function decodeVlqSegment(
  str: string,
  startIdx: number,
  endIdx: number,
): number[] {
  const values: number[] = [];
  let idx = startIdx;
  while (idx < endIdx) {
    let result = 0;
    let shift = 0;
    let cont = true;
    while (cont && idx < endIdx) {
      const code = str.charCodeAt(idx++);
      const digit = code < 128 ? VLQ_DECODE[code]! : -1;
      if (digit === -1) return values;
      cont = (digit & 32) !== 0;
      result |= (digit & 31) << shift;
      shift += 5;
    }
    const negative = (result & 1) === 1;
    const magnitude = result >> 1;
    values.push(negative ? -magnitude : magnitude);
  }
  return values;
}

function lookupStandardSourceMap(
  map: {
    sources?: unknown;
    sourceRoot?: unknown;
    mappings?: unknown;
  },
  genLine0: number,
  genCol0: number,
  mapUrl?: string,
): { filePath: string; line?: number; column?: number } | undefined {
  if (!Array.isArray(map.sources) || map.sources.length === 0) return undefined;
  const sourceRoot = typeof map.sourceRoot === "string" ? map.sourceRoot : "";
  const formatSource = (idx: number): string | undefined => {
    const raw = map.sources && Array.isArray(map.sources) ? map.sources[idx] : undefined;
    if (typeof raw !== "string" || !raw) return undefined;
    const joined = sourceRoot && !/^(?:[a-z]+:|\/)/i.test(raw)
      ? `${sourceRoot.replace(/\/$/, "")}/${raw}`
      : raw;
    if (!mapUrl || /^(?:[a-z]+:|\/)/i.test(joined)) return normalizeSourcePath(joined);
    // Vite names only the file. Its folder is in the address, after /@fs for files outside the root.
    const { pathname } = new URL(joined, mapUrl);
    return normalizeSourcePath(pathname.replace(/^\/@fs(?=\/)/, "")).replace(/^\//, "");
  };

  if (typeof map.mappings !== "string" || !map.mappings) {
    const fallback = formatSource(0);
    return fallback ? { filePath: fallback } : undefined;
  }

  const mappings = map.mappings;
  let lineStart = 0;
  let curLine = 0;
  let sourceIdx = 0;
  let origLine = 0;
  let origCol = 0;

  while (curLine <= genLine0 && lineStart <= mappings.length) {
    let lineEnd = mappings.indexOf(";", lineStart);
    if (lineEnd === -1) lineEnd = mappings.length;

    let genCol = 0;
    let segStart = lineStart;
    let best: { sourceIdx: number; origLine: number; origCol: number; genCol: number } | null =
      null;
    let firstOnLine:
      | { sourceIdx: number; origLine: number; origCol: number; genCol: number }
      | null = null;

    while (segStart < lineEnd) {
      let segEnd = mappings.indexOf(",", segStart);
      if (segEnd === -1 || segEnd > lineEnd) segEnd = lineEnd;
      if (segEnd > segStart) {
        const fields = decodeVlqSegment(mappings, segStart, segEnd);
        if (fields.length >= 1) {
          genCol += fields[0]!;
        }
        if (fields.length >= 4) {
          sourceIdx += fields[1]!;
          origLine += fields[2]!;
          origCol += fields[3]!;
          if (curLine === genLine0) {
            const candidate = { sourceIdx, origLine, origCol, genCol };
            if (!firstOnLine) firstOnLine = candidate;
            if (genCol <= genCol0) {
              best = candidate;
            }
          }
        }
      }
      segStart = segEnd + 1;
    }

    if (curLine === genLine0) {
      const hit = best ?? firstOnLine;
      if (hit) {
        const filePath = formatSource(hit.sourceIdx);
        if (filePath) {
          return {
            filePath,
            line: hit.origLine + 1,
            column: hit.origCol + 1,
          };
        }
      }
      const fallback = formatSource(0);
      return fallback ? { filePath: fallback } : undefined;
    }

    lineStart = lineEnd + 1;
    curLine++;
  }

  const fallback = formatSource(0);
  return fallback ? { filePath: fallback } : undefined;
}

/**
 * Resolves a 1-indexed generated `(line, column)` position using either a
 * standard Source Map v3 object or a Turbopack/Webpack Indexed Source Map
 * (`sections` array with `offset` entries). Relative sources are resolved
 * against `mapUrl`. Zero dependencies.
 */
export function lookupOriginalPosition(
  rawMap: unknown,
  genLine1: number,
  genCol1: number,
  mapUrl?: string,
): { filePath: string; line?: number; column?: number } | undefined {
  if (!rawMap || typeof rawMap !== "object") return undefined;
  const genLine0 = Math.max(0, genLine1 - 1);
  const genCol0 = Math.max(0, genCol1 - 1);
  const map = rawMap as {
    sections?: unknown;
    sources?: unknown;
    sourceRoot?: unknown;
    mappings?: unknown;
  };

  if (Array.isArray(map.sections)) {
    let matchedSection: {
      offset?: { line?: number; column?: number };
      map?: unknown;
    } | null = null;
    for (const rawSection of map.sections) {
      if (!rawSection || typeof rawSection !== "object") continue;
      const section = rawSection as {
        offset?: { line?: number; column?: number };
        map?: unknown;
      };
      const offLine = typeof section.offset?.line === "number" ? section.offset.line : 0;
      const offCol = typeof section.offset?.column === "number" ? section.offset.column : 0;
      if (offLine < genLine0 || (offLine === genLine0 && offCol <= genCol0)) {
        matchedSection = section;
      } else {
        break;
      }
    }
    if (!matchedSection?.map) return undefined;
    const offLine =
      typeof matchedSection.offset?.line === "number" ? matchedSection.offset.line : 0;
    const offCol =
      typeof matchedSection.offset?.column === "number"
        ? matchedSection.offset.column
        : 0;
    const relLine0 = genLine0 - offLine;
    const relCol0 = relLine0 === 0 ? Math.max(0, genCol0 - offCol) : genCol0;
    return lookupStandardSourceMap(
      matchedSection.map as {
        sources?: unknown;
        sourceRoot?: unknown;
        mappings?: unknown;
      },
      relLine0,
      relCol0,
      mapUrl,
    );
  }

  return lookupStandardSourceMap(map, genLine0, genCol0, mapUrl);
}

/** A source map and the address that its relative sources start from. */
export type LoadedSourceMap = { map: unknown; url: string };

function decodeBase64Json(base64: string): unknown | null {
  try {
    const bytes = Uint8Array.from(globalThis.atob(base64), (char) => char.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return null;
  }
}

const MAP_COMMENT = "//# sourceMappingURL=";

/**
 * Loads the map that the file itself names. An address must not be guessed: Vite compiles
 * `App.tsx?t=1.map` as code and shows the failure on top of the page.
 */
async function fetchSourceMapForChunk(
  chunkUrl: string,
  fetchImpl: typeof fetch,
): Promise<LoadedSourceMap | null> {
  try {
    const chunkRes = await fetchImpl(chunkUrl);
    if (!chunkRes.ok) return null;
    const text = await chunkRes.text();
    const comment = text.lastIndexOf(MAP_COMMENT);
    if (comment === -1) return null;
    const target = text.slice(comment + MAP_COMMENT.length).split(/\s/, 1)[0];
    if (!target) return null;
    if (target.startsWith("data:")) {
      const commaIdx = target.indexOf(",");
      if (commaIdx === -1) return null;
      const meta = target.slice(0, commaIdx);
      const data = target.slice(commaIdx + 1);
      const map: unknown = meta.includes(";base64")
        ? decodeBase64Json(data)
        : JSON.parse(decodeURIComponent(data));
      return map ? { map, url: chunkUrl } : null;
    }
    const mapUrl = new URL(target, chunkUrl).href;
    const mapRes = await fetchImpl(mapUrl);
    if (!mapRes.ok) return null;
    return { map: await mapRes.json(), url: mapUrl };
  } catch {
    return null;
  }
}

/**
 * Resolves the repository-relative JSX source file & line for a DOM element.
 * Supports explicit `data-page-tool-source`, React 18 `_debugSource`, and
 * React 19 `_debugStack` + Indexed/Standard v3 sourcemaps (e.g. Next.js 16 Turbopack).
 */
export async function resolveElementSourceLocation(
  element: Element,
  options: {
    fetchImpl?: typeof fetch;
    cache?: Map<string, Promise<LoadedSourceMap | null>>;
  } = {},
): Promise<ElementSourceLocation | undefined> {
  const sync = extractSyncSourceLocation(element);
  if (sync) return sync;

  const fetchImpl =
    options.fetchImpl ??
    (typeof globalThis.fetch === "function"
      ? (...args: Parameters<typeof fetch>) => globalThis.fetch(...args)
      : undefined);
  const cache = options.cache ?? new Map<string, Promise<LoadedSourceMap | null>>();

  try {
    const start = getElementFiber(element);
    if (!start) return undefined;

    const candidates: Array<{ frame: StackFrame; ownerName?: string }> = [];
    let cur: FiberLike | null | undefined = start;
    let steps = 0;
    while (cur && steps < 16) {
      const stack =
        typeof cur._debugStack?.stack === "string" ? cur._debugStack.stack : "";
      const ownerName =
        typeof cur.type === "string"
          ? extractFiberName(cur._debugOwner?.type)
          : extractFiberName(cur.type);
      const frames = parseDebugStackFrames(stack);
      for (const frame of frames) {
        if (!/^https?:\/\//i.test(frame.url)) continue;
        if (frame.url.includes("node_modules")) continue;
        candidates.push({
          frame,
          ownerName: isUsefulOwnerName(ownerName) ? ownerName : undefined,
        });
        break;
      }
      cur = cur._debugOwner ?? null;
      steps++;
    }

    if (candidates.length === 0) return undefined;
    if (!fetchImpl) return undefined;

    for (const candidate of candidates) {
      let mapPromise = cache.get(candidate.frame.url);
      if (!mapPromise) {
        mapPromise = fetchSourceMapForChunk(candidate.frame.url, fetchImpl);
        cache.set(candidate.frame.url, mapPromise);
      }
      const loaded = await mapPromise;
      if (!loaded) continue;
      const orig = lookupOriginalPosition(
        loaded.map,
        candidate.frame.line,
        candidate.frame.column,
        loaded.url,
      );
      if (orig && orig.filePath && !orig.filePath.includes("node_modules")) {
        return {
          filePath: orig.filePath,
          ...(orig.line ? { line: orig.line } : {}),
          ...(orig.column ? { column: orig.column } : {}),
          ...(candidate.ownerName ? { componentName: candidate.ownerName } : {}),
        };
      }
    }
  } catch {
    return undefined;
  }

  return undefined;
}
