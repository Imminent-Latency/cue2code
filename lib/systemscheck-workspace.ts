import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { ALL_LANGUAGE_IDS, type LanguageId } from "./languages";
import {
  dayStarterFile,
  defaultEntryPath,
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  normalizeProjectPath,
  starterFileContent,
} from "./aoc-project";
import { aocWorkspacesRoot } from "./practice-storage.mjs";
import {
  missionFolderName,
  systemsCheckStarterSource,
  type SystemsCheckProjectSnapshot,
} from "./systemscheck-types";

const IGNORED_NAMES = new Set([".DS_Store", ".git", ".cue2code", "node_modules"]);

export function scProjectDirFor(
  mission: number,
  language: LanguageId,
  rootBase = aocWorkspacesRoot(),
): string {
  return path.resolve(
    rootBase,
    "systemscheck",
    missionFolderName(mission),
    language,
  );
}

export function resolveSafeScWorkspacePath(
  projectDir: string,
  rawPath: string,
): { rel: string; abs: string } {
  const rel = normalizeProjectPath(rawPath);
  const root = path.resolve(projectDir);
  const abs = path.resolve(root, rel);
  if (abs !== root && !abs.startsWith(root + path.sep)) {
    throw new Error(`Path "${rawPath}" resolves outside the workspace.`);
  }
  return { rel, abs };
}

function isBinaryOrOversized(absPath: string, size: number): boolean {
  if (size > MAX_FILE_BYTES) return true;
  if (absPath.toLowerCase().endsWith(".class")) return true;
  const buf = readFileSync(absPath);
  return buf.includes(0);
}

function walkWorkspaceDir(
  rootDir: string,
  relPrefix: string,
  files: Record<string, string>,
  folders: string[],
): void {
  const currentDir = relPrefix ? path.join(rootDir, relPrefix) : rootDir;
  let entries: string[];
  try {
    entries = readdirSync(currentDir).sort((a, b) => a.localeCompare(b));
  } catch {
    return;
  }

  for (const name of entries) {
    if (IGNORED_NAMES.has(name)) continue;
    const rel = relPrefix ? `${relPrefix}/${name}` : name;
    const abs = path.join(currentDir, name);
    let stat;
    try {
      stat = lstatSync(abs);
    } catch {
      continue;
    }
    if (stat.isSymbolicLink()) continue;
    if (stat.isDirectory()) {
      folders.push(rel);
      walkWorkspaceDir(rootDir, rel, files, folders);
    } else if (stat.isFile()) {
      try {
        if (isBinaryOrOversized(abs, stat.size)) continue;
        files[rel] = readFileSync(abs, "utf8");
      } catch {
        /* Skip unreadable files cleanly. */
      }
    }
  }
}

export function scMissionStarterFile(
  language: LanguageId,
  mission = 1,
): { path: string; content: string } {
  const base = dayStarterFile(language, mission);
  return {
    path: base.path,
    content: systemsCheckStarterSource(language, mission),
  };
}

export function readScWorkspaceSnapshot(
  mission: number,
  language: LanguageId,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const rawFiles: Record<string, string> = {};
  const folders: string[] = [];
  walkWorkspaceDir(rootDir, "", rawFiles, folders);

  const sortedFiles: Record<string, string> = {};
  for (const k of Object.keys(rawFiles).sort((a, b) => a.localeCompare(b))) {
    sortedFiles[k] = rawFiles[k];
  }

  return {
    mission,
    language,
    rootDir,
    files: sortedFiles,
    folders: folders.sort((a, b) => a.localeCompare(b)),
  };
}

export function ensureScMissionWorkspace(
  mission: number,
  language: LanguageId,
  opts: {
    rootBase?: string;
    puzzleInput?: string;
    alreadyInitialized?: boolean;
  } = {},
): SystemsCheckProjectSnapshot {
  const rootBase = opts.rootBase ?? aocWorkspacesRoot();
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });

  const current = readScWorkspaceSnapshot(mission, language, rootBase);
  const existingCodeKeys = Object.keys(current.files).filter(
    (k) => k !== "input.txt",
  );

  if (!opts.alreadyInitialized && existingCodeKeys.length === 0) {
    mkdirSync(path.join(rootDir, "src"), { recursive: true });
    const starter = scMissionStarterFile(language, mission);
    const { abs } = resolveSafeScWorkspacePath(rootDir, starter.path);
    mkdirSync(path.dirname(abs), { recursive: true });
    writeFileSync(abs, starter.content, "utf8");
    writeFileSync(path.join(rootDir, "input.txt"), opts.puzzleInput ?? "", "utf8");
  } else if (opts.puzzleInput) {
    const inputAbs = path.join(rootDir, "input.txt");
    const existingInput = existsSync(inputAbs)
      ? readFileSync(inputAbs, "utf8")
      : undefined;
    if (existingInput === undefined || existingInput.length === 0) {
      writeFileSync(inputAbs, opts.puzzleInput, "utf8");
    }
  }

  return readScWorkspaceSnapshot(mission, language, rootBase);
}

export function syncScInputToWorkspace(
  mission: number,
  language: LanguageId,
  input: string,
  rootBase = aocWorkspacesRoot(),
): void {
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  writeFileSync(path.join(rootDir, "input.txt"), input, "utf8");
}

function assertNoFileAncestor(rootDir: string, rel: string) {
  const parts = rel.split("/");
  for (let i = 1; i < parts.length; i++) {
    const prefix = parts.slice(0, i).join("/");
    const absPrefix = path.resolve(rootDir, prefix);
    if (existsSync(absPrefix) && lstatSync(absPrefix).isFile()) {
      throw new Error(`"${prefix}" is a file, not a folder.`);
    }
  }
}

export function writeScWorkspaceFile(
  mission: number,
  language: LanguageId,
  rawPath: string,
  content: string,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
    throw new Error(`File exceeds max size of ${MAX_FILE_BYTES} bytes.`);
  }
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel, abs } = resolveSafeScWorkspacePath(rootDir, rawPath);

  assertNoFileAncestor(rootDir, rel);
  if (existsSync(abs) && lstatSync(abs).isDirectory()) {
    throw new Error(`A folder already exists at "${rel}".`);
  }
  if (!existsSync(abs)) {
    const snapshot = readScWorkspaceSnapshot(mission, language, rootBase);
    if (Object.keys(snapshot.files).length >= MAX_PROJECT_FILES) {
      throw new Error(`Project file limit reached (max ${MAX_PROJECT_FILES} files).`);
    }
  }
  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return readScWorkspaceSnapshot(mission, language, rootBase);
}

export function createScWorkspaceFile(
  mission: number,
  language: LanguageId,
  rawPath: string,
  content?: string,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel, abs } = resolveSafeScWorkspacePath(rootDir, rawPath);

  assertNoFileAncestor(rootDir, rel);
  if (existsSync(abs)) {
    if (lstatSync(abs).isDirectory()) {
      throw new Error(`A folder already exists at "${rel}".`);
    }
    throw new Error(`File "${rel}" already exists.`);
  }

  const resolvedContent =
    content !== undefined ? content : starterFileContent(language, rel);
  if (Buffer.byteLength(resolvedContent, "utf8") > MAX_FILE_BYTES) {
    throw new Error(`File exceeds max size of ${MAX_FILE_BYTES} bytes.`);
  }
  const snapshot = readScWorkspaceSnapshot(mission, language, rootBase);
  if (Object.keys(snapshot.files).length >= MAX_PROJECT_FILES) {
    throw new Error(`Project file limit reached (max ${MAX_PROJECT_FILES} files).`);
  }

  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, resolvedContent, "utf8");
  return readScWorkspaceSnapshot(mission, language, rootBase);
}

export function createScWorkspaceFolder(
  mission: number,
  language: LanguageId,
  rawPath: string,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel, abs } = resolveSafeScWorkspacePath(rootDir, rawPath);

  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join("/");
    const absPrefix = path.resolve(rootDir, prefix);
    if (existsSync(absPrefix) && lstatSync(absPrefix).isFile()) {
      throw new Error(`A file already exists at "${prefix}".`);
    }
  }

  mkdirSync(abs, { recursive: true });
  return readScWorkspaceSnapshot(mission, language, rootBase);
}

export function renameScWorkspacePath(
  mission: number,
  language: LanguageId,
  rawOldPath: string,
  rawNewPath: string,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel: oldRel, abs: oldAbs } = resolveSafeScWorkspacePath(
    rootDir,
    rawOldPath,
  );
  const { rel: newRel, abs: newAbs } = resolveSafeScWorkspacePath(
    rootDir,
    rawNewPath,
  );
  if (oldRel === newRel) {
    return readScWorkspaceSnapshot(mission, language, rootBase);
  }
  if (!existsSync(oldAbs)) {
    throw new Error(`Path "${oldRel}" does not exist.`);
  }
  if (lstatSync(oldAbs).isDirectory() && newRel.startsWith(`${oldRel}/`)) {
    throw new Error("Cannot move a folder inside itself.");
  }
  assertNoFileAncestor(rootDir, newRel);
  if (existsSync(newAbs)) {
    throw new Error(`Destination "${newRel}" already exists.`);
  }

  mkdirSync(path.dirname(newAbs), { recursive: true });
  renameSync(oldAbs, newAbs);
  return readScWorkspaceSnapshot(mission, language, rootBase);
}

export function deleteScWorkspacePath(
  mission: number,
  language: LanguageId,
  rawTargetPath: string,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  const rootDir = scProjectDirFor(mission, language, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { abs } = resolveSafeScWorkspacePath(rootDir, rawTargetPath);
  if (abs === path.resolve(rootDir)) {
    throw new Error("Cannot delete the workspace root.");
  }
  rmSync(abs, { recursive: true, force: true });
  return readScWorkspaceSnapshot(mission, language, rootBase);
}

export function resetScWorkspaceStarter(
  mission: number,
  language: LanguageId,
  rootBase = aocWorkspacesRoot(),
): SystemsCheckProjectSnapshot {
  const starter = scMissionStarterFile(language, mission);
  return writeScWorkspaceFile(
    mission,
    language,
    starter.path,
    starter.content,
    rootBase,
  );
}

export function scWorkspaceHasCustomCode(
  mission: number,
  rootBase = aocWorkspacesRoot(),
): boolean {
  for (const language of ALL_LANGUAGE_IDS) {
    const rootDir = scProjectDirFor(mission, language, rootBase);
    if (!existsSync(rootDir)) continue;
    const files: Record<string, string> = {};
    const folders: string[] = [];
    walkWorkspaceDir(rootDir, "", files, folders);
    const starter = scMissionStarterFile(language, mission);
    const expectedEntry = defaultEntryPath(language, mission);
    for (const [rel, content] of Object.entries(files)) {
      if (rel === "input.txt") continue;
      if (rel !== expectedEntry) return true;
      if (content.trim() !== starter.content.trim()) return true;
    }
  }
  return false;
}
