import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { SqlDatabase, SqlStatement } from "./db";
import type { Attempt } from "./types";
import { historySeed } from "./history-seed";
import type {
  CoachingMemory,
  MemoryScope,
  MemorySource,
  MemoryUse,
  SkillEvidence,
} from "./learner-memory-types";
import type { MemoryImage } from "./snapshot-types";

const textValue = z.string().trim().min(1).max(1500);
export const preferenceInput = z
  .object({
    text: textValue,
    scope: z.enum(["all", "reflection", "coaching", "planning"]),
  })
  .strict();
const hash = (s: string) =>
  createHash("sha256").update(s).digest("hex").slice(0, 24);
const seeds = [
  {
    id: "pref-conversation",
    text: "Keep coaching conversational and leave room for my follow-up questions.",
    quote:
      "I feel like coaching should be more of a conversation. That way we can ask follow up questions, and it can feel more open.",
  },
  {
    id: "pref-formatting",
    text: "Format coach questions clearly. Use short paragraphs and readable code formatting.",
    quote:
      "We should also improve the formatting of the questions asked by the coach. They can be hard to read.",
  },
  {
    id: "pref-moving-on",
    text: "Let me move on when there is enough evidence, and let me skip or end coaching manually.",
    quote:
      "When there is enough evidence to finish the session we should then let the user move on, with a way to allow them to skip the coaching session or move on manually.",
  },
];

// Small explicit taxonomy, with stable identities for additional observed topics.
// Labels are searchable too; unfamiliar topics are not forced into a broad mastery score.
export function skillIdentity(label: string) {
  const key = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
  if (/^(runtime complexity|time complexity|algorithm runtime)$/.test(key))
    return "complexity.time";
  if (/^(auxiliary space complexity|space complexity)$/.test(key))
    return "complexity.space";
  if (/^(java map insertion|map insertion|map put)$/.test(key))
    return "java.map.put";
  if (/^(descending comparator syntax|reverse order comparator)$/.test(key))
    return "java.comparator.reverse-order";
  return "topic." + hash(key);
}

export function learnerMessages(a: Attempt) {
  return new Map([
    ...(a.javaHelp ?? []).map((h) => [h.id, h.question] as const),
    ...(a.followup ? [["first-response", a.followup.answer] as const] : []),
    ...(a.reflection?.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => [m.id, m.text] as const),
    ...(a.followup?.messages ?? [])
      .filter((m) => m.role === "user")
      .map((m) => [m.id, m.text] as const),
  ]);
}

export function evidenceFromAttempt(a: Attempt): SkillEvidence[] {
  if (!a.sealed || ["active", "paused"].includes(a.phase) || a.demonstration)
    return [];
  const records: SkillEvidence[] = [];
  const learners = learnerMessages(a);
  const validQuotes = (quotes: { messageId: string; quote: string }[] = []) =>
    quotes.filter(
      (q) => q.quote && learners.get(q.messageId)?.includes(q.quote),
    );
  const source = { attemptId: a.id, label: a.problem.title };
  const developmentRevision = a.evaluations.findLastIndex((e) => e.development);
  for (const [revision, evaluation] of a.evaluations.entries()) {
    for (const p of evaluation.development?.approaches ?? []) {
      if (!["confirmed", "corrected"].includes(p.intent.status)) continue;
      records.push({
        id: `${a.id}:development:${revision}:${p.id}`,
        skillId: skillIdentity("Implementation decisions"),
        skill: "Implementation decisions",
        kind: "assessment",
        observation: `${p.label}: ${p.intent.statement}`,
        outcome: p.intent.status,
        support:
          "Learner-reported intent, linked to implementation and reference questions. Not proof of correctness or mastery.",
        at: evaluation.createdAt,
        current: revision === developmentRevision,
        source: {
          ...source,
          evaluationRevision: revision,
          approachId: p.id,
          quotes: validQuotes(p.intent.evidence),
          events: p.focus ? [p.focus.startSeq, p.focus.endSeq] : [],
          policyVersion: evaluation.version,
          model: evaluation.model,
        },
      });
    }
    for (const r of evaluation.development?.revisits ?? []) {
      records.push({
        id: `${a.id}:revisit:${revision}:${r.id}`,
        skillId: skillIdentity(r.skill),
        skill: r.skill,
        kind: "assessment",
        observation: r.reason,
        outcome: r.status === "open" ? "revisit" : `revisit-${r.status}`,
        support: `Future ${r.kind} practice, separate from session completion and not automatically a learning deficit.`,
        at: evaluation.createdAt,
        current: revision === developmentRevision && r.status === "open",
        source: {
          ...source,
          evaluationRevision: revision,
          revisitId: r.id,
          approachId: r.approachId ?? undefined,
          events: r.evidence,
          quotes: validQuotes(r.learnerEvidence),
          policyVersion: evaluation.version,
          model: evaluation.model,
        },
      });
    }
    for (const [kind, findings] of [
      ["strength", evaluation.strengths],
      ["needs-practice", evaluation.gaps],
    ] as const) {
      for (const [index, f] of findings.entries())
        records.push({
          id: `${a.id}:evaluation:${revision}:${kind}:${index}`,
          skillId: skillIdentity(f.skill),
          skill: f.skill,
          kind: "assessment",
          observation: f.observation,
          outcome: kind,
          support:
            "Coach interpretation; inspect the linked learner evidence and assistance. Not a mastery claim.",
          at: evaluation.createdAt,
          current: revision === a.evaluations.length - 1,
          source: {
            ...source,
            evaluationRevision: revision,
            events: f.evidence,
            quotes: validQuotes(f.learnerEvidence),
            policyVersion: evaluation.version,
            model: evaluation.model,
          },
        });
    }
  }
  const reflected = (a.reflection?.messages ?? []).filter(
    (m) => m.role === "assistant" && m.checks,
  );
  for (const m of reflected)
    for (const [topic, check] of Object.entries(m.checks!)) {
      const skill =
        topic === "timeComplexity"
          ? "Time complexity"
          : topic === "spaceComplexity"
            ? "Auxiliary space complexity"
            : "Approach reasoning";
      records.push({
        id: `${a.id}:reflection:${m.id}:${topic}`,
        skillId: skillIdentity(skill),
        skill,
        kind: "assessment",
        observation: check.assessment ?? check.uncertainty ?? m.text,
        outcome: check.status,
        support:
          "Post-assessment reasoning. Explained/inferred describes this session; delayed recall is untested.",
        at: m.createdAt,
        current: m.id === reflected.at(-1)?.id,
        source: {
          ...source,
          messageId: m.id,
          quotes: validQuotes(check.evidence),
          events: check.recordingEvidence,
          evaluationRevision: m.evaluationRevision,
          approachId:
            a.evaluations[m.evaluationRevision ?? -1]?.development
              ?.baselineApproachId ?? undefined,
        },
      });
    }
  if (a.followup) {
    const exercise =
      (a.followup.evaluationRevision !== undefined
        ? a.evaluations[a.followup.evaluationRevision]
        : a.evaluations.findLast((ev) => Boolean(ev.exercise?.skill?.trim())))?.exercise ??
      a.evaluations.at(-1)?.exercise;
    const skill = exercise?.skill?.trim() || "Focused practice";
    records.push({
      id: `${a.id}:first-response:${a.followup.outcome ?? "unassessed"}`,
      skillId: skillIdentity(skill),
      skill,
      kind: "first-response",
      observation: a.followup.answer,
      outcome: a.followup.outcome ?? "unassessed",
      support:
        "Preserved first response; its original assessment may be disputed. Prior teaching and assistance still apply.",
      at: a.followup.answeredAt,
      current: true,
      source: {
        ...source,
        messageId: "first-response",
        quotes: [{ messageId: "first-response", quote: a.followup.answer }],
      },
    });
    const replies = (a.followup.messages ?? []).filter(
      (m) => m.role === "assistant" && m.understanding,
    );
    for (const m of replies)
      for (const [i, criterion] of m.understanding!.criteria.entries())
        records.push({
          id: `${a.id}:coaching:${m.id}:${i}`,
          skillId: skillIdentity(skill),
          skill,
          kind: "assessment",
          observation: `${criterion.concept}: ${m.understanding!.summary}`,
          outcome: criterion.status,
          support: `Session understanding: ${m.understanding!.support}. This does not establish lasting mastery.`,
          at: m.createdAt,
          current: m.id === replies.at(-1)?.id,
          source: {
            ...source,
            messageId: m.id,
            quotes: validQuotes(criterion.evidence),
          },
        });
  }
  if (a.evidenceEpoch)
    for (const record of records) record.id += ":epoch:" + a.evidenceEpoch;
  return records;
}

function importedEvidence(row: any): SkillEvidence {
  return {
    id: "imported:" + row.id,
    skillId: skillIdentity(row.skill ?? "Historical practice"),
    skill: row.skill ?? "Historical practice",
    kind: "imported-note",
    observation: row.observation ?? "",
    outcome: "historical-note",
    support: row.support ?? "Unknown assistance",
    at: Date.parse(row.date) || 0,
    current: true,
    source: {
      label: row.provenance ?? "Imported coaching notes",
      url: row.source,
    },
  };
}

export class LearnerMemory {
  constructor(
    readonly db: SqlDatabase,
    readonly sandbox = false,
    private readonly ensureReady?: () => Promise<void>,
  ) {}
  private async ready(): Promise<void> {
    if (this.ensureReady) await this.ensureReady();
  }
  async initialize(includeBundled = true): Promise<void> {
    await this.db.exec(`
      CREATE TABLE IF NOT EXISTS coaching_memories(id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS coaching_memory_revisions(id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,revision));
      CREATE TABLE IF NOT EXISTS forgotten_memories(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS skill_evidence(id TEXT PRIMARY KEY, attempt_id TEXT, skill_id TEXT NOT NULL, current INTEGER NOT NULL, at INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS evidence_attempt ON skill_evidence(attempt_id);
      CREATE INDEX IF NOT EXISTS evidence_skill ON skill_evidence(skill_id,current,at DESC);
      CREATE VIRTUAL TABLE IF NOT EXISTS skill_evidence_search USING fts5(id UNINDEXED, skill, observation);
      CREATE TABLE IF NOT EXISTS evidence_corrections(id TEXT NOT NULL, revision INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY(id,revision));
      CREATE TABLE IF NOT EXISTS memory_uses(id TEXT PRIMARY KEY, at INTEGER NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS evidence_suppression(id TEXT PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS library_meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
    `);
    if (
      includeBundled && !this.sandbox &&
      !(await this.db.get(
        "SELECT 1 FROM library_meta WHERE key='preferences_seeded'",
      ))
    ) {
      for (const seed of seeds) {
        if (!(await this.get(seed.id)) && !(await this.forgotten(seed.id))) {
          await this.write({
            id: seed.id,
            revision: 1,
            text: seed.text,
            scope: "all",
            status: "active",
            origin: "project-preference",
            source: {
              label: "Your explicit instructions in the project conversation",
              quote: seed.quote,
            },
            createdAt: Date.now(),
            updatedAt: Date.now(),
          });
        }
      }
    }
    await this.db.run(
      "INSERT OR IGNORE INTO library_meta VALUES('preferences_seeded','true')",
    );
  }
  /** Called inside the practice store's initialization transaction. */
  async removeBundledLearnerData(): Promise<void> {
    const marker = "bundled_learner_data_removed_v1";
    if (await this.db.get("SELECT 1 FROM library_meta WHERE key=?", [marker])) return;
    for (const row of historySeed) {
      const evidence = importedEvidence(row);
      const original = await this.db.get<{ data: string }>("SELECT data FROM historical_evidence WHERE id=?", [row.id]);
      if (original && original.data !== JSON.stringify(row)) continue;
      const customized = await this.db.get(
        `SELECT 1 FROM evidence_corrections WHERE id=?
         UNION ALL SELECT 1 FROM skill_evidence WHERE id=? AND (attempt_id IS NOT NULL OR data<>?) LIMIT 1`,
        [evidence.id, evidence.id, JSON.stringify(evidence)],
      );
      if (customized) continue;
      const removed = await this.db.run(
        "DELETE FROM skill_evidence WHERE id=? AND attempt_id IS NULL AND data=?",
        [evidence.id, JSON.stringify(evidence)],
      );
      if (removed.changes) await this.db.run("DELETE FROM skill_evidence_search WHERE id=?", [evidence.id]);
      if (original) await this.db.run("DELETE FROM historical_evidence WHERE id=? AND data=?", [row.id, original.data]);
    }
    for (const seed of seeds) {
      const removed = await this.db.run(
        `DELETE FROM coaching_memories WHERE id=?
         AND json_extract(data,'$.origin')='project-preference' AND json_extract(data,'$.revision')=1
         AND json_extract(data,'$.status')='active' AND json_extract(data,'$.scope')='all'
         AND json_extract(data,'$.text')=? AND json_extract(data,'$.source.quote')=?
         AND NOT EXISTS (SELECT 1 FROM coaching_memory_revisions WHERE id=? AND revision>1)`,
        [seed.id, seed.text, seed.quote, seed.id],
      );
      if (removed.changes) await this.db.run("DELETE FROM coaching_memory_revisions WHERE id=? AND revision=1", [seed.id]);
    }
    await this.db.run("INSERT INTO library_meta(key,value) VALUES (?, 'true')", [marker]);
  }
  private atomic<T>(fn: () => Promise<T>): Promise<T> {
    return this.db.transaction(() => fn());
  }
  private async forgotten(id: string): Promise<boolean> {
    return !!(await this.db.get(
      "SELECT 1 FROM forgotten_memories WHERE id=?",
      [id],
    ));
  }
  async get(id: string): Promise<CoachingMemory | undefined> {
    await this.ready();
    const row = await this.db.get<{ data: string }>(
      "SELECT data FROM coaching_memories WHERE id=?",
      [id],
    );
    return row ? JSON.parse(row.data) : undefined;
  }
  async list(): Promise<CoachingMemory[]> {
    await this.ready();
    const rows = await this.db.all<{ data: string }>(
      "SELECT data FROM coaching_memories ORDER BY json_extract(data,'$.updatedAt') DESC,id",
    );
    return rows.map((r) => JSON.parse(r.data));
  }
  private async write(memory: CoachingMemory): Promise<CoachingMemory> {
    await this.atomic(async () => {
      await this.db.batch([
        {
          sql: "INSERT INTO coaching_memories VALUES(?,?) ON CONFLICT(id) DO UPDATE SET data=excluded.data",
          args: [memory.id, JSON.stringify(memory)],
        },
        {
          sql: "INSERT INTO coaching_memory_revisions VALUES(?,?,?)",
          args: [memory.id, memory.revision, JSON.stringify(memory)],
        },
      ]);
    });
    return memory;
  }
  async add(input: unknown): Promise<CoachingMemory> {
    await this.ready();
    const p = preferenceInput.parse(input);
    if ((await this.list()).filter((m) => m.status === "active").length >= 20)
      throw new Error(
        "Keep up to 20 active preferences. Edit or forget an existing preference first.",
      );
    return this.write({
      ...p,
      id: randomUUID(),
      revision: 1,
      status: "active",
      origin: "user",
      source: { label: "Added by you in Coach memory", quote: p.text },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  async edit(id: string, revision: number, input: unknown): Promise<CoachingMemory> {
    await this.ready();
    const p = preferenceInput.parse(input);
    return this.atomic(async () => {
      const before = await this.expect(id, revision);
      if (
        before.status !== "active" &&
        (await this.list()).filter((m) => m.status === "active").length >= 20
      )
        throw new Error(
          "Keep up to 20 active preferences. Edit or forget an existing preference first.",
        );
      return this.write({
        ...before,
        ...p,
        revision: before.revision + 1,
        status: "active",
        updatedAt: Date.now(),
      });
    });
  }
  private async expect(id: string, revision: number): Promise<CoachingMemory> {
    const memory = await this.get(id);
    if (!memory || memory.revision !== revision)
      throw new Error("This memory changed. Refresh it before saving.");
    return memory;
  }
  async forget(id: string, revision: number): Promise<void> {
    await this.ready();
    await this.atomic(async () => {
      await this.expect(id, revision);
      await this.db.batch([
        { sql: "DELETE FROM coaching_memories WHERE id=?", args: [id] },
        {
          sql: "DELETE FROM coaching_memory_revisions WHERE id=?",
          args: [id],
        },
        { sql: "INSERT OR IGNORE INTO forgotten_memories VALUES(?)", args: [id] },
      ]);
    });
  }
  async revisions(id: string): Promise<CoachingMemory[]> {
    await this.ready();
    const rows = await this.db.all<{ data: string }>(
      "SELECT data FROM coaching_memory_revisions WHERE id=? ORDER BY revision DESC",
      [id],
    );
    return rows.map((r) => JSON.parse(r.data));
  }
  async propose(
    a: Attempt,
    input: unknown,
  ): Promise<CoachingMemory | { status: "dismissed" | "already-recorded" | "suggestion-limit" }> {
    await this.ready();
    if (
      !a.sealed ||
      ["active", "paused"].includes(a.phase) ||
      a.demonstration ||
      this.sandbox
    )
      throw new Error(
        "Memory suggestions are available only after real assessments.",
      );
    const p = preferenceInput
      .extend({ messageId: z.string(), quote: textValue })
      .parse(input);
    if (!learnerMessages(a).get(p.messageId)?.includes(p.quote))
      throw new Error("A suggestion must quote a saved learner message.");
    const id =
      "suggestion-" + hash(`${a.id}:${p.messageId}:${p.quote.toLowerCase()}`);
    if (await this.forgotten(id)) return { status: "dismissed" };
    const existing = await this.get(id);
    if (existing) return existing;
    const all = await this.list();
    if (all.some((m) => m.text.toLowerCase() === p.text.toLowerCase()))
      return { status: "already-recorded" };
    if (all.filter((m) => m.status === "proposed").length >= 20)
      return { status: "suggestion-limit" };
    return this.write({
      id,
      revision: 1,
      text: p.text,
      scope: p.scope,
      status: "proposed",
      origin: "coach-suggestion",
      source: {
        label: a.problem.title,
        attemptId: a.id,
        messageId: p.messageId,
        quote: p.quote,
      },
      createdAt: Date.now(),
      updatedAt: Date.now(),
    });
  }
  async profile(scope: MemoryScope) {
    return (await this.list())
      .filter(
        (m) =>
          m.status === "active" && (m.scope === "all" || m.scope === scope),
      )
      .map(({ id, revision, text, scope }) => ({ id, revision, text, scope }));
  }
  async indexAttempt(a: Attempt): Promise<void> {
    await this.ready();
    if (this.sandbox || a.demonstration) return;
    await this.atomic(async () => {
      await this.db.run(
        "UPDATE skill_evidence SET current=0 WHERE attempt_id=?",
        [a.id],
      );
      for (const evidence of evidenceFromAttempt(a)) {
        await this.index(evidence);
      }
    });
  }
  async indexImported(rows: any[]): Promise<void> {
    await this.ready();
    if (this.sandbox) return;
    await this.atomic(async () => {
      for (const row of rows) {
        await this.index(importedEvidence(row));
      }
    });
  }
  private async index(e: SkillEvidence): Promise<void> {
    if (
      await this.db.get("SELECT 1 FROM evidence_suppression WHERE id=?", [e.id])
    )
      return;
    const existing = await this.db.get<{ data: string }>(
      "SELECT data FROM skill_evidence WHERE id=?",
      [e.id],
    );
    if (existing) {
      await this.db.run("UPDATE skill_evidence SET current=? WHERE id=?", [
        +e.current,
        e.id,
      ]);
      return;
    }
    await this.db.batch([
      {
        sql: "INSERT INTO skill_evidence VALUES(?,?,?,?,?,?)",
        args: [
          e.id,
          e.source.attemptId ?? null,
          e.skillId,
          +e.current,
          e.at,
          JSON.stringify(e),
        ],
      },
      {
        sql: "INSERT INTO skill_evidence_search VALUES(?,?,?)",
        args: [e.id, `${e.skillId} ${e.skill}`, e.observation],
      },
    ]);
  }
  async correctEvidence(
    id: string,
    revision: number,
    text: string,
    excluded = false,
  ): Promise<void> {
    await this.ready();
    text = textValue.parse(text);
    await this.atomic(async () => {
      if (!(await this.db.get("SELECT 1 FROM skill_evidence WHERE id=?", [id])))
        throw new Error("Evidence not found.");
      const latestRow = await this.db.get<{ revision: number | null }>(
        "SELECT MAX(revision) AS revision FROM evidence_corrections WHERE id=?",
        [id],
      );
      const latest = latestRow?.revision ?? 0;
      if (latest !== revision)
        throw new Error("This correction changed. Refresh before saving.");
      const originalRow = (await this.db.get<{ data: string }>(
        "SELECT data FROM skill_evidence WHERE id=?",
        [id],
      ))!;
      const original = JSON.parse(originalRow.data) as SkillEvidence;
      await this.db.batch([
        {
          sql: "INSERT INTO evidence_corrections VALUES(?,?,?)",
          args: [
            id,
            revision + 1,
            JSON.stringify({
              revision: revision + 1,
              text,
              excluded,
              at: Date.now(),
            }),
          ],
        },
        {
          sql: "DELETE FROM skill_evidence_search WHERE id=?",
          args: [id],
        },
        {
          sql: "INSERT INTO skill_evidence_search VALUES(?,?,?)",
          args: [
            id,
            `${original.skillId} ${original.skill}`,
            `${original.observation}\nLearner correction: ${text}`,
          ],
        },
      ]);
    });
  }
  async search(
    input: {
      query?: string;
      skillId?: string;
      limit?: number;
      includeSuperseded?: boolean;
      includeExcluded?: boolean;
      excludeAttempt?: string;
      attemptId?: string;
      outcome?: string;
      currentOnly?: boolean;
    } = {},
  ): Promise<SkillEvidence[]> {
    await this.ready();
    const tokens =
      (input.query ?? "").match(/[\p{L}\p{N}_]+/gu)?.slice(0, 12) ?? [];
    const filters = ["1=1"];
    const args: (string | number)[] = [];
    if (input.currentOnly) filters.push("e.current=1");
    else if (!input.includeSuperseded)
      filters.push("(e.current=1 OR c.data IS NOT NULL)");
    if (input.outcome) {
      filters.push("json_extract(e.data,'$.outcome')=?");
      args.push(input.outcome);
    }
    if (input.skillId) {
      filters.push("e.skill_id=?");
      args.push(input.skillId);
    }
    if (input.excludeAttempt) {
      filters.push("(e.attempt_id IS NULL OR e.attempt_id!=?)");
      args.push(input.excludeAttempt);
    }
    if (input.attemptId) {
      filters.push("e.attempt_id=?");
      args.push(input.attemptId);
    }
    if (tokens.length) {
      filters.push(
        "e.id IN (SELECT id FROM skill_evidence_search WHERE skill_evidence_search MATCH ?)",
      );
      args.push(tokens.map((t) => '"' + t + '"*').join(" OR "));
    }
    if (!input.includeExcluded)
      filters.push("COALESCE(json_extract(c.data,'$.excluded'),0)=0");
    args.push(Math.max(1, Math.min(200, input.limit ?? 20)));
    const rows = await this.db.all<{
      data: string;
      current: number;
      correction?: string;
    }>(
      `SELECT e.data,e.current,c.data AS correction FROM skill_evidence e
      LEFT JOIN evidence_corrections c ON c.id=e.id AND c.revision=(SELECT MAX(revision) FROM evidence_corrections WHERE id=e.id)
      WHERE ${filters.join(" AND ")} ORDER BY e.at DESC,e.id LIMIT ?`,
      args,
    );
    return rows.map((row) => ({
      ...JSON.parse(row.data),
      current: !!row.current,
      ...(row.correction ? { correction: JSON.parse(row.correction) } : {}),
    }));
  }
  async uses(): Promise<MemoryUse[]> {
    await this.ready();
    const rows = await this.db.all<{ data: string }>(
      "SELECT data FROM memory_uses ORDER BY at DESC LIMIT 30",
    );
    const out: MemoryUse[] = [];
    for (const r of rows) {
      const use = JSON.parse(r.data) as MemoryUse;
      const prefs: MemoryUse["preferences"] = [];
      for (const p of use.preferences) {
        const revs = await this.revisions(p.id);
        prefs.push({
          ...p,
          text: revs.find((m) => m.revision === p.revision)?.text,
        });
      }
      use.preferences = prefs;
      out.push(use);
    }
    return out;
  }
  async recordUse(use: Omit<MemoryUse, "id" | "at">): Promise<void> {
    await this.ready();
    const record = { ...use, id: randomUUID(), at: Date.now() };
    await this.db.run("INSERT INTO memory_uses VALUES(?,?,?)", [
      record.id,
      record.at,
      JSON.stringify(record),
    ]);
  }
  async listPrescriptionUses(
    limit = 40,
  ): Promise<Array<{ id: string; prescription: unknown }>> {
    await this.ready();
    const rows = await this.db.all<{ id: string; data: string }>(
      "SELECT id, data FROM memory_uses WHERE json_extract(data,'$.prescription') IS NOT NULL ORDER BY at DESC LIMIT ?",
      [limit],
    );
    return rows.map((row) => ({
      id: row.id,
      prescription: JSON.parse(row.data).prescription,
    }));
  }
  async getPrescriptionUseById(
    prescriptionId: string,
  ): Promise<unknown | undefined> {
    await this.ready();
    const row = await this.db.get<{ data: string }>(
      "SELECT data FROM memory_uses WHERE json_extract(data,'$.prescription.id') = ? ORDER BY at DESC LIMIT 1",
      [prescriptionId],
    );
    return row ? JSON.parse(row.data).prescription : undefined;
  }
  async markPrescriptionSpoilerRevealed(
    prescriptionId: string,
  ): Promise<boolean> {
    await this.ready();
    return this.atomic(async () => {
      const row = await this.db.get<{ id: string; data: string }>(
        "SELECT id, data FROM memory_uses WHERE json_extract(data,'$.prescription.id') = ? LIMIT 1",
        [prescriptionId],
      );
      if (!row) return false;
      const parsed = JSON.parse(row.data);
      if (!parsed.prescription) return false;
      parsed.prescription.selectionSpoilerRevealed = true;
      await this.db.run("UPDATE memory_uses SET data = ? WHERE id = ?", [
        JSON.stringify(parsed),
        row.id,
      ]);
      return true;
    });
  }
  async replaceAll(m: MemoryImage): Promise<void> {
    await this.ready();
    await this.atomic(async () => {
      await this.db.exec(
        "DELETE FROM coaching_memories; DELETE FROM coaching_memory_revisions; DELETE FROM forgotten_memories; DELETE FROM skill_evidence; DELETE FROM skill_evidence_search; DELETE FROM evidence_corrections; DELETE FROM memory_uses; DELETE FROM evidence_suppression;",
      );
      const stmts: SqlStatement[] = [];
      for (const p of m.preferences) {
        stmts.push({
          sql: "INSERT INTO coaching_memories VALUES(?,?)",
          args: [p.id, JSON.stringify(p)],
        });
      }
      for (const p of m.preferenceRevisions) {
        stmts.push({
          sql: "INSERT INTO coaching_memory_revisions VALUES(?,?,?)",
          args: [p.id, p.revision, p.data],
        });
      }
      for (const p of m.forgotten) {
        stmts.push({
          sql: "INSERT INTO forgotten_memories VALUES(?)",
          args: [p.id],
        });
      }
      for (const e of m.evidence) {
        stmts.push({
          sql: "INSERT INTO skill_evidence VALUES(?,?,?,?,?,?)",
          args: [e.id, e.attempt_id, e.skill_id, e.current, e.at, e.data],
        });
        const evidence = JSON.parse(e.data);
        const correction = m.corrections
          .filter((c) => c.id === e.id)
          .sort((a, b) => b.revision - a.revision)[0];
        stmts.push({
          sql: "INSERT INTO skill_evidence_search VALUES(?,?,?)",
          args: [
            e.id,
            evidence.skillId + " " + evidence.skill,
            evidence.observation +
              (correction ? " " + JSON.parse(correction.data).text : ""),
          ],
        });
      }
      for (const c of m.corrections) {
        stmts.push({
          sql: "INSERT INTO evidence_corrections VALUES(?,?,?)",
          args: [c.id, c.revision, c.data],
        });
      }
      for (const u of m.uses) {
        stmts.push({
          sql: "INSERT INTO memory_uses VALUES(?,?,?)",
          args: [u.id, u.at, u.data],
        });
      }
      for (const e of m.suppressed) {
        stmts.push({
          sql: "INSERT INTO evidence_suppression VALUES(?)",
          args: [e.id],
        });
      }
      for (let i = 0; i < stmts.length; i += 500) {
        await this.db.batch(stmts.slice(i, i + 500));
      }
    });
  }
  async export() {
    await this.ready();
    const rows = (table: string) => this.db.all(`SELECT * FROM ${table}`);
    return {
      version: 1,
      preferences: await this.list(),
      preferenceRevisions: await rows("coaching_memory_revisions"),
      forgotten: await rows("forgotten_memories"),
      evidence: await rows("skill_evidence"),
      corrections: await rows("evidence_corrections"),
      uses: await rows("memory_uses"),
      suppressed: await rows("evidence_suppression"),
    };
  }
}
