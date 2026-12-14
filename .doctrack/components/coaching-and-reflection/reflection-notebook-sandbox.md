---
feature: "[[features/coaching-and-reflection]]"
type: component
files:
  - lib/reflection-notebook.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/coaching-and-reflection/question-review-pipeline|Question Review Pipeline]]"
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Reflection Notebook Sandbox"
summary: "Provides a persistent, checkpointed @pydantic/monty Python sandbox (ReflectionNotebook) for Question Review and Reflection Coach stages, exposing lazy recording/edit/diff/assistance helpers that record authoritative AgentEvidence receipts and support branching (fork/mergeBranch) and .ipynb trace export."
---

# Reflection Notebook Sandbox

> [!abstract] At a glance
> `ReflectionNotebook` provides a checkpointed `@pydantic/monty` Python sandbox with LRU session dumps (`max 32`), parallel `fork()`/`mergeBranch()` isolation for Question Review, and rollback on worker faults or limits. Bound helpers log `AgentEvidence` receipts across recording replays, diffs, edits, and help lookups.

## Responsibility
Provides a persistent, checkpointed `@pydantic/monty` Python sandbox (`ReflectionNotebook`) for Question Review and Reflection Coach stages, exposing lazy recording/edit/diff/assistance helpers that record authoritative `AgentEvidence` receipts and support branching (`fork`/`mergeBranch`) and `.ipynb` trace export.

## Architecture & Sandbox Execution

```mermaid
flowchart TD
    CREATE[ReflectionNotebook.create] --> CACHE{LRU Checkpoint Hit?}
    CACHE -->|yes| LOAD[session.loadSession]
    CACHE -->|no| POOL[getNotebookPool native/wasm]
    LOAD --> EXEC[executeCell]
    POOL --> EXEC
    EXEC --> SNAP[session.dump -> lastGoodDump]
    EXEC -->|Limit / Monty Error| ROLLBACK[Keep lastGoodDump intact]
    EXEC -->|Question Analysis| FORK[fork -> child ReflectionNotebook]
    FORK --> MERGE[mergeBranch -> parent cells & stats]
    SNAP --> CP[cacheNotebookCheckpoint max 32]
    EXEC --> EV[AgentEvidence Receipts]
    class CREATE,CACHE,EXEC,FORK,MERGE internal-link;
```

## Internal Logic

### Pool Management & LRU Checkpoint Cache
- **`reflectionNotebookEnabled(override?)`**: Enabled by default unless `C2C_REFLECTION_NOTEBOOK === "0"`.
- **`getNotebookPool(backend)`**: Lazily initializes `globalThis.duoNotebookPools` (`"native"` via `@pydantic/monty` or `"wasm"` via `@pydantic/monty/wasm`, `minProcesses: 1`, `maxProcesses: 8`, `requestTimeout: 10`). `closeNotebookPools()` tears down active pools cleanly.
- **`cacheNotebookCheckpoint` / `getCachedNotebookCheckpoint`**: Maintains an in-memory LRU `Map<string, NotebookCheckpoint>` (version `"monty-notebook-1"`, capped at `MAX_CACHED_CHECKPOINTS = 32`) keyed by `${attemptId}:${recordingHash}`.
- **`checkoutNotebookSession(pool)`**: Enforces `NOTEBOOK_LIMITS` (`maxMemory: 64MB`, `maxFeedDurationSecs: 5`, `maxTurnDurationSecs: 2`, `maxRecursionDepth: 200`, `maxSuspensions: 100`) and races pool checkout against `currentAbortSignal()`, closing leaked sessions if aborted mid-checkout.

### Pre-Bound Projection & Python Helpers
- **Projection Helpers**:
  - `buildEditIndex(attempt)`: Walks sorted `"edit"` events applying `applyEdits()` to produce `IndexedEditEntry[]` with exact `insertedText` and `removedText` per seq.
  - `buildCompactEvents`, `buildCompactAssistance`, and `compactNotebookContext(attempt, notebook)`: Summarizes total events, `activeSolvingMs`, `runsAndSubmits`, top 15 `largeDeletions` (`removed >= 40 || inserted >= 60`), `checkpointSequences`, `assistanceMarkers`, `assistanceIndex`, `solvingChunksSummary`, and the last 10 `priorCells`.
  - `unifiedDiff()` & `truncateText()`: Pure TypeScript LCS Myers-free DP unified diff (falls back to flat `-`/`+` when `m * n > 250_000`) so Monty runs `diff()` without Python's `difflib`.
- **Exposed Python Bindings (`buildExternalLookup`)**:
  - Read-only globals: `problem`, `initial_source`, `final_source`, `last_seq`, `events`, `jobs`, `pauses`, `annotations`, `assistance`, `solving_chunks`, `conversation`, `intake`, `cell_outputs`.
  - Receipt-recording helpers (using `resolvePythonArgs()` which detects Monty's trailing null-prototype `kwargs` object vs. `Map` dicts): `replay(seq)`, `diff(from_seq, to_seq, context_lines=3)` (capped at `MAX_DIFF_CHARS = 12_000`), `code_lines(seq, start_line=1, end_line=200)`, `read_evidence(seq)`, `search_edits(pattern, limit=20)` (supports regex with case-insensitive substring fallback, max 50), and `read_assistance(id)`.
- **`normalizeMontyValue()`**: Recursively converts `Map`, `Set`, `bigint`, `Uint8Array`/`Buffer`, and circular graphs into plain JSON-safe JS values.

### Cell Execution, Branching & Export
- **`executeCell(code, opts)`**: Checks out a pool worker, restores `lastGoodDump`, executes `session.feedRun(code, { externalLookup, printCallback: CollectString(512KB) })`, and updates `lastGoodDump` only on success. On `MontyCrashedError`, `MontyDisconnectError`, `MontyShutdown`, or timeout/memory errors, flags `recovered: true` while leaving `lastGoodDump` untouched for subsequent cells. Truncates `stdout` at `MAX_STDOUT_CHARS = 14_000` and `resultText` at `MAX_RESULT_CHARS = 6_000`, and captures a `"run_notebook"` receipt in `AgentEvidence`.
- **`fork(stage, branchId, evidence?)` & `mergeBranch(child)`**: Clones `lastGoodDump`, cells, and shared read-only projections (`sharedEvents`, `sharedAssistance`, `sharedEditIndex`, `sharedPauses`) so parallel `question-analysis` batches run isolated from each other, then merges child cells and `helperCalls` stats chronologically back into the parent notebook.
- **`toIpynb()`**: Serializes `this.cells` into Jupyter `nbformat` 4.5 JSON (markdown metadata headers + code/stdout/execute_result/error cells) for trace inspection and eval diagnostics.

## Relationships
- **Used by**: [[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]] (both classic `run_notebook` tool and `runReflectionCoachSdk` native pool)
- **Depends on**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-evidence`, `agent-abort`), [[features/assessment-and-recording|Assessment and Recording]] (`recording`, `assessment-time`), [[features/editor-and-languages|Editor and Languages]] (`java-help`)
- **External**: `@pydantic/monty`, `@pydantic/monty/wasm`
