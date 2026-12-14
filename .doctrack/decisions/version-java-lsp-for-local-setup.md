---
type: decision
status: accepted
date: 2026-12-09
last_updated: 2026-12-14
related_features:
  - "[[features/editor-and-languages]]"
  - "[[features/storage-and-profiles]]"
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Version the Java browser bundle for local setup"
summary: "A fresh checkout previously compiled the Java language server with JDK 25, Gradle and TeaVM."
---

# Version the Java browser bundle for local setup

> [!abstract] At a glance
> Cue2Code checks in a fingerprinted compressed bundle of the four Java browser LSP runtime files so new checkouts run with only Node and npm. Gradle rebuilds trigger only when local toolchain inputs diverge from the bundled fingerprint.

A fresh checkout previously compiled the Java language server with JDK 25, Gradle and TeaVM. Building it on every new practice machine required a native toolchain and an OpenJDK source download. Shipping a release URL alone would also make each new checkout depend on an independently published artifact.

Keep a compressed bundle of the four runtime files with the toolchain source and its third-party notices. The build compares a fingerprint of the Gradle wrapper, build definitions and Java source tree against the bundled fingerprint. Matching inputs unpack locally. Edited inputs invoke Gradle. Toolchain contributors refresh the archive with `npm run java:lsp:pack`, which also runs the host tests. This adds a versioned binary and keeps a fresh checkout usable with Node and npm.

See [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]], [[components/storage-and-profiles/practice-server-lifecycle|Practice Server Lifecycle]] and [[guides/setup|Setup]].
