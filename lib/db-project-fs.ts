import type { SqlDatabase } from "./db";
import type { LanguageId } from "./languages";
import {
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  normalizeProjectPath,
  starterFileContent,
} from "./aoc-project";

export type DbProjectScope = {
  db: SqlDatabase;
  filesTable: "aoc_project_files" | "sc_project_files";
  foldersTable: "aoc_project_folders" | "sc_project_folders";
  metaTable: "aoc_meta" | "sc_meta";
  scopeColumn: "year" | "mission";
  scopeValue: number;
  language: LanguageId;
  /** Prefix inside the table (`"day01/"` for AoC, `""` for Systems Check). */
  pathPrefix: string;
  initMetaKey: string;
  starter: { path: string; content: string };
  fallbackStarterContent?: string;
};

export type DbProjectFilesSnapshot = {
  files: Record<string, string>;
  folders: string[];
};

export function escapeSqlLike(value: string): string {
  return value.replace(/[\\%_]/g, "\\$&");
}

export function ancestorFolders(relPath: string): string[] {
  const parts = relPath.split("/").filter(Boolean);
  const out: string[] = [];
  for (let i = 1; i < parts.length; i++) {
    out.push(parts.slice(0, i).join("/"));
  }
  return out;
}

function toDbPath(scope: DbProjectScope, relPath: string): string {
  return scope.pathPrefix ? `${scope.pathPrefix}${relPath}` : relPath;
}

function fromDbPath(scope: DbProjectScope, dbPath: string): string | null {
  if (!scope.pathPrefix) return dbPath;
  if (!dbPath.startsWith(scope.pathPrefix)) return null;
  return dbPath.slice(scope.pathPrefix.length);
}

function scopeWhereClause(scope: DbProjectScope): {
  clause: string;
  args: Array<string | number>;
} {
  if (scope.pathPrefix) {
    return {
      clause: `${scope.scopeColumn} = ? AND language = ? AND path LIKE ? ESCAPE '\\'`,
      args: [scope.scopeValue, scope.language, `${escapeSqlLike(scope.pathPrefix)}%`],
    };
  }
  return {
    clause: `${scope.scopeColumn} = ? AND language = ?`,
    args: [scope.scopeValue, scope.language],
  };
}

async function isInitialized(scope: DbProjectScope): Promise<boolean> {
  const row = await scope.db.get<{ value: string }>(
    `SELECT value FROM ${scope.metaTable} WHERE key = ?`,
    [scope.initMetaKey],
  );
  return Boolean(row);
}

async function markInitialized(scope: DbProjectScope): Promise<void> {
  await scope.db.run(
    `INSERT INTO ${scope.metaTable}(key, value) VALUES(?, '1') ON CONFLICT(key) DO UPDATE SET value = '1'`,
    [scope.initMetaKey],
  );
}

async function insertAncestorFolders(
  scope: DbProjectScope,
  relPath: string,
  includeSelf = false,
): Promise<void> {
  const parts = relPath.split("/").filter(Boolean);
  const limit = includeSelf ? parts.length : Math.max(0, parts.length - 1);
  for (let i = 1; i <= limit; i++) {
    const folderRel = parts.slice(0, i).join("/");
    await scope.db.run(
      `INSERT OR IGNORE INTO ${scope.foldersTable}(${scope.scopeColumn}, language, path) VALUES(?, ?, ?)`,
      [scope.scopeValue, scope.language, toDbPath(scope, folderRel)],
    );
  }
}

async function fileRowExists(
  scope: DbProjectScope,
  relPath: string,
): Promise<boolean> {
  const row = await scope.db.get(
    `SELECT 1 FROM ${scope.filesTable} WHERE ${scope.scopeColumn} = ? AND language = ? AND path = ?`,
    [scope.scopeValue, scope.language, toDbPath(scope, relPath)],
  );
  return Boolean(row);
}

async function folderExists(
  scope: DbProjectScope,
  relPath: string,
): Promise<boolean> {
  const dbPath = toDbPath(scope, relPath);
  const folderRow = await scope.db.get(
    `SELECT 1 FROM ${scope.foldersTable} WHERE ${scope.scopeColumn} = ? AND language = ? AND path = ?`,
    [scope.scopeValue, scope.language, dbPath],
  );
  if (folderRow) return true;
  const childRow = await scope.db.get(
    `SELECT 1 FROM ${scope.filesTable} WHERE ${scope.scopeColumn} = ? AND language = ? AND path LIKE ? ESCAPE '\\' LIMIT 1`,
    [scope.scopeValue, scope.language, `${escapeSqlLike(`${dbPath}/`)}%`],
  );
  return Boolean(childRow);
}

async function assertNoFileAncestor(
  scope: DbProjectScope,
  relPath: string,
): Promise<void> {
  for (const prefix of ancestorFolders(relPath)) {
    if (await fileRowExists(scope, prefix)) {
      throw new Error(`"${prefix}" is a file, not a folder.`);
    }
  }
}

async function countScopeFiles(scope: DbProjectScope): Promise<number> {
  const where = scopeWhereClause(scope);
  const row = await scope.db.get<{ cnt: number }>(
    `SELECT COUNT(*) AS cnt FROM ${scope.filesTable} WHERE ${where.clause}`,
    where.args,
  );
  return Number(row?.cnt ?? 0);
}

export async function ensureDbProjectSeeded(
  scope: DbProjectScope,
  now = Date.now(),
): Promise<void> {
  if (await isInitialized(scope)) return;

  const where = scopeWhereClause(scope);
  const existingRows = await scope.db.all<{ path: string }>(
    `SELECT path FROM ${scope.filesTable} WHERE ${where.clause}`,
    where.args,
  );
  const hasNonInputFile = existingRows.some((r) => {
    const rel = fromDbPath(scope, r.path);
    return rel !== null && rel !== "input.txt";
  });

  if (!hasNonInputFile) {
    const starterContent = scope.fallbackStarterContent ?? scope.starter.content;
    await insertAncestorFolders(scope, scope.starter.path, false);
    await scope.db.run(
      `INSERT INTO ${scope.filesTable}(${scope.scopeColumn}, language, path, content, updated_at)
       VALUES(?, ?, ?, ?, ?)
       ON CONFLICT(${scope.scopeColumn}, language, path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`,
      [
        scope.scopeValue,
        scope.language,
        toDbPath(scope, scope.starter.path),
        starterContent,
        now,
      ],
    );
  } else {
    for (const r of existingRows) {
      const rel = fromDbPath(scope, r.path);
      if (rel && rel !== "input.txt") {
        await insertAncestorFolders(scope, rel, false);
      }
    }
  }

  await markInitialized(scope);
}

export async function readDbProject(
  scope: DbProjectScope,
): Promise<DbProjectFilesSnapshot> {
  const where = scopeWhereClause(scope);
  const fileRows = await scope.db.all<{ path: string; content: string }>(
    `SELECT path, content FROM ${scope.filesTable} WHERE ${where.clause} ORDER BY path`,
    where.args,
  );
  const folderRows = await scope.db.all<{ path: string }>(
    `SELECT path FROM ${scope.foldersTable} WHERE ${where.clause} ORDER BY path`,
    where.args,
  );

  const rawFiles: Record<string, string> = {};
  for (const row of fileRows) {
    const rel = fromDbPath(scope, row.path);
    if (!rel || rel === "input.txt") continue;
    rawFiles[rel] = row.content;
  }

  const folderSet = new Set<string>();
  for (const row of folderRows) {
    const rel = fromDbPath(scope, row.path);
    if (rel) folderSet.add(rel);
  }

  if (Object.keys(rawFiles).length === 0 && !(await isInitialized(scope))) {
    rawFiles[scope.starter.path] =
      scope.fallbackStarterContent ?? scope.starter.content;
  }

  for (const rel of Object.keys(rawFiles)) {
    for (const anc of ancestorFolders(rel)) {
      folderSet.add(anc);
    }
  }

  const files: Record<string, string> = {};
  for (const k of Object.keys(rawFiles).sort((a, b) => a.localeCompare(b))) {
    files[k] = rawFiles[k];
  }
  const folders = [...folderSet].sort((a, b) => a.localeCompare(b));
  return { files, folders };
}

export async function writeDbProjectFile(
  scope: DbProjectScope,
  rawPath: string,
  content: string,
  now = Date.now(),
): Promise<DbProjectFilesSnapshot> {
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
    throw new Error(`File exceeds max size of ${MAX_FILE_BYTES} bytes.`);
  }
  const rel = normalizeProjectPath(rawPath);
  // Zero-verbatim policy: third-party personal input.txt stays client-side only.
  if (rel === "input.txt") {
    return readDbProject(scope);
  }

  await ensureDbProjectSeeded(scope, now);
  await assertNoFileAncestor(scope, rel);
  if (await folderExists(scope, rel)) {
    throw new Error(`A folder already exists at "${rel}".`);
  }

  const exists = await fileRowExists(scope, rel);
  if (!exists && (await countScopeFiles(scope)) >= MAX_PROJECT_FILES) {
    throw new Error(`Project file limit reached (max ${MAX_PROJECT_FILES} files).`);
  }

  await insertAncestorFolders(scope, rel, false);
  await scope.db.run(
    `INSERT INTO ${scope.filesTable}(${scope.scopeColumn}, language, path, content, updated_at)
     VALUES(?, ?, ?, ?, ?)
     ON CONFLICT(${scope.scopeColumn}, language, path) DO UPDATE SET content = excluded.content, updated_at = excluded.updated_at`,
    [scope.scopeValue, scope.language, toDbPath(scope, rel), content, now],
  );
  return readDbProject(scope);
}

export async function createDbProjectFile(
  scope: DbProjectScope,
  rawPath: string,
  content?: string,
  now = Date.now(),
): Promise<DbProjectFilesSnapshot> {
  const rel = normalizeProjectPath(rawPath);
  if (rel === "input.txt") {
    return readDbProject(scope);
  }

  await ensureDbProjectSeeded(scope, now);
  await assertNoFileAncestor(scope, rel);
  if (await folderExists(scope, rel)) {
    throw new Error(`A folder already exists at "${rel}".`);
  }
  if (await fileRowExists(scope, rel)) {
    throw new Error(`File "${rel}" already exists.`);
  }

  const resolvedContent =
    content !== undefined ? content : starterFileContent(scope.language, rel);
  if (Buffer.byteLength(resolvedContent, "utf8") > MAX_FILE_BYTES) {
    throw new Error(`File exceeds max size of ${MAX_FILE_BYTES} bytes.`);
  }
  if ((await countScopeFiles(scope)) >= MAX_PROJECT_FILES) {
    throw new Error(`Project file limit reached (max ${MAX_PROJECT_FILES} files).`);
  }

  await insertAncestorFolders(scope, rel, false);
  await scope.db.run(
    `INSERT INTO ${scope.filesTable}(${scope.scopeColumn}, language, path, content, updated_at)
     VALUES(?, ?, ?, ?, ?)`,
    [scope.scopeValue, scope.language, toDbPath(scope, rel), resolvedContent, now],
  );
  return readDbProject(scope);
}

export async function createDbProjectFolder(
  scope: DbProjectScope,
  rawPath: string,
  now = Date.now(),
): Promise<DbProjectFilesSnapshot> {
  const rel = normalizeProjectPath(rawPath);
  await ensureDbProjectSeeded(scope, now);

  const parts = rel.split("/").filter(Boolean);
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join("/");
    if (await fileRowExists(scope, prefix)) {
      throw new Error(`A file already exists at "${prefix}".`);
    }
  }

  await insertAncestorFolders(scope, rel, true);
  return readDbProject(scope);
}

export async function renameDbProjectPath(
  scope: DbProjectScope,
  rawOldPath: string,
  rawNewPath: string,
  now = Date.now(),
): Promise<DbProjectFilesSnapshot & { isFolder: boolean }> {
  const oldRel = normalizeProjectPath(rawOldPath);
  const newRel = normalizeProjectPath(rawNewPath);
  if (newRel === "input.txt") {
    throw new Error("input.txt is managed client-side and cannot be overwritten.");
  }
  if (oldRel === newRel) {
    return { ...(await readDbProject(scope)), isFolder: await folderExists(scope, oldRel) };
  }

  await ensureDbProjectSeeded(scope, now);

  const isFile = await fileRowExists(scope, oldRel);
  const isFolder = !isFile && (await folderExists(scope, oldRel));
  if (!isFile && !isFolder) {
    throw new Error(`Path "${oldRel}" does not exist.`);
  }
  if (isFolder && newRel.startsWith(`${oldRel}/`)) {
    throw new Error("Cannot move a folder inside itself.");
  }

  await assertNoFileAncestor(scope, newRel);
  if ((await fileRowExists(scope, newRel)) || (await folderExists(scope, newRel))) {
    throw new Error(`Destination "${newRel}" already exists.`);
  }

  await insertAncestorFolders(scope, newRel, isFolder);

  const oldDbPath = toDbPath(scope, oldRel);
  if (isFolder) {
    const childLike = `${escapeSqlLike(`${oldDbPath}/`)}%`;
    const childFiles = await scope.db.all<{ path: string; content: string }>(
      `SELECT path, content FROM ${scope.filesTable}
       WHERE ${scope.scopeColumn} = ? AND language = ? AND path LIKE ? ESCAPE '\\'`,
      [scope.scopeValue, scope.language, childLike],
    );
    const childFolders = await scope.db.all<{ path: string }>(
      `SELECT path FROM ${scope.foldersTable}
       WHERE ${scope.scopeColumn} = ? AND language = ? AND (path = ? OR path LIKE ? ESCAPE '\\')`,
      [scope.scopeValue, scope.language, oldDbPath, childLike],
    );

    await scope.db.run(
      `DELETE FROM ${scope.filesTable}
       WHERE ${scope.scopeColumn} = ? AND language = ? AND path LIKE ? ESCAPE '\\'`,
      [scope.scopeValue, scope.language, childLike],
    );
    await scope.db.run(
      `DELETE FROM ${scope.foldersTable}
       WHERE ${scope.scopeColumn} = ? AND language = ? AND (path = ? OR path LIKE ? ESCAPE '\\')`,
      [scope.scopeValue, scope.language, oldDbPath, childLike],
    );

    for (const f of childFiles) {
      const relFile = fromDbPath(scope, f.path);
      if (!relFile || relFile === "input.txt") continue;
      const mappedRel = `${newRel}${relFile.slice(oldRel.length)}`;
      await scope.db.run(
        `INSERT INTO ${scope.filesTable}(${scope.scopeColumn}, language, path, content, updated_at)
         VALUES(?, ?, ?, ?, ?)`,
        [scope.scopeValue, scope.language, toDbPath(scope, mappedRel), f.content, now],
      );
    }

    for (const d of childFolders) {
      const relDir = fromDbPath(scope, d.path);
      if (!relDir) continue;
      const mappedDir = `${newRel}${relDir.slice(oldRel.length)}`;
      await scope.db.run(
        `INSERT OR IGNORE INTO ${scope.foldersTable}(${scope.scopeColumn}, language, path)
         VALUES(?, ?, ?)`,
        [scope.scopeValue, scope.language, toDbPath(scope, mappedDir)],
      );
    }
  } else {
    await scope.db.run(
      `UPDATE ${scope.filesTable}
       SET path = ?, updated_at = ?
       WHERE ${scope.scopeColumn} = ? AND language = ? AND path = ?`,
      [toDbPath(scope, newRel), now, scope.scopeValue, scope.language, oldDbPath],
    );
  }

  return { ...(await readDbProject(scope)), isFolder };
}

export async function deleteDbProjectPath(
  scope: DbProjectScope,
  rawTargetPath: string,
  now = Date.now(),
): Promise<DbProjectFilesSnapshot> {
  const rel = normalizeProjectPath(rawTargetPath);
  await ensureDbProjectSeeded(scope, now);

  const dbPath = toDbPath(scope, rel);
  const childLike = `${escapeSqlLike(`${dbPath}/`)}%`;
  await scope.db.run(
    `DELETE FROM ${scope.filesTable}
     WHERE ${scope.scopeColumn} = ? AND language = ? AND (path = ? OR path LIKE ? ESCAPE '\\')`,
    [scope.scopeValue, scope.language, dbPath, childLike],
  );
  await scope.db.run(
    `DELETE FROM ${scope.foldersTable}
     WHERE ${scope.scopeColumn} = ? AND language = ? AND (path = ? OR path LIKE ? ESCAPE '\\')`,
    [scope.scopeValue, scope.language, dbPath, childLike],
  );
  return readDbProject(scope);
}
