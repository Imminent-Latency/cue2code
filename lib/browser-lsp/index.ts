"use client";

import type { LanguageLspEngine } from "@cue2code/intellisense";
import { cue2codeIntelliSenseRegistry } from "../cue2code-intellisense";
import { ALL_LANGUAGE_IDS, type LanguageId } from "../languages";
import { cpp } from "../cpp";
import { java } from "../java";
import { csharp } from "./csharp-engine";
import { javascriptEngine, typescriptEngine } from "./jsts-engine";
import { python } from "./python-engine";
import { rust } from "./rust-engine";

export type { LanguageLspEngine };
export { java, cpp, python, javascriptEngine, typescriptEngine, rust, csharp };

export function getLanguageEngine(language: LanguageId): LanguageLspEngine {
  return cue2codeIntelliSenseRegistry().getEngine(language);
}

export function allLanguageEngines(): LanguageLspEngine[] {
  return ALL_LANGUAGE_IDS.map((id) => getLanguageEngine(id));
}

export function engineReadyForLanguage(
  language: LanguageId,
  state: string,
): boolean {
  return cue2codeIntelliSenseRegistry().isReady(language, state);
}
