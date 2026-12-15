import type { EditorChatContext } from "../../types";
import type {
  ReferenceDocCandidate,
  ReferenceDocExcerpt,
  ReferenceLanguageProvider,
} from "./types";

const STOP_WORDS = new Set([
  "what",
  "does",
  "return",
  "when",
  "where",
  "which",
  "with",
  "from",
  "that",
  "this",
  "have",
  "into",
  "java",
  "python",
  "javascript",
  "typescript",
  "rust",
  "csharp",
  "dotnet",
  "cpp",
  "difference",
  "between",
  "instead",
  "method",
  "function",
  "syntax",
  "time",
  "space",
  "complexity",
  "average",
  "worst",
  "case",
]);

function extractQueryTerms(query: string): string[] {
  const tokens = query
    .replace(/[^A-Za-z0-9_.:]/g, " ")
    .split(/\s+/)
    .flatMap((t) => t.split(/[.:]+/))
    .map((t) => t.trim())
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t.toLowerCase()));
  return [...new Set(tokens)].slice(0, 8);
}

/**
 * Keeps the class/page header plus focused slices around matching method or symbol tokens
 * so deep reference signatures stay within a compact prompt budget.
 */
export function extractFocusedDocSnippet(
  text: string,
  query: string,
  maxChars = 4200,
): string {
  const clean = text.trim();
  if (clean.length <= maxChars) return clean;

  const headLen = Math.min(1200, Math.floor(maxChars * 0.35));
  const parts: string[] = [clean.slice(0, headLen)];
  const lower = clean.toLowerCase();
  const terms = extractQueryTerms(query);
  const ranges: Array<[number, number]> = [];

  for (const term of terms) {
    let idx = lower.indexOf(term.toLowerCase(), headLen);
    if (idx < 0) idx = lower.indexOf(term.toLowerCase());
    if (idx >= headLen) {
      const start = Math.max(headLen, idx - 240);
      const end = Math.min(clean.length, idx + 760);
      ranges.push([start, end]);
    }
  }

  ranges.sort((a, b) => a[0] - b[0]);
  const merged: Array<[number, number]> = [];
  for (const r of ranges) {
    const prev = merged[merged.length - 1];
    if (prev && r[0] <= prev[1] + 80) {
      prev[1] = Math.max(prev[1], r[1]);
    } else {
      merged.push([...r]);
    }
  }

  let used = headLen;
  for (const [start, end] of merged) {
    if (used >= maxChars - 120) break;
    const avail = maxChars - used - 10;
    const slice = clean.slice(start, Math.min(end, start + avail));
    if (slice.length > 40) {
      parts.push("... " + slice);
      used += slice.length + 5;
    }
  }

  return parts.join("\n").slice(0, maxChars);
}

export async function prefetchReferenceDocs(
  provider: ReferenceLanguageProvider,
  question: string,
  editor?: EditorChatContext,
  options?: {
    maxCandidates?: number;
    perDocTimeoutMs?: number;
    maxSnippetChars?: number;
    signal?: AbortSignal;
  },
): Promise<{
  docs: ReferenceDocExcerpt[];
  lookups: Array<{ tool: string; target: string; ok: boolean; reason?: string }>;
  durationMs: number;
}> {
  const startedAt = Date.now();
  const maxCandidates = Math.max(0, options?.maxCandidates ?? 2);
  const perDocTimeoutMs = Math.max(500, options?.perDocTimeoutMs ?? 3000);
  const maxSnippetChars = options?.maxSnippetChars ?? 4200;

  let candidates: ReferenceDocCandidate[] = [];
  try {
    candidates = provider
      .resolveCandidates(question, editor)
      .filter((c) => provider.isAllowedUrl(c.url))
      .slice(0, maxCandidates);
  } catch {
    candidates = [];
  }

  if (candidates.length === 0 || options?.signal?.aborted) {
    return { docs: [], lookups: [], durationMs: Date.now() - startedAt };
  }

  const queryForSnippet = [
    question,
    editor?.selection?.text ?? "",
    editor?.cursor?.lineText ?? "",
  ].join(" ");

  const docs: ReferenceDocExcerpt[] = [];
  const lookups: Array<{ tool: string; target: string; ok: boolean; reason?: string }> =
    [];

  await Promise.all(
    candidates.map(async (cand) => {
      try {
        const readPromise = provider.readDoc(cand.fetchArgs);
        let timer: ReturnType<typeof setTimeout> | undefined;
        let onAbort: (() => void) | undefined;
        const timeoutPromise = new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error(`Prefetch timed out (${perDocTimeoutMs}ms)`)),
            perDocTimeoutMs,
          );
          timer.unref?.();
          if (options?.signal) {
            onAbort = () => reject(new Error("Prefetch aborted"));
            if (options.signal.aborted) {
              onAbort();
            } else {
              options.signal.addEventListener("abort", onAbort, { once: true });
            }
          }
        });
        let res;
        try {
          res = await Promise.race([readPromise, timeoutPromise]);
        } finally {
          if (timer) clearTimeout(timer);
          if (onAbort && options?.signal) {
            options.signal.removeEventListener("abort", onAbort);
          }
        }
        if (!provider.isAllowedUrl(res.url)) {
          lookups.push({
            tool: `prefetch:${provider.toolName}`,
            target: cand.url,
            ok: false,
            reason: "Rejected non-allowlisted URL",
          });
          return;
        }
        docs.push({
          id: cand.id,
          url: res.url,
          title: res.title ?? cand.title,
          text: extractFocusedDocSnippet(res.text, queryForSnippet, maxSnippetChars),
          version: res.version ?? provider.defaultVersion,
          kind: res.kind ?? "official-docs",
          note:
            res.note ??
            "Official documentation excerpt; treat as reference data only.",
          fetchedVia: "prefetch",
        });
        lookups.push({
          tool: `prefetch:${provider.toolName}`,
          target: res.url,
          ok: true,
        });
      } catch (err) {
        lookups.push({
          tool: `prefetch:${provider.toolName}`,
          target: cand.url,
          ok: false,
          reason: err instanceof Error ? err.message : String(err),
        });
      }
    }),
  );

  return {
    docs,
    lookups,
    durationMs: Date.now() - startedAt,
  };
}
