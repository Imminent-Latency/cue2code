---
feature: "[[features/workspace-shell-and-routing]]"
type: component
files:
  - packages/vfs/src/index.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]]"
  - "[[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]"
related:
  - "[[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]"
aliases:
  - "Virtual Filesystem Package Barrel"
summary: "Provides the @cue2code/vfs public entry point re-exporting core VFS contracts, file-tree helpers, and in-memory, OPFS, local-disk, and cloud-sync filesystem adapters."
---

# Virtual Filesystem Package Barrel

> [!abstract] At a glance
> `@cue2code/vfs` unifies in-memory, browser OPFS, File System Access API (`LocalDiskFileSystem`), and cloud-sync workspace storage behind one barrel export. Workbench panes and default IDE configurations import every VFS backend and file-tree utility through `packages/vfs/src/index.ts`.

## Responsibility
Exposes the `@cue2code/vfs` package entry point (`packages/vfs/src/index.ts`) consumed across `@cue2code/ide` and `@cue2code/workbench`.

## Architecture & Key Symbols

| Re-export | Purpose |
|---|---|
| `./types` | Common virtual filesystem interfaces and change event contracts. |
| `./file-tree` | Hierarchical tree construction and path-sorting helpers for file explorers. |
| `./memory-fs` | Ephemeral in-memory `MemoryFileSystem` implementation for standalone and single-file workspaces. |
| `./opfs-fs` | Origin Private File System adapter for persistent browser workspaces. |
| `./local-disk-fs` | `LocalDiskFileSystem` adapter backed by the browser `showDirectoryPicker` API. |
| `./cloud-sync-fs` | Synchronized remote workspace filesystem adapter. |

## Relationships
- **Consumed by**: [[components/workspace-shell-and-routing/file-explorer-and-tree|File Explorer and Tree]], [[components/workspace-shell-and-routing/modular-dockable-workbench|Modular Dockable Workbench (Standalone IDE and Built-in Extensions)]]
- **Decided in**: [[decisions/chose-modular-ide-platform-architecture|Chose Modular IDE Platform Architecture]]
