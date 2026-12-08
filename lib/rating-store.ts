import { randomUUID } from "node:crypto";
import type { SqlDatabase, SqlStatement } from "./db";
import type { LanguageId } from "./languages";
import {
  DEFAULT_STARTING_TIER,
  EXCLUDED_LIST_SLUGS,
  isSignatureForcedFromSlugs,
  isTitleDisguisedForTarget,
  mergeRatingSnapshots,
  problemBaseDifficulty,
  replayRatingLedger,
  resolvePrimaryDomain,
  validateDirectorPreferences,
  type AttemptGradedPayload,
  type CatalogProblemRow,
  type CatalogSyncState,
  type ConceptEventPayload,
  type DirectorPreferences,
  type DomainId,
  type LearnerRatingState,
  type OnboardingState,
  type PracticeLaunchRow,
  type PrescriptionIntent,
  type RatingJobRow,
  type RatingLedgerSnapshot,
  type RatingTrajectoryStep,
  type ReflectionRescuePayload,
  type SkillRatingEventRow,
} from "./skill-ratings";

export type RatingLibrarySnapshot = RatingLedgerSnapshot & {
  preferences?: DirectorPreferences;
  onboarding?: OnboardingState;
  practiceLanguage?: LanguageId;
};

export type CatalogQuestionInput = {
  questionFrontendId?: string | number;
  title: string;
  titleSlug: string;
  difficulty: "Easy" | "Medium" | "Hard";
  acRate?: number;
  isPaidOnly?: boolean;
  status?: "ac" | "notac" | string | null;
  topicTags?: Array<{ name: string; slug?: string }>;
};

export const dayFromTimestamp = (ms: number) => Math.floor(ms / 86_400_000);

async function runBatched(
  db: SqlDatabase,
  statements: readonly SqlStatement[],
  chunkSize = 500,
): Promise<void> {
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
}

export class RatingStore {
  constructor(
    private readonly db: SqlDatabase,
    private readonly isSandbox = false,
    private readonly ensureReady?: () => Promise<void>,
  ) {}

  private async ready(): Promise<void> {
    if (this.ensureReady) await this.ensureReady();
  }

  async initialize(): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS practice_launches (
        attemptId TEXT PRIMARY KEY,
        launchSeq INTEGER NOT NULL UNIQUE,
        day INTEGER NOT NULL,
        startedAt INTEGER NOT NULL DEFAULT 0,
        prescribed INTEGER NOT NULL,
        rated INTEGER NOT NULL DEFAULT 0,
        language TEXT NOT NULL DEFAULT 'java',
        provisionalDomain TEXT NOT NULL,
        difficultyScore INTEGER,
        difficultyModifier INTEGER,
        standardMinutes INTEGER,
        prescribedMinutes INTEGER,
        intentJson TEXT,
        selectionSpoilerRevealed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS rating_jobs (
        attemptId TEXT PRIMARY KEY,
        status TEXT NOT NULL CHECK(status IN ('pending', 'running', 'complete', 'failed')),
        attempts INTEGER NOT NULL DEFAULT 0,
        lastError TEXT,
        claimOwnerId TEXT,
        claimExpiresAt INTEGER,
        updatedAt INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS skill_rating_events (
        id TEXT PRIMARY KEY,
        attemptId TEXT NOT NULL,
        launchSeq INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK(kind IN ('attempt-graded', 'compensating-recompute', 'reflection-rescue', 'concept-event')),
        idempotencyKey TEXT NOT NULL UNIQUE,
        occurredDay INTEGER NOT NULL,
        createdAt INTEGER NOT NULL,
        payloadJson TEXT NOT NULL
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_skill_rating_events_attempt_graded
        ON skill_rating_events(attemptId)
        WHERE kind = 'attempt-graded';
      CREATE TABLE IF NOT EXISTS catalog_problems (
        slug TEXT PRIMARY KEY,
        frontendId TEXT NOT NULL,
        title TEXT NOT NULL,
        difficulty TEXT NOT NULL CHECK(difficulty IN ('Easy', 'Medium', 'Hard')),
        acRate REAL NOT NULL,
        isPaidOnly INTEGER NOT NULL,
        status TEXT,
        topicTagSlugsJson TEXT NOT NULL,
        resolvedDomain TEXT NOT NULL,
        baseDifficulty INTEGER NOT NULL,
        signatureForced INTEGER NOT NULL DEFAULT 0,
        excluded INTEGER NOT NULL,
        fetchedAt INTEGER NOT NULL
      );
    `);
  }

  private async readMeta<T>(key: string): Promise<T | undefined> {
    const row = await this.db.get<{ value: string }>(
      "SELECT value FROM library_meta WHERE key = ?",
      [key],
    );
    if (!row) return undefined;
    try {
      return JSON.parse(row.value) as T;
    } catch {
      return undefined;
    }
  }

  private async writeMeta(key: string, value: unknown): Promise<void> {
    await this.db.run(
      "INSERT INTO library_meta(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
      [key, JSON.stringify(value)],
    );
  }

  async getPreferences(): Promise<DirectorPreferences> {
    await this.ready();
    const saved = await this.readMeta<DirectorPreferences>("director_preferences");
    if (!saved) return { focusDomains: [], mutedDomains: [] };
    try {
      return validateDirectorPreferences({
        focusDomains: saved.focusDomains ?? [],
        mutedDomains: saved.mutedDomains ?? [],
        maxMinutes: saved.maxMinutes,
      });
    } catch {
      return { focusDomains: [], mutedDomains: [] };
    }
  }

  async setPreferences(prefs: DirectorPreferences): Promise<DirectorPreferences> {
    await this.ready();
    const validated = validateDirectorPreferences(prefs);
    await this.writeMeta("director_preferences", validated);
    return validated;
  }

  async getOnboarding(): Promise<OnboardingState> {
    await this.ready();
    const saved = await this.readMeta<Partial<OnboardingState>>("onboarding_state");
    return {
      startingTier:
        saved?.startingTier === "foundations" ||
        saved?.startingTier === "interview-prep" ||
        saved?.startingTier === "experienced"
          ? saved.startingTier
          : DEFAULT_STARTING_TIER,
      welcomeDismissed: Boolean(saved?.welcomeDismissed),
    };
  }

  async setOnboarding(patch: Partial<OnboardingState>): Promise<OnboardingState> {
    await this.ready();
    const next: OnboardingState = { ...(await this.getOnboarding()), ...patch };
    await this.writeMeta("onboarding_state", next);
    return next;
  }

  async hasPracticeLanguage(): Promise<boolean> {
    await this.ready();
    const saved = await this.readMeta<unknown>("practice_language");
    return saved === "java" || saved === "cpp";
  }

  async getPracticeLanguage(fallback: LanguageId = "java"): Promise<LanguageId> {
    await this.ready();
    const saved = await this.readMeta<unknown>("practice_language");
    if (saved === "java" || saved === "cpp") return saved;
    return fallback;
  }

  async setPracticeLanguage(language: LanguageId): Promise<LanguageId> {
    await this.ready();
    const normalized: LanguageId = language === "cpp" ? "cpp" : "java";
    await this.writeMeta("practice_language", normalized);
    return normalized;
  }

  async copyCatalogFrom(source: RatingStore): Promise<number> {
    await this.ready();
    await source.ready();
    const rows = await source.db.all<Record<string, any>>(
      "SELECT * FROM catalog_problems",
    );
    if (!rows.length) return 0;
    const sql = `INSERT OR IGNORE INTO catalog_problems (
      slug, frontendId, title, difficulty, acRate, isPaidOnly, status,
      topicTagSlugsJson, resolvedDomain, baseDifficulty, signatureForced, excluded, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
    const sync = await source.readMeta<CatalogSyncState>("catalog_sync_state");
    await this.db.transaction(async () => {
      const stmts: SqlStatement[] = rows.map((r) => ({
        sql,
        args: [
          r.slug,
          r.frontendId,
          r.title,
          r.difficulty,
          r.acRate,
          r.isPaidOnly,
          r.status ?? null,
          r.topicTagSlugsJson,
          r.resolvedDomain,
          r.baseDifficulty,
          r.signatureForced ?? 0,
          r.excluded ?? 0,
          r.fetchedAt,
        ],
      }));
      await runBatched(this.db, stmts);
      if (sync) await this.writeMeta("catalog_sync_state", sync);
    });
    return rows.length;
  }

  async getCatalogSyncState(): Promise<CatalogSyncState> {
    await this.ready();
    const saved = await this.readMeta<Partial<CatalogSyncState>>("catalog_sync_state");
    return {
      nextSkip: saved?.nextSkip ?? 0,
      totalNum: saved?.totalNum ?? null,
      lastCompletedAt: saved?.lastCompletedAt ?? null,
      consecutiveErrors: saved?.consecutiveErrors ?? 0,
      backoffMs: saved?.backoffMs ?? 0,
      backoffUntil: saved?.backoffUntil ?? null,
      lastError: saved?.lastError ?? null,
    };
  }

  async saveCatalogSyncState(state: CatalogSyncState): Promise<CatalogSyncState> {
    await this.ready();
    await this.writeMeta("catalog_sync_state", state);
    return state;
  }

  async recordLaunch(args: {
    attemptId: string;
    startedAt: number;
    prescribed: boolean;
    rated: boolean;
    language: LanguageId;
    provisionalDomain: DomainId;
    difficultyScore?: number;
    difficultyModifier?: number;
    standardMinutes?: number;
    prescribedMinutes?: number;
    intent?: PrescriptionIntent;
    selectionSpoilerRevealed?: boolean;
  }): Promise<PracticeLaunchRow> {
    await this.ready();
    const maxRow = await this.db.get<{ m: number }>(
      "SELECT COALESCE(MAX(launchSeq), 0) AS m FROM practice_launches",
    );
    const launchSeq = Number(maxRow?.m ?? 0) + 1;
    const day = dayFromTimestamp(args.startedAt);
    await this.db.run(
      `INSERT OR IGNORE INTO practice_launches(
        attemptId, launchSeq, day, startedAt, prescribed, rated, language,
        provisionalDomain, difficultyScore, difficultyModifier, standardMinutes,
        prescribedMinutes, intentJson, selectionSpoilerRevealed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        args.attemptId,
        launchSeq,
        day,
        args.startedAt,
        args.prescribed ? 1 : 0,
        args.rated ? 1 : 0,
        args.language,
        args.provisionalDomain,
        args.difficultyScore ?? null,
        args.difficultyModifier ?? null,
        args.standardMinutes ?? null,
        args.prescribedMinutes ?? null,
        args.intent ? JSON.stringify(args.intent) : null,
        args.selectionSpoilerRevealed ? 1 : 0,
      ],
    );
    return {
      attemptId: args.attemptId,
      launchSeq,
      day,
      startedAt: args.startedAt,
      prescribed: args.prescribed,
      rated: args.rated,
      language: args.language,
      provisionalDomain: args.provisionalDomain,
      difficultyScore: args.difficultyScore,
      difficultyModifier: args.difficultyModifier,
      standardMinutes: args.standardMinutes,
      prescribedMinutes: args.prescribedMinutes,
      intent: args.intent,
      selectionSpoilerRevealed: args.selectionSpoilerRevealed,
    };
  }

  async markSpoilerRevealed(attemptId: string): Promise<void> {
    await this.ready();
    await this.db.run(
      "UPDATE practice_launches SET selectionSpoilerRevealed = 1 WHERE attemptId = ?",
      [attemptId],
    );
  }

  async enqueueRatingJob(attemptId: string, now = Date.now()): Promise<void> {
    await this.ready();
    if (this.isSandbox) return;
    const launch = await this.getLaunch(attemptId);
    if (!launch) return;
    await this.db.run(
      `INSERT OR IGNORE INTO rating_jobs(attemptId, status, attempts, lastError, claimOwnerId, claimExpiresAt, updatedAt)
       VALUES (?, 'pending', 0, NULL, NULL, NULL, ?)`,
      [attemptId, now],
    );
  }

  async listLaunches(): Promise<PracticeLaunchRow[]> {
    await this.ready();
    const rows = await this.db.all<Record<string, any>>(
      "SELECT * FROM practice_launches ORDER BY launchSeq ASC",
    );
    return rows.map((r) => ({
      attemptId: r.attemptId,
      launchSeq: Number(r.launchSeq),
      day: Number(r.day),
      startedAt: Number(r.startedAt ?? 0),
      prescribed: Boolean(r.prescribed),
      rated: Boolean(r.rated),
      language: (r.language as LanguageId) ?? "java",
      provisionalDomain: r.provisionalDomain as DomainId,
      ...(r.difficultyScore != null ? { difficultyScore: Number(r.difficultyScore) } : {}),
      ...(r.difficultyModifier != null ? { difficultyModifier: Number(r.difficultyModifier) } : {}),
      ...(r.standardMinutes != null ? { standardMinutes: Number(r.standardMinutes) } : {}),
      ...(r.prescribedMinutes != null ? { prescribedMinutes: Number(r.prescribedMinutes) } : {}),
      ...(r.intentJson ? { intent: JSON.parse(r.intentJson) as PrescriptionIntent } : {}),
      ...(r.selectionSpoilerRevealed ? { selectionSpoilerRevealed: true } : {}),
    }));
  }

  async getLaunch(attemptId: string): Promise<PracticeLaunchRow | undefined> {
    await this.ready();
    const r = await this.db.get<Record<string, any>>(
      "SELECT * FROM practice_launches WHERE attemptId = ?",
      [attemptId],
    );
    if (!r) return undefined;
    return {
      attemptId: r.attemptId,
      launchSeq: Number(r.launchSeq),
      day: Number(r.day),
      startedAt: Number(r.startedAt ?? 0),
      prescribed: Boolean(r.prescribed),
      rated: Boolean(r.rated),
      language: (r.language as LanguageId) ?? "java",
      provisionalDomain: r.provisionalDomain as DomainId,
      ...(r.difficultyScore != null ? { difficultyScore: Number(r.difficultyScore) } : {}),
      ...(r.difficultyModifier != null ? { difficultyModifier: Number(r.difficultyModifier) } : {}),
      ...(r.standardMinutes != null ? { standardMinutes: Number(r.standardMinutes) } : {}),
      ...(r.prescribedMinutes != null ? { prescribedMinutes: Number(r.prescribedMinutes) } : {}),
      ...(r.intentJson ? { intent: JSON.parse(r.intentJson) as PrescriptionIntent } : {}),
      ...(r.selectionSpoilerRevealed ? { selectionSpoilerRevealed: true } : {}),
    };
  }

  async listJobs(): Promise<RatingJobRow[]> {
    await this.ready();
    const rows = await this.db.all<Record<string, any>>(
      "SELECT * FROM rating_jobs ORDER BY updatedAt ASC, attemptId ASC",
    );
    return rows.map((r) => ({
      attemptId: r.attemptId,
      status: r.status as RatingJobRow["status"],
      attempts: Number(r.attempts),
      lastError: r.lastError ?? null,
      claimOwnerId: r.claimOwnerId ?? null,
      claimExpiresAt: r.claimExpiresAt != null ? Number(r.claimExpiresAt) : null,
      updatedAt: Number(r.updatedAt),
    }));
  }

  async listCandidateRatingJobs(
    now: number,
    maxAttempts: number,
    forceRetryFailed: boolean,
  ): Promise<
    Array<{
      attemptId: string;
      status: string;
      attempts: number;
      launchSeq: number;
      day: number;
    }>
  > {
    await this.ready();
    return this.db.all<{
      attemptId: string;
      status: string;
      attempts: number;
      launchSeq: number;
      day: number;
    }>(
      `SELECT j.attemptId, j.status, j.attempts, l.launchSeq, l.day
       FROM rating_jobs j
       JOIN practice_launches l ON l.attemptId = j.attemptId
       WHERE j.status = 'pending'
          OR (j.status = 'running' AND (j.claimExpiresAt IS NULL OR j.claimExpiresAt <= ?))
          OR (j.status = 'failed' AND (j.attempts < ? OR ? = 1))
       ORDER BY l.launchSeq ASC`,
      [now, maxAttempts, forceRetryFailed ? 1 : 0],
    );
  }

  async claimRatingJob(args: {
    attemptId: string;
    ownerId: string;
    leaseExpiresAt: number;
    now: number;
    maxAttempts: number;
    forceRetryFailed: boolean;
  }): Promise<{ claimed: false } | { claimed: true; attempts: number }> {
    await this.ready();
    const claimRes = await this.db.run(
      `UPDATE rating_jobs
       SET status = 'running', attempts = attempts + 1, claimOwnerId = ?, claimExpiresAt = ?, updatedAt = ?
       WHERE attemptId = ?
         AND (
           status = 'pending'
           OR (status = 'running' AND (claimExpiresAt IS NULL OR claimExpiresAt <= ?))
           OR (status = 'failed' AND (attempts < ? OR ? = 1))
         )`,
      [
        args.ownerId,
        args.leaseExpiresAt,
        args.now,
        args.attemptId,
        args.now,
        args.maxAttempts,
        args.forceRetryFailed ? 1 : 0,
      ],
    );
    if (claimRes.changes === 0) return { claimed: false };
    const jobState = await this.db.get<{
      attempts: number;
      claimOwnerId: string | null;
    }>("SELECT attempts, claimOwnerId FROM rating_jobs WHERE attemptId = ?", [
      args.attemptId,
    ]);
    if (!jobState || jobState.claimOwnerId !== args.ownerId) {
      return { claimed: false };
    }
    return { claimed: true, attempts: Number(jobState.attempts) };
  }

  async getRatingJobClaimOwner(
    attemptId: string,
  ): Promise<string | null | undefined> {
    await this.ready();
    const row = await this.db.get<{ claimOwnerId: string | null }>(
      "SELECT claimOwnerId FROM rating_jobs WHERE attemptId = ?",
      [attemptId],
    );
    return row ? row.claimOwnerId : undefined;
  }

  async completeRatingJobWithEvent(args: {
    attemptId: string;
    launchSeq: number;
    day: number;
    ownerId: string;
    now: number;
    payload: AttemptGradedPayload;
  }): Promise<void> {
    await this.ready();
    await this.db.transaction(async (tx) => {
      await tx.batch([
        {
          sql: `INSERT OR IGNORE INTO skill_rating_events(id, attemptId, launchSeq, kind, idempotencyKey, occurredDay, createdAt, payloadJson)
                VALUES (?, ?, ?, 'attempt-graded', ?, ?, ?, ?)`,
          args: [
            `ev:${args.attemptId}`,
            args.attemptId,
            args.launchSeq,
            `graded:${args.attemptId}`,
            args.day,
            args.now,
            JSON.stringify(args.payload),
          ],
        },
        {
          sql: `UPDATE rating_jobs
                SET status = 'complete', lastError = NULL, claimOwnerId = NULL, claimExpiresAt = NULL, updatedAt = ?
                WHERE attemptId = ? AND claimOwnerId = ?`,
          args: [args.now, args.attemptId, args.ownerId],
        },
      ]);
    });
  }

  async hasGradedEvent(attemptId: string): Promise<boolean> {
    await this.ready();
    return Boolean(
      await this.db.get(
        "SELECT 1 FROM skill_rating_events WHERE attemptId = ? AND kind = 'attempt-graded'",
        [attemptId],
      ),
    );
  }

  async markRatingJobComplete(attemptId: string, now: number): Promise<void> {
    await this.ready();
    await this.db.run(
      `UPDATE rating_jobs
       SET status = 'complete', lastError = NULL, claimOwnerId = NULL, claimExpiresAt = NULL, updatedAt = ?
       WHERE attemptId = ?`,
      [now, attemptId],
    );
  }

  async markRatingJobFailed(
    attemptId: string,
    ownerId: string,
    error: string,
    now: number,
  ): Promise<void> {
    await this.ready();
    await this.db.run(
      `UPDATE rating_jobs
       SET status = 'failed', lastError = ?, claimOwnerId = NULL, claimExpiresAt = NULL, updatedAt = ?
       WHERE attemptId = ? AND claimOwnerId = ?`,
      [error, now, attemptId, ownerId],
    );
  }

  async scheduleRatingJobRetry(args: {
    attemptId: string;
    ownerId: string;
    attempts: number;
    error: string;
    claimExpiresAt: number;
    now: number;
  }): Promise<void> {
    await this.ready();
    await this.db.run(
      `UPDATE rating_jobs
       SET attempts = ?, lastError = ?, claimExpiresAt = ?, updatedAt = ?
       WHERE attemptId = ? AND claimOwnerId = ?`,
      [
        args.attempts,
        args.error,
        args.claimExpiresAt,
        args.now,
        args.attemptId,
        args.ownerId,
      ],
    );
  }

  async listEvents(): Promise<SkillRatingEventRow[]> {
    await this.ready();
    const rows = await this.db.all<Record<string, any>>(
      "SELECT * FROM skill_rating_events ORDER BY launchSeq ASC, createdAt ASC, id ASC",
    );
    return rows.map((r) => ({
      id: r.id,
      attemptId: r.attemptId,
      launchSeq: Number(r.launchSeq),
      kind: r.kind as SkillRatingEventRow["kind"],
      idempotencyKey: r.idempotencyKey,
      occurredDay: Number(r.occurredDay),
      createdAt: Number(r.createdAt),
      payload: JSON.parse(r.payloadJson),
    }));
  }

  async replayState(): Promise<LearnerRatingState> {
    await this.ready();
    return replayRatingLedger(
      await this.listLaunches(),
      await this.listEvents(),
    );
  }

  async replayStateWithTrajectory(): Promise<{
    state: LearnerRatingState;
    trajectory: RatingTrajectoryStep[];
  }> {
    await this.ready();
    const trajectory: RatingTrajectoryStep[] = [];
    const state = replayRatingLedger(
      await this.listLaunches(),
      await this.listEvents(),
      (step) => trajectory.push(step),
    );
    return { state, trajectory };
  }

  async appendReflectionRescue(
    attemptId: string,
    payload: ReflectionRescuePayload,
    now = Date.now(),
    suffix = randomUUID(),
  ): Promise<void> {
    await this.ready();
    const launch = await this.getLaunch(attemptId);
    if (!launch || !launch.rated) return;
    await this.db.run(
      `INSERT OR IGNORE INTO skill_rating_events(id, attemptId, launchSeq, kind, idempotencyKey, occurredDay, createdAt, payloadJson)
       VALUES (?, ?, ?, 'reflection-rescue', ?, ?, ?, ?)`,
      [
        `rescue:${randomUUID()}`,
        attemptId,
        launch.launchSeq,
        `rescue:${attemptId}:${suffix}`,
        dayFromTimestamp(now),
        now,
        JSON.stringify(payload),
      ],
    );
  }

  async appendConceptEvent(
    attemptId: string,
    payload: ConceptEventPayload,
    now = Date.now(),
    idempotencyKey?: string,
  ): Promise<void> {
    await this.ready();
    const launch = await this.getLaunch(attemptId);
    if (!launch || !launch.rated) return;
    const key =
      idempotencyKey ??
      `concept:${attemptId}:${payload.slug}:${payload.outcome}:${dayFromTimestamp(now)}`;
    await this.db.run(
      `INSERT OR IGNORE INTO skill_rating_events(id, attemptId, launchSeq, kind, idempotencyKey, occurredDay, createdAt, payloadJson)
       VALUES (?, ?, ?, 'concept-event', ?, ?, ?, ?)`,
      [
        `ce:${randomUUID()}`,
        attemptId,
        launch.launchSeq,
        key,
        dayFromTimestamp(now),
        now,
        JSON.stringify(payload),
      ],
    );
  }

  async coachedRevisitSlugs(
    nowDay: number,
    minAgeDays = 5,
    slugForAttempt?: Map<string, string>,
  ): Promise<Set<string>> {
    await this.ready();
    const out = new Set<string>();
    const cutoff = nowDay - minAgeDays;
    for (const ev of await this.listEvents()) {
      if (ev.occurredDay > cutoff) continue;
      if (ev.kind === "reflection-rescue") {
        const s = slugForAttempt?.get(ev.attemptId);
        if (s) out.add(s);
      } else if (ev.kind === "attempt-graded") {
        const s = slugForAttempt?.get(ev.attemptId);
        if (s) out.add(s);
      }
    }
    return out;
  }

  async upsertCatalogPage(
    questions: CatalogQuestionInput[],
    fetchedAt = Date.now(),
  ): Promise<number> {
    await this.ready();
    const sql = `INSERT INTO catalog_problems(
      slug, frontendId, title, difficulty, acRate, isPaidOnly, status,
      topicTagSlugsJson, resolvedDomain, baseDifficulty, signatureForced, excluded, fetchedAt
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(slug) DO UPDATE SET
      frontendId = excluded.frontendId,
      title = excluded.title,
      difficulty = excluded.difficulty,
      acRate = excluded.acRate,
      isPaidOnly = excluded.isPaidOnly,
      status = excluded.status,
      topicTagSlugsJson = excluded.topicTagSlugsJson,
      resolvedDomain = excluded.resolvedDomain,
      baseDifficulty = excluded.baseDifficulty,
      signatureForced = excluded.signatureForced,
      excluded = excluded.excluded,
      fetchedAt = excluded.fetchedAt`;
    const stmts: SqlStatement[] = [];
    for (const q of questions) {
      if (!q?.titleSlug || !q?.title) continue;
      const diff =
        q.difficulty === "Easy" ||
        q.difficulty === "Medium" ||
        q.difficulty === "Hard"
          ? q.difficulty
          : "Medium";
      const tagSlugs = (q.topicTags ?? []).map(
        (t) =>
          t.slug ??
          t.name
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, "-")
            .replace(/^-|-$/g, ""),
      );
      const excluded = tagSlugs.some((s) => EXCLUDED_LIST_SLUGS.has(s));
      const resolvedDomain = resolvePrimaryDomain(q.titleSlug, tagSlugs);
      const acRate = Number.isFinite(q.acRate) ? Number(q.acRate) : 55;
      const baseDifficulty = problemBaseDifficulty(diff, acRate);
      const signatureForced = isSignatureForcedFromSlugs(tagSlugs);
      stmts.push({
        sql,
        args: [
          q.titleSlug,
          String(q.questionFrontendId ?? ""),
          q.title,
          diff,
          acRate,
          q.isPaidOnly ? 1 : 0,
          q.status ?? null,
          JSON.stringify(tagSlugs),
          resolvedDomain,
          baseDifficulty,
          signatureForced ? 1 : 0,
          excluded ? 1 : 0,
          fetchedAt,
        ],
      });
    }
    if (stmts.length > 0) {
      await runBatched(this.db, stmts);
    }
    return stmts.length;
  }

  async catalogCount(): Promise<number> {
    await this.ready();
    const r = await this.db.get<{ c: number }>(
      "SELECT COUNT(*) AS c FROM catalog_problems",
    );
    return Number(r?.c ?? 0);
  }

  async getCatalogProblems(): Promise<CatalogProblemRow[]> {
    await this.ready();
    const rows = await this.db.all<Record<string, any>>(
      "SELECT * FROM catalog_problems",
    );
    return rows.map((r) => ({
      slug: r.slug,
      frontendId: r.frontendId,
      title: r.title,
      difficulty: r.difficulty as CatalogProblemRow["difficulty"],
      acRate: Number(r.acRate),
      isPaidOnly: Boolean(r.isPaidOnly),
      status: r.status === "ac" || r.status === "notac" ? r.status : null,
      topicTagSlugs: JSON.parse(r.topicTagSlugsJson) as string[],
      resolvedDomain: r.resolvedDomain as DomainId,
      difficultyScore: Number(r.baseDifficulty),
      signatureForced: Boolean(r.signatureForced),
      excluded: Boolean(r.excluded),
    }));
  }

  async getDisguisableCounts(
    isPremium: boolean,
  ): Promise<Partial<Record<DomainId, number>> | undefined> {
    await this.ready();
    const rows = await this.getCatalogProblems();
    if (rows.length < 50) return undefined;
    const counts: Partial<Record<DomainId, number>> = {};
    for (const p of rows) {
      if (p.excluded) continue;
      if (!isPremium && p.isPaidOnly) continue;
      if (p.signatureForced) continue;
      if (!isTitleDisguisedForTarget(p.title, p.resolvedDomain)) continue;
      counts[p.resolvedDomain] = (counts[p.resolvedDomain] ?? 0) + 1;
    }
    return counts;
  }

  async exportSnapshot(): Promise<RatingLibrarySnapshot> {
    await this.ready();
    return structuredClone({
      launches: await this.listLaunches(),
      ratingJobs: (await this.listJobs()).map((j) => ({
        ...j,
        status: j.status === "running" ? ("pending" as const) : j.status,
        claimOwnerId: null,
        claimExpiresAt: null,
      })),
      ratingEvents: await this.listEvents(),
      preferences: await this.getPreferences(),
      onboarding: await this.getOnboarding(),
      ...((await this.hasPracticeLanguage())
        ? { practiceLanguage: await this.getPracticeLanguage() }
        : {}),
    });
  }

  async replaceSnapshot(
    snapshot: RatingLibrarySnapshot | undefined,
    mergeWithExisting = false,
    replaceConflicts = true,
  ): Promise<void> {
    await this.ready();
    const incoming: RatingLedgerSnapshot = {
      launches: snapshot?.launches ?? [],
      ratingJobs: snapshot?.ratingJobs ?? [],
      ratingEvents: snapshot?.ratingEvents ?? [],
    };
    const finalLedger = mergeWithExisting
      ? mergeRatingSnapshots(
          await this.exportSnapshot(),
          incoming,
          replaceConflicts,
        )
      : incoming;

    await this.db.transaction(async () => {
      await this.db.exec(
        "DELETE FROM skill_rating_events; DELETE FROM rating_jobs; DELETE FROM practice_launches;",
      );
      const stmts: SqlStatement[] = [];
      const insLaunchSql = `INSERT INTO practice_launches(
        attemptId, launchSeq, day, startedAt, prescribed, rated, language, provisionalDomain,
        difficultyScore, difficultyModifier, standardMinutes, prescribedMinutes, intentJson, selectionSpoilerRevealed
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;
      for (const l of finalLedger.launches) {
        stmts.push({
          sql: insLaunchSql,
          args: [
            l.attemptId,
            l.launchSeq,
            l.day,
            l.startedAt ?? l.day * 86_400_000,
            l.prescribed ? 1 : 0,
            (l.rated ?? l.prescribed) ? 1 : 0,
            l.language ?? "java",
            l.provisionalDomain,
            l.difficultyScore ?? null,
            l.difficultyModifier ?? null,
            l.standardMinutes ?? null,
            l.prescribedMinutes ?? null,
            l.intent ? JSON.stringify(l.intent) : null,
            l.selectionSpoilerRevealed ? 1 : 0,
          ],
        });
      }
      const insJobSql = `INSERT INTO rating_jobs(attemptId, status, attempts, lastError, claimOwnerId, claimExpiresAt, updatedAt)
       VALUES (?, ?, ?, ?, ?, ?, ?)`;
      for (const j of finalLedger.ratingJobs) {
        stmts.push({
          sql: insJobSql,
          args: [
            j.attemptId,
            j.status === "running" ? "pending" : j.status,
            j.attempts,
            j.lastError ?? null,
            null,
            null,
            j.updatedAt,
          ],
        });
      }
      const insEventSql = `INSERT INTO skill_rating_events(id, attemptId, launchSeq, kind, idempotencyKey, occurredDay, createdAt, payloadJson)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`;
      for (const e of finalLedger.ratingEvents) {
        stmts.push({
          sql: insEventSql,
          args: [
            e.id,
            e.attemptId,
            e.launchSeq,
            e.kind,
            e.idempotencyKey,
            e.occurredDay,
            e.createdAt,
            JSON.stringify(e.payload),
          ],
        });
      }
      if (stmts.length > 0) {
        await runBatched(this.db, stmts);
      }
      if (snapshot?.preferences) {
        await this.setPreferences(snapshot.preferences);
      } else if (!mergeWithExisting) {
        await this.db.run(
          "DELETE FROM library_meta WHERE key = 'director_preferences'",
        );
      }
      if (snapshot?.onboarding) {
        await this.setOnboarding(snapshot.onboarding);
      } else if (!mergeWithExisting) {
        await this.db.run(
          "DELETE FROM library_meta WHERE key = 'onboarding_state'",
        );
      }
      if (snapshot?.practiceLanguage) {
        await this.setPracticeLanguage(snapshot.practiceLanguage);
      } else if (!mergeWithExisting) {
        await this.db.run(
          "DELETE FROM library_meta WHERE key = 'practice_language'",
        );
      }
    });
  }
}
