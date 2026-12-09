"use client";

import type { WorkerLspEngine } from "@cue2code/intellisense";
import {
  PYTHON_ERROR_RE,
  PYTHON_IDLE_STATES,
  PYTHON_READY_STATE,
  PYTHON_SLEEPING_STATE,
  PYTHON_UNAVAILABLE_STATE,
} from "@cue2code/languages/python";
import { cue2codeIntelliSenseRegistry } from "../cue2code-intellisense";

export {
  PYTHON_ERROR_RE,
  PYTHON_IDLE_STATES,
  PYTHON_READY_STATE,
  PYTHON_SLEEPING_STATE,
  PYTHON_UNAVAILABLE_STATE,
};

export function python(): WorkerLspEngine {
  return cue2codeIntelliSenseRegistry().getEngine("python") as WorkerLspEngine;
}
