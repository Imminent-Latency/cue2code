"use client";

import {
  DEFAULT_JAVA_DETAIL,
  JAVA_CHECKING_STATE,
  JAVA_SLEEPING_DETAIL,
  JAVA_SLEEPING_STATE,
  JavaEngine as BaseJavaEngine,
  type JavaEngineOptions,
} from "@cue2code/languages/java";
import {
  cue2codeIntelliSenseRegistry,
  javaLeetCodeDocumentTransform,
} from "./cue2code-intellisense";

export {
  DEFAULT_JAVA_DETAIL,
  JAVA_CHECKING_STATE,
  JAVA_SLEEPING_DETAIL,
  JAVA_SLEEPING_STATE,
};

export class JavaEngine extends BaseJavaEngine {
  constructor(opts: JavaEngineOptions = {}) {
    super({
      documentTransform: javaLeetCodeDocumentTransform,
      ...opts,
    });
  }
}

export function java(): JavaEngine {
  return cue2codeIntelliSenseRegistry().getEngine("java") as JavaEngine;
}
