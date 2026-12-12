import { copyFile, mkdir, readFile, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";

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
];

// Tooling kept in the repository for contributors. It is not part of the app that is built or
// served, so it is listed in the root notice only and not in public/runtimes/.
const DEV_TOOLING = [
  {
    name: "unslop",
    purpose: "Agent skill for UI polish",
    version: "8091f22aaf30",
    license: "CC-BY-4.0",
    upstream: "https://github.com/heydamir/unslop",
    notes:
      "By Damir Sokolovsky ([@heydamir](https://x.com/heydamir)). Unmodified copy of `skills/unslop` in `.agents/skills/unslop/`, with the licence text and provenance beside it. Used by `.agents/skills/ui-polish/`.",
  },
];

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

export async function generateThirdPartyNotices(rootDir = process.cwd()) {
  const rows = [];
  for (const item of AUDIT_PACKAGES) {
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

  const lines = [
    "# Third-Party Software Notices (Cue2Code 6-Language Browser Runtimes)",
    "",
    "Cue2Code bundles client-side WebAssembly toolchains and libraries across **Java 25**, **C++23**, **Python 3.14**, **JavaScript**, **TypeScript**, and **Rust**. All components listed below are redistributed under permissive or weak-copyleft / classpath-exception OSS licenses.",
    "",
    "## Licensing Audit Summary",
    "",
    "1. **Rust Clean-Room Compliance (`Frank-III/ra-monaco-astro` Excluded)**: Zero binaries or source files from the unlicensed `ra-monaco-astro` repository are included. Cue2Code uses a clean-room `MIT OR Apache-2.0` Rust Monaco/Worker LSP adapter (`lib/browser-runtimes/workers/rust-lsp-worker.ts`) and `@cue2code/rustc-wasm` (`MIT`, <https://github.com/AngelOnFira/wasm-rustc> + `MIT OR Apache-2.0` Rust sysroot + Apache-2.0/MIT Cranelift/Waffle/WASI) — full notices in [`public/runtimes/rust/LICENSES.md`](runtimes/rust/LICENSES.md).",
    "2. **C++23 `clangd-wasm` Sysroot Notices Populated**: `@algoproclub/clangd-wasm@0.2.0` omitted its populated GNU sysroot notice files inside `LICENSES/`. Complete LLVM (`Apache-2.0 WITH LLVM-exception`), Emscripten (`MIT OR NCSA`), GNU `libstdc++` (`GPL-3.0-or-later WITH GCC-exception-3.1`), and `glibc` (`LGPL-2.1-or-later`) notices and upstream source links are explicitly provided in [`public/runtimes/cpp/LICENSES.md`](runtimes/cpp/LICENSES.md).",
    "3. **Java 25 Open-Source Stack (`Apache-2.0` + `GPL-2.0 WITH Classpath-exception-2.0`)**: `@cue2code/java-lsp-wasm` (TeaVM 0.14.1 WasmGC + OpenJDK 25 `jdk.compiler` & stripped `java.base` API stubs) replaces CheerpJ with 100% open-source self-hosted assets; `@live-codes/java-wasm@0.1.0` (`TeaVM` `Apache-2.0` + OpenJDK 25 `GPL-2.0 WITH Classpath-exception-2.0`) upstream notice is preserved in [`public/runtimes/java/THIRD-PARTY-NOTICES.md`](runtimes/java/THIRD-PARTY-NOTICES.md).",
    "4. **Pyodide Weak Copyleft (`MPL-2.0`)**: Unmodified Pyodide runtime artifacts are served under `/runtimes/python/pyodide/` without modification; upstream source is <https://github.com/pyodide/pyodide>.",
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
    [markdown, ...toolingLines].join("\n"),
    "utf8",
  );

  const runtimesDir = path.join(rootDir, "public", "runtimes");
  await mkdir(path.join(runtimesDir, "cpp"), { recursive: true });
  await mkdir(path.join(runtimesDir, "java"), { recursive: true });
  await mkdir(path.join(runtimesDir, "rust"), { recursive: true });
  await writeFile(path.join(runtimesDir, "THIRD-PARTY-NOTICES.md"), markdown, "utf8");
  await writeFile(path.join(runtimesDir, "cpp", "LICENSES.md"), CPP_LICENSES_MD, "utf8");
  await writeFile(path.join(runtimesDir, "rust", "LICENSES.md"), RUST_LICENSES_MD, "utf8");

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
