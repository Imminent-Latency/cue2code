import { z } from "zod";
import { editorContextSchema } from "./editor-context";
export const reviewCategories = [
  "UI / Layout",
  "Feature suggestion",
  "AI / Coach response",
  "Editor issue",
  "Judge / Runner",
  "Incorrect information",
  "Unnecessary question",
  "Poor recommendation",
  "Performance / Freeze",
  "Other",
] as const;

export const sourceLocationSchema = z.object({
  filePath: z.string().max(500),
  line: z.number().int().positive().optional(),
  column: z.number().int().positive().optional(),
  componentName: z.string().max(200).optional(),
});

export const pageAnnotationSchema = z.object({
  id: z.string().max(120),
  number: z.number().int().positive(),
  comment: z.string().max(4000),
  url: z.string().max(2000),
  point: z.object({
    xPct: z.number(),
    yPct: z.number(),
    clientX: z.number().optional(),
    clientY: z.number().optional(),
  }),
  element: z
    .object({
      label: z.string().max(300),
      selector: z.string().max(500),
      tagName: z.string().max(60),
      rect: z.object({
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
      }),
      componentName: z.string().max(200).optional(),
      componentPath: z.array(z.string().max(200)).max(24).optional(),
      sourceLocation: sourceLocationSchema.optional(),
      textSnippet: z.string().max(1000).optional(),
    })
    .optional(),
});

export type PageAnnotationPayload = z.infer<typeof pageAnnotationSchema>;

export const pageReportTargetSchema = z.object({
  kind: z.literal("page-report"),
  url: z.string().max(2000),
  pageTitle: z.string().max(500).optional(),
  viewport: z.object({
    width: z.number().int().positive().max(20000),
    height: z.number().int().positive().max(20000),
  }),
  capturedAt: z.number().int().nonnegative(),
  selectedElement: z
    .object({
      label: z.string().max(300),
      selector: z.string().max(500),
      tagName: z.string().max(60),
      rect: z.object({
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
      }),
      componentName: z.string().max(200).optional(),
      componentPath: z.array(z.string().max(200)).max(24).optional(),
      sourceLocation: sourceLocationSchema.optional(),
      textSnippet: z.string().max(1000).optional(),
      semantic: z
        .object({
          region: z.string().max(120).optional(),
          label: z.string().max(300).optional(),
          attemptId: z.string().max(120).optional(),
          messageId: z.string().max(200).optional(),
          traceId: z.string().max(120).optional(),
          prescriptionId: z.string().max(120).optional(),
          aocDay: z.number().int().min(1).max(25).optional(),
          filePath: z.string().max(500).optional(),
        })
        .optional(),
    })
    .optional(),
  annotations: z.array(pageAnnotationSchema).max(100).optional(),
  codeSnapshot: z
    .object({
      source: z.string().max(2_000_000),
      language: z.string().max(40).optional(),
      filePath: z.string().max(500).optional(),
      cursorLine: z.number().int().positive().optional(),
      cursorColumn: z.number().int().positive().optional(),
      selectionText: z.string().max(50_000).optional(),
    })
    .optional(),
  pageContext: z
    .object({
      view: z.string().max(120).optional(),
      attemptId: z.string().max(120).optional(),
      messageId: z.string().max(200).optional(),
      traceId: z.string().max(120).optional(),
      prescriptionId: z.string().max(120).optional(),
      aocDay: z.number().int().min(1).max(25).optional(),
      problemTitle: z.string().max(500).optional(),
      recentErrors: z.array(z.string().max(1000)).max(12).optional(),
    })
    .optional(),
  screenshotDataUrl: z.string().max(6_000_000).optional(),
  screenshotNote: z.string().max(500).optional(),
});

export type PageReportTarget = z.infer<typeof pageReportTargetSchema>;

export const reviewTargetSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.enum(["reflection", "coaching", "java-help"]),
    attemptId: z.string().uuid(),
    messageId: z.string().min(1).max(200),
  }),
  z.object({
    kind: z.literal("evaluation"),
    attemptId: z.string().uuid(),
    createdAt: z.number().int().nonnegative(),
  }),
  z.object({
    kind: z.literal("prescription"),
    prescriptionId: z.string().uuid(),
  }),
  z.object({ kind: z.literal("agent-run"), traceId: z.string().uuid() }),
  z.object({
    kind: z.literal("editor"),
    attemptId: z.string().uuid(),
    source: z.string().max(2_000_000),
    editor: editorContextSchema,
  }),
  pageReportTargetSchema,
]);
export type ReviewTarget = z.infer<typeof reviewTargetSchema>;
export const reviewFlagInputSchema = z.object({
  id: z.string().uuid(),
  category: z.enum(reviewCategories),
  note: z.string().trim().max(4000),
  target: reviewTargetSchema,
});
export type ReviewFlagInput = z.infer<typeof reviewFlagInputSchema>;
export type ReviewFlagSummary = {
  id: string;
  createdAt: number;
  status: "open" | "resolved";
  category: string;
  note: string;
  title: string;
  kind: ReviewTarget["kind"];
  mode: "practice" | "test";
  attemptId?: string;
  traceState: "captured" | "unavailable" | "none";
  traceCount: number;
  traceId?: string;
  hasScreenshot?: boolean;
  selectedLabel?: string;
};
export type AttemptReviewFlag = ReviewFlagSummary & {
  messageId?: string;
  evaluationCreatedAt?: number;
  focus?: import("./types").ReplayFocus | null;
  editor?: import("./types").EditorChatContext | null;
};
export type ReviewFlag = ReviewFlagSummary & {
  bundle: {
    format: "cue2code-review-flag" | "duoleetcode-review-flag";
    version: 1;
    capturedAt: number;
    target: ReviewTarget;
    context: unknown;
    settingsAtCapture: unknown;
    traces: unknown;
    traceNote: string;
  };
};
