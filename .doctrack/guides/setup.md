---
type: guide
doctrack_version: "4.1.0"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
aliases:
  - "Guide: Setup"
summary: "Follow the local launch instructions."
---

# Guide: Setup

> [!abstract] At a glance
> Walks through starting Cue2Code locally with Node.js 26+ (`npm run local`, `npm start`) and installing the Chrome or Firefox browser bridge extension. Open this guide for initial local setup or post-update runtime staging.

Follow the [local launch instructions](../../README.md#run-locally). With Node.js 26+ and npm, run `npm run local` from the checkout. It installs locked dependencies, stages the six browser runtimes, builds Next.js, and starts the loopback practice server. On later visits use `npm start`; after an update rerun `npm run local`.

Try the demo in Settings → IDE. Use Settings → Connections to install or update Cue2Code Bridge and check site access. Follow the [browser-specific installation steps](../../README.md#connect-leetcode-or-advent-of-code) for a Chromium unpacked build or a temporary Firefox build.

For code changes, use [[guides/development|Development]] and the [contributor guide](../../CONTRIBUTING.md). See [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]] and [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]] for implementation details.
