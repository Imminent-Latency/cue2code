---
type: decision
status: accepted
date: 2026-12-09
related_features:
  - "[[features/editor-and-languages]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/advent-of-code-workbench]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/agent-runtime-and-harness]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Modular, Language-Agnostic IDE Platform Architecture with Progressive Install Model"
summary: "Eight npm workspace packages with strict isolated folders and subpath exports (Option A)."
---

# Decision: Chose Modular, Language-Agnostic IDE Platform Architecture with Progressive Install Model

> [!abstract] At a glance
> Extracting Cue2Code's editor, workbench, IntelliSense, runtimes, virtual filesystem, agents, and language plugins into eight isolated workspace packages decouples IDE infrastructure from host assessment guardrails. Optional add-ons layers PWA caching, local CLI bridges, and browser integration onto a zero-install baseline.

## Status
**Accepted**

## Context
Cue2Code's Monaco editor, 6-language browser WASM LSP/runner stack, and modular dockable workbench were initially coupled directly into Cue2Code-specific components (`components/code-editor.tsx`, `components/workbench/*`, `lib/languages.ts`, `lib/leetcode-support.ts`, `components/report-problem.tsx`). Several concrete P0 regressions also surfaced after shipping the 6-language WASM runtimes, and we needed to lock the target decoupled architecture before executing both the immediate stabilization PR and the multi-phase extraction:
1. Third-party IDE consumers and standalone workflows require a zero-language-coupled core (`code-editor`, `intellisense`, `workbench`), pluggable file systems, offline editing, and an extension API for host features (Solutions, Promptbook AI assistant, Search, Outline, Settings, Command Palette).
2. Install friction must remain near zero: every extended capability (PWA install, local CLI/ACP bridge, domain extension) must be strictly optional and orthogonal while preserving Cue2Code's timed-assessment recording, stationary replay, slim gutter, and guardrail invariants.

## Decision
1. **Eight npm workspace packages with strict isolated folders and subpath exports (Option A)**:
   - `packages/vfs` (`@cue2code/vfs`): `FileSystemProvider` (`MemoryFileSystem`, `OpfsFileSystem`, `LocalDiskFileSystem` via FSA API, `CloudFileSystem`, `OfflineSyncFileSystem`), `StorageAdapter`, and `/pwa` (`OfflineAssetManager`, SW/manifest helpers).
   - `packages/runtimes` (`@cue2code/runtimes`): language-agnostic `RuntimeRegistry`, `LanguageRuntimePlugin`, execution worker pool, and reusable `stage-runtimes` + `THIRD-PARTY-NOTICES` CLI.
   - `packages/intellisense` (`@cue2code/intellisense`): language-agnostic `IntelliSenseRegistry`, `LanguageIntelligencePlugin`, FIFO queue + `AbortSignal` cancellation, `DocumentTransform` / coordinate mapping, capability bitmask, and generic `/monaco` adapter.
   - `packages/languages` (`@cue2code/languages/{java,cpp,python,jsts,rust}`): self-contained per-language Intelligence + Runtime plugins with optional WASM peer deps and zero cross-language imports so additional languages can be added incrementally with zero core edits.
   - `packages/code-editor` (`@cue2code/code-editor`): language-agnostic Monaco component, diff/replay sync, single-lane gutter, `EditorPreferences`, and host hooks (`onEdit`, `onSelectionContext`, `actions`).
   - `packages/workbench` (`@cue2code/workbench`, `@mantine/core` peer dep): dockable shell, Full Center Editor Groups (code files + virtual tabs such as Solutions/Diff), `WorkbenchExtensionHost` (`ctx.{editor, workspace, intellisense, runtimes, ui, policy}`), plus toggleable built-in `/ext/*` extensions (`search`, `outline`, `command-palette`, `settings`, `status-bar`).
   - `packages/agents` (`@cue2code/agents`): `AgentProvider` (`HostProxyTransport`, `DirectBrowserTransport` for BYOK tokens, `AcpBridgeProvider`), `LocalBridgeTransport` (`HttpWsBridgeTransport` + `ChromeExtensionBridgeTransport`), policy-gated editor tool bindings, and `/ext/ai-assistant`.
   - `packages/ide` (`@cue2code/ide`): batteries-included default preset (`createDefaultWorkbench` / `<DefaultWorkbench />`) enabling all 6 languages, built-in extensions, offline caching, pluggable FS, and ACP/BYOK agents out of the box while allowing a-la-carte opt-outs.
   - `toolchains/{rustc-wasm,java-lsp-wasm}` (`@cue2code/rustc-wasm`, `@cue2code/java-lsp-wasm`): self-contained open-source WASM compiler/LSP toolchains inside the same monorepo, verified with zero host (`@/`) imports by `tests/package-boundaries.test.ts` so they can also be extracted cleanly into standalone repositories later.
2. **In-process TypeScript/React `WorkbenchExtension` API**:
   - Extensions activate with `ctx.{editor, workspace, intellisense, runtimes, ui, policy}` and share React rendering directly (Web Workers stay isolated for LSP/WASM compute).
   - `ctx.policy` enforces Cue2Code's timed-assessment guardrails at the platform boundary (disabling write actions, AI patch apply, and Solutions during timed assessments).
3. **Zero-dependency progressive delivery model (orthogonal, mutually independent add-ons)**:
   - **Level 0 (Plain Browser Tab, 0 installs)**: Full IDE, 6 WASM languages + IntelliSense, pluggable FS, BYOK (`DirectBrowserTransport` + `HostProxyTransport`), and optional in-tab Service Worker offline caching (selective per-language runtime downloads; `/api/*` network-only; disabled in `next dev`; graceful CheerpJ CDN offline fallback).
   - **Optional A — PWA Install**: 1-click installable window + OS `file_handlers` (`launchQueue`), disabled via `pwa: false` when embedded.
   - **Optional B — `LocalBridgeTransport`**: Swappable between `HttpWsBridgeTransport` (local Next.js server or Phase 5 `@cue2code/companion` CLI, zero Chrome extension) and `ChromeExtensionBridgeTransport` (zero-daemon Native Messaging).
   - **Optional C — Cue2Code Domain Extension**: Cue2Code-only `leetcode.com` / `adventofcode.com` cookie & judge bridging.
4. **Phased execution (Implemented Phases 0–5)**:
   - Phase 0/1: Architecture ADR + immediate P0 stabilization PR (`fix/editor-runtime-intellisense-p0`) merged to `main`.
   - Phase 2: Core 8-package extraction + Cue2Code migration with strict zero-`@/lib` import boundaries.
   - Phase 3: Full IDE IntelliSense pass across all 6 languages + Hybrid Rust (`/api/rust/lsp` + upgraded clean-room browser worker).
   - Phase 4: Center Editor Groups, 5 toggleable built-in IDE extensions, policy-gated AI Assistant extension, offline/PWA support, `<DefaultWorkbench />`, and standalone `/ide` sandbox route.
   - Phase 5: Standalone `@cue2code/companion` loopback WebSocket CLI (`Origin` + pairing token + symlink-safe workspace/command jail), opt-in pinned Native Messaging extensions in `tools/cue2code-acp-host.mjs`, and lazy MV3 `optional_permissions` in `spikes/leetcode/extension/`.

## Alternatives Considered
- **15+ separate packages upfront (`packages/lang-*`, `packages/ext-*`)**: Rejected for Phases 2–4 due to workspace config boilerplate while contracts settle; subpath exports inside isolated folders preserve identical tree-shaking and allow a mechanical split later.
- **Iframe / worker-sandboxed UI extensions**: Rejected because React pane/tab integration (Promptbook, Reflection Replay, Solutions) requires synchronous UI composition and low-latency editor selection/edit events; WASM LSPs and runners already remain isolated in Web Workers.
- **Mandatory Chrome extension or PWA for core IDE features**: Rejected because outside adopters and plain-browser Cue2Code users should get full Level 0 functionality with zero install friction.

## Consequences
- Stabilizing Workstream A + IntelliSense P0 regressions on `main` first unblocks daily editor usage immediately before refactoring into `packages/*`.
- All downstream refactoring must forbid `@/lib/*` and `@/components/*` imports inside `packages/*` and maintain strict cue2code recording/replay/gutter/policy invariants.

## Related Documentation
- [[decisions/chose-modular-dockable-workbench|Chose Modular Dockable Workbench]]
- [[decisions/chose-six-language-browser-wasm-runtimes|Chose Six-Language Browser WASM Runtimes]]
- [[concepts/multi-language-ide-and-lsp-architecture|Multi-Language IDE and LSP Architecture]]
