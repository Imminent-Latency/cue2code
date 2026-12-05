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

function truncateThreadTitle(rawQuestion: string): string {
  const singleLine = rawQuestion.replace(/\s+/g, " ").trim();
  if (!singleLine) return "Untitled chat";
  if (singleLine.length <= 36) return singleLine;
  return `${singleLine.slice(0, 35).trimEnd()}…`;
}

export function derivePromptbookThreads<
  T extends { id: string; threadId?: string; question: string; askedAt: number },
>(entries: T[], draftThreadIds: string[] = []): PromptbookThreadSummary[] {
  const groups = new Map<
    string,
    {
      id: string;
      firstQuestion: string;
      count: number;
      createdAt: number;
      updatedAt: number;
    }
  >();

  for (const e of entries) {
    const id = normalizePromptbookThreadId(e.threadId);
    const existing = groups.get(id);
    if (!existing) {
      groups.set(id, {
        id,
        firstQuestion: e.question,
        count: 1,
        createdAt: e.askedAt || 0,
        updatedAt: e.askedAt || 0,
      });
    } else {
      existing.count += 1;
      const t = e.askedAt || 0;
      if (t < existing.createdAt) {
        existing.createdAt = t;
        existing.firstQuestion = e.question;
      }
      if (t > existing.updatedAt) {
        existing.updatedAt = t;
      }
    }
  }

  const populated = [...groups.values()].sort(
    (a, b) => a.createdAt - b.createdAt,
  );

  const threads: PromptbookThreadSummary[] = populated.map((g, idx) => ({
    id: g.id,
    index: idx + 1,
    label: truncateThreadTitle(g.firstQuestion),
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
    return `Chat ${thread.index} · New chat`;
  }
  return `Chat ${thread.index} · ${thread.label} (${thread.count})`;
}
