---
feature: "[[features/diagnostics-feedback-and-reports]]"
type: component
files:
  - packages/page-tools-extension/src/manifest-data.mjs
  - packages/page-tools-extension/src/manifest-data.d.ts
  - packages/page-tools-extension/src/chrome-types.ts
  - packages/page-tools-extension/src/protocol.ts
  - packages/page-tools-extension/src/bg-client.ts
  - packages/page-tools-extension/src/themes.ts
  - packages/page-tools-extension/src/dock-layout.ts
  - packages/page-tools-extension/src/page-pane.ts
  - packages/page-tools-extension/src/ui-prefs.ts
  - packages/page-tools-extension/src/appearance.tsx
  - packages/page-tools-extension/src/main-probe.ts
  - packages/page-tools-extension/src/probe-bridge.ts
  - packages/page-tools-extension/src/background.ts
  - packages/page-tools-extension/src/overlay.css.ts
  - packages/page-tools-extension/src/markdown-lite.tsx
  - packages/page-tools-extension/src/agent-dock.tsx
  - packages/page-tools-extension/src/region-capture.ts
  - packages/page-tools-extension/src/sketch.ts
  - packages/page-tools-extension/src/page-anchor.ts
  - packages/page-tools-extension/src/selection-shots.ts
  - packages/page-tools-extension/src/selection-picture.tsx
  - packages/page-tools-extension/src/saved-comments.ts
  - packages/page-tools-extension/src/state-store.ts
  - packages/page-tools-extension/src/comment-sync.ts
  - packages/page-tools-extension/src/chat-state.ts
  - packages/page-tools-extension/src/chat-manager.ts
  - packages/page-tools-extension/src/turn-runner.ts
  - packages/page-tools-extension/src/use-chat.ts
  - packages/page-tools-extension/src/chat-list.tsx
  - packages/page-tools-extension/src/confirm-button.tsx
  - packages/page-tools-extension/src/project-copies.ts
  - packages/page-tools-extension/src/preview-manager.ts
  - packages/page-tools-extension/src/version-bar.tsx
  - packages/page-tools-extension/src/preview-finder.ts
  - packages/page-tools-extension/src/preview-settings.tsx
  - packages/page-tools-extension/src/dock-send.ts
  - packages/page-tools-extension/src/drafts.ts
  - packages/page-tools-extension/src/draft-page.ts
  - packages/page-tools-extension/src/draft-bar.tsx
  - packages/page-tools-extension/src/explore.ts
  - packages/page-tools-extension/src/mark-sync.ts
  - packages/page-tools-extension/src/saved-marks.ts
  - packages/page-tools-extension/src/shrink-picture.ts
  - packages/page-tools-extension/src/clipboard.ts
  - packages/page-tools-extension/src/overlay-events.ts
  - packages/page-tools-extension/src/tooltip.tsx
  - packages/page-tools-extension/src/make-menu.tsx
  - packages/page-tools-extension/src/field.tsx
  - packages/page-tools-extension/native-host/web-folders.mjs
  - packages/page-tools-extension/src/web-folder.ts
  - packages/page-tools-extension/src/web-folder-row.tsx
  - packages/page-tools-extension/src/overlay-ui.tsx
  - packages/page-tools-extension/src/content.tsx
  - packages/page-tools-extension/src/field-page.ts
  - packages/page-tools-extension/src/private-field.tsx
  - packages/page-tools-extension/src/private-field-link.ts
  - packages/page-tools-extension/src/screenshot-redaction.ts
  - packages/page-tools-extension/src/options.tsx
  - packages/page-tools-extension/scripts/build.mjs
  - packages/page-tools-extension/scripts/install-native-host.mjs
  - packages/page-tools-extension/native-host/framing.mjs
  - packages/page-tools-extension/native-host/acp-manager.mjs
  - packages/page-tools-extension/native-host/host.mjs
  - packages/page-tools-extension/native-host/project-copies.mjs
  - packages/page-tools-extension/native-host/preview-server.mjs
  - tests/page-tools-extension.test.ts
  - tests/page-tools-comments.test.ts
  - tests/page-tools-chats.test.ts
  - tests/page-tools-previews.test.ts
  - tests/page-tools-copies.test.ts
  - tests/page-tools-acp-host.test.ts
  - tests/page-tools-overlay.test.ts
  - tests/page-tools-private-field.test.ts
  - e2e/page-tools-chromium.spec.ts
  - tests/page-tools-marks.test.ts
  - tests/page-tools-work.ts
last_updated: 2026-12-31
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
depends_on:
  - "[[components/diagnostics-feedback-and-reports/page-tools-package|Page Tools Package]]"
aliases:
  - "Interactive Agentic UX Tools Extension"
  - "@cue2code/page-tools-extension"
summary: "Standalone Chrome MV3 browser extension and Native Messaging ACP host built on @cue2code/page-tools for component inspection, pinned comments, screenshots, and A2A or local ACP agent dispatch across any web project."
---

# Interactive Agentic UX Tools Extension (`@cue2code/page-tools-extension`)

> [!abstract] At a glance
> Standalone Chrome MV3 extension (`packages/page-tools-extension/`) that injects the Work Mode toolbar, hierarchical React/DOM inspector, scroll-tracking pins, and A2A/ACP Agent drawer into any webpage inside a closed Shadow DOM, paired with a `com.page_tools.acp` Native Messaging host for local workspace ACP sessions.

## Responsibility
Decouples developer UI inspection and agentic feedback dispatch from Cue2Code's Next.js app so the same tooling runs on any localhost or remote web app via a single toolbar click or `Alt+Shift+P`, with zero host app code changes.

## Architecture

```mermaid
flowchart LR
    PAGE["Host Page (MAIN world)\nmain-probe.js"] <-- "CustomEvents + DOM attrs" --> CS["Content Script (ISOLATED)\nShadow DOM Overlay"]
    CS <-- "chrome.runtime messages & Port" --> BG["MV3 Service Worker\nbackground.js"]
    BG -- "Direct fetch / SSE" --> A2A["A2A Agents\n(Local & Cloud)"]
    BG <-- "chrome.runtime.connectNative\n(com.page_tools.acp)" --> NH["Native Messaging Host\nnative-host/host.mjs"]
    NH -- "ACP stdio JSON-RPC" --> CLI["omp-acp / claude-acp / codex-acp / agy-acp\n(per-origin repo cwd)"]
```

## Modules
- `packages/page-tools-extension/src/manifest-data.mjs` — Deterministic RSA-2048 keypair (`EXTENSION_ID = gijioihbcipojemjdpgkbhmfkfofaocb`), MV3 manifest builder (`activeTab`, `scripting`, `storage`, `unlimitedStorage`, `nativeMessaging`), and `NATIVE_HOST_NAME = com.page_tools.acp`. The host permission is `<all_urls>`, because Chrome takes pictures of a tab the user did not click the icon in only with that one.
- `packages/page-tools-extension/src/main-probe.ts` & `packages/page-tools-extension/src/probe-bridge.ts` — `MAIN`-world React fiber (`__reactFiber$`, `_debugSource`, `_debugStack`) and sourcemap resolver bridged synchronously and asynchronously to the `ISOLATED` content script via `@cue2code/page-tools`'s `FrameworkInspectorHooks`.
- `packages/page-tools-extension/src/background.ts` injects the tools, captures pictures, discovers A2A agents and routes local agent messages. Only Settings can save A2A credentials. The worker reads them from `chrome.storage.session` when it sends a request.
- `packages/page-tools-extension/src/content.tsx`, `overlay-ui.tsx`, `agent-dock.tsx`, `overlay.css.ts`, `markdown-lite.tsx`, `options.tsx` — Closed-Shadow-DOM unified bottom chat composer dock (`Interact`, `Comment` with hover + parent climb, `Sketch`), expandable thread/pins/region/workspace panels, minimize pill, trusted-event Send/permission guards, and extension-owned `options.tsx` for isolated A2A credentials.
- `packages/page-tools-extension/src/dock-layout.ts` — `UiPreferences` and the geometry for both layouts. A floating position is `x` plus the distance from the nearest top or bottom edge, and panels open away from that edge. `highlightOnHover` outlines components in Comment and is off by default. `Shift+Click` still outlines the picked parent.
- Removing the host closes the old overlay after an extension reload. `overlay-ui.tsx` focuses the comment editor on each pin change.
- Layout controls in `agent-dock.tsx` — Dragging the grip to within 20px of a side edge docks the sidebar (340 to 720px wide, at most half the window). Pulling the sidebar grip 48px inward floats it again, double-clicking the floating grip resets its position, and `⌘/Ctrl+Shift+.` switches layouts.
- `packages/page-tools-extension/src/page-anchor.ts` — `anchorOffset` keeps regions and sketches on their content, and an ancestor takes over when a re-render removes the element. `visibleMarkRect` stops pictures of hidden content. `isPointShown` hides a pin while its component is closed or scrolled away. `overlay-ui.tsx` checks again after DOM changes, at most every 100 ms.
- Dock controls in `agent-dock.tsx` — Both layouts show only a More menu (native popover) and close. The rest lives in the menu, which opens toward the free side of a floating dock. The sidebar header adds the agent picker and New session. It has no view tabs: context chips open comments and regions, and the conversation is the resting view.
- `packages/page-tools-extension/src/themes.ts` & `appearance.tsx` — Five themes (`graphite` is the default, then `cue`, `obsidian`, `slate`, `paper`) emitted as CSS variables on `[data-pt-theme]`, and the theme and layout picker shared by the dock and Options. Outlines drawn over the page use `--pt-mark` with a contrasting `--pt-halo`, so they show on light and dark sites.
- `packages/page-tools-extension/src/ui-prefs.ts` — `useUiPrefs` loads `pt_ext_ui_prefs_v1` and follows `chrome.storage.onChanged`, so a change in one tab or Options reaches every open dock. `background.ts` applies `save_ui_prefs` patches one at a time, so patches sent together do not overwrite each other.
- `packages/page-tools-extension/src/selection-shots.ts` & `selection-picture.tsx` — Crops regions and commented elements (with padding and outline) from queued `captureVisibleTab` shots (`opacity: 0` hide so focus stays in the input), tracks per-selection status with retake/remove thumbnails, and sends only unsent pictures under a 10 MB budget. Opt out via `manualPictures` in `UiPreferences`; ACP emits `{ type: "notice" }` when an agent rejects images.
- `packages/page-tools-extension/src/region-capture.ts` & `sketch.ts` — `⌘/Ctrl+Shift+Drag` in Interact (under 6px it is a click, which comments on the element), one-shot Region capture, hover top-right delete + `⌘/Ctrl+Shift+Right-Click` removal (`findRegionAtPoint`), plus Pen/Highlighter/Box/Ellipse/Diamond/Line/Arrow/Text SVG markup (`Shift`-constrain, 4 colors) and HiDPI screenshot compositor.
- `packages/page-tools-extension/native-host/{framing,acp-manager,host}.mjs` — Standalone length-framed Chrome Native Messaging host managing pooled multi-turn `omp-acp` / `claude-acp` / `codex-acp` / `agy-acp` sessions: `workspace-write` vs `read-only` permissions (`--approval-mode always-ask --no-tools --tools read,grep,glob` for read-only `omp-acp`, `session/set_config_option` model switching), `allowedWorkspaceRoots` checks, request-ID-tracked startup/in-flight cancellation, and sub-1 MiB frame chunking.
- `packages/page-tools-extension/scripts/{build,install-native-host}.mjs` — `esbuild` MV3 bundler + pure-Node PNG icon generator (`npm run page-tools:ext:build`) and browser profile Native Messaging installer (`npm run page-tools:host:install`).

## Page scripts and the overlay

- A closed shadow root still lets page listeners see key and paste events. `PrivateField` puts each editor in an extension frame instead. `FieldLinks` pairs it once with the content script in the same tab. A frame the site loads itself stays empty. The worker refuses requests from the frame.
- `field-page.ts` handles typing and text composition. It forwards user shortcuts over the paired port. `copyToClipboard()` reports whether a copy succeeded. `trustedListener()` ignores events the page dispatched.
- `captureRedactedScreenshot()` hides password inputs, controls with sensitive `autocomplete` tokens (`current-password`, `new-password`, `one-time-code`, `cc-number`, `cc-csc`), and `[data-page-tool-redact="block"]` before Chrome reads the pixels. It scans open shadow roots and same-origin frames. It hides frames it cannot read. It discards unstable captures and paints masks before the tools crop or save a feedback picture.
- Other unmarked fields and closed shadow roots can still contain private text. Local version comparisons use separate pictures that the tools do not attach to messages.
- `e2e/page-tools-chromium.spec.ts` checks field isolation, reload, agent consent and screenshot pixels. `tests/page-tools-private-field.test.ts` checks pairing and cleanup.

## Tooltips

| File | Role |
|---|---|
| `packages/page-tools-extension/src/tooltip.tsx` | `tip(name, detail, keys)` is spread on a control. One `TooltipLayer` for the overlay and one for the settings page show it on hover and keyboard focus. |
| `packages/page-tools-extension/src/make-menu.tsx` | `MakeMenu` chooses between one change, several versions and quick drafts, and explains each before it is picked. |
| `packages/page-tools-extension/src/field.tsx` | `Field` is a setting with a question mark next to its label. |

- Every control has a tip instead of a `title`. A disabled one says why it is off.
- Tips are in the top layer, above open menus. `:host([style*="opacity: 0"])` hides them in pictures of the page.

## Saved comments

[[decisions/chose-background-owned-extension-state|Chose Background-Owned Extension State]] explains the scopes and the alternatives.

| File | Role |
|---|---|
| `packages/page-tools-extension/src/state-store.ts` | `StateStore` keeps comments, pictures and chats in the `pt_ext_state` IndexedDB database. Only the service worker opens it. |
| `packages/page-tools-extension/src/comment-sync.ts` | `CommentSync` loads the current page's comments, saves edits after 300 ms or at once on close, and follows in-app page changes, folder changes and other tabs. |
| `packages/page-tools-extension/src/saved-comments.ts` | Shared types, `siteOrigin()`, and `needsSending()`, which compares a comment with its `SentMark`. |

- A read of the store never undoes a later change in the tab. `CommentSync` compares the number of its last change with the one at the start of the read.
- What is written before the first read finishes is saved on the page it was written on, also when the tools close.
- Send includes the current page's new or changed comments. A chip adds unsent comments from the site's other pages, and the Markdown names their page.
- `background.ts` marks comments as sent once the agent responds, even when no dock is open, so a failed send can be repeated in full. "Send again" clears the mark.
- The comments panel deletes a page's comments. `options.tsx` deletes a site's comments and chats, or everything.

## Saved regions and drawings

Regions and drawings are saved like comments, for one page and project folder. They keep their distance from the corner of the element they were made on.

| File | Role |
|---|---|
| `packages/page-tools-extension/src/saved-marks.ts` | `SavedMark` and `SavedMarkAnchor`, the shapes in the store. |
| `packages/page-tools-extension/src/mark-sync.ts` | `MarkSync` loads, saves and deletes a page's marks and region pictures. `usePageMarks` gives them to the overlay. |

- `restoreMarkAnchor()` in `page-anchor.ts` finds the element by the same identity as a comment pin. A mark stays hidden until its element is on the page. Busy pages are searched at most once a second.
- A mark that an agent has received counts as sent, so a new chat does not repeat it. The dock can send it again.
- A drawing counts as sent only when it was visible in the screenshot.

## What a message contains

`shareableUrl()` omits the login, query and fragment. The path remains visible and goes to the agent. The user can add the exact fragment shown on the current page. Comments on other pages omit their fragments.

If an A2A card names another origin, the dock and Settings show the address before saving. The worker requires confirmation of that exact address. It refuses credentials across origins. Existing agents keep their saved destinations.

`packages/page-tools-extension/src/dock-send.ts` decides this without React. `planSend()` says what is new for the agent and whether Send is possible, for the button and for Enter. `composeMessage()` builds the message after pictures are ready, and lists what counts as sent. `handleSend` in `agent-dock.tsx` stops when the chat, folder or page changed while it waited.

## Agent chats

A chat belongs to one site, project folder and agent, and every tab of that project can open it. The service worker owns it, so an agent keeps working while the page refreshes or its tab shows another chat.

| File | Role |
|---|---|
| `packages/page-tools-extension/src/chat-state.ts` | `ChatState`, `ChatView` and `applyRunMessage()`. The service worker and the dock apply agent messages with the same function. |
| `packages/page-tools-extension/src/chat-manager.ts` | `ChatManager` owns the chats, saves them through `StateStore`, and decides when an agent may start and when it stops. |
| `packages/page-tools-extension/src/turn-runner.ts` | `TurnRunner` runs one ACP or A2A turn and ends it with exactly one result or error. |
| `packages/page-tools-extension/src/use-chat.ts` | `useChat` connects the dock. It gets a full copy of the chat first, then live messages. |
| `packages/page-tools-extension/src/chat-list.tsx` | The Chats panel: new, open, rename and delete. |

- A message names its chat. `ChatManager` refuses it when the tab shows another chat or the site has another folder, and the text goes back to where it was typed.
- A chat is saved with its first message, which also names it and fixes its agent. A new tab starts an empty chat.
- An agent stops when its tab closes or opens another site, unless another tab still shows its chat. It also stops when the site gets another project folder. Closing the dock does not stop it, and the toolbar badge then shows `RUN`.
- `ChatManager` refuses a Write turn while another agent can change the same folder, a parent or a subfolder. The dock then puts the message back. A chat with a separate copy is not affected.
- `background.ts` reopens the tools when the same tab finishes loading the same site. Closing them ends that. Each tab keeps its own unsent message per chat in `chrome.storage.session`.
- Incognito chats stay in memory, are not listed, and end with their tab.
- A running agent keeps the service worker awake. If Chrome restarts the worker anyway, the chat shows the turn as interrupted.
- `defaultAgent` in `UiPreferences` picks the agent of new chats. When that agent is missing, `chooseTarget()` returns nothing and the dock asks the user to choose.
- `acp-manager.mjs` uses the agent's own session id. It reopens a closed session with `session/resume` or `session/load`, also after a restart or a permission change. If the agent cannot, a new session starts and the chat says that earlier messages are forgotten.
- `canContinueSession()` is false after a change of folder. The next message then carries the full context again.
- Deleting a chat closes the agent's session and removes its unsent message from every tab, also where the dock is closed. The agent's own copy on disk stays.

## Separate copies and previews

[[decisions/chose-git-worktrees-for-agent-versions|Chose Git Worktrees for Agent Versions]] explains the folders, the rules and the alternatives.

| File | Role |
|---|---|
| `packages/page-tools-extension/native-host/project-copies.mjs` | `ProjectCopies` runs every Git command: create, save, switch, apply and remove a copy, and check out a version for the preview. |
| `packages/page-tools-extension/native-host/preview-server.mjs` | `PreviewServers` runs the preview commands in their own process group and waits until the address answers. |
| `packages/page-tools-extension/src/project-copies.ts` | Shared types, `nextLabel()`, `pointAtCopy()`, and the checks for saved commands. |
| `packages/page-tools-extension/src/preview-manager.ts` | `PreviewManager` starts, switches, resets and stops the preview, takes pictures of all versions, and remembers its address for each project. |
| `packages/page-tools-extension/src/version-bar.tsx` | The dock's version switcher, the comparison with pictures, and the review of what a preview is about to run. |
| `packages/page-tools-extension/src/explore.ts` | What the agent is told when one request makes several versions, and `readVersionName()`. |
| `packages/page-tools-extension/src/shrink-picture.ts` | Makes a version's picture small enough to keep. |
| `packages/page-tools-extension/src/preview-finder.ts` | What an agent is asked when it looks for the preview commands, and `readFoundCommands()`, which checks its answer. |
| `packages/page-tools-extension/src/preview-settings.tsx` | The Previews card in Settings. |

- A page names a chat and a commit, never a path. `ChatManager` checks that the commit is one of the chat's versions. `ProjectCopies` checks that Git still lists the worktree on its branch.
- `pointAtCopy()` rewrites project and preview paths in the message. Source locations would otherwise lead the agent out of its copy.
- `ChatManager` runs changes to one copy in order, so a message waits until the version before it is saved.
- The next message continues from the version in the preview, else from the one picked last, else from `defaultVersion()`. That is the newest version, or the first of several made for one request. A result of B is B2.
- When the selected version changes by itself, Apply waits one second, so a click meant for the old version cannot apply the new one.
- "Current" starts from the version applied last, also after it was discarded. Without its changes, the next Apply would take them out of the project.
- The host lets a running Apply finish when the browser closes. `webFolders` first undoes an Apply that a killed host left halfway, so opening the tools is enough to repair the project.
- "Several versions" runs one agent turn for each version, in the same session and from the same start. A version that cannot be saved ends the series.
- `SavedChat.unsaved` names a turn whose changes are in no version yet, so a restarted worker saves them.
- `show_version` answers with a `VersionReview` when the user has to look first. Its id confirms exactly that version and those commands. `files()` in `project-copies.mjs` also marks script files referenced in the preview `start`, `prepare`, and `reset` commands with `runs: true`.
- Pictures of all versions reload the preview's tab once for each version, so that tab has to stay in front.
- A preview page shows the chats of the site it previews. Its comments belong to its own address.
- `PreviewManager.siteOf()` trusts an address only while its preview runs. Pages loaded before keep access by Chrome's `documentId`, so the user can go back from a version that broke the server. Another app at the same address gets nothing.
- The saved port is a hint for the next start. It is not used when the user gave that address its own project folder.
- The prepare command runs again when a lock file or the command changes.
- A preview stops when the user stops it, closes its last tab or deletes its chat, and when the browser closes.
- Deleting a chat keeps its copy unless the user also deletes that. The host keeps a copy with unsaved changes, and always keeps the branch.
- Incognito chats cannot use a separate copy, because nothing would remember it.

## Project folder

A site has a project folder of its own or none. There is no default folder, because an agent would then change a project that has nothing to do with the page.

- The tools send `find_project` when they open. `findProject()` in `web-folders.mjs` answers with the Git repository of the server on the site's port, and the worker saves it together with the web folder.
- A folder that the user saved always stays. A folder that was found follows the server the next time the tools open, unless an agent still works in it. `pt_ext_found_folders_v1` remembers which ones were found.
- Send looks up the server again. When it runs from another project, the folder panel asks once which project agents may change, and nothing is sent before the answer. `keep_project` remembers it.
- A name such as `shop.localhost` can lead to a proxy, whose folder says nothing about the site. The project is then only suggested, and there is no warning about another project.
- `siteOrigin()` uses the directory URL for files on disk. Subdirectories do not inherit a folder choice. Automatic discovery accepts only a Git root that contains the directory. Settings can delete old data under `file://`, but the tools never assign it to another site.
- An agent can write to the folder without another click. A folder outside Git is therefore only suggested. The whole home folder, a chat's separate copy, two projects on one port, known local reverse proxies (`caddy`, `nginx`, `traefik`, `haproxy`, `envoy`, `portless`, `httpd`, `apache2`, `varnishd`, `mitmproxy`, `ngrok`, `cloudflared`), and a port passed on by Docker or SSH are refused.
- `folderProblem()` in `dock-send.ts` turns off Send for local agents until there is a folder. `ChatManager` refuses the turn as well.
- The site's first folder takes over the chat on screen. `DraftScope` in `chat-state.ts` keeps what the user types meanwhile. The text belongs to the last chat that arrived, so text of one project never ends up in another.
- Each lookup result carries its site and project. The dock ignores one that arrives late or belongs to another folder.

## Pages of an app

Comments, regions and drawings belong to one page, named by `pageKey()`. `watchPage()` in `overlay-events.ts` checks again when the address changes, and 0.5 and 2 seconds later. Until the app has drawn the page, nobody knows whether `#name` is a section of it.

## Docked pane

`PagePane` in `page-pane.ts` makes the page narrower while the sidebar is docked, so the sidebar covers nothing.

- A margin on the root element moves the page. Elements with `position: fixed` ignore it, so `PagePane` finds them and moves each with a rule in its own stylesheet. It never writes inline styles, because the page can change them or put a removed element back later.
- It scans again after page changes, at most every 250 ms, and waits longer after a slow scan.
- With less than 320px left for the page, `sidebarPaneWidth()` returns 0 and the sidebar covers the page.
- Media queries and `100vw` still see the whole window. Chrome's own side panel would narrow both, but it is a separate document that cannot hold the tools' React tree.
- Page screenshots leave out the pane's strip. The prompt states the width the page has. Version pictures use the whole window.

## Preview setup

- Without saved commands, Preview looks for them. `suggestPreview()` in `web-folders.mjs` reads the web folder's `package.json` and lock file. `isGuess` says that nothing shows whether the server uses the preview's port.
- For a guess or no result, the panel sends `find_preview_commands`. The chat's agent then reads the project in a read-only session of its own, for at most 5 minutes. Closing the panel stops it.
- The agent gets the page's path and the output of `serverCommands()`, which is how the site's server was started. The query and the server's environment stay out, because they can hold secrets.
- `readFoundCommands()` refuses hidden characters, line breaks and commands over 500 characters, because the user has to see all that runs. It ignores a reset command from the agent.
- `PreviewManager.review()` keeps found commands under the review's id. Confirming that id saves them, so a page never sends a command.
- `review()` answers with an `Approval` that holds the commands, and `show()` runs only those. A start can wait behind another one. When the saved commands or the web folder changed meanwhile, nothing runs and the user looks again. Reset refuses changed commands too.
- After a failed start, the panel shows the output and can ask the agent to fix the commands.
- The panel also opens Settings at the page's project (`open_options` with `preview`). The worker takes the project from the sender, never from the message.
- `PreviewCommands.restart` starts the server again for each version, for servers that read files only when they start.

## Web folder

The project folder is where the agent works. The web folder is the part of it that the site runs from, such as `web`. Each site has its own.

| File | Role |
|---|---|
| `packages/page-tools-extension/native-host/web-folders.mjs` | `findWebFolders()` asks `lsof` which folder the server on the site's port runs in. It also lists folders whose `package.json` can start a server. |
| `packages/page-tools-extension/src/web-folder.ts` | `WebFolderStore` keeps what was found or picked, for one site and project folder. |
| `packages/page-tools-extension/src/web-folder-row.tsx` | Shows it in the folder panel, where the user can change it. |

- What the user picked always stays. Otherwise the running server decides, then the last folder found, then the only folder that can start a server.
- `elsewhere` names the project that the server runs from when it is another one. The folder button turns red, because the agent would change the wrong project. `kept` says that the user wants it that way.
- `PreviewCommands.folder` carries the web folder to the host. Another folder therefore needs a new look and a new start, like changed commands.
- The data folder and the files to copy still start at the project folder.
- An agent could find the folder too, but it takes longer, costs tokens and can be wrong.

## Quick drafts

[[decisions/chose-declarative-page-drafts|Chose Declarative Page Drafts]] explains the format and the alternatives.

| File | Role |
|---|---|
| `packages/page-tools-extension/src/drafts.ts` | The prompts, the parser and the list of allowed changes. Drafts live in the agent's answers, so they are saved with the chat. |
| `packages/page-tools-extension/src/draft-page.ts` | `DraftPage` shows one draft on the open page, puts it back after a re-render, and takes it off again. `describePage()` tells the agent how the page is built. |
| `packages/page-tools-extension/src/draft-bar.tsx` | Switches between the page and its drafts, and starts building one. |

- The message is always read-only, and that does not change the chat's own permission.
- `DraftPage` keeps the original in place for React. It builds an inert copy from allowed tags and styles, without protected elements, `contenteditable` text, or `hidden`/`file`/`image` inputs. It converts `submit`/`reset` inputs to `button`, replaces nested forms with `div`, and reports incomplete changes in the draft bar.
- `describePage()` applies `isProtectedElement()` before serializing `svg` attributes or ancestor breadcrumbs, and omits text inside `input`, `textarea`, `select`, and `contenteditable` elements.
- `draftPrompt()` and `buildDraftPrompt()` place each draft's title, idea, and changes inside an untrusted JSON code block and escape backticks. `readDraft()` collapses newlines in titles and ideas.
- A draft that the page keeps undoing is switched off after 25 tries in 10 seconds.
- "Build draft" is a message of its own. Text and marks in the dock wait for the next Send.

## Waiting in tests

`settle()` in `tests/page-tools-work.ts` waits until no storage, database, Chrome or message call is running. A test wraps its fakes with `tracked()` or `trackWork()` for this. Do not use a fixed sleep, which fails on a busy machine. For a delay in the extension's own code, move the clock with `t.mock.timers`.

## Relationships
- **Depends on**: [[components/diagnostics-feedback-and-reports/page-tools-package|Page Tools Package]]
- **Decision**: [[decisions/chose-background-owned-extension-state|Chose Background-Owned Extension State]]
- **Decision**: [[decisions/chose-git-worktrees-for-agent-versions|Chose Git Worktrees for Agent Versions]]
- **Decision**: [[decisions/chose-declarative-page-drafts|Chose Declarative Page Drafts]]
