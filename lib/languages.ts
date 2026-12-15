import { z } from "zod";
import { PROMPTBOOK_NAME } from "./promptbook";

export const ALL_LANGUAGE_IDS = [
  "java",
  "cpp",
  "python",
  "javascript",
  "typescript",
  "rust",
  "csharp",
] as const;

export type LanguageId = (typeof ALL_LANGUAGE_IDS)[number];
export const DEFAULT_LANGUAGE: LanguageId = "java";
export const languageIdSchema = z.enum(ALL_LANGUAGE_IDS);
export const PREFERRED_LANGUAGE_KEY = "c2c-preferred-language";

export type CanonicalFilename =
  | "Solution.java"
  | "solution.cpp"
  | "solution.py"
  | "solution.js"
  | "solution.ts"
  | "solution.rs"
  | "Solution.cs";

export const CANONICAL_FILENAMES = [
  "Solution.java",
  "solution.cpp",
  "solution.py",
  "solution.js",
  "solution.ts",
  "solution.rs",
  "Solution.cs",
] as const;

export type LanguageConfig = {
  id: LanguageId;
  label: string;
  shortLabel: string;
  badge: string;
  profileLabel: string;
  leetcodeSlug:
    | "java"
    | "cpp"
    | "python3"
    | "javascript"
    | "typescript"
    | "rust"
    | "csharp";
  monacoLanguage:
    | "java"
    | "cpp"
    | "python"
    | "javascript"
    | "typescript"
    | "rust"
    | "csharp";
  filename: CanonicalFilename;
  aocEntryPath: string;
  fence:
    | "java"
    | "cpp"
    | "python"
    | "javascript"
    | "typescript"
    | "rust"
    | "csharp";
  runtimeSummary: string;
  helpLabel: string;
  examplePrompt: string;
  outsideHelpExample: string;
};

export const LANGUAGE_CONFIGS: Record<LanguageId, LanguageConfig> = {
  java: {
    id: "java",
    label: "Java 25",
    shortLabel: "Java",
    badge: "JAVA 25",
    profileLabel: "Java 25",
    leetcodeSlug: "java",
    monacoLanguage: "java",
    filename: "Solution.java",
    aocEntryPath: "src/Main.java",
    fence: "java",
    runtimeSummary: "OpenJDK 25 javac WasmGC LSP + TeaVM/OpenJDK 25 runner",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "What does HashSet.add return?",
    outsideHelpExample: "e.g. Looked up HashMap.put syntax",
  },
  cpp: {
    id: "cpp",
    label: "C++23",
    shortLabel: "C++23",
    badge: "C++23",
    profileLabel: "C++23",
    leetcodeSlug: "cpp",
    monacoLanguage: "cpp",
    filename: "solution.cpp",
    aocEntryPath: "src/main.cpp",
    fence: "cpp",
    runtimeSummary: "Browser clangd-wasm + YoWASP clang (-std=c++23 -fno-exceptions)",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "What does std::unordered_map::emplace return?",
    outsideHelpExample: "e.g. Looked up std::ranges::sort signature",
  },
  python: {
    id: "python",
    label: "Python 3.14",
    shortLabel: "Python",
    badge: "PY 3.14",
    profileLabel: "Python 3.14",
    leetcodeSlug: "python3",
    monacoLanguage: "python",
    filename: "solution.py",
    aocEntryPath: "src/main.py",
    fence: "python",
    runtimeSummary: "ty_wasm + ruff-wasm LSP + Pyodide 3.14 (+ sortedcontainers)",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "How does heapq or SortedList handle custom keys?",
    outsideHelpExample: "e.g. Looked up bisect.bisect_left signature",
  },
  javascript: {
    id: "javascript",
    label: "JavaScript",
    shortLabel: "JS",
    badge: "JS ES2024",
    profileLabel: "JavaScript (Node 26 / ES2024)",
    leetcodeSlug: "javascript",
    monacoLanguage: "javascript",
    filename: "solution.js",
    aocEntryPath: "src/main.js",
    fence: "javascript",
    runtimeSummary: "Monaco TS 5.9.3 LSP + QuickJS-NG WASM (@datastructures-js + lodash)",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "What methods does MinPriorityQueue expose?",
    outsideHelpExample: "e.g. Looked up Array.prototype.toSorted signature",
  },
  typescript: {
    id: "typescript",
    label: "TypeScript 7",
    shortLabel: "TS",
    badge: "TS 7",
    profileLabel: "TypeScript 7.0 (--strict false)",
    leetcodeSlug: "typescript",
    monacoLanguage: "typescript",
    filename: "solution.ts",
    aocEntryPath: "src/main.ts",
    fence: "typescript",
    runtimeSummary: "Monaco TS LSP + @tsrs/wasm TS 7 checker + Sucrase/QuickJS-NG",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "How do I type a MinPriorityQueue comparator in TS?",
    outsideHelpExample: "e.g. Checked Record<K, V> utility type syntax",
  },
  rust: {
    id: "rust",
    label: "Rust",
    shortLabel: "Rust",
    badge: "RUST",
    profileLabel: "Rust (2024 edition)",
    leetcodeSlug: "rust",
    monacoLanguage: "rust",
    filename: "solution.rs",
    aocEntryPath: "src/main.rs",
    fence: "rust",
    runtimeSummary: "Browser Rust std LSP + rustc local runner (AoC) / LeetCode judge",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "How does BinaryHeap with Reverse work for a min-heap?",
    outsideHelpExample: "e.g. Looked up HashMap::entry().or_insert() signature",
  },
  csharp: {
    id: "csharp",
    label: "C# 14",
    shortLabel: "C#",
    badge: "C# 14",
    profileLabel: "C# 14 (.NET 10)",
    leetcodeSlug: "csharp",
    monacoLanguage: "csharp",
    filename: "Solution.cs",
    aocEntryPath: "src/Program.cs",
    fence: "csharp",
    runtimeSummary: ".NET 10 browser WASM + Roslyn C# 14 LSP & runner",
    helpLabel: PROMPTBOOK_NAME,
    examplePrompt: "How does PriorityQueue<TElement, TPriority> work in .NET 10?",
    outsideHelpExample: "e.g. Looked up Dictionary.TryGetValue signature",
  },
};

export function normalizeLanguage(lang?: string | null): LanguageId {
  const key = (lang ?? "").trim().toLowerCase();
  switch (key) {
    case "cpp":
    case "c++":
      return "cpp";
    case "python":
    case "python3":
    case "py":
      return "python";
    case "javascript":
    case "js":
      return "javascript";
    case "typescript":
    case "ts":
      return "typescript";
    case "rust":
    case "rs":
      return "rust";
    case "csharp":
    case "c#":
    case "cs":
    case "dotnet":
    case ".net":
      return "csharp";
    default:
      return "java";
  }
}

export function attemptLanguage(
  attempt?: { language?: LanguageId | string | null } | null,
): LanguageId {
  return normalizeLanguage(attempt?.language);
}

export function languageConfig(lang?: LanguageId | string | null): LanguageConfig {
  return LANGUAGE_CONFIGS[normalizeLanguage(lang)];
}

export type ProblemStarterShape = {
  javaStarter?: string | null;
  cppStarter?: string | null;
  starters?: Partial<Record<LanguageId, string | null>> | null;
};

export function starterForLanguage(
  problem: ProblemStarterShape,
  lang: LanguageId,
): string | null {
  const legacy =
    lang === "cpp"
      ? problem.cppStarter
      : lang === "java"
        ? problem.javaStarter
        : null;
  if (typeof legacy === "string" && legacy.trim().length > 0) {
    return legacy;
  }
  const mapped = problem.starters?.[lang];
  return typeof mapped === "string" && mapped.trim().length > 0 ? mapped : null;
}

export function availableLanguages(problem: ProblemStarterShape): LanguageId[] {
  return ALL_LANGUAGE_IDS.filter((lang) => Boolean(starterForLanguage(problem, lang)));
}
