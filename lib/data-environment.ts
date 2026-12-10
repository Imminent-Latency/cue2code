import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { randomUUID } from "node:crypto";
import path from "node:path";
import { c2cEnv } from "./env.mjs";
import {
  activeProfileId,
  DEFAULT_PROFILE_ID,
  practiceFile,
  profileDir,
} from "./practice-storage.mjs";
import type { AgentSettings } from "./agent-settings";
import { normalizeDefaultLanguage } from "./agent-settings";
import { readAgentSettings, saveAgentSettings } from "./agent-settings-store";
import type { LanguageId } from "./languages";
import type { SnapshotData } from "./snapshot-types";

export const snapshotHome = (profileId = activeProfileId()) =>
  c2cEnv("DATABASE")
    ? path.resolve(practiceFile() + ".snapshots")
    : path.join(profileDir(profileId), "snapshots");
export const operationJournal = (profileId = activeProfileId()) =>
  path.join(snapshotHome(profileId), ".pending-operation.json");
export const dataGeneration = (profileId = activeProfileId()) => {
  let raw = "initial";
  try {
    raw = readFileSync(path.join(snapshotHome(profileId), ".generation"), "utf8");
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
  return profileId === DEFAULT_PROFILE_ID ? raw : `${profileId}:${raw}`;
};
export function advanceGeneration(profileId = activeProfileId()) {
  const dir = snapshotHome(profileId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  writeFileSync(path.join(dir, ".generation"), randomUUID(), {
    mode: 0o600,
  });
}
export function readExtras(
  profileId = activeProfileId(),
  activeLanguage?: LanguageId,
) {
  const file = path.join(profileDir(profileId), "pages-import-preview.json");
  let settings = readAgentSettings();
  if (!c2cEnv("DATABASE") && profileId !== DEFAULT_PROFILE_ID) {
    const { defaultLanguage: _ignored, ...rest } = settings;
    const nextDefault = activeLanguage
      ? normalizeDefaultLanguage(activeLanguage)
      : undefined;
    settings = nextDefault ? { ...rest, defaultLanguage: nextDefault } : rest;
  }
  return {
    settings,
    pagesPreview: existsSync(file)
      ? JSON.parse(readFileSync(file, "utf8"))
      : null,
  };
}
export function writeExtras(s: SnapshotData, profileId = activeProfileId()) {
  if (s.settings) {
    if (!c2cEnv("DATABASE") && profileId !== DEFAULT_PROFILE_ID) {
      let preservedDefaultLanguage: AgentSettings["defaultLanguage"];
      try {
        preservedDefaultLanguage = normalizeDefaultLanguage(
          readAgentSettings().defaultLanguage,
        );
      } catch {
        preservedDefaultLanguage = undefined;
      }
      const { defaultLanguage: _ignored, ...rest } = s.settings;
      saveAgentSettings(
        preservedDefaultLanguage
          ? { ...rest, defaultLanguage: preservedDefaultLanguage }
          : rest,
      );
    } else {
      saveAgentSettings(s.settings);
    }
  }
  const file = path.join(profileDir(profileId), "pages-import-preview.json");
  if (s.pagesPreview === null) rmSync(file, { force: true });
  else {
    mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    writeFileSync(file + ".tmp", JSON.stringify(s.pagesPreview, null, 2), {
      mode: 0o600,
    });
    renameSync(file + ".tmp", file);
  }
}
