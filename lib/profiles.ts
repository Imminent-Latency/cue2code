import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { z } from "zod";
import { getPlatformContext } from "./platform/context";
import { hasCapability } from "./platform/capabilities";
import type { PracticeProfileHost } from "./platform/types";
import { c2cEnv } from "./env.mjs";
import { openNodeSqlite, type SqlDatabase } from "./db";
import {
  normalizeDefaultLanguage,
  resolveDefaultLanguage,
} from "./agent-settings";
import { readAgentSettings, saveAgentSettings } from "./agent-settings-store";
import {
  DEFAULT_LANGUAGE,
  normalizeLanguage,
  type LanguageId,
} from "./languages";
import {
  activeProfileId,
  backupDir,
  DEFAULT_PROFILE_ID,
  isValidProfileId,
  practiceFile,
  practiceFileFor,
  profileDir,
  readProfileRegistry,
  writeProfileRegistry,
} from "./practice-storage.mjs";
import { closeProfileTraceStores } from "./agent-traces";
import { closeProfileAocStores } from "./aoc-store";
import { shouldShowWelcomePicker } from "./skill-ratings";
import { AttemptStore, closeProfileStores, countPracticeAttempts, database } from "./store";

export type ProfileAuth = {
  provider: "local";
};

export type ProfileRecord = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
  auth?: ProfileAuth;
};

export type ProfileSummary = {
  id: string;
  name: string;
  createdAt: number;
  lastUsedAt: number;
  isDefault: boolean;
  isActive: boolean;
  onboardingComplete: boolean;
  language: LanguageId;
  attemptCount: number;
};

export type ProfilesPayload = {
  activeProfileId: string;
  profiles: ProfileSummary[];
  lockedToEnvDatabase: boolean;
  managementAvailable: boolean;
};

export const profileNameSchema = z
  .string()
  .trim()
  .min(1, "Enter a profile name.")
  .max(40, "Profile names can be up to 40 characters.");

type ProfileRegistry = {
  version: number;
  activeProfileId: string;
  profiles: ProfileRecord[];
};

const readRegistry = () => readProfileRegistry() as ProfileRegistry;
const writeRegistry = (reg: ProfileRegistry) =>
  writeProfileRegistry(reg) as ProfileRegistry;

const globalStore = globalThis as typeof globalThis & {
  duoPracticeStores?: Map<string, AttemptStore>;
};

/** The host's profile manager, in a runtime that has no local profiles. */
function profileHost(): PracticeProfileHost | undefined {
  if (hasCapability("localProfiles")) return undefined;
  return getPlatformContext()?.practiceProfiles;
}

/** Whether this runtime can create, switch, rename and remove profiles. */
export function profileManagementAvailable(): boolean {
  return hasCapability("localProfiles") || Boolean(profileHost());
}

/** Whether the profiles belong to the host instead of the local registry. */
export function profilesHostManaged(): boolean {
  return Boolean(profileHost());
}

function defaultSettingsLanguage(): LanguageId {
  try {
    return resolveDefaultLanguage(readAgentSettings());
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

export async function resolveProfileLanguage(
  db: AttemptStore,
  profileId?: string,
): Promise<LanguageId> {
  if (await db.ratings.hasPracticeLanguage()) {
    return db.ratings.getPracticeLanguage();
  }
  if (!hasCapability("localProfiles")) {
    return resolveDefaultLanguage(getPlatformContext()?.readAgentSettings?.());
  }
  if ((profileId ?? activeProfileId()) === DEFAULT_PROFILE_ID) {
    return defaultSettingsLanguage();
  }
  return DEFAULT_LANGUAGE;
}

export async function setActiveProfileLanguage(language: LanguageId): Promise<{
  language: LanguageId;
  profiles: ProfilesPayload;
}> {
  const normalized = normalizeLanguage(language);
  const db = await database();
  await db.ratings.setPracticeLanguage(normalized);
  if (hasCapability("localProfiles") && !c2cEnv("DATABASE") && activeProfileId() === DEFAULT_PROFILE_ID) {
    try {
      const current = readAgentSettings();
      const nextDefault = normalizeDefaultLanguage(normalized);
      const { defaultLanguage: _ignored, ...rest } = current;
      saveAgentSettings(
        nextDefault ? { ...rest, defaultLanguage: nextDefault } : rest,
      );
    } catch {
      /* Profile database remains authoritative even if settings cannot be saved. */
    }
  }
  return { language: normalized, profiles: await listProfiles() };
}

async function practiceSummary(store: AttemptStore, profileId: string) {
  const onboarding = await store.ratings.getOnboarding();
  const prescribed = await store.db.get<{ count: number }>(
    "SELECT COUNT(*) AS count FROM practice_launches WHERE prescribed != 0",
  );
  return {
    onboardingComplete: !shouldShowWelcomePicker({
      welcomeDismissed: onboarding.welcomeDismissed,
      prescribedCount: Number(prescribed?.count ?? 0),
    }),
    language: await resolveProfileLanguage(store, profileId),
    attemptCount: await countPracticeAttempts(store.db),
  };
}

async function summarizeProfile(
  record: ProfileRecord,
  activeId: string,
): Promise<ProfileSummary> {
  const isDefault = record.id === DEFAULT_PROFILE_ID;
  const isActive = record.id === activeId;
  const dbPath =
    c2cEnv("DATABASE") && isActive
      ? practiceFile()
      : practiceFileFor(record.id);
  const cached =
    dbPath === ":memory:"
      ? globalStore.duoPracticeStores?.get("practice::memory:")
      : globalStore.duoPracticeStores?.get("practice:" + dbPath);

  if (cached) {
    return {
      id: record.id,
      name: record.name,
      createdAt: record.createdAt,
      lastUsedAt: record.lastUsedAt,
      isDefault,
      isActive,
      ...await practiceSummary(cached, record.id),
    };
  }

  if (dbPath === ":memory:" || !existsSync(/* turbopackIgnore: true */ dbPath)) {
    return {
      id: record.id,
      name: record.name,
      createdAt: record.createdAt,
      lastUsedAt: record.lastUsedAt,
      isDefault,
      isActive,
      onboardingComplete: false,
      language: isDefault ? defaultSettingsLanguage() : DEFAULT_LANGUAGE,
      attemptCount: 0,
    };
  }

  let welcomeDismissed = false;
  let prescribedCount = 0;
  let language: LanguageId = isDefault
    ? defaultSettingsLanguage()
    : DEFAULT_LANGUAGE;
  let attemptCount = 0;
  let sqlite: SqlDatabase | undefined;
  try {
    sqlite = openNodeSqlite(dbPath, { readOnly: true });
    try {
      const onboardingRow = await sqlite.get<{ value: string }>(
        "SELECT value FROM library_meta WHERE key = 'onboarding_state'",
      );
      if (onboardingRow?.value) {
        const parsed = JSON.parse(onboardingRow.value) as {
          welcomeDismissed?: boolean;
        };
        welcomeDismissed = Boolean(parsed?.welcomeDismissed);
      }
    } catch {
      /* Ignore older schemas without library_meta entries. */
    }
    try {
      const langRow = await sqlite.get<{ value: string }>(
        "SELECT value FROM library_meta WHERE key = 'practice_language'",
      );
      if (langRow?.value) {
        const parsed = JSON.parse(langRow.value);
        if (parsed === "java" || parsed === "cpp") language = parsed;
      }
    } catch {
      /* Fall back cleanly if practice_language is absent. */
    }
    try {
      const launchRow = await sqlite.get<{ c: number }>(
        "SELECT COUNT(*) AS c FROM practice_launches WHERE prescribed != 0",
      );
      prescribedCount = Number(launchRow?.c ?? 0);
    } catch {
      /* Older DBs may predate practice_launches. */
    }
    try {
      attemptCount = await countPracticeAttempts(sqlite);
    } catch {
      /* Ignore missing attempts table on partial files. */
    }
  } catch {
    /* Fall back to defaults if an inactive profile DB is temporarily unreadable. */
  } finally {
    await sqlite?.close();
  }

  return {
    id: record.id,
    name: record.name,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt,
    isDefault,
    isActive,
    onboardingComplete: !shouldShowWelcomePicker({
      welcomeDismissed,
      prescribedCount,
    }),
    language,
    attemptCount,
  };
}

/**
 * Profiles the host keeps. The request's own profile is read from the bound store;
 * every other profile is read through the host, which binds that profile's storage.
 * `activeId` names the profile the response should present as active when the request
 * just changed it; otherwise the bound profile is the active one.
 */
async function listHostedProfiles(
  host: PracticeProfileHost,
  activeId?: string,
): Promise<ProfilesPayload> {
  const records = await host.list();
  const boundId = getPlatformContext()?.practiceProfileId;
  const known = (id?: string) =>
    id !== undefined && records.some((p) => p.id === id) ? id : undefined;
  const active =
    known(activeId) ??
    known(boundId) ??
    (records.find((p) => p.isDefault) ?? records[0])?.id ??
    DEFAULT_PROFILE_ID;
  const profiles = await Promise.all(
    records.map(async (record): Promise<ProfileSummary> => {
      let summary: Awaited<ReturnType<typeof practiceSummary>>;
      try {
        summary =
          record.id === boundId
            ? await practiceSummary(await database(), record.id)
            : await host.withProfile(record.id, async () =>
                practiceSummary(await database(), record.id),
              );
      } catch {
        // One unreadable profile must not hide the others or block the page.
        summary = {
          onboardingComplete: false,
          language: DEFAULT_LANGUAGE,
          attemptCount: 0,
        };
      }
      return {
        id: record.id,
        name: record.name,
        createdAt: record.createdAt,
        lastUsedAt: record.lastUsedAt,
        isDefault: record.isDefault,
        isActive: record.id === active,
        ...summary,
      };
    }),
  );
  return {
    activeProfileId: active,
    profiles,
    lockedToEnvDatabase: Boolean(c2cEnv("DATABASE")),
    managementAvailable: true,
  };
}

export async function listProfiles(): Promise<ProfilesPayload> {
  if (!hasCapability("localProfiles")) {
    const host = profileHost();
    if (host) return listHostedProfiles(host);
    const id = getPlatformContext()?.practiceProfileId ?? DEFAULT_PROFILE_ID;
    return {
      activeProfileId: id,
      profiles: [{
        id,
        name: "Default",
        createdAt: 0,
        lastUsedAt: 0,
        isDefault: true,
        isActive: true,
        ...await practiceSummary(await database(), id),
      }],
      lockedToEnvDatabase: Boolean(c2cEnv("DATABASE")),
      managementAvailable: false,
    };
  }
  const registry = readRegistry();
  return {
    activeProfileId: registry.activeProfileId,
    profiles: await Promise.all(
      registry.profiles.map((p) =>
        summarizeProfile(p, registry.activeProfileId),
      ),
    ),
    lockedToEnvDatabase: Boolean(c2cEnv("DATABASE")),
    managementAvailable: hasCapability("localProfiles"),
  };
}

function assertMutableRegistry() {
  if (c2cEnv("DATABASE")) {
    throw new Error(
      "Profile switching is disabled while C2C_DATABASE is set.",
    );
  }
}

export async function createProfile(rawName: string): Promise<
  ProfilesPayload & {
    createdProfileId: string;
  }
> {
  const host = profileHost();
  if (host) {
    const name = profileNameSchema.parse(rawName);
    // The current profile's problem catalog seeds the new one. Its learning history does not.
    const source = await database("practice");
    const created = await host.create(name);
    try {
      await host.withProfile(created.id, async () => {
        const next = await database("practice");
        await next.ratings.copyCatalogFrom(source.ratings);
      });
      await host.select(created.id);
    } catch (error) {
      await host.remove(created.id).catch(() => {});
      throw error;
    }
    return {
      ...(await listHostedProfiles(host, created.id)),
      createdProfileId: created.id,
    };
  }
  assertMutableRegistry();
  const name = profileNameSchema.parse(rawName);
  const registry = readRegistry();
  const sourceId = registry.activeProfileId;
  const sourcePath = practiceFileFor(sourceId);
  let sourceStore =
    existsSync(/* turbopackIgnore: true */ sourcePath) ||
    globalStore.duoPracticeStores?.has("practice:" + sourcePath)
      ? await database("practice")
      : undefined;
  let temporaryDefaultStore: AttemptStore | undefined;
  if (
    (!sourceStore || (await sourceStore.ratings.catalogCount()) === 0) &&
    sourceId !== DEFAULT_PROFILE_ID
  ) {
    const defaultPath = practiceFileFor(DEFAULT_PROFILE_ID);
    const cachedDefault = globalStore.duoPracticeStores?.get(
      "practice:" + defaultPath,
    );
    if (cachedDefault && (await cachedDefault.ratings.catalogCount()) > 0) {
      sourceStore = cachedDefault;
    } else if (existsSync(/* turbopackIgnore: true */ defaultPath)) {
      temporaryDefaultStore = await AttemptStore.open(defaultPath, false, {
        seedHistory: false,
      });
      if ((await temporaryDefaultStore.ratings.catalogCount()) > 0) {
        sourceStore = temporaryDefaultStore;
      }
    }
  }

  const now = Date.now();
  const id = randomUUID();
  const nextRegistry: ProfileRegistry = {
    version: 1,
    activeProfileId: id,
    profiles: [
      ...registry.profiles,
      {
        id,
        name,
        createdAt: now,
        lastUsedAt: now,
        auth: { provider: "local" as const },
      },
    ],
  };
  writeRegistry(nextRegistry);
  try {
    const nextStore = await database("practice");
    if (sourceStore) {
      await nextStore.ratings.copyCatalogFrom(sourceStore.ratings);
    }
  } catch (error) {
    writeRegistry(registry);
    await closeProfileStores(id);
    await closeProfileTraceStores(id);
    await closeProfileAocStores(id);
    rmSync(profileDir(id), { recursive: true, force: true });
    throw error;
  } finally {
    try {
      await temporaryDefaultStore?.close();
    } catch {
      /* Ignore close errors on temporary default catalog reader. */
    }
  }
  return {
    ...(await listProfiles()),
    createdProfileId: id,
  };
}

export async function switchProfile(
  profileId: string,
): Promise<ProfilesPayload> {
  const host = profileHost();
  if (host) {
    await host.select(profileId);
    return listHostedProfiles(host, profileId);
  }
  assertMutableRegistry();
  if (!isValidProfileId(profileId)) throw new Error("Invalid profile ID.");
  const registry = readRegistry();
  const target = registry.profiles.find((p) => p.id === profileId);
  if (!target) throw new Error("Profile not found.");
  const now = Date.now();
  writeRegistry({
    ...registry,
    activeProfileId: profileId,
    profiles: registry.profiles.map((p) =>
      p.id === profileId ? { ...p, lastUsedAt: now } : p,
    ),
  });
  return listProfiles();
}

export async function renameProfile(
  profileId: string,
  rawName: string,
): Promise<ProfilesPayload> {
  const host = profileHost();
  if (host) {
    await host.rename(profileId, profileNameSchema.parse(rawName));
    return listHostedProfiles(host);
  }
  assertMutableRegistry();
  if (!isValidProfileId(profileId)) throw new Error("Invalid profile ID.");
  const name = profileNameSchema.parse(rawName);
  const registry = readRegistry();
  if (!registry.profiles.some((p) => p.id === profileId)) {
    throw new Error("Profile not found.");
  }
  writeRegistry({
    ...registry,
    profiles: registry.profiles.map((p) =>
      p.id === profileId ? { ...p, name } : p,
    ),
  });
  return listProfiles();
}

export async function deleteProfile(
  profileId: string,
): Promise<ProfilesPayload> {
  const host = profileHost();
  if (host) {
    const target = (await host.list()).find((p) => p.id === profileId);
    if (!target) throw new Error("Profile not found.");
    if (target.isDefault) {
      throw new Error("The Default profile cannot be deleted.");
    }
    await host.remove(profileId);
    // The list no longer holds the removed profile, so a request that was bound to it
    // reads nothing more from its store and presents the default profile as active.
    return listHostedProfiles(host);
  }
  assertMutableRegistry();
  if (!isValidProfileId(profileId)) throw new Error("Invalid profile ID.");
  if (profileId === DEFAULT_PROFILE_ID) {
    throw new Error("The Default profile cannot be deleted.");
  }
  const registry = readRegistry();
  if (!registry.profiles.some((p) => p.id === profileId)) {
    throw new Error("Profile not found.");
  }
  const remaining = registry.profiles.filter((p) => p.id !== profileId);
  const nextActiveId =
    registry.activeProfileId === profileId
      ? DEFAULT_PROFILE_ID
      : registry.activeProfileId;
  const now = Date.now();
  writeRegistry({
    ...registry,
    activeProfileId: nextActiveId,
    profiles: remaining.map((p) =>
      p.id === nextActiveId ? { ...p, lastUsedAt: now } : p,
    ),
  });
  await closeProfileStores(profileId);
  await closeProfileTraceStores(profileId);
  await closeProfileAocStores(profileId);
  rmSync(profileDir(profileId), { recursive: true, force: true });
  rmSync(backupDir(profileId), { recursive: true, force: true });
  return listProfiles();
}
