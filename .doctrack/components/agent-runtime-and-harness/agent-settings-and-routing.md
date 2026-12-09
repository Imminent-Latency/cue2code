---
feature: agent-runtime-and-harness
type: component
files:
  - lib/agent-settings.ts
  - lib/agent-settings-store.ts
  - app/api/agent/settings/route.ts
  - components/agent-settings.tsx
last_updated: 2026-12-08
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/claude
---

# Agent Settings and Routing

## Responsibility
Defines per-feature model and reasoning-effort schemas, Low vs. Custom routing resolution (`resolveAgentChoice`, `resolveAuditorChoice`), role-paired team profiles, atomic `.local/agent-settings.json` persistence with legacy migration, the `/api/agent/settings` endpoint, and the `AgentSettings` UI.

## Architecture

```mermaid
flowchart TD
    UI[agent-settings-ui] --> API["/api/agent/settings"]
    API --> STORE[agent-settings-store]
    API --> HINTS[eval-model-hints]
    API --> RT[agent-runtime-core]
    STORE --> SCH[agent-settings]
    RT --> SCH
    UI --> SCH
    class RT,STORE,SCH internal-link;
```

## Internal Logic

### Feature Registry, Presets & Choice Routing (`lib/agent-settings.ts`)
- **Registered Features (`agentFeatures`)**: Maps six feature IDs to `AgentRole` strings: `reference` (`"java reference"`), `reflection` (`"reflection coach"`), `auditor` (`"evidence auditor"`), `evaluation` (`"evaluator"`), `coaching` (`"coach"`), and `planning` (`"planner"`). `AgentRole` also allows `"connection check"`.
- **Presets (`agentPresets`)**: Only `"low"` (`lowSettings(model)`) and `"custom"` are enabled; `"balanced"`, `"optimal"`, and `"thirsty"` are disabled placeholders (`enabled: false`).
- **Baseline & Routing (`resolveAgentChoice`, `resolveAuditorChoice`, `validateAgentChoice`)**:
  - When `preset === "low"` or `role === "connection check"`, `resolveAgentChoice()` returns `{ model: baselineModel, effort: "low" }` (where `baselineAgentModel()` reads `DUO_AGENT_MODEL ?? "gpt-6.2-sol"`). When `preset === "custom"`, it returns `settings.features[feature.id]`.
  - `resolveAuditorChoice()` honors any `explicitOverride` first; in `"custom"` mode it uses `settings.features.auditor` (or `auditorFallback`: `"match-reflection"` vs. `"baseline"`); in `"low"` mode it mirrors `coachChoice` so runtime/eval overrides stay scoped.
  - `validateAgentChoice()` verifies the model exists in the live `AgentModel[]` catalog and advertises the requested `effort`.
- **Role-Paired Team Profiles & Best-Balance Default (`availableTeamProfiles`, `recommendedDefaultProfile`, `recommendedDefaultSettings`)**: Synthesizes up to five eval-tuned profiles strictly from the vetted low-cost shortlist (excluding heavy quota-expensive Ollama Cloud flagships), placing cross-provider **`"hybrid-eval"` (`"Best Balance (Default)"`)** first when `>= 2` providers exist (`agy-acp/gemini-4-hydrogen` / `gpt-6.1-terra` / `claude-acp/sonnet` reflection & coaching + `inkling-2-small` 2.5s 60/60 auditing & 5/5 evaluation + `gpt-oss:120b` 0.9s Promptbook + `glm-5.3-flash` 1.3s planning), followed by single-provider teams: `"openai-low"` (`gpt-6.1-terra` + `gpt-6-luna`), `"claude-low"` (`claude-acp/sonnet` + `claude-acp/haiku`), `"gemini-low"` (`agy-acp/gemini-4-hydrogen` across all 6 roles), and `"ollama-eval"` (`glm-5.3-flash`, `gemma4:31b`, `inkling-2-small`, `gpt-oss:120b`). Marks the top available profile in preference order (`hybrid-eval` > `gemini-low` > `openai-low` > `claude-low` > `ollama-eval`) with `recommended: true`.
- **Preferences Normalization**: Default values for `background` (`solvingAnalysis: true`, `preIntakeReview: true`), `defaultLanguage` (`DEFAULT_LANGUAGE`), and `auditorFallback` (`"match-reflection"`) are omitted from persisted JSON via `normalize*` helpers.

### Atomic Store & Migration (`lib/agent-settings-store.ts`)
- Persists `agentSettingsSchema` (`version: 1`) to `process.env.DUO_SETTINGS_FILE || .local/agent-settings.json` using temp-file + `renameSync` (`mode: 0o600`).
- `readAgentSettings()` falls back to `lowSettings(baselineAgentModel())` on `ENOENT` and auto-backfills `features.reference` and `features.auditor` (honoring `auditorFallback`) when reading older Custom configs. When `preset === "low"`, all feature entries are re-derived from the current `baselineAgentModel()`.

### API & Settings UI (`app/api/agent/settings/route.ts`, `components/agent-settings.tsx`)
- **`/api/agent/settings`**: Enforces `localRequest(req)`. `GET` returns `{ settings, baseline, recommended: recommendedDefaultSettings(...), models: await agent().models(), modelHints: collectEvalModelHints() }`. `POST` parses `agentSettingsSchema`, validates every feature choice against live `agent().models()`, and writes via `saveAgentSettings()`.
- **`AgentSettings`**: Renders the practice language toggle (`Java 25` / `C++23`), platform preset selector (exposing `"Best Balance (Default)"` or top recommended profile alongside `Low` / `Custom`), background analysis toggles (`solvingAnalysis`, `preIntakeReview`) with 5h/30d practice usage summary from `/api/diagnostics?usage=1&mode=practice`, a condensed `"Team profile"` `Select` leading the feature table (options show provider and pairing; selecting applies the profile and switches to Custom; the active profile's pairing is the row caption), grouped model/effort dropdowns whose options render the per-role `EvalModelHint` metric (auditor, reference, debrief/rating, and reflection) as a second line while the closed picker shows only the model name, the selected model's "Eval benchmark" line under its picker, `auditorFallback` policy in Custom mode, and a dirty-state sticky save bar.

## Relationships
- **Part of**: [[features/agent-runtime-and-harness|Agent Runtime and Harness]]
- **Used by**: [[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]], [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`settings-view`), [[features/storage-and-profiles|Storage and Profiles]] (`data-environment`), [[features/agent-eval-suite|Agent Eval Suite]] (`eval-model-hints`)
- **Depends on**: [[features/editor-and-languages|Editor and Languages]] (`languages`), [[features/storage-and-profiles|Storage and Profiles]] (`http-and-validation`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`/api/diagnostics`)
- **Concepts & Decisions**: [[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]], [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]], [[decisions/chose-low-effort-model-shortlist-and-profiles|Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate]]
