"use client";

import { ALL_LANGUAGE_IDS, type LanguageId } from "../languages";
import { java } from "../java";
import { cpp } from "../cpp";
import { python } from "./python-engine";
import { javascriptEngine, typescriptEngine } from "./jsts-engine";
import { rust } from "./rust-engine";
import type { LanguageLspEngine } from "./types";

export type { LanguageLspEngine };
export { java, cpp, python, javascriptEngine, typescriptEngine, rust };

export function getLanguageEngine(language: LanguageId): LanguageLspEngine {
  switch (language) {
    case "cpp":
      return cpp();
    case "python":
      return python();
    case "javascript":
      return javascriptEngine();
    case "typescript":
      return typescriptEngine();
    case "rust":
      return rust();
    case "java":
    default:
      return java();
  }
}

export function allLanguageEngines(): LanguageLspEngine[] {
  return ALL_LANGUAGE_IDS.map((id) => getLanguageEngine(id));
}

export function engineReadyForLanguage(
  language: LanguageId,
  state: string,
): boolean {
  switch (language) {
    case "java":
      return state === "Java ready";
    case "cpp":
      return state === "C++23 ready";
    case "python":
      return state === "Python 3.14 ready";
    case "javascript":
      return state === "JS ready";
    case "typescript":
      return state === "TS 7 ready";
    case "rust":
      return state === "Rust ready";
  }
}
