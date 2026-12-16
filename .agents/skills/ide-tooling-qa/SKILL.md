---
name: ide-tooling-qa
description: Verify and visually audit Cue2Code Web IDE coding tooling across all languages — syntax highlighting, error diagnostics, autocomplete suggestions, hover tooltips, WASM execution, and config/markup highlighting — using real Monaco renders and Playwright screenshots.
---

# IDE tooling QA

Use this skill when validating IDE language tooling end to end across **Python 3.14**, **JavaScript**, **TypeScript 7**, **Java 25**, **C++23**, **Rust**, **C# 14**, and config/markup files (`json`, `toml`, `yaml`, `dotenv`, `markdown`).

The harness edits real files inside the live Monaco editor on `/ide`, checks DOM syntax token colors, waits for browser WASM LSP diagnostics and squiggles, types real triggers for autocomplete popups and completion acceptance, triggers hover cards, runs snippets via the browser runners, and generates screenshots plus an HTML visual gallery under `.local/ide-qa/`.

## Guardrails

1. **Never target port 4318 or live user data.** `verify-ide-tooling.mjs` refuses port `4318` and uses an isolated temporary sandbox `C2C_DATA_DIR` when spawning its own `next start` server.
2. **Keep screenshots and reports under `.local/ide-qa/`.** Never commit generated PNGs, `report.json`, or `index.html`.
3. **Run against a fresh build (`npm run build`).** When starting an isolated `next start` server, run `npm run build` first so static `/runtimes/**` WASM bundles and Monaco workers match current sources.
4. **Stay read-only during an audit.** If fixing a language tooling defect, update the owning fixture or language package (`packages/code-editor`, `packages/intellisense`, `packages/languages`, `lib/browser-runtimes`), re-run verification, and compare before/after screenshots.

## Run verification

From the repository root:

```sh
# Full sweep: all 7 languages (syntax, clean check, error squiggles, autocomplete + accept, hover, WASM run) + config files
npm run verify:ide-tooling -- --out .local/ide-qa/latest
```

Targeted / fast runs:

```sh
# Single or subset of languages
npm run verify:ide-tooling -- --languages rust,csharp --out .local/ide-qa/rust-cs

# Skip WASM Run step for rapid syntax + LSP + completion iteration
npm run verify:ide-tooling -- --skip-run --out .local/ide-qa/lsp-only

# Reuse an already running dev/test server (must not be port 4318)
npm run verify:ide-tooling -- --base-url http://127.0.0.1:4319 --out .local/ide-qa/dev
```

Outputs in `--out`:
- `report.json` — structured per-language metrics (distinct `.mtk*` token colors, marker lines/messages, completion labels, hover excerpt, terminal stdout, console errors).
- `index.html` — self-contained visual comparison gallery.
- `screenshots/` — `<lang>-diagnostics.png`, `<lang>-completion.png`, `<lang>-run.png`, and `config-<file>.png`.

## Visual review checklist

Always open `report.json` and inspect screenshots directly before calling a tooling change finished:

1. **Syntax highlighting (`-run.png`, `-diagnostics.png`, `config-*.png`)**
   - Are keywords, strings, types, numbers, comments, and identifiers visibly distinct in the active theme (`colorCount >= 4` for code, `>= 2–3` for config)?
   - Are rainbow brackets aligned and readable without clashing with the page-edge guide?
2. **Error diagnostics (`-diagnostics.png`)**
   - Does the red squiggle land directly on the offending token/line?
   - Does the bottom status bar show the error count instead of a stuck `Warming…` / `Checking…` label?
3. **Code completion (`-completion.png`)**
   - Does typing `.` open `.suggest-widget.visible` cleanly above or below the cursor without viewport clipping?
   - Do language-specific members (e.g. `SortedList`/`append` in Python, `push_back` in C++, `Add`/`Count` in C#, `push`/`len` in Rust) rank near the top instead of generic word-only fallback?
4. **Hover & execution (`-run.png`)**
   - Does terminal output match expected stdout cleanly without console or worker errors?

## Triage map

| Failure symptom | Where to inspect |
| --- | --- |
| `< 4` token colors or plain text model | `packages/code-editor/src/file-languages.ts`, `packages/code-editor/src/themes.ts` |
| Missing diagnostics or wrong line/column | `packages/languages/src/<lang>/`, `lib/browser-runtimes/workers/<lang>-lsp-worker.ts`, `packages/intellisense/src/monaco.ts` |
| Completion widget empty, stuck `"Loading..."`, or unranked | `packages/languages/src/<lang>/`, `packages/intellisense/src/monaco.ts` (`provideCompletionItems`) |
| Runner timeout or unexpected stdout | `lib/browser-runtimes/runner.ts`, `lib/browser-runtimes/workers/<lang>-exec-worker.ts` |
| Config file misidentified | `packages/code-editor/src/file-languages.ts` (`BASENAME_MAP`, `EXT_MAP`) |

## Updating fixtures

Shared language snippets, expected error lines/patterns, completion triggers, hover coordinates, and config samples live in `tools/ide-tooling-fixtures.mjs` and are validated by `tests/ide-tooling-fixtures.test.ts`. Any time a new language or file type is added to `ALL_LANGUAGE_IDS` or `EXT_MAP`, add its fixture there and run `npm run verify:ide-tooling`.
