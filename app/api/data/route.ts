import { z } from "zod";
import { database, type AttemptStore } from "@/lib/store";
import { failure, json, localRequest } from "@/lib/http";
import { assertCapability } from "@/lib/platform/capabilities";
import {
  activeProfileRecord,
  DEFAULT_PROFILE_ID,
  profileFilenameSlug,
  sandboxMode,
} from "@/lib/practice-storage.mjs";
import { resolveProfileLanguage } from "@/lib/profiles";
import {
  advanceGeneration,
  operationJournal,
  readExtras,
  snapshotHome,
  writeExtras,
} from "@/lib/data-environment";
import {
  applyProjected,
  assertIdle,
  captureSnapshot,
  listSnapshots,
  parseSnapshot,
  projectOperation,
  readSnapshot,
  saveSnapshot,
  scopeBrowserDataToAttempts,
} from "@/lib/snapshots";
import { browserDataSchema, operationSchema } from "@/lib/snapshot-schema";

async function attemptIdsForStores(
  practice: AttemptStore,
  sandbox: AttemptStore,
): Promise<Set<string>> {
  const ids = new Set<string>();
  for (const s of [practice, sandbox]) {
    for (const id of await s.listIds()) {
      ids.add(id);
    }
  }
  return ids;
}

let dataApplyTail: Promise<void> = Promise.resolve();
async function withDataApplyLock<T>(fn: () => Promise<T>): Promise<T> {
  const prev = dataApplyTail;
  let release!: () => void;
  dataApplyTail = new Promise<void>((resolve) => {
    release = resolve;
  });
  await prev;
  try {
    return await fn();
  } finally {
    release();
  }
}

export const runtime = "nodejs";
const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("snapshot"),
    name: z.string().trim().min(1).max(160),
    browser: browserDataSchema,
  }),
  z.object({ action: z.literal("upload"), archive: z.unknown() }),
  z.object({ action: z.literal("current"), browser: browserDataSchema }),
  z.object({
    action: z.literal("preview"),
    operation: operationSchema,
    sourceId: z.string().uuid().optional(),
    browser: browserDataSchema,
  }),
  z.object({
    action: z.literal("apply"),
    operation: operationSchema,
    sourceId: z.string().uuid().optional(),
    browser: browserDataSchema,
    token: z.string().length(64),
    confirmation: z.literal("APPLY"),
  }),
]);
export async function GET(req: Request) {
  try {
    await localRequest(req);
    assertCapability(
      "localSnapshots",
      "Local snapshot management is disabled in this runtime.",
    );
    if (sandboxMode())
      throw new Error("Open the practice app to manage both libraries.");
    const params = new URL(req.url).searchParams,
      id = params.get("id");
    if (id) {
      const snapshot = readSnapshot(snapshotHome(), id);
      if (params.has("download")) {
        const isDefault =
          !snapshot.profile ||
          (snapshot.profile.id === DEFAULT_PROFILE_ID &&
            snapshot.profile.name === "Default");
        const filename = isDefault
          ? `cue2code-${snapshot.id}.json`
          : `cue2code-${profileFilenameSlug(snapshot.profile!.name)}-${snapshot.id}.json`;
        return new Response(JSON.stringify(snapshot, null, 2), {
          headers: {
            "Content-Type": "application/json",
            "Content-Disposition": `attachment; filename="${filename}"`,
            "Cache-Control": "no-store",
          },
        });
      }
      return json({ snapshot });
    }
    return json({ snapshots: listSnapshots(snapshotHome()) });
  } catch (error) {
    return failure(error);
  }
}
export async function POST(req: Request) {
  try {
    await localRequest(req);
    assertCapability(
      "localSnapshots",
      "Local snapshot management is disabled in this runtime.",
    );
    if (sandboxMode())
      throw new Error("Open the practice app to manage both libraries.");
    const raw = await req.text();
    if (Buffer.byteLength(raw) > 64 * 1024 * 1024)
      throw new Error("Snapshot files are limited to 64 MB in this POC.");
    const body = schema.parse(JSON.parse(raw));
    await localRequest(req);
    if (body.action === "upload") {
      const snapshot = parseSnapshot(body.archive);
      saveSnapshot(snapshotHome(), snapshot);
      return json({ snapshot });
    }
    const profile = activeProfileRecord();
    const profileMeta = { id: profile.id, name: profile.name };
    const practice = await database(),
      sandbox = await database("sandbox");
    const scopedBrowser = scopeBrowserDataToAttempts(
      body.browser,
      await attemptIdsForStores(practice, sandbox),
    );
    const activeLanguage = await resolveProfileLanguage(practice, profile.id);
    const current = await captureSnapshot(
      practice,
      sandbox,
      {
        ...readExtras(profile.id, activeLanguage),
        browser: scopedBrowser,
        profile: profileMeta,
      },
      body.action === "snapshot" ? body.name : "Current library",
    );
    if (body.action === "current") return json({ snapshot: current });
    if (body.action === "snapshot") {
      saveSnapshot(snapshotHome(), current);
      return json({ snapshot: current });
    }
    const source =
      body.operation.action === "restore"
        ? readSnapshot(snapshotHome(), body.sourceId ?? "")
        : current;
    const { projected, preview } = projectOperation(
      current,
      source,
      body.operation,
    );
    if (body.action === "preview") return json({ preview });
    if (body.token !== preview.token)
      throw new Error(
        "Data changed since this preview. Review a fresh preview before applying.",
      );
    await assertIdle(practice, sandbox);
    if (!preview.changed) return json({ ok: true, unchanged: true });
    const recovery = {
      ...current,
      name: `Before ${body.operation.action} · ${new Date().toLocaleString()}`,
    };
    // Re-seal after naming the automatic recovery snapshot.
    const { sealSnapshot } = await import("@/lib/snapshots");
    const { sha256: _checksum, ...recoveryData } = recovery;
    const saved = saveSnapshot(snapshotHome(), sealSnapshot(recoveryData));
    await withDataApplyLock(async () => {
      await assertIdle(practice, sandbox);
      const fresh = await captureSnapshot(
        practice,
        sandbox,
        {
          ...readExtras(
            profile.id,
            await resolveProfileLanguage(practice, profile.id),
          ),
          browser: scopeBrowserDataToAttempts(
            body.browser,
            await attemptIdsForStores(practice, sandbox),
          ),
          profile: profileMeta,
        },
        "Current library",
      );
      if (
        projectOperation(fresh, source, body.operation).preview.token !==
        body.token
      )
        throw new Error("Data changed before apply. Refresh the preview.");
      await applyProjected(
        practice,
        sandbox,
        saved,
        projected,
        operationJournal(),
        (s) => {
          writeExtras(s);
          advanceGeneration();
        },
      );
    });
    return json({
      ok: true,
      reloadRequired: true,
      recoveryId: saved.id,
      browser: body.operation.selection.browser ? projected.browser : null,
      affectedAttempts: [
        ...body.operation.selection.practice.attempts,
        ...body.operation.selection.sandbox.attempts,
      ],
    });
  } catch (error) {
    return failure(error);
  }
}
