import { openDB } from "idb";
import {
  browserPreferenceKeys,
  isBrowserDataKey,
  REFLECTION_INTAKE_PREFIX,
} from "./snapshot-types";

export function openAttemptKeysForProfile(profileId = "default"): string[] {
  return profileId === "default"
    ? ["duo-open-attempt", "duo-test-open-attempt"]
    : [
        `duo-practice-open-attempt-${profileId}`,
        `duo-test-open-attempt-${profileId}`,
      ];
}

export function captureBrowserData(
  allowedAttemptIds?: Iterable<string>,
): Record<string, string> {
  const allowed =
    allowedAttemptIds === undefined ? undefined : new Set(allowedAttemptIds);
  return Object.fromEntries(
    Object.keys(localStorage)
      .filter((key) => {
        if (browserPreferenceKeys.includes(key)) return true;
        if (key.startsWith(REFLECTION_INTAKE_PREFIX)) {
          return (
            !allowed || allowed.has(key.slice(REFLECTION_INTAKE_PREFIX.length))
          );
        }
        return false;
      })
      .map((k) => [k, localStorage.getItem(k)!]),
  );
}
export async function finishDataChange(
  browser: Record<string, string> | null,
  affected: string[],
  options?: { profileId?: string; activeAttemptIds?: Iterable<string> },
) {
  if (browser) {
    const ownedIds =
      options?.activeAttemptIds === undefined
        ? undefined
        : new Set([...options.activeAttemptIds, ...affected]);
    for (const key of Object.keys(localStorage)) {
      if (browserPreferenceKeys.includes(key)) {
        localStorage.removeItem(key);
      } else if (key.startsWith(REFLECTION_INTAKE_PREFIX)) {
        const id = key.slice(REFLECTION_INTAKE_PREFIX.length);
        if (!ownedIds || ownedIds.has(id)) localStorage.removeItem(key);
      }
    }
    for (const [key, value] of Object.entries(browser))
      if (isBrowserDataKey(key)) localStorage.setItem(key, value);
  } else
    for (const id of affected)
      localStorage.removeItem(REFLECTION_INTAKE_PREFIX + id);
  for (const key of openAttemptKeysForProfile(options?.profileId ?? "default"))
    if (affected.includes(localStorage.getItem(key) ?? ""))
      localStorage.removeItem(key);
  const db = await openDB("duoleetcode-recovery", 1, {
    upgrade(d) {
      d.createObjectStore("events", { keyPath: ["attemptId", "seq"] });
    },
  });
  try {
    const tx = db.transaction("events", "readwrite");
    for (const row of await tx.store.getAll())
      if (affected.includes(row.attemptId))
        await tx.store.delete([row.attemptId, row.seq]);
    await tx.done;
  } finally {
    db.close();
  }
}

export async function clearProfileBrowserData(
  profileId: string,
  attemptIds: string[] = [],
) {
  await finishDataChange(null, attemptIds, { profileId });
  for (const key of openAttemptKeysForProfile(profileId)) {
    localStorage.removeItem(key);
  }
}
