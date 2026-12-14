---
feature: "[[features/leetcode-bridge-and-catalog]]"
type: component
files:
  - lib/leetcode-support.ts
  - lib/catalog-sync.ts
  - lib/history-seed.ts
  - app/api/catalog-sync/route.ts
  - app/api/library/route.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/leetcode-bridge-and-catalog/problem-catalog-ui|Problem Catalog UI]]"
  - "[[components/leetcode-bridge-and-catalog/practice-library-and-history|Practice Library and History]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/assessment-and-recording|Assessment and Recording]]"
depends_on:
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
aliases:
  - "Catalog Sync and Support"
summary: "Implements server-side LeetCode catalog pagination sync (lib/catalog-sync.ts, app/api/catalog-sync/route.ts), practice library export/backup/import-preview endpoints (app/api/library/route.ts), provenance-labeled historical coaching seeds (lib/history-seed.ts), and static Java/C++ LeetCode support-type extraction and LSP buffer wrapping (lib/leetcode-support.ts)."
---

# Catalog Sync and Support

> [!abstract] At a glance
> Server routes ingest LeetCode catalog pages into SQLite inside transactional updates while exposing practice backups, JSON exports, and imported coaching seeds. The companion support extractor parses commented or standard LeetCode helper types into virtual LSP buffers for Java and C++23 without modifying submitted solution code.

## Responsibility
Implements server-side LeetCode catalog pagination sync (`lib/catalog-sync.ts`, `app/api/catalog-sync/route.ts`), practice library export/backup/import-preview endpoints (`app/api/library/route.ts`), provenance-labeled historical coaching seeds (`lib/history-seed.ts`), and static Java/C++ LeetCode support-type extraction and LSP buffer wrapping (`lib/leetcode-support.ts`).

## Architecture & Key Symbols

### `lib/catalog-sync.ts` & `app/api/catalog-sync/route.ts`
- **`lib/catalog-sync.ts`**:
  - `getCatalogSyncStatus(db, now?)`: Reads `db.ratings.getCatalogSyncState()`, wraps it in `CatalogSyncManager` (from `lib/skill-ratings.ts`), and returns `{ ...mgr.toJSON(), catalogCount, needsRefresh }`.
  - `ingestCatalogSyncPage(db, page, now?)`: Inside `db.transaction(...)`, calls `db.ratings.upsertCatalogPage(page.questions, now)`, advances `CatalogSyncManager.applyPage({ totalNum, count, skip }, now)`, persists `saveCatalogSyncState(mgr.toJSON())`, and returns `{ ...state, upserted, done, catalogCount, needsRefresh }`.
  - `recordCatalogSyncError(db, error, now?)`: Records transient sync error without discarding partial progress.
  - `resetCatalogSync(db, now?)`: Resets `CatalogSyncManager` state to restart a full catalog crawl.
- **`app/api/catalog-sync/route.ts`** (`runtime = "nodejs"`):
  - `GET`: Validates `localRequest(req)` and returns `getCatalogSyncStatus(database())`.
  - `POST`: Validates `localRequest(req)` and parses a strict Zod discriminated union `postSchema` (`action: "ingest-page" | "record-error" | "reset"`), bounding `titleSlug` (`/^[a-z0-9-]+$/`), `difficulty` (`"Easy" | "Medium" | "Hard"`), `questions` (`max(200)`), `skip` (`0..10000`), and `totalNum` (`0..20000`).

### `app/api/library/route.ts` & `lib/history-seed.ts`
- **`app/api/library/route.ts`** (`runtime = "nodejs"`):
  - Guards every handler with `localRequest(req)` and `sandboxMode()` (disabling export/backups in test mode).
  - `GET ?kind=export`: Streams `database().exportLibrary({ id, name })` as a JSON download (`cue2code-practice.json` for default profile, `cue2code-practice-{slug}.json` otherwise, `Cache-Control: no-store`).
  - `GET ?kind=preview`: Reads `pages-import-preview.json` from `profileDir(activeProfileId())` (returning `{ preview: null }` on `ENOENT`).
  - `GET` (default): Returns `{ backup: latestBackup() }`.
  - `POST { action: "backup" }`: Ensures DB initialization via `database()`, runs `await manualBackup()`, and returns `{ backup: latestBackup() }`.
- **`lib/history-seed.ts`**:
  - Exports `historySeed`: 3 provenance-labeled imported coaching records (`recall-2026-10-29-map`, `recall-2026-10-29-sort`, `recall-2026-10-29-range`) from `2026-10-29` (`profile: "Java 8"`, `provenance: "Imported coaching notes"`, `durationMs: null`) rendered in the `Earlier` tab without incrementing attempt counts.

### `lib/leetcode-support.ts`
Extracts hidden/commented LeetCode support types (`ListNode`, `TreeNode`, `Node`, interactive/API parent classes and interfaces) so local Java (`jdtls`) and C++23 (`clangd`) language servers type-check `Solution` buffers cleanly without modifying user-submitted source:
- **Java Extraction & Normalization**: `extractJavaSupportTypes(source, opts?)` collects helper definitions across comment payloads, `opts.supportCode`, parent classes, and canonical `Node` inference (`inferCanonicalNodeJava`), while `normalizeJavaHelperDeclaration(raw)` strips `public` and stubs methods cleanly.

> [!info]- Details: Four Java extraction passes and normalization rules
> - Scans (1) `/* ... */` and consecutive `//` comments in `source` and `opts.initialSource` via `JAVA_TYPE_HEADER_RE` + `balanceBracesEnd`, (2) `opts.supportCode`, (3) `class Solution extends <Parent>` (`VersionControl`, `GuessGame`, `Reader4`, `Relation`, `SolBase` in `CANONICAL_JAVA_HELPERS` or `extractJavaCommentedApiMethods`), and (4) 20 `CANONICAL_JAVA_HELPERS` plus `Node` (`neighbors`, `random`, `prev`+`child`, `topLeft`/`isLeaf`, `left`/`right`, or `children`).
> - `normalizeJavaHelperDeclaration` strips line comments, removes top-level `public`, fills bodyless concrete methods (`throw new UnsupportedOperationException();`), and qualifies `JAVA_UTIL_TYPES` (`List`, `Map`, `HashMap`, `Set`, `Queue`, `PriorityQueue`) as `java.util.<Name>`.
  - **LSP Buffer Wrapping & Position Mapping**: `wrapJavaForLsp(source, opts?)` inserts extracted declarations right after `package`/`import` statements (`findJavaHelperInsertLine`) and returns `{ text, insertLine, addedLines, definedTypes }`. Companion helpers `isSyntheticJavaLine`, `shiftJavaPosition`, `unshiftJavaPosition`, `shiftJavaRange`, and `unshiftJavaRange` translate diagnostics/completions between user buffer coordinates and wrapped LSP coordinates.
- **C++ Extraction & Wrapping**:
  - `extractCppSupportTypes(source, opts?)`: Strips C++ raw/quoted strings and comments (`stripCommentsFromCpp`), extracts `struct`/`class` definitions and standalone API declarations from comment payloads and `opts.supportCode`, and injects `CANONICAL_CPP_HELPERS` (15 types), `inferCanonicalNodeCpp`, and `CANONICAL_CPP_APIS` (`isBadVersion`, `guess`, `read4`, `knows`, `rand7`).
  - `wrapCppForLsp(source, opts?)`: Prepends extracted declarations (`{ text: code + source, lineOffset, definedTypes }`).
- **Diagnostic Pre-check**:
  - `analyzeLeetCodeSupport(starter, language, content?)`: Computes `extractedCode`, `definedTypes`, and `unresolvedTypes` (PascalCase identifiers not in `JAVA_STD_TYPES`/`CPP_STD_TYPES` or extracted/local declarations) to detect missing starter support definitions before starting an attempt.

## Internal Logic

```mermaid
flowchart TD
    SRC[Starter or Editor Source] --> MASK[Mask strings/comments]
    SRC --> CMT[Extract comment payloads]
    CMT --> DECL[Extract helper class/struct/API decls]
    SUP[Persisted supportCode] --> DECL
    MASK --> EXT[Detect Solution extends Parent]
    MASK --> CAN[Match canonical helpers & infer Node shape]
    DECL --> WRAP[wrapJavaForLsp / wrapCppForLsp]
    EXT --> WRAP
    CAN --> WRAP
    WRAP --> LSP[Virtual LSP Document + Line Offset Map]
```

## Relationships
- **Depends on**: [[features/storage-and-profiles|Storage and Profiles]] (`lib/store.ts`, `lib/rating-store.ts`, `lib/practice-storage.mjs`), [[features/ratings-memory-and-prescription|Ratings, Memory and Prescription]] (`CatalogSyncManager` in `lib/skill-ratings.ts`), [[features/editor-and-languages|Editor and Languages]] (`maskJavaNonCode` in `lib/java-imports.ts`, Java/C++ LSP bridges)
- **Called by**: [[components/leetcode-bridge-and-catalog/problem-catalog-ui|Problem Catalog UI]] (`/api/catalog-sync`), [[components/leetcode-bridge-and-catalog/practice-library-and-history|Practice Library and History]] (`/api/library`, `historySeed`), [[features/editor-and-languages|Editor and Languages]] (`wrapJavaForLsp`, `wrapCppForLsp`), [[features/assessment-and-recording|Assessment and Recording]] (`analyzeLeetCodeSupport`)
