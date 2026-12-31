import {
  buildFeedbackPayload,
  shareableUrl,
  type AcpPermissionMode,
  type AgentFeedbackPayload,
  type AgentTarget,
  type InspectedElement,
  type PageAnnotation,
  type ViewportSize,
} from "@cue2code/page-tools";
import type { ChatState, TurnDelivery } from "./chat-state";
import type { SiteProject, TurnContent } from "./protocol";
import { isUnsent, needsSending, type SentMark } from "./saved-comments";
import type { PageRegion } from "./saved-marks";
import {
  pickPictures,
  readyShotId,
  type PictureSelection,
  type SelectionShots,
} from "./selection-shots";

export type Annotation = PageAnnotation<Record<string, unknown>, Record<string, unknown>>;
type Element = InspectedElement<Record<string, unknown>, Record<string, unknown>>;

/** The native host rejects messages over 16 MiB, and the text needs room too. */
const MAX_IMAGE_CHARS = 14 * 1024 * 1024;

/** What is known about the project of a site without a folder. No `problem` means still looking. */
export type ProjectLookup = Pick<SiteProject, "origin" | "problem" | "suggestion">;

/** Why this agent cannot start yet. A local agent only works in the site's own folder. */
export function folderProblem(
  target: Pick<AgentTarget, "protocol"> | undefined,
  folder: string,
  lookup: ProjectLookup | null,
): string | null {
  if (target?.protocol !== "acp" || folder) return null;
  return lookup?.problem
    ? `${lookup.problem} Choose this site's project folder first.`
    : "Still looking for this site's project folder.";
}

/** Everything the user has on the page and in the dock for the next message. */
export type SendInput = {
  instruction: string;
  /** The agent's session has the earlier messages. */
  isFollowUp: boolean;
  includePage: boolean;
  url: string;
  /** The part after `#`, when the user agreed to send exactly this one. */
  sharedHash?: string;
  pageTitle?: string;
  viewport: ViewportSize;
  /** Set when the page shares the window with the docked sidebar. */
  pageWidth?: number;
  annotations: readonly Annotation[];
  /** What agents already received, by the id of a comment, region or drawing. */
  sent: Readonly<Record<string, SentMark>>;
  /** Unsent comments of other pages are wanted, and there are some. */
  includesOtherPages: boolean;
  regions: readonly PageRegion[];
  strokes: readonly { id: string; createdAt: number }[];
  selectedElement?: Element;
  includeScreenshot: boolean;
  shots: SelectionShots;
  chat: Pick<ChatState, "contextSignature" | "sentShotIds" | "page">;
};

export type SendPlan = {
  comments: Annotation[];
  regions: PageRegion[];
  strokes: { id: string; createdAt: number }[];
  /** The picked element, unless the agent has it already. */
  selectedElement?: Element;
  sendsPage: boolean;
  sendsScreenshot: boolean;
  selections: PictureSelection[];
  earlierShotIds: readonly string[];
  /** False when the message would say nothing new. */
  canSend: boolean;
};

/** Decides what the next message contains. The Send button and Enter both follow it. */
export function planSend(input: SendInput): SendPlan {
  const { isFollowUp, chat, sent, shots } = input;
  const comments = input.annotations.filter((a) =>
    needsSending(a, sent[a.id], readyShotId(shots[a.id])),
  );
  const regions = input.regions.filter((r) =>
    isUnsent(r.createdAt, sent[r.id], readyShotId(shots[r.id])),
  );
  const strokes = input.strokes.filter((s) => isUnsent(s.createdAt, sent[s.id], undefined));
  const picked = input.selectedElement;
  const selectedElement =
    isFollowUp && picked?.selector === chat.contextSignature ? undefined : picked;
  const sendsPage =
    input.includePage &&
    (!isFollowUp || chat.page !== shareableUrl(input.url, input.sharedHash));
  const sendsScreenshot = input.includeScreenshot || strokes.length > 0;
  const selections = [
    ...regions.map((r) => ({ id: r.id, label: `Region #${r.number}` })),
    ...comments.map((a) => ({ id: a.id, label: `Comment #${a.number}` })),
  ];
  const earlierShotIds = isFollowUp ? chat.sentShotIds : [];
  return {
    comments,
    regions,
    strokes,
    ...(selectedElement ? { selectedElement } : {}),
    sendsPage,
    sendsScreenshot,
    selections,
    earlierShotIds,
    canSend:
      Boolean(input.instruction) ||
      comments.length > 0 ||
      regions.length > 0 ||
      input.includesOtherPages ||
      Boolean(selectedElement) ||
      sendsPage ||
      sendsScreenshot ||
      pickPictures(selections, shots, earlierShotIds).pictures.length > 0,
  };
}

/** The visible page, and which drawings are really on it. */
export type PageScreenshot = { dataUrl: string; strokeIds: readonly string[] };

export type ComposedMessage = {
  feedback?: AgentFeedbackPayload;
  delivery: TurnDelivery;
  notices: string[];
  /** What the conversation shows for this message. */
  userText: string;
};

function count(items: number, one: string, many = `${one}s`): string {
  return `${items} ${items === 1 ? one : many}`;
}

/** Builds the message once pictures are ready. `others` are comments of other pages. */
export function composeMessage(
  input: SendInput,
  {
    others,
    screenshot,
    agentName,
    pageLabel,
    now,
  }: {
    others: readonly { annotation: Annotation; picture?: { shotId: string; dataUrl: string } }[];
    screenshot?: PageScreenshot;
    agentName: string;
    pageLabel: string;
    now: number;
  },
): ComposedMessage {
  const plan = planSend(input);
  const { instruction, isFollowUp } = input;
  const { regions, strokes, selectedElement } = plan;
  const notices: string[] = [];
  const comments = [...plan.comments];
  const selections = [...plan.selections];
  const shots: Record<string, SelectionShots[string]> = { ...input.shots };
  others.forEach(({ annotation, picture }, index) => {
    const number = input.annotations.length + index + 1;
    comments.push({ ...annotation, number });
    selections.push({ id: annotation.id, label: `Comment #${number}` });
    if (picture) {
      shots[annotation.id] = { id: picture.shotId, status: "ready", dataUrl: picture.dataUrl };
    }
  });

  const picked = pickPictures(selections, shots, plan.earlierShotIds);
  if (picked.failed.length > 0) {
    notices.push(`Sent without a picture of ${picked.failed.join(", ")}: the capture failed.`);
  }
  if (picked.oversized.length > 0) {
    notices.push(
      `Left out the picture of ${picked.oversized.join(", ")} to stay under the message size limit.`,
    );
  }
  const pictureChars = picked.pictures.reduce((sum, p) => sum + p.dataUrl.length, 0);
  const fits =
    screenshot !== undefined && pictureChars + screenshot.dataUrl.length <= MAX_IMAGE_CHARS;
  if (screenshot && !fits) {
    notices.push("Left out the page screenshot to stay under the message size limit.");
  }

  const shotIds = [...plan.earlierShotIds, ...picked.handledIds];
  // A drawing is only in the screenshot, so what is not visible there was not sent.
  const sentStrokes = fits ? strokes.filter(({ id }) => screenshot.strokeIds.includes(id)) : [];
  if (screenshot && fits && sentStrokes.length < strokes.length) {
    notices.push("Sent without drawings that are not on screen. Scroll to them and send again.");
  }
  const marks = [
    ...comments,
    ...[...regions, ...sentStrokes].map(({ id, createdAt }) => ({ id, updatedAt: createdAt })),
  ].map(({ id, updatedAt }) => {
    const shotId = readyShotId(shots[id]);
    return {
      id,
      mark: {
        at: now,
        to: agentName,
        updatedAt,
        ...(shotId && shotIds.includes(shotId) ? { shotId } : {}),
      },
    };
  });

  const hasFeedback =
    comments.length > 0 ||
    regions.length > 0 ||
    Boolean(selectedElement) ||
    plan.sendsPage ||
    fits ||
    picked.pictures.length > 0;
  const feedback = hasFeedback
    ? buildFeedbackPayload({
        ...(input.includePage
          ? {
              url: input.url,
              sharedHash: input.sharedHash,
              pageTitle: input.pageTitle,
              viewport: input.viewport,
              pageWidth: input.pageWidth,
            }
          : {}),
        summaryNote: isFollowUp ? undefined : instruction || undefined,
        selectedElement,
        annotations: comments,
        regions,
        sketchStrokeCount: sentStrokes.length > 0 ? sentStrokes.length : undefined,
        pictures: picked.pictures,
        screenshotDataUrl: fits ? screenshot.dataUrl : undefined,
        includeScreenshot: fits,
      })
    : undefined;

  const components = regions.reduce((sum, r) => sum + r.components.length, 0);
  const badges = [
    regions.length > 0 &&
      `${count(regions.length, "region")} (${count(components, "component")})`,
    comments.length > 0 && count(comments.length, "comment"),
    sentStrokes.length > 0 && `sketch (${count(sentStrokes.length, "mark")})`,
    picked.pictures.length > 0 && count(picked.pictures.length, "picture"),
    fits && sentStrokes.length === 0 && "screenshot",
  ].filter(Boolean);
  const attached = badges.join(", ");
  return {
    feedback,
    notices,
    delivery: {
      marks,
      shotIds,
      ...(selectedElement ? { contextSignature: selectedElement.selector } : {}),
      ...(plan.sendsPage ? { page: shareableUrl(input.url, input.sharedHash) } : {}),
    },
    userText: instruction
      ? [instruction, attached].filter(Boolean).join(" · ")
      : `Sent ${attached || pageLabel}`,
  };
}

/** What goes to the agent, in the form its protocol needs. */
export function buildTurnContent({
  target,
  preface,
  instruction,
  isFollowUp,
  feedback,
  cwd,
  webFolder,
  permissionMode,
}: {
  target: AgentTarget;
  /** What the agent is told in front of the user's own words. */
  preface?: string;
  instruction: string;
  isFollowUp: boolean;
  feedback?: AgentFeedbackPayload;
  cwd: string;
  /** Where the site runs from inside `cwd`. Its source paths usually start there. */
  webFolder?: string;
  permissionMode: AcpPermissionMode;
}): TurnContent {
  const trimmed = instruction.trim();
  // The feedback of a first message already contains the instruction.
  const separateText = trimmed && (isFollowUp || !feedback) ? trimmed : undefined;
  if (target.protocol === "a2a") {
    const text = [preface, separateText].filter(Boolean).join("\n\n");
    return {
      type: "start_a2a_turn",
      ...(feedback ? { feedback } : {}),
      ...(text ? { followUpText: text } : {}),
    };
  }
  const place =
    webFolder &&
    (feedback || !isFollowUp) &&
    `This site runs from \`${webFolder}/\` in the project. Source paths of the page can start there.`;
  const prompt = [preface, place, feedback?.markdown, separateText].filter(Boolean).join("\n\n").trim();
  return {
    type: "start_acp_turn",
    providerId: target.providerId,
    cwd,
    ...(target.model ? { model: target.model } : {}),
    permissionMode,
    prompt: prompt || "Review current UI context.",
    ...(feedback?.attachments?.length ? { attachments: feedback.attachments } : {}),
  };
}
