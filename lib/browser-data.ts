import { openDB } from "idb";
import { clearWalkthroughState } from "./platform-walkthrough";
import {
  browserPreferenceKeys,
  LEGACY_BROWSER_PREFERENCE_KEY_MAP,
  LEGACY_REFLECTION_INTAKE_PREFIX,
  normalizeBrowserDataKey,
  REFLECTION_INTAKE_PREFIX,
} from "./snapshot-types";

const LEGACY_EXACT_STORAGE_KEYS = [
  ...Object.keys(LEGACY_BROWSER_PREFERENCE_KEY_MAP),
  "duo-aoc-problem-width",
  "duo-aoc-help-width",
  "duo-aoc-editor-height",
  "duo-open-attempt",
  "duo-test-open-attempt",
];

const LEGACY_STORAGE_PREFIXES = [
  "duo-practice-open-attempt-",
  "duo-test-open-attempt-",
  LEGACY_REFLECTION_INTAKE_PREFIX,
  "duo-java-help-",
];

let legacyMigrationDone = false;

export function migrateLegacyDuoStorage(force = false): void {
  if (!force && (legacyMigrationDone || typeof window === "undefined")) return;
  if (
    typeof localStorage === "undefined" ||
    typeof localStorage.getItem !== "function" ||
    typeof localStorage.setItem !== "function" ||
    typeof localStorage.removeItem !== "function"
  ) {
    return;
  }
  if (!force) legacyMigrationDone = true;
  try {
    for (const key of Object.keys(localStorage)) {
      const isLegacyExact = LEGACY_EXACT_STORAGE_KEYS.includes(key);
      const isLegacyPrefix =
        !isLegacyExact &&
        LEGACY_STORAGE_PREFIXES.some((prefix) => key.startsWith(prefix));
      if (!isLegacyExact && !isLegacyPrefix) continue;
      const nextKey = "c2c-" + key.slice(4);
      const legacyValue = localStorage.getItem(key);
      if (legacyValue !== null && localStorage.getItem(nextKey) === null) {
        localStorage.setItem(nextKey, legacyValue);
      }
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage quota or restricted-environment errors during migration.
  }
}

export function openAttemptKeysForProfile(profileId = "default"): string[] {
  return profileId === "default"
    ? [
        "c2c-open-attempt",
        "c2c-test-open-attempt",
        "duo-open-attempt",
        "duo-test-open-attempt",
      ]
    : [
        `c2c-practice-open-attempt-${profileId}`,
        `c2c-test-open-attempt-${profileId}`,
        `duo-practice-open-attempt-${profileId}`,
        `duo-test-open-attempt-${profileId}`,
      ];
}

export function captureBrowserData(
  allowedAttemptIds?: Iterable<string>,
): Record<string, string> {
  const allowed =
    allowedAttemptIds === undefined ? undefined : new Set(allowedAttemptIds);
  const out: Record<string, string> = {};
  const keys = Object.keys(localStorage);

  const acceptNormalized = (rawKey: string, normalized: string | null) => {
    if (!normalized) return;
    if (browserPreferenceKeys.includes(normalized)) {
      if (!(normalized in out) || rawKey === normalized) {
        const value = localStorage.getItem(rawKey);
        if (value !== null) out[normalized] = value;
      }
      return;
    }
    if (normalized.startsWith(REFLECTION_INTAKE_PREFIX)) {
      const id = normalized.slice(REFLECTION_INTAKE_PREFIX.length);
      if (!allowed || allowed.has(id)) {
        if (!(normalized in out) || rawKey === normalized) {
          const value = localStorage.getItem(rawKey);
          if (value !== null) out[normalized] = value;
        }
      }
    }
  };

  // Process legacy keys first so canonical c2c-* keys win if both exist.
  for (const key of keys) {
    if (key.startsWith("duo-")) {
      acceptNormalized(key, normalizeBrowserDataKey(key));
    }
  }
  for (const key of keys) {
    if (!key.startsWith("duo-")) {
      acceptNormalized(key, normalizeBrowserDataKey(key));
    }
  }
  return out;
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
      const normalized = normalizeBrowserDataKey(key);
      if (!normalized) continue;
      if (browserPreferenceKeys.includes(normalized)) {
        localStorage.removeItem(key);
      } else if (normalized.startsWith(REFLECTION_INTAKE_PREFIX)) {
        const id = normalized.slice(REFLECTION_INTAKE_PREFIX.length);
        if (!ownedIds || ownedIds.has(id)) localStorage.removeItem(key);
      }
    }
    for (const [key, value] of Object.entries(browser)) {
      const normalized = normalizeBrowserDataKey(key);
      if (normalized) localStorage.setItem(normalized, value);
    }
  } else {
    for (const id of affected) {
      localStorage.removeItem(REFLECTION_INTAKE_PREFIX + id);
      localStorage.removeItem(LEGACY_REFLECTION_INTAKE_PREFIX + id);
    }
  }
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
  clearWalkthroughState(profileId);
  for (const key of openAttemptKeysForProfile(profileId)) {
    localStorage.removeItem(key);
  }
}
