import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { TraceStore } from "../lib/agent-traces";
import { type BlobMetadata, type BlobObject, type BlobStore } from "../lib/blob";
import {
  exportDiagnosticBundles,
  restoreDiagnosticBundles,
} from "../lib/diagnostic-bundle-archive";
import { ReviewFlags } from "../lib/review-flags";
import { AttemptStore } from "../lib/store";
import { demoProblem } from "../lib/demo";
import { POST, GET } from "../app/api/review-flags/route";
process.env.C2C_DATABASE = ":memory:";
async function fixture() {
  const attempts = await AttemptStore.open(":memory:", true);
  const a = await attempts.create(demoProblem, 60000, true);
  const log = await TraceStore.open(":memory:");
  const flags = await ReviewFlags.open(log);
  const deps = {
    attempt: () => a,
    mode: () => "test" as const,
    settings: () => ({ preset: "custom", cookie: "credential" }),
  };
  return { attempts, a, log, flags, deps };
}
test("a flag freezes the exact reply, conversation, code and entire trace family beyond expiry and clear", async () => {
  const { attempts, a, log, flags, deps } = await fixture();
  const parent = await log.start({
    role: "reflect",
    kind: "workflow",
    attemptId: a.id,
    mode: "test",
  });
  const child = await log.start({ role: "reflection coach" }, parent);
  child.event("tool.completed", { result: "reference", api_key: "secret" });
  await child.finish("succeeded");
  await parent.finish("succeeded");
  const messageId = randomUUID();
  a.reflection = {
    messages: [
      {
        id: messageId,
        role: "assistant",
        text: "Original response",
        createdAt: Date.now(),
        research: {
          traceId: child.id,
          sources: [],
          claims: [],
          lookups: [],
          symbols: [],
          runtime: { editorJava: 25, executionJava: null },
        },
      },
    ],
  };
  const input = {
    id: randomUUID(),
    category: "Incorrect information",
    note: "This claim was incorrect",
    target: { kind: "reflection", attemptId: a.id, messageId },
  };
  const f = await flags.create(input, deps);
  assert.equal(f.mode, "test");
  assert.equal(f.traceCount, 2);
  a.reflection.messages[0].text = "Later replacement";
  a.source = "edited after flag";
  const context = f.bundle.context as any;
  assert.equal(context.selectedItem.text, "Original response");
  assert.notEqual(context.attempt.source, a.source);
  assert.ok(!JSON.stringify(f).includes('"secret"'));
  assert.equal((f.bundle.settingsAtCapture as any).cookie, "[REDACTED]");
  await log.db.run("UPDATE agent_runs SET endedAt=1");
  assert.equal(await log.prune(), 2);
  await log.clear();
  assert.equal((await flags.get(f.id)).traceCount, 2);
  assert.deepEqual(
    await flags.create(input, {
      attempt: () => {
        throw new Error("attempt now removed");
      },
    }),
    await flags.get(f.id),
  );
  await assert.rejects(
    () => flags.create({ ...input, note: "changed" }, deps),
    /different content/,
  );
  assert.equal((await flags.setStatus(f.id, "resolved")).status, "resolved");
  assert.equal((await flags.list("open")).total, 0);
  assert.equal((await flags.setStatus(f.id, "open")).status, "open");
  assert.equal((await attempts.get(a.id)).source, demoProblem.javaStarter);
  assert.equal((await attempts.memory.export()).uses.length, 0);
  await log.close();
  await attempts.close();
});
test("editor flags preserve unsaved source and selection without changing the assessment, and reject false replay anchors", async () => {
  const { attempts, a, log, flags, deps } = await fixture();
  const source = "class Draft {}";
  const target = {
    kind: "editor",
    attemptId: a.id,
    source,
    editor: {
      file: "Solution.java",
      source: "recording",
      cursor: { line: 1, column: 7, lineText: source },
      selection: {
        startLine: 1,
        startColumn: 7,
        endLine: 1,
        endColumn: 12,
        text: "Draft",
      },
    },
  };
  const f = await flags.create(
    {
      id: randomUUID(),
      category: "Editor issue",
      note: "Completion wrong",
      target,
    },
    deps,
  );
  assert.equal((f.bundle.context as any).visibleSource, source);
  assert.match((f.bundle.context as any).sourceOrigin, /unsaved/);
  await assert.rejects(
    () =>
      flags.create(
        {
          id: randomUUID(),
          category: "Editor issue",
          note: "",
          target: { ...target, editor: { ...target.editor, seq: 0 } },
        },
        deps,
      ),
    /does not match/,
  );
  await assert.rejects(
    () =>
      flags.create(
        {
          id: randomUUID(),
          category: "Other",
          note: "",
          target: {
            ...target,
            editor: {
              ...target.editor,
              selection: { ...target.editor.selection, text: "fake" },
            },
          },
        },
        deps,
      ),
    /does not match/,
  );
  assert.equal((await attempts.get(a.id)).phase, "active");
  assert.equal((await attempts.get(a.id)).lastSeq, 0);
  assert.equal((await attempts.get(a.id)).source, demoProblem.javaStarter);
  log.close();
  await attempts.close();
});
test("missing traces remain explicit, undelivered help cannot be flagged as delivered, and stale recommendations are preserved by identity", async () => {
  const { attempts, a, log, flags, deps } = await fixture();
  const id = randomUUID();
  a.javaHelp = [
    {
      id,
      question: "help",
      requestSeq: 0,
      askedAt: Date.now(),
      state: "ready",
      answer: "not delivered",
    },
  ];
  await assert.rejects(
    () =>
      flags.create(
        {
          id: randomUUID(),
          category: "Other",
          note: "",
          target: { kind: "java-help", attemptId: a.id, messageId: id },
        },
        deps,
      ),
    /no longer available/,
  );
  a.javaHelp[0].deliveredAt = Date.now();
  a.javaHelp[0].research = {
    traceId: randomUUID(),
    sources: [],
    claims: [],
    symbols: [],
    lookups: [],
    runtime: { editorJava: 25, executionJava: null },
  };
  const f = await flags.create(
    {
      id: randomUUID(),
      category: "Other",
      note: "",
      target: { kind: "java-help", attemptId: a.id, messageId: id },
    },
    deps,
  );
  assert.equal(f.traceState, "unavailable");
  const prescriptionId = randomUUID();
  const p = {
    id: prescriptionId,
    title: "Old pick",
    slug: "old-pick",
    difficulty: "Easy",
    reason: "Practice",
    minutes: 20,
    kind: "new-challenge",
    evidence: [],
    model: "saved-model",
    effort: "low",
    createdAt: 1,
    contextKey: "old-context",
    skippedSlugs: [],
  };
  const old = await flags.create(
    {
      id: randomUUID(),
      category: "Poor recommendation",
      note: "",
      target: { kind: "prescription", prescriptionId },
    },
    { ...deps, prescription: () => p },
  );
  assert.equal((old.bundle.context as any).prescription.model, "saved-model");
  assert.equal(old.traceState, "none");
  log.close();
  await attempts.close();
});
test("flag endpoints reject cross-origin writes, invalid IDs, and excessive notes", async () => {
  const req = (body: unknown, origin = "http://127.0.0.1:4318") =>
    new Request("http://127.0.0.1:4318/api/review-flags", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        origin,
        "content-type": "application/json",
      },
      body: JSON.stringify(body),
    });
  assert.equal(
    (await POST(req({ action: "create" }, "https://outside.example"))).status,
    400,
  );
  assert.equal(
    (await POST(req({ action: "status", id: "fake", status: "resolved" })))
      .status,
    400,
  );
  assert.equal(
    (
      await POST(
        req({
          action: "create",
          flag: {
            id: randomUUID(),
            category: "Other",
            note: "x".repeat(4001),
            target: { kind: "agent-run", traceId: randomUUID() },
          },
        }),
      )
    ).status,
    400,
  );
  assert.equal(
    (
      await GET(
        new Request("http://127.0.0.1:4318/api/review-flags", {
          headers: {
            host: "127.0.0.1:4318",
            origin: "https://outside.example",
          },
        }),
      )
    ).status,
    400,
  );
});

test("M4 screenshots: retry recovery, post-delete rejection, 30d/90d TTL sweep, magic-byte validation, and archive version gating", async () => {
  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
    "base64",
  );
  const pngDataUrl = `data:image/png;base64,${pngBytes.toString("base64")}`;

  class MemoryBlobStore implements BlobStore {
    items = new Map<string, BlobObject>();
    failNextPut = false;
    async put(key: string, body: Buffer | Uint8Array, contentType: string) {
      if (this.failNextPut) {
        this.failNextPut = false;
        throw new Error("Simulated transient blob failure");
      }
      const b = Buffer.from(body);
      this.items.set(key, {
        body: b,
        contentType,
        size: b.length,
        etag: String(b.length),
      });
      return { key, size: b.length, etag: String(b.length) };
    }
    async get(key: string) {
      return this.items.get(key) ?? null;
    }
    async delete(key: string) {
      return this.items.delete(key);
    }
    async head(key: string): Promise<BlobMetadata | null> {
      const it = this.items.get(key);
      return it ? { contentType: it.contentType, size: it.size, etag: it.etag } : null;
    }
    async exists(key: string) {
      return this.items.has(key);
    }
  }

  const log = await TraceStore.open(":memory:", "practice");
  const blobs = new MemoryBlobStore();
  const flags = await ReviewFlags.open(log, undefined, blobs);
  try {
    const id = randomUUID();
    const payload = {
      id,
      category: "UI / Layout" as const,
      note: "Button aligned wrong",
      target: {
        kind: "page-report" as const,
        url: "http://127.0.0.1:4318/",
        viewport: { width: 1024, height: 768 },
        capturedAt: Date.now(),
        screenshotDataUrl: pngDataUrl,
      },
    };

    // 1. Interrupted upload leaves pending state, retry with same id/payload recovers cleanly
    blobs.failNextPut = true;
    await assert.rejects(() => flags.create(payload), /Simulated transient blob failure/);
    assert.equal(await flags.getScreenshot(id), null);
    const pendingRow = await log.db.get<{ state: string }>(
      "SELECT state FROM review_flag_screenshot_attachments WHERE flagId=?",
      [id],
    );
    assert.equal(pendingRow?.state, "pending");

    await flags.create(payload);
    const readyShot = await flags.getScreenshot(id);
    assert.deepEqual(readyShot?.bytes, pngBytes);
    assert.equal(readyShot?.mime, "image/png");

    // 2. Resolving tightens TTL to 30d (< initial 90d), and sweep physically deletes expired blobs
    const beforeResolve = await log.db.get<{ expiresAt: number }>(
      "SELECT expiresAt FROM review_flag_screenshot_attachments WHERE flagId=?",
      [id],
    );
    await flags.setStatus(id, "resolved");
    const afterResolve = await log.db.get<{ expiresAt: number }>(
      "SELECT expiresAt FROM review_flag_screenshot_attachments WHERE flagId=?",
      [id],
    );
    assert.ok(Number(afterResolve!.expiresAt) < Number(beforeResolve!.expiresAt));

    const futureSweep = await flags.sweepExpiredScreenshots(
      Number(afterResolve!.expiresAt) + 1,
    );
    assert.equal(futureSweep.swept, 1);
    assert.equal(blobs.items.size, 0);
    assert.equal(await flags.getScreenshot(id), null);

    // 3. Spoofed non-image base64 rejected without storing a blob or ready attachment
    const spoofId = randomUUID();
    await flags.create({
      ...payload,
      id: spoofId,
      target: {
        ...payload.target,
        screenshotDataUrl: `data:image/png;base64,${Buffer.from("NOT_A_PNG").toString("base64")}`,
      },
    });
    assert.equal(blobs.items.size, 0);
    assert.equal(await flags.getScreenshot(spoofId), null);

    // 4. Late completion after parent flag deletion is rejected & orphan blob cleaned up
    const raceId = randomUUID();
    const deleteOnPutBlobs = new MemoryBlobStore();
    const origPut = deleteOnPutBlobs.put.bind(deleteOnPutBlobs);
    deleteOnPutBlobs.put = async (k, b, m) => {
      const r = await origPut(k, b, m);
      await log.db.run("DELETE FROM review_flags WHERE id=?", [raceId]);
      return r;
    };
    const raceFlags = await ReviewFlags.open(log, undefined, deleteOnPutBlobs);
    await assert.rejects(
      () =>
        raceFlags.create({
          ...payload,
          id: raceId,
        }),
      /not found/i,
    );
    assert.equal(deleteOnPutBlobs.items.size, 0);

    // 5. Legacy portable archives without sanitizationVersion >= 2 are rejected on restore
    const archive = await exportDiagnosticBundles(log, "practice");
    assert.equal(archive.sanitizationVersion, 2);
    const target = await TraceStore.open(":memory:", "practice");
    try {
      const { sanitizationVersion: _drop, ...legacy } = archive as any;
      await assert.rejects(() =>
        restoreDiagnosticBundles(target, "practice", legacy, { dryRun: true }),
      );
      await assert.rejects(() =>
        restoreDiagnosticBundles(
          target,
          "practice",
          { ...legacy, sanitizationVersion: 1 },
          { dryRun: true },
        ),
      );
    } finally {
      await target.close();
    }
  } finally {
    await log.close();
  }
});
