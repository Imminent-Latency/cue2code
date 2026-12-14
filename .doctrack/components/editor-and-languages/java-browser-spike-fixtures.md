---
feature: "[[features/editor-and-languages]]"
type: component
files:
  - spikes/java-browser/public/fixtures.js
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
related:
  - "[[components/editor-and-languages/java-browser-lsp|Java Browser LSP]]"
  - "[[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]"
aliases:
  - "Java Browser Spike Fixtures"
summary: "Defines the standalone globalThis.completionFixtures Java code samples and expected completion symbols used by the spikes/java-browser proof-of-concept harness."
---

# Java Browser Spike Fixtures

> [!abstract] At a glance
> `spikes/java-browser/public/fixtures.js` provides five self-contained Java completion probes mounted onto `globalThis.completionFixtures` for testing browser worker LSP responses outside the main Next.js application. Each fixture embeds a `/*cursor*/` marker alongside expected member completion names.

## Responsibility
Supplies canned Java member-completion test fixtures (`globalThis.completionFixtures`) loaded by the browser LSP evaluation spike in `spikes/java-browser/public/`.

## Fixtures Covered

| Fixture Name | Target Expression | Expected Symbols |
|---|---|---|
| `Map members` | `Map<String, Integer> map` | `get`, `put` |
| `Generic return type` | `Map<String, List<Integer>> map.get("a")` | `add`, `get` |
| `PriorityQueue members` | `PriorityQueue<Integer> queue` | `peek`, `poll` |
| `Custom node fields` | `static class TreeNode` parameter | `left`, `val` |
| `String members` | `String text` parameter | `substring`, `charAt` |

## Relationships
- **Related**: [[components/editor-and-languages/java-browser-lsp|Java Browser LSP]], [[references/imported/spikes-java-browser-README|Java Browser LSP Spike README]]
