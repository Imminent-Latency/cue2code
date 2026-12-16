import { detectFileLanguage } from "@cue2code/code-editor";
import { languageConfig, type LanguageId } from "./languages";
import {
  buildFileTree,
  normalizeProjectPath,
  type FileTreeNode,
} from "./file-tree";

export { buildFileTree, normalizeProjectPath };
export type AocTreeNode = FileTreeNode;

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

export function dayFolderName(day: number): string {
  const safeDay = Math.max(1, Math.min(25, Math.floor(day)));
  return `day${String(safeDay).padStart(2, "0")}`;
}

export function defaultEntryPath(language: LanguageId, _day?: number): string {
  return languageConfig(language).aocEntryPath;
}

export function commonStarterFiles(_language: LanguageId): Record<string, string> {
  return {};
}

export function dayStarterFile(
  language: LanguageId,
  _day = 1,
): { path: string; content: string } {
  switch (language) {
    case "cpp":
      return {
        path: "src/main.cpp",
        content: `int main(int argc, char** argv) {\n    return 0;\n}\n`,
      };
    case "python":
      return {
        path: "src/main.py",
        content: `import sys\nfrom pathlib import Path\n\ndef main() -> None:\n    raw = Path("input.txt").read_text() if Path("input.txt").exists() else sys.stdin.read()\n    lines = raw.splitlines()\n    print(len(lines))\n\nif __name__ == "__main__":\n    main()\n`,
      };
    case "javascript":
      return {
        path: "src/main.js",
        content: `function main() {\n  console.log("day ready");\n}\n\nmain();\n`,
      };
    case "typescript":
      return {
        path: "src/main.ts",
        content: `function main(): void {\n  console.log("day ready");\n}\n\nmain();\n`,
      };
    case "rust":
      return {
        path: "src/main.rs",
        content: `fn main() {\n    println!("day ready");\n}\n`,
      };
    case "csharp":
      return {
        path: "src/Program.cs",
        content: `using System;\nusing System.IO;\n\nstring raw = File.Exists("input.txt") ? File.ReadAllText("input.txt") : Console.In.ReadToEnd();\nstring[] lines = raw.Split('\\n', StringSplitOptions.RemoveEmptyEntries);\nConsole.WriteLine(lines.Length);\n`,
      };
    case "java":
    default:
      return {
        path: "src/Main.java",
        content: `public class Main {\n    public static void main(String[] args) {\n\n    }\n}\n`,
      };
  }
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

  if (lower.endsWith(".py")) {
    return `def main() -> None:\n    pass\n\nif __name__ == "__main__":\n    main()\n`;
  }
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) {
    return `export function helper() {\n  return 0;\n}\n`;
  }
  if (lower.endsWith(".ts") || lower.endsWith(".mts")) {
    return `export function helper(): number {\n  return 0;\n}\n`;
  }
  if (lower.endsWith(".rs")) {
    if (lower === "main.rs") {
      return `fn main() {\n    \n}\n`;
    }
    return `pub fn helper() -> i64 {\n    0\n}\n`;
  }
  if (lower.endsWith(".cs")) {
    const className =
      filename.slice(0, -3).replace(/[^A-Za-z0-9_]/g, "_") || "File";
    if (lower === "program.cs" || /^part\d*\.cs$/i.test(lower)) {
      return `using System;\n\nConsole.WriteLine("ready");\n`;
    }
    return `namespace SolutionLib;\n\npublic static class ${className}\n{\n    public static long Helper() => 0;\n}\n`;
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
  const defaultEntry = defaultEntryPath(language);
  const candidates = Object.entries(files)
    .filter(([filePath, content]) => {
      const lower = filePath.toLowerCase();
      switch (language) {
        case "java":
          return lower.endsWith(".java") && hasJavaRunnableMethod(content);
        case "cpp":
          return (
            (lower.endsWith(".cpp") ||
              lower.endsWith(".cc") ||
              lower.endsWith(".cxx")) &&
            hasCppRunnableEntry(content)
          );
        case "python":
          return (
            lower.endsWith(".py") &&
            (/\bif\s+__name__\s*==/.test(content) || /\bdef\s+(main|part1|part2)\s*\(/.test(content) || filePath === defaultEntry)
          );
        case "javascript":
          return lower.endsWith(".js") || lower.endsWith(".mjs");
        case "typescript":
          return lower.endsWith(".ts") || lower.endsWith(".mts");
        case "rust":
          return lower.endsWith(".rs") && (/\bfn\s+(main|part1|part2)\s*\(/.test(content) || filePath === defaultEntry);
        case "csharp":
          return (
            lower.endsWith(".cs") &&
            (/\bstatic\b[\s\S]*\bMain\s*\(/.test(content) ||
              /\bConsole\.(?:Write|Read)/.test(content) ||
              filePath === defaultEntry)
          );
      }
    })
    .map(([filePath]) => filePath);

  return candidates.sort((a, b) => {
    const aIsDefault = a === defaultEntry ? 0 : 1;
    const bIsDefault = b === defaultEntry ? 0 : 1;
    if (aIsDefault !== bIsDefault) return aIsDefault - bIsDefault;

    const aInSrc = a.startsWith("src/") ? 0 : 1;
    const bInSrc = b.startsWith("src/") ? 0 : 1;
    if (aInSrc !== bInSrc) return aInSrc - bInSrc;

    const aBase = (a.split("/").pop() ?? "").toLowerCase();
    const bBase = (b.split("/").pop() ?? "").toLowerCase();
    const aEntryRank =
      aBase.startsWith("main.") || aBase === "program.cs" ? 0 : 1;
    const bEntryRank =
      bBase.startsWith("main.") || bBase === "program.cs" ? 0 : 1;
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

export function editorLanguageForPath(
  filePath: string,
  fallback: LanguageId,
  content?: string,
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
  if (lower.endsWith(".py") || lower.endsWith(".pyw") || lower.endsWith(".pyi")) {
    return { monacoLanguage: "python", supportsLsp: fallback === "python" };
  }
  if (
    lower.endsWith(".js") ||
    lower.endsWith(".mjs") ||
    lower.endsWith(".cjs") ||
    lower.endsWith(".jsx")
  ) {
    return { monacoLanguage: "javascript", supportsLsp: fallback === "javascript" };
  }
  if (
    lower.endsWith(".ts") ||
    lower.endsWith(".mts") ||
    lower.endsWith(".cts") ||
    lower.endsWith(".tsx")
  ) {
    return { monacoLanguage: "typescript", supportsLsp: fallback === "typescript" };
  }
  if (lower.endsWith(".rs")) {
    return { monacoLanguage: "rust", supportsLsp: fallback === "rust" };
  }
  if (lower.endsWith(".cs")) {
    return { monacoLanguage: "csharp", supportsLsp: fallback === "csharp" };
  }
  return {
    monacoLanguage: detectFileLanguage(filePath, content).monacoLanguage,
    supportsLsp: false,
  };
}
