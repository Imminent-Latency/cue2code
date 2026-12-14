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

### Set up the Doctrack CLI

Install the [Doctrack CLI](https://github.com/liamstar97/doctrack/releases/latest) if it is missing. Run the coverage check from the worktree root.

```sh
doctrack coverage
```

Read and edit the vault as Markdown in `.doctrack/`. Use `doctrack docs <project-relative-file>` to find relevant notes, and validate each updated note with `doctrack validate <vault-relative-path>`.

## Verify the checkout

```sh
npm test
npm run leetcode:test
```

The app test runner creates temporary data and settings. The second suite covers the browser bridge. For a focused run, pass one test file, such as `npm test -- tests/routes.test.ts`. To verify the production bundle, run `npm run build`.

## Run the sandbox

Use a data directory inside this worktree and a free loopback port. Start in a shell with default database, backup and settings paths.

```sh
C2C_DATA_DIR="$PWD/.local/contributor-data" C2C_PORT=4319 npm run dev:test
```

Keep the process running. Open **http://127.0.0.1:4319** (or the port you selected) and check that `/api/state` returns HTTP 200 with `"sandboxMode":true`. Report the worktree, branch, URL and check results when handing off. Ctrl+C stops the sandbox. For a production practice session use the [local launch instructions](README.md#run-locally).

## Set up only the integration you are changing

| Working on | Additional setup or verification |
| --- | --- |
| Browser bridge | The standard extension trusts loopback port 4318. To test at 4319, run `npm run leetcode:extension -- --origin http://127.0.0.1:4319` in this worktree, then load its extension in a separate Chromium profile using the [bridge setup steps](README.md#connect-leetcode-or-advent-of-code). Regenerate with `npm run leetcode:extension` to restore the standard origins before committing. |
| Firefox bridge | Run `npm run leetcode:extension:pack -- --origin http://127.0.0.1:4319`. Use **Load Temporary Add-on** in `about:debugging#/runtime/this-firefox` with the generated Firefox ZIP. To submit a release, package again using only the default origins. The Chrome Web Store and AMO each sign their own upload. Publish the sideload ZIP, Firefox ZIP, and checksums under the matching stable `ext-vX.Y.Z` GitHub release so manual update checks can find them. |
| Browser E2E | Run `npm run build`, then `npx playwright install chromium` and `node tools/verify-ide-e2e.mjs`. The six-language suite also uses Firefox and WebKit. |
| Java language server | For changes under `toolchains/java-lsp-wasm`, set `JAVA_HOME` to a JDK 25 installation and run `npm run java:lsp:pack`. This compiles and tests the server and refreshes its versioned archive. Include the archive with the source change. Normal builds use the archive when its inputs match. To test your own extracted artifacts, set `C2C_JAVA_LSP_ARTIFACTS_DIR`. |
| Rust compiler | Ordinary development downloads the release pinned in `toolchains/rustc-wasm/artifacts.lock`. Compiler maintainers use the [Rust build workflow](.github/workflows/build-rustc-wasm.yml). |
| AI coaching | Configure the provider you intend to exercise in Settings. Run live smokes or evals only when the task calls for model usage. `.envrc.local.example` lists optional endpoint and eval settings. |
