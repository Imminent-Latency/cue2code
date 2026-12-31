import "fake-indexeddb/auto";
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  createAnnotationAnchor,
  findReplacementElement,
  formatAnnotationsForAgent,
  pageKey,
  restoreAnnotationAnchor,
  saveAnnotationAnchor,
  type SavedAnnotationAnchor,
} from "@cue2code/page-tools";
import { initBackground } from "../packages/page-tools-extension/src/background";
import type {
  ChromeApi,
  ChromeStorageChanges,
} from "../packages/page-tools-extension/src/chrome-types";
import { CommentSync } from "../packages/page-tools-extension/src/comment-sync";
import { EXTENSION_ID } from "../packages/page-tools-extension/src/manifest-data.mjs";
import type { BgRequest, BgResponse } from "../packages/page-tools-extension/src/protocol";
import {
  needsSending,
  siteOrigin,
  type PageCommentsResult,
  type SavedAnnotation,
  type SavedComment,
} from "../packages/page-tools-extension/src/saved-comments";
import type { PageMarksResult } from "../packages/page-tools-extension/src/saved-marks";
import type { SelectionShot } from "../packages/page-tools-extension/src/selection-shots";
import {
  StateStore,
  SENT_PICTURE_TTL_MS,
  type SavedSiteSummary,
} from "../packages/page-tools-extension/src/state-store";
import { settle, trackWork, tracked } from "./page-tools-work";

const SITE_A = "http://localhost:3000";
const SITE_B = "http://localhost:4000";
/** At least as long as an edit waits before it is saved. */
const SAVE_DELAY_MS = 300;

let databases = 0;

/** A background worker with its own database, reachable as any page or as Settings. */
function startBackground() {
  const local: Record<string, unknown> = {};
  const storageListeners = new Set<(c: ChromeStorageChanges, area: string) => void>();
  let onMessage:
    | Parameters<ChromeApi["runtime"]["onMessage"]["addListener"]>[0]
    | undefined;
  const chrome = {
    runtime: {
      id: EXTENSION_ID,
      onMessage: { addListener: (cb: typeof onMessage) => (onMessage = cb) },
      onConnect: { addListener: () => {} },
    },
    action: { onClicked: { addListener: () => {} } },
    tabs: {},
    scripting: {},
    storage: {
      local: tracked("storage", {
        get: async (keys: string[]) => Object.fromEntries(keys.map((k) => [k, local[k]])),
        set: async (items: Record<string, unknown>) => {
          const changes: ChromeStorageChanges = {};
          for (const [key, newValue] of Object.entries(items)) {
            changes[key] = { oldValue: local[key], newValue };
            local[key] = newValue;
          }
          for (const listener of storageListeners) listener(changes, "local");
        },
      }),
    },
  } as unknown as ChromeApi;
  const store = tracked("store", new StateStore(`comments-test-${++databases}`));
  initBackground(chrome, store);

  const sendFrom = (sender: { url: string; tab?: { id: number; incognito?: boolean } }) =>
    async <T>(req: BgRequest): Promise<T> => {
      const res = await new Promise<BgResponse>((resolve) => {
        // Chrome copies messages, so later changes to an object must not leak through.
        onMessage?.(structuredClone(req), sender, (r) => resolve(r as BgResponse));
      });
      if (!res.ok) throw new Error(res.error);
      return res.data as T;
    };
  return {
    store,
    storageListeners,
    fromPage: (url: string, incognito = false) =>
      sendFrom({ url, tab: { id: 1, incognito } }),
    fromSettings: sendFrom({ url: `chrome-extension://${EXTENSION_ID}/options.html` }),
    fromExtensionPage: (page: string) =>
      sendFrom({ url: `chrome-extension://${EXTENSION_ID}/${page}`, tab: { id: 1 } }),
  };
}

function comment(id: string, text: string, url: string, at = 1): SavedAnnotation {
  return {
    id,
    number: 1,
    point: { clientX: 1, clientY: 1, pageX: 1, pageY: 1, xPct: 1, yPct: 1 },
    url,
    comment: text,
    createdAt: at,
    updatedAt: at,
  };
}

const PICTURE = { shotId: "shot-1", dataUrl: "data:image/jpeg;base64,AAAA" };

function saveRequest(
  annotation: SavedAnnotation,
  extra: Partial<Extract<BgRequest, { type: "save_comment" }>> = {},
): BgRequest {
  return {
    type: "save_comment",
    client: "test",
    folder: "",
    comment: { annotation, page: pageKey(annotation.url) },
    ...extra,
  };
}

const listPage = (send: <T>(req: BgRequest) => Promise<T>, page: string) =>
  send<PageCommentsResult>({ type: "get_page_comments", page });

test("only the settings page has settings rights, not the text box page that sites can load", async () => {
  const bg = startBackground();
  await bg.fromSettings({ type: "get_saved_sites" });
  await bg.fromExtensionPage("options.html#agents")({ type: "get_saved_sites" });
  for (const page of ["field.html", "field.html#options.html", "field.html?/options.html"]) {
    const send = bg.fromExtensionPage(page);
    await assert.rejects(send({ type: "get_saved_sites" }), /Extension Settings/, page);
    await assert.rejects(
      send({ type: "save_ui_prefs", prefs: { layout: "sidebar" } }),
      /Extension Settings/,
      page,
    );
  }
});

test("comments belong to the site Chrome reports, and to one project folder", async () => {
  const bg = startBackground();
  const a = bg.fromPage(`${SITE_A}/x`);
  const b = bg.fromPage(`${SITE_B}/x`);
  await a(saveRequest(comment("a1", "from A", `${SITE_A}/x`), { picture: PICTURE }));

  // Site B cannot read, change, mark or delete it, even knowing its id.
  assert.deepEqual((await listPage(b, "/x")).comments, []);
  await assert.rejects(b(saveRequest(comment("a1", "stolen", `${SITE_B}/x`, 9))), /another site/);
  await b({ type: "delete_comments", client: "b", ids: ["a1"] });
  await b({
    type: "mark_comments_sent",
    client: "b",
    marks: [{ id: "a1", mark: { at: 1, to: "x", updatedAt: 1 } }],
  });
  const [mine] = (await listPage(a, "/x")).comments;
  assert.equal(mine?.annotation.comment, "from A");
  assert.equal(mine?.sent, undefined);
  assert.deepEqual(mine?.picture, PICTURE);

  // The first folder adopts what was written before it was set.
  await a({ type: "set_origin_workspace", origin: SITE_A, cwd: "/work/one" });
  assert.equal((await listPage(a, "/x")).comments.length, 1);
  // A tab that had not noticed yet still saves into that project.
  await a(saveRequest(comment("a2", "late", `${SITE_A}/x`, 2)));
  assert.equal((await listPage(a, "/x")).comments.length, 2);

  // Another project on the same address starts empty; switching back shows the first again.
  await a({ type: "set_origin_workspace", origin: SITE_A, cwd: "/work/two" });
  assert.deepEqual((await listPage(a, "/x")).comments, []);
  await a(saveRequest(comment("a1", "edited in an old tab", `${SITE_A}/x`, 5), { folder: "/work/two" }));
  assert.deepEqual((await listPage(a, "/x")).comments, [], "an edit does not move a comment");
  await a({ type: "set_origin_workspace", origin: SITE_A, cwd: "/work/one" });
  assert.deepEqual(
    new Set((await listPage(a, "/x")).comments.map((c) => c.annotation.comment)),
    new Set(["edited in an old tab", "late"]),
  );
});

test("local comments are shared only within a file's directory", async () => {
  const bg = startBackground();
  const url = "file:///work/local%20site/index.html";
  const origin = siteOrigin(url);
  assert.ok(origin);
  const a = bg.fromPage(url);
  await a(saveRequest(comment("local", "from this project", url)));
  await a({ type: "set_origin_workspace", origin, cwd: "/work/local site" });

  const same = bg.fromPage("file:///work/%6Cocal%20site/help.html");
  assert.equal((await listPage(same, "/work/local%20site/help.html")).otherPages, 1);
  for (const other of [
    "file:///work/local%20site-other/index.html",
    "file:///work/local%20site/vendor/index.html",
  ]) {
    assert.deepEqual(await listPage(bg.fromPage(other), pageKey(url)), {
      persistent: true, folder: "", comments: [], otherPages: 0,
    });
  }
});

test("a root file does not see comments or regions saved under the old global file key", async () => {
  const bg = startBackground();
  const url = "file:///index.html";
  const page = pageKey(url);
  const oldSite = { origin: "file://", folder: "" };
  await bg.store.save({ site: oldSite, comment: { annotation: comment("legacy", "old", url), page } });
  await bg.store.saveMark(oldSite, page, {
    id: "old-region",
    kind: "region",
    createdAt: 1,
    anchor: { origin: { x: 0, y: 0 } },
    data: {
      id: "old-region",
      number: 1,
      url,
      rect: { x: 0, y: 0, width: 10, height: 10 },
      components: [],
      createdAt: 1,
    },
  });

  const send = bg.fromPage(url);
  assert.deepEqual((await listPage(send, page)).comments, []);
  assert.deepEqual((await send<PageMarksResult>({ type: "get_page_marks", page })).marks, []);
});

test("incognito pages store nothing, and only Settings can list or clear sites", async () => {
  const bg = startBackground();
  const page = bg.fromPage(`${SITE_A}/x`);
  const hidden = bg.fromPage(`${SITE_A}/x`, true);
  await hidden(saveRequest(comment("i1", "secret", `${SITE_A}/x`)));
  assert.equal((await listPage(hidden, "/x")).persistent, false);
  assert.deepEqual((await listPage(page, "/x")).comments, []);

  await assert.rejects(page({ type: "get_saved_sites" }), /Settings/);
  await assert.rejects(page({ type: "clear_saved" }), /Settings/);

  await page(saveRequest(comment("a1", "one", `${SITE_A}/x`), { picture: PICTURE }));
  await bg.fromPage(`${SITE_B}/`)(saveRequest(comment("b1", "two", `${SITE_B}/`)));
  const sites = await bg.fromSettings<SavedSiteSummary[]>({ type: "get_saved_sites" });
  assert.deepEqual(sites, [
    {
      origin: SITE_A,
      folder: "",
      comments: 1,
      pictureBytes: PICTURE.dataUrl.length,
      chats: 0,
      marks: 0,
    },
    { origin: SITE_B, folder: "", comments: 1, pictureBytes: 0, chats: 0, marks: 0 },
  ]);
  const left = await bg.fromSettings<SavedSiteSummary[]>({
    type: "clear_saved",
    site: { origin: SITE_A, folder: "" },
  });
  assert.deepEqual(left.map((s) => s.origin), [SITE_B]);
  assert.deepEqual(await bg.fromSettings({ type: "clear_saved" }), []);
});

test("comments saved before chats existed survive the database upgrade", async () => {
  const site = { origin: SITE_A, folder: "/work/a" };
  const annotation = comment("c1", "kept", `${SITE_A}/`);
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("comments-test-v1", 1);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("comments", { keyPath: "id" }).createIndex("site", [
        "origin",
        "folder",
      ]);
      db.createObjectStore("pictures", { keyPath: "commentId" }).createIndex("sentAt", "sentAt");
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction(["comments", "pictures"], "readwrite");
      tx.objectStore("comments").put({
        ...site,
        id: "c1",
        page: "/",
        pictureId: PICTURE.shotId,
        annotation,
      });
      tx.objectStore("pictures").put({ commentId: "c1", ...PICTURE });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });

  const store = new StateStore("comments-test-v1");
  const { comments } = await store.listPage(site, "/");
  assert.deepEqual(comments, [{ annotation, page: "/", picture: PICTURE }]);
  assert.deepEqual(await store.listChats(site), []);
});

test("versions saved before they had names become a line of refinements", async () => {
  const site = { origin: SITE_A, folder: "/work/a" };
  const chat = { id: "chat", ...site, name: "n", targetId: "t", agentName: "omp", cwd: "/work/a" };
  const copy = {
    root: "/work/a",
    path: "/work/a.page-tools/n",
    cwd: "/work/a.page-tools/n",
    branch: "page-tools/n",
    base: "base",
    versions: [
      { commit: "one", files: 1, at: 1 },
      { commit: "two", files: 1, at: 2 },
    ],
  };
  await new Promise<void>((resolve, reject) => {
    const request = indexedDB.open("comments-test-v2", 2);
    request.onerror = () => reject(request.error);
    request.onupgradeneeded = () => {
      const db = request.result;
      for (const [name, keyPath] of [
        ["comments", "id"],
        ["pictures", "commentId"],
        ["chats", "id"],
        ["conversations", "chatId"],
      ] as const) {
        db.createObjectStore(name, { keyPath }).createIndex(
          name === "pictures" ? "sentAt" : "site",
          name === "pictures" ? "sentAt" : ["origin", "folder"],
        );
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction("chats", "readwrite");
      tx.objectStore("chats").put({ ...chat, createdAt: 1, updatedAt: 1, copy });
      tx.objectStore("chats").put({ ...chat, id: "plain", createdAt: 1, updatedAt: 1 });
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
    };
  });
  const chats = await new StateStore("comments-test-v2").listChats(site);
  const upgraded = chats.find(({ id }) => id === "chat")?.copy;
  assert.deepEqual(
    upgraded?.versions.map((v) => [v.commit, v.parent, v.label]),
    [
      ["one", null, "A"],
      ["two", "one", "A2"],
    ],
  );
  assert.equal(upgraded?.at, "two");
  assert.equal(chats.find(({ id }) => id === "plain")?.copy, undefined);
});

test("a late answer never replaces a newer sent mark or expires a newer picture", async () => {
  const { store } = startBackground();
  const site = { origin: SITE_A, folder: "" };
  await store.save({
    site,
    comment: { annotation: comment("c", "text", `${SITE_A}/x`), page: "/x" },
    picture: PICTURE,
  });
  const mark = { at: 10, to: "second", updatedAt: 1, shotId: "older-picture" };
  await store.markSent(SITE_A, [{ id: "c", mark }]);
  await store.markSent(SITE_A, [{ id: "c", mark: { ...mark, at: 5, to: "first" } }]);
  await store.pruneSentPictures(mark.at + SENT_PICTURE_TTL_MS * 2);
  const [saved] = (await store.listPage(site, "/x")).comments;
  assert.equal(saved?.sent?.to, "second");
  assert.ok(saved?.picture, "the agent never got this picture");
});

test("sent pictures expire after 30 days unless the comment changed", async () => {
  const { store } = startBackground();
  const site = { origin: SITE_A, folder: "" };
  const now = SENT_PICTURE_TTL_MS * 2;
  for (const id of ["kept", "edited", "unsent"]) {
    await store.save({
      site,
      comment: { annotation: comment(id, id, `${SITE_A}/x`), page: "/x" },
      picture: PICTURE,
    });
  }
  const mark = { at: 1000, to: "omp", updatedAt: 1, shotId: PICTURE.shotId };
  await store.markSent(SITE_A, [
    { id: "kept", mark },
    { id: "edited", mark },
  ]);
  await store.save({
    site,
    comment: { annotation: comment("edited", "edited more", `${SITE_A}/x`, 7), page: "/x" },
  });

  await store.pruneSentPictures(mark.at + SENT_PICTURE_TTL_MS - 1);
  let { comments } = await store.listPage(site, "/x");
  assert.equal(comments.filter((c) => c.picture).length, 3);

  await store.pruneSentPictures(now);
  ({ comments } = await store.listPage(site, "/x"));
  assert.deepEqual(
    Object.fromEntries(comments.map((c) => [c.annotation.id, Boolean(c.picture)])),
    { kept: false, edited: true, unsent: true },
  );
  const kept = comments.find((c) => c.annotation.id === "kept");
  assert.equal(needsSending(kept!.annotation, kept!.sent, undefined), false);
});

/** One tab with the tools open, backed by the real sync and background code. */
function openTab(
  bg: ReturnType<typeof startBackground>,
  startUrl: string,
  incognito = false,
) {
  let url = startUrl;
  let state = { phase: "workspace", annotations: [] as SavedAnnotation[] };
  let shots: Record<string, SelectionShot> = {};
  const listeners = new Set<() => void>();
  const anchors = new Map<string, SavedAnnotationAnchor>();
  const failures = { next: 0 };
  const set = (patch: Partial<typeof state>) => {
    state = { ...state, ...patch };
    for (const listener of listeners) listener();
  };
  const sync = new CommentSync(
    {
      getState: () => state,
      subscribe: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      getSavedAnchor: (id) => anchors.get(id),
      restoreAnnotations: (items) => {
        for (const { annotation, anchor } of items) {
          if (anchor) anchors.set(annotation.id, anchor);
        }
        set({ annotations: items.map((item) => item.annotation) });
      },
    },
    {
      get: () => shots,
      restore: (next) => {
        for (const [id, shot] of Object.entries(next)) {
          if (shot) shots = { ...shots, [id]: shot };
          else delete shots[id];
        }
      },
    },
    () => url,
    (req) => {
      if (failures.next > 0) {
        failures.next -= 1;
        return Promise.reject(new Error("Extension context invalidated."));
      }
      return trackWork(req.type, bg.fromPage(url, incognito)(req));
    },
  );
  bg.storageListeners.add(sync.handleStorageChange);
  return {
    sync,
    failures,
    texts: () => state.annotations.map((a) => a.comment),
    write: (id: string, text: string, at: number) =>
      set({
        annotations: state.annotations.some((a) => a.id === id)
          ? state.annotations.map((a) =>
              a.id === id ? { ...a, comment: text, updatedAt: at } : a,
            )
          : [...state.annotations, comment(id, text, url, at)],
      }),
    remove: (id: string) =>
      set({ annotations: state.annotations.filter((a) => a.id !== id) }),
    picture: (id: string, shot: SelectionShot) => {
      shots = { ...shots, [id]: shot };
      sync.update();
    },
    shot: (id: string) => shots[id],
    goTo: (next: string) => {
      url = next;
      sync.handleUrlChange();
    },
    /** What closing the tools or refreshing does: the controller empties first. */
    close: () => {
      set({ phase: "idle", annotations: [] });
      sync.dispose();
      bg.storageListeners.delete(sync.handleStorageChange);
    },
  };
}

test("closing right after typing keeps the comment and its picture", async () => {
  const bg = startBackground();
  const first = openTab(bg, `${SITE_A}/estimates/1`);
  await first.sync.start();
  first.write("c1", "", 1);
  first.write("c1", "Fix the header", 2);
  first.picture("c1", { id: "s1", status: "ready", dataUrl: PICTURE.dataUrl });
  first.close();
  await settle();

  const second = openTab(bg, `${SITE_A}/estimates/1`);
  await second.sync.start();
  assert.deepEqual(second.texts(), ["Fix the header"]);
  assert.equal(second.shot("c1")?.id, "s1");
  assert.equal(second.sync.isSaved("c1"), true, "a restored pin is not pictured again");

  // A failed retake must not drop the stored picture; removing it must.
  second.picture("c1", { id: "s2", status: "failed", reason: "hidden" });
  second.remove("c1");
  await settle();
  const third = openTab(bg, `${SITE_A}/estimates/1`);
  await third.sync.start();
  assert.deepEqual(third.texts(), [], "deleting is saved too");
  second.close();
  third.close();
});

test("page changes, other tabs and folder switches each show the right comments", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bg = startBackground();
  const tab = openTab(bg, `${SITE_A}/one`);
  await tab.sync.start();
  tab.write("p1", "on page one", 1);

  tab.goTo(`${SITE_A}/one#section`);
  assert.deepEqual(tab.texts(), ["on page one"], "an in-page link is the same page");
  tab.goTo(`${SITE_A}/two`);
  assert.deepEqual(tab.texts(), [], "the old page's comments leave at once");
  await settle();
  assert.equal(tab.sync.getStatus().otherPages, 1);
  tab.write("p2", "on page two", 2);

  const other = openTab(bg, `${SITE_A}/two`);
  await other.sync.start();
  t.mock.timers.tick(SAVE_DELAY_MS);
  await settle();
  assert.deepEqual(other.texts(), ["on page two"], "an open tab picks up the change");
  other.write("p2", "edited elsewhere", 3);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await settle();
  assert.deepEqual(tab.texts(), ["edited elsewhere"]);
  assert.deepEqual(
    (await tab.sync.loadUnsentElsewhere()).map((c: SavedComment) => c.annotation.comment),
    ["on page one"],
  );

  await bg.fromSettings({ type: "set_origin_workspace", origin: SITE_A, cwd: "/work/one" });
  await settle();
  assert.deepEqual(tab.texts(), ["edited elsewhere"]);
  await bg.fromSettings({ type: "set_origin_workspace", origin: SITE_A, cwd: "/work/two" });
  await settle();
  assert.deepEqual(tab.texts(), [], "another project's comments are not shown");
  tab.goTo(`${SITE_A}/one`);
  await settle();
  assert.deepEqual(tab.texts(), []);
  assert.equal(tab.sync.getStatus().otherPages, 0);

  await bg.fromSettings({ type: "set_origin_workspace", origin: SITE_A, cwd: "/work/one" });
  await settle();
  assert.deepEqual(tab.texts(), ["on page one"]);
  tab.close();
  other.close();
});

test("comments and the agent's folder always change together", async () => {
  const bg = startBackground();
  const mapFolder = (cwd: string) =>
    bg.fromSettings({ type: "set_origin_workspace", origin: SITE_A, cwd });
  await mapFolder("/work/a");

  for (const incognito of [false, true]) {
    const tab = openTab(bg, `${SITE_A}/${incognito}`, incognito);
    assert.equal(tab.sync.getStatus().loading, true, "nothing can be sent before loading");
    await tab.sync.start();
    const seen: string[] = [];
    const record = () => {
      const { folder, loading } = tab.sync.getStatus();
      if (!loading) seen.push(`${folder}: ${tab.texts().join()}`);
    };
    tab.write("for-a", "for project a", 1);
    const stop = tab.sync.subscribe(record);

    await mapFolder("/work/b");
    await settle();
    assert.deepEqual(tab.texts(), []);
    assert.equal(tab.sync.getStatus().folder, "/work/b");
    tab.write("for-b", "for project b", 2);

    await mapFolder("/work/a");
    await settle();
    assert.deepEqual(tab.texts(), ["for project a"]);
    record();
    for (const entry of seen) {
      assert.doesNotMatch(entry, /\/work\/a: .*project b|\/work\/b: .*project a/);
    }
    stop();
    tab.close();
    await settle();
  }
});

test("sent marks survive a reload, and an edit makes the comment unsent again", async () => {
  const bg = startBackground();
  const tab = openTab(bg, `${SITE_A}/x`);
  await tab.sync.start();
  tab.write("c1", "first", 1);
  tab.sync.mark([{ id: "c1", mark: { at: 5, to: "omp", updatedAt: 1 } }]);
  tab.close();
  await settle();

  const again = openTab(bg, `${SITE_A}/x`);
  await again.sync.start();
  const { sent } = again.sync.getStatus();
  assert.equal(sent.c1?.to, "omp");
  assert.equal(needsSending(comment("c1", "first", SITE_A, 1), sent.c1, undefined), false);
  assert.equal(needsSending(comment("c1", "changed", SITE_A, 2), sent.c1, undefined), true);
  assert.equal(needsSending(comment("c1", "first", SITE_A, 1), sent.c1, "retaken"), true);
  again.close();
});

test("a comment written before the page's own were read stays on its page", async () => {
  const bg = startBackground();
  const site = { origin: SITE_A, folder: "" };
  const texts = async (page: string) =>
    (await bg.store.listPage(site, page)).comments.map((c) => c.annotation.comment);

  const left = openTab(bg, `${SITE_A}/early`);
  void left.sync.start();
  left.write("c1", "typed early", 1);
  left.goTo(`${SITE_A}/next`);
  await settle();
  assert.deepEqual(left.texts(), []);
  const closed = openTab(bg, `${SITE_A}/early`);
  void closed.sync.start();
  closed.write("c2", "typed and closed", 2);
  closed.close();
  await settle();
  assert.deepEqual(await texts("/early"), ["typed early", "typed and closed"]);
  assert.deepEqual(await texts("/next"), []);
});

test("an edit that could not be saved is still there after visiting another page", async () => {
  const bg = startBackground();
  const tab = openTab(bg, `${SITE_A}/one`);
  await tab.sync.start();
  tab.failures.next = 1;
  tab.write("c1", "not saved yet", 1);
  tab.goTo(`${SITE_A}/two`);
  await settle();
  tab.goTo(`${SITE_A}/one`);
  await settle();
  assert.deepEqual(tab.texts(), ["not saved yet"]);
  tab.sync.flush();
  await settle();
  const { comments } = await bg.store.listPage({ origin: SITE_A, folder: "" }, "/one");
  assert.equal(comments.length, 1);
});

test("incognito keeps comments and their pictures in the tab, and saves no agents", async () => {
  const bg = startBackground();
  const tab = openTab(bg, `${SITE_A}/one`, true);
  await tab.sync.start();
  tab.write("c1", "private", 1);
  tab.picture("c1", { id: "shot", status: "ready", dataUrl: "data:x" });
  tab.goTo(`${SITE_A}/two`);
  tab.picture("c1", { id: "gone", status: "pending" });
  await settle();
  tab.goTo(`${SITE_A}/one`);
  await settle();
  assert.deepEqual(tab.texts(), ["private"]);
  assert.equal(tab.shot("c1")?.id, "shot");
  const target = { id: "a2a:1", protocol: "a2a", name: "n", url: "http://x", rpcUrl: "http://x" };
  await assert.rejects(
    bg.fromPage(`${SITE_A}/`, true)({ type: "add_a2a_target", target } as BgRequest),
    /save nothing/,
  );
});

test("a slow read never brings back what was deleted or edited meanwhile", async () => {
  const bg = startBackground();
  const url = `${SITE_A}/slow`;
  const tab = openTab(bg, url);
  await tab.sync.start();
  tab.write("gone", "delete me", 1);
  tab.write("edited", "old text", 1);
  tab.sync.flush();
  await settle();

  // Another tab's change makes this one read again, while the user keeps working here.
  tab.sync.handleStorageChange(
    { pt_ext_comments_changed_v1: { newValue: { origin: SITE_A, by: "other", nonce: "n" } } },
    "local",
  );
  tab.remove("gone");
  tab.write("edited", "new text", 2);
  tab.sync.flush();
  await settle();
  assert.deepEqual(tab.texts(), ["new text"]);
  const { comments } = await bg.store.listPage({ origin: SITE_A, folder: "" }, "/slow");
  assert.deepEqual(comments.map((c) => c.annotation.comment), ["new text"]);
});

test("a failed save is reported and saved with the next edit", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const bg = startBackground();
  const tab = openTab(bg, `${SITE_A}/x`);
  await tab.sync.start();
  tab.write("c1", "draft", 1);
  tab.failures.next = 1;
  t.mock.timers.tick(SAVE_DELAY_MS);
  await settle();
  assert.match(tab.sync.getStatus().notice ?? "", /Refresh this tab/);
  tab.write("c1", "draft two", 2);
  t.mock.timers.tick(SAVE_DELAY_MS);
  await settle();
  assert.equal(tab.sync.getStatus().notice, undefined);
  const { comments } = await listPage(bg.fromPage(`${SITE_A}/x`), "/x");
  assert.deepEqual(comments.map((c) => c.annotation.comment), ["draft two"]);
  tab.close();
});

test("a restored pin with look-alikes needs its selector to match", () => {
  const nodes: unknown[] = [];
  const ownerDocument = { getElementsByTagName: () => nodes };
  const button = (matches: boolean) => {
    const el = {
      tagName: "BUTTON",
      childElementCount: 0,
      textContent: "Looks right",
      parentElement: null,
      ownerDocument,
      matches: () => matches,
    } as unknown as Element;
    nodes.push(el);
    return el;
  };
  const doc = ownerDocument as unknown as Document;
  const pinned = button(true);
  const lone = restoreAnnotationAnchor(
    saveAnnotationAnchor(createAnnotationAnchor(pinned, 0.5, 0.5)),
  );
  assert.equal(findReplacementElement(lone, "#x", doc), pinned);

  const twin = button(false);
  const ambiguous = restoreAnnotationAnchor(
    structuredClone(saveAnnotationAnchor(createAnnotationAnchor(pinned, 0.5, 0.5))),
  );
  assert.equal(findReplacementElement(ambiguous, "#x", doc), pinned);
  nodes.splice(0, 2, twin);
  assert.equal(findReplacementElement(ambiguous, "#x", doc), undefined);
});

test("agents are told which page a comment from elsewhere belongs to", () => {
  assert.equal(pageKey(`${SITE_A}/a?b=1#part`), "/a?b=1");
  assert.equal(pageKey(`${SITE_A}/#/settings`), "/#/settings");
  // Without a slash, only an element of that name makes it a link to a section.
  const isSection = (name: string) => name === "archive";
  for (const [hash, page] of [
    ["#archive", "/ds"],
    ["#", "/ds"],
    ["#tokens", "/ds#tokens"],
    ["#component/Button", "/ds#component/Button"],
    ["#!archive", "/ds#!archive"],
  ]) {
    assert.equal(pageKey(`${SITE_A}/ds${hash}`, isSection), page);
  }
  const markdown = formatAnnotationsForAgent({
    url: `${SITE_A}/here#top`,
    annotations: [
      comment("1", "local", `${SITE_A}/here`),
      comment("2", "remote", `${SITE_A}/there`),
    ],
  });
  assert.equal(markdown.match(/- Page: /g)?.length, 1);
  assert.match(markdown, /remote\n {3}- Page: http:\/\/localhost:3000\/there/);
});
