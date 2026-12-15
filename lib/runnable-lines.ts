import type { RunnableTarget } from "@cue2code/intellisense";
import {
  findCppRunnableLines,
  maskCppSource,
} from "@cue2code/languages/cpp";
import {
  findJavaRunnableLines,
  maskJavaSource,
} from "@cue2code/languages/java";
import {
  findJsTsRunnableLines,
  maskJsTsSource,
} from "@cue2code/languages/jsts";
import {
  findPythonRunnableLines,
  maskPythonSource,
} from "@cue2code/languages/python";
import {
  findRustRunnableLines,
  maskRustSource,
} from "@cue2code/languages/rust";
import {
  findCSharpRunnableLines,
  maskCSharpSource,
} from "@cue2code/languages/csharp";
import type { LanguageId } from "./languages";

export type RunnableGutterTarget = RunnableTarget;

export function maskCommentsAndLiterals(
  source: string,
  language: LanguageId,
): string {
  switch (language) {
    case "java":
      return maskJavaSource(source);
    case "cpp":
      return maskCppSource(source);
    case "python":
      return maskPythonSource(source);
    case "javascript":
    case "typescript":
      return maskJsTsSource(source);
    case "rust":
      return maskRustSource(source);
    case "csharp":
      return maskCSharpSource(source);
    default:
      return maskJavaSource(source);
  }
}

export function findRunnableGutterLines(
  source: string,
  language: LanguageId,
  filePath?: string,
): RunnableGutterTarget[] {
  if (!source) return [];

  if (filePath) {
    const lower = filePath.toLowerCase();
    if (language === "java" && !lower.endsWith(".java")) return [];
    if (
      language === "cpp" &&
      !lower.endsWith(".cpp") &&
      !lower.endsWith(".cc") &&
      !lower.endsWith(".cxx")
    ) {
      return [];
    }
    if (language === "python" && !lower.endsWith(".py") && !lower.endsWith(".pyw")) {
      return [];
    }
    if (
      language === "javascript" &&
      !lower.endsWith(".js") &&
      !lower.endsWith(".mjs") &&
      !lower.endsWith(".cjs")
    ) {
      return [];
    }
    if (
      language === "typescript" &&
      !lower.endsWith(".ts") &&
      !lower.endsWith(".mts") &&
      !lower.endsWith(".cts")
    ) {
      return [];
    }
    if (language === "rust" && !lower.endsWith(".rs")) return [];
    if (language === "csharp" && !lower.endsWith(".cs")) return [];
  }

  switch (language) {
    case "java":
      return findJavaRunnableLines(source);
    case "cpp":
      return findCppRunnableLines(source);
    case "python":
      return findPythonRunnableLines(source);
    case "javascript":
    case "typescript":
      return findJsTsRunnableLines(source);
    case "rust":
      return findRustRunnableLines(source);
    case "csharp":
      return findCSharpRunnableLines(source);
    default:
      return [];
  }
}
