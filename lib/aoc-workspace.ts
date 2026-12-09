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
  dayFolderName,
  dayStarterFile,
  defaultEntryPath,
  MAX_FILE_BYTES,
  MAX_PROJECT_FILES,
  normalizeProjectPath,
  starterFileContent,
  type AocProjectSnapshot,
} from "./aoc-project";
import { AOC_YEAR } from "./aoc-types";
import { aocWorkspacesRoot } from "./practice-storage.mjs";

const IGNORED_NAMES = new Set([".DS_Store", ".git", ".cue2code", "node_modules"]);

export function projectDirFor(
  day: number,
  language: LanguageId,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): string {
  return path.resolve(rootBase, String(year), dayFolderName(day), language);
}

export function resolveSafeWorkspacePath(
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

export function readWorkspaceSnapshot(
  day: number,
  language: LanguageId,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const rawFiles: Record<string, string> = {};
  const folders: string[] = [];
  walkWorkspaceDir(rootDir, "", rawFiles, folders);

  const sortedFiles: Record<string, string> = {};
  for (const k of Object.keys(rawFiles).sort((a, b) => a.localeCompare(b))) {
    sortedFiles[k] = rawFiles[k];
  }

  return {
    year,
    day,
    language,
    rootDir,
    files: sortedFiles,
    folders: folders.sort((a, b) => a.localeCompare(b)),
  };
}

function mapLegacyFilePath(
  language: LanguageId,
  rawPath: string,
  content: string,
): string {
  const norm = normalizeProjectPath(rawPath);
  // Previous VFS stored customized legacy Solution.java under dayNN/Solution.java
  // without a package declaration; put default-package Java files under src/.
  if (
    language === "java" &&
    !norm.includes("/") &&
    norm.toLowerCase().endsWith(".java") &&
    !/\bpackage\s+[A-Za-z_][\w.]*\s*;/.test(content)
  ) {
    return `src/${norm}`;
  }
  const dayMatch = /^day\d{2}\/(.+)$/.exec(norm);
  if (dayMatch) {
    const inner = dayMatch[1];
    if (
      language === "java" &&
      !inner.includes("/") &&
      !/\bpackage\s+[A-Za-z_][\w.]*\s*;/.test(content)
    ) {
      return `src/${inner}`;
    }
    if (language === "cpp" && !inner.includes("/")) {
      return `src/${inner}`;
    }
  }
  return norm;
}

export function ensureDayWorkspace(
  day: number,
  language: LanguageId,
  opts: {
    year?: number;
    rootBase?: string;
    puzzleInput?: string;
    legacyCustomFiles?: Record<string, string>;
    alreadyInitialized?: boolean;
  } = {},
): AocProjectSnapshot {
  const year = opts.year ?? AOC_YEAR;
  const rootBase = opts.rootBase ?? aocWorkspacesRoot();
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });

  const current = readWorkspaceSnapshot(day, language, year, rootBase);
  const existingCodeKeys = Object.keys(current.files).filter(
    (k) => k !== "input.txt",
  );

  if (!opts.alreadyInitialized && existingCodeKeys.length === 0) {
    mkdirSync(path.join(rootDir, "src"), { recursive: true });
    const legacyEntries = Object.entries(opts.legacyCustomFiles ?? {});
    if (legacyEntries.length > 0) {
      for (const [legacyPath, legacyContent] of legacyEntries) {
        const mappedRel = mapLegacyFilePath(language, legacyPath, legacyContent);
        const { abs } = resolveSafeWorkspacePath(rootDir, mappedRel);
        mkdirSync(path.dirname(abs), { recursive: true });
        writeFileSync(abs, legacyContent, "utf8");
      }
    } else {
      const starter = dayStarterFile(language, day);
      const { abs } = resolveSafeWorkspacePath(rootDir, starter.path);
      mkdirSync(path.dirname(abs), { recursive: true });
      writeFileSync(abs, starter.content, "utf8");
    }

    const inputAbs = path.join(rootDir, "input.txt");
    writeFileSync(inputAbs, opts.puzzleInput ?? "", "utf8");
  } else if (opts.puzzleInput) {
    const inputAbs = path.join(rootDir, "input.txt");
    const existingInput = existsSync(inputAbs)
      ? readFileSync(inputAbs, "utf8")
      : undefined;
    if (existingInput === undefined || existingInput.length === 0) {
      writeFileSync(inputAbs, opts.puzzleInput, "utf8");
    }
  }

  return readWorkspaceSnapshot(day, language, year, rootBase);
}

export function syncPuzzleInputToWorkspace(
  day: number,
  language: LanguageId,
  input: string,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): void {
  const rootDir = projectDirFor(day, language, year, rootBase);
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

export function writeWorkspaceFile(
  day: number,
  language: LanguageId,
  rawPath: string,
  content: string,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  if (Buffer.byteLength(content, "utf8") > MAX_FILE_BYTES) {
    throw new Error(`File exceeds max size of ${MAX_FILE_BYTES} bytes.`);
  }
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel, abs } = resolveSafeWorkspacePath(rootDir, rawPath);

  assertNoFileAncestor(rootDir, rel);
  if (existsSync(abs) && lstatSync(abs).isDirectory()) {
    throw new Error(`A folder already exists at "${rel}".`);
  }

  if (!existsSync(abs)) {
    const snapshot = readWorkspaceSnapshot(day, language, year, rootBase);
    if (Object.keys(snapshot.files).length >= MAX_PROJECT_FILES) {
      throw new Error(
        `Project file limit reached (max ${MAX_PROJECT_FILES} files).`,
      );
    }
  }

  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, content, "utf8");
  return readWorkspaceSnapshot(day, language, year, rootBase);
}

export function createWorkspaceFile(
  day: number,
  language: LanguageId,
  rawPath: string,
  content?: string,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel, abs } = resolveSafeWorkspacePath(rootDir, rawPath);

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
  const snapshot = readWorkspaceSnapshot(day, language, year, rootBase);
  if (Object.keys(snapshot.files).length >= MAX_PROJECT_FILES) {
    throw new Error(
      `Project file limit reached (max ${MAX_PROJECT_FILES} files).`,
    );
  }

  mkdirSync(path.dirname(abs), { recursive: true });
  writeFileSync(abs, resolvedContent, "utf8");
  return readWorkspaceSnapshot(day, language, year, rootBase);
}

export function createWorkspaceFolder(
  day: number,
  language: LanguageId,
  rawPath: string,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel, abs } = resolveSafeWorkspacePath(rootDir, rawPath);

  const parts = rel.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const prefix = parts.slice(0, i).join("/");
    const absPrefix = path.resolve(rootDir, prefix);
    if (existsSync(absPrefix) && lstatSync(absPrefix).isFile()) {
      throw new Error(`A file already exists at "${prefix}".`);
    }
  }

  mkdirSync(abs, { recursive: true });
  return readWorkspaceSnapshot(day, language, year, rootBase);
}

export function renameWorkspacePath(
  day: number,
  language: LanguageId,
  rawOldPath: string,
  rawNewPath: string,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { rel: oldRel, abs: oldAbs } = resolveSafeWorkspacePath(
    rootDir,
    rawOldPath,
  );
  const { rel: newRel, abs: newAbs } = resolveSafeWorkspacePath(
    rootDir,
    rawNewPath,
  );
  if (oldRel === newRel) {
    return readWorkspaceSnapshot(day, language, year, rootBase);
  }
  if (!existsSync(oldAbs)) {
    throw new Error(`Path "${oldRel}" does not exist.`);
  }
  const oldIsDir = lstatSync(oldAbs).isDirectory();
  if (oldIsDir && newRel.startsWith(`${oldRel}/`)) {
    throw new Error("Cannot move a folder inside itself.");
  }
  assertNoFileAncestor(rootDir, newRel);
  if (existsSync(newAbs)) {
    throw new Error(`Destination "${newRel}" already exists.`);
  }

  mkdirSync(path.dirname(newAbs), { recursive: true });
  renameSync(oldAbs, newAbs);
  return readWorkspaceSnapshot(day, language, year, rootBase);
}

export function deleteWorkspacePath(
  day: number,
  language: LanguageId,
  rawTargetPath: string,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  const rootDir = projectDirFor(day, language, year, rootBase);
  mkdirSync(rootDir, { recursive: true });
  const { abs } = resolveSafeWorkspacePath(rootDir, rawTargetPath);
  if (abs === path.resolve(rootDir)) {
    throw new Error("Cannot delete the workspace root.");
  }
  rmSync(abs, { recursive: true, force: true });
  return readWorkspaceSnapshot(day, language, year, rootBase);
}

export function resetWorkspaceStarter(
  day: number,
  language: LanguageId,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): AocProjectSnapshot {
  const starter = dayStarterFile(language, day);
  return writeWorkspaceFile(
    day,
    language,
    starter.path,
    starter.content,
    year,
    rootBase,
  );
}

export function workspaceHasCustomCode(
  day: number,
  year = AOC_YEAR,
  rootBase = aocWorkspacesRoot(),
): boolean {
  for (const language of ALL_LANGUAGE_IDS) {
    const rootDir = projectDirFor(day, language, year, rootBase);
    if (!existsSync(rootDir)) continue;
    const files: Record<string, string> = {};
    const folders: string[] = [];
    walkWorkspaceDir(rootDir, "", files, folders);
    const starter = dayStarterFile(language, day);
    const expectedEntry = defaultEntryPath(language, day);
    for (const [rel, content] of Object.entries(files)) {
      if (rel === "input.txt") continue;
      if (rel !== expectedEntry) return true;
      if (content.trim() !== starter.content.trim()) return true;
    }
  }
  return false;
}
