"use client";

import {
  CSHARP_CHECKING_STATE,
  CSHARP_SLEEPING_DETAIL,
  CSHARP_SLEEPING_STATE,
  CSharpEngine,
  DEFAULT_CSHARP_DETAIL,
} from "@cue2code/languages/csharp";
import { cue2codeIntelliSenseRegistry } from "../cue2code-intellisense";

export {
  CSHARP_CHECKING_STATE,
  CSHARP_SLEEPING_DETAIL,
  CSHARP_SLEEPING_STATE,
  CSharpEngine,
  DEFAULT_CSHARP_DETAIL,
};

export function csharp(): CSharpEngine {
  return cue2codeIntelliSenseRegistry().getEngine("csharp") as CSharpEngine;
}
