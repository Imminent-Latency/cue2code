import type { AttemptStore } from "./store";
import type { CatalogQuestionInput } from "./rating-store";
import { CatalogSyncManager, type CatalogSyncState } from "./skill-ratings";

export async function getCatalogSyncStatus(
  db: AttemptStore,
  now = Date.now(),
): Promise<
  CatalogSyncState & {
    catalogCount: number;
    needsRefresh: boolean;
  }
> {
  const saved = await db.ratings.getCatalogSyncState();
  const mgr = new CatalogSyncManager(saved);
  return {
    ...mgr.toJSON(),
    catalogCount: await db.ratings.catalogCount(),
    needsRefresh: mgr.needsRefresh(now),
  };
}

export async function ingestCatalogSyncPage(
  db: AttemptStore,
  page: { skip: number; totalNum: number; questions: CatalogQuestionInput[] },
  now = Date.now(),
) {
  return db.transaction(async () => {
    const saved = await db.ratings.getCatalogSyncState();
    const mgr = new CatalogSyncManager(saved);
    const upserted = await db.ratings.upsertCatalogPage(page.questions, now);
    const res = mgr.applyPage(
      { totalNum: page.totalNum, count: page.questions.length, skip: page.skip },
      now,
    );
    const state = await db.ratings.saveCatalogSyncState(mgr.toJSON());
    return {
      ...state,
      upserted,
      done: res.done,
      catalogCount: await db.ratings.catalogCount(),
      needsRefresh: mgr.needsRefresh(now),
    };
  });
}

export async function recordCatalogSyncError(
  db: AttemptStore,
  error: string,
  now = Date.now(),
) {
  const mgr = new CatalogSyncManager(await db.ratings.getCatalogSyncState());
  const next = mgr.recordError(error, now);
  await db.ratings.saveCatalogSyncState(next);
  return {
    ...next,
    catalogCount: await db.ratings.catalogCount(),
    needsRefresh: mgr.needsRefresh(now),
  };
}

export async function resetCatalogSync(db: AttemptStore, now = Date.now()) {
  const mgr = new CatalogSyncManager();
  const state = await db.ratings.saveCatalogSyncState(mgr.toJSON());
  return {
    ...state,
    catalogCount: await db.ratings.catalogCount(),
    needsRefresh: mgr.needsRefresh(now),
  };
}
