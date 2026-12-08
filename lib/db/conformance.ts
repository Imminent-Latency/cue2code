import { test } from "node:test";
import assert from "node:assert/strict";
import type { SqlDatabase } from "./types";

/** Runs the shared `SqlDatabase` contract suite against any adapter implementation. */
export function runSqlDatabaseConformanceSuite(
  suiteName: string,
  openDb: () => Promise<SqlDatabase> | SqlDatabase,
): void {
  test(`${suiteName}: basic CRUD, parameter binding, and row cloning`, async () => {
    const db = await openDb();
    try {
      await db.exec(`
        CREATE TABLE items (
          id TEXT PRIMARY KEY,
          seq INTEGER NOT NULL,
          note TEXT,
          payload BLOB
        );
      `);
      assert.equal(
        await db.get("SELECT id FROM items WHERE id = ?", ["missing"]),
        undefined,
      );

      const blob = new Uint8Array([1, 2, 3, 255]);
      const ins = await db.run(
        "INSERT INTO items (id, seq, note, payload) VALUES (?, ?, ?, ?)",
        ["a-1", 42, "hello 🌍", blob],
      );
      assert.equal(ins.changes, 1);

      const row = await db.get<{
        id: string;
        seq: number;
        note: string | null;
        payload: Uint8Array;
      }>("SELECT id, seq, note, payload FROM items WHERE id = ?", ["a-1"]);
      assert.ok(row);
      assert.equal(Object.getPrototypeOf(row), Object.prototype);
      assert.equal(row.id, "a-1");
      assert.equal(row.seq, 42);
      assert.equal(row.note, "hello 🌍");
      assert.deepEqual(Array.from(row.payload), [1, 2, 3, 255]);

      await db.run(
        "INSERT INTO items (id, seq, note, payload) VALUES (?, ?, ?, ?)",
        ["a-2", 7, null, null],
      );
      const rows = await db.all<{ id: string; seq: number; note: string | null }>(
        "SELECT id, seq, note FROM items ORDER BY seq ASC",
      );
      assert.deepEqual(rows, [
        { id: "a-2", seq: 7, note: null },
        { id: "a-1", seq: 42, note: "hello 🌍" },
      ]);
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: batch() atomicity top-level and inside transaction()`, async () => {
    const db = await openDb();
    try {
      await db.exec(
        "CREATE TABLE kv (k TEXT PRIMARY KEY, v INTEGER NOT NULL);",
      );
      const res = await db.batch([
        { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k1", 1] },
        { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k2", 2] },
      ]);
      assert.deepEqual(
        res.map((r) => r.changes),
        [1, 1],
      );

      await assert.rejects(() =>
        db.batch([
          { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k3", 3] },
          { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k1", 99] },
        ]),
      );
      assert.equal(await db.get("SELECT v FROM kv WHERE k = ?", ["k3"]), undefined);

      await db.transaction(async (tx) => {
        await tx.run("INSERT INTO kv VALUES (?, ?)", ["k4", 4]);
        await assert.rejects(() =>
          tx.batch([
            { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k5", 5] },
            { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k2", 99] },
          ]),
        );
        await tx.batch([
          { sql: "INSERT INTO kv VALUES (?, ?)", args: ["k6", 6] },
        ]);
      });

      const all = await db.all<{ k: string; v: number }>(
        "SELECT k, v FROM kv ORDER BY k ASC",
      );
      assert.deepEqual(all, [
        { k: "k1", v: 1 },
        { k: "k2", v: 2 },
        { k: "k4", v: 4 },
        { k: "k6", v: 6 },
      ]);
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: transaction() commit, rollback, stale handle guard, and read/write guard`, async () => {
    const db = await openDb();
    try {
      await db.exec("CREATE TABLE log (id INTEGER PRIMARY KEY, msg TEXT);");

      let leakedTx: Awaited<Parameters<SqlDatabase["transaction"]>[0]> extends (
        tx: infer T,
      ) => unknown
        ? T
        : never;
      await db.transaction(async (tx) => {
        leakedTx = tx;
        await tx.run("INSERT INTO log VALUES (?, ?)", [1, "ok"]);
      });
      await assert.rejects(
        () => leakedTx.run("INSERT INTO log VALUES (?, ?)", [2, "stale"]),
        /ended/i,
      );

      await assert.rejects(async () => {
        await db.transaction(async (tx) => {
          await tx.run("INSERT INTO log VALUES (?, ?)", [2, "rolled-back"]);
          throw new Error("boom");
        });
      }, /boom/);

      const readCount = await db.transaction(async (tx) => {
        await assert.rejects(
          () => db.transaction(async () => {}, "write"),
          /write transaction inside a read transaction/i,
        );
        const row = await tx.get<{ n: number }>("SELECT COUNT(*) AS n FROM log");
        return row?.n;
      }, "read");
      assert.equal(readCount, 1);
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: nested transaction() savepoints and ambient db participation`, async () => {
    const db = await openDb();
    try {
      await db.exec("CREATE TABLE items (id TEXT PRIMARY KEY);");

      await db.transaction(async (outer) => {
        await outer.run("INSERT INTO items VALUES (?)", ["outer-1"]);
        await db.run("INSERT INTO items VALUES (?)", ["ambient-1"]);
        await assert.rejects(async () => {
          await db.transaction(async (inner) => {
            await inner.run("INSERT INTO items VALUES (?)", ["inner-fail"]);
            throw new Error("inner failed");
          });
        }, /inner failed/);
        await db.transaction(async (inner) => {
          await inner.run("INSERT INTO items VALUES (?)", ["inner-ok"]);
        });
      });

      const rows = await db.all<{ id: string }>(
        "SELECT id FROM items ORDER BY id ASC",
      );
      assert.deepEqual(rows, [
        { id: "ambient-1" },
        { id: "inner-ok" },
        { id: "outer-1" },
      ]);

      await assert.rejects(async () => {
        await db.transaction(async (outer) => {
          await db.transaction(async (inner) => {
            await inner.run("INSERT INTO items VALUES (?)", ["will-rollback"]);
          });
          await outer.run("INSERT INTO items VALUES (?)", ["also-rollback"]);
          throw new Error("outer failed");
        });
      }, /outer failed/);

      assert.equal(
        await db.get("SELECT id FROM items WHERE id = ?", ["will-rollback"]),
        undefined,
      );
      assert.equal(
        await db.get("SELECT id FROM items WHERE id = ?", ["also-rollback"]),
        undefined,
      );
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: concurrent async transaction() calls serialize cleanly`, async () => {
    const db = await openDb();
    try {
      await db.exec("CREATE TABLE counter (id INTEGER PRIMARY KEY, n INTEGER);");
      await db.run("INSERT INTO counter VALUES (1, 0)");

      const bump = () =>
        db.transaction(async (tx) => {
          const row = await tx.get<{ n: number }>(
            "SELECT n FROM counter WHERE id = 1",
          );
          await new Promise((resolve) => setTimeout(resolve, 10));
          await tx.run("UPDATE counter SET n = ? WHERE id = 1", [
            (row?.n ?? 0) + 1,
          ]);
        });

      await Promise.all([bump(), bump()]);
      const final = await db.get<{ n: number }>(
        "SELECT n FROM counter WHERE id = 1",
      );
      assert.equal(final?.n, 2);
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: foreign keys and ON DELETE CASCADE are enforced`, async () => {
    const db = await openDb();
    try {
      await db.exec(`
        CREATE TABLE parents (id TEXT PRIMARY KEY);
        CREATE TABLE children (
          id TEXT PRIMARY KEY,
          parent_id TEXT NOT NULL REFERENCES parents(id) ON DELETE CASCADE
        );
      `);
      await assert.rejects(() =>
        db.run("INSERT INTO children VALUES (?, ?)", ["c1", "missing-parent"]),
      );
      await db.run("INSERT INTO parents VALUES (?)", ["p1"]);
      await db.run("INSERT INTO children VALUES (?, ?)", ["c1", "p1"]);
      await db.run("DELETE FROM parents WHERE id = ?", ["p1"]);
      assert.equal(
        await db.get("SELECT id FROM children WHERE id = ?", ["c1"]),
        undefined,
      );
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: json_extract(), partial unique index, and FTS5`, async () => {
    const db = await openDb();
    try {
      await db.exec(`
        CREATE TABLE attempts (id TEXT PRIMARY KEY, data TEXT NOT NULL);
        CREATE INDEX attempts_slug ON attempts(json_extract(data, '$.problem.titleSlug'));
        CREATE TABLE rating_events (
          id TEXT PRIMARY KEY,
          attemptId TEXT NOT NULL,
          kind TEXT NOT NULL
        );
        CREATE UNIQUE INDEX idx_graded ON rating_events(attemptId) WHERE kind = 'attempt-graded';
        CREATE VIRTUAL TABLE evidence_fts USING fts5(id UNINDEXED, skill, observation);
      `);

      await db.run("INSERT INTO attempts VALUES (?, ?)", [
        "att-1",
        JSON.stringify({ problem: { titleSlug: "two-sum" } }),
      ]);
      const hit = await db.get<{ id: string }>(
        "SELECT id FROM attempts WHERE json_extract(data, '$.problem.titleSlug') = ?",
        ["two-sum"],
      );
      assert.equal(hit?.id, "att-1");

      await db.run("INSERT INTO rating_events VALUES (?, ?, ?)", [
        "ev-1",
        "att-1",
        "attempt-graded",
      ]);
      await assert.rejects(() =>
        db.run("INSERT INTO rating_events VALUES (?, ?, ?)", [
          "ev-2",
          "att-1",
          "attempt-graded",
        ]),
      );
      await db.run("INSERT INTO rating_events VALUES (?, ?, ?)", [
        "ev-3",
        "att-1",
        "reflection-rescue",
      ]);

      await db.run("INSERT INTO evidence_fts VALUES (?, ?, ?)", [
        "e-1",
        "complexity.time Time complexity",
        "Identified O(n log n) sorting bottleneck",
      ]);
      const ftsHits = await db.all<{ id: string }>(
        "SELECT id FROM evidence_fts WHERE evidence_fts MATCH ?",
        ['"bottlene"*'],
      );
      assert.deepEqual(ftsHits, [{ id: "e-1" }]);
    } finally {
      await db.close();
    }
  });

  test(`${suiteName}: close() is idempotent`, async () => {
    const db = await openDb();
    await db.close();
    await db.close();
    await assert.rejects(() => db.get("SELECT 1"), /closed/i);
  });
}
