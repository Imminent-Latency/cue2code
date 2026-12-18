import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = fileURLToPath(new URL("..", import.meta.url));

const AUDIT_PACKAGES = [
  {
    pkg: "pyodide",
    language: "Python 3.14",
    licenseOverride: "MPL-2.0 (Pyodide) + PSF-2.0 (CPython stdlib) + MIT/NCSA (Emscripten)",
    upstream: "https://github.com/pyodide/pyodide",
    notes: "Unmodified upstream runtime assets self-hosted under public/runtimes/python/pyodide/.",
  },
  {
    pkg: "ty_wasm",
    language: "Python 3.14 LSP",
    upstream: "https://github.com/astral-sh/ty",
    notes: "Astral ty Python type checker & LSP WebAssembly module.",
  },
  {
    pkg: "@astral-sh/ruff-wasm-web",
    language: "Python 3.14 Lint",
    upstream: "https://github.com/astral-sh/ruff",
    notes: "Astral ruff Python linter & syntax checker WebAssembly module.",
  },
  {
    pkg: "sortedcontainers",
    language: "Python 3.14 Stdlib Extension",
    versionOverride: "2.4.0",
    licenseOverride: "Apache-2.0",
    upstream: "https://github.com/grantjenks/python-sortedcontainers",
    notes: "Pure-Python SortedList / SortedDict / SortedSet mounted in Pyodide /site-packages.",
  },
  {
    pkg: "quickjs-emscripten",
    language: "JavaScript / TypeScript Exec",
    upstream: "https://github.com/justjake/quickjs-emscripten",
    notes: "Emscripten WASM bindings for QuickJS-NG.",
  },
  {
    pkg: "@jitl/quickjs-ng-wasmfile-release-sync",
    language: "JavaScript / TypeScript Exec",
    upstream: "https://github.com/quickjs-ng/quickjs",
    notes: "QuickJS-NG ES2024 JavaScript engine compiled to WebAssembly.",
  },
  {
    pkg: "sucrase",
    language: "TypeScript Transpile",
    upstream: "https://github.com/alangpierce/sucrase",
    notes: "Fast TypeScript syntax stripping for single-file execution.",
  },
  {
    pkg: "esbuild-wasm",
    language: "JS / TS Multi-File Bundler",
    upstream: "https://github.com/evanw/esbuild",
    notes: "Optional multi-file ES module bundler for browser JS/TS projects.",
  },
  {
    pkg: "@tsrs/wasm",
    language: "TypeScript 7 Checker",
    upstream: "https://github.com/oxc-project/tsrs",
    notes: "Rust port targeting TypeScript 7 compiler diagnostics in WebAssembly.",
  },
  {
    pkg: "monaco-editor",
    language: "Editor & Built-in TS 5.9.3 LSP",
    upstream: "https://github.com/microsoft/monaco-editor",
    notes: "Bundles Microsoft TypeScript 5.9.3 (Apache-2.0) LanguageService for instant JS/TS completions & hover.",
  },
  {
    pkg: "lodash",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/lodash/lodash",
    notes: "Exposed on globalThis._ matching LeetCode Node 26 environment.",
  },
  {
    pkg: "@datastructures-js/priority-queue",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/priority-queue",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/heap",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/heap",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/queue",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/queue",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/deque",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/deque",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/stack",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/stack",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/linked-list",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/linked-list",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/set",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/set",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/binary-search-tree",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/binary-search-tree",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/trie",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/trie",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@datastructures-js/graph",
    language: "JS / TS LeetCode Runtime Lib",
    upstream: "https://github.com/datastructures-js/graph",
    notes: "LeetCode Node 26 built-in data structures library.",
  },
  {
    pkg: "@algoproclub/clangd-wasm",
    language: "C++23 Browser LSP",
    upstream: "https://github.com/algoproclub/clangd-wasm",
    notes: "Apache-2.0 WITH LLVM-exception; bundled headers.data includes Ubuntu GCC 15.2 libstdc++ (GPLv3 WITH GCC-exception-3.1) and glibc (LGPL-2.1) headers — full notices in public/runtimes/cpp/LICENSES.md.",
  },
  {
    pkg: "@yowasp/clang",
    language: "C++23 Browser Compiler/Exec",
    upstream: "https://codeberg.org/YoWASP/clang",
    notes: "ISC wrapper bundling LLVM/Clang/libc++ (Apache-2.0 WITH LLVM-exception) compiled to wasm32-unknown-wasip1.",
  },
  {
    pkg: "@bjorn3/browser_wasi_shim",
    language: "C++23 & Rust WASI Shim",
    upstream: "https://github.com/bjorn3/browser_wasi_shim",
    notes: "Pure JS WASI preview1 filesystem and stdio host for browser WASM execution.",
  },
  {
    pkg: "@live-codes/java-wasm",
    language: "Java 25 Browser Exec",
    licenseOverride: "Apache-2.0 (TeaVM) + GPLv2 WITH Classpath-exception-2.0 (OpenJDK 25 javac/classlib)",
    upstream: "https://github.com/live-codes/java-wasm",
    notes: "Full TeaVM & OpenJDK 25 notice copied to public/runtimes/java/THIRD-PARTY-NOTICES.md.",
  },
  {
    pkg: "@cue2code/java-lsp-wasm",
    language: "Java 25 Browser LSP",
    versionOverride: "0.1.0",
    licenseOverride: "Apache-2.0 (TeaVM 0.14.1 + shims) + GPL-2.0-only WITH Classpath-exception-2.0 (OpenJDK 25 javac & java.base stubs)",
    upstream: "https://github.com/Vsprocessing/teavm-javac",
    notes: "Compiles OpenJDK 25 jdk.compiler to WasmGC with stripped java.base API stubs (see public/runtimes/java/THIRD-PARTY-NOTICES.md).",
  },
  {
    pkg: "@cue2code/dotnet-wasm",
    language: "C# 14 (.NET 10) Browser LSP & Exec",
    versionOverride: "0.1.0",
    licenseOverride: "Apache-2.0 (Cue2Code wrappers) + MIT (.NET 10 runtime, BCL refs & Roslyn Microsoft.CodeAnalysis.CSharp)",
    upstream: "https://github.com/dotnet/roslyn",
    notes: "Compiles Roslyn Microsoft.CodeAnalysis.CSharp on single-threaded .NET 10 browser-wasm (see public/runtimes/csharp/LICENSES.md).",
  },
];

// Core application and spellcheck dependencies shipped or imported by the Next.js workspace
// (root THIRD-PARTY-NOTICES.md only).
const APP_PACKAGES = [
  {
    pkg: "dictionary-en",
    purpose: "Spellcheck dictionary (SCOWL en_US Hunspell)",
    upstream: "https://github.com/wooorm/dictionaries",
    notes: "Full upstream SCOWL notice is staged alongside dictionary files in `public/spell/license`.",
  },
  {
    pkg: "nspell",
    purpose: "Hunspell spellchecker engine",
    upstream: "https://github.com/wooorm/nspell",
    notes: "Bundled into `public/spell/worker.js` with banner notice in `public/spell/worker.js.LEGAL.txt`.",
  },
  {
    pkg: "next",
    purpose: "React full-stack framework",
    upstream: "https://github.com/vercel/next.js",
    notes: "App Router, server routes, and static asset serving.",
  },
  {
    pkg: "react",
    purpose: "UI rendering library",
    upstream: "https://github.com/facebook/react",
    notes: "Client and server React runtime.",
  },
  {
    pkg: "react-dom",
    purpose: "DOM renderer for React",
    upstream: "https://github.com/facebook/react",
    notes: "Browser DOM bindings for React.",
  },
  {
    pkg: "@mantine/core",
    purpose: "UI component library",
    upstream: "https://github.com/mantinedev/mantine",
    notes: "Core inputs, modals, menus, tabs, and dark theme primitives.",
  },
  {
    pkg: "@mantine/hooks",
    purpose: "UI state & DOM hooks",
    upstream: "https://github.com/mantinedev/mantine",
    notes: "Companion hooks for `@mantine/core`.",
  },
  {
    pkg: "@monaco-editor/loader",
    purpose: "Monaco loader wrapper",
    upstream: "https://github.com/suren-atoyan/monaco-react",
    notes: "Loads self-hosted Monaco assets from `public/monaco/vs`.",
  },
  {
    pkg: "dompurify",
    purpose: "HTML sanitizer",
    upstream: "https://github.com/cure53/DOMPurify",
    notes: "Dual-licensed MPL-2.0 OR Apache-2.0; Cue2Code elects Apache-2.0.",
  },
  {
    pkg: "lucide-react",
    purpose: "UI icon set",
    upstream: "https://github.com/lucide-icons/lucide",
    notes: "Permissive ISC icon components.",
  },
  {
    pkg: "react-markdown",
    purpose: "Markdown renderer",
    upstream: "https://github.com/remarkjs/react-markdown",
    notes: "Renders coach, review, and Promptbook prose safely.",
  },
  {
    pkg: "remark-gfm",
    purpose: "GitHub Flavored Markdown plugin",
    upstream: "https://github.com/remarkjs/remark-gfm",
    notes: "GFM tables, task lists, and strikethrough support.",
  },
  {
    pkg: "remark-math",
    purpose: "Markdown math parser plugin",
    upstream: "https://github.com/remarkjs/remark-math",
    notes: "Parses inline ($...$) and display ($$...$$) LaTeX math syntax in CoachText.",
  },
  {
    pkg: "rehype-katex",
    purpose: "KaTeX rehype renderer plugin",
    upstream: "https://github.com/remarkjs/remark-math",
    notes: "Converts parsed math nodes into KaTeX HTML/MathML output.",
  },
  {
    pkg: "katex",
    purpose: "LaTeX math typesetting library",
    upstream: "https://github.com/KaTeX/KaTeX",
    notes: "Renders mathematical notation and complexity expressions cleanly across themes.",
  },
  {
    pkg: "modern-screenshot",
    purpose: "Client DOM screenshot capture",
    upstream: "https://github.com/qq15725/modern-screenshot",
    notes: "Local bug-report screenshot helper in `components/report-problem.tsx`.",
  },
  {
    pkg: "idb",
    purpose: "IndexedDB promise wrapper",
    upstream: "https://github.com/jakearchibald/idb",
    notes: "Powers `duoleetcode-recovery` and `c2c-problem-cache` IndexedDB stores.",
  },
  {
    pkg: "zod",
    purpose: "Runtime schema validation",
    upstream: "https://github.com/colinhacks/zod",
    notes: "Validates API payloads, snapshots, settings, and structured outputs.",
  },
  {
    pkg: "@pydantic/monty",
    purpose: "Sandboxed Python coach runtime",
    upstream: "https://github.com/pydantic/monty",
    notes: "Executes structured reflection notebook scripts in a sandboxed interpreter.",
  },
  {
    pkg: "@agentclientprotocol/codex-acp",
    purpose: "ACP adapter for OpenAI Codex",
    upstream: "https://github.com/zed-industries/codex-acp",
    notes: "Spawns local Codex ACP sessions when configured by the user.",
  },
  {
    pkg: "@agentclientprotocol/claude-agent-acp",
    purpose: "ACP adapter for Claude Code",
    upstream: "https://github.com/zed-industries/claude-agent-acp",
    notes: "Apache-2.0 adapter; pulls proprietary transitive dependency `@anthropic-ai/claude-agent-sdk` (see Transitive & External Distribution Notes).",
  },
];

// Tooling kept in the repository for contributors. It is not part of the app that is built or
// served, so it is listed in the root notice only and not in public/runtimes/.
const DEV_TOOLING = [
  {
    name: "doctrack",
    purpose: "Repository knowledge graph & LSP validation skill",
    version: "4.0.0",
    license: "MIT",
    upstream: "https://github.com/liamstar97/doctrack",
    notes: "Skill definition and references kept under `.agents/skills/doctrack/`.",
  },
  {
    name: "unslop",
    purpose: "Interface copy and general writing",
    version: "2026-12-13 snapshot",
    license: "MIT",
    upstream: "https://github.com/cursor/plugins/tree/main/pstack/skills/unslop",
    notes: "By Lauren Tan. See `.agents/skills/unslop/LICENSE` and the source note in `SKILL.md`.",
  },
];

const DISTRIBUTION_NOTES_LINES = [
  "## Transitive & External Distribution Notes",
  "",
  "- **Proprietary Transitive SDK (`@anthropic-ai/claude-agent-sdk`)**: Pulled in as a transitive dependency of `@agentclientprotocol/claude-agent-acp` (`Apache-2.0`). Its package license states `© Anthropic PBC. All rights reserved. Use is subject to the Legal Agreements outlined here: https://code.claude.com/docs/en/legal-and-compliance.` End users install it from npm when setting up from source; do **not** redistribute standalone archives or container images containing pre-bundled `node_modules/@anthropic-ai/claude-agent-sdk` without verifying Anthropic's distribution terms.",
  "- **LGPL-3.0 Image Codecs (`@img/sharp-libvips-*`)**: Optional native transitive dependencies pulled in by `next` for `next/image`. If distributing packaged builds that bundle `node_modules/`, preserve the LGPL-3.0 notices and relinkability requirements.",
  "- **Build-Time Browser Data (`caniuse-lite`)**: Transitive `CC-BY-4.0` dependency used by `next`/Browserslist during compilation; attribution to Alexis Deveria / Can I Use (<https://github.com/browserslist/caniuse-lite>).",
  "- **Atelier & Base2Tone Color Schemes (`atelierbram/syntax-highlighting`)**: `MIT` License, Copyright (c) Bram de Haan (<https://github.com/atelierbram/syntax-highlighting>). All 10 Atelier schemes (Dark and Light) and 10 Base2Tone Dark palettes are ported into `packages/code-editor/src/themes.ts`.",
  "- **External Web Fonts**: UI fonts (`DM Sans`, `Manrope`) via `app/globals.css` under `OFL-1.1`, plus optional monospace editor fonts loaded on demand from Google Fonts (`JetBrains Mono`, `Fira Code`, `Cascadia Code`, `IBM Plex Mono`, `Source Code Pro`, `Geist Mono`, `Roboto Mono`, `Inconsolata`, `Ubuntu Mono` under `OFL-1.1` / `Apache-2.0` / `Ubuntu Font License 1.0`); zero font binaries are vendored in this repository.",
  "",
];

async function resolvePackageRows(rootDir, items) {
  const rows = [];
  for (const item of items) {
    let version = item.versionOverride ?? "N/A";
    let license = item.licenseOverride ?? "Unknown";
    const pkgPath = path.join(rootDir, "node_modules", item.pkg, "package.json");
    if (existsSync(pkgPath)) {
      const meta = JSON.parse(await readFile(pkgPath, "utf8"));
      version = meta.version ?? version;
      if (!item.licenseOverride && meta.license) {
        license = String(meta.license);
      }
    }
    rows.push({ ...item, version, license });
  }
  return rows;
}

async function loadVerbatimLicenseSections(rootDir, entries) {
  const out = [];
  for (const { heading, relPath } of entries) {
    const primary = path.join(rootDir, relPath);
    const fallback = path.join(REPO_ROOT, relPath);
    const target = existsSync(primary) ? primary : fallback;
    if (!existsSync(target)) {
      throw new Error(`Missing required license text file: ${relPath}`);
    }
    const text = (await readFile(target, "utf8")).trimEnd();
    out.push(`### ${heading}`, "", "```text", text, "```", "");
  }
  return out.join("\n");
}

const CPP_LICENSES_MD = `# Third-Party Notices for Browser C++23 Clangd (\`@algoproclub/clangd-wasm\`)

Notice: Upstream \`@algoproclub/clangd-wasm@0.2.0\` ships \`LICENSES/README.md\` noting that release CI left the sysroot notice directory unpopulated. Cue2Code explicitly bundles the required notices and source references below alongside \`/runtimes/cpp/\`.

## 1. @algoproclub/clangd-wasm & LLVM / Clang / clangd
- **License**: \`Apache-2.0 WITH LLVM-exception\`
- **Upstream wrapper**: <https://github.com/algoproclub/clangd-wasm>
- **LLVM / Clang source (LLVM 23.x)**: <https://github.com/llvm/llvm-project>

## 2. Emscripten Runtime Glue (\`clangd-runtime.mjs\`)
- **License**: \`MIT OR NCSA\` (University of Illinois / NCSA Open Source License)
- **Upstream source**: <https://github.com/emscripten-core/emscripten>

## 3. GNU libstdc++ Headers (\`headers.data\`, GCC / g++ 15.2 AArch64 sysroot)
- **License**: \`GPL-3.0-or-later WITH GCC-exception-3.1\` (GNU General Public License v3 with GCC Runtime Library Exception 3.1)
- **Corresponding source**: <https://gcc.gnu.org/git/gcc.git> and Ubuntu \`gcc-15\` source package (<https://launchpad.net/ubuntu/+source/gcc-15>)

## 4. GNU C Library (glibc) Headers (\`headers.data\`)
- **License**: \`LGPL-2.1-or-later\` (GNU Lesser General Public License v2.1 or later)
- **Corresponding source**: <https://sourceware.org/git/glibc.git> and Ubuntu \`glibc\` source package (<https://launchpad.net/ubuntu/+source/glibc>)
`;

const RUST_LICENSES_MD = `# Third-Party Notices for Browser Rust 2024 (\`@cue2code/rustc-wasm\`)

Notice: Cue2Code stages pinned WebAssembly compiler and sysroot artifacts from \`AngelOnFira/wasm-rustc\` (\`artifacts-test-7\`) alongside \`public/runtimes/rust/\`.

## 1. @cue2code/rustc-wasm, AngelOnFira/wasm-rustc & weblings (clif2wasm, riwl)
- **License**: \`MIT\`
- **Copyright**: \`Copyright (c) 2026 Forest Anderson\` & Cue2Code Contributors
- **Upstream**: <https://github.com/AngelOnFira/wasm-rustc>, <https://github.com/AngelOnFira/weblings>, <https://github.com/AngelOnFira/rust/tree/riw-wasm20>

## 2. Rust Compiler (rustc) & Standard Library (std, core, alloc)
- **License**: \`MIT OR Apache-2.0\`
- **Upstream**: <https://github.com/rust-lang/rust>, <https://github.com/bjorn3/rust>

## 3. Cranelift & Waffle
- **License**: \`Apache-2.0 WITH LLVM-exception\` (Cranelift), \`Apache-2.0\` (Waffle)
- **Upstream**: <https://github.com/bytecodealliance/wasmtime>, <https://github.com/bytecodealliance/waffle>

## 4. WASI SDK (wasi-libc / wasm32-wasip1 sysroot) & browser_wasi_shim
- **License**: \`Apache-2.0 WITH LLVM-exception\` / \`MIT\` / \`BSD-2-Clause\` (\`wasi-sdk-32\`), \`MIT OR Apache-2.0\` (\`@bjorn3/browser_wasi_shim\`)
- **Upstream**: <https://github.com/WebAssembly/wasi-sdk>, <https://github.com/bjorn3/browser_wasi_shim>
`;

const CSHARP_LICENSES_MD = `# Third-Party Notices for Browser C# 14 / .NET 10 (\`@cue2code/dotnet-wasm\`)

Notice: Cue2Code bundles single-threaded .NET 10 \`browser-wasm\` runtime artifacts and Roslyn (\`Microsoft.CodeAnalysis.CSharp\`) under \`public/runtimes/csharp/\`.

## 1. .NET 10 Runtime & BCL Reference Assemblies (\`dotnet/runtime\`)
- **License**: \`MIT\`
- **Copyright**: \`Copyright (c) .NET Foundation and Contributors\`
- **Upstream**: <https://github.com/dotnet/runtime>

## 2. Roslyn C# Compiler & Semantic Engine (\`Microsoft.CodeAnalysis.CSharp\`)
- **License**: \`MIT\`
- **Copyright**: \`Copyright (c) .NET Foundation and Contributors\`
- **Upstream**: <https://github.com/dotnet/roslyn>
`;

export async function generateThirdPartyNotices(rootDir = process.cwd()) {
  const rows = await resolvePackageRows(rootDir, AUDIT_PACKAGES);
  const appRows = await resolvePackageRows(rootDir, APP_PACKAGES);

  const lines = [
    "# Third-Party Software Notices (Cue2Code 7-Language Browser Runtimes)",
    "",
    "Cue2Code bundles client-side WebAssembly toolchains and libraries across **Java 25**, **C++23**, **Python 3.14**, **JavaScript**, **TypeScript**, **Rust**, and **C# 14 (.NET 10)**. All components listed below are redistributed under permissive or weak-copyleft / classpath-exception OSS licenses.",
    "",
    "## Licensing Audit Summary",
    "",
    "1. **Rust Clean-Room Compliance (`Frank-III/ra-monaco-astro` Excluded)**: Zero binaries or source files from the unlicensed `ra-monaco-astro` repository are included. Cue2Code uses a clean-room `MIT OR Apache-2.0` Rust Monaco/Worker LSP adapter (`lib/browser-runtimes/workers/rust-lsp-worker.ts`) and `@cue2code/rustc-wasm` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc> + `MIT OR Apache-2.0` Rust sysroot + Apache-2.0/MIT Cranelift/Waffle/WASI) — full notices in [`public/runtimes/rust/LICENSES.md`](runtimes/rust/LICENSES.md).",
    "2. **C++23 `clangd-wasm` Sysroot Notices Populated**: `@algoproclub/clangd-wasm@0.2.0` omitted its populated GNU sysroot notice files inside `LICENSES/`. Complete LLVM (`Apache-2.0 WITH LLVM-exception`), Emscripten (`MIT OR NCSA`), GNU `libstdc++` (`GPL-3.0-or-later WITH GCC-exception-3.1`), and `glibc` (`LGPL-2.1-or-later`) notices and upstream source links are explicitly provided in [`public/runtimes/cpp/LICENSES.md`](runtimes/cpp/LICENSES.md).",
    "3. **Java 25 Open-Source Stack (`Apache-2.0` + `GPL-2.0 WITH Classpath-exception-2.0`)**: `@cue2code/java-lsp-wasm` (TeaVM 0.14.1 WasmGC + OpenJDK 25 `jdk.compiler` & stripped `java.base` API stubs) replaces CheerpJ with 100% open-source self-hosted assets; `@live-codes/java-wasm@0.1.0` (`TeaVM` `Apache-2.0` + OpenJDK 25 `GPL-2.0 WITH Classpath-exception-2.0`) upstream notice is preserved in [`public/runtimes/java/THIRD-PARTY-NOTICES.md`](runtimes/java/THIRD-PARTY-NOTICES.md).",
    "4. **Pyodide Weak Copyleft (`MPL-2.0`)**: Unmodified Pyodide runtime artifacts are served under `/runtimes/python/pyodide/` without modification; upstream source is <https://github.com/pyodide/pyodide>.",
    "5. **English Spellcheck Dictionary (`(MIT AND BSD)`)**: SCOWL `en_US` Hunspell dictionary and compiled `nspell` worker notices are served beside the dictionary at [`/spell/license`](/spell/license) and `/spell/worker.js.LEGAL.txt`.",
    "",
    "## Package Inventory",
    "",
    "| Package / Component | Language Track | Version | Verified License | Upstream Source | Notes |",
    "|---|---|---:|---|---|---|",
    ...rows.map(
      (r) =>
        `| \`${r.pkg}\` | ${r.language} | \`${r.version}\` | \`${r.license}\` | <${r.upstream}> | ${r.notes} |`,
    ),
    "",
    "## Rust Zero-Companion Toolchain (`MIT` / `MIT OR Apache-2.0`)",
    "",
    "- **Rust Browser LSP Worker** (`lib/browser-runtimes/workers/rust-lsp-worker.ts`): `MIT OR Apache-2.0` (Cue2Code clean-room implementation; zero assets copied from `ra-monaco-astro`).",
    "- **Rust Execution Runner** (`@cue2code/rustc-wasm`, `lib/browser-runtimes/workers/rust-exec-worker.ts`): `MIT`, running `AngelOnFira/wasm-rustc@artifacts-test-7` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc>, Rust `std` `MIT OR Apache-2.0`) with `@bjorn3/browser_wasi_shim` (`MIT OR Apache-2.0`). Full notices in `public/runtimes/rust/LICENSES.md`.",
    "",
  ];

  const markdown = lines.join("\n");
  const appLines = [
    "## Application & Spellcheck Dependencies",
    "",
    "| Package / Component | Purpose | Version | Verified License | Upstream Source | Notes |",
    "|---|---|---:|---|---|---|",
    ...appRows.map(
      (r) =>
        `| \`${r.pkg}\` | ${r.purpose} | \`${r.version}\` | \`${r.license}\` | <${r.upstream}> | ${r.notes} |`,
    ),
    "",
    ...DISTRIBUTION_NOTES_LINES,
  ];
  const toolingLines = [
    "## Development Tooling (Not Shipped in the App)",
    "",
    "| Component | Purpose | Version | Verified License | Upstream Source | Notes |",
    "|---|---|---:|---|---|---|",
    ...DEV_TOOLING.map(
      (t) =>
        `| \`${t.name}\` | ${t.purpose} | \`${t.version}\` | \`${t.license}\` | <${t.upstream}> | ${t.notes} |`,
    ),
    "",
  ];
  await writeFile(
    path.join(rootDir, "THIRD-PARTY-NOTICES.md"),
    [markdown, ...appLines, ...toolingLines].join("\n"),
    "utf8",
  );

  const cppFullTexts = await loadVerbatimLicenseSections(rootDir, [
    { heading: "Apache License 2.0", relPath: "LICENSE" },
    { heading: "LLVM Exception to the Apache 2.0 License", relPath: "LICENSES/LLVM-exception.txt" },
    { heading: "MIT License", relPath: "LICENSES/MIT.txt" },
    { heading: "University of Illinois / NCSA Open Source License", relPath: "LICENSES/NCSA.txt" },
    { heading: "GNU General Public License, Version 3", relPath: "LICENSES/GPL-3.0-or-later.txt" },
    { heading: "GCC Runtime Library Exception, Version 3.1", relPath: "LICENSES/GCC-exception-3.1.txt" },
    { heading: "GNU Lesser General Public License, Version 2.1", relPath: "LICENSES/LGPL-2.1-or-later.txt" },
  ]);
  const rustFullTexts = await loadVerbatimLicenseSections(rootDir, [
    { heading: "MIT License", relPath: "LICENSES/MIT.txt" },
    { heading: "Apache License 2.0", relPath: "LICENSE" },
    { heading: "LLVM Exception to the Apache 2.0 License", relPath: "LICENSES/LLVM-exception.txt" },
    { heading: "BSD 2-Clause License", relPath: "LICENSES/BSD-2-Clause.txt" },
  ]);
  const csharpFullTexts = await loadVerbatimLicenseSections(rootDir, [
    { heading: "MIT License", relPath: "LICENSES/MIT.txt" },
    { heading: "Apache License 2.0", relPath: "LICENSE" },
  ]);

  const runtimesDir = path.join(rootDir, "public", "runtimes");
  await mkdir(path.join(runtimesDir, "cpp"), { recursive: true });
  await mkdir(path.join(runtimesDir, "java"), { recursive: true });
  await mkdir(path.join(runtimesDir, "rust"), { recursive: true });
  await mkdir(path.join(runtimesDir, "csharp"), { recursive: true });
  await writeFile(path.join(runtimesDir, "THIRD-PARTY-NOTICES.md"), markdown, "utf8");
  await writeFile(
    path.join(runtimesDir, "cpp", "LICENSES.md"),
    `${CPP_LICENSES_MD}\n## Full License Texts\n\n${cppFullTexts}`,
    "utf8",
  );
  await writeFile(
    path.join(runtimesDir, "rust", "LICENSES.md"),
    `${RUST_LICENSES_MD}\n## Full License Texts\n\n${rustFullTexts}`,
    "utf8",
  );
  await writeFile(
    path.join(runtimesDir, "csharp", "LICENSES.md"),
    `${CSHARP_LICENSES_MD}\n## Full License Texts\n\n${csharpFullTexts}`,
    "utf8",
  );

  const javaNoticesSrc = path.join(
    rootDir,
    "node_modules",
    "@live-codes",
    "java-wasm",
    "THIRD-PARTY-NOTICES.md",
  );
  if (existsSync(javaNoticesSrc)) {
    await copyFile(javaNoticesSrc, path.join(runtimesDir, "java", "THIRD-PARTY-NOTICES.md"));
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  await generateThirdPartyNotices(process.cwd());
}
