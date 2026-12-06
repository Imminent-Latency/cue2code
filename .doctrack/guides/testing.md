---
type: guide
doctrack_version: "3.0.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
---

# Guide: Testing

Step-by-step verification commands for Cue2Code across TypeScript, unit/integration suites, Chrome extension tests, production builds, and agent eval suites. See [[features/agent-eval-suite|Agent Eval Suite]] for benchmark architecture.

## Core verification workflow

1. **Typecheck**:
   ```bash
   npm run typecheck
   ```
2. **Main test suite (tests/*.test.ts)**:
   ```bash
   npm test
   ```
   Runs all Node `--test` files via `tsx`. Single test file example:
   ```bash
   npx tsx --test tests/routes.test.ts
   ```
3. **Production Next.js build**:
   ```bash
   npm run build
   ```
4. **Extension unit tests**:
   ```bash
   npm run leetcode:test
   ```

## Subsystems & live smoke probes

- **Java browser LSP probe**: `npm run java:serve` / `npm run java:probe`
- **LeetCode extension server probe**: `npm run leetcode:serve` / `npm run leetcode:probe`
- **Agent runtime smoke checks**:
  ```bash
  npm run agent:smoke
  npm run acp:smoke
  npm run acp:workflow
  ```

## Coaching & harness eval benchmarks

Run standalone CLI benchmarks (writing isolated results under `.local/evals/` for `/evals`):

```bash
npm run eval:coaching:opening
npm run eval:coaching:checkpoint
npm run eval:coaching:rollout
npx tsx tools/evals/auditor-eval.ts
npx tsx tools/evals/question-review-eval.ts
npx tsx tools/evals/reference-help-eval.ts
npx tsx tools/evals/debrief-eval.ts
npx tsx tools/evals/rating-eval.ts
```

## Related
- [[guides/setup|Setup Guide]]
- [[guides/development|Development Guide]]
- [[features/agent-eval-suite|Agent Eval Suite]]
