---
feature: "[[features/advent-of-code-workbench]]"
type: component
files:
  - lib/aoc-runner.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]]"
depends_on:
  - "[[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "AoC Local Runner"
summary: "Discovers local Java (JDK 25+) and C++23 toolchains and executes Advent of Code projects via streamed workspace terminal runs (runAocTerminal) or isolated batch target runs (runAocBatch) with process-group cancellation (stopAocRun)."
---

# AoC Local Runner

> [!abstract] At a glance
> Discovers local JDK 25+ and C++23 (`clang++`/`g++`) toolchains to run Advent of Code projects in streamed terminal mode (`runAocTerminal`) or isolated temp-directory batch mode (`runAocBatch`), with process-group cancellation via `stopAocRun`. Read this note when changing toolchain search paths, compiler flags, or execution timeouts.

## Responsibility
Discovers local Java (JDK 25+ preferred) and C++23 (`clang++`/`g++`) toolchains and compiles/executes Advent of Code projects in two modes: streamed terminal execution directly against the on-disk day workspace (`runAocTerminal`) and isolated temp-directory batch test/puzzle runs (`runAocBatch`), with process-group cancellation via `stopAocRun`.

## Architecture & Key Symbols

### Toolchain Discovery (`findJavaToolchain`, `findCppToolchain`, `probeAocToolchains`)
- **`findJavaToolchain()`**: Probes candidates in priority order: `C2C_JAVA_HOME`, `JAVA_HOME`, `~/.sdkman/candidates/java/*` (sorted descending with `numeric: true` so newer JDKs win), macOS `/usr/libexec/java_home -v 25`, Homebrew `/opt/homebrew/opt/openjdk@25/bin/javac`, `/opt/homebrew/opt/openjdk/bin/javac`, `/usr/local/opt/openjdk/bin/javac`, and `"javac"` on `PATH`. Returns the first JDK with `major >= 25` (`isJava25: true`, enabling `--enable-preview --release 25`), or falls back to the first working JDK.
- **`findCppToolchain()`**: Probes `C2C_CXX_BIN`, `/opt/homebrew/opt/llvm/bin/clang++`, `/usr/local/opt/llvm/bin/clang++`, `/usr/bin/clang++`, `"clang++"`, and `"g++"`, verifying `--version` and targeting `-std=c++23`.
- **`probeAocToolchains()`**: Returns `{ java: AocJavaToolchainInfo, cpp: AocCppToolchainInfo }`.

### Process Lifecycle & Cancellation (`runProcess`, `stopAocRun`, `killProcessGroup`)
- **`activeRuns` (`globalThis.duoAocActiveRuns`)**: `Map<string, ActiveRunController>` keyed by `runId`. `stopAocRun(runId)` sets `aborted = true` and invokes `kill()`, which sends `SIGKILL` to the negative PID (`process.kill(-pid, "SIGKILL")`) on POSIX because child processes are spawned with `detached: true`.
- **Bounds & Timeouts**:
  - `COMPILE_TIMEOUT_MS = 30_000`, `DEFAULT_TIMEOUT_MS = 15_000`, `clampTimeout` clamps user timeouts to `[1_000, 60_000]` ms.
  - `MAX_OUTPUT_BYTES = 256 * 1024` per stream (`stdout` / `stderr`), using `StringDecoder("utf8")` to emit clean incremental chunks via `onStdout` / `onStderr` and marking `stdoutTruncated` / `stderrTruncated`.
  - Sets `AOC_PART` and `AOC_DAY` environment variables on execution.

### Terminal Mode (`runAocTerminal` -> `runJavaTerminal` / `runCppTerminal`)
Runs directly with `cwd: projectDir` (`dayNN/<language>`) while writing compiled classfiles/binaries into a temporary `cue2code-aoc-build-*` directory (cleaned up in `finally`):
- **Streaming Events (`AocTerminalStreamEvent`)**:
  - `{ type: "status", phase: "compiling", command }`
  - `{ type: "status", phase: "running", command, compileMs }`
  - `{ type: "stdout", chunk }` / `{ type: "stderr", chunk }`
- **Stdin Resolution (`resolveTerminalStdinFile`)**: If `args[0]` resolves to an existing regular file inside `projectDir`, feeds that file to child `stdin`; otherwise falls back to `<projectDir>/input.txt` if present.
- **Java Terminal**: Discovers all ".java" files in `projectDir` (skipping `.git`, `.cue2code`, `node_modules`), compiles with `-sourcepath "src:."` (when `src/` exists), infers `entryClass` via `inferJavaMainClass`, and runs `java -Xmx1024m -cp <buildDir> <entryClass> ...args`. Extracts `answer` via `lastNonEmptyLine(stdout)` when exit code is `0`.
- **C++ Terminal**: Collects ".cpp"/".cc"/".cxx" files excluding secondary `main()` definitions via `selectCppCompileSources`, compiles with `-std=c++23 -O2|-O0 -Wall -Wextra -Wno-unused-parameter -I <projectDir> [-I <projectDir>/src]`, and executes `<buildDir>/<baseBin> ...args`.

### Batch Target Mode (`runAocBatch` -> `runJavaBatch` / `runCppBatch`)
Used for multi-target example/puzzle evaluation in an isolated `mkdtempSync` sandbox (`cue2code-aoc-java-*` / `cue2code-aoc-cpp-*`):
- **Java Batch (`generateJavaRunnerSource`)**: Compiles all ".java" files alongside a generated "AocRunner.java" reflection harness. If the entry class defines `main(String[] args)` or Java 25 `main()`, `AocRunner` tees `System.out`, replaces `System.in` with `input.txt` bytes, invokes `main`, and captures `lastNonEmptyLine` as the answer; otherwise it falls back to `part1`/`part2` (`(String)`, `(CharSequence)`, `(Object)`, or no-arg). Captures sub-millisecond-rounded `runMs` into `metrics-<i>.json`.
- **C++ Batch (`generateCppRunnerSource`)**: Writes "aoc_preamble.hpp" (`CPP_PREAMBLE` from `lib/cpp-lsp.ts`) and compiles with `-include aoc_preamble.hpp`. If `hasCppMain(entrySource)` is true, runs the compiled binary with `["input.txt"]` and `stdinText: target.input`, taking `lastNonEmptyLine(stdout)` as `answer`; otherwise generates "aoc_runner.cpp" using C++ concepts (`has_member_solve`, `has_member_solve_noarg`, `format_answer` supporting `__int128`/`unsigned __int128`) to invoke `Solution::part1`/`part2` or free functions and write `answer-<i>.txt` + `metrics-<i>.json`.

## Internal Logic

```mermaid
flowchart TD
    REQ[runAocTerminal or runAocBatch] --> REG[Register runId in duoAocActiveRuns]
    REG --> PROBE[findJavaToolchain or findCppToolchain]
    PROBE --> COMPILE[spawn javac or clang++ in temp build dir]
    COMPILE -->|Compile error or timeout| ERR[Return compile-error AocRunResult]
    COMPILE -->|Success| EXEC[spawn java or binary with stdinFilePath and AOC_PART]
    EXEC -->|stdout/stderr chunks| STREAM[onEvent AocTerminalStreamEvent]
    EXEC -->|Close| ANS[Extract lastNonEmptyLine or answer file]
    STOP[stopAocRun runId] -->|SIGKILL -pid| EXEC
```

## Relationships
- **Used by**: [[components/advent-of-code-workbench/aoc-api-routes|AoC API Routes]] (`app/api/aoc/run/route.ts` and `app/api/aoc/route.ts` for `probeAocToolchains`)
- **Depends on**: [[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]] (`lib/aoc-project.ts`, `lib/aoc-types.ts`), [[features/editor-and-languages|Editor and Languages]] (`CPP_PREAMBLE` from `lib/cpp-lsp.ts`, `LanguageId`)
