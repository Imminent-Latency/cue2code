---
type: guide
doctrack_version: "4.1.0"
last_updated: 2026-12-09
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

Follow the [local launch instructions](../../README.md#run-locally). With Node.js 26+ and npm, run `npm run local` from the checkout. It installs locked dependencies, stages the six browser runtimes, builds Next.js, and starts the loopback practice server. On later visits use `npm start`; after an update rerun `npm run local`.

Try the demo in Settings → Connections, or load the checked-in extension in a normal Chromium profile. The launcher prints the absolute folder path. The bridge opens a setup tab where the user can grant access to each practice site. The app's settings panel can then recheck the connection.

For code changes, use [[guides/development|Development]] and the [contributor guide](../../CONTRIBUTING.md). See [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]] and [[components/leetcode-bridge-and-catalog/chrome-extension-bridge|Chrome Extension Bridge]] for implementation details.
