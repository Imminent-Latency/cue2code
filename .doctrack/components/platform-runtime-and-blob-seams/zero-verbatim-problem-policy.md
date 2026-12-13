---
feature: "[[features/platform-runtime-and-blob-seams]]"
type: component
aliases:
  - "Zero-Verbatim Problem Policy"
summary: "Strips third-party LeetCode and Advent of Code text from records before server persistence while keeping SHA-256 digests, and caches and rehydrates that text in the browser's IndexedDB."
used_by:
  - "[[components/storage-and-profiles/sqlite-attempt-store|SQLite Attempt Store]]"
  - "[[components/advent-of-code-workbench/aoc-disk-workspace-and-store|AoC Disk Workspace and Store]]"
  - "[[components/diagnostics-feedback-and-reports/agent-traces-and-workflow-graph|Agent Traces and Workflow Graph]]"
  - "[[components/diagnostics-feedback-and-reports/human-ai-feedback-system|Human AI Feedback System]]"
  - "[[components/diagnostics-feedback-and-reports/review-flags-store-and-ui|Review Flags Store and UI]]"
  - "[[components/coaching-and-reflection/reflection-turn-orchestrator|Reflection Turn Orchestrator]]"
  - "[[components/workspace-shell-and-routing/workspace-controller|Workspace Controller]]"
  - "[[components/leetcode-bridge-and-catalog/practice-library-and-history|Practice Library and History]]"
  - "[[components/leetcode-bridge-and-catalog/bridge-client-and-alerts|Bridge Client and Alerts]]"
  - "[[components/advent-of-code-workbench/aoc-workbench-ui|AoC Workbench UI]]"
related:
  - "[[components/platform-runtime-and-blob-seams/platform-context-and-capabilities|Platform Context and Capabilities]]"
  - "[[components/platform-runtime-and-blob-seams/blob-store-abstraction|Blob Store Abstraction]]"
  - "[[decisions/chose-pluggable-runtime-seams-and-client-problem-cache|Chose Pluggable Runtime Seams and Client Problem Cache]]"
  - "[[guides/storage-baseline|Storage Inventory and Baseline]]"
files:
  - lib/problem-content.ts
  - lib/client-problem-cache.ts
last_updated: 2026-12-13
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
---

# Zero-Verbatim Problem Policy

## Responsibility
Keeps third-party problem statements, scraped examples, platform starters, Advent of Code puzzle HTML and personal puzzle input out of server storage, and gives the browser a local copy to show and to send with AI requests.

## Server side: `lib/problem-content.ts`
`sha256Hex` returns the lowercase hex SHA-256 of a UTF-8 string. Every stripper records a digest of the text it removes, so local eval tooling can match a fixture to the original content.

`isFirstPartyProblem` returns true when a problem has `firstParty === true` or the `titleSlug` of `demoProblem`. First-party problems are stored verbatim.

### LeetCode problems
`stripLeetCodeProblemForStorage` sets `contentSha256` and `contentLength` from `content` when it is non-empty and keeps the existing values otherwise. A first-party problem comes back whole with `firstParty: true` and the digest. A third-party problem loses `cppStarter`, `starters` and `firstParty`. Its `content` and `javaStarter` become empty strings and `exampleInputs` becomes an empty `raw`. Every other field, `supportCode` included, stays. `AttemptStore` in `lib/store.ts` calls it in `save` and when it creates an attempt.

`hydrateTransientProblem` overlays a client snapshot on a stored problem in memory. It returns the stored problem unchanged when there is no snapshot or the snapshot's `titleSlug` differs. It copies only non-empty `content`, `exampleInputs.raw`, `javaStarter` and `cppStarter`, copies `starters`, and merges `supportCode` key by key. `app/api/agent/route.ts` applies it to the request's `problemSnapshot` before a review run.

### Advent of Code days
`stripAocDayForStorage` computes `part1ContentSha256`, `part2ContentSha256` and `puzzleInputSha256` from any text present. It sets `hasPart2` and `hasPuzzleInput` when the text or an earlier flag or digest shows the part exists. It empties `part1Html` and drops `part2Html` and `puzzleInput`. `AocStore` in `lib/aoc-store.ts` calls it before saving a day record.

### Arbitrary payloads
`stripVerbatimProblemContentDeep` walks traces, feedback bundles and review flags. It stops at depth 32.

- A string that starts with `[` or `{` is parsed as JSON and stripped. The function returns the re-encoded string only when stripping changed it.
- Arrays are mapped item by item.
- Only plain objects, whose prototype is `Object.prototype` or `null`, are rewritten.

Each object passes through two private helpers. `stripProblemLikeRecord` acts only when the object has a string `titleSlug` and at least one of `content`, `exampleInputs`, `javaStarter`, `cppStarter` or `starters`. That rule leaves chat messages and source files with a `content` field untouched. `stripAocLikeRecord` acts when the object has `part1Html`, `part2Html` or `puzzleInput`. A value under the key `problemSnapshot` always goes through the problem helper. A value under `aocProblemSnapshot` goes through the AoC helper as a transient snapshot, which also deletes `examples`.

`TraceStore` applies it after the host's `tracePreprocessor`. `AiFeedbackStore` and `ReviewFlags` apply it to a bundle's target, context and copied traces. The diagnostic archive and artifact modules apply it before they encode a bundle.

## Browser side: `lib/client-problem-cache.ts`
The cache is an IndexedDB database named `c2c-problem-cache` at version 1, opened through the `idb` package. It has a `leetcode` store keyed by `titleSlug` and an `aoc` store keyed by `key`, which `aocCacheKey` builds as year and day joined by a colon. Every function returns early without error when `indexedDB` is undefined, and each call closes the database when it finishes.

- `cacheLeetCodeProblem` writes a `CachedLeetCodeProblem`. A field that is empty in the incoming problem keeps the cached value.
- `hydrateProblemFromCache` fills a problem's empty `content`, examples and starters from the cache. A problem that already has content is returned as is, and a cache read failure returns the problem unchanged.
- `cacheAocDay` merges an update into the cached `CachedAocDay`. Missing HTML, an empty examples list or an undefined `puzzleInput` keeps the cached value.
- `hydrateAocDayFromCache` fills puzzle HTML and input from the cache and appends cached examples whose `input` is not already present, so user examples survive.
- `getCachedLeetCodeProblem`, `getCachedAocDay` and `clearProblemCache` read or clear the stores.

Two pure helpers keep text the browser already holds when a server response arrives stripped:

- `preserveHydratedProblem` copies `content`, `exampleInputs`, `javaStarter`, `cppStarter` and `starters` from the existing problem when the incoming one lacks them and the `titleSlug` matches. `acceptAttempt` on the `Recorder` in `lib/browser.ts`, `components/workspace.tsx` and `components/practice-library.tsx` call it.
- `preserveHydratedAocDay` does the same for a day with matching `year` and `day`. It merges examples by `input` unless `replaceExamples` is set. `components/aoc-workbench.tsx` calls it.

`components/workspace.tsx` caches a problem with `cacheLeetCodeProblem` after it fetches the full statement. `components/aoc-view.tsx` and `components/aoc-workbench.tsx` hydrate days from the cache.

> [!warning] Store only stripped records
> A new server store or payload that can hold a `Problem` or an `AocDayRecord` must pass it through `stripLeetCodeProblemForStorage`, `stripAocDayForStorage` or `stripVerbatimProblemContentDeep` before it writes.
