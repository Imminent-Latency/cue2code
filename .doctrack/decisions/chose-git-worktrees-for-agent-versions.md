---
type: decision
status: accepted
date: 2026-12-26
related_features:
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-28
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Git Worktrees for Agent Versions"
summary: "A page tools chat can work in its own Git worktree. Its versions run in one preview server per project and reach the project folder only when the user applies them."
---

# Decision: Chose Git Worktrees for Agent Versions

> [!abstract] At a glance
> A page tools chat can work in its own Git worktree. The user compares its versions in a second server and applies the one they want. Read this before changing how agents get a folder, or what a preview runs.

## Status
**Accepted.** One request can make up to eight versions, and the dock compares pictures of them.

## Context
Agents edited the project folder directly. The user could not see a change before it was there, and two Write agents could not work at the same time. The user also wants to click through a changed page, which needs the project's own code to run.

## Decision

| Folder next to the project | What it holds |
|---|---|
| `<project>.page-tools/<chat>` | The worktree of one chat, on the branch `page-tools/<chat>` |
| `<project>.page-tools/preview` | The project's one preview worktree, without a branch. A project inside a repository adds its path, as in `preview.apps.web` |
| `<project>.page-tools/preview-data-<key>` | The preview's data folder as it was before the first start |

- The user chooses a separate copy before a chat's first message. The project folder stays the default.
- A copy starts from the project folder as it is, with uncommitted and new files. `ProjectCopies.snapshot()` records them through its own Git index, so the folder and its staging area do not change.
- Each message that changes files makes one version, which is a commit in the project's repository.
- Versions form a tree. A, B and C are new directions, and C2 was made from C. Discarding C also discards C2.
- "Current" in the preview is the project folder at the moment the user picks it.
- Apply merges the version into the project folder as uncommitted edits. It changes nothing when one file clashes. Only versions that the user applied count as part of the project.
- Apply writes a journal to Git's folder before it moves a file. An error, a closed browser or a killed host therefore leaves the project fully changed or as it was. The next operation undoes what broke off.
- Apply checks every original once more at the end. A file that an editor saved meanwhile stops it, and the saved content stays.
- Undoing an Apply never replaces a file either. `putBack()` uses a hard link, which fails when an editor saved a file there. That file stays, and the message names the folder with the original.
- One preview server runs per project. Switching checks out another commit in the preview worktree, and the server's hot reload updates the page.
- The dock shows the command and the changed files before a start, and again before a version that changes files such as `package.json`.
- Preview commands are typed in Settings, or found in the project's files or by a read-only agent. Found commands are saved when the user starts the preview with them. No agent and no page can start or save one.
- All versions use the same data until the user resets it.

> [!warning]
> The saved command does not limit what runs. `npm run dev` executes project code that the agent may have changed, with the user's access. Do not start a preview without a click.

## Alternatives considered

| Alternative | Why rejected |
|---|---|
| Inject styles and text into the page | New controls would not work, and Apply would have to rebuild the change as code. [[decisions/chose-declarative-page-drafts\|Quick drafts]] do this for rough ideas. |
| Swap files in the project folder | Versions would mix with unsaved work, and every open tab would change. |
| Build all versions into the app behind a switch | It edits the source before the user approves, and needs setup in every project. |
| One server for each version | Five servers use more memory and start more slowly than switching files. |
| Start copies from the last commit | They would miss the user's uncommitted work. |
| Require the preview commands in Settings first | The user had to leave the page and know how the app starts on another port. |
| Run commands that an agent found without a click | A file in the project can mislead the agent, and the command runs with the user's access. |

## Consequences
- The parent of the project must be an approved folder. The host never approves it by itself.
- A copy has no ignored files, so packages and `.env` files are missing until the user configures them for the preview.
- New files that Git does not ignore become part of a local commit.
- A file that only one version ignores stays in the copy. No other version picks it up.
- Cookies are shared between ports of one address, so Reset does not clear them.

## Related Documentation
- [[components/diagnostics-feedback-and-reports/page-tools-extension|Page Tools Extension]]
- [[decisions/chose-background-owned-extension-state|Chose Background-Owned Extension State]]
