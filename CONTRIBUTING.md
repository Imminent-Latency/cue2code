# Contributing to Cue2Code

Give your coding agent this prompt from the repository root.

> Set up Cue2Code for development in a separate worktree. Follow CONTRIBUTING.md, verify the checkout, and start the sandbox. Give me its URL and report any checks that failed.

An agent can run the steps below directly. A human can run the same commands from a terminal on macOS or Linux.

## Prepare a checkout

1. From the cloned repository, create a sibling worktree. If you already have a worktree for this task, use it. Substitute a descriptive, unused branch and directory name.

   ```sh
   git worktree add -b dev/my-change ../cue2code-my-change HEAD
   cd ../cue2code-my-change
   ```

2. Use Node.js 26 or newer with npm. If you use nvm, run `nvm install` in the checkout to select the project's version. Then run the contributor bootstrap.

   ```sh
   npm run setup:dev
   ```

   This installs the npm workspaces from the lockfile, stages editor and runtime assets, generates Next.js route types and typechecks the app. The first run downloads the pinned Rust browser compiler and Python library. It also unpacks the Java language server shipped with this checkout.

3. Read [AGENTS.md](AGENTS.md) and [.doctrack/_project.md](.doctrack/_project.md). Before changing code, read the feature, component and decision notes for the area you will touch. Consult the installed guides under `node_modules/next/dist/docs/` for Next.js changes.

### Connect the agent's knowledge graph tools

The worktree contains the vault, skills and MCP definitions. If your agent supports project MCP servers, load [.mcp.json](.mcp.json) with the **worktree root** as its working directory. For clients with a different configuration format, register both stdio commands listed there. Use `npx -y @bitbonsai/mcpvault@latest .doctrack` (vault reads and edits) and `doctrack-mcp` (code-to-note index). With Cargo installed, the following commands install and verify the indexer.

```sh
cargo install --git https://github.com/liamstar97/doctrack.git dt-mcp
doctrack-mcp --coverage
```

If the binary is already installed, just run the coverage command. Reload the agent's project MCP connections and verify it can read `_project.md` from this worktree. Agents with filesystem access can also read and edit the Markdown notes directly. After changing a module, update the affected notes and validate them with `doctrack-mcp --validate-note <vault-relative-path>`.

## Verify the checkout

```sh
npm test
npm run leetcode:test
```

The app test runner creates temporary data and settings. The second suite covers the browser bridge. For a focused run, use e.g. `npm test -- tests/routes.test.ts`. To verify the production bundle, run `npm run build`.

## Run the sandbox

Use a data directory inside this worktree and a free loopback port. Start in a shell with default database, backup and settings paths.

```sh
CUE_DATA_DIR="$PWD/.local/contributor-data" DUO_PORT=4319 npm run dev:test
```

Keep the process running. Open **http://127.0.0.1:4319** (or the port you selected) and check that `/api/state` returns HTTP 200 with `"sandboxMode":true`. Report the worktree, branch, URL and check results when handing off. Ctrl+C stops the sandbox. For a production practice session use the [local launch instructions](README.md#run-locally).

## Set up only the integration you are changing

| Working on | Additional setup or verification |
| --- | --- |
| Browser bridge | The standard extension trusts loopback port 4318. To test at 4319, run `npm run leetcode:extension -- --origin http://127.0.0.1:4319` in this worktree, then load its extension in a separate Chromium profile using the [bridge setup steps](README.md#connect-leetcode-or-advent-of-code). Regenerate with `npm run leetcode:extension` to restore the standard origins before committing. |
| Browser E2E | Run `npm run build`, then `npx playwright install chromium` and `node tools/verify-ide-e2e.mjs`. The six-language suite also uses Firefox and WebKit. |
| Java language server | For changes under `toolchains/java-lsp-wasm`, set `JAVA_HOME` to a JDK 25 installation and run `npm run java:lsp:pack`. This compiles and tests the server and refreshes its versioned archive. Include the archive with the source change. Normal builds use the archive when its inputs match. To test your own extracted artifacts, set `CUE2CODE_JAVA_LSP_ARTIFACTS_DIR`. |
| Rust compiler | Ordinary development downloads the release pinned in `toolchains/rustc-wasm/artifacts.lock`. Compiler maintainers use the [Rust build workflow](.github/workflows/build-rustc-wasm.yml). |
| AI coaching | Configure the provider you intend to exercise in Settings. Run live smokes or evals only when the task calls for model usage. `.envrc.local.example` lists optional endpoint and eval settings. |
