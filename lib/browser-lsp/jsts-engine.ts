"use client";

import type { LanguageLspEngine, WorkerLspEngine } from "@cue2code/intellisense";
import { JS_READY_STATE, TS_READY_STATE } from "@cue2code/languages/jsts";
import { cue2codeIntelliSenseRegistry } from "../cue2code-intellisense";

export { JS_READY_STATE, TS_READY_STATE };

export function javascriptEngine(): LanguageLspEngine {
  return cue2codeIntelliSenseRegistry().getEngine("javascript");
}

export function typescriptEngine(): WorkerLspEngine {
  return cue2codeIntelliSenseRegistry().getEngine("typescript") as WorkerLspEngine;
}
