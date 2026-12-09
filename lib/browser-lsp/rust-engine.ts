"use client";

import type { WorkerLspEngine } from "@cue2code/intellisense";
import {
  RUST_READY_STATE,
  RUST_SLEEPING_STATE,
  RUST_UNAVAILABLE_STATE,
} from "@cue2code/languages/rust";
import { cue2codeIntelliSenseRegistry } from "../cue2code-intellisense";

export { RUST_READY_STATE, RUST_SLEEPING_STATE, RUST_UNAVAILABLE_STATE };

export function rust(): WorkerLspEngine {
  return cue2codeIntelliSenseRegistry().getEngine("rust") as WorkerLspEngine;
}
