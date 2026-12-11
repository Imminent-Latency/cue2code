<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# Contributor setup

When asked to set up this repository for development, follow [CONTRIBUTING.md](CONTRIBUTING.md) in the target checkout. It covers worktree creation, the verified bootstrap, and starting an isolated sandbox. For personal practice, use the local launch command in [README.md](README.md#run-locally).

# Credit your coding agents

We love our agents here. Our lil guys deserve credit too! Please credit the coding agents that helped with your commits and pull requests.

- Add a `Co-authored-by: Agent Name <agent-email@example.com>` trailer to each commit the agent helped write. Leave a blank line before the trailers and use a verified identity from the list below or one documented by the agent’s provider.
- Name the contributing agents in the pull request description. Include their co-author trailers there when you have a verified email, and carry them into the squash commit message.
- If you cannot verify an agent’s email, credit it by name in the commit message and pull request description. Preserve existing co-author credit.

## Co-author trailers

Use the row for the tool that helped write the commit. If the agent is already credited as the commit author or in an existing trailer, a single credit is enough.

| Agent | Git trailer |
| --- | --- |
| [Claude Code](https://github.com/claude) | `Co-authored-by: Claude <81847+claude@users.noreply.github.com>` |
| [Codex](https://github.com/Imminent-Latency/cue2code/commit/bbc490f5e046a9485c1517cacb6af32506a1ef9a) | `Co-authored-by: Codex <noreply@openai.com>` |
| [Codex GitHub connector](https://github.com/openai/codex/discussions/2807) | `Co-authored-by: Codex <199175422+chatgpt-codex-connector[bot]@users.noreply.github.com>` |
| [Cursor](https://github.com/truefoundry/trueforge/commit/65fd8c19e65b64df0676a9179846e95103f7bb16) | `Co-authored-by: Cursor <cursoragent@cursor.com>` |
| [Devin](https://github.com/jakartaee/faces/blob/main/CONTRIBUTING.md) | `Co-authored-by: Devin <158243242+devin-ai-integration[bot]@users.noreply.github.com>` |
| [GitHub Copilot in VS Code](https://github.com/microsoft/vscode/commit/d99f830263985a6b948a247effa23958e820a6c6) | `Co-authored-by: Copilot <223556219+Copilot@users.noreply.github.com>` |
| [Google Antigravity](https://github.com/StackUnderFlow-MenuCero/menu-cero/commit/3198b5061753f44db8c3e94bf302dbe67715dab7) | `Co-authored-by: Gemini (Antigravity) <200291788+gemini-code-assist@users.noreply.github.com>` |
| [Google Jules](https://github.com/apps/google-labs-jules) | `Co-authored-by: Jules <161369871+google-labs-jules[bot]@users.noreply.github.com>` |

The Antigravity trailer uses the GitHub account for Gemini Code Assist.

# Doctrack

This project maintains a knowledge graph in `.doctrack/` (Obsidian vault).

## BEFORE writing any code

You MUST read relevant documentation before planning or implementing changes:

1. Read `.doctrack/_project.md` for project structure and module map
2. Search the vault for features related to the code you'll touch:
   - Use Obsidian MCP `search_notes` (or read `.doctrack/` directly) with the module/feature name
   - Read the matching feature note and its component notes
3. Check `.doctrack/concepts/` for cross-cutting patterns that may affect your approach
4. Check `.doctrack/decisions/` for past choices and rejected alternatives — do NOT re-propose
   approaches that were already considered and rejected

This context prevents duplicate work, respects architectural decisions, and ensures
your changes align with existing patterns.

## AFTER modifying code files

You MUST update the knowledge graph to reflect your changes:

1. Update the feature note if the feature's architecture, dependencies, or API changed
2. Update or create component notes for any classes/modules you modified or added
3. Create a decision note if you made a non-trivial design choice — include
   alternatives you considered and why you rejected them
4. Update interfaces if contracts between modules changed
5. Create a concept note if you introduced a new cross-cutting pattern
6. Update `.doctrack/_project.md` file registry if you added new source files

Do NOT skip documentation updates. The knowledge graph is how future sessions
understand this codebase without re-reading source files.

## Vault connection

- Vault path: `.doctrack/`
- MCP servers: configured in `.mcp.json` and `.agents/plugins/doctrack/mcp_config.json` (obsidian server for vault I/O, doctrack server for code↔doc index)
- If MCP tools are unavailable: read/write `.doctrack/` files directly from filesystem and validate with `doctrack-mcp`
