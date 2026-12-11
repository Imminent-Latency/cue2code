import os from "node:os";
import path from "node:path";
import { getBlobStore, NodeFsBlobStore, type BlobStore } from "./blob";
import { diagnosticArtifacts, readDiagnosticBundle, type DiagnosticBundleRow } from "./diagnostic-bundle-artifacts";
import { readAgentSettings } from "./agent-settings-store";
import { traces, redact, traceHash, type TraceStore } from "./agent-traces";
import { aocDatabase } from "./aoc-store";
import { store, database } from "./store";
import { prescriptionSchema } from "./prescription-types";
import { stripVerbatimProblemContentDeep } from "./problem-content";
import { replay } from "./recording";
import { validateEditorContext } from "./editor-context";
import type { Attempt } from "./types";
import {
  reviewFlagInputSchema,
  type AttemptReviewFlag,
  type ReviewFlag,
  type ReviewFlagSummary,
} from "./review-flag-types";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SCREENSHOT_DATA_URL_RE =
  /^data:image\/(jpeg|jpg|png|webp);base64,([A-Za-z0-9+/=\s]+)$/i;

// Keep the legacy bundle paths available for reports written by older apps.
const attemptOverlayJson = `json_object(
  'messageId', json_extract(bundle, '$.target.messageId'),
  'evaluationCreatedAt', json_extract(bundle, '$.target.createdAt'),
  'traceId', COALESCE(
    json_extract(summary, '$.traceId'),
    json_extract(bundle, '$.target.traceId'),
    json_extract(bundle, '$.context.selectedItem.research.traceId'),
    json_extract(bundle, '$.context.run.id')
  ),
  'focus', json_extract(bundle, '$.context.focus'),
  'editor', json_extract(bundle, '$.context.editor')
)`;

export class ReviewFlags {
  private readonly screenshotDir: string;
  private readonly legacyScreenshotDir?: string;
  private readonly hasExplicitDir: boolean;
  private readonly customBlobStore?: BlobStore;
  private initPromise?: Promise<void>;
  private initializing = false;

  constructor(
    readonly log: TraceStore,
    screenshotDir?: string,
    blobStore?: BlobStore,
  ) {
    this.hasExplicitDir = Boolean(screenshotDir);
    this.customBlobStore = blobStore;
    this.screenshotDir = screenshotDir
      ? path.resolve(/* turbopackIgnore: true */ screenshotDir)
      : log.file === ":memory:" || log.file === ":custom:"
        ? path.join(os.tmpdir(), "cue2code-test-review-screenshots")
        : `${log.file}.screenshots`;
    if (!screenshotDir && log.file !== ":memory:" && log.file !== ":custom:") {
      this.legacyScreenshotDir = path.join(
        path.dirname(/* turbopackIgnore: true */ log.file),
        "review-screenshots",
      );
    }
  }

  private resolveBlobStore(): BlobStore {
    return (
      this.customBlobStore ??
      (!this.hasExplicitDir ? getBlobStore() : undefined) ??
      new NodeFsBlobStore(this.screenshotDir)
    );
  }

  static async open(
    log?: TraceStore,
    screenshotDir?: string,
    blobStore?: BlobStore,
  ): Promise<ReviewFlags> {
    const resolved = log ?? (await traces());
    return new ReviewFlags(resolved, screenshotDir, blobStore).ready();
  }

  async ready(): Promise<this> {
    if (this.initializing) return this;
    if (!this.initPromise) {
      this.initPromise = this.initialize().catch((err) => {
        this.initPromise = undefined;
        throw err;
      });
    }
    await this.initPromise;
    return this;
  }

  private async initialize(): Promise<void> {
    this.initializing = true;
    try {
      await this.log.ready();
      await this.log.db.exec(`CREATE TABLE IF NOT EXISTS review_flags (
        id TEXT PRIMARY KEY, createdAt INTEGER NOT NULL, status TEXT NOT NULL,
        requestHash TEXT NOT NULL, summary TEXT NOT NULL, bundle TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS review_flags_created ON review_flags(createdAt DESC);
        CREATE INDEX IF NOT EXISTS review_flags_attempt
          ON review_flags(json_extract(summary, '$.attemptId'), createdAt);
        CREATE TABLE IF NOT EXISTS review_flag_attempt_overlays (
          flagId TEXT PRIMARY KEY REFERENCES review_flags(id) ON DELETE CASCADE,
          overlay TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS review_flag_bundle_artifacts (
          flagId TEXT PRIMARY KEY REFERENCES review_flags(id) ON DELETE CASCADE,
          artifactRef TEXT NOT NULL
        );`);
    } finally {
      this.initializing = false;
    }
  }

  async getScreenshot(id: string): Promise<{ bytes: Buffer; mime: string } | null> {
    if (!UUID_RE.test(id)) return null;
    await this.ready();
    const row = await this.log.db.get<{ hasScreenshot: number | null }>(
      "SELECT json_extract(summary, '$.hasScreenshot') AS hasScreenshot FROM review_flags WHERE id = ?",
      [id],
    );
    if (!row?.hasScreenshot) return null;

    const stores = [this.resolveBlobStore()];
    if (this.legacyScreenshotDir && !this.customBlobStore && !getBlobStore()) {
      stores.push(new NodeFsBlobStore(this.legacyScreenshotDir));
    }
    for (const blobStore of stores) {
      for (const [ext, fallbackMime] of [
        ["jpg", "image/jpeg"],
        ["png", "image/png"],
        ["webp", "image/webp"],
      ] as const) {
        const obj = await blobStore.get(`${id}.${ext}`);
        if (obj) {
          return { bytes: obj.body, mime: obj.contentType || fallbackMime };
        }
      }
    }
    return null;
  }
  async get(id: string): Promise<ReviewFlag> {
    await this.ready();
    const row = await this.log.db.get<DiagnosticBundleRow & {
      status: "open" | "resolved";
      summary: string;
    }>(
      `SELECT status, summary, bundle, artifactRef FROM review_flags
       LEFT JOIN review_flag_bundle_artifacts ON flagId = id WHERE id = ?`,
      [id],
    );
    if (!row) throw new Error("Review flag not found.");
    return {
      ...JSON.parse(String(row.summary)),
      status: row.status,
      bundle: await readDiagnosticBundle(diagnosticArtifacts(this.log), row),
    };
  }
  async list(status?: "open" | "resolved", offset = 0) {
    await this.ready();
    const args = status ? [status] : [];
    const where = status ? "WHERE status=?" : "";
    const rows = await this.log.db.all<{ status: string; summary: string }>(
      `SELECT status,summary FROM review_flags ${where} ORDER BY createdAt DESC,rowid DESC LIMIT 50 OFFSET ?`,
      [...args, offset],
    );
    const totalRow = await this.log.db.get<{ n: number }>(
      `SELECT COUNT(*) n FROM review_flags ${where}`,
      args,
    );
    return {
      flags: rows.map((r) => ({
        ...JSON.parse(String(r.summary)),
        status: r.status,
      })) as ReviewFlagSummary[],
      total: Number(totalRow!.n),
    };
  }
  async forAttempt(attemptId: string): Promise<AttemptReviewFlag[]> {
    await this.ready();
    const rows = await this.log.db.all<{
      status: "open" | "resolved";
      summary: string;
      overlay: string;
    }>(
      `SELECT status, summary, COALESCE(overlay, ${attemptOverlayJson}) AS overlay
       FROM review_flags
       LEFT JOIN review_flag_attempt_overlays ON flagId = id
       WHERE json_extract(summary, '$.attemptId') = ?
       ORDER BY createdAt ASC, review_flags.rowid ASC`,
      [attemptId],
    );
    return rows.map((row) => {
      const summary = JSON.parse(row.summary) as ReviewFlagSummary;
      const { messageId, evaluationCreatedAt, traceId, focus, editor } = JSON.parse(
        row.overlay,
      ) as AttemptReviewFlag;
      return {
        ...summary,
        status: row.status,
        ...(typeof messageId === "string" ? { messageId } : {}),
        ...(typeof evaluationCreatedAt === "number" ? { evaluationCreatedAt } : {}),
        ...(typeof traceId === "string" ? { traceId } : {}),
        focus: focus ?? null,
        editor: editor ?? null,
      };
    });
  }
  async setStatus(id: string, status: "open" | "resolved") {
    await this.ready();
    await this.get(id);
    await this.log.db.run("UPDATE review_flags SET status=? WHERE id=?", [
      status,
      id,
    ]);
    return this.get(id);
  }
  async create(
    raw: unknown,
    deps: {
      attempt?: (id: string) => Attempt | Promise<Attempt>;
      prescription?: (id: string) => unknown | Promise<unknown>;
      settings?: () => unknown;
      mode?: (id?: string) => "practice" | "test";
    } = {},
  ) {
    await this.ready();
    const input = reviewFlagInputSchema.parse(raw);
    const hash = traceHash(input);
    const previous = await this.log.db.get<{ requestHash: string }>(
      "SELECT requestHash FROM review_flags WHERE id=?",
      [input.id],
    );
    if (previous) {
      if (previous.requestHash !== hash)
        throw new Error(
          "This flag was already saved with different content. Start a new flag.",
        );
      return this.get(input.id);
    }
    const target = input.target;
    let storedTarget = target;
    const at = Date.now();
    let context: unknown,
      title = "Agent run",
      traceId: string | undefined,
      attemptId: string | undefined,
      hasScreenshot = false,
      selectedLabel: string | undefined;
    let mode: "practice" | "test" =
      deps.mode?.() ?? ((await database()).memory.sandbox ? "test" : "practice");
    if (target.kind === "page-report") {
      selectedLabel = target.selectedElement?.label;
      const sem = target.selectedElement?.semantic;
      const pageCtx = target.pageContext;
      const candidateAttemptId = sem?.attemptId ?? pageCtx?.attemptId;
      const candidatePrescriptionId =
        sem?.prescriptionId ?? pageCtx?.prescriptionId;
      const candidateAocDay = sem?.aocDay ?? pageCtx?.aocDay;
      traceId = sem?.traceId ?? pageCtx?.traceId;

      if (target.screenshotDataUrl) {
        const imgMatch = SCREENSHOT_DATA_URL_RE.exec(
          target.screenshotDataUrl.trim(),
        );
        if (imgMatch) {
          const rawSubtype = imgMatch[1].toLowerCase();
          const ext = rawSubtype === "jpeg" ? "jpg" : rawSubtype;
          const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
          const bytes = Buffer.from(imgMatch[2], "base64");
          if (bytes.length > 0 && bytes.length <= 5 * 1024 * 1024) {
            await this.resolveBlobStore().put(`${input.id}.${ext}`, bytes, mime);
            hasScreenshot = true;
          }
        }
        // Keep screenshots in BlobStore rather than bloating the JSON bundle.
        storedTarget = { ...target, screenshotDataUrl: undefined };
      }

      const contextPayload: Record<string, unknown> = {
        url: target.url,
        viewport: target.viewport,
        ...(target.selectedElement
          ? { selectedElement: target.selectedElement }
          : {}),
        ...(target.pageContext ? { pageContext: target.pageContext } : {}),
        ...(target.codeSnapshot
          ? {
              visibleSource: target.codeSnapshot.source,
              codeSnapshot: target.codeSnapshot,
              sourceHash: traceHash(target.codeSnapshot.source),
            }
          : {}),
      };

      if (candidateAttemptId && UUID_RE.test(candidateAttemptId)) {
        attemptId = candidateAttemptId;
        try {
          const attemptStore = deps.attempt
            ? undefined
            : await store(candidateAttemptId);
          const a = structuredClone(
            deps.attempt
              ? await deps.attempt(candidateAttemptId)
              : await attemptStore!.get(candidateAttemptId),
          );
          mode =
            deps.mode?.(candidateAttemptId) ??
            (a.demonstration ||
            (attemptStore ?? (await store(candidateAttemptId))).memory.sandbox
              ? "test"
              : "practice");
          title = a.problem.title;
          contextPayload.attempt = a;
          if (!traceId) {
            traceId = await this.log.latestRunIdForAttempt(candidateAttemptId);
          }
        } catch {
          /* Stale or unavailable attempt ID; keep raw page/code snapshot. */
        }
      } else if (candidateAocDay !== undefined) {
        title = `AoC Day ${candidateAocDay}`;
        mode = "practice";
        try {
          contextPayload.aocDay = await (
            await aocDatabase()
          ).getDay(candidateAocDay);
        } catch {
          /* Ignore missing AoC record in isolated test runs. */
        }
      } else if (candidatePrescriptionId && UUID_RE.test(candidatePrescriptionId)) {
        try {
          const p = prescriptionSchema.parse(
            deps.prescription
              ? await deps.prescription(candidatePrescriptionId)
              : await prescription(candidatePrescriptionId),
          );
          title = p.title;
          contextPayload.prescription = p;
          if (!traceId) traceId = p.traceId;
        } catch {
          /* Ignore unavailable prescription record. */
        }
      }

      if (title === "Agent run") {
        title =
          pageCtx?.problemTitle ||
          selectedLabel ||
          pageCtx?.view ||
          target.pageTitle ||
          "Page report";
      }
      context = contextPayload;
    } else if (target.kind === "prescription") {
      const p = prescriptionSchema.parse(
        deps.prescription
          ? await deps.prescription(target.prescriptionId)
          : await prescription(target.prescriptionId),
      );
      context = { prescription: p };
      title = p.title;
      traceId = p.traceId;
    } else if (target.kind === "agent-run") {
      const detail = await this.log.detail(target.traceId);
      traceId = target.traceId;
      mode = detail.run.mode;
      attemptId = detail.run.attemptId ?? undefined;
      title = detail.run.role;
      context = { run: detail.run };
    } else {
      attemptId = target.attemptId;
      const attemptStore = deps.attempt ? undefined : await store(attemptId);
      const a = structuredClone(
        deps.attempt
          ? await deps.attempt(attemptId)
          : await attemptStore!.get(attemptId),
      );
      mode =
        deps.mode?.(attemptId) ??
        (a.demonstration ||
        (attemptStore ?? (await store(attemptId))).memory.sandbox
          ? "test"
          : "practice");
      title = a.problem.title;
      // Match only the requested saved reply; never substitute a later reply.
      let item: any;
      if (target.kind === "reflection")
        item = a.reflection?.messages.find(
          (m) => m.id === target.messageId && m.role === "assistant",
        );
      if (target.kind === "coaching")
        item =
          target.messageId === "legacy-feedback" && a.followup?.feedback
            ? { text: a.followup.feedback, research: a.followup.research }
            : a.followup?.messages?.find(
                (m) => m.id === target.messageId && m.role === "assistant",
              );
      if (target.kind === "java-help")
        item = a.javaHelp?.find(
          (h) => h.id === target.messageId && h.deliveredAt,
        );
      if (target.kind === "evaluation")
        item = a.evaluations.find((e) => e.createdAt === target.createdAt);
      if (target.kind !== "editor" && !item)
        throw new Error(
          "That saved reply is no longer available. Flag the current editor instead.",
        );
      traceId = item?.research?.traceId;
      let visibleSource = a.source;
      if (target.kind === "editor") {
        // Editor flags may capture unsaved live text. Validate coordinates against
        // that captured text and label it separately from acknowledged recording.
        const draft = {
          ...a,
          followup: {
            answer: "",
            answeredAt: 0,
            ...a.followup,
            coachedCode: target.source,
          },
        };
        validateEditorContext(draft, {
          ...target.editor,
          source: "coached",
          seq: undefined,
        });
        if (target.editor.seq !== undefined) {
          if (
            target.editor.source !== "recording" ||
            (target.editor.seq !== 0 &&
              !a.events.some((e) => e.seq === target.editor.seq))
          )
            throw new Error("The selected replay event is unavailable.");
          if (replay(a, target.editor.seq) !== target.source)
            throw new Error("The captured replay does not match that event.");
        }
        visibleSource = target.source;
        traceId = await this.log.latestRunIdForAttempt(attemptId, "workflow");
      } else if (item?.focus) {
        visibleSource = replay(a, item.focus.pauseSeq ?? item.focus.endSeq);
      }
      a.javaHelp = a.javaHelp?.map((h) =>
        h.deliveredAt
          ? h
          : {
              ...h,
              answer: undefined,
              research: undefined,
              sources: undefined,
            },
      );
      context = {
        attempt: a,
        selectedItem: item,
        visibleSource,
        sourceHash: traceHash(visibleSource),
        sourceOrigin:
          target.kind === "editor" && target.editor.seq === undefined
            ? "editor snapshot (may contain unsaved changes)"
            : "saved attempt",
        editor: target.kind === "editor" ? target.editor : item?.editor,
        focus: item?.focus,
      };
    }
    let captured: unknown = null,
      traceState: ReviewFlagSummary["traceState"] = "none",
      traceCount = 0;
    let traceNote =
      "No trace was attached to this item. Older replies may predate tracing.";
    if (traceId) {
      try {
        const data = await this.log.export(traceId);
        captured = data;
        traceCount = data.runs.length;
        traceState = "captured";
        traceNote = data.runs.some((r) => r.status === "running")
          ? "Captured while a run was active; later events are not part of this copy."
          : "Independent copy of the available run family. Diagnostic retention and clear actions do not remove it.";
      } catch {
        traceState = "unavailable";
        traceNote =
          "The linked trace was unavailable at capture (it may have expired or been cleared). The saved item is preserved.";
      }
    }
    if (target.kind === "editor" && traceState === "captured")
      traceNote +=
        " This is the latest agent run for the attempt; it may not be related to the editor issue.";
    let settingsAtCapture: unknown;
    try {
      settingsAtCapture = (deps.settings ?? readAgentSettings)();
    } catch {
      settingsAtCapture = { unavailable: true };
    }
    const summary: ReviewFlagSummary = {
      id: input.id,
      createdAt: at,
      status: "open",
      category: input.category,
      note: input.note,
      title,
      kind: target.kind,
      mode,
      attemptId,
      traceState,
      traceCount,
      ...(traceId ? { traceId } : {}),
      ...(hasScreenshot ? { hasScreenshot: true } : {}),
      ...(selectedLabel ? { selectedLabel } : {}),
    };
    const bundle: ReviewFlag["bundle"] = {
      format: "cue2code-review-flag",
      version: 1,
      capturedAt: at,
      target: stripVerbatimProblemContentDeep(storedTarget) as ReviewFlag["bundle"]["target"],
      context: stripVerbatimProblemContentDeep(context),
      settingsAtCapture,
      traces: stripVerbatimProblemContentDeep(captured),
      traceNote,
    };
    const encoded = JSON.stringify(redact(bundle));
    if (Buffer.byteLength(encoded) > 64 * 1024 * 1024)
      throw new Error(
        "This review bundle exceeds 64 MB. Flag a smaller context or export the attempt separately.",
      );
    // Publish the report and its projection together. A racing retry with
    // the same capture must preserve the original report and its status.
    await this.log.db.transaction(async (tx) => {
      const inserted = await tx.run(
        `INSERT INTO review_flags(id,createdAt,status,requestHash,summary,bundle)
         VALUES(?,?,'open',?,?,?) ON CONFLICT(id) DO NOTHING`,
        [input.id, at, hash, JSON.stringify(redact(summary)), encoded],
      );
      if (!inserted.changes) {
        const saved = await tx.get<{ requestHash: string }>(
          "SELECT requestHash FROM review_flags WHERE id=?",
          [input.id],
        );
        if (saved?.requestHash !== hash)
          throw new Error(
            "This flag was already saved with different content. Start a new flag.",
          );
        return;
      }
      if (attemptId) {
        await tx.run(
          `INSERT INTO review_flag_attempt_overlays(flagId,overlay)
           SELECT id,${attemptOverlayJson} FROM review_flags WHERE id=?`,
          [input.id],
        );
      }
    });
    return this.get(input.id);
  }
}
async function prescription(id: string) {
  const db = await database();
  const p = await db.memory.getPrescriptionUseById(id);
  if (!p) throw new Error("That recommendation is no longer available.");
  return p;
}
