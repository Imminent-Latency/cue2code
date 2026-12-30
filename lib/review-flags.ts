import { createHash, randomUUID } from "node:crypto";
import os from "node:os";
import path from "node:path";
import { getBlobStore, NodeFsBlobStore, type BlobStore } from "./blob";
import { diagnosticArtifacts, readDiagnosticBundle, type DiagnosticBundleRow } from "./diagnostic-bundle-artifacts";
import { readAgentSettings } from "./agent-settings-store";
import {
  traces,
  redact,
  scrubIncidentalPii,
  traceHash,
  type TraceStore,
} from "./agent-traces";
import { aocDatabase } from "./aoc-store";
import { getStorageProvider } from "./db";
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
const DAY_MS = 86_400_000;
const SCREENSHOT_PENDING_STALE_MS = 3_600_000;

type VerifiedScreenshot = {
  bytes: Buffer;
  ext: "jpg" | "png" | "webp";
  mime: string;
  sha256: string;
};

function parseVerifiedScreenshot(dataUrl: string): VerifiedScreenshot | null {
  const imgMatch = SCREENSHOT_DATA_URL_RE.exec(dataUrl.trim());
  if (!imgMatch) return null;
  const rawSubtype = imgMatch[1].toLowerCase();
  const declaredExt: "jpg" | "png" | "webp" =
    rawSubtype === "jpeg" ? "jpg" : (rawSubtype as "jpg" | "png" | "webp");
  const bytes = Buffer.from(imgMatch[2].replace(/\s+/g, ""), "base64");
  if (bytes.length === 0 || bytes.length > 5 * 1024 * 1024) return null;
  const isPng =
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a;
  const isJpeg =
    bytes.length >= 3 &&
    bytes[0] === 0xff &&
    bytes[1] === 0xd8 &&
    bytes[2] === 0xff;
  const isWebp =
    bytes.length >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP";
  let ext: "jpg" | "png" | "webp" | undefined;
  if (declaredExt === "png" && isPng) ext = "png";
  else if (declaredExt === "jpg" && isJpeg) ext = "jpg";
  else if (declaredExt === "webp" && isWebp) ext = "webp";
  if (!ext) return null;
  const mime = ext === "jpg" ? "image/jpeg" : `image/${ext}`;
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  return { bytes, ext, mime, sha256 };
}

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

  private scopeSegment(): string {
    const rawScope =
      getStorageProvider()?.scopeId ||
      (this.log.file === ":memory:" || this.log.file === ":custom:"
        ? "memory"
        : path.basename(this.log.file));
    return createHash("sha256")
      .update(`${rawScope}:${this.log.scope}`)
      .digest("hex")
      .slice(0, 16);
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
        );
        CREATE TABLE IF NOT EXISTS review_flag_screenshot_attachments (
          flagId TEXT PRIMARY KEY REFERENCES review_flags(id) ON DELETE CASCADE,
          blobKey TEXT NOT NULL UNIQUE,
          mime TEXT NOT NULL,
          bytes INTEGER NOT NULL,
          sha256 TEXT NOT NULL,
          state TEXT NOT NULL CHECK(state IN ('pending', 'ready', 'expired', 'deleted')),
          generation TEXT NOT NULL,
          expiresAt INTEGER NOT NULL,
          updatedAt INTEGER NOT NULL
        );
        CREATE INDEX IF NOT EXISTS review_flag_screenshots_expires
          ON review_flag_screenshot_attachments(state, expiresAt);`);
    } finally {
      this.initializing = false;
    }
  }

  async getScreenshot(
    id: string,
    now = Date.now(),
  ): Promise<{ bytes: Buffer; mime: string } | null> {
    if (!UUID_RE.test(id)) return null;
    await this.ready();
    const att = await this.log.db.get<{
      blobKey: string;
      mime: string;
      state: string;
      expiresAt: number;
    }>(
      `SELECT a.blobKey, a.mime, a.state, a.expiresAt
       FROM review_flag_screenshot_attachments a
       INNER JOIN review_flags f ON f.id = a.flagId
       WHERE a.flagId = ? AND json_extract(f.summary, '$.hasScreenshot') = 1`,
      [id],
    );
    if (!att || att.state !== "ready" || now >= Number(att.expiresAt)) {
      return null;
    }
    const obj = await this.resolveBlobStore().get(att.blobKey);
    if (!obj) return null;
    return { bytes: obj.body, mime: obj.contentType || att.mime };
  }

  async sweepExpiredScreenshots(
    now = Date.now(),
  ): Promise<{ swept: number; failed: number }> {
    await this.ready();
    const rows = await this.log.db.all<{
      flagId: string;
      blobKey: string;
      state: string;
    }>(
      `SELECT flagId, blobKey, state
       FROM review_flag_screenshot_attachments
       WHERE (state = 'ready' AND expiresAt <= ?)
          OR (state = 'pending' AND updatedAt <= ?)
          OR state = 'expired'`,
      [now, now - SCREENSHOT_PENDING_STALE_MS],
    );
    const blobs = this.resolveBlobStore();
    let swept = 0;
    let failed = 0;
    for (const row of rows) {
      if (row.state !== "expired") {
        await this.log.db.run(
          `UPDATE review_flag_screenshot_attachments
           SET state = 'expired', updatedAt = ?
           WHERE flagId = ? AND state = ?`,
          [now, row.flagId, row.state],
        );
      }
      try {
        await blobs.delete(row.blobKey);
        await this.log.db.run(
          `UPDATE review_flag_screenshot_attachments
           SET state = 'deleted', updatedAt = ?
           WHERE flagId = ?`,
          [now, row.flagId],
        );
        swept++;
      } catch {
        failed++;
      }
    }
    return { swept, failed };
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
    const now = Date.now();
    await this.log.db.transaction(async (tx) => {
      await tx.run("UPDATE review_flags SET status=? WHERE id=?", [
        status,
        id,
      ]);
      if (status === "resolved") {
        await tx.run(
          `UPDATE review_flag_screenshot_attachments
           SET expiresAt = MIN(expiresAt, ?), updatedAt = ?
           WHERE flagId = ? AND state IN ('pending', 'ready')`,
          [now + 30 * DAY_MS, now, id],
        );
      }
    });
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
    const target = input.target;
    const parsedShot =
      target.kind === "page-report" && target.screenshotDataUrl
        ? parseVerifiedScreenshot(target.screenshotDataUrl)
        : null;

    const completePendingUpload = async (pending: {
      blobKey: string;
      generation: string;
    }) => {
      if (!parsedShot) return;
      const blobs = this.resolveBlobStore();
      await blobs.put(pending.blobKey, parsedShot.bytes, parsedShot.mime);
      const fin = await this.log.db.run(
        `UPDATE review_flag_screenshot_attachments
         SET state = 'ready', updatedAt = ?
         WHERE flagId = ? AND generation = ? AND state = 'pending'`,
        [Date.now(), input.id, pending.generation],
      );
      if (!fin.changes) {
        try {
          await blobs.delete(pending.blobKey);
        } catch {
          /* Best-effort orphan cleanup when row was removed/expired mid-upload. */
        }
      }
    };

    const previous = await this.log.db.get<{ requestHash: string }>(
      "SELECT requestHash FROM review_flags WHERE id=?",
      [input.id],
    );
    if (previous) {
      if (previous.requestHash !== hash)
        throw new Error(
          "This flag was already saved with different content. Start a new flag.",
        );
      if (parsedShot) {
        const existingAtt = await this.log.db.get<{
          blobKey: string;
          generation: string;
          state: string;
          sha256: string;
        }>(
          "SELECT blobKey, generation, state, sha256 FROM review_flag_screenshot_attachments WHERE flagId=?",
          [input.id],
        );
        if (
          existingAtt &&
          existingAtt.state === "pending" &&
          existingAtt.sha256 === parsedShot.sha256
        ) {
          await completePendingUpload({
            blobKey: existingAtt.blobKey,
            generation: existingAtt.generation,
          });
        }
      }
      return this.get(input.id);
    }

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
      selectedLabel =
        target.selectedElement?.label ??
        (target.annotations?.length
          ? `${target.annotations.length} pinned ${target.annotations.length === 1 ? "comment" : "comments"}`
          : undefined);
      const sem = target.selectedElement?.semantic;
      const pageCtx = target.pageContext;
      const candidateAttemptId = sem?.attemptId ?? pageCtx?.attemptId;
      const candidatePrescriptionId =
        sem?.prescriptionId ?? pageCtx?.prescriptionId;
      const candidateAocDay = sem?.aocDay ?? pageCtx?.aocDay;
      traceId = sem?.traceId ?? pageCtx?.traceId;

      if (target.screenshotDataUrl) {
        hasScreenshot = Boolean(parsedShot);
        // Keep screenshots in BlobStore rather than bloating the JSON bundle.
        storedTarget = { ...target, screenshotDataUrl: undefined };
      }

      const contextPayload: Record<string, unknown> = {
        url: target.url,
        viewport: target.viewport,
        ...(target.selectedElement
          ? { selectedElement: target.selectedElement }
          : {}),
        ...(target.annotations?.length
          ? { annotations: target.annotations }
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
    const bundle: ReviewFlag["bundle"] = scrubIncidentalPii(
      redact({
        format: "cue2code-review-flag",
        version: 1,
        capturedAt: at,
        target: stripVerbatimProblemContentDeep(storedTarget) as ReviewFlag["bundle"]["target"],
        context: stripVerbatimProblemContentDeep(context),
        settingsAtCapture,
        traces: stripVerbatimProblemContentDeep(captured),
        traceNote,
      }),
    );
    const encoded = JSON.stringify(bundle);
    if (Buffer.byteLength(encoded) > 64 * 1024 * 1024)
      throw new Error(
        "This review bundle exceeds 64 MB. Flag a smaller context or export the attempt separately.",
      );
    const encodedSummary = JSON.stringify(scrubIncidentalPii(redact(summary)));
    let pendingUpload: { blobKey: string; generation: string } | null = null;
    // Publish the report, attachment placeholder, and overlay atomically.
    // A racing retry with the same capture preserves the original report and status.
    await this.log.db.transaction(async (tx) => {
      const inserted = await tx.run(
        `INSERT INTO review_flags(id,createdAt,status,requestHash,summary,bundle)
         VALUES(?,?,'open',?,?,?) ON CONFLICT(id) DO NOTHING`,
        [input.id, at, hash, encodedSummary, encoded],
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
        if (parsedShot) {
          const existingAtt = await tx.get<{
            blobKey: string;
            generation: string;
            state: string;
            sha256: string;
          }>(
            "SELECT blobKey, generation, state, sha256 FROM review_flag_screenshot_attachments WHERE flagId=?",
            [input.id],
          );
          if (
            existingAtt &&
            existingAtt.state === "pending" &&
            existingAtt.sha256 === parsedShot.sha256
          ) {
            pendingUpload = {
              blobKey: existingAtt.blobKey,
              generation: existingAtt.generation,
            };
          }
        }
        return;
      }
      if (attemptId) {
        await tx.run(
          `INSERT INTO review_flag_attempt_overlays(flagId,overlay)
           SELECT id,${attemptOverlayJson} FROM review_flags WHERE id=?`,
          [input.id],
        );
      }
      if (parsedShot) {
        const generation = randomUUID();
        const blobKey = `screenshots/${this.scopeSegment()}/${input.id}/${generation}.${parsedShot.ext}`;
        await tx.run(
          `INSERT INTO review_flag_screenshot_attachments
           (flagId, blobKey, mime, bytes, sha256, state, generation, expiresAt, updatedAt)
           VALUES (?, ?, ?, ?, ?, 'pending', ?, ?, ?)`,
          [
            input.id,
            blobKey,
            parsedShot.mime,
            parsedShot.bytes.length,
            parsedShot.sha256,
            generation,
            at + 90 * DAY_MS,
            at,
          ],
        );
        pendingUpload = { blobKey, generation };
      }
    });
    if (pendingUpload) {
      await completePendingUpload(pendingUpload);
    }
    return this.get(input.id);
  }
}
async function prescription(id: string) {
  const db = await database();
  const p = await db.memory.getPrescriptionUseById(id);
  if (!p) throw new Error("That recommendation is no longer available.");
  return p;
}
