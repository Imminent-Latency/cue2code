import { test } from "node:test";
import assert from "node:assert/strict";
import { AsyncLocalStorage } from "node:async_hooks";
import { POST as change } from "../app/api/attempts/[id]/route";
import { openNodeSqlite, withStorageProvider } from "../lib/db";
import { demoProblem } from "../lib/demo";
import { askJavaHelp } from "../lib/java-help-service";
import { AttemptStore, store } from "../lib/store";
import type { EvidenceEvent } from "../lib/types";

const READ_ATTEMPT = "SELECT data FROM attempts WHERE id=?";

/**
 * Runs `task` and records an event right after the first attempt read that follows
 * `arm()`. If that read holds the write lock, the event waits for its turn instead.
 */
async function recordDuring(
  setup: (db: AttemptStore) => Promise<{
    id: string;
    event: EvidenceEvent;
    now?: number;
    task: (arm: () => void) => Promise<unknown>;
  }>,
) {
  const sql = openNodeSqlite(":memory:");
  const sandbox = openNodeSqlite(":memory:");
  const provider = {
    scopeId: "save-race",
    openDatabase: async (kind: string) => (kind === "practice" ? sql : sandbox),
  };
  try {
    await withStorageProvider(provider, async () => {
      const db = await store();
      const { id, event, now, task } = await setup(db);
      const outside = AsyncLocalStorage.snapshot();
      const get = sql.get.bind(sql);
      const transaction = sql.transaction.bind(sql);
      let locks = 0;
      let armed = false;
      let recorded: Promise<unknown> | undefined;
      sql.transaction = (fn, mode) =>
        transaction(async (tx) => {
          locks++;
          try {
            return await fn(tx);
          } finally {
            locks--;
          }
        }, mode);
      sql.get = async <T,>(query: string, args?: Parameters<typeof get>[1]) => {
        const row = await get<T>(query, args);
        if (query === READ_ATTEMPT && armed && !recorded) {
          const waits = locks > 0;
          recorded = outside(() => db.append(id, [event], now));
          if (!waits) await recorded;
        }
        return row;
      };
      await task(() => {
        armed = true;
      });
      assert.ok(recorded, "the task never read the attempt after arming");
      await recorded;

      const saved = await db.get(id, now);
      assert.equal(saved.events.at(-1)?.seq, event.seq);
      assert.equal(saved.lastSeq, event.seq);
      // A retry of the same event is a no-op, not a unique constraint failure.
      await db.append(id, [event], now);
    });
  } finally {
    await sql.close();
    await sandbox.close();
  }
}

const post = (id: string, body: unknown) =>
  change(
    new Request(`http://127.0.0.1:4318/api/attempts/${id}`, {
      method: "POST",
      headers: { host: "127.0.0.1:4318", "content-type": "application/json" },
      body: JSON.stringify(body),
    }),
    { params: Promise.resolve({ id }) },
  );

test("a Run status update keeps an event recorded at the same time", () =>
  recordDuring(async (db) => {
    const a = await db.create(demoProblem, 60_000);
    const job = {
      id: crypto.randomUUID(),
      kind: "run",
      state: "sending",
      source: a.source,
      seq: 0,
      createdAt: a.createdAt,
    };
    assert.equal((await post(a.id, { action: "job", job })).status, 200);
    return {
      id: a.id,
      event: { seq: 1, at: Date.now(), type: "submit", jobId: crypto.randomUUID() },
      task: async (arm) => {
        arm();
        const response = await post(a.id, {
          action: "job",
          job: { ...job, state: "unknown", error: "Interrupted" },
        });
        assert.equal(response.status, 200);
        assert.equal((await db.get(a.id)).jobs[0].state, "unknown");
      },
    };
  }));

for (const stage of ["request", "reply"] as const)
  test(`saving a reference ${stage} keeps an event recorded at the same time`, () =>
    recordDuring(async (db) => {
      const a = await db.create(demoProblem, 60_000);
      const input = { id: crypto.randomUUID(), question: "What does add return?", seq: 1 };
      await db.append(a.id, [
        {
          seq: 1,
          at: Date.now(),
          type: "assistance",
          assistanceId: input.id,
          assistanceStage: "request",
          detail: input.question,
        },
      ]);
      return {
        id: a.id,
        event: { seq: 2, at: Date.now(), type: "focus" },
        task: async (arm) => {
          if (stage === "request") arm();
          await assert.rejects(
            askJavaHelp(db, a.id, input, async () => {
              if (stage === "reply") arm();
              throw new Error("lookup failed");
            }),
            /lookup failed/,
          );
          assert.equal((await db.get(a.id)).javaHelp?.[0].state, "failed");
        },
      };
    }));

test("running out of time keeps an event recorded at the same time", () =>
  recordDuring(async (db) => {
    const a = await db.create(demoProblem, 60_000);
    const now = a.deadline + 1;
    return {
      id: a.id,
      now,
      event: { seq: 1, at: a.deadline, type: "focus" },
      task: async (arm) => {
        arm();
        assert.equal((await db.get(a.id, now)).phase, "review");
      },
    };
  }));
