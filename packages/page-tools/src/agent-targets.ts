import { formatAnnotationsForAgent, shareableUrl } from "./format";
import type {
  A2aAgentTarget,
  AcpAgentTarget,
  AgentAuthConfig,
  AgentCancelRequest,
  AgentClientAdapter,
  AgentFeedbackAttachment,
  AgentFeedbackPayload,
  AgentRunTurnRequest,
  AgentRunTurnResult,
  AgentTarget,
} from "./agent-types";
import type {
  InspectedElement,
  PageAnnotation,
  PageRegionSelection,
  ViewportSize,
} from "./types";

export const DEFAULT_AGENT_TARGETS_STORAGE_KEY = "page-tools:agent-targets";

export type BuildFeedbackPayloadInput<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
> = {
  url?: string;
  /** See `shareableUrl`. */
  sharedHash?: string;
  pageTitle?: string;
  viewport?: ViewportSize;
  /** Set when the page has only part of the viewport's width. */
  pageWidth?: number;
  summaryNote?: string;
  selectedElement?: InspectedElement<TSemantic, TExtra>;
  annotations?: readonly PageAnnotation<TSemantic, TExtra>[];
  regions?: readonly PageRegionSelection<TSemantic, TExtra>[];
  sketchStrokeCount?: number;
  /** Close-up images of individual regions or comments, sent before the page screenshot. */
  pictures?: readonly { label: string; dataUrl: string }[];
  screenshotDataUrl?: string;
  includeScreenshot?: boolean;
};

function mimeTypeFromDataUrl(dataUrl: string): string {
  const m = /^data:([^;,]+)/i.exec(dataUrl.trim());
  return m?.[1]?.toLowerCase() || "image/png";
}

function withoutUrl<T extends { url: string }>({ url: _url, ...item }: T) {
  return item;
}

export function buildFeedbackPayload<
  TSemantic = Record<string, unknown>,
  TExtra = Record<string, unknown>,
>(input: BuildFeedbackPayloadInput<TSemantic, TExtra>): AgentFeedbackPayload {
  const page = input.url ? {
    url: input.url,
    ...(input.pageTitle ? { pageTitle: input.pageTitle } : {}),
    ...(input.viewport ? { viewport: input.viewport } : {}),
    ...(input.pageWidth ? { pageWidth: input.pageWidth } : {}),
  } : undefined;
  const withShareableUrl = <T extends { url: string }>(item: T): T => ({
    ...item,
    url: shareableUrl(item.url, input.sharedHash),
  });
  const annotations = input.annotations?.filter((a) => a.comment.trim()) ?? [];
  const regions = input.regions ?? [];
  const selectedElement = input.selectedElement;

  const pictures = input.pictures ?? [];
  const attachments: AgentFeedbackAttachment[] = pictures.map((picture) => ({
    kind: "image",
    mimeType: mimeTypeFromDataUrl(picture.dataUrl),
    dataUrl: picture.dataUrl,
    name: `${picture.label.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.jpg`,
  }));
  const pictureLabels = pictures.map((picture) => picture.label);
  if (input.includeScreenshot && input.screenshotDataUrl) {
    attachments.push({
      kind: "image",
      mimeType: mimeTypeFromDataUrl(input.screenshotDataUrl),
      dataUrl: input.screenshotDataUrl,
      name: "page-screenshot.png",
    });
    // A lone page screenshot needs no index.
    if (pictureLabels.length > 0) pictureLabels.push("Visible page");
  }

  const markdown = formatAnnotationsForAgent({
    ...page,
    sharedHash: input.sharedHash,
    summaryNote: input.summaryNote,
    selectedElement,
    annotations,
    regions,
    sketchStrokeCount: input.sketchStrokeCount,
    pictureLabels,
  });

  return {
    markdown,
    ...(input.summaryNote?.trim() ? { prompt: input.summaryNote.trim() } : {}),
    structured: {
      ...(page ? withShareableUrl(page) : {}),
      ...(selectedElement ? { selectedElement } : {}),
      annotations: annotations.map(page ? withShareableUrl : withoutUrl),
      ...(regions.length > 0
        ? { regions: regions.map(page ? withShareableUrl : withoutUrl) }
        : {}),
      ...(input.sketchStrokeCount && input.sketchStrokeCount > 0
        ? { sketchStrokeCount: input.sketchStrokeCount }
        : {}),
    },
    ...(attachments.length > 0 ? { attachments } : {}),
  };
}

export function agentTurnPrompt({ feedback, followUpText }: AgentRunTurnRequest): string {
  const markdown = feedback?.markdown.trim();
  const prompt = feedback?.prompt?.trim();
  // The generated Markdown already includes the summary as the instruction, with its further
  // lines indented.
  const flat = (text: string) => text.replace(/\s+/g, " ");
  const isIncluded = prompt && markdown && flat(markdown).includes(flat(prompt));
  const parts = [
    followUpText?.trim(),
    isIncluded ? undefined : prompt,
    markdown,
  ];
  return parts.filter(Boolean).join("\n\n") || "UI feedback attached.";
}

export async function readAgentError(response: Response, fallback: string): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return fallback;
  const decoder = new TextDecoder();
  let remaining = 1024;
  let text = "";
  try {
    while (remaining > 0) {
      const { done, value } = await reader.read();
      if (done) break;
      text += decoder.decode(value.subarray(0, remaining), { stream: true });
      remaining -= value.length;
    }
    text += decoder.decode();
  } catch {
    return fallback;
  } finally {
    void reader.cancel().catch(() => {});
    reader.releaseLock();
  }
  try {
    const data = JSON.parse(text);
    const message = data?.error?.message ?? data?.error ?? data?.reason;
    if (typeof message === "string") return message || fallback;
  } catch {
    // Servers may return plain text or a longer body than the prefix.
  }
  return text.trim() || fallback;
}

export type StorageLike = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem?: (key: string) => void;
};

function getDefaultStorages(): {
  local?: StorageLike;
  session?: StorageLike;
} {
  try {
    return {
      local: typeof localStorage !== "undefined" ? localStorage : undefined,
      session:
        typeof sessionStorage !== "undefined" ? sessionStorage : undefined,
    };
  } catch {
    return {};
  }
}

export function loadSavedAgentTargets(
  storageKey = DEFAULT_AGENT_TARGETS_STORAGE_KEY,
  storages: { local?: StorageLike; session?: StorageLike } = getDefaultStorages(),
): A2aAgentTarget[] {
  if (!storages.local) return [];
  try {
    const raw = storages.local.getItem(storageKey);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];

    let authMap: Record<string, AgentAuthConfig> = {};
    if (storages.session) {
      const rawAuth = storages.session.getItem(`${storageKey}:auth`);
      if (rawAuth) {
        const parsedAuth = JSON.parse(rawAuth);
        if (parsedAuth && typeof parsedAuth === "object") {
          authMap = parsedAuth as Record<string, AgentAuthConfig>;
        }
      }
    }

    const targets: A2aAgentTarget[] = [];
    for (const item of parsed) {
      if (
        !item ||
        typeof item !== "object" ||
        typeof (item as any).id !== "string" ||
        typeof (item as any).url !== "string" ||
        typeof (item as any).name !== "string"
      ) {
        continue;
      }
      const rec = item as A2aAgentTarget;
      const auth = authMap[rec.id];
      targets.push({
        id: rec.id,
        protocol: "a2a",
        name: rec.name,
        url: rec.url,
        ...(rec.rpcUrl ? { rpcUrl: rec.rpcUrl } : {}),
        ...(rec.protocolVersion ? { protocolVersion: rec.protocolVersion } : {}),
        ...(rec.transportMode ? { transportMode: rec.transportMode } : {}),
        ...(rec.description ? { description: rec.description } : {}),
        ...(rec.streaming !== undefined ? { streaming: rec.streaming } : {}),
        ...(Array.isArray(rec.skills) ? { skills: rec.skills } : {}),
        ...(auth && auth.kind !== "none" ? { auth } : {}),
      });
    }
    return targets;
  } catch {
    return [];
  }
}

export function saveAgentTargets(
  targets: readonly A2aAgentTarget[],
  storageKey = DEFAULT_AGENT_TARGETS_STORAGE_KEY,
  storages: { local?: StorageLike; session?: StorageLike } = getDefaultStorages(),
): void {
  const sanitized = targets.map(({ auth: _secret, ...rest }) => rest);
  try {
    storages.local?.setItem(storageKey, JSON.stringify(sanitized));
  } catch {
    /* Ignore storage quota or restricted-context failures. */
  }
  try {
    if (storages.session) {
      const authMap: Record<string, AgentAuthConfig> = {};
      for (const t of targets) {
        if (t.auth && t.auth.kind !== "none") {
          authMap[t.id] = t.auth;
        }
      }
      if (Object.keys(authMap).length > 0) {
        storages.session.setItem(`${storageKey}:auth`, JSON.stringify(authMap));
      } else {
        storages.session.removeItem?.(`${storageKey}:auth`);
      }
    }
  } catch {
    /* Ignore sessionStorage failures. */
  }
}

export function createAgentDispatcher(clients: {
  a2a: AgentClientAdapter<A2aAgentTarget>;
  acp: AgentClientAdapter<AcpAgentTarget>;
}): AgentClientAdapter<AgentTarget> {
  return {
    sendTurn: async (
      request: AgentRunTurnRequest<AgentTarget>,
    ): Promise<AgentRunTurnResult> => {
      if (request.target.protocol === "a2a") {
        return clients.a2a.sendTurn(
          request as AgentRunTurnRequest<A2aAgentTarget>,
        );
      }
      return clients.acp.sendTurn(
        request as AgentRunTurnRequest<AcpAgentTarget>,
      );
    },
    cancel: async (request: AgentCancelRequest<AgentTarget>): Promise<void> => {
      if (request.target.protocol === "a2a") {
        await clients.a2a.cancel(
          request as AgentCancelRequest<A2aAgentTarget>,
        );
        return;
      }
      await clients.acp.cancel(request as AgentCancelRequest<AcpAgentTarget>);
    },
  };
}
