<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Contributor setup

When asked to set up this repository for development, follow [CONTRIBUTING.md](CONTRIBUTING.md) in the target checkout. It covers worktree creation, the verified bootstrap, and starting an isolated sandbox. For personal practice, use the local launch command in [README.md](README.md#run-locally).

# UI changes

For a UI quality pass or a polish pass, follow [ui-polish](.agents/skills/ui-polish/SKILL.md) and the [project procedure](.agents/ui-polish.md). New and changed screens are held to the rules in its [design-rules.md](.agents/skills/ui-polish/references/design-rules.md).

# Credit your coding agents

We love our agents here. Our lil guys deserve credit too! Please credit the coding agents that helped with your commits and pull requests.

- Add a `Co-authored-by: Agent Name <agent-email@example.com>` trailer to each commit the agent helped write when you have a verified email. Leave a blank line before the trailers.
- For an unlisted agent, use the co-author identity documented by its provider. If you cannot verify the address, write `Assisted by Agent Name.` in the commit body and pull request description.
- Name the contributing agents in the pull request description and include any verified trailers there. Preserve their credit and existing co-author trailers when squashing.

## Co-author trailers

Use the row for the tool that helped write the commit. If the agent is already credited as the commit author or in an existing trailer, a single credit is enough.

| Agent | Git trailer |
| --- | --- |
| [Claude Code](https://github.com/claude) | `Co-authored-by: Claude <81847+claude@users.noreply.github.com>` |
| [Codex](https://github.com/Imminent-Latency/cue2code/commit/bbc490f5e046a9485c1517cacb6af32506a1ef9a) | `Co-authored-by: Codex <noreply@openai.com>` |
| [Cursor](https://github.com/truefoundry/trueforge/commit/65fd8c19e65b64df0676a9179846e95103f7bb16) | `Co-authored-by: Cursor <cursoragent@cursor.com>` |
| [Devin](https://github.com/jakartaee/faces/blob/main/CONTRIBUTING.md) | `Co-authored-by: Devin <158243242+devin-ai-integration[bot]@users.noreply.github.com>` |
| [GitHub Copilot in VS Code](https://github.com/microsoft/vscode/commit/d99f830263985a6b948a247effa23958e820a6c6) | `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` |
| [Google Antigravity](https://github.com/StackUnderFlow-MenuCero/menu-cero/commit/3198b5061753f44db8c3e94bf302dbe67715dab7) | `Co-authored-by: Gemini (Antigravity) <200291788+gemini-code-assist@users.noreply.github.com>` |

The Antigravity trailer uses the GitHub account for Gemini Code Assist.

<!-- doctrack:start -->
## Doctrack

This project maintains a codebase knowledge graph in `.doctrack/` (Obsidian vault).

### Before writing code
1. Read `.doctrack/_project.md` for project layout and feature/component map.
2. Run `doctrack docs <file>` or `doctrack search <query>` to load relevant feature/component notes.
3. Check `.doctrack/concepts/` and `.doctrack/decisions/` for cross-cutting patterns and rejected alternatives.

### After modifying code
1. Run `doctrack impact <file>` to identify affected vault notes. A new file shows none: no note covers it yet.
2. For each new module, write a component note under `.doctrack/components/<feature>/` that lists its files in `files:`, then add File Registry rows for those files. A registry row must name a note that exists.
3. Update impacted feature/component notes, interfaces, or decision records and refresh `last_updated`.
4. Write note prose by the writing rules in the doctrack skill (`references/writing.md`).
5. Rename notes safely with `doctrack mv <old> <new>` and verify with `doctrack validate --all`.

### CLI
- `doctrack coverage` — vault stats and undocumented files
- `doctrack refresh` — prioritized stale-doc plan
- `doctrack validate --all` — check file refs, wikilinks, tags, and Mermaid
<!-- doctrack:end -->

If the CLI is unavailable, search and read `.doctrack/` directly before planning code changes. When adding source files, register them in `.doctrack/_project.md`. Record new cross-cutting patterns in concept notes and include alternatives and reasons in decision notes.
