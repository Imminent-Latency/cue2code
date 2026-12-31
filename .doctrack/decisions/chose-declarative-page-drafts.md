---
type: decision
status: accepted
date: 2026-12-27
related_features:
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-31
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Declarative Page Drafts"
summary: "An agent describes a quick draft as a list of allowed changes. The page tools show it on the open page without touching the project, and it can load and run nothing."
---

# Decision: Chose Declarative Page Drafts

> [!abstract] At a glance
> A quick draft is a list of changes in the agent's answer. The page tools show it on the open page in seconds, and the project stays as it is. Read this before adding a kind of change that a draft can make.

## Status
**Accepted.**

## Context
A version in a separate copy is real code, but it needs a preview server and minutes of agent work. The user also wants to see several rough ideas at once. An agent reads the page, and a page can contain text that misleads it. Its answer must therefore not be able to act for the user on that page.

## Decision

| Change | What it does |
|---|---|
| `style` | Sets CSS properties on matching elements |
| `text` | Replaces an element's own first text |
| `attribute` | Sets one of a few harmless attributes, such as `class` or `placeholder` |
| `hide` | Hides matching elements |
| `move` | Builds an inert copy from allowed tags and styles. It hides the original only if it can show the copy. |
| `insert` | Adds simple new elements |

- `readChange()` in `drafts.ts` accepts only this list. It refuses scripts, links, images, event attributes, and CSS values that can load a file. The dock says how many changes it left out.
- Styles go into a constructed stylesheet that addresses marked elements. The page's security policy does not block it, and a re-render does not remove it.
- `DraftPage` looks up all selectors before the first change. It records how to undo each step and compares the page after every burst of changes.
- The agent gets the marked parts of the page as HTML, up to 24,000 characters. Protected text, protected `svg` and ancestor attributes, and field or `contenteditable` values are left out.
- Moved copies omit `hidden`, `file`, and `image` inputs, convert `submit` and `reset` inputs to `button`, omit `contenteditable` text, and replace nested `form` elements with `div`.
- Building a draft or showing it in a follow-up request puts its title, idea, and changes inside an untrusted JSON code block with backticks escaped.

## Alternatives considered

| Alternative | Why rejected |
|---|---|
| The agent writes HTML for the whole page | It loses the page's behavior and can contain anything. |
| The agent writes a script | It would run with the user's session on that site. |
| Move the page's own elements | React removes its elements where it put them, and fails when they are gone. |
| Clone the subtree and strip unsafe tags afterward | Cloning can run a custom element's constructor before the tools inspect the copy. Images can request files again, so the copy uses pixels the browser already loaded. |
| Save drafts in their own store | They are part of an answer already, so they would be stored twice. |

## Consequences
- A moved element is a copy and does not react to clicks.
- A draft fits one page. Other pages show that nothing matches.
- A draft does not survive a refresh by itself. The user turns it on again.

## Related Documentation
- [[components/diagnostics-feedback-and-reports/page-tools-extension|Page Tools Extension]]
- [[decisions/chose-git-worktrees-for-agent-versions|Chose Git Worktrees for Agent Versions]]
