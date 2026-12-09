---
type: guide
doctrack_version: "3.0.0"
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
---

# Guide: Setup

Step-by-step installation and local environment setup for Cue2Code. For architecture context, see [[features/storage-and-profiles|Storage and Profiles]], [[features/editor-and-languages|Editor and Languages]], and [[features/leetcode-bridge-and-catalog|LeetCode Bridge and Catalog]].

## Prerequisites

1. **Node.js 26+** (uses built-in `node:sqlite`), **npm**, and **Git**.
2. **JDK 25** (needed once on a fresh clone to compile the in-browser Java 25 language server assets; optional afterwards because normal use runs inside CheerpJ).
3. **`clangd` and `clang++`** (optional; needed for C++23 semantic completion and local Advent of Code C++ execution).
4. **A Chromium browser** (Chrome, Brave, Arc, Dia, or Edge) in a regular non-incognito profile.
5. **AI runtime(s)** *(optional)*:
   - OpenAI Codex CLI (`codex login`)
   - Claude Code CLI (`claude auth login` or `ANTHROPIC_API_KEY`)
   - OpenAI-compatible endpoints configured in `.envrc.local` or Settings -> General (copy `.envrc.local.example` to `.envrc.local` with `chmod 600 .envrc.local`).

## Step 1: Install dependencies & build Java browser assets

```bash
npm install
JAVA_HOME=/path/to/jdk-25 npm run java:prepare
```

`npm run java:prepare` fetches/builds the CheerpJ Java 25 JDT/javacs JAR assets referenced by `lib/java.ts` and `tools/prepare-app.mjs`.

## Step 2: Load the Chrome extension bridge

1. Navigate to `chrome://extensions` in your Chromium browser.
2. Enable **Developer mode**.
3. Click **Load unpacked** and select `spikes/leetcode/extension` from the repository root.
4. Confirm **Cue2Code Local Bridge** appears and is enabled.

Whenever `spikes/leetcode/` extension sources change, regenerate assets if needed (`npm run leetcode:extension`) and click **Reload** in `chrome://extensions`.

## Step 3: Initialize agent & environment settings (optional)

1. Copy `.envrc.local.example` to `.envrc.local` if using OpenAI-compatible APIs (`OLLAMA_API_KEY`, `OPENROUTER_API_KEY`, or custom endpoints) or default eval settings (`DUO_EVAL_*`).
2. Start the server and open `/settings` or `/settings/connections` in the UI to verify LeetCode, Advent of Code, Java, C++, and AI provider readiness.

## Related
- [[guides/development|Development Guide]]
- [[guides/testing|Testing Guide]]
- [[references/imported/README|Project README]]
