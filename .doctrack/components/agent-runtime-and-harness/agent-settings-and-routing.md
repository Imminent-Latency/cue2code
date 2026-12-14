---
feature: "[[features/agent-runtime-and-harness]]"
type: component
files:
  - lib/agent-settings.ts
  - lib/agent-settings-store.ts
  - app/api/agent/settings/route.ts
  - components/agent-settings.tsx
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/agent-runtime-and-harness/agent-runtime-core|Agent Runtime Core]]"
  - "[[features/workspace-shell-and-routing|Workspace Shell and Routing]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/agent-eval-suite|Agent Eval Suite]]"
depends_on:
  - "[[features/editor-and-languages|Editor and Languages]]"
  - "[[features/storage-and-profiles|Storage and Profiles]]"
  - "[[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]]"
related:
  - "[[concepts/multi-provider-agent-execution|Multi-Provider Agent Execution]]"
  - "[[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]"
  - "[[decisions/chose-low-effort-model-shortlist-and-profiles|Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate]]"
aliases:
  - "Agent Settings and Routing"
summary: "Defines per-feature model and reasoning-effort schemas, Low vs. Custom routing resolution (resolveAgentChoice, resolveAuditorChoice), role-paired team profiles, atomic .local/agent-settings.json persistence with legacy migration, the /api/agent/settings endpoint, and the AgentSettings UI."
---

# Agent Settings and Routing

> [!abstract] At a glance
> `lib/agent-settings.ts` and `lib/agent-settings-store.ts` resolve Low vs. Custom model routing across six AI feature slots, assemble vetted team profiles like `hybrid-eval`, and persist `.local/agent-settings.json` atomically. `/api/agent/settings` and `AgentSettings` expose preset switching, benchmark expectation badges, and host AI mode controls.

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
  - When `preset === "low"` or `role === "connection check"`, `resolveAgentChoice()` returns `{ model: baselineModel, effort: "low" }` (where `baselineAgentModel()` reads `C2C_AGENT_MODEL ?? "gpt-6.2-sol"`). When `preset === "custom"`, it returns `settings.features[feature.id]`.
  - `resolveAuditorChoice()` honors any `explicitOverride` first; in `"custom"` mode it uses `settings.features.auditor` (or `auditorFallback`: `"match-reflection"` vs. `"baseline"`); in `"low"` mode it mirrors `coachChoice` so runtime/eval overrides stay scoped.
  - `validateAgentChoice()` verifies the model exists in the live `AgentModel[]` catalog and advertises the requested `effort`.
- **Role-Paired Team Profiles & Expectations (`availableTeamProfiles`, `recommendedDefaultProfile`, `recommendedDefaultSettings`, `expectationForModel`, `summarizeFeatureSetExpectation`, `summarizeProviderExpectation`)**: Synthesizes up to five low-cost team profiles placing **`"hybrid-eval"` (`"Best Balance (Default)"`)** first when `>= 2` providers exist, alongside quality/speed expectation tiers for `/api/agent` and the UI.

> [!info]- Details: team profile assignments and benchmark tiers
> - Profile preference order (`recommended: true` on top available): `hybrid-eval` > `gemini-low` > `openai-low` > `claude-low` > `ollama-eval`.
> - `hybrid-eval`: `agy-acp/gemini-4-hydrogen` / `gpt-6.1-terra` / `claude-acp/sonnet` (reflection & coaching), `inkling-2-small` 2.5s 60/60 auditing & 5/5 evaluation, `gpt-oss:120b` 0.9s Promptbook, `glm-5.3-flash` 1.3s planning.
> - Single-provider profiles: `"openai-low"` (`gpt-6.1-terra` + `gpt-6-luna`), `"claude-low"` (`claude-acp/sonnet` + `claude-acp/haiku`), `"gemini-low"` (`agy-acp/gemini-4-hydrogen`), and `"ollama-eval"` (`glm-5.3-flash`, `gemma4:31b`, `inkling-2-small`, `gpt-oss:120b`).
> - `expectationForModel()` maps `EvalModelHint` metrics (approval/judge, auditor recall/FPR, reference pass rate, debrief+rating pass rates, `p50Ms <= 0` suppression) to `High/Good/Fair/Low` quality and `Fast/Moderate/Slow` speed; `summarizeFeatureSetExpectation()` aggregates presets/teams and `summarizeProviderExpectation()` summarizes provider performance.
- **Preferences Normalization**: Default values for `background` (`solvingAnalysis: true`, `preIntakeReview: true`), `defaultLanguage` (`DEFAULT_LANGUAGE`), and `auditorFallback` (`"match-reflection"`) are omitted from persisted JSON via `normalize*` helpers.

### Atomic Store & Migration (`lib/agent-settings-store.ts`)
- Persists `agentSettingsSchema` (`version: 1`) to `process.env.C2C_SETTINGS_FILE || .local/agent-settings.json` using temp-file + `renameSync` (`mode: 0o600`).
- `readAgentSettings()` falls back to `lowSettings(baselineAgentModel())` on `ENOENT` and auto-backfills `features.reference` and `features.auditor` (honoring `auditorFallback`) when reading older Custom configs. When `preset === "low"`, all feature entries are re-derived from the current `baselineAgentModel()`.

### API & Settings UI (`app/api/agent/settings/route.ts`, `app/api/agent/route.ts`, `components/agent-settings.tsx`)
- **`/api/agent/settings`**: Enforces `localRequest(req)`. `GET` returns `{ settings, baseline, recommended: recommendedDefaultSettings(...), models: await agent().models(), modelHints: collectEvalModelHints() }`. `POST` parses `agentSettingsSchema`, validates every feature choice against live `agent().models()`, and writes via `saveAgentSettings()`.
- **`AgentSettings` usage row**: with a host AI policy and an allowance (`allowance`, `allowanceNow` props from `Workspace`), a "Usage" row follows "AI mode". Its help names the policy's label and says what to do at the limit (managed) or that only fallback requests count (custom).
- **`/api/agent`**: Enriches `agentStatus.providers[]` with `expectedSummary` via `summarizeProviderExpectation(..., collectEvalModelHints())` for display in Settings › Connections.
- **`AgentSettings`**: Renders the language selector, platform presets (`"Best Balance (Default)"`, `Low`, `Custom`), background analysis toggles (`solvingAnalysis`, `preIntakeReview`), `"Team profile"` selector, per-role model pickers with `.eval-pill` metrics, `auditorFallback`, and sticky save bar.

> [!info]- Details: AgentSettings controls, captions, and tooltips
> - Preset and team pickers display `.eval-pill` quality/speed badges, `Expected: …` captions, `"Best Balance"` / `"Custom controls"` / `"Set by Low"` header badges, and 5h/30d `/api/diagnostics?usage=1&mode=practice` totals.
> - Model dropdowns show `expectationForModel` metrics (`quality · speed` or `"Not benchmarked yet"` with raw `Eval benchmark: …` `title`, stripping `openai-compat/` on missing models as `"(unavailable)"`), while the Promptbook row reads `"Look up language APIs and syntax during practice."` (though shared `agentFeatures` text still names Java and C++).

## Relationships
- **Used by**: [[features/workspace-shell-and-routing|Workspace Shell and Routing]] (`settings-view`), [[features/storage-and-profiles|Storage and Profiles]] (`data-environment`), [[features/agent-eval-suite|Agent Eval Suite]] (`eval-model-hints`)
- **Depends on**: [[features/editor-and-languages|Editor and Languages]] (`languages`), [[features/storage-and-profiles|Storage and Profiles]] (`http-and-validation`), [[features/diagnostics-feedback-and-reports|Diagnostics, Feedback, and Reports]] (`/api/diagnostics`)

The AI mode controls are one stacked settings row (`.settings-row.settings-row-stack`, title "AI mode") holding Mantine `Checkbox` controls: "Use {label}" and, in custom mode, "Fall back to {label} when my provider is unavailable". `AgentSettings` is the Models view of Settings › AI; see [[components/workspace-shell-and-routing/onboarding-and-settings|Onboarding and Settings]].

General settings can present an adapter-supplied managed AI switch. Custom mode exposes model choices and an independent fallback preference. The preferences action validates its input and delegates persistence to the adapter. Managed mode omits model discovery and blocks configuration writes. The runtime resolves the effective model before transport selection.

Settings introduces Cue as the coach and uses the runtime's service label for provider selection, fallback and usage.
