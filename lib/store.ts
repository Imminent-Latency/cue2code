import path from "node:path";
import { randomUUID } from "node:crypto";
import { c2cEnv } from "./env.mjs";
import { getPlatformContext } from "./platform/context";
import {
  getStorageProvider,
  openNodeSqlite,
  type SqlDatabase,
  type SqlExecutor,
  type SqlStatement,
  type SqlTransactionMode,
} from "./db";
import {
  activeProfileId,
  DEFAULT_PROFILE_ID,
  practiceFile,
  practiceFileFor,
  sandboxFile,
  sandboxFileFor,
  sandboxMode,
} from "./practice-storage.mjs";
import { workSegments } from "./work-segments";
import { applyPauseEvent, timeLimitMs } from "./assessment-time";
import type { WorkContinuation } from "./types";
import { historySeed } from "./history-seed";
import { LearnerMemory } from "./learner-memory";
import { applyEdits, sameEvent } from "./recording";
import { closeLearning } from "./coaching";
import {
  canonicalDemoProblem,
  isFirstPartyProblem,
  stripLeetCodeProblemForStorage,
} from "./problem-content";
import { RatingStore } from "./rating-store";
import { TodayChatStore } from "./today-chat-store";
import {
  canTransitionToComplete,
  problemBaseDifficulty,
  resolvePrimaryDomain,
  standardMinutes,
  tagToSlug,
  type PrescriptionIntent,
} from "./skill-ratings";
import {
  attemptLanguage,
  languageConfig,
  starterForLanguage,
  type LanguageId,
} from "./languages";
import { analyzeLeetCodeSupport } from "./leetcode-support";
import type { LearningExit } from "./types";
import type { Attempt, AttemptSummary, EvidenceEvent, Problem } from "./types";
import type { LibraryImage } from "./snapshot-types";

const practiceAttemptPredicate = "COALESCE(json_extract(data, '$.demonstration'), 0) = 0";

export async function countPracticeAttempts(db: SqlExecutor): Promise<number> {
  const row = await db.get<{ count: number }>(
    `SELECT COUNT(*) AS count FROM attempts WHERE ${practiceAttemptPredicate}`,
  );
  return Number(row?.count ?? 0);
}

async function runBatched(
  db: SqlDatabase,
  statements: readonly SqlStatement[],
  chunkSize = 500,
): Promise<void> {
  for (let i = 0; i < statements.length; i += chunkSize) {
    await db.batch(statements.slice(i, i + chunkSize));
  }
}

type AttemptStoreOptions = { seedHistory?: boolean; includeBundledLearnerData?: boolean };

export class AttemptStore {
  readonly db: SqlDatabase;
  readonly memory: LearnerMemory;
  readonly ratings: RatingStore;
  readonly todayChat: TodayChatStore;
  private initPromise?: Promise<void>;
  private initializing = false;
  private readonly filenameForSeedCheck?: string;

  constructor(
    filenameOrDb: string | SqlDatabase = practiceFile(),
    private readonly isSandbox = false,
    private readonly opts?: AttemptStoreOptions,
  ) {
    if (typeof filenameOrDb === "string") {
      this.filenameForSeedCheck = filenameOrDb;
      this.db = openNodeSqlite(filenameOrDb);
    } else {
      this.filenameForSeedCheck = filenameOrDb.location;
      this.db = filenameOrDb;
    }
    const ensureReady = () => this.ready().then(() => undefined);
    this.memory = new LearnerMemory(this.db, isSandbox, ensureReady);
    this.ratings = new RatingStore(this.db, isSandbox, ensureReady);
    this.todayChat = new TodayChatStore(this.db, isSandbox, ensureReady);
  }

  static async open(
    filenameOrDb: string | SqlDatabase = practiceFile(),
    isSandbox = false,
    opts?: AttemptStoreOptions,
  ): Promise<AttemptStore> {
    return new AttemptStore(filenameOrDb, isSandbox, opts).ready();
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
      await this.db.exec(`
        CREATE TABLE IF NOT EXISTS historical_evidence(id TEXT PRIMARY KEY,data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS library_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS attempts(id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE TABLE IF NOT EXISTS events(attempt_id TEXT NOT NULL REFERENCES attempts(id), seq INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(attempt_id,seq));
        CREATE TABLE IF NOT EXISTS checkpoints(attempt_id TEXT NOT NULL REFERENCES attempts(id),seq INTEGER NOT NULL,source TEXT NOT NULL,PRIMARY KEY(attempt_id,seq));
      `);
      const metaVersionRow = await this.db.get<{ value: string }>(
        "SELECT value FROM library_meta WHERE key='schema_version'",
      );
      let version: number;
      if (metaVersionRow) {
        version = Number(metaVersionRow.value);
      } else {
        try {
          const pragmaRow = await this.db.get<{ user_version?: number }>(
            "PRAGMA user_version",
          );
          version = Number(pragmaRow?.user_version ?? 0);
        } catch {
          version = 0;
        }
      }
      if (version > 4)
        throw new Error("This practice database requires a newer app version.");
      if (version < 1) {
        await this.db.transaction(async (tx) => {
          await tx.exec(`
            CREATE INDEX IF NOT EXISTS attempts_created ON attempts(json_extract(data,'$.createdAt') DESC);
            CREATE INDEX IF NOT EXISTS attempts_problem ON attempts(json_extract(data,'$.problem.titleSlug'));
          `);
          await tx.run(
            "INSERT INTO library_meta(key,value) VALUES('schema_version','1') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
          );
        });
      }
      const filename = this.filenameForSeedCheck ?? ":memory:";
      const includeBundled = this.opts?.includeBundledLearnerData !== false;
      const isNonDefaultProfileFile = includeBundled &&
        !c2cEnv("DATABASE") &&
        filename !== ":memory:" &&
        activeProfileId() !== DEFAULT_PROFILE_ID &&
        path.resolve(filename) === path.resolve(practiceFileFor(activeProfileId()));
      const shouldSeed = includeBundled &&
        (this.opts?.seedHistory ?? (!this.isSandbox && !isNonDefaultProfileFile));
      if (!(await this.db.get("SELECT 1 FROM library_meta WHERE key='seeded'"))) {
        const seedStatements: SqlStatement[] = [];
        for (const row of shouldSeed ? historySeed : []) {
          seedStatements.push({
            sql: "INSERT OR IGNORE INTO historical_evidence VALUES(?,?)",
            args: [row.id, JSON.stringify(row)],
          });
        }
        seedStatements.push({
          sql: "INSERT OR IGNORE INTO library_meta VALUES('seeded','true')",
        });
        await runBatched(this.db, seedStatements);
      }
      await this.db.transaction(async () => {
        await this.memory.initialize(includeBundled);
        if (!includeBundled && !this.isSandbox) await this.memory.removeBundledLearnerData();
        await this.ratings.initialize();
        await this.todayChat.initialize();
        if (version < 3) {
          await this.memory.indexImported(await this.imported());
          for (const a of await this.records()) {
            await this.memory.indexAttempt(a);
          }
        }
        await this.db.run(
          "INSERT INTO library_meta(key,value) VALUES('schema_version','4') ON CONFLICT(key) DO UPDATE SET value=excluded.value",
        );
      });
    } finally {
      this.initializing = false;
    }
  }

  async imported() {
    await this.ready();
    const rows = await this.db.all<{ data: string }>(
      "SELECT data FROM historical_evidence",
    );
    return rows.map((r) => JSON.parse(r.data));
  }

  async transaction<T>(
    fn: () => Promise<T>,
    mode?: SqlTransactionMode,
  ): Promise<T> {
    await this.ready();
    return this.db.transaction(() => fn(), mode);
  }

  async has(id: string): Promise<boolean> {
    await this.ready();
    return !!(await this.db.get("SELECT 1 FROM attempts WHERE id=?", [id]));
  }

  async listIds(): Promise<string[]> {
    await this.ready();
    const rows = await this.db.all<{ id: string }>("SELECT id FROM attempts");
    return rows.map((r) => r.id);
  }

  async close(): Promise<void> {
    await this.db.close();
  }

  async replaceAll(image: LibraryImage): Promise<void> {
    await this.ready();
    await this.transaction(async () => {
      await this.db.exec(
        "DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts; DELETE FROM historical_evidence; DELETE FROM today_chat_messages;",
      );
      const stmts: SqlStatement[] = [];
      for (const a of image.attempts) {
        const { events, checkpoints, ...record } = a;
        stmts.push({
          sql: "INSERT INTO attempts VALUES(?,?)",
          args: [a.id, JSON.stringify(record)],
        });
        for (const e of events) {
          stmts.push({
            sql: "INSERT INTO events VALUES(?,?,?)",
            args: [a.id, e.seq, JSON.stringify(e)],
          });
        }
        for (const c of checkpoints) {
          stmts.push({
            sql: "INSERT INTO checkpoints VALUES(?,?,?)",
            args: [a.id, c.seq, c.source],
          });
        }
      }
      for (const row of image.importedEvidence) {
        stmts.push({
          sql: "INSERT INTO historical_evidence VALUES(?,?)",
          args: [row.id, JSON.stringify(row)],
        });
      }
      if (stmts.length > 0) {
        await runBatched(this.db, stmts);
      }
      await this.memory.replaceAll(image.memory);
      await this.ratings.replaceSnapshot(image.ratings);
    });
  }

  async exportLibrary(profile?: { id: string; name: string }) {
    // A single read transaction keeps attempts, replay events and checkpoints consistent.
    return this.transaction(async () => {
      const rows = await this.records(false);
      const attempts: Attempt[] = [];
      for (const a of rows) {
        attempts.push(await this.loadRecording(a));
      }
      return {
        format: "cue2code-practice",
        version: 1,
        exportedAt: new Date().toISOString(),
        ...(profile
          ? { profile: { id: profile.id, name: profile.name } }
          : {}),
        attempts,
        importedEvidence: await this.imported(),
        learnerMemory: await this.memory.export(),
        ratings: await this.ratings.exportSnapshot(),
      };
    }, "read");
  }

  async snapshotRecords(): Promise<Attempt[]> {
    await this.ready();
    const rows = await this.records();
    const out: Attempt[] = [];
    for (const a of rows) {
      out.push(await this.loadRecording(a));
    }
    return out;
  }

  async save(a: Attempt): Promise<void> {
    await this.ready();
    if (this.isSandbox && !a.demonstration)
      throw new Error("Only test sessions can be saved to the sandbox.");
    a.workSegments = workSegments(a);
    const { events, checkpoints, ...data } = a;
    const strippedData = {
      ...data,
      problem: stripLeetCodeProblemForStorage(data.problem),
    };
    await this.transaction(async () => {
      await this.db.run(
        "INSERT INTO attempts(id,data) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
        [a.id, JSON.stringify(strippedData)],
      );
      await this.memory.indexAttempt(a);
    });
  }

  /**
   * Change one attempt under a single write lock. Saving an attempt that was read
   * outside the lock can undo events recorded in between.
   */
  async update(
    id: string,
    change: (a: Attempt) => void | Promise<void>,
  ): Promise<Attempt> {
    return this.transaction(async () => {
      const a = await this.get(id);
      await change(a);
      await this.save(a);
      return a;
    });
  }

  async get(id: string, now = Date.now()): Promise<Attempt> {
    await this.ready();
    return this.expire(await this.read(id), now);
  }

  private async read(id: string): Promise<Attempt> {
    const row = await this.db.get<{ data: string }>(
      "SELECT data FROM attempts WHERE id=?",
      [id],
    );
    if (!row) throw new Error("Attempt not found");
    return this.loadRecording(JSON.parse(row.data));
  }

  private async loadRecording(a: Attempt): Promise<Attempt> {
    const { id } = a;
    a.workSegments = workSegments(a);
    const eventRows = await this.db.all<{ data: string }>(
      "SELECT data FROM events WHERE attempt_id=? ORDER BY seq",
      [id],
    );
    a.events = eventRows.map((x) => JSON.parse(x.data));
    a.checkpoints = await this.db.all<{ seq: number; source: string }>(
      "SELECT seq,source FROM checkpoints WHERE attempt_id=? ORDER BY seq",
      [id],
    );
    return a;
  }

  private async expire(a: Attempt, now: number): Promise<Attempt> {
    if (a.phase !== "active" || now < a.deadline) return a;
    return this.transaction(async () => {
      const latest = await this.read(a.id);
      // An event, pause or resume may have been saved since `a` was read.
      if (latest.phase === "active" && now >= latest.deadline) {
        latest.phase = "review";
        latest.endedAt = latest.deadline;
        await this.save(latest);
      }
      return latest;
    });
  }

  async create(
    rawProblem: Problem,
    budgetMs: number,
    demonstration = false,
    now = Date.now(),
    language: LanguageId = "java",
    launchMeta?: {
      prescriptionId?: string;
      intent?: PrescriptionIntent;
      difficultyScore?: number;
      difficultyModifier?: number;
      standardMinutes?: number;
      prescribedMinutes?: number;
      selectionSpoilerRevealed?: boolean;
      rated?: boolean;
      overtimeMs?: number;
      initialSourceOverride?: string;
      revisitOf?: Attempt["revisitOf"];
    },
  ): Promise<Attempt> {
    await this.ready();
    demonstration ||= this.isSandbox;
    const problem = isFirstPartyProblem(rawProblem)
      ? canonicalDemoProblem()
      : rawProblem;
    const starter =
      starterForLanguage(problem, language) ||
      (launchMeta?.revisitOf && launchMeta.initialSourceOverride
        ? launchMeta.initialSourceOverride
        : "");
    if (!starter)
      throw new Error(
        `This problem has no ${languageConfig(language).shortLabel} starter code.`,
      );
    let enrichedProblem = problem;
    if (!problem.supportCode?.[language]) {
      const supportAnalysis = analyzeLeetCodeSupport(
        starter,
        language,
        problem.content,
      );
      if (supportAnalysis.extractedCode.trim()) {
        enrichedProblem = {
          ...problem,
          supportCode: {
            ...problem.supportCode,
            [language]: supportAnalysis.extractedCode.trim(),
          },
        };
      }
    }
    // Only explicit reflections establish prior familiarity. Merely opening or
    // attempting a problem (especially in a test session) must not establish it.
    const previous = demonstration
      ? undefined
      : (
          await this.db.all<{ data: string }>(
            "SELECT data FROM attempts WHERE json_extract(data,'$.problem.titleSlug') = ?",
            [problem.titleSlug],
          )
        )
          .map(({ data }) => JSON.parse(data) as Attempt)
          .filter(
            (a) =>
              !a.demonstration &&
              a.problem.questionId === problem.questionId &&
              a.problem.titleSlug === problem.titleSlug &&
              a.exposureSource === "reported" &&
              (a.exposureUpdatedAt ?? 0) <= now,
          )
          .sort(
            (a, b) => (b.exposureUpdatedAt ?? 0) - (a.exposureUpdatedAt ?? 0),
          )[0];
    const remembered =
      previous?.exposure === "revisit" || previous?.exposure === "solved";
    const diff =
      problem.difficulty === "Easy" ||
      problem.difficulty === "Medium" ||
      problem.difficulty === "Hard"
        ? problem.difficulty
        : "Medium";
    const tagSlugs = (problem.topicTags ?? []).map(tagToSlug);
    const provisionalDomain = resolvePrimaryDomain(problem.titleSlug, tagSlugs);
    const baseDiff =
      launchMeta?.difficultyScore ??
      problemBaseDifficulty(
        diff,
        problem.acRate ?? 55,
        launchMeta?.difficultyModifier ?? 0,
      );
    const stdMin = launchMeta?.standardMinutes ?? standardMinutes(baseDiff);
    const chosenMin = Math.round(budgetMs / 60_000);
    const isRevisitLaunch = Boolean(launchMeta?.revisitOf);
    const prescribed = Boolean(
      !isRevisitLaunch && launchMeta?.prescriptionId && launchMeta?.intent,
    );
    const rated = Boolean(
      !demonstration &&
        !isRevisitLaunch &&
        prescribed &&
        (launchMeta?.rated ?? true),
    );
    const initialSource =
      isRevisitLaunch &&
      typeof launchMeta?.initialSourceOverride === "string" &&
      launchMeta.initialSourceOverride.length > 0
        ? launchMeta.initialSourceOverride
        : starter;
    const overtimeMs = (rated && launchMeta?.overtimeMs) || undefined;
    const storedProblem = stripLeetCodeProblemForStorage(enrichedProblem);
    const a: Attempt = {
      id: randomUUID(),
      language,
      problem: storedProblem,
      budgetMs,
      ...(overtimeMs !== undefined ? { overtimeMs } : {}),
      createdAt: now,
      deadline: now + timeLimitMs({ budgetMs, overtimeMs }),
      phase: "active",
      initialSource,
      source: initialSource,
      version: 1,
      lastSeq: 0,
      pauses: [],
      exposure: isRevisitLaunch
        ? "revisit"
        : remembered
          ? previous.exposure
          : "new",
      exposureSource: isRevisitLaunch || remembered ? "remembered" : "default",
      ...(isRevisitLaunch ? { exposureUpdatedAt: now } : {}),
      events: [],
      checkpoints: [],
      jobs: [],
      evaluations: [],
      annotations: [],
      demonstration,
      ...(launchMeta?.revisitOf ? { revisitOf: launchMeta.revisitOf } : {}),
      ...(prescribed && launchMeta
        ? {
            prescription: {
              id: launchMeta.prescriptionId!,
              intent: launchMeta.intent,
              difficultyScore: baseDiff,
              difficultyModifier: launchMeta.difficultyModifier ?? 0,
              standardMinutes: stdMin,
              prescribedMinutes: launchMeta.prescribedMinutes ?? chosenMin,
              selectionSpoilerRevealed: Boolean(
                launchMeta.selectionSpoilerRevealed,
              ),
              rated,
            },
          }
        : {}),
    };
    await this.transaction(async () => {
      await this.save(a);
      if (!demonstration) {
        await this.ratings.recordLaunch({
          attemptId: a.id,
          startedAt: now,
          prescribed,
          rated,
          language,
          provisionalDomain,
          difficultyScore: baseDiff,
          difficultyModifier: launchMeta?.difficultyModifier ?? 0,
          standardMinutes: stdMin,
          prescribedMinutes: launchMeta?.prescribedMinutes ?? chosenMin,
          intent: launchMeta?.intent,
          selectionSpoilerRevealed: Boolean(
            launchMeta?.selectionSpoilerRevealed,
          ),
        });
      }
    });
    const usage = getPlatformContext()?.practiceSessionUsage;
    const rootAttemptId =
      a.revisitOf?.rootAttemptId ?? a.revisitOf?.attemptId;
    if (!demonstration && usage) {
      try {
        await usage.launch({
          attemptId: a.id,
          ...(rootAttemptId ? { rootAttemptId } : {}),
          searchId: a.prescription?.id,
        });
      } catch (error) {
        // The attempt is already saved. Its model requests retain the attempt
        // and prescription IDs for hosts that recover the link on demand.
        console.error("Could not record practice session launch.", error);
      }
    }
    return a;
  }

  async recordContinuation(
    id: string,
    report: Pick<WorkContinuation, "id" | "date" | "minutes" | "note">,
    now = Date.now(),
  ): Promise<Attempt> {
    return this.transaction(async () => {
      const a = await this.get(id, now);
      if (a.endedAt === undefined)
        throw new Error(
          "Finish the timed assessment before logging a continuation.",
        );
      const prior = a.workSegments?.find((s) => s.id === report.id);
      if (prior) {
        if (
          prior.kind !== "continuation" ||
          prior.date !== report.date ||
          prior.minutes !== report.minutes ||
          prior.note !== report.note
        )
          throw new Error(
            "This work segment has already been saved with different details.",
          );
        return a;
      }
      (a.workSegments ??= []).push({
        ...report,
        kind: "continuation",
        recordedAt: now,
      });
      await this.save(a);
      return a;
    });
  }

  async setExposure(
    id: string,
    exposure: Exclude<Attempt["exposure"], "unknown">,
    now = Date.now(),
  ): Promise<Attempt> {
    return this.transaction(async () => {
      const a = await this.get(id, now);
      if (!["review", "learn", "complete"].includes(a.phase))
        throw new Error("Add prior familiarity after the assessment.");
      a.exposure = exposure;
      a.exposureSource = "reported";
      a.exposureUpdatedAt = now;
      await this.save(a);
      return a;
    });
  }

  async append(
    id: string,
    events: EvidenceEvent[],
    now = Date.now(),
  ): Promise<Attempt> {
    return this.transaction(async () => {
      const a = await this.get(id, now);
      let source = a.source,
        version = a.version,
        seq = a.lastSeq;
      const stmts: SqlStatement[] = [];
      for (const e of events) {
        if (e.seq <= a.lastSeq) {
          if (
            !sameEvent(
              a.events.find((x) => x.seq === e.seq),
              e,
            )
          )
            throw new Error(
              "Conflicting recording event. Reload to recover this attempt.",
            );
          continue;
        }
        if (a.sealed)
          throw new Error(
            "This assessment is already sealed. Coaching edits belong in the learning workspace.",
          );
        if (e.seq !== seq + 1)
          throw new Error(
            "Recording gap. Keep this page open while recovery completes.",
          );
        if (
          e.at < a.createdAt ||
          e.at > (a.endedAt ?? (a.phase === "paused" ? now : a.deadline)) ||
          e.at > now + 5000 ||
          e.at < (a.events.at(-1)?.at ?? a.createdAt)
        )
          throw new Error("Event is outside the assessment interval.");
        if (e.type === "edit") {
          if (
            a.pauses.some((p) => e.at > p.start && e.at < (p.end ?? Infinity))
          )
            throw new Error("Code cannot change during a pause.");
          if (e.version !== version + 1)
            throw new Error("Document version mismatch.");
          source = applyEdits(source, e.edits ?? []);
          version = e.version;
          if (source.length > 200000)
            throw new Error(
              "This POC supports solution files up to 200,000 characters.",
            );
        }
        applyPauseEvent(a, e);
        stmts.push({
          sql: "INSERT INTO events VALUES(?,?,?)",
          args: [id, e.seq, JSON.stringify(e)],
        });
        a.events.push(e);
        seq = e.seq;
        if (seq % 50 === 0) {
          stmts.push({
            sql: "INSERT INTO checkpoints VALUES(?,?,?)",
            args: [id, seq, source],
          });
          a.checkpoints.push({ seq, source });
        }
      }
      if (stmts.length > 0) {
        await runBatched(this.db, stmts);
      }
      a.source = source;
      a.version = version;
      a.lastSeq = seq;
      await this.save(a);
      return a;
    });
  }

  async transition(
    id: string,
    action:
      | "pause"
      | "resume"
      | "finish"
      | "seal"
      | "learn"
      | "complete"
      | "reflect",
    now = Date.now(),
    exitReason?: LearningExit["reason"],
  ): Promise<Attempt> {
    return this.transaction(async () => {
      const a = await this.get(id, now);
      if (action === "pause" && a.phase === "active") {
        a.phase = "paused";
        a.pauses.push({ start: now, reason: "manual" });
      } else if (action === "resume" && a.phase === "paused") {
        const pause = a.pauses.at(-1)!;
        pause.end = now;
        a.deadline += now - pause.start;
        a.phase = "active";
      } else if (
        action === "finish" &&
        (a.phase === "active" || a.phase === "paused")
      ) {
        if (a.phase === "paused") {
          const pause = a.pauses.at(-1)!;
          pause.end = now;
          a.deadline += now - pause.start;
        }
        a.endedAt = Math.min(now, a.deadline);
        a.phase = "review";
        a.sealed = true;
      } else if (action === "seal" && a.phase === "review") {
        a.sealed = true;
      } else if (
        action === "reflect" &&
        ["complete", "learn", "review"].includes(a.phase)
      ) {
        if (a.phase === "complete" && a.learningExit) {
          (a.previousLearningExits ??= []).push(a.learningExit);
          delete a.learningExit;
        }
        a.phase = "review";
      } else if (action === "learn" && a.phase === "review") {
        a.sealed = true;
        a.phase = "learn";
      } else if (action === "learn" && a.phase === "complete") {
        if (a.learningExit)
          (a.previousLearningExits ??= []).push(a.learningExit);
        delete a.learningExit;
        a.phase = "learn";
      } else if (action === "complete") {
        if (!canTransitionToComplete(a))
          throw new Error(
            "Complete or skip the quick check-in before moving on.",
          );
        closeLearning(a, exitReason, now);
      } else if (
        !(
          (action === "pause" && a.phase === "paused") ||
          (action === "resume" && a.phase === "active") ||
          (["finish", "seal"].includes(action) &&
            ["review", "learn", "complete"].includes(a.phase))
        )
      )
        throw new Error("This action is not available in the current phase.");
      await this.save(a);
      return a;
    });
  }

  private async records(includeDemonstrations = true): Promise<Attempt[]> {
    const rows = await this.db.all<{ data: string }>(
      `SELECT data FROM attempts
       ${includeDemonstrations ? "" : `WHERE ${practiceAttemptPredicate}`}
       ORDER BY json_extract(data,'$.createdAt') DESC, rowid DESC`,
    );
    return rows.map(({ data }) => JSON.parse(data));
  }

  async practicePrescriptionUsage(): Promise<{
    usedPrescriptionIds: ReadonlySet<string>;
    latestAttemptCreatedAt: number;
  }> {
    await this.ready();
    const row = await this.db.get<{ usedIds: string; latestCreatedAt: number | null }>(
      `SELECT MAX(json_extract(data, '$.createdAt')) AS latestCreatedAt,
              json_group_array(DISTINCT json_extract(data, '$.prescription.id'))
                FILTER (WHERE json_type(data, '$.prescription.id') = 'text'
                  AND json_extract(data, '$.prescription.id') <> '') AS usedIds
       FROM attempts WHERE ${practiceAttemptPredicate}`,
    );
    return {
      usedPrescriptionIds: new Set(JSON.parse(row?.usedIds ?? "[]") as string[]),
      latestAttemptCreatedAt: Math.max(0, row?.latestCreatedAt ?? 0),
    };
  }

  private listSummaryRows() {
    return this.db.all<
      Omit<
        AttemptSummary,
        | "overtimeMs"
        | "demonstration"
        | "continuationDates"
        | "language"
        | "coachingDeferred"
        | "checkInSettled"
        | "remainingMs"
        | "revisitOf"
      > & {
        overtimeMs: number | null;
        demonstration: number | null;
        continuationDates: string;
        revisitOfJson: string | null;
        language: string | null;
        deadline: number;
        sealed: number | null;
        coachingDeferred: number | null;
        hasReflectionIntake: number;
        hasCheckInSkipped: number;
        reflectionMessageCount: number;
        evaluationCount: number;
        hasFollowup: number;
        lastPauseStart: number | null;
      }
    >(`
      SELECT
        json_extract(data, '$.id') AS id,
        json_extract(data, '$.problem.title') AS title,
        json_extract(data, '$.problem.titleSlug') AS slug,
        json_extract(data, '$.problem.difficulty') AS difficulty,
        json_extract(data, '$.createdAt') AS createdAt,
        json_extract(data, '$.phase') AS phase,
        json_extract(data, '$.budgetMs') AS budgetMs,
        json_extract(data, '$.overtimeMs') AS overtimeMs,
        json_extract(data, '$.endedAt') AS endedAt,
        json_extract(data, '$.deadline') AS deadline,
        json_extract(data, '$.exposure') AS exposure,
        json_extract(data, '$.lastSeq') AS events,
        json_extract(data, '$.demonstration') AS demonstration,
        json_extract(data, '$.language') AS language,
        json_extract(data, '$.revisitOf') AS revisitOfJson,
        json_extract(data, '$.sealed') AS sealed,
        json_extract(data, '$.reflection.coachingDeferred') AS coachingDeferred,
        (json_extract(data, '$.reflection.intake') IS NOT NULL) AS hasReflectionIntake,
        (json_extract(data, '$.reflection.checkInSkippedAt') IS NOT NULL) AS hasCheckInSkipped,
        COALESCE(json_array_length(data, '$.reflection.messages'), 0) AS reflectionMessageCount,
        COALESCE(json_array_length(data, '$.evaluations'), 0) AS evaluationCount,
        (json_extract(data, '$.followup') IS NOT NULL) AS hasFollowup,
        (
          SELECT json_extract(pause.value, '$.start')
          FROM json_each(data, '$.pauses') AS pause
          ORDER BY pause.key DESC LIMIT 1
        ) AS lastPauseStart,
        COALESCE((
          SELECT json_extract(job.value, '$.summary.verdict')
          FROM json_each(data, '$.jobs') AS job
          WHERE json_extract(job.value, '$.kind') = 'submit'
          ORDER BY job.key DESC LIMIT 1
        ), 'Not submitted') AS verdict,
        (
          SELECT json_extract(evaluation.value, '$.gaps[0].skill')
          FROM json_each(data, '$.evaluations') AS evaluation
          WHERE json_array_length(evaluation.value, '$.gaps') > 0
          ORDER BY evaluation.key DESC LIMIT 1
        ) AS gap,
        (
          SELECT json_group_array(segment_date) FROM (
            SELECT json_extract(segment.value, '$.date') AS segment_date
            FROM json_each(data, '$.workSegments') AS segment
            WHERE json_extract(segment.value, '$.kind') = 'continuation'
            ORDER BY segment.key
          )
        ) AS continuationDates
      FROM attempts
      ORDER BY json_extract(data, '$.createdAt') DESC, rowid DESC
    `);
  }

  async list(): Promise<AttemptSummary[]> {
    await this.ready();
    const now = Date.now();
    let rows = await this.listSummaryRows();
    if (rows.some((row) => row.phase === "active" && now >= row.deadline)) {
      // Reload candidates after acquiring the write transaction. A concurrent
      // pause or resume may have changed the phase or deadline.
      rows = await this.transaction(async () => {
        const expired = await this.db.all<{ data: string }>(
          `SELECT data FROM attempts
           WHERE json_extract(data, '$.phase') = 'active'
             AND json_extract(data, '$.deadline') <= ?`,
          [now],
        );
        for (const { data } of expired) await this.expire(JSON.parse(data), now);
        return this.listSummaryRows();
      });
    }
    return rows.map(
      ({
        overtimeMs,
        deadline,
        demonstration,
        continuationDates,
        revisitOfJson,
        language,
        sealed,
        coachingDeferred,
        hasReflectionIntake,
        hasCheckInSkipped,
        reflectionMessageCount,
        evaluationCount,
        hasFollowup,
        lastPauseStart,
        ...row
      }) => {
        const dates = JSON.parse(continuationDates) as string[];
        const demo = demonstration === null ? undefined : Boolean(demonstration);
        const isReviewOrLearn = row.phase === "review" || row.phase === "learn";
        const isActiveOrPaused = row.phase === "active" || row.phase === "paused";
        const settled = Boolean(
          demo ||
            !sealed ||
            hasReflectionIntake ||
            hasCheckInSkipped ||
            reflectionMessageCount > 0 ||
            (row.phase === "learn" && (evaluationCount > 0 || hasFollowup)),
        );
        const parsedRevisitOf = revisitOfJson
          ? (JSON.parse(revisitOfJson) as Attempt["revisitOf"])
          : undefined;
        return {
          ...row,
          ...(typeof overtimeMs === "number" && overtimeMs > 0
            ? { overtimeMs }
            : {}),
          endedAt: row.endedAt ?? undefined,
          exposure: row.exposure ?? undefined,
          gap: row.gap ?? undefined,
          demonstration: demo,
          language: attemptLanguage({ language }),
          ...(parsedRevisitOf?.attemptId
            ? {
                revisitOf: {
                  attemptId: parsedRevisitOf.attemptId,
                  ...(parsedRevisitOf.rootAttemptId
                    ? { rootAttemptId: parsedRevisitOf.rootAttemptId }
                    : {}),
                  ...(parsedRevisitOf.direction
                    ? { direction: parsedRevisitOf.direction }
                    : {}),
                },
              }
            : {}),
          ...(dates.length ? { continuationDates: dates } : {}),
          ...(coachingDeferred ? { coachingDeferred: true } : {}),
          ...(isReviewOrLearn ? { checkInSettled: settled } : {}),
          ...(isActiveOrPaused
            ? {
                remainingMs: Math.max(
                  0,
                  deadline - (row.phase === "paused" ? (lastPauseStart ?? now) : now),
                ),
              }
            : {}),
        };
      },
    );
  }

  async history(): Promise<Attempt[]> {
    await this.ready();
    const now = Date.now();
    const rows = await this.records(false);
    const out: Attempt[] = [];
    for (const a of rows) {
      out.push(await this.expire(a, now));
    }
    return out;
  }
}

const globalStore = globalThis as typeof globalThis & {
  duoPracticeStores?: Map<string, AttemptStore>;
};
const providerStores = new WeakMap<SqlDatabase, Promise<AttemptStore>>();

export async function database(
  kind: "practice" | "sandbox" = "practice",
): Promise<AttemptStore> {
  const isolated = kind === "sandbox" || sandboxMode();
  const provider = getStorageProvider();
  if (provider) {
    const sqlDb = await provider.openDatabase(
      isolated ? "sandbox" : "practice",
    );
    let s = providerStores.get(sqlDb);
    if (!s) {
      s = AttemptStore.open(sqlDb, isolated, { includeBundledLearnerData: provider.includeBundledLearnerData })
        .catch(error => {
          providerStores.delete(sqlDb);
          throw error;
        });
      providerStores.set(sqlDb, s);
    }
    return s;
  }
  const filename = isolated ? sandboxFile() : practiceFile();
  if (
    filename !== ":memory:" &&
    !sandboxMode() &&
    path.resolve(sandboxFile()) === path.resolve(practiceFile())
  )
    throw new Error("Practice and sandbox must use separate database files.");
  const stores = (globalStore.duoPracticeStores ??= new Map<
    string,
    AttemptStore
  >());
  const key = (isolated ? "sandbox:" : "practice:") + filename;
  let db = stores.get(key);
  if (db && Object.getPrototypeOf(db) !== AttemptStore.prototype) {
    await db.close();
    stores.delete(key);
    db = undefined;
  }
  if (!db) {
    db = new AttemptStore(filename, isolated);
    stores.set(key, db);
  }
  await db.ready();
  return db;
}

export async function hasSandboxDatabase(): Promise<boolean> {
  return await getStorageProvider()?.hasDatabase?.("sandbox") ?? true;
}

export async function store(id?: string): Promise<AttemptStore> {
  const primary = await database();
  if (!id || (await primary.has(id)) || sandboxMode()) return primary;
  if (!await hasSandboxDatabase()) return primary;
  const test = await database("sandbox");
  return (await test.has(id)) ? test : primary;
}

export async function closeProfileStores(profileId: string): Promise<void> {
  await getStorageProvider()?.closeScope?.(profileId);
  const stores = globalStore.duoPracticeStores;
  if (!stores) return;
  const targets = new Set([
    "practice:" + practiceFileFor(profileId),
    "sandbox:" + sandboxFileFor(profileId),
  ]);
  for (const key of targets) {
    const db = stores.get(key);
    if (db) {
      stores.delete(key);
      try {
        await db.close();
      } catch {
        /* Ignore already-closed handles. */
      }
    }
  }
}
