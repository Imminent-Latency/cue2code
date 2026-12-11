import assert from "node:assert/strict";
import "fake-indexeddb/auto";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { GET as getData, POST as postData } from "../app/api/data/route";
import { GET as getDiagnostics } from "../app/api/diagnostics/route";
import { GET as getLibrary, POST as postLibrary } from "../app/api/library/route";
import { GET as getPrescription } from "../app/api/prescription/route";
import { GET as getProfiles, POST as postProfiles } from "../app/api/profiles/route";
import { POST as postRatings } from "../app/api/ratings/route";
import { GET as getState, POST as postState } from "../app/api/state/route";
import { readAgentSettings, saveAgentSettings } from "../lib/agent-settings-store";
import { createLocalSqliteStorageProvider, withStorageProvider } from "../lib/db";
import { withPlatformContext } from "../lib/platform";
import { ALL_LANGUAGE_IDS } from "../lib/languages";
import { lowSettings } from "../lib/agent-settings";
import { closeProfileTraceStores, traceFile, traces } from "../lib/agent-traces";
import {
  captureBrowserData,
  clearProfileBrowserData,
  openAttemptKeysForProfile,
} from "../lib/browser-data";
import {
  dataGeneration,
  operationJournal,
} from "../lib/data-environment";
import {
  activeProfileId,
  backupDir,
  dailyBackup,
  DEFAULT_PROFILE_ID,
  diagnosticsFileFor,
  manualBackup,
  practiceFileFor,
  profileDir,
} from "../lib/practice-storage.mjs";
import {
  createProfile,
  deleteProfile,
  listProfiles,
  renameProfile,
  setActiveProfileLanguage,
  switchProfile,
} from "../lib/profiles";
import { scopeBrowserDataToAttempts } from "../lib/snapshots";
import { selectEverything } from "../lib/snapshot-types";
import { closeProfileStores, database } from "../lib/store";

function makeRequest(pathname: string, body?: unknown, origin = "http://127.0.0.1:4318") {
  return new Request(`http://127.0.0.1:4318${pathname}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "127.0.0.1:4318",
      origin,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const sampleJavaCppProblem = {
  questionId: "1",
  questionFrontendId: "1",
  title: "Two Sum",
  titleSlug: "two-sum",
  difficulty: "Easy" as const,
  content: "<p>Find two indices summing to target.</p>",
  exampleInputs: { raw: "[2,7,11,15]\n9" },
  sampleTestCase: "[2,7,11,15]\n9",
  javaStarter: "class Solution { public int[] twoSum(int[] nums, int target) { return new int[0]; } }",
  cppStarter: "class Solution { public: vector<int> twoSum(vector<int>& nums, int target) { return {}; } };",
  topicTags: [
    { name: "Array", slug: "array" },
    { name: "Hash Table", slug: "hash-table" },
  ],
  acRate: 54,
};

const sampleJavaOnlyProblem = {
  ...sampleJavaCppProblem,
  questionId: "2",
  questionFrontendId: "2",
  title: "Java Only Sample",
  titleSlug: "java-only-sample",
  cppStarter: "",
};

async function withTempProfileEnv(fn: (root: string) => Promise<void>) {
  const prevDataDir = process.env.C2C_DATA_DIR;
  const prevDb = process.env.C2C_DATABASE;
  const prevBackupDir = process.env.C2C_BACKUP_DIR;
  const prevSettings = process.env.C2C_SETTINGS_FILE;
  const prevMode = process.env.C2C_MODE;
  const root = mkdtempSync(path.join(os.tmpdir(), "c2c-profiles-test-"));
  process.env.C2C_DATA_DIR = root;
  delete process.env.C2C_DATABASE;
  delete process.env.C2C_BACKUP_DIR;
  delete process.env.C2C_MODE;
  process.env.C2C_SETTINGS_FILE = path.join(root, "agent-settings.json");
  const seenProfileIds = new Set<string>([DEFAULT_PROFILE_ID]);
  try {
    await fn(root);
  } finally {
    try {
      for (const p of (await listProfiles()).profiles) seenProfileIds.add(p.id);
    } catch {
      /* Ignore registry read errors during teardown. */
    }
    for (const id of seenProfileIds) {
      await closeProfileStores(id);
      await closeProfileTraceStores(id);
    }
    if (prevDataDir === undefined) delete process.env.C2C_DATA_DIR;
    else process.env.C2C_DATA_DIR = prevDataDir;
    if (prevDb === undefined) delete process.env.C2C_DATABASE;
    else process.env.C2C_DATABASE = prevDb;
    if (prevBackupDir === undefined) delete process.env.C2C_BACKUP_DIR;
    else process.env.C2C_BACKUP_DIR = prevBackupDir;
    if (prevSettings === undefined) delete process.env.C2C_SETTINGS_FILE;
    else process.env.C2C_SETTINGS_FILE = prevSettings;
    if (prevMode === undefined) delete process.env.C2C_MODE;
    else process.env.C2C_MODE = prevMode;
    rmSync(root, { recursive: true, force: true });
  }
}

test("request-bound profiles summarize only their own practice store", async () => {
  await withTempProfileEnv(async (root) => {
    // A runtime with its own storage must work even if the local registry is unreadable.
    writeFileSync(path.join(root, "profiles.json"), "{");
    async function inspect(id: string, hasPractice: boolean) {
      const provider = createLocalSqliteStorageProvider(kind => path.join(root, id, kind + ".sqlite"));
      try {
        return await withStorageProvider({ ...provider, includeBundledLearnerData: false }, () =>
          withPlatformContext({
            practiceProfileId: id,
            capabilities: { localProfiles: false, localSnapshots: false },
            requestAuthorized() {},
          }, async () => {
            if (hasPractice) {
              const store = await database();
              await store.create(sampleJavaCppProblem, 20 * 60_000, false, 1_000_000, "cpp");
              await store.ratings.setOnboarding({ welcomeDismissed: true });
              const response = await postProfiles(makeRequest("/api/profiles", { action: "set-language", language: "cpp" }));
              assert.equal(response.status, 200);
            }
            const response = await getState(makeRequest("/api/state"));
            assert.equal(response.status, 200);
            assert.equal(response.headers.get("x-c2c-data-generation"), id);
            const state = await response.json();
            assert.equal(state.profiles.activeProfileId, id);
            assert.equal(state.profiles.managementAvailable, false);
            assert.equal(state.profiles.profiles.length, 1);
            const [summary] = state.profiles.profiles;
            assert.equal(summary.id, id);
            assert.equal(summary.language, state.defaultLanguage);
            assert.equal(summary.language, hasPractice ? "cpp" : "java");
            assert.equal(summary.attemptCount, hasPractice ? 1 : 0);
            assert.equal(summary.onboardingComplete, hasPractice);
          }),
        );
      } finally {
        await provider.closeScope?.(id);
      }
    }
    try {
      await Promise.all([inspect("first", true), inspect("second", false)]);
    } finally {
      rmSync(path.join(root, "profiles.json"));
    }
  });
});

test("profiles isolate databases, onboarding, catalog seed inheritance, and data generations", async () => {
  await withTempProfileEnv(async (root) => {
    assert.equal(activeProfileId(), DEFAULT_PROFILE_ID);
    assert.equal(dataGeneration(), "initial");

    // Default profile keeps legacy root database location and bundled historySeed.
    const defaultDb = await database();
    assert.equal(practiceFileFor(DEFAULT_PROFILE_ID), path.join(root, "practice.sqlite"));
    assert.ok((await defaultDb.imported()).length > 0);
    await defaultDb.ratings.upsertCatalogPage([
      {
        questionFrontendId: "1",
        title: "Two Sum",
        titleSlug: "two-sum",
        difficulty: "Easy",
        acRate: 54,
        isPaidOnly: false,
        topicTags: [{ name: "Array", slug: "array" }],
      },
    ]);
    await defaultDb.create(sampleJavaCppProblem, 20 * 60_000, false, 1_000_000, "java");
    await setActiveProfileLanguage("cpp");

    // Creating a second profile isolates DB under profiles/<id>/, omits historySeed,
    // resets onboarding/attempts/language, copies catalog cache, and changes generation.
    const created = await createProfile("C++ Interview Prep");
    const secondId = created.createdProfileId;
    assert.equal(activeProfileId(), secondId);
    assert.notEqual(dataGeneration(), "initial");
    assert.ok(dataGeneration().startsWith(`${secondId}:`));

    const secondDb = await database();
    assert.equal(
      practiceFileFor(secondId),
      path.join(root, "profiles", secondId, "practice.sqlite"),
    );
    assert.equal((await secondDb.imported()).length, 0);
    assert.equal((await secondDb.history()).length, 0);
    assert.equal(await secondDb.ratings.catalogCount(), 1);
    assert.equal((await secondDb.ratings.getOnboarding()).welcomeDismissed, false);

    // State reflects fresh onboarding and default java language for the new profile.
    const secondState = await (await getState(makeRequest("/api/state"))).json();
    assert.equal(secondState.defaultLanguage, "java");
    assert.equal(secondState.ratings.onboarding.showWelcomePicker, true);
    assert.equal(secondState.profiles.activeProfileId, secondId);
    assert.equal(secondState.profiles.profiles.length, 2);

    // Completing onboarding sets language, starting tier, and preferences for second profile only.
    const onboardRes = await postRatings(
      makeRequest("/api/ratings", {
        action: "set-onboarding",
        startingTier: "interview-prep",
        language: "cpp",
        preferences: {
          focusDomains: ["graphs-search", "dynamic-programming"],
          mutedDomains: ["math-bitwise"],
          maxMinutes: 30,
        },
        welcomeDismissed: true,
      }),
    );
    assert.equal(onboardRes.status, 200);
    const onboardBody = await onboardRes.json();
    assert.equal(onboardBody.onboarding.startingTier, "interview-prep");
    assert.equal(onboardBody.onboarding.showWelcomePicker, false);
    assert.deepEqual(onboardBody.preferences.focusDomains, [
      "graphs-search",
      "dynamic-programming",
    ]);

    const updatedSecondState = await (await getState(makeRequest("/api/state"))).json();
    assert.equal(updatedSecondState.defaultLanguage, "cpp");

    // Switching back to Default restores its separate attempts and preferences.
    await switchProfile(DEFAULT_PROFILE_ID);
    assert.equal(activeProfileId(), DEFAULT_PROFILE_ID);
    const backDefault = await (await getState(makeRequest("/api/state"))).json();
    assert.equal(backDefault.attempts.length, 1);
    assert.equal(backDefault.defaultLanguage, "cpp");
    assert.equal(backDefault.ratings.onboarding.welcomeDismissed, false);
    assert.deepEqual(backDefault.ratings.preferences.focusDomains, []);

    // Switch back to second profile and verify its state persisted.
    await switchProfile(secondId);
    const backSecond = await (await getState(makeRequest("/api/state"))).json();
    assert.equal(backSecond.attempts.length, 0);
    assert.equal(backSecond.defaultLanguage, "cpp");
    assert.equal(backSecond.ratings.onboarding.welcomeDismissed, true);

    // GET /api/prescription with no explicit language defaults to active profile language cleanly.
    const rxRes = await getPrescription(makeRequest("/api/prescription"));
    assert.equal(rxRes.status, 200);

    // Muting too many Easy-backed domains fails validation cleanly; valid mute set succeeds.
    const invalidMuteRes = await postRatings(
      makeRequest("/api/ratings", {
        action: "set-onboarding",
        preferences: {
          focusDomains: [],
          mutedDomains: [
            "arrays-strings",
            "hashing-prefix",
            "two-pointers-window",
            "sorting-intervals",
            "stacks-queues-linked",
            "binary-search",
            "heaps-ordered",
            "trees-recursion",
            "graphs-search",
          ],
        },
        welcomeDismissed: true,
      }),
    );
    assert.equal(invalidMuteRes.status, 400);

    // Creating a 3rd profile while active on an empty profile still inherits cached catalog from default.
    const thirdCreated = await createProfile("Third Profile");
    const emptyCreated = await createProfile("Fourth Profile");
    assert.ok(thirdCreated.createdProfileId);
    // Clear catalog from emptyCreated, then create 5th profile while emptyCreated is active.
    await (await database()).db.exec("DELETE FROM catalog_problems");
    const fifthCreated = await createProfile("Fifth Profile");
    assert.ok(fifthCreated.createdProfileId);
    assert.equal(await (await database()).ratings.catalogCount(), 1);
    assert.equal(emptyCreated.createdProfileId.length, 36);
  });
});

test("profile HTTP routes, language validation on launch, and delete cleanup work cleanly", async () => {
  await withTempProfileEnv(async () => {
    const initial = await (await getProfiles(makeRequest("/api/profiles"))).json();
    assert.equal(initial.activeProfileId, DEFAULT_PROFILE_ID);
    assert.equal(initial.profiles.length, 1);

    // Reject cross-origin POSTs.
    const badOrigin = await postProfiles(
      makeRequest(
        "/api/profiles",
        { action: "create", name: "Untrusted" },
        "https://evil.example",
      ),
    );
    assert.equal(badOrigin.status, 400);

    // Create via API and switch language to cpp.
    const createdRes = await postProfiles(
      makeRequest("/api/profiles", { action: "create", name: "Algo Drill" }),
    );
    assert.equal(createdRes.status, 200);
    const createdJson = await createdRes.json();
    assert.equal(createdJson.reloadRequired, true);
    const profileId = createdJson.createdProfileId as string;

    await postProfiles(
      makeRequest("/api/profiles", { action: "set-language", language: "cpp" }),
    );

    // POST /api/state defaults to the active profile's language (cpp) and rejects a Java-only problem.
    const missingCppRes = await postState(
      makeRequest("/api/state", {
        problem: sampleJavaOnlyProblem,
        budgetMs: 20 * 60_000,
      }),
    );
    assert.equal(missingCppRes.status, 400);
    const missingCppJson = await missingCppRes.json();
    assert.match(missingCppJson.error, /C\+\+23 starter code/i);

    const launchRes = await postState(
      makeRequest("/api/state", {
        problem: sampleJavaCppProblem,
        budgetMs: 20 * 60_000,
      }),
    );
    assert.equal(launchRes.status, 200);
    const launched = await launchRes.json();
    assert.equal(launched.attempt.language, "cpp");

    // Rename works.
    await renameProfile(profileId, "Algo Drill v2");
    assert.equal(
      (await listProfiles()).profiles.find((p) => p.id === profileId)?.name,
      "Algo Drill v2",
    );

    // Default profile cannot be deleted.
    await assert.rejects(() => deleteProfile(DEFAULT_PROFILE_ID), /cannot be deleted/i);

    // Deleting the active non-default profile switches back to default and removes its directory & custom C2C_BACKUP_DIR backups.
    const folder = profileDir(profileId);
    const customBackupRoot = mkdtempSync(path.join(os.tmpdir(), "c2c-backup-override-"));
    const prevBackupEnv = process.env.C2C_BACKUP_DIR;
    process.env.C2C_BACKUP_DIR = customBackupRoot;
    try {
      await dailyBackup(new Date(), DEFAULT_PROFILE_ID);
      await dailyBackup(new Date(), profileId);
      assert.equal(existsSync(backupDir(DEFAULT_PROFILE_ID)), true);
      assert.equal(existsSync(backupDir(profileId)), true);
      assert.equal(existsSync(folder), true);
      const delRes = await postProfiles(
        makeRequest("/api/profiles", { action: "delete", profileId }),
      );
      assert.equal(delRes.status, 200);
      const delJson = await delRes.json();
      assert.equal(delJson.activeProfileId, DEFAULT_PROFILE_ID);
      assert.equal(delJson.profiles.length, 1);
      assert.equal(existsSync(folder), false);
      assert.equal(existsSync(backupDir(profileId)), false);
      assert.equal(existsSync(backupDir(DEFAULT_PROFILE_ID)), true);
    } finally {
      if (prevBackupEnv === undefined) delete process.env.C2C_BACKUP_DIR;
      else process.env.C2C_BACKUP_DIR = prevBackupEnv;
      rmSync(customBackupRoot, { recursive: true, force: true });
    }
  });
});

test("diagnostics traces and usage stay isolated per profile", async () => {
  await withTempProfileEnv(async (root) => {
    const prevNodeTestContext = process.env.NODE_TEST_CONTEXT;
    const prevTraceDb = process.env.C2C_TRACE_DATABASE;
    delete process.env.NODE_TEST_CONTEXT;
    delete process.env.C2C_TRACE_DATABASE;
    try {
      assert.equal(
        traceFile(),
        path.join(root, "diagnostics.sqlite"),
      );
      const defaultRun = await (await traces()).start({
        role: "reflection coach",
        mode: "practice",
        model: "default-model",
      });
      defaultRun.update({
        usage: {
          inputTokens: 100,
          outputTokens: 50,
          totalTokens: 150,
        },
      });
      await defaultRun.finish("succeeded");

      const defaultListing = await (
        await getDiagnostics(makeRequest("/api/diagnostics"))
      ).json();
      assert.equal(defaultListing.runs.length, 1);
      assert.equal(defaultListing.runs[0].id, defaultRun.id);

      // Creating a second profile isolates diagnostics.sqlite inside its profile folder.
      const created = await createProfile("Trace Isolation Profile");
      const secondId = created.createdProfileId;
      assert.equal(
        traceFile(),
        diagnosticsFileFor(secondId, false),
      );
      assert.equal(
        traceFile(),
        path.join(root, "profiles", secondId, "diagnostics.sqlite"),
      );

      const secondInitialListing = await (
        await getDiagnostics(makeRequest("/api/diagnostics"))
      ).json();
      assert.equal(secondInitialListing.runs.length, 0);

      const secondRun = await (await traces()).start({
        role: "evaluator",
        mode: "practice",
        model: "second-model",
      });
      secondRun.update({
        usage: {
          inputTokens: 20,
          outputTokens: 10,
          totalTokens: 30,
        },
      });
      await secondRun.finish("succeeded");

      const secondListing = await (
        await getDiagnostics(makeRequest("/api/diagnostics"))
      ).json();
      assert.equal(secondListing.runs.length, 1);
      assert.equal(secondListing.runs[0].id, secondRun.id);

      const secondUsage = await (
        await getDiagnostics(makeRequest("/api/diagnostics?usage=1&mode=practice"))
      ).json();
      assert.equal(
        secondUsage.windows.find((w: any) => w.windowKey === "allTime").totalTokens,
        30,
      );

      // Switching back to Default shows only Default's trace & usage.
      await switchProfile(DEFAULT_PROFILE_ID);
      const backDefaultListing = await (
        await getDiagnostics(makeRequest("/api/diagnostics"))
      ).json();
      assert.equal(backDefaultListing.runs.length, 1);
      assert.equal(backDefaultListing.runs[0].id, defaultRun.id);

      const defaultUsage = await (
        await getDiagnostics(makeRequest("/api/diagnostics?usage=1&mode=practice"))
      ).json();
      assert.equal(
        defaultUsage.windows.find((w: any) => w.windowKey === "allTime").totalTokens,
        150,
      );

      // Deleting the second profile closes its trace store and removes its directory cleanly.
      await deleteProfile(secondId);
      assert.equal(existsSync(profileDir(secondId)), false);
      const afterDeleteListing = await (
        await getDiagnostics(makeRequest("/api/diagnostics"))
      ).json();
      assert.equal(afterDeleteListing.runs.length, 1);
      assert.equal(afterDeleteListing.runs[0].id, defaultRun.id);
    } finally {
      if (prevNodeTestContext === undefined) delete process.env.NODE_TEST_CONTEXT;
      else process.env.NODE_TEST_CONTEXT = prevNodeTestContext;
      if (prevTraceDb === undefined) delete process.env.C2C_TRACE_DATABASE;
      else process.env.C2C_TRACE_DATABASE = prevTraceDb;
    }
  });
});

test("library export, backups, snapshots, trace exports, and recovery stay isolated to the active profile", async () => {
  await withTempProfileEnv(async (root) => {
    const prevNodeTestContext = process.env.NODE_TEST_CONTEXT;
    const prevTraceDb = process.env.C2C_TRACE_DATABASE;
    delete process.env.NODE_TEST_CONTEXT;
    delete process.env.C2C_TRACE_DATABASE;
    try {
      // Seed Default profile with a practice attempt, C++ defaultLanguage, preview file, trace, and backup.
      const defaultDb = await database();
      const defaultAttempt = await defaultDb.create(
        sampleJavaCppProblem,
        20 * 60_000,
        false,
        1_000_000,
        "java",
      );
      await defaultDb.transition(defaultAttempt.id, "finish", 1_001_000);
      await setActiveProfileLanguage("cpp");
      saveAgentSettings({
        ...lowSettings("gpt-6.1-sol"),
        defaultLanguage: "cpp",
      });
      writeFileSync(
        path.join(profileDir(DEFAULT_PROFILE_ID), "pages-import-preview.json"),
        JSON.stringify({ rows: [{ title: "Default only preview" }] }),
      );
      const defaultBackupRes = await postLibrary(
        makeRequest("/api/library", { action: "backup" }),
      );
      assert.equal(defaultBackupRes.status, 200);
      const defaultBackupPayload = await defaultBackupRes.json();
      assert.ok(defaultBackupPayload.backup?.name);

      const defaultTrace = await (await traces()).start({
        role: "reflection coach",
        mode: "practice",
        model: "default-model",
      });
      await defaultTrace.finish("succeeded");

      // Create second profile ("C++ Prep") — fresh attempt, separate sandbox attempt, language "cpp".
      const created = await createProfile("C++ Prep");
      const secondId = created.createdProfileId;
      assert.equal(activeProfileId(), secondId);
      await setActiveProfileLanguage("cpp");

      const secondDb = await database();
      const secondAttempt = await secondDb.create(
        sampleJavaCppProblem,
        25 * 60_000,
        false,
        2_000_000,
        "cpp",
      );
      await secondDb.transition(secondAttempt.id, "finish", 2_001_000);
      const secondSandbox = await database("sandbox");
      const secondSandboxAttempt = await secondSandbox.create(
        sampleJavaCppProblem,
        15 * 60_000,
        true,
        2_002_000,
        "java",
      );
      await secondSandbox.transition(secondSandboxAttempt.id, "finish", 2_003_000);

      // Default's backup timestamp must NOT show up on C++ Prep before C++ Prep has its own backup.
      const initialLibStatus = await (
        await getLibrary(makeRequest("/api/library"))
      ).json();
      assert.equal(initialLibStatus.backup, null);

      // Creating a backup on C++ Prep writes into profiles/<secondId>/backups and contains ONLY secondAttempt.
      const secondBackupRes = await postLibrary(
        makeRequest("/api/library", { action: "backup" }),
      );
      assert.equal(secondBackupRes.status, 200);
      const secondBackupPath = await manualBackup();
      const dailyPath = await dailyBackup(new Date("2026-11-26T12:00:00Z"));
      assert.ok(secondBackupPath.startsWith(path.join(profileDir(secondId), "backups")));
      assert.ok(dailyPath?.startsWith(path.join(profileDir(secondId), "backups")));
      assert.equal(
        backupDir(secondId),
        path.join(profileDir(secondId), "backups"),
      );
      const backupSqlite = new DatabaseSync(secondBackupPath, { readOnly: true });
      try {
        const ids = (
          backupSqlite.prepare("SELECT id FROM attempts").all() as { id: string }[]
        ).map((r) => r.id);
        assert.deepEqual(ids, [secondAttempt.id]);
        assert.equal(ids.includes(defaultAttempt.id), false);
      } finally {
        backupSqlite.close();
      }

      // GET /api/library?kind=export exports ONLY C++ Prep's attempts and tags profile metadata + filename.
      const exportRes = await getLibrary(
        makeRequest("/api/library?kind=export"),
      );
      assert.equal(exportRes.status, 200);
      assert.match(
        exportRes.headers.get("content-disposition") ?? "",
        /cue2code-practice-c-prep\.json/,
      );
      const exportedLibrary = await exportRes.json();
      assert.deepEqual(exportedLibrary.profile, {
        id: secondId,
        name: "C++ Prep",
      });
      assert.deepEqual(
        exportedLibrary.attempts.map((a: { id: string }) => a.id),
        [secondAttempt.id],
      );
      assert.equal(exportedLibrary.importedEvidence.length, 0);
      assert.equal(exportedLibrary.ratings.practiceLanguage, "cpp");

      // Snapshot capture strips foreign browser drafts (Default's intake draft), does not leak
      // Default's pagesPreview, and tags profile metadata.
      const mixedBrowser = {
        [`c2c-reflection-intake-${defaultAttempt.id}`]: JSON.stringify({
          id: "req-default",
          familiarity: "new",
          spaceComplexity: "O(1)",
          timeComplexity: "O(n)",
        }),
        [`c2c-reflection-intake-${secondAttempt.id}`]: JSON.stringify({
          id: "req-second",
          familiarity: "revisit",
          spaceComplexity: "O(n)",
          timeComplexity: "O(n)",
        }),
        "c2c-problem-width": "42",
      };
      const snapRes = await postData(
        makeRequest("/api/data", {
          action: "snapshot",
          name: "Second Profile Snap",
          browser: mixedBrowser,
        }),
      );
      assert.equal(snapRes.status, 200);
      const { snapshot } = await snapRes.json();
      assert.deepEqual(snapshot.profile, { id: secondId, name: "C++ Prep" });
      assert.deepEqual(
        snapshot.practice.attempts.map((a: { id: string }) => a.id),
        [secondAttempt.id],
      );
      assert.deepEqual(
        snapshot.sandbox.attempts.map((a: { id: string }) => a.id),
        [secondSandboxAttempt.id],
      );
      assert.equal(snapshot.pagesPreview, null);
      assert.equal(
        snapshot.browser[`c2c-reflection-intake-${defaultAttempt.id}`],
        undefined,
      );
      assert.ok(snapshot.browser[`c2c-reflection-intake-${secondAttempt.id}`]);
      assert.equal(snapshot.browser["c2c-problem-width"], "42");
      assert.equal(snapshot.ratings, undefined);
      assert.equal(snapshot.practice.ratings?.practiceLanguage, "cpp");

      // Download filename includes profile slug.
      const downloadRes = await getData(
        makeRequest(`/api/data?id=${snapshot.id}&download=1`),
      );
      assert.equal(downloadRes.status, 200);
      assert.match(
        downloadRes.headers.get("content-disposition") ?? "",
        new RegExp(`cue2code-c-prep-${snapshot.id}\\.json`),
      );

      // Uploading a legacy duoleetcode-practice export is still accepted for backward compatibility.
      const legacyPracticeExport = { ...exportedLibrary, format: "duoleetcode-practice" };
      const legacyUploadRes = await postData(
        makeRequest("/api/data", {
          action: "upload",
          archive: legacyPracticeExport,
        }),
      );
      assert.equal(legacyUploadRes.status, 200);
      const legacyUploaded = await legacyUploadRes.json();
      assert.deepEqual(legacyUploaded.snapshot.profile, {
        id: secondId,
        name: "C++ Prep",
      });

      // Uploading C++ Prep's legacy JSON export creates a shelf entry tagged with C++ Prep's profile.
      const uploadRes = await postData(
        makeRequest("/api/data", {
          action: "upload",
          archive: exportedLibrary,
        }),
      );
      assert.equal(uploadRes.status, 200);
      const uploaded = await uploadRes.json();
      assert.deepEqual(uploaded.snapshot.profile, {
        id: secondId,
        name: "C++ Prep",
      });

      // Reset & restore on C++ Prep round-trips practiceLanguage without clobbering Default's settings.
      await setActiveProfileLanguage("java");
      const resetOp = {
        action: "reset",
        selection: selectEverything(snapshot),
        attemptMode: "whole",
        conflicts: "replace",
      };
      const resetPreviewRes = await postData(
        makeRequest("/api/data", {
          action: "preview",
          operation: resetOp,
          browser: mixedBrowser,
        }),
      );
      assert.equal(resetPreviewRes.status, 200);
      const resetPreview = (await resetPreviewRes.json()).preview;
      const resetApplyRes = await postData(
        makeRequest("/api/data", {
          action: "apply",
          operation: resetOp,
          browser: mixedBrowser,
          token: resetPreview.token,
          confirmation: "APPLY",
        }),
      );
      assert.equal(resetApplyRes.status, 200);
      assert.equal((await (await database()).list()).length, 0);

      // Resetting C++ Prep's settings must leave Default's defaultLanguage = "cpp" intact!
      assert.equal(readAgentSettings().defaultLanguage, "cpp");

      const restoreOp = {
        action: "restore",
        selection: selectEverything(snapshot),
        attemptMode: "whole",
        conflicts: "replace",
      };
      const restorePreview = (
        await (
          await postData(
            makeRequest("/api/data", {
              action: "preview",
              operation: restoreOp,
              sourceId: snapshot.id,
              browser: {},
            }),
          )
        ).json()
      ).preview;
      const restoreApplyRes = await postData(
        makeRequest("/api/data", {
          action: "apply",
          operation: restoreOp,
          sourceId: snapshot.id,
          browser: {},
          token: restorePreview.token,
          confirmation: "APPLY",
        }),
      );
      assert.equal(restoreApplyRes.status, 200);
      assert.equal(await (await database()).ratings.getPracticeLanguage(), "cpp");
      assert.equal((await (await database()).list())[0].id, secondAttempt.id);

      // Diagnostics export includes ONLY C++ Prep's traces and profile metadata.
      const secondTrace = await (await traces()).start({
        role: "evaluator",
        mode: "practice",
        model: "second-model",
      });
      await secondTrace.finish("succeeded");
      const diagExportRes = await getDiagnostics(
        makeRequest("/api/diagnostics?export=1"),
      );
      assert.equal(diagExportRes.status, 200);
      const diagExport = await diagExportRes.json();
      assert.deepEqual(diagExport.profile, { id: secondId, name: "C++ Prep" });
      assert.deepEqual(
        diagExport.runs.map((r: { id: string }) => r.id),
        [secondTrace.id],
      );

      // Snapshot shelf stays isolated between profiles: switching to Default cannot see C++ Prep's snapshot.
      await switchProfile(DEFAULT_PROFILE_ID);
      const defaultShelf = await (await getData(makeRequest("/api/data"))).json();
      assert.equal(
        defaultShelf.snapshots.some((s: { id: string }) => s.id === snapshot.id),
        false,
      );
      const crossProfileFetch = await getData(
        makeRequest(`/api/data?id=${snapshot.id}`),
      );
      assert.equal(crossProfileFetch.status, 400);

      // Even while Default is active, tools/recover-data.ts recovers an interrupted journal in C++ Prep.
      writeFileSync(operationJournal(secondId), JSON.stringify(snapshot));
      await switchProfile(secondId);
      await (await database()).db.exec("DELETE FROM events; DELETE FROM checkpoints; DELETE FROM attempts;");
      await switchProfile(DEFAULT_PROFILE_ID);
      await closeProfileStores(secondId);
      const recoverChild = spawnSync(
        process.execPath,
        ["node_modules/tsx/dist/cli.mjs", "tools/recover-data.ts"],
        {
          cwd: process.cwd(),
          encoding: "utf8",
          env: {
            ...process.env,
            C2C_DATA_DIR: root,
            C2C_DATABASE: "",
            C2C_SETTINGS_FILE: path.join(root, "agent-settings.json"),
            C2C_MODE: "practice",
          },
        },
      );
      assert.equal(recoverChild.status, 0, recoverChild.stderr);
      assert.equal(existsSync(operationJournal(secondId)), false);
      await switchProfile(secondId);
      assert.equal((await (await database()).list())[0].id, secondAttempt.id);
      // Default's defaultLanguage survived recovery of non-default profile.
      assert.equal(readAgentSettings().defaultLanguage, "cpp");

      // Deleting C++ Prep removes its profile directory & backups without harming Default's backup or export.
      await deleteProfile(secondId);
      assert.equal(existsSync(profileDir(secondId)), false);
      const afterDeleteLibStatus = await (
        await getLibrary(makeRequest("/api/library"))
      ).json();
      assert.equal(
        afterDeleteLibStatus.backup?.name,
        defaultBackupPayload.backup.name,
      );
      const defaultExportRes = await getLibrary(
        makeRequest("/api/library?kind=export"),
      );
      const defaultExport = await defaultExportRes.json();
      assert.deepEqual(defaultExport.profile, {
        id: DEFAULT_PROFILE_ID,
        name: "Default",
      });
      assert.deepEqual(
        defaultExport.attempts.map((a: { id: string }) => a.id),
        [defaultAttempt.id],
      );

      // Unit checks for browser scoping & cleanup helpers (mocked localStorage).
      const prevStorageDesc = Object.getOwnPropertyDescriptor(
        globalThis,
        "localStorage",
      );
      const plainStorage: Record<string, any> = {
        "c2c-problem-width": "38",
        [`c2c-reflection-intake-${secondAttempt.id}`]: '{"id":"1"}',
        [`c2c-reflection-intake-${defaultAttempt.id}`]: '{"id":"2"}',
        [`c2c-practice-open-attempt-${secondId}`]: secondAttempt.id,
        [`c2c-test-open-attempt-${secondId}`]: "sandbox-1",
        "c2c-open-attempt": defaultAttempt.id,
        getItem: (k: string) => plainStorage[k] ?? null,
        removeItem: (k: string) => {
          delete plainStorage[k];
        },
      };
      Object.defineProperty(globalThis, "localStorage", {
        configurable: true,
        writable: true,
        value: plainStorage,
      });
      try {
        assert.deepEqual(captureBrowserData([secondAttempt.id]), {
          "c2c-problem-width": "38",
          [`c2c-reflection-intake-${secondAttempt.id}`]: '{"id":"1"}',
        });
        assert.deepEqual(
          scopeBrowserDataToAttempts(
            plainStorage,
            new Set([defaultAttempt.id]),
          ),
          {
            "c2c-problem-width": "38",
            [`c2c-reflection-intake-${defaultAttempt.id}`]: '{"id":"2"}',
          },
        );
        assert.deepEqual(openAttemptKeysForProfile("default"), [
          "c2c-open-attempt",
          "c2c-test-open-attempt",
          "duo-open-attempt",
          "duo-test-open-attempt",
        ]);
        assert.deepEqual(openAttemptKeysForProfile(secondId), [
          `c2c-practice-open-attempt-${secondId}`,
          `c2c-test-open-attempt-${secondId}`,
          `duo-practice-open-attempt-${secondId}`,
          `duo-test-open-attempt-${secondId}`,
        ]);
        await clearProfileBrowserData(secondId, [secondAttempt.id]);
        assert.equal(
          plainStorage[`c2c-reflection-intake-${secondAttempt.id}`],
          undefined,
        );
        assert.equal(
          plainStorage[`c2c-practice-open-attempt-${secondId}`],
          undefined,
        );
        assert.equal(
          plainStorage[`c2c-test-open-attempt-${secondId}`],
          undefined,
        );
        assert.equal(
          plainStorage[`c2c-reflection-intake-${defaultAttempt.id}`],
          '{"id":"2"}',
        );
        assert.equal(plainStorage["c2c-open-attempt"], defaultAttempt.id);
        assert.equal(plainStorage["c2c-problem-width"], "38");
      } finally {
        if (prevStorageDesc) {
          Object.defineProperty(globalThis, "localStorage", prevStorageDesc);
        } else {
          Reflect.deleteProperty(globalThis, "localStorage");
        }
      }
    } finally {
      if (prevNodeTestContext === undefined) delete process.env.NODE_TEST_CONTEXT;
      else process.env.NODE_TEST_CONTEXT = prevNodeTestContext;
      if (prevTraceDb === undefined) delete process.env.C2C_TRACE_DATABASE;
      else process.env.C2C_TRACE_DATABASE = prevTraceDb;
    }
  });
});

test("all practice languages survive a reload and round-trip through rating snapshots", async () => {
  await withTempProfileEnv(async () => {
    const db = await database();
    for (const language of ALL_LANGUAGE_IDS) {
      await setActiveProfileLanguage(language);
      assert.equal(await db.ratings.hasPracticeLanguage(), true);
      assert.equal(await db.ratings.getPracticeLanguage(), language);
      const state = await getState(makeRequest("/api/state"));
      assert.equal((await state.json()).defaultLanguage, language);
      assert.equal((await db.ratings.exportSnapshot()).practiceLanguage, language);
    }
  });
});
