import { deleteDiagnosticArtifact, diagnosticArtifacts, readDiagnosticBundle, type DiagnosticBundleRow } from "./diagnostic-bundle-artifacts";
import { readAgentSettings } from "./agent-settings-store";
import { traces, redact, scrubIncidentalPii, type TraceStore } from "./agent-traces";
import { aocDatabase } from "./aoc-store";
import { systemsCheckDatabase } from "./systemscheck-store";
import { AOC_YEAR, type AocHelpEntry } from "./aoc-types";
import { prescriptionSchema } from "./prescription-types";
import { stripVerbatimProblemContentDeep } from "./problem-content";
import { database, store } from "./store";
import type { Attempt } from "./types";
import {
  aiFeedbackInputSchema,
  FEEDBACK_SENTIMENT_META,
  feedbackInteractionKinds,
  feedbackSentiments,
  feedbackSubjectKey,
  type AiFeedbackRecord,
  type AiFeedbackSummary,
  type FeedbackInteractionKind,
  type FeedbackSentiment,
} from "./ai-feedback-types";

type FeedbackExportFilters = {
  kind?: FeedbackInteractionKind;
  sentiment?: FeedbackSentiment;
};

export type AiFeedbackDeps = {
  attempt?: (id: string) => Attempt | Promise<Attempt>;
  aocHelp?: (day: number, year?: number) => AocHelpEntry[] | Promise<AocHelpEntry[]>;
  prescription?: (id: string) => unknown | Promise<unknown>;
  settings?: () => unknown;
  mode?: (id?: string) => "practice" | "test";
};

async function readPrescriptionRecord(id: string) {
  const db = await database();
  const prescription = await db.memory.getPrescriptionUseById(id);
  if (!prescription) throw new Error("That recommendation is no longer available.");
  return prescription;
}

export class AiFeedbackStore {
  private initPromise?: Promise<void>;
  private initializing = false;

  constructor(readonly log: TraceStore) {}

  static async open(log?: TraceStore): Promise<AiFeedbackStore> {
    const resolved = log ?? (await traces());
    return new AiFeedbackStore(resolved).ready();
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
      await this.log.db.exec(`CREATE TABLE IF NOT EXISTS ai_feedback (
        id TEXT PRIMARY KEY,
        subjectKey TEXT NOT NULL UNIQUE,
        createdAt INTEGER NOT NULL,
        updatedAt INTEGER NOT NULL,
        kind TEXT NOT NULL,
        sentiment TEXT NOT NULL,
        score INTEGER NOT NULL,
        attemptId TEXT,
        summary TEXT NOT NULL,
        bundle TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS ai_feedback_created ON ai_feedback(createdAt DESC);
      CREATE INDEX IF NOT EXISTS ai_feedback_attempt ON ai_feedback(attemptId);
      CREATE INDEX IF NOT EXISTS ai_feedback_kind_sentiment ON ai_feedback(kind, sentiment);
      CREATE TABLE IF NOT EXISTS ai_feedback_bundle_artifacts (
        feedbackId TEXT PRIMARY KEY REFERENCES ai_feedback(id) ON DELETE CASCADE,
        artifactRef TEXT NOT NULL
      );`);
    } finally {
      this.initializing = false;
    }
  }

  async get(id: string): Promise<AiFeedbackRecord> {
    await this.ready();
    const row = await this.log.db.get<DiagnosticBundleRow & { summary: string }>(
      `SELECT summary, bundle, artifactRef FROM ai_feedback
       LEFT JOIN ai_feedback_bundle_artifacts ON feedbackId = id WHERE id = ?`,
      [id],
    );
    if (!row) throw new Error("Feedback entry not found.");
    return {
      ...(JSON.parse(String(row.summary)) as AiFeedbackSummary),
      bundle: await readDiagnosticBundle(diagnosticArtifacts(this.log), row),
    };
  }

  async getBySubjectKey(subjectKey: string): Promise<AiFeedbackRecord | null> {
    await this.ready();
    const row = await this.log.db.get<DiagnosticBundleRow & { summary: string }>(
      `SELECT summary, bundle, artifactRef FROM ai_feedback
       LEFT JOIN ai_feedback_bundle_artifacts ON feedbackId = id WHERE subjectKey = ?`,
      [subjectKey],
    );
    if (!row) return null;
    return {
      ...(JSON.parse(String(row.summary)) as AiFeedbackSummary),
      bundle: await readDiagnosticBundle(diagnosticArtifacts(this.log), row),
    };
  }

  async forAttempt(attemptId: string): Promise<AiFeedbackSummary[]> {
    await this.ready();
    const rows = await this.log.db.all<{ summary: string }>(
      "SELECT summary FROM ai_feedback WHERE attemptId=? ORDER BY createdAt DESC, rowid DESC",
      [attemptId],
    );
    return rows.map((r) => JSON.parse(String(r.summary)) as AiFeedbackSummary);
  }

  async forSubjectKeys(
    keys: string[],
  ): Promise<Record<string, AiFeedbackSummary>> {
    await this.ready();
    const clean = Array.from(new Set(keys.filter(Boolean))).slice(0, 200);
    if (clean.length === 0) return {};
    const placeholders = clean.map(() => "?").join(",");
    const rows = await this.log.db.all<{ subjectKey: string; summary: string }>(
      `SELECT subjectKey,summary FROM ai_feedback WHERE subjectKey IN (${placeholders})`,
      clean,
    );
    const out: Record<string, AiFeedbackSummary> = {};
    for (const r of rows) {
      out[String(r.subjectKey)] = JSON.parse(
        String(r.summary),
      ) as AiFeedbackSummary;
    }
    return out;
  }

  async list(options?: {
    kind?: FeedbackInteractionKind;
    sentiment?: FeedbackSentiment;
    attemptId?: string;
    offset?: number;
    limit?: number;
  }) {
    await this.ready();
    const offset = Math.max(0, options?.offset ?? 0);
    const limit = Math.max(1, Math.min(200, options?.limit ?? 50));
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (options?.kind) {
      clauses.push("kind=?");
      args.push(options.kind);
    }
    if (options?.sentiment) {
      clauses.push("sentiment=?");
      args.push(options.sentiment);
    }
    if (options?.attemptId) {
      clauses.push("attemptId=?");
      args.push(options.attemptId);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const items = (
      await this.log.db.all<{ summary: string }>(
        `SELECT summary FROM ai_feedback ${where} ORDER BY updatedAt DESC, rowid DESC LIMIT ? OFFSET ?`,
        [...args, limit, offset],
      )
    ).map((r) => JSON.parse(String(r.summary)) as AiFeedbackSummary);

    const totalRow = await this.log.db.get<{ n: number }>(
      `SELECT COUNT(*) n FROM ai_feedback ${where}`,
      args,
    );
    const total = Number(totalRow?.n ?? 0);

    const countsBySentiment = Object.fromEntries(
      feedbackSentiments.map((s) => [s, 0]),
    ) as Record<FeedbackSentiment, number>;
    for (const row of await this.log.db.all<{ sentiment: string; n: number }>(
      "SELECT sentiment, COUNT(*) AS n FROM ai_feedback GROUP BY sentiment",
    )) {
      const s = String(row.sentiment) as FeedbackSentiment;
      if (s in countsBySentiment) countsBySentiment[s] = Number(row.n);
    }

    const countsByKind = Object.fromEntries(
      feedbackInteractionKinds.map((k) => [k, 0]),
    ) as Record<FeedbackInteractionKind, number>;
    for (const row of await this.log.db.all<{ kind: string; n: number }>(
      "SELECT kind, COUNT(*) AS n FROM ai_feedback GROUP BY kind",
    )) {
      const k = String(row.kind) as FeedbackInteractionKind;
      if (k in countsByKind) countsByKind[k] = Number(row.n);
    }

    return { items, total, countsBySentiment, countsByKind };
  }

  async writeJsonl(
    options: FeedbackExportFilters | undefined,
    writeLine: (line: string) => void | Promise<void>,
  ): Promise<void> {
    await this.ready();
    const clauses: string[] = [];
    const args: Array<string | number> = [];
    if (options?.kind) {
      clauses.push("kind=?");
      args.push(options.kind);
    }
    if (options?.sentiment) {
      clauses.push("sentiment=?");
      args.push(options.sentiment);
    }
    const where = clauses.length ? `WHERE ${clauses.join(" AND ")}` : "";
    const artifacts = diagnosticArtifacts(this.log);
    await this.log.db.transaction(async (tx) => {
      const selected = await tx.all<{ rowid: number; bytes: number }>(
        `SELECT rowid, length(CAST(bundle AS BLOB)) AS bytes
         FROM ai_feedback ${where} ORDER BY createdAt ASC, rowid ASC`,
        args,
      );

      // Group only small inline bodies together. An individual large body
      // above the target size gets its own read and is released before the next.
      for (let cursor = 0; cursor < selected.length;) {
        const ids: number[] = [];
        let bytes = 0;
        while (cursor < selected.length && ids.length < 50) {
          const row = selected[cursor];
          if (ids.length && bytes + row.bytes > 4 * 1024 * 1024) break;
          ids.push(row.rowid);
          bytes += row.bytes;
          cursor++;
        }
        const rows = await tx.all<DiagnosticBundleRow & { summary: string }>(
          `SELECT summary, bundle, artifactRef FROM ai_feedback
           LEFT JOIN ai_feedback_bundle_artifacts ON feedbackId = id
           WHERE ai_feedback.rowid IN (${ids.map(() => "?").join(",")})
           ORDER BY createdAt ASC, ai_feedback.rowid ASC`,
          ids,
        );
        for (const row of rows) {
          const summary = JSON.parse(row.summary) as AiFeedbackSummary;
          const bundle = await readDiagnosticBundle<AiFeedbackRecord["bundle"]>(artifacts, row);
          await writeLine(JSON.stringify({ ...summary, bundle }));
        }
      }
    }, "read");
  }

  async exportJsonl(options?: FeedbackExportFilters): Promise<string> {
    const lines: string[] = [];
    await this.writeJsonl(options, (line) => { lines.push(line); });
    return lines.join("\n");
  }

  async upsert(
    raw: unknown,
    deps: AiFeedbackDeps = {},
  ): Promise<AiFeedbackSummary> {
    await this.ready();
    const input = aiFeedbackInputSchema.parse(raw);
    const target = input.target;
    const subjectKey = feedbackSubjectKey(target);
    const meta = FEEDBACK_SENTIMENT_META[input.sentiment];
    let title = "AI interaction";
    let mode: "practice" | "test" =
      deps.mode?.() ?? ((await database()).memory.sandbox ? "test" : "practice");
    let attemptId: string | undefined;
    let traceId: string | undefined;
    const extraTraceIds: string[] = [];
    let model: string | undefined;
    let effort: string | undefined;
    let context: unknown;

    if (target.kind === "prescription") {
      const p = prescriptionSchema.parse(
        deps.prescription
          ? await deps.prescription(target.prescriptionId)
          : await readPrescriptionRecord(target.prescriptionId),
      );
      title = `Recommendation: ${p.title}`;
      traceId = p.traceId;
      model = p.model;
      effort = p.effort;
      context = { prescription: p };
    } else if (target.kind === "prescription-coach") {
      title = target.slug
        ? `Recommendation adjustment (${target.slug})`
        : "Recommendation adjustment";
      context = {
        interactionId: target.interactionId,
        userMessage: target.message,
        coachReply: target.reply,
        slug: target.slug,
        language: target.language,
      };
      const recentRun = await this.log.latestRunByRoles([
        "planner",
        "prescription",
        "coach",
      ]);
      if (recentRun?.id) {
        traceId = recentRun.id;
        if (typeof recentRun.model === "string") model = recentRun.model;
        if (typeof recentRun.effort === "string") effort = recentRun.effort;
      }
    } else if (target.kind === "aoc-reference-help") {
      const year = target.year ?? AOC_YEAR;
      const entries = (
        deps.aocHelp
          ? await deps.aocHelp(target.day, year)
          : await (await aocDatabase()).getHelp(target.day, year)
      ) as AocHelpEntry[];
      const item = entries.find((h) => h.id === target.messageId);
      title = `AoC Day ${target.day} Cue`;
      mode = "practice";
      traceId = item?.research?.traceId;
      model = item?.model;
      effort = item?.effort;
      context = {
        day: target.day,
        year,
        language: item?.language ?? target.language ?? "java",
        entry: item ?? { id: target.messageId },
      };
    } else if (target.kind === "systemscheck-reference-help") {
      const entries = await (await systemsCheckDatabase()).getHelp(target.mission);
      const item = entries.find((h) => h.id === target.messageId);
      title = `Systems Check Mission ${target.mission} Cue`;
      mode = "practice";
      traceId = item?.research?.traceId;
      model = item?.model;
      effort = item?.effort;
      context = {
        mission: target.mission,
        language: item?.language ?? target.language ?? "java",
        entry: item ?? { id: target.messageId },
      };
    } else {
      attemptId = target.attemptId;
      const attemptStore = deps.attempt ? undefined : await store(attemptId);
      const attempt = structuredClone(
        deps.attempt
          ? await deps.attempt(attemptId)
          : await attemptStore!.get(attemptId),
      );
      mode =
        deps.mode?.(attemptId) ??
        (attempt.demonstration || (attemptStore ?? (await store(attemptId))).memory.sandbox
          ? "test"
          : "practice");
      title = attempt.problem.title;

      if (target.kind === "coaching-session") {
        const assistantMsgs =
          attempt.followup?.messages?.filter((m) => m.role === "assistant") ??
          [];
        const lastCoach = assistantMsgs.at(-1);
        traceId =
          lastCoach?.research?.traceId ?? attempt.followup?.research?.traceId;
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          language: attempt.language,
          learningExit: attempt.learningExit,
          followup: attempt.followup,
        };
      } else if (target.kind === "coaching-message") {
        const msg =
          target.messageId === "legacy-feedback" && attempt.followup?.feedback
            ? {
                id: "legacy-feedback",
                role: "assistant",
                text: attempt.followup.feedback,
                research: attempt.followup.research,
              }
            : attempt.followup?.messages?.find(
                (m) => m.id === target.messageId && m.role === "assistant",
              );
        traceId = msg?.research?.traceId;
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          selectedMessage: msg ?? { id: target.messageId },
          followupMessages: attempt.followup?.messages ?? [],
        };
      } else if (target.kind === "reflection-session") {
        const assistantMsgs =
          attempt.reflection?.messages?.filter((m) => m.role === "assistant") ??
          [];
        const lastReflect = assistantMsgs.at(-1);
        const qr =
          attempt.reflection?.questionReview ??
          attempt.evaluations.findLast((e) => e.questionReview)?.questionReview;
        traceId =
          lastReflect?.research?.traceId ??
          attempt.evaluations.at(-1)?.research?.traceId ??
          qr?.traceId;
        for (const m of assistantMsgs) {
          if (m.research?.traceId) extraTraceIds.push(m.research.traceId);
        }
        const latestEvalTraceId = attempt.evaluations.at(-1)?.research?.traceId;
        if (latestEvalTraceId) extraTraceIds.push(latestEvalTraceId);
        if (qr?.traceId) extraTraceIds.push(qr.traceId);
        extraTraceIds.push(
          ...(await this.log.rootIdsForAttemptKind(attempt.id, "question-review")),
        );
        model = attempt.evaluations.at(-1)?.model ?? qr?.model;
        effort = attempt.evaluations.at(-1)?.effort ?? qr?.effort;
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          language: attempt.language,
          reflection: attempt.reflection,
          latestEvaluation: attempt.evaluations.at(-1),
        };
      } else if (target.kind === "reflection-message") {
        const msg = attempt.reflection?.messages?.find(
          (m) => m.id === target.messageId && m.role === "assistant",
        );
        const qr =
          attempt.reflection?.questionReview ??
          attempt.evaluations.findLast((e) => e.questionReview)?.questionReview;
        traceId = msg?.research?.traceId;
        if (qr?.traceId) extraTraceIds.push(qr.traceId);
        extraTraceIds.push(
          ...(await this.log.rootIdsForAttemptKind(attempt.id, "question-review")),
        );
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          selectedMessage: msg ?? { id: target.messageId },
          reflectionMessages: attempt.reflection?.messages ?? [],
          questionReview: qr ?? null,
        };
      } else if (target.kind === "question-review") {
        const qr =
          attempt.reflection?.questionReview ??
          attempt.evaluations.findLast((e) => e.questionReview)?.questionReview;
        traceId = qr?.traceId;
        model = qr?.model;
        effort = qr?.effort;
        extraTraceIds.push(
          ...(await this.log.rootIdsForAttemptKind(attempt.id, "question-review")),
        );
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          language: attempt.language,
          questionReview: qr ?? null,
        };
      } else if (target.kind === "question-review-item") {
        const qr =
          attempt.reflection?.questionReview ??
          attempt.evaluations.findLast((e) => e.questionReview)?.questionReview;
        const entry = qr?.questions.find(
          (q) => q.question.id === target.questionId,
        );
        traceId = entry?.judgeTraceId ?? entry?.analystTraceId ?? qr?.traceId;
        model = qr?.model;
        effort = qr?.effort;
        for (const id of [
          entry?.analystTraceId,
          entry?.judgeTraceId,
          qr?.traceId,
        ]) {
          if (id) extraTraceIds.push(id);
        }
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          language: attempt.language,
          questionId: target.questionId,
          entry: entry ?? { question: { id: target.questionId } },
          reviewMeta: qr
            ? {
                revision: qr.revision,
                model: qr.model,
                effort: qr.effort,
                traceId: qr.traceId,
                coverageComplete: qr.coverageComplete,
              }
            : null,
        };
      } else if (target.kind === "debrief-evaluation") {
        const ev =
          attempt.evaluations.find((e) => e.createdAt === target.createdAt) ??
          attempt.evaluations.at(-1);
        traceId = ev?.research?.traceId;
        model = ev?.debriefModel ?? ev?.model;
        effort = ev?.debriefEffort ?? ev?.effort;
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          evaluation: ev ?? { createdAt: target.createdAt },
        };
      } else if (target.kind === "reference-help") {
        const helpEntry = attempt.javaHelp?.find(
          (h) => h.id === target.messageId,
        );
        traceId = helpEntry?.research?.traceId;
        model = helpEntry?.model;
        effort = helpEntry?.effort;
        context = {
          attemptId: attempt.id,
          problem: attempt.problem,
          entry: helpEntry ?? { id: target.messageId },
        };
      }
    }

    let capturedTraces: unknown = null;
    let traceState: AiFeedbackSummary["traceState"] = "none";
    let traceCount = 0;
    let traceNote = "No trace was attached to this AI interaction.";
    const traceIds = Array.from(
      new Set(
        [traceId, ...extraTraceIds].filter((id): id is string => Boolean(id)),
      ),
    );
    if (traceIds.length > 0) {
      try {
        const exported =
          traceIds.length === 1
            ? await this.log.export(traceIds[0])
            : await this.log.exportMany(traceIds);
        capturedTraces = exported;
        traceCount = exported.runs.length;
        traceState = "captured";
        traceNote =
          traceIds.length > 1
            ? "Independent copy of the linked run families for human eval datasets."
            : "Independent copy of the run family for human eval datasets.";
        const preferredRun = traceId
          ? exported.runs.find((r) => r.id === traceId && Boolean(r.model))
          : undefined;
        const modelRun =
          preferredRun ?? exported.runs.find((r) => Boolean(r.model));
        if (!model && modelRun?.model) model = modelRun.model;
        if (!effort && modelRun?.effort) effort = modelRun.effort;
      } catch {
        traceState = "unavailable";
        traceNote =
          "The linked trace was unavailable at capture time (expired or cleared).";
      }
    }

    let settingsAtCapture: unknown;
    try {
      settingsAtCapture = (deps.settings ?? readAgentSettings)();
    } catch {
      settingsAtCapture = { unavailable: true };
    }

    const captured = scrubIncidentalPii(
      redact({
        format: "cue2code-ai-feedback",
        version: 1,
        target: stripVerbatimProblemContentDeep(target) as AiFeedbackRecord["bundle"]["target"],
        context: stripVerbatimProblemContentDeep(context),
        settingsAtCapture,
        traces: stripVerbatimProblemContentDeep(capturedTraces),
        traceNote,
      }),
    );

    // Resolve identity and inherited notes at commit time, after capture.
    return this.log.db.transaction(async (tx) => {
      const now = Date.now();

      const existingRow = await tx.get<{
        id: string;
        createdAt: number;
        summary: string;
      }>("SELECT id, createdAt, summary FROM ai_feedback WHERE subjectKey=?", [
        subjectKey,
      ]);

      const existingSummary = existingRow
        ? (JSON.parse(String(existingRow.summary)) as AiFeedbackSummary)
        : undefined;

      const recordId = existingRow
        ? String(existingRow.id)
        : (input.id ?? crypto.randomUUID());
      const createdAt = existingRow ? Number(existingRow.createdAt) : now;
      const note =
        input.note !== undefined ? input.note : (existingSummary?.note ?? "");

      const summary: AiFeedbackSummary = {
        id: recordId,
        subjectKey,
        createdAt,
        updatedAt: now,
        kind: target.kind,
        sentiment: input.sentiment,
        score: meta.score,
        polarity: meta.polarity,
        note,
        title,
        mode,
        ...(attemptId ? { attemptId } : {}),
        ...(model ? { model } : {}),
        ...(effort ? { effort } : {}),
        ...(traceId ? { traceId } : {}),
        traceState,
        traceCount,
      };

      const encodedSummary = JSON.stringify(scrubIncidentalPii(redact(summary)));
      const encodedBundle = JSON.stringify({ ...captured, capturedAt: createdAt, updatedAt: now });
      if (Buffer.byteLength(encodedBundle) > 64 * 1024 * 1024) {
        throw new Error("Feedback bundle exceeds 64 MB limit.");
      }

      await tx.run(
        `INSERT INTO ai_feedback (id, subjectKey, createdAt, updatedAt, kind, sentiment, score, attemptId, summary, bundle)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(subjectKey) DO UPDATE SET
           updatedAt = excluded.updatedAt,
           sentiment = excluded.sentiment,
           score = excluded.score,
           summary = excluded.summary,
           bundle = excluded.bundle`,
        [
          recordId,
          subjectKey,
          createdAt,
          now,
          target.kind,
          input.sentiment,
          meta.score,
          attemptId ?? null,
          encodedSummary,
          encodedBundle,
        ],
      );

      return JSON.parse(encodedSummary) as AiFeedbackSummary;
    });
  }

  async deleteBySubjectKey(subjectKey: string): Promise<{ deleted: boolean }> {
    await this.ready();
    let artifactRefToDelete: string | null = null;
    const deleted = await this.log.db.transaction(async (tx) => {
      const row = await tx.get<{ id: string; artifactRef: string | null }>(
        `SELECT f.id, a.artifactRef
         FROM ai_feedback f
         LEFT JOIN ai_feedback_bundle_artifacts a ON a.feedbackId = f.id
         WHERE f.subjectKey = ?`,
        [subjectKey],
      );
      if (!row) return false;
      const res = await tx.run("DELETE FROM ai_feedback WHERE id = ?", [
        row.id,
      ]);
      if (!res.changes) return false;
      if (row.artifactRef) {
        const stillReferenced = await tx.get<{ present: number }>(
          "SELECT 1 AS present FROM ai_feedback_bundle_artifacts WHERE artifactRef = ? LIMIT 1",
          [row.artifactRef],
        );
        if (!stillReferenced) {
          artifactRefToDelete = String(row.artifactRef);
        }
      }
      return true;
    });
    if (artifactRefToDelete) {
      await deleteDiagnosticArtifact(this.log, artifactRefToDelete);
    }
    return { deleted };
  }
}
