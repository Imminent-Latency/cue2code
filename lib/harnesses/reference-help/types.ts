import { z } from "zod";
import type { AgentChoice } from "../../agent-settings";
import type { ToolDeclaration } from "../../harness/types";
import type { ReferenceAnswer } from "../../java-help";
import type { ResearchRuntime } from "../../research-types";
import type { EditorChatContext } from "../../types";

export const referenceResponseSchema = z.object({
  answer: z.string().trim().min(1).max(12000),
  kind: z.enum(["reference", "clarification", "redirect"]),
  topics: z.array(z.string().max(120)).max(5),
  citedUrls: z.array(z.string().max(400)).max(6),
  chatTitle: z.string().max(60).nullable(),
});

export type ReferenceResponsePayload = z.infer<typeof referenceResponseSchema>;

export type ReferenceDocCandidate = {
  id: string;
  title: string;
  url: string;
  fetchArgs: Record<string, unknown>;
  priority?: number;
};

export type ReferenceDocExcerpt = {
  id: string;
  url: string;
  title: string;
  text: string;
  version: string;
  kind: "official-docs" | "official-source" | "secondary";
  note: string;
  fetchedVia: "prefetch" | "tool";
};

export type ReferenceReadResult = {
  url: string;
  title?: string;
  text: string;
  version?: string;
  kind?: "official-docs" | "official-source" | "secondary";
  note?: string;
};

export interface ReferenceLanguageProvider {
  readonly id: string;
  readonly displayName: string;
  readonly shortName: string;
  readonly fence: string;
  readonly toolName: string;
  readonly toolDescription: string;
  readonly toolInputSchema: Record<string, unknown>;
  readonly defaultVersion: string;
  readonly runtimeInfo: ResearchRuntime;
  readonly policyNotes?: string;
  readonly solutionEntryPatterns?: RegExp[];
  isAllowedUrl(url: string): boolean;
  resolveCandidates(
    question: string,
    editor?: EditorChatContext,
  ): ReferenceDocCandidate[];
  readDoc(args: unknown): Promise<ReferenceReadResult>;
}

export type ReferenceHelpHistoryItem = {
  question: string;
  answer?: string;
  editor?: EditorChatContext;
};

export type ReferenceHelpInput = {
  question: string;
  history?: ReferenceHelpHistoryItem[];
  editor?: EditorChatContext;
  override?: Partial<AgentChoice>;
  language?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
};

export type ReferenceHelpMeta = {
  languageId: string;
  prefetchedUrls: string[];
  toolReadUrls: string[];
  spoilerBlocked: boolean;
  spoilerConfidence: "none" | "medium" | "high";
  regenerated: boolean;
  auditCalls: number;
  durationMs: number;
  fallbackRedirectReason?: string;
};

export type ReferenceHelpResult = ReferenceAnswer & {
  answer: string;
  kind: "reference" | "clarification" | "redirect";
  sources: string[];
  meta?: ReferenceHelpMeta;
};

export type ReferenceTurnToolHandler = (
  toolName: string,
  args: unknown,
) => Promise<{ ok: boolean; data: unknown }>;

export type ReferenceTurnExecutor = (params: {
  instructions: string;
  payload: unknown;
  outputSchema: Record<string, unknown>;
  override?: Partial<AgentChoice>;
  language: string;
  tools: {
    definitions: ToolDeclaration[];
    handle: ReferenceTurnToolHandler;
  };
  maxToolRounds: number;
  timeoutMs: number;
  signal?: AbortSignal;
}) => Promise<{
  value: unknown;
  model: string;
  effort?: string;
  sources?: string[];
}>;
