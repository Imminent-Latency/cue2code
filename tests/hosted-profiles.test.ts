import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { GET as getProfiles, POST as postProfiles } from "../app/api/profiles/route";
import { GET as getState } from "../app/api/state/route";
import {
  createLocalSqliteStorageProvider,
  withStorageProvider,
  type StorageProvider,
} from "../lib/db";
import { httpError } from "../lib/http";
import {
  withPlatformContext,
  type HostedPracticeProfile,
  type PracticeProfileHost,
} from "../lib/platform";
import { database } from "../lib/store";

function makeRequest(pathname: string, body?: unknown) {
  return new Request(`http://127.0.0.1:4318${pathname}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      host: "127.0.0.1:4318",
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

const sampleProblem = {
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
  topicTags: [{ name: "Array", slug: "array" }],
  acRate: 54,
};

const DEFAULT_ID = "profile-default";

/**
 * A host in the shape a hosted runtime provides: it keeps the list and the selection,
 * gives every profile its own databases, and binds one profile to each request.
 */
function fakeHost(root: string) {
  const providers = new Map<string, StorageProvider>();
  const provider = (id: string): StorageProvider => {
    let p = providers.get(id);
    if (!p) {
      p = {
        ...createLocalSqliteStorageProvider(
          (kind) => path.join(root, id, `${kind}.sqlite`),
          { scopeId: id },
        ),
        includeBundledLearnerData: false,
      };
      providers.set(id, p);
    }
    return p;
  };
  const records: HostedPracticeProfile[] = [
    { id: DEFAULT_ID, name: "Default", createdAt: 1, lastUsedAt: 1, isDefault: true },
  ];
  const state = {
    selected: DEFAULT_ID,
    opened: [] as string[],
    removed: [] as string[],
    failSeeding: false,
    unreadable: new Set<string>(),
  };
  const find = (id: string) => {
    const record = records.find((p) => p.id === id);
    if (!record) throw httpError("Profile not found.", 404);
    return record;
  };
  const host: PracticeProfileHost = {
    async list() {
      return records.map((p) => ({ ...p }));
    },
    async create(name) {
      const created = {
        id: `profile-${records.length + 1}`,
        name,
        createdAt: 2,
        lastUsedAt: 2,
        isDefault: false,
      };
      records.push(created);
      return { ...created };
    },
    async select(id) {
      find(id);
      state.selected = id;
    },
    async rename(id, name) {
      find(id).name = name;
    },
    async remove(id) {
      if (find(id).isDefault) throw httpError("The Default profile cannot be deleted.", 400);
      records.splice(records.findIndex((p) => p.id === id), 1);
      state.removed.push(id);
      if (state.selected === id) state.selected = DEFAULT_ID;
    },
    withProfile(id, fn) {
      find(id);
      state.opened.push(id);
      if (state.unreadable.has(id)) throw new Error("storage unavailable");
      if (state.failSeeding && id !== DEFAULT_ID) throw new Error("seed failed");
      return withStorageProvider(provider(id), fn);
    },
  };
  /** Run `fn` as a request bound to one profile. */
  const bound = <T>(id: string, fn: () => Promise<T>, withHost = true) =>
    withStorageProvider(provider(id), () =>
      withPlatformContext(
        {
          practiceProfileId: id,
          ...(withHost ? { practiceProfiles: host } : {}),
          capabilities: { localProfiles: false, localSnapshots: false },
          requestAuthorized() {},
        },
        fn,
      ),
    );
  const close = async () => {
    for (const [id, p] of providers) await p.closeScope?.(id);
  };
  return { host, records, state, bound, close };
}

async function withHost(fn: (h: ReturnType<typeof fakeHost>) => Promise<void>) {
  const root = mkdtempSync(path.join(os.tmpdir(), "c2c-hosted-profiles-"));
  const h = fakeHost(root);
  try {
    await fn(h);
  } finally {
    await h.close();
    rmSync(root, { recursive: true, force: true });
  }
}

const post = async (body: unknown) => {
  const response = await postProfiles(makeRequest("/api/profiles", body));
  return { response, data: await response.json() };
};

test("a runtime without local profiles and without a host keeps one fixed profile", async () => {
  await withHost(async ({ bound }) => {
    await bound(DEFAULT_ID, async () => {
      const list = await getProfiles(makeRequest("/api/profiles"));
      assert.equal(list.status, 501);
      const { response } = await post({ action: "create", name: "Second" });
      assert.equal(response.status, 501);
      const state = await (await getState(makeRequest("/api/state"))).json();
      assert.equal(state.profiles.managementAvailable, false);
      assert.equal(state.profiles.profiles.length, 1);
    }, false);
  });
});

test("a host that keeps profiles lets the account create, switch, rename and remove them", async () => {
  await withHost(async ({ bound, records, state }) => {
    let secondId = "";
    await bound(DEFAULT_ID, async () => {
      const store = await database();
      await store.ratings.upsertCatalogPage([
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
      await store.create(sampleProblem, 20 * 60_000, false, 1_000_000, "cpp");
      await store.ratings.setOnboarding({ welcomeDismissed: true });

      const list = await getProfiles(makeRequest("/api/profiles"));
      assert.equal(list.status, 200);
      const listed = await list.json();
      assert.equal(listed.managementAvailable, true);
      assert.deepEqual(listed.profiles.map((p: { id: string }) => p.id), [DEFAULT_ID]);
      assert.equal(listed.profiles[0].attemptCount, 1);

      const { response, data } = await post({ action: "create", name: "  Interview prep " });
      assert.equal(response.status, 200);
      assert.equal(data.reloadRequired, true);
      secondId = data.createdProfileId;
      // The response names the profile the page continues in, so its next requests run there.
      assert.equal(response.headers.get("x-c2c-data-generation"), secondId);
      assert.equal(data.activeProfileId, secondId);
      assert.equal(state.selected, secondId);
      const created = data.profiles.find((p: { id: string }) => p.id === secondId);
      assert.equal(created.name, "Interview prep");
      assert.equal(created.isDefault, false);
      assert.equal(created.isActive, true);
      // A new profile starts without learning history.
      assert.equal(created.attemptCount, 0);
      assert.equal(created.onboardingComplete, false);
      const first = data.profiles.find((p: { id: string }) => p.id === DEFAULT_ID);
      assert.equal(first.attemptCount, 1);
      assert.equal(first.isActive, false);
    });

    await bound(secondId, async () => {
      const store = await database();
      // The problem catalog came across; attempts did not.
      assert.equal(await store.ratings.catalogCount(), 1);
      assert.equal((await store.history()).length, 0);

      const page = await getState(makeRequest("/api/state"));
      assert.equal(page.headers.get("x-c2c-data-generation"), secondId);
      const profiles = (await page.json()).profiles;
      assert.equal(profiles.activeProfileId, secondId);
      assert.equal(profiles.profiles.length, 2);

      const renamed = await post({ action: "rename", profileId: secondId, name: "Systems" });
      assert.equal(renamed.response.status, 200);
      assert.equal(renamed.data.activeProfileId, secondId);
      // Renaming does not move the page.
      assert.equal(renamed.response.headers.get("x-c2c-data-generation"), secondId);
      assert.equal(records.find((p) => p.id === secondId)?.name, "Systems");

      const switched = await post({ action: "switch", profileId: DEFAULT_ID });
      assert.equal(switched.response.status, 200);
      assert.equal(switched.data.reloadRequired, true);
      assert.equal(switched.data.activeProfileId, DEFAULT_ID);
      assert.equal(switched.response.headers.get("x-c2c-data-generation"), DEFAULT_ID);
      assert.equal(state.selected, DEFAULT_ID);

      // A refused change leaves the page where it is.
      const unknown = await post({ action: "switch", profileId: "profile-nope" });
      assert.equal(unknown.response.status, 404);
      assert.equal(unknown.response.headers.get("x-c2c-data-generation"), secondId);
      assert.equal(state.selected, DEFAULT_ID);

      const keepDefault = await post({ action: "delete", profileId: DEFAULT_ID });
      assert.equal(keepDefault.response.status, 400);
      assert.match(keepDefault.data.error, /Default profile cannot be deleted/);
      assert.deepEqual(state.removed, []);

      // Removing the profile this request is bound to must not read its store again.
      state.opened.length = 0;
      const removed = await post({ action: "delete", profileId: secondId });
      assert.equal(removed.response.status, 200);
      assert.equal(removed.data.reloadRequired, true);
      assert.deepEqual(state.removed, [secondId]);
      assert.equal(removed.data.activeProfileId, DEFAULT_ID);
      assert.equal(removed.response.headers.get("x-c2c-data-generation"), DEFAULT_ID);
      assert.deepEqual(removed.data.profiles.map((p: { id: string }) => p.id), [DEFAULT_ID]);
      assert.deepEqual(state.opened, [DEFAULT_ID]);
    });
  });
});

test("a profile that cannot be seeded is removed again and the selection stays", async () => {
  await withHost(async ({ bound, records, state }) => {
    await bound(DEFAULT_ID, async () => {
      await database();
      state.failSeeding = true;
      const { response, data } = await post({ action: "create", name: "Second" });
      assert.equal(response.status, 400);
      assert.equal(data.error, "seed failed");
      assert.deepEqual(records.map((p) => p.id), [DEFAULT_ID]);
      assert.equal(state.removed.length, 1);
      assert.equal(state.selected, DEFAULT_ID);
    });
  });
});

test("one unreadable profile does not hide the others", async () => {
  await withHost(async ({ bound, state }) => {
    await bound(DEFAULT_ID, async () => {
      await database();
      const { data } = await post({ action: "create", name: "Second" });
      state.unreadable.add(data.createdProfileId);
      const page = await getState(makeRequest("/api/state"));
      assert.equal(page.status, 200);
      const profiles = (await page.json()).profiles;
      assert.equal(profiles.profiles.length, 2);
      const second = profiles.profiles.find((p: { id: string }) => p.id === data.createdProfileId);
      assert.equal(second.attemptCount, 0);
      assert.equal(second.onboardingComplete, false);
      assert.equal(profiles.activeProfileId, DEFAULT_ID);
    });
  });
});
