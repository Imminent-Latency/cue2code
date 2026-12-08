export const PROMPTBOOK_NAME = "Promptbook";
export const DEFAULT_PROMPTBOOK_THREAD_ID = "default";

export function normalizePromptbookThreadId(threadId?: string | null): string {
  const trimmed = threadId?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : DEFAULT_PROMPTBOOK_THREAD_ID;
}

export type PromptbookThreadSummary = {
  id: string;
  index: number;
  label: string;
  count: number;
  createdAt: number;
  updatedAt: number;
  isDraft: boolean;
};

function truncateWordBoundary(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  const slice = text.slice(0, maxLen - 1);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = lastSpace >= Math.floor(maxLen * 0.5) ? slice.slice(0, lastSpace) : slice;
  return `${cut.trimEnd()}…`;
}

export function normalizePromptbookChatTitle(
  raw?: string | null,
): string | undefined {
  if (!raw) return undefined;
  let cleaned = raw.replace(/\s+/g, " ").trim();
  if (!cleaned) return undefined;
  cleaned = cleaned.replace(/^["'`]+|["'`]+$/g, "").trim();
  cleaned = cleaned.replace(/[.:?!]+$/, "").trim();
  if (!cleaned) return undefined;
  return truncateWordBoundary(cleaned, 44);
}

const LEAD_IN_PATTERNS: RegExp[] = [
  /^(?:please|hey|hi|hello)\b[\s,:-]*/i,
  /^quick question\b[\s,:-]*/i,
  /^(?:can|could|would)\s+you\s+(?:please\s+)?(?:remind\s+me\s+(?:of|about|how\s+to|what)|tell\s+me\s+(?:how\s+to|what|why|when)|explain(?:\s+(?:how\s+to|what|why|the|a|an))?|show\s+me\s+(?:how\s+to|what)|help\s+me\s+(?:understand|with)?)\b[\s,:-]*/i,
  /^remind\s+me\s+(?:how\s+to|what|why|when|about|of)?\b[\s,:-]*/i,
  /^how\s+(?:do|can|should|would)\s+(?:i|you|we)\b[\s,:-]*/i,
  /^how\s+to\b[\s,:-]*/i,
  /^what(?:'s|\s+is|\s+are|\s+does)\s+(?:the\s+|a\s+|an\s+)?/i,
  /^(?:please\s+)?explain\s+(?:how\s+to\s+|the\s+)?/i,
];

function looksLikeCodeIdentifier(token: string): boolean {
  if (!token) return false;
  if (/[.:_()[\]<>]/.test(token)) return true;
  return /[a-z][A-Z]/.test(token);
}

export function autoTitleFromQuestion(rawQuestion: string): string {
  const original = rawQuestion.replace(/\s+/g, " ").trim();
  if (!original) return "Untitled chat";

  let text = original
    .replace(/[?!.]+$/g, "")
    .replace(/\s+\bagain$/i, "")
    .trim();

  for (let pass = 0; pass < 2; pass++) {
    let changed = false;
    for (const pattern of LEAD_IN_PATTERNS) {
      const next = text.replace(pattern, "").trim();
      if (next !== text && next.length > 0) {
        text = next;
        changed = true;
      }
    }
    if (!changed) break;
  }

  text = text.replace(/[?!.]+$/g, "").trim();
  if (!text) {
    text = original.replace(/[?!.]+$/g, "").trim() || "Untitled chat";
  }

  const firstToken = text.split(/\s+/, 1)[0] ?? "";
  if (
    /^[a-z]/.test(firstToken) &&
    !looksLikeCodeIdentifier(firstToken)
  ) {
    text = text[0].toUpperCase() + text.slice(1);
  }

  return truncateWordBoundary(text, 38);
}

export function derivePromptbookThreads<
  T extends {
    id: string;
    threadId?: string;
    question: string;
    askedAt: number;
    chatTitle?: string;
  },
>(entries: T[], draftThreadIds: string[] = []): PromptbookThreadSummary[] {
  const groups = new Map<
    string,
    {
      id: string;
      firstQuestion: string;
      chatTitle?: string;
      chatTitleAt: number;
      count: number;
      createdAt: number;
      updatedAt: number;
    }
  >();

  for (const e of entries) {
    const id = normalizePromptbookThreadId(e.threadId);
    const title = normalizePromptbookChatTitle(e.chatTitle);
    const t = e.askedAt || 0;
    const existing = groups.get(id);
    if (!existing) {
      groups.set(id, {
        id,
        firstQuestion: e.question,
        chatTitle: title,
        chatTitleAt: title ? t : -1,
        count: 1,
        createdAt: t,
        updatedAt: t,
      });
    } else {
      existing.count += 1;
      if (t < existing.createdAt) {
        existing.createdAt = t;
        existing.firstQuestion = e.question;
      }
      if (t > existing.updatedAt) {
        existing.updatedAt = t;
      }
      if (title && t >= existing.chatTitleAt) {
        existing.chatTitle = title;
        existing.chatTitleAt = t;
      }
    }
  }

  const populated = [...groups.values()].sort(
    (a, b) => a.createdAt - b.createdAt,
  );

  const threads: PromptbookThreadSummary[] = populated.map((g, idx) => ({
    id: g.id,
    index: idx + 1,
    label: g.chatTitle ?? autoTitleFromQuestion(g.firstQuestion),
    count: g.count,
    createdAt: g.createdAt,
    updatedAt: g.updatedAt,
    isDraft: false,
  }));

  const seenIds = new Set(threads.map((t) => t.id));
  for (const rawDraft of draftThreadIds) {
    const id = normalizePromptbookThreadId(rawDraft);
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    threads.push({
      id,
      index: threads.length + 1,
      label: "New chat",
      count: 0,
      createdAt: 0,
      updatedAt: 0,
      isDraft: true,
    });
  }

  if (threads.length === 0) {
    return [
      {
        id: DEFAULT_PROMPTBOOK_THREAD_ID,
        index: 1,
        label: "New chat",
        count: 0,
        createdAt: 0,
        updatedAt: 0,
        isDraft: true,
      },
    ];
  }

  return threads;
}

export function promptbookThreadLabel(thread: PromptbookThreadSummary): string {
  if (thread.isDraft) {
    return "New chat";
  }
  return `${thread.label} (${thread.count})`;
}
