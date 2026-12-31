---
type: decision
status: accepted
date: 2026-12-24
related_features:
  - "[[features/diagnostics-feedback-and-reports]]"
last_updated: 2026-12-27
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Background-Owned Extension State"
summary: "The page tools extension keeps saved state in an IndexedDB database that only its service worker opens, scoped by the origin Chrome reports and the project folder."
---

# Decision: Chose Background-Owned Extension State

> [!abstract] At a glance
> The service worker of the page tools extension is the only writer of saved state. It stores comments, regions, drawings, pictures and chats in IndexedDB under the site's address and project folder. Read this before saving anything new in the extension.

## Status
**Accepted.** Comments, regions, drawings, pictures, chats and tab state are saved. [[decisions/chose-git-worktrees-for-agent-versions|Chose Git Worktrees for Agent Versions]] covers separate copies.

## Context
Comments lived in the content script, so closing the tools, refreshing or leaving the page deleted them. Several tabs can show the same page, and one tab can move between sites. Two projects can also use the same address on different days, such as `localhost:3000`.

## Decision

| Scope | What it keeps | Kept until |
|---|---|---|
| Browser | Theme, layout, saved agents, default agent | The user changes it |
| Site: address and folder | Folder and chats, each with its agent, permission and conversation | The user deletes them |
| Page: site and path | Comments, regions, drawings and their pictures | The user deletes them |
| Tab and site | Open state | The tab closes or the user closes the tools |
| Tab, site and folder | Which chat it shows, tool, and unsent messages by chat | The tab closes |

- `background.ts` takes the address from `sender.url`. A page cannot name another site, read its folder or change its folder.
- Comments saved before a folder was set move to the first folder the user chooses.
- A local agent works in the folder that `CommentSync` loaded with the comments on screen. Sending never changes the saved folder. `background.ts` refuses to start a turn when the site's folder no longer matches.
- `ChatManager` owns agent runs. A refresh or another chat in the tab keeps them. Closing the last tab that shows the chat, leaving the site or changing its folder stops them.
- An incognito tab keeps its folder choice in memory and cannot add or remove agents.
- A saved agent keeps its address. A page could otherwise send its credentials somewhere else.
- A page names a chat by id. `ChatManager` checks that the chat belongs to the page's site and folder.
- A chat keeps the agent of its first message, because an agent cannot read another agent's session.
- Tab state lives in `chrome.storage.session`, which Chrome keeps in memory only.
- `background.ts` runs comment operations one at a time in arrival order.
- `CommentSync` records a deletion only while the tools are open, because closing them empties the controller.
- Pictures are removed 30 days after they are sent. Incognito windows save nothing. A2A credentials stay in `chrome.storage.session`.

## Alternatives considered

| Alternative | Why rejected |
|---|---|
| `localStorage` or IndexedDB of the page | The website could read comments and pictures. |
| `chrome.storage.local` for everything | It rewrites whole values, so two tabs could overwrite each other, and it suits large pictures badly. |
| Scope by address only | Projects that share `localhost:3000` would mix. |
| Scope tab state by tab ID only | A tab keeps its ID on another site, so an unsent message could reach the wrong agent. |
| Agent runs owned by the page | Every refresh stopped the agent, including the reloads its own edits cause. |
| Keep agents running after the tab closes | Nobody would see an agent that still edits files. |
| Rebuild a closed chat from the agent's own history | Every agent stores and replays it differently, and A2A agents may not store it at all. |

## Consequences
- Saved comments are not encrypted on disk.
- The manifest asks for `unlimitedStorage`, so Chrome does not evict comments when the disk is low.
- A restored pin has no live element. `findReplacementElement()` finds it again, and the pin stays hidden when the match is uncertain.

## Related Documentation
- [[components/diagnostics-feedback-and-reports/page-tools-extension|Page Tools Extension]]
- [[components/diagnostics-feedback-and-reports/page-tools-package|Page Tools Package]]
