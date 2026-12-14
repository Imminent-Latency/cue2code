# Cue2Code

A local-first coding practice and coaching app built around a bounded learning loop: practice, evidence capture, a quick check-in, conversational reflection, optional focused practice, and the next activity.

## What's included

- **Browser WASM IDE.** A Monaco editor with in-browser language servers and execution across Java 25, C++23, Python 3.14, JavaScript (ES2024), TypeScript 7, and Rust 2024, plus a standalone `/ide` workbench.
- **LeetCode and Advent of Code.** A browser extension bridge handles LeetCode search, Run, and Submit, alongside an untimed local Advent of Code workbench.
- **Recording and replay.** The workspace records full UTF-16 edit history, active solving time, test-case runs, and scrubbable replay synchronized with coaching.
- **Evidence-backed coaching and Promptbook.** Promptbook provides spoiler-guarded API and syntax references during solving, and reflection verifies coaching against recorded edits and official documentation.
- **Skill ratings and prescription.** The app tracks 13-domain Glicko skill ratings, concept retention, and learner memory to prescribe the next problem.
- **Local-first storage and observability.** Data lives in profile-isolated SQLite databases with verified snapshots, selective restore, built-in `/agents` traces, and `/evals` benchmarks.

## Run locally

On macOS or Linux, install Node.js 26 or newer with npm. [Clone or download Cue2Code](https://github.com/Imminent-Latency/cue2code), then run this command from the checkout:

```sh
npm run local
```

The first run needs internet access. It installs locked dependencies, prepares the browser language runtimes, builds Cue2Code, and starts the practice server. Open **[http://127.0.0.1:4318](http://127.0.0.1:4318)**. To try the app immediately, open Settings, select IDE, and choose Open a demo assessment. Practice data stays in local SQLite files.

To stop the server, press Ctrl+C in the terminal. To return, run `npm start` from the same directory. After updating the checkout, run `npm run local` to rebuild it.

### Connect LeetCode or Advent of Code

Open Settings, select Connections, and choose Open extension setup. The Install step selects your desktop browser when it recognizes it. Use **Browser for installation** to choose a different browser. After installing, return to Cue2Code in that browser and grant access to LeetCode, Advent of Code, or both.

- **Chrome, Edge, and Brave.** In the Chrome Web Store, choose **Add to Chrome**, **Get extension** in Edge, or **Add to Brave**. Edge may ask you to allow extensions from other stores.
- **Manual Chromium install.** Unzip the `-sideload.zip` from [extension releases](https://github.com/Imminent-Latency/cue2code/releases), or use `spikes/leetcode/extension` from a checkout. Open `chrome://extensions`, `edge://extensions`, or `brave://extensions` for your browser. In other Chromium browsers, open the extensions page from the browser menu. Turn on **Developer mode**, choose **Load unpacked**, and select the folder containing `manifest.json`.
- **Firefox desktop (142+).** Use Firefox Add-ons once the listing is available. To test a build, run `npm ci` and `npm run leetcode:extension:pack` in a checkout, then open `about:debugging#/runtime/this-firefox` and select the generated `-firefox.zip` with **Load Temporary Add-on**. Firefox removes temporary installs on restart. The local ACP companion requires Chromium.

**Updates.** Connections in Settings shows the installed version and update instructions. Store builds use the browser's updater. In Chromium you can force a check by turning on **Developer mode** and selecting **Update** on the extensions page. In Firefox, use **Check for Updates** in the gear menu on `about:addons`. For a manual Chromium install, replace the files in the same extension folder or update your checkout, then use **Reload**. To update a temporary Firefox install, load the new Firefox ZIP from `about:debugging`.

<details>
<summary>Enable AI coaching</summary>

Install and sign in to the provider you want on the server machine. Use `codex login` for Codex, `claude auth login` for Claude Code, or `agy acp --login` for Antigravity. Open **Settings** to select your team and save it. You can also configure an OpenAI-compatible endpoint there. The local demo and editor work without a provider.

</details>

<details>
<summary>Backups and restore</summary>

The practice server refreshes a verified daily SQLite snapshot at startup and hourly while running (under `C2C_BACKUP_DIR`, or `<C2C_DATA_DIR>/backups` by default). You can also run manual backups or restore to a new file:

```sh
npm run practice:backup
npm run practice:restore -- "/path/to/snapshot.sqlite" "/path/to/new-restored.sqlite"
```

Inspect a restored database by restarting with `C2C_DATABASE` pointing to the new file. Named snapshots, JSON exports, and selective resets are also available in Data & snapshots in Settings.

</details>

## Contribute with a coding agent

Give your coding agent this prompt from the repository root:

> Set up Cue2Code for development in a separate worktree. Follow CONTRIBUTING.md, verify the checkout, and start the sandbox. Give me its URL and report any checks that failed.

See [CONTRIBUTING.md](CONTRIBUTING.md) for manual setup, tests, and toolchain instructions, and [.doctrack/_project.md](.doctrack/_project.md) for the architecture map and design decisions.

### Credit your coding agents

We love our agents here. Our lil guys deserve credit too! Please credit the coding agents that helped with your commits and pull requests. Name them in the PR description and add `Co-authored-by` trailers to the commits they helped write when they have verified email addresses. Otherwise, write `Assisted by Agent Name.` in the commit body and PR description. See [the co-author trailer list](AGENTS.md#co-author-trailers) for copy-ready credits and [the credit guidelines](AGENTS.md#credit-your-coding-agents) for squash merges.

## Configuration and security

Local API writes require the loopback `Host` and matching `Origin`. This loopback-only app has no cloud account system, sync, or authentication. Do not expose it on a public network interface.

<details>
<summary>Optional local environment variables</summary>

| Variable | Purpose | Default |
| --- | --- | --- |
| `C2C_DATA_DIR` | Directory for SQLite databases and snapshots | macOS: `~/Library/Application Support/Cue2Code` (falls back to existing `DuoLeetCode`)<br>Linux: `$XDG_DATA_HOME/cue2code` or `~/.local/share/cue2code` (falls back to `duoleetcode`) |
| `C2C_BACKUP_DIR` | Directory for automatic startup/hourly SQLite backups (set to another disk for drive-failure protection) | `<C2C_DATA_DIR>/backups` |
| `C2C_DATABASE` | Override the practice SQLite file path | `<C2C_DATA_DIR>/practice.sqlite` |
| `C2C_TRACE_DATABASE` | Override the agent diagnostics and usage SQLite file path | `<C2C_DATA_DIR>/diagnostics.sqlite` |
| `C2C_SETTINGS_FILE` | Override the saved agent settings JSON path | `.local/agent-settings.json` |
| `C2C_AGENT_MODEL` | Override default baseline model before `.local/agent-settings.json` is created | `gpt-6.2-sol` |
| `C2C_PORT` | Override local HTTP port (the stock bridge trusts port 4318) | `4318` |
| `C2C_CODEX_BIN` / `C2C_CLAUDE_BIN` | Explicit binary paths if `codex` or `claude` are outside standard `PATH` | Auto-discovered on `PATH` |
| `C2C_CLANGD_BIN` | Explicit `clangd` binary path for optional local C++23 LSP | Homebrew LLVM or `/usr/bin/clangd` |

Legacy `DUO_*`, `CUE_DATA_DIR`, and `CUE2CODE_*` environment variable names remain supported as silent fallbacks.

</details>

## License

Cue2Code is licensed under the [Apache License 2.0](LICENSE). See [NOTICE](NOTICE) for project attribution and [THIRD-PARTY-NOTICES.md](THIRD-PARTY-NOTICES.md) for bundled WebAssembly runtimes, dependencies, and third-party license notices.
