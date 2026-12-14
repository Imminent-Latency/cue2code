---
feature: "[[features/ratings-memory-and-prescription]]"
type: component
files:
  - lib/harnesses/prescription-steerer/index.ts
  - lib/harnesses/prescription-steerer/policy.ts
  - lib/harnesses/prescription-steerer/runner.ts
  - lib/harnesses/prescription-steerer/schema.ts
last_updated: 2026-12-14
status: active
tags:
  - doctrack/type/component
  - doctrack/status/active
  - doctrack/audience/agent
used_by:
  - "[[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]]"
depends_on:
  - "[[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]]"
  - "[[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]]"
  - "[[features/agent-runtime-and-harness|Agent Runtime and Harness]]"
  - "[[features/editor-and-languages|Editor and Languages]]"
related:
  - "[[concepts/unified-agent-harness-pipeline|Unified Agent Harness Pipeline]]"
aliases:
  - "Prescription Steerer"
summary: "Zero-tool LLM steering harness that translates conversational learner scheduling requests into structured Director overrides (domainOverride, domainPoolOverride, slotOverride, maxMinutes) and provisional preference proposals while enforcing anti-spoiler protection during selection-mode sessions."
---

# Prescription Steerer

> [!abstract] At a glance
> `steerPrescription` runs the `planner` role with `maxToolRounds: 0` to parse scheduling requests into nullable `override` DTOs and provisional `proposedPreference` entries. When a draft leaks a hidden selection-domain target without an explicit `domainOverride`, it runs a single automatic anti-spoiler rewrite pass.

## Responsibility
Zero-tool LLM steering harness that translates conversational learner scheduling requests into structured Director overrides (`domainOverride`, `domainPoolOverride`, `slotOverride`, `maxMinutes`) and provisional preference proposals while enforcing anti-spoiler protection during selection-mode sessions.

## Architecture & Anti-Spoiler Flow

```mermaid
flowchart TD
    PLAN[prescription-planner] -->|coachPrescription| STEER[steerPrescription]
    STEER -->|maxToolRounds=0| RT[agent-runtime-and-harness]
    RT --> NORM[normalizePrescriptionSteererOutput]
    NORM --> LEAK{selection leak & no domainOverride?}
    LEAK -->|yes| REWRITE["Single-pass anti-spoiler rewrite"]
    REWRITE --> NORM
    LEAK -->|no| OUT[SteerPrescriptionResult]
    class PLAN,RT internal-link;
```

## Internal Logic

### Dual Schemas & Null Normalization (`lib/harnesses/prescription-steerer/schema.ts`, `lib/harnesses/prescription-steerer/index.ts`)
- **`prescriptionSteererModelSchema`**: Strict OpenAI/Codex-compatible JSON schema where every property is required and nullable (`reply`, `override`, `proposedPreference`), avoiding optional-property rejections from structured output transports.
- **`coachSteeringSchema`**: Normalized consumer Zod schema using `.optional()` fields.
- **`normalizePrescriptionSteererOutput(raw)`**: Accepts either strict nullable model JSON or legacy optional JSON, strips `null`/`undefined` fields via `stripNullFields()`, drops empty `override` / `proposedPreference` containers, and validates against `coachSteeringSchema`.
- **`steeringSlotOverrideSchema`**: Permits `"easy-reinforcement" | "growth" | "consolidation" | "breadth" | "stretch"`.

### Policy & Anti-Spoiler Rewrite (`lib/harnesses/prescription-steerer/policy.ts`, `lib/harnesses/prescription-steerer/runner.ts`)
- **`buildPrescriptionSteererPolicy(args?)`**:
  - Maps single-topic requests to `override.domainOverride`, multi-domain pools (2–5 domains) to `override.domainPoolOverride`, intensity/slot requests to `override.slotOverride`, and durable future changes to `proposedPreference` (never directly applied).
  - Forbids spoiling the hidden target domain when `targetFacet === "selection"` across 3+ domains.
  - When `antiSpoilerCorrection` is supplied, appends an `ANTI-SPOILER REWRITE` directive instructing the model to rewrite only `reply` while preserving `override` and `proposedPreference`.
- **`steerPrescription(input, deps?)`**:
  - Executes `runtime.run("planner", ...)` with `disableResearch: true`, `skipEvidenceAudit: true`, `maxToolRounds: 0`, and cooperative `throwIfAborted()` checks before/after each turn.
  - Evaluates `didCoachLeakSelectionTarget([parsed.reply], input.currentIntent.targetDomain)`.
  - If leaked during `targetFacet === "selection"` and `!parsed.override?.domainOverride`, triggers a single automatic rewrite pass (`rewritten = true`) feeding `previousDraft` back under the anti-spoiler policy.
  - Defaults `override.excludeSlug` to `input.currentProblemSlug` whenever an override is returned so steering moves to a fresh problem.

## Relationships
- **Used by**: [[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]] (`coachPrescription`)
- **Depends on**: [[components/ratings-memory-and-prescription/skill-ratings-and-worker|Skill Ratings and Worker]] (`didCoachLeakSelectionTarget`), [[components/ratings-memory-and-prescription/prescription-planner|Prescription Planner]] (`prescription-types`), [[features/agent-runtime-and-harness|Agent Runtime and Harness]] (`agent-runtime`, `agent-abort`, `agent-settings`), [[features/editor-and-languages|Editor and Languages]] (`languages`)
