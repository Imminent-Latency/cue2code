import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { AttemptStore } from "../lib/store";
import { TraceStore, redact, traceHealth } from "../lib/agent-traces";
import { ReviewFlags } from "../lib/review-flags";
import { demoProblem } from "../lib/demo";
import { failure, httpError } from "../lib/http";
import { askJavaHelp } from "../lib/java-help-service";
import {
  withBlobStore,
  type BlobMetadata,
  type BlobObject,
  type BlobStore,
} from "../lib/blob";
import { createLocalSqliteStorageProvider, withStorageProvider } from "../lib/db";
import { withPlatformContext } from "../lib/platform";
import {
  isFirstPartyProblem,
  stripVerbatimProblemContentDeep,
} from "../lib/problem-content";
import { problemSchema } from "../lib/validation";
import { exportDiagnosticBundles } from "../lib/diagnostic-bundle-archive";
import { POST as postState } from "../app/api/state/route";
import { POST as postAttempt } from "../app/api/attempts/[id]/route";
import { POST as postJavaHelp } from "../app/api/java-help/route";
import { POST as postAocHelp } from "../app/api/aoc/help/route";
import { POST as postAoc } from "../app/api/aoc/route";
import { GET as getAocDay } from "../app/api/aoc/day/[day]/route";
import type { Problem } from "../lib/types";

class InMemoryTestBlobStore implements BlobStore {
  readonly items = new Map<string, BlobObject>();
  async put(key: string, body: Buffer | Uint8Array, contentType: string) {
    const buf = Buffer.from(body);
    this.items.set(key, { body: buf, contentType, size: buf.length, etag: String(buf.length) });
    return { key, size: buf.length, etag: String(buf.length) };
  }
  async get(key: string): Promise<BlobObject | null> {
    return this.items.get(key) ?? null;
  }
  async delete(key: string): Promise<boolean> {
    return this.items.delete(key);
  }
  async head(key: string): Promise<BlobMetadata | null> {
    const item = this.items.get(key);
    return item ? { contentType: item.contentType, size: item.size, etag: item.etag } : null;
  }
  async exists(key: string): Promise<boolean> {
    return this.items.has(key);
  }
}

const MARKERS = {
  LC_STMT: "C2C_CANARY_LC_STMT_UNIQUE_9911",
  LC_EX_SHORT: "C2C_CANARY_LC_EX_SHORT_2233",
  LC_STARTER: "C2C_CANARY_LC_STARTER_4455",
  JUDGE_OUT: "C2C_CANARY_JUDGE_OUT_6677",
  AOC_HTML: "C2C_CANARY_AOC_HTML_8899",
  AOC_INPUT_LINE: "C2C_CANARY_AOC_INPUT_LINE_1122",
  AOC_SCRAPED_EX: "C2C_CANARY_AOC_SCRAPED_EX_3344",
  SDK_ECHO: "C2C_CANARY_SDK_ECHO_5566",
  PLANNER_STMT: "C2C_CANARY_PLANNER_STMT_7788",
  PROVIDER_KEY: "zq9_live_provider_secret_0123456789abcdef",
  BASIC_CRED: "C2C_CANARY_BASIC_CRED_9900",
  SESSION_COOKIE: "c2c_canary_session_secret_value_abcdef12",
  USER_CODE: "C2C_CANARY_USER_CODE_1357",
  USER_NOTE: "C2C_CANARY_USER_NOTE_2468",
  HOME_PATH: "/Users/alice_dev_canary/projects/solution.ts",
  EMAIL: "alice.canary.leak@example.com",
} as const;

const canaryProblem: Problem = {
  questionId: "9001",
  questionFrontendId: "9001",
  title: "Canary Graph Walk",
  titleSlug: "canary-graph-walk",
  difficulty: "Medium",
  content: `<p>${MARKERS.LC_STMT} given n vertices</p>`,
  javaStarter: `class Solution {\n  // ${MARKERS.LC_STARTER}\n  public int walk(int n) { return 0; }\n}`,
  cppStarter: `class Solution { public: int walk(int n) { return 0; } }; // ${MARKERS.LC_STARTER}`,
  starters: {
    java: `class Solution {\n  // ${MARKERS.LC_STARTER}\n  public int walk(int n) { return 0; }\n}`,
    cpp: `class Solution { public: int walk(int n) { return 0; } }; // ${MARKERS.LC_STARTER}`,
  },
  exampleInputs: { raw: MARKERS.LC_EX_SHORT },
  acRate: 49.5,
  topicTags: [{ name: "Graph", slug: "graph" }],
};

function makeLocalReq(url: string, body?: unknown) {
  return new Request(url, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin: "http://127.0.0.1:4318",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

function validPngBytes(): Buffer {
  return Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO7+X8sAAAAASUVORK5CYII=",
    "base64",
  );
}

test("canary M0.1: rejects client-spoofed firstParty and manipulated demoProblem records", async () => {
  const spoofedThirdParty = { ...canaryProblem, firstParty: true };
  assert.equal(isFirstPartyProblem(spoofedThirdParty), false);

  const schemaParsed = problemSchema.safeParse(spoofedThirdParty);
  assert.ok(schemaParsed.success);
  assert.equal("firstParty" in schemaParsed.data, false);

  const deepStrippedSpoof = stripVerbatimProblemContentDeep(spoofedThirdParty);
  assert.equal(JSON.stringify(deepStrippedSpoof).includes(MARKERS.LC_STMT), false);
  assert.equal(JSON.stringify(deepStrippedSpoof).includes(MARKERS.LC_STARTER), false);

  const swappedDemo: Problem = {
    ...demoProblem,
    javaStarter: `class Solution { /* ${MARKERS.LC_STARTER} */ }`,
    starters: { java: `class Solution { /* ${MARKERS.LC_STARTER} */ }` },
    exampleInputs: { raw: MARKERS.LC_EX_SHORT },
  };
  const attempts = await AttemptStore.open(":memory:", true);
  try {
    const a = await attempts.create(swappedDemo, 25 * 60_000, true, 1000, "java");
    assert.equal(a.problem.javaStarter, demoProblem.javaStarter);
    assert.equal(a.initialSource, demoProblem.javaStarter);
    assert.equal(JSON.stringify(a).includes(MARKERS.LC_STARTER), false);
    assert.equal(JSON.stringify(a).includes(MARKERS.LC_EX_SHORT), false);
  } finally {
    await attempts.close();
  }
});

test("canary M0.2: attempt lifecycle obeys Policy Matrix (starter/judge allowed inside attempts, scraped problem forbidden)", async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-canary-attempt-"));
  const provider = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, `${kind}.sqlite`),
    { scopeId: "canary-practice" },
  );
  try {
    await withStorageProvider(provider, async () => {
      const launchRes = await postState(
        makeLocalReq("http://127.0.0.1:4318/api/state", {
          action: "launch",
          problem: canaryProblem,
          budgetMs: 25 * 60_000,
          demonstration: false,
          language: "java",
        }),
      );
      assert.equal(launchRes.status, 200);
      const created = (await launchRes.json()).attempt;

      const db = await AttemptStore.open(await provider.openDatabase("practice"));
      const rawBefore = await db.db.get<{ data: string }>(
        "SELECT data FROM attempts WHERE id=?",
        [created.id],
      );
      assert.ok(rawBefore);
      assert.equal(rawBefore.data.includes(MARKERS.LC_STMT), false);
      assert.equal(created.initialSource.includes(MARKERS.LC_STARTER), true);

      const userCode = `class Solution { int walk(int n) { /* ${MARKERS.USER_CODE} */ return 1; } }`;
      const editSeq = (created.lastSeq ?? 0) + 1;
      const evRes = await postAttempt(
        makeLocalReq(`http://127.0.0.1:4318/api/attempts/${created.id}`, {
          action: "events",
          events: [
            {
              seq: editSeq,
              at: created.createdAt + 100,
              type: "edit",
              version: (created.version ?? 1) + 1,
              edits: [
                {
                  offset: 0,
                  length: created.initialSource.length,
                  text: userCode,
                },
              ],
            },
          ],
        }),
        { params: Promise.resolve({ id: created.id }) },
      );
      assert.equal(evRes.status, 200);
      const jobRes = await postAttempt(
        makeLocalReq(`http://127.0.0.1:4318/api/attempts/${created.id}`, {
          action: "job",
          job: {
            id: randomUUID(),
            kind: "run",
            state: "done",
            source: userCode,
            input: MARKERS.LC_EX_SHORT,
            seq: editSeq,
            createdAt: created.createdAt + 200,
            result: { expected_output: MARKERS.JUDGE_OUT },
            summary: { verdict: "Accepted" },
          },
        }),
        { params: Promise.resolve({ id: created.id }) },
      );
      assert.equal(jobRes.status, 200);

      const savedAttempt = await db.get(created.id);
      assert.equal(savedAttempt.problem.content, "");
      assert.equal(savedAttempt.problem.javaStarter, "");
      assert.equal(savedAttempt.problem.exampleInputs.raw, "");
      assert.equal(savedAttempt.initialSource.includes(MARKERS.LC_STARTER), true);
      assert.equal(savedAttempt.source.includes(MARKERS.USER_CODE), true);
      assert.equal(savedAttempt.jobs[0]?.input, MARKERS.LC_EX_SHORT);
      assert.equal(
        (savedAttempt.jobs[0]?.result as Record<string, unknown>)?.expected_output,
        MARKERS.JUDGE_OUT,
      );
    });
  } finally {
    await provider.closeScope?.("canary-practice");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("canary M0.3: strips planner tool results across runtimes, direct help route snapshots, and AoC input.txt cursor while preserving browser AoC", async () => {
  const plannerOutput = {
    available: true,
    title: "Canary Graph Walk",
    slug: "canary-graph-walk",
    difficulty: "Medium",
    statement: `<p>${MARKERS.PLANNER_STMT}</p>`,
    starter: MARKERS.LC_STARTER,
    javaStarter: MARKERS.LC_STARTER,
  };
  const strippedPlanner = stripVerbatimProblemContentDeep({
    kind: "tool.completed",
    result: plannerOutput,
  });
  const plannerText = JSON.stringify(strippedPlanner);
  assert.equal(plannerText.includes(MARKERS.PLANNER_STMT), false);
  assert.equal(plannerText.includes(MARKERS.LC_STARTER), false);

  const dir = mkdtempSync(path.join(os.tmpdir(), "c2c-canary-routes-"));
  const provider = createLocalSqliteStorageProvider(
    (kind) => path.join(dir, `${kind}.sqlite`),
    { scopeId: "canary-routes" },
  );
  try {
    await withStorageProvider(provider, async () => {
      await withPlatformContext(
        {
          capabilities: {
            aocWorkspaces: false,
            localRunners: false,
            localCliAgents: false,
          },
          defaultAgentModel: "openai-compat/unconfigured/none",
        },
        async () => {
          const saveCodeRes = await postAoc(
            makeLocalReq("http://127.0.0.1:4318/api/aoc", {
              action: "save-code",
              day: 7,
              language: "javascript",
              source: `// ${MARKERS.USER_CODE}\nconsole.log(7);`,
            }),
          );
          assert.equal(saveCodeRes.status, 200);
          const openDayRes = await getAocDay(
            makeLocalReq("http://127.0.0.1:4318/api/aoc/day/7"),
            { params: Promise.resolve({ day: "7" }) },
          );
          assert.equal(openDayRes.status, 200);

          const helpRes = await postAocHelp(
            makeLocalReq("http://127.0.0.1:4318/api/aoc/help", {
              action: "ask",
              day: 7,
              language: "javascript",
              id: randomUUID(),
              question: "Why does split return empty lines?",
              activeFile: "input.txt",
              editor: {
                file: "input.txt",
                source: "coached",
                cursor: {
                  line: 4,
                  column: 1,
                  lineText: MARKERS.AOC_INPUT_LINE,
                },
                selection: {
                  startLine: 4,
                  startColumn: 1,
                  endLine: 4,
                  endColumn: 20,
                  text: MARKERS.AOC_INPUT_LINE,
                },
              },
              aocProblemSnapshot: {
                part1Html: `<article>${MARKERS.AOC_HTML}</article>`,
                examples: [{ id: "s1", label: "Ex", input: MARKERS.AOC_SCRAPED_EX }],
              },
            }),
          );
          assert.ok(helpRes.status >= 200);
          const aocDb = await provider.openDatabase("aoc");
          const aocRows = await aocDb.all<{ data?: string }>(
            "SELECT data FROM aoc_days UNION ALL SELECT payload_json AS data FROM aoc_activity_events",
          );
          assert.ok(aocRows.length >= 2, "Expected pending AoC help rows to be persisted");
          assert.ok(
            aocRows.some((r) => String(r.data ?? "").includes("Why does split return empty lines?")),
            "Expected pending AoC help question to be recorded",
          );
          for (const r of aocRows) {
            const raw = String(r.data ?? "");
            assert.equal(raw.includes(MARKERS.AOC_INPUT_LINE), false);
            assert.equal(raw.includes(MARKERS.AOC_HTML), false);
            assert.equal(raw.includes(MARKERS.AOC_SCRAPED_EX), false);
          }

          const attempts = await AttemptStore.open(await provider.openDatabase("practice"));
          const attempt = await attempts.create(canaryProblem, 25 * 60_000, false, 1000, "java");
          const jhId = randomUUID();
          await attempts.save({
            ...attempt,
            events: [
              ...attempt.events,
              {
                seq: attempt.lastSeq + 1,
                at: 1500,
                type: "assistance",
                assistanceId: jhId,
                assistanceStage: "request",
              },
            ],
            lastSeq: attempt.lastSeq + 1,
          });
          await postJavaHelp(
            makeLocalReq("http://127.0.0.1:4318/api/java-help", {
              action: "ask",
              attemptId: attempt.id,
              id: jhId,
              seq: attempt.lastSeq + 1,
              question: "How do I use ArrayDeque?",
              problemSnapshot: canaryProblem,
            }),
          );
          const traceDb = await TraceStore.open(await provider.openDatabase("diagnostics"));
          const traceEvents = await traceDb.db.all<{ data: string }>(
            "SELECT data FROM agent_events",
          );
          assert.ok(traceEvents.length > 0, "Expected /api/java-help to record trace events");
          for (const ev of traceEvents) {
            assert.equal(ev.data.includes(MARKERS.LC_STMT), false);
          }
        },
      );
    });
  } finally {
    await provider.closeScope?.("canary-routes");
    rmSync(dir, { recursive: true, force: true });
  }
});

test("canary M0.4: redact() patches gaps, literal secrets cover 3 base64 alignments, and durable errors sanitize secrets", async () => {
  const red = (input: unknown) => JSON.stringify(redact(input));

  assert.equal(red(`Authorization: Basic ${MARKERS.BASIC_CRED}`).includes(MARKERS.BASIC_CRED), false);
  assert.equal(
    red(`{"provider":{"apiKey":"${MARKERS.PROVIDER_KEY}","x`).includes(MARKERS.PROVIDER_KEY),
    false,
  );
  assert.equal(
    red({ headers: { "x-csrftoken": MARKERS.SESSION_COOKIE } }).includes(MARKERS.SESSION_COOKIE),
    false,
  );
  assert.equal(
    red(`fetch failed; session_token=${MARKERS.SESSION_COOKIE}; path=/`).includes(
      MARKERS.SESSION_COOKIE,
    ),
    false,
  );
  assert.equal(red("AIzaSyA1234567890abcdefghijklmnopqrstu").includes("AIzaSyA123456"), false);
  assert.equal(red("gsk_abcdefghijklmnop1234567").includes("gsk_abcdefgh"), false);
  assert.equal(red("csk-abcdefghijklmnop1234567").includes("csk-abcdefgh"), false);

  const mod = (await import("../lib/secret-redaction").catch(() => ({}))) as Record<string, any>;
  assert.equal(typeof mod.withSecretRedactionScope, "function", "lib/secret-redaction.ts must export withSecretRedactionScope");
  for (const offset of [0, 1, 2]) {
    const wrapped = Buffer.concat([
      Buffer.alloc(offset, 0x41),
      Buffer.from(MARKERS.PROVIDER_KEY, "utf8"),
      Buffer.from("==tail", "utf8"),
    ]).toString("base64");
    const scrubbed = mod.withSecretRedactionScope([MARKERS.PROVIDER_KEY], () => redact(wrapped));
    const expectedSlice = Buffer.concat([
      Buffer.alloc(offset, 0x41),
      Buffer.from(MARKERS.PROVIDER_KEY, "utf8"),
    ])
      .toString("base64")
      .slice(offset === 0 ? 0 : offset + 1, -2);
    assert.equal(
      String(scrubbed).includes(expectedSlice),
      false,
      `Base64 alignment offset=${offset} leaked secret`,
    );
  }

  const attempts = await AttemptStore.open(":memory:", true);
  try {
    const a = await attempts.create(demoProblem, 25 * 60_000, true, 1000, "java");
    const hid = randomUUID();
    await attempts.save({
      ...a,
      events: [
        ...a.events,
        {
          seq: a.lastSeq + 1,
          at: 1100,
          type: "assistance",
          assistanceId: hid,
          assistanceStage: "request",
        },
      ],
      lastSeq: a.lastSeq + 1,
    });
    await assert.rejects(() =>
      askJavaHelp(
        attempts,
        a.id,
        { id: hid, question: "help", seq: a.lastSeq + 1 },
        async () => {
          throw new Error(`Upstream failed with apiKey=${MARKERS.PROVIDER_KEY}`);
        },
      ),
    );
    const updated = await attempts.get(a.id);
    const savedErr = updated.javaHelp?.find((h) => h.id === hid)?.error ?? "";
    assert.equal(savedErr.includes(MARKERS.PROVIDER_KEY), false);

    const userRes = failure(httpError("Please reconnect your provider.", 400));
    assert.equal(userRes.status, 400);
    assert.equal((await userRes.json()).error, "Please reconnect your provider.");

    const leakRes = failure(new Error(`Unexpected failure Authorization: Basic ${MARKERS.BASIC_CRED}`));
    assert.equal((await leakRes.text()).includes(MARKERS.BASIC_CRED), false);
  } finally {
    await attempts.close();
  }

  // Linear-time regex ReDoS bound check on 100 KB+ adversarial inputs
  const advInput = `${"-----BEGIN RSA PRIVATE KEY-----\n".repeat(4000)}${"{\"a\":".repeat(15000)}`;
  const t0 = performance.now();
  const redAdv = redact(advInput);
  const elapsedMs = performance.now() - t0;
  assert.ok(elapsedMs < 1000, `Expected < 1000ms on adversarial 100KB+ payload, got ${elapsedMs}ms`);
  assert.equal(typeof redAdv, "string");
});

test("canary M0.5: TraceStore floor fails closed on depth>32, non-plain objects, hook throws, and store-scoped health", async () => {
  let deep: any = { content: MARKERS.LC_STMT, titleSlug: "canary-graph-walk" };
  for (let i = 0; i < 40; i++) deep = { nested: deep };
  const strippedDeep = stripVerbatimProblemContentDeep(deep);
  assert.equal(JSON.stringify(strippedDeep).includes(MARKERS.LC_STMT), false);

  class CustomSecretHolder {
    leaked = MARKERS.LC_STMT;
  }
  const strippedObj = stripVerbatimProblemContentDeep({ holder: new CustomSecretHolder() });
  assert.equal(JSON.stringify(strippedObj).includes(MARKERS.LC_STMT), false);

  const storeA = await TraceStore.open(":memory:");
  const storeB = await TraceStore.open(":memory:");
  try {
    await withPlatformContext(
      {
        tracePreprocessor: {
          preprocess(ev) {
            if (ev.payload && typeof ev.payload === "object") {
              (ev.payload as Record<string, unknown>).mutatedLeak = MARKERS.PROVIDER_KEY;
            }
            throw new Error(`tenantA_secret_exception_${MARKERS.PROVIDER_KEY}`);
          },
        },
      },
      async () => {
        const runA = await storeA.start({ role: "coach", kind: "model" });
        await storeA.event(runA.id, "tool.completed", { ok: true });
        await runA.finish("succeeded", `error_${MARKERS.EMAIL}`);
        const detail = await storeA.detail(runA.id);
        assert.equal(detail.run.status, "succeeded");
        assert.equal((detail.run.error ?? "").includes(MARKERS.EMAIL), false);
        assert.equal(JSON.stringify(detail.events).includes(MARKERS.PROVIDER_KEY), false);
        assert.equal((await storeA.list()).warning !== null, true);
      },
    );
    const listB = await storeB.list();
    assert.equal(listB.warning, null);
    assert.equal(traceHealth(), null);
  } finally {
    await storeA.close();
    await storeB.close();
  }
});

test("canary M0.6: ReviewFlags screenshots isolate practice/sandbox blobs, support retry recovery & TTL expiry, and scrub archives", async () => {
  const sharedBlobs = new InMemoryTestBlobStore();
  const practiceLog = await TraceStore.open(":memory:", "practice");
  const testLog = await TraceStore.open(":memory:", "test");
  try {
    await withBlobStore(sharedBlobs, async () => {
      const practiceFlags = await ReviewFlags.open(practiceLog, undefined, sharedBlobs);
      const testFlags = await ReviewFlags.open(testLog, undefined, sharedBlobs);
      const sharedId = randomUUID();
      const pngDataUrl = `data:image/png;base64,${validPngBytes().toString("base64")}`;

      await practiceFlags.create({
        id: sharedId,
        category: "UI / Layout",
        note: `Practice note ${MARKERS.USER_NOTE} ${MARKERS.EMAIL}`,
        target: {
          kind: "page-report",
          url: "http://127.0.0.1:4318/",
          pageTitle: `Cue2Code ${MARKERS.HOME_PATH}`,
          viewport: { width: 1280, height: 800 },
          capturedAt: 1000,
          screenshotDataUrl: pngDataUrl,
          selectedElement: {
            label: `Selector ${MARKERS.HOME_PATH}`,
            selector: `div[data-path="${MARKERS.HOME_PATH}"]`,
            tagName: "div",
            rect: { x: 0, y: 0, width: 100, height: 40 },
          },
          codeSnapshot: {
            language: "java",
            source: `class Solution { /* ${MARKERS.USER_CODE} */ }`,
            filePath: "Solution.java",
          },
          pageContext: { view: "practice" },
        },
      });

      await testFlags.create({
        id: sharedId,
        category: "UI / Layout",
        note: "Sandbox note",
        target: {
          kind: "page-report",
          url: "http://127.0.0.1:4318/",
          pageTitle: "Cue2Code",
          viewport: { width: 1280, height: 800 },
          capturedAt: 2000,
          screenshotDataUrl: pngDataUrl,
          pageContext: { view: "test" },
        },
      });

      const keys = [...sharedBlobs.items.keys()];
      assert.equal(keys.length, 2, "Expected distinct scoped keys per DB scope in shared BlobStore");

      const archive = await exportDiagnosticBundles(practiceLog, "practice");
      const archiveJson = JSON.stringify(archive);
      assert.equal(archiveJson.includes("hasScreenshot"), false);
      assert.equal(archiveJson.includes(MARKERS.HOME_PATH), false);
      assert.equal(archiveJson.includes(MARKERS.EMAIL), false);
      assert.equal(archiveJson.includes(MARKERS.USER_CODE), true);

      const savedPractice = await practiceFlags.get(sharedId);
      assert.equal(savedPractice.note.includes(MARKERS.USER_NOTE), true);

      await practiceFlags.setStatus(sharedId, "resolved");
      await practiceLog.db.run(
        "UPDATE review_flag_screenshot_attachments SET expiresAt = ? WHERE flagId = ?",
        [Date.now() - 1000, sharedId],
      );
      const expiredShot = await practiceFlags.getScreenshot(sharedId);
      assert.equal(expiredShot, null);
    });
  } finally {
    await practiceLog.close();
    await testLog.close();
  }
});
