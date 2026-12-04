import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import {
  chmodSync,
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";

export const DEFAULT_PROFILE_ID = "default";
const PROFILE_ID_RE = /^[a-f0-9-]{36}$/;

export function isValidProfileId(id) {
  return id === DEFAULT_PROFILE_ID || PROFILE_ID_RE.test(id);
}

export const defaultPracticeHome = () =>
  path.resolve(
    /* turbopackIgnore: true */ process.platform === "darwin"
      ? path.join(homedir(), "Library", "Application Support", "Cue2Code")
      : path.join(
          process.env.XDG_DATA_HOME ||
            path.join(homedir(), ".local", "share"),
          "cue2code",
        ),
  );
export const legacyPracticeHome = () =>
  path.resolve(
    /* turbopackIgnore: true */ process.platform === "darwin"
      ? path.join(homedir(), "Library", "Application Support", "DuoLeetCode")
      : path.join(
          process.env.XDG_DATA_HOME ||
            path.join(homedir(), ".local", "share"),
          "duoleetcode",
        ),
  );
export const practiceHome = () => {
  const envDir = process.env.CUE_DATA_DIR || process.env.DUO_DATA_DIR;
  if (envDir) return path.resolve(/* turbopackIgnore: true */ envDir);
  const next = defaultPracticeHome();
  if (existsSync(/* turbopackIgnore: true */ next)) return next;
  const legacy = legacyPracticeHome();
  if (existsSync(/* turbopackIgnore: true */ legacy)) return legacy;
  return next;
};
export const profilesFile = () => path.join(practiceHome(), "profiles.json");
export const profileDir = (id = DEFAULT_PROFILE_ID) => {
  if (!isValidProfileId(id)) throw new Error("Invalid profile ID.");
  return id === DEFAULT_PROFILE_ID
    ? practiceHome()
    : path.join(practiceHome(), "profiles", id);
};

export function readProfileRegistry() {
  if (process.env.DUO_DATABASE) {
    return {
      version: 1,
      activeProfileId: DEFAULT_PROFILE_ID,
      profiles: [
        {
          id: DEFAULT_PROFILE_ID,
          name: "Default",
          createdAt: 0,
          lastUsedAt: 0,
          auth: { provider: "local" },
        },
      ],
    };
  }
  const file = profilesFile();
  if (!existsSync(/* turbopackIgnore: true */ file)) {
    const now = Date.now();
    return {
      version: 1,
      activeProfileId: DEFAULT_PROFILE_ID,
      profiles: [
        {
          id: DEFAULT_PROFILE_ID,
          name: "Default",
          createdAt: now,
          lastUsedAt: now,
          auth: { provider: "local" },
        },
      ],
    };
  }
  const raw = JSON.parse(readFileSync(/* turbopackIgnore: true */ file, "utf8"));
  const profiles = Array.isArray(raw?.profiles)
    ? raw.profiles.filter(
        (p) =>
          p &&
          typeof p.id === "string" &&
          isValidProfileId(p.id) &&
          typeof p.name === "string" &&
          p.name.trim().length > 0,
      )
    : [];
  if (!profiles.some((p) => p.id === DEFAULT_PROFILE_ID)) {
    const now = Date.now();
    profiles.unshift({
      id: DEFAULT_PROFILE_ID,
      name: "Default",
      createdAt: now,
      lastUsedAt: now,
      auth: { provider: "local" },
    });
  }
  const activeProfileId =
    typeof raw?.activeProfileId === "string" &&
    profiles.some((p) => p.id === raw.activeProfileId)
      ? raw.activeProfileId
      : DEFAULT_PROFILE_ID;
  return { version: 1, activeProfileId, profiles };
}

export function writeProfileRegistry(registry) {
  const file = profilesFile();
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const temp = path.join(path.dirname(file), `.profiles-${randomUUID()}.tmp`);
  writeFileSync(temp, JSON.stringify(registry, null, 2) + "\n", {
    mode: 0o600,
  });
  renameSync(temp, file);
  return registry;
}

export const activeProfileId = () => readProfileRegistry().activeProfileId;

export function activeProfileRecord() {
  const registry = readProfileRegistry();
  return (
    registry.profiles.find((p) => p.id === registry.activeProfileId) ??
    registry.profiles[0]
  );
}

export function profileFilenameSlug(name) {
  const slug = String(name ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "profile";
}

export const practiceFileFor = (id = activeProfileId()) =>
  path.join(profileDir(id), "practice.sqlite");

export const sandboxFileFor = (id = activeProfileId()) =>
  path.join(profileDir(id), "sandbox.sqlite");

export const aocFileFor = (id = activeProfileId(), sandbox = sandboxMode()) =>
  path.join(profileDir(id), sandbox ? "sandbox-aoc.sqlite" : "aoc.sqlite");

export const aocWorkspacesRootFor = (
  id = activeProfileId(),
  sandbox = sandboxMode(),
) =>
  path.join(
    profileDir(id),
    sandbox ? "sandbox-aoc-workspaces" : "aoc-workspaces",
  );

export const diagnosticsFileFor = (id = activeProfileId(), sandbox = sandboxMode()) =>
  path.join(
    profileDir(id),
    sandbox ? "sandbox-diagnostics.sqlite" : "diagnostics.sqlite",
  );

export const practiceFile = () =>
  process.env.DUO_DATABASE || practiceFileFor(activeProfileId());
export const sandboxFile = () =>
  process.env.DUO_DATABASE === ":memory:"
    ? ":memory:"
    : process.env.DUO_DATABASE && !sandboxMode()
      ? path.resolve(/* turbopackIgnore: true */ process.env.DUO_DATABASE) + ".sandbox.sqlite"
      : sandboxFileFor(activeProfileId());
export const aocFile = () => {
  if (process.env.DUO_AOC_DATABASE) return process.env.DUO_AOC_DATABASE;
  if (process.env.DUO_DATABASE === ":memory:") return ":memory:";
  if (process.env.DUO_DATABASE) {
    return path.resolve(/* turbopackIgnore: true */ process.env.DUO_DATABASE) + ".aoc.sqlite";
  }
  return aocFileFor(activeProfileId(), sandboxMode());
};
export const aocWorkspacesRoot = () => {
  if (process.env.DUO_AOC_WORKSPACE_DIR) {
    return path.resolve(/* turbopackIgnore: true */ process.env.DUO_AOC_WORKSPACE_DIR);
  }
  if (
    process.env.DUO_AOC_DATABASE === ":memory:" ||
    process.env.DUO_DATABASE === ":memory:"
  ) {
    return path.join(tmpdir(), `cue2code-aoc-workspaces-${process.pid}`);
  }
  if (process.env.DUO_AOC_DATABASE) {
    return path.resolve(/* turbopackIgnore: true */ process.env.DUO_AOC_DATABASE) + ".workspaces";
  }
  if (process.env.DUO_DATABASE) {
    return path.resolve(/* turbopackIgnore: true */ process.env.DUO_DATABASE) + ".aoc-workspaces";
  }
  return aocWorkspacesRootFor(activeProfileId(), sandboxMode());
};
export const backupDir = (id = activeProfileId()) => {
  if (!isValidProfileId(id)) throw new Error("Invalid profile ID.");
  if (process.env.DUO_BACKUP_DIR) {
    const base = path.resolve(/* turbopackIgnore: true */ process.env.DUO_BACKUP_DIR);
    return id === DEFAULT_PROFILE_ID ? base : path.join(base, "profiles", id);
  }
  return path.join(profileDir(id), "backups");
};
export const sandboxMode = () => process.env.DUO_MODE === "test";
const dir = (file) =>
  mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });

export function checkSnapshot(filename) {
  const db = new DatabaseSync(filename, { readOnly: true });
  try {
    if (
      db.prepare("PRAGMA quick_check").get()?.quick_check !== "ok" ||
      db.prepare("PRAGMA foreign_key_check").get()
    )
      throw new Error("SQLite integrity check failed.");
    db.prepare("SELECT id,data FROM attempts LIMIT 1").get();
    db.prepare("SELECT attempt_id,seq FROM events LIMIT 1").get();
    db.prepare("SELECT attempt_id,seq FROM checkpoints LIMIT 1").get();
  } finally {
    db.close();
  }
}

// Publish only a verified snapshot. Restore and manual snapshots never overwrite.
// The rolling daily snapshot replaces only its previous verified file, atomically.
/** @param {string} source @param {string} destination @param {(copy: DatabaseSync) => void} [transform] @param {boolean} replace */
export async function snapshot(
  source,
  destination,
  transform,
  replace = false,
) {
  if (!replace && existsSync(destination))
    throw Object.assign(new Error("Destination already exists (EEXIST)."), {
      code: "EEXIST",
    });
  dir(destination);
  const temp = path.join(
    path.dirname(destination),
    ".snapshot-" + randomUUID(),
  );
  const db = new DatabaseSync(source, { readOnly: true });
  try {
    db.prepare("VACUUM INTO ?").run(temp);
    chmodSync(temp, 0o600);
    if (transform) {
      const copy = new DatabaseSync(temp);
      try {
        copy.exec("PRAGMA journal_mode=DELETE; PRAGMA foreign_keys=ON");
        transform(copy);
      } finally {
        copy.close();
      }
    }
    checkSnapshot(temp);
    if (replace) renameSync(temp, destination);
    else linkSync(temp, destination);
  } finally {
    db.close();
    for (const suffix of ["", "-wal", "-shm", "-journal"])
      rmSync(temp + suffix, { force: true });
  }
}

export async function bootstrapLegacy(legacy) {
  const defaultPractice = practiceFileFor(DEFAULT_PROFILE_ID);
  const defaultSandbox = sandboxFileFor(DEFAULT_PROFILE_ID);
  if (
    process.env.DUO_DATABASE ||
    existsSync(/* turbopackIgnore: true */ defaultPractice) ||
    !existsSync(legacy)
  )
    return;
  const keep = (demo) => (db) => {
    const remove = `SELECT id FROM attempts WHERE COALESCE(json_extract(data,'$.demonstration'),0) ${demo ? "=" : "!="} 0`;
    db.exec(
      `BEGIN; DELETE FROM events WHERE attempt_id IN (${remove}); DELETE FROM checkpoints WHERE attempt_id IN (${remove}); DELETE FROM attempts WHERE id IN (${remove}); ${demo ? "DELETE FROM historical_evidence;" : ""} COMMIT;`,
    );
    if (demo) {
      // A newer legacy snapshot can already contain personal coaching memory.
      // Never carry those derived records or preferences into the sandbox split.
      for (const table of [
        "coaching_memories",
        "coaching_memory_revisions",
        "forgotten_memories",
        "skill_evidence",
        "skill_evidence_search",
        "evidence_corrections",
        "memory_uses",
        "evidence_suppression",
      ]) {
        if (db.prepare("SELECT 1 FROM sqlite_master WHERE name=?").get(table))
          db.exec(`DELETE FROM ${table}`);
      }
    }
  };
  // Both splits come from the same consistent snapshot, including committed WAL data.
  const original = path.join(
    backupDir(DEFAULT_PROFILE_ID),
    "legacy-before-separation.sqlite",
  );
  if (!existsSync(original)) await snapshot(legacy, original);
  if (!existsSync(defaultSandbox))
    await snapshot(original, defaultSandbox, keep(true));
  else {
    // The user may already have used test mode. Preserve those rows and recover
    // the older demo attempts without replacing the sandbox.
    const sandbox = new DatabaseSync(defaultSandbox);
    try {
      sandbox.prepare("ATTACH DATABASE ? AS legacy").run(original);
      sandbox.exec(`BEGIN;
        INSERT OR IGNORE INTO main.attempts SELECT * FROM legacy.attempts WHERE COALESCE(json_extract(data,'$.demonstration'),0) != 0;
        INSERT OR IGNORE INTO main.events SELECT e.* FROM legacy.events e JOIN legacy.attempts a ON a.id=e.attempt_id WHERE COALESCE(json_extract(a.data,'$.demonstration'),0) != 0;
        INSERT OR IGNORE INTO main.checkpoints SELECT e.* FROM legacy.checkpoints e JOIN legacy.attempts a ON a.id=e.attempt_id WHERE COALESCE(json_extract(a.data,'$.demonstration'),0) != 0;
        COMMIT;`);
    } finally {
      sandbox.close();
    }
  }
  await snapshot(original, defaultPractice, keep(false));
}

const backupName =
  /^practice-(?:manual-)?\d{4}-\d{2}-\d{2}(?:-[a-f0-9]{8})?\.sqlite$/;
export function latestBackup(profileId = activeProfileId()) {
  const folder = backupDir(profileId);
  if (!existsSync(/* turbopackIgnore: true */ folder)) return null;
  return (
    readdirSync(/* turbopackIgnore: true */ folder)
      .filter((n) => backupName.test(n))
      .map((name) => ({ name, at: statSync(path.join(folder, name)).mtimeMs }))
      .sort((a, b) => b.at - a.at)[0] ?? null
  );
}

export async function dailyBackup(
  now = new Date(),
  profileId = activeProfileId(),
) {
  const source = process.env.DUO_DATABASE || practiceFileFor(profileId);
  if (!existsSync(/* turbopackIgnore: true */ source)) return null;
  const destination = path.join(
    backupDir(profileId),
    `practice-${now.toISOString().slice(0, 10)}.sqlite`,
  );
  await snapshot(source, destination, undefined, true);
  return destination;
}

export async function manualBackup(profileId = activeProfileId()) {
  const source = process.env.DUO_DATABASE || practiceFileFor(profileId);
  const name = `practice-manual-${new Date().toISOString().slice(0, 10)}-${randomUUID().slice(0, 8)}.sqlite`;
  const destination = path.join(backupDir(profileId), name);
  await snapshot(source, destination);
  return destination;
}
