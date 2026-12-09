"use client";

import {
  CPP_CHECKING_STATE,
  CPP_SLEEPING_DETAIL,
  CPP_SLEEPING_STATE,
  CppEngine,
  extractBrowserCppCodeActionEdits,
  resolveStableBrowserCppPreludeWithExtractor,
  sanitizeBrowserCppCompletionResult,
  type BrowserCppPreludeCache,
} from "@cue2code/languages/cpp";
import { cue2codeIntelliSenseRegistry } from "./cue2code-intellisense";
import { extractCppSupportTypes, type SupportContext } from "./leetcode-support";

export {
  CPP_CHECKING_STATE,
  CPP_SLEEPING_DETAIL,
  CPP_SLEEPING_STATE,
  CppEngine,
  extractBrowserCppCodeActionEdits,
  sanitizeBrowserCppCompletionResult,
  type BrowserCppPreludeCache,
};

export function resolveStableBrowserCppPrelude(
  text: string,
  supportContext?: SupportContext,
  cache?: BrowserCppPreludeCache | null,
): { prelude: string; cache: BrowserCppPreludeCache } {
  return resolveStableBrowserCppPreludeWithExtractor(
    text,
    supportContext,
    cache,
    extractCppSupportTypes,
  );
}

export function cpp(): CppEngine {
  return cue2codeIntelliSenseRegistry().getEngine("cpp") as CppEngine;
}
