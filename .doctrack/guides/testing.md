---
type: guide
doctrack_version: "4.1.0"
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/guide
  - doctrack/status/active
  - doctrack/audience/human
related:
  - "[[guides/hosted-practice-test-plan|Hosted Fresh-Profile Practice Test Plan]]"
  - "[[guides/setup|Setup Guide]]"
  - "[[guides/development|Development Guide]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
aliases:
  - "Guide: Testing"
summary: "Step-by-step verification commands for Cue2Code across TypeScript, unit/integration suites, Chrome extension tests, production builds, and agent eval suites."
---

# Guide: Testing

> [!abstract] At a glance
> Lists the verification commands for Cue2Code across `npm run typecheck`, `npm test`, `npm run build`, extension tests, Playwright E2E scripts, and standalone coaching/harness eval suites. Read this guide before running checks or benchmarking prompts.

Step-by-step verification commands for Cue2Code across TypeScript, unit/integration suites, Chrome extension tests, production builds, and agent eval suites. See [[features/agent-eval-suite|Agent Eval Suite]] for benchmark architecture.

## Core verification workflow

1. **Typecheck**:
   ```bash
   npm run typecheck
   ```
2. **Main test suite (`npm test`)**:
   ```bash
   npm test
   ```
   Invokes [tools/run-tests.mjs](tools/run-tests.mjs) to run all Node `--test` files under `tests/` via `tsx` inside a fresh temporary directory with scrubbed host credentials (`OLLAMA_API_KEY`, `OPENROUTER_API_KEY`, `C2C_AGENT_MODEL`) and isolated temp paths for `C2C_DATA_DIR`, `C2C_SETTINGS_FILE`, `C2C_OPENAI_PROVIDERS_FILE`, and `C2C_EVALS_DIR`. Single test file example:
   ```bash
   npm test -- tests/routes.test.ts
   ```
3. **Production Next.js build**:
   ```bash
   npm run build
   ```
4. **Extension unit tests**:
   ```bash
   npm run leetcode:test
   ```
5. **Playwright browser E2E verification**:
   ```bash
   node tools/verify-ide-e2e.mjs
   node tools/verify-six-languages-e2e.mjs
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
