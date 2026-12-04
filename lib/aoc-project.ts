import type { LanguageId } from "./languages";

export const MAX_PROJECT_FILES = 200;
export const MAX_FILE_BYTES = 2_000_000;

export type AocProjectSnapshot = {
  year: number;
  day: number;
  language: LanguageId;
  rootDir: string;
  files: Record<string, string>;
  folders: string[];
};

export type AocTreeNode =
  | {
      kind: "folder";
      name: string;
      path: string;
      children: AocTreeNode[];
    }
  | {
      kind: "file";
      name: string;
      path: string;
    };

const VALID_SEGMENT_RE = /^[A-Za-z0-9._-]+$/;
const RESERVED_SEGMENTS = new Set([".cue2code", ".git", ".DS_Store"]);

export function normalizeProjectPath(raw: string): string {
  if (typeof raw !== "string") {
    throw new Error("Project path must be a string.");
  }
  if (/[\u0000-\u001f]/.test(raw)) {
    throw new Error("Project path contains invalid control characters.");
  }
  const slashNormalized = raw.trim().replace(/\\/g, "/");
  const stripped = slashNormalized
    .replace(/^(?:\.\/)+/, "")
    .replace(/^\/+/, "")
    .replace(/\/+$/, "")
    .replace(/\/{2,}/g, "/");

  if (!stripped) {
    throw new Error("Project path cannot be empty.");
  }
  if (stripped.length > 180) {
    throw new Error("Project path is too long (max 180 characters).");
  }

  const segments = stripped.split("/");
  for (const seg of segments) {
    if (!seg || seg === "." || seg === "..") {
      throw new Error("Relative segments '.' and '..' are not allowed in project paths.");
    }
    if (RESERVED_SEGMENTS.has(seg)) {
      throw new Error(`Reserved segment "${seg}" is not allowed in project paths.`);
    }
    if (!VALID_SEGMENT_RE.test(seg)) {
      throw new Error(
        `Invalid path segment "${seg}". Use letters, numbers, '.', '_', or '-'.`,
      );
    }
  }
  return segments.join("/");
}

export function dayFolderName(day: number): string {
  const safeDay = Math.max(1, Math.min(25, Math.floor(day)));
  return `day${String(safeDay).padStart(2, "0")}`;
}

export function defaultEntryPath(language: LanguageId, _day?: number): string {
  return language === "cpp" ? "src/main.cpp" : "src/Main.java";
}

export function commonStarterFiles(_language: LanguageId): Record<string, string> {
  return {};
}

export function dayStarterFile(
  language: LanguageId,
  _day = 1,
): { path: string; content: string } {
  if (language === "cpp") {
    return {
      path: "src/main.cpp",
      content: `int main(int argc, char** argv) {
    return 0;
}
`,
    };
  }

  return {
    path: "src/Main.java",
    content: `public class Main {
    public static void main(String[] args) {

    }
}
`,
  };
}

export function starterFileContent(
  _language: LanguageId,
  rawFilePath: string,
): string {
  const filePath = normalizeProjectPath(rawFilePath);
  const slashIdx = filePath.lastIndexOf("/");
  const dir = slashIdx >= 0 ? filePath.slice(0, slashIdx) : "";
  const filename = slashIdx >= 0 ? filePath.slice(slashIdx + 1) : filePath;
  const lower = filename.toLowerCase();

  if (lower.endsWith(".java")) {
    const className =
      filename.slice(0, -5).replace(/[^A-Za-z0-9_$]/g, "_") || "File";
    // `src/` is the Java source root: files directly inside `src/` live in the default package,
    // while `src/utils/Grid.java` belongs to `package utils;`.
    const pkgDir =
      dir === "src" ? "" : dir.startsWith("src/") ? dir.slice(4) : dir;
    const pkg = pkgDir
      ? `package ${pkgDir
          .split("/")
          .filter(Boolean)
          .join(".")};\n\n`
      : "";
    if (className === "Main" || /^Part\d*$/i.test(className)) {
      return `${pkg}public class ${className} {\n    public static void main(String[] args) {\n\n    }\n}\n`;
    }
    return `${pkg}public class ${className} {\n}\n`;
  }

  if (
    lower.endsWith(".hpp") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hxx") ||
    lower.endsWith(".h")
  ) {
    return `#pragma once\n\n`;
  }

  if (
    lower.endsWith(".cpp") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cxx")
  ) {
    if (lower === "main.cpp" || /^part\d*\.(cpp|cc|cxx)$/i.test(lower)) {
      return `int main(int argc, char** argv) {\n    return 0;\n}\n`;
    }
    return `#include <string>\n#include <vector>\n\n`;
  }

  return "";
}

function stripCommentsAndStrings(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, " ")
    .replace(/"(?:\\.|[^"\\])*"/g, '""');
}

export function inferJavaMainClass(filePath: string, source: string): string {
  const norm = normalizeProjectPath(filePath);
  const clean = stripCommentsAndStrings(source);
  const pkgMatch = /\bpackage\s+([A-Za-z_][\w.]*)\s*;/.exec(clean);
  const pubTypeMatch =
    /\bpublic\s+(?:final\s+|abstract\s+)?(?:class|record|interface|enum)\s+([A-Za-z_$][\w$]*)/.exec(
      clean,
    );
  const baseName = norm.split("/").pop() ?? "Main.java";
  const stem = baseName.replace(/\.java$/i, "") || "Main";
  const className = pubTypeMatch?.[1] || stem;
  return pkgMatch?.[1] ? `${pkgMatch[1]}.${className}` : className;
}

export function hasJavaRunnableMethod(source: string): boolean {
  const clean = stripCommentsAndStrings(source);
  return (
    /\bmain\s*\(/.test(clean) ||
    /\bpart1\s*\(/.test(clean) ||
    /\bpart2\s*\(/.test(clean)
  );
}

export function hasCppMainFunction(source: string): boolean {
  const clean = stripCommentsAndStrings(source);
  return /\b(?:int|auto)\s+main\s*\(/.test(clean);
}

export function hasCppRunnableEntry(source: string): boolean {
  const clean = stripCommentsAndStrings(source);
  return (
    hasCppMainFunction(source) ||
    /\bpart1\s*\(/.test(clean) ||
    /\bpart2\s*\(/.test(clean)
  );
}

export function listRunnableEntries(
  language: LanguageId,
  files: Record<string, string>,
  _preferredDay?: number,
): string[] {
  const candidates = Object.entries(files)
    .filter(([filePath, content]) => {
      const lower = filePath.toLowerCase();
      if (language === "java") {
        return lower.endsWith(".java") && hasJavaRunnableMethod(content);
      }
      return (
        (lower.endsWith(".cpp") ||
          lower.endsWith(".cc") ||
          lower.endsWith(".cxx")) &&
        hasCppRunnableEntry(content)
      );
    })
    .map(([filePath]) => filePath);

  return candidates.sort((a, b) => {
    const aIsDefault =
      a === "src/Main.java" || a === "src/main.cpp" ? 0 : 1;
    const bIsDefault =
      b === "src/Main.java" || b === "src/main.cpp" ? 0 : 1;
    if (aIsDefault !== bIsDefault) return aIsDefault - bIsDefault;

    const aInSrc = a.startsWith("src/") ? 0 : 1;
    const bInSrc = b.startsWith("src/") ? 0 : 1;
    if (aInSrc !== bInSrc) return aInSrc - bInSrc;

    const aBase = (a.split("/").pop() ?? "").toLowerCase();
    const bBase = (b.split("/").pop() ?? "").toLowerCase();
    const aEntryRank =
      aBase === "main.java" || aBase === "main.cpp" ? 0 : 1;
    const bEntryRank =
      bBase === "main.java" || bBase === "main.cpp" ? 0 : 1;
    if (aEntryRank !== bEntryRank) return aEntryRank - bEntryRank;

    return a.localeCompare(b);
  });
}

export function selectCppCompileSources(
  entryPath: string,
  files: Record<string, string>,
): string[] {
  const normEntry = normalizeProjectPath(entryPath);
  const out = [normEntry];

  for (const [filePath, content] of Object.entries(files).sort(([a], [b]) =>
    a.localeCompare(b),
  )) {
    const norm = normalizeProjectPath(filePath);
    if (norm === normEntry) continue;
    const lower = norm.toLowerCase();
    if (
      !lower.endsWith(".cpp") &&
      !lower.endsWith(".cc") &&
      !lower.endsWith(".cxx")
    ) {
      continue;
    }
    // Avoid duplicate main() symbol errors across runnable files.
    if (hasCppMainFunction(content)) continue;
    out.push(norm);
  }
  return out;
}

/**
 * Tokenize CLI arguments cleanly without invoking a shell. Supports whitespace
 * separation, single quotes ('...'), double quotes ("..."), and backslash escapes.
 */
export function parseShellArgs(raw: string): string[] {
  const args: string[] = [];
  let cur = "";
  let inSingle = false;
  let inDouble = false;
  let hasToken = false;

  for (let i = 0; i < raw.length; i++) {
    const ch = raw[i];
    if (inSingle) {
      if (ch === "'") {
        inSingle = false;
      } else {
        cur += ch;
      }
      hasToken = true;
      continue;
    }
    if (inDouble) {
      if (ch === '"') {
        inDouble = false;
      } else if (ch === "\\" && i + 1 < raw.length) {
        i += 1;
        cur += raw[i];
      } else {
        cur += ch;
      }
      hasToken = true;
      continue;
    }
    if (/\s/.test(ch)) {
      if (hasToken) {
        args.push(cur);
        cur = "";
        hasToken = false;
      }
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      hasToken = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      hasToken = true;
      continue;
    }
    if (ch === "\\" && i + 1 < raw.length) {
      i += 1;
      cur += raw[i];
      hasToken = true;
      continue;
    }
    cur += ch;
    hasToken = true;
  }

  if (hasToken) {
    args.push(cur);
  }
  return args;
}

export function buildFileTree(
  files: Record<string, string>,
  folders: string[] = [],
): AocTreeNode[] {
  type FolderBucket = {
    name: string;
    path: string;
    folders: Map<string, FolderBucket>;
    files: Array<{ kind: "file"; name: string; path: string }>;
  };

  const root: FolderBucket = {
    name: "",
    path: "",
    folders: new Map(),
    files: [],
  };

  const ensureFolder = (folderPath: string): FolderBucket => {
    const parts = folderPath.split("/").filter(Boolean);
    let curr = root;
    let accum = "";
    for (const part of parts) {
      accum = accum ? `${accum}/${part}` : part;
      let next = curr.folders.get(part);
      if (!next) {
        next = { name: part, path: accum, folders: new Map(), files: [] };
        curr.folders.set(part, next);
      }
      curr = next;
    }
    return curr;
  };

  for (const folder of folders) {
    if (!folder) continue;
    ensureFolder(normalizeProjectPath(folder));
  }

  for (const rawPath of Object.keys(files)) {
    const norm = normalizeProjectPath(rawPath);
    const parts = norm.split("/");
    const fileName = parts.pop()!;
    const parent = parts.length > 0 ? ensureFolder(parts.join("/")) : root;
    parent.files.push({ kind: "file", name: fileName, path: norm });
  }

  const toNodes = (bucket: FolderBucket): AocTreeNode[] => {
    const folderNodes: AocTreeNode[] = [...bucket.folders.values()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((sub) => ({
        kind: "folder",
        name: sub.name,
        path: sub.path,
        children: toNodes(sub),
      }));
    const fileNodes: AocTreeNode[] = [...bucket.files].sort((a, b) =>
      a.name.localeCompare(b.name),
    );
    return [...folderNodes, ...fileNodes];
  };

  return toNodes(root);
}

export function editorLanguageForPath(
  filePath: string,
  fallback: LanguageId,
): { monacoLanguage: string; supportsLsp: boolean } {
  const lower = filePath.toLowerCase();
  if (lower.endsWith(".java")) {
    return { monacoLanguage: "java", supportsLsp: fallback === "java" };
  }
  if (
    lower.endsWith(".cpp") ||
    lower.endsWith(".cc") ||
    lower.endsWith(".cxx") ||
    lower.endsWith(".hpp") ||
    lower.endsWith(".hh") ||
    lower.endsWith(".hxx") ||
    lower.endsWith(".h")
  ) {
    return { monacoLanguage: "cpp", supportsLsp: fallback === "cpp" };
  }
  if (lower.endsWith(".json")) {
    return { monacoLanguage: "json", supportsLsp: false };
  }
  if (lower.endsWith(".md")) {
    return { monacoLanguage: "markdown", supportsLsp: false };
  }
  return { monacoLanguage: "plaintext", supportsLsp: false };
}
