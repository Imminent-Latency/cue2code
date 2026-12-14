---
type: decision
status: accepted
date: 2026-12-08
related_features:
  - "[[features/agent-runtime-and-harness]]"
  - "[[features/coaching-and-reflection]]"
  - "[[features/promptbook-reference-help]]"
  - "[[features/ratings-memory-and-prescription]]"
  - "[[features/agent-eval-suite]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate"
summary: "Maintain one cross-provider Best Balance (Default) (hybrid-eval, placed first and marked recommended: true when >= 2 providers exist) plus four provider-specific profiles, exposed via availableTeamProfiles(), recommendedDefaultProfile(), and recommendedDefaultSettings()."
---

# Decision: Chose Low-Effort Model Shortlist, Best-Balance Default, and Rejected Clef Gate

> [!abstract] At a glance
> Empirical 27-model × 8-mode `@low` benchmarks selected `hybrid-eval` as Best Balance (Default) alongside tuned single-provider presets in `availableTeamProfiles()`, excluding rate-limited or unreliable flagships. `ollama/clef:27b` (`/v1/systemone`) was deferred because its fast triage gate reduces auditor recall or loses net speed after extra token checks.

## Status
**Accepted**

## Context
After running a 27-model × 8-mode `@low`-effort evaluation sweep across faithful strict-MCP `claude-acp`, Antigravity `agy-acp`, Codex baselines, and newly requested Ollama Cloud flagships, plus a specialized `/v1/systemone` placement benchmark for `ollama/clef:27b`:
1. Heavy Ollama Cloud flagships repeatedly exhausted Ollama Cloud's 5-hour session quota (`HTTP 429`), showed poor interactive JSON/timeout reliability on several models (`glm-5.4` `0/5` opening / `0/4` rollout, `muse-spark-open` `1/5` / `0/4`, `deepseek-v4-pro:0813` `0/5` / `0/4`), or failed to outperform lighter alternatives (`mistral-large-4` `140.3s` QR vs `gemini-4-hydrogen` `42.5s` / `gemma4:31b` `33.1s`).
2. Previously hardcoded `availableTeamProfiles()` defaults (`lib/agent-settings.ts`) missed faster winners: `gemini-4-hydrogen` over `gemini-4-neon`, `claude-acp/sonnet` over `claude-acp/opus`, plus `ollama/gpt-oss:120b` (`0.9s` Promptbook) and `ollama/inkling-2-small` (`5/5` debrief/rating).

> [!info]- Details: baseline profile benchmark diffs
> - `gemini-4-neon` logged 2 premature rollout readies, `122.7s` QR, and `12.0s` auditor vs `gemini-4-hydrogen`. `claude-acp/sonnet` replaced `claude-acp/opus` across reflection and coaching.
3. We needed a clear go/no-go decision on whether `ollama/clef:27b` (`/v1/systemone`) speeds up production workflows enough to adopt right now.

## Decision

### 1. Adopted Lean `@low`-Effort Shortlist & Provider Profiles (`lib/agent-settings.ts`)
Maintain one cross-provider **Best Balance (Default)** (`hybrid-eval`, placed first and marked `recommended: true` when `>= 2` providers exist) plus four provider-specific profiles, exposed via `availableTeamProfiles()`, `recommendedDefaultProfile()`, and `recommendedDefaultSettings()`:

| Profile | Reflection & Coaching | Auditor | Promptbook (`reference`) | Evaluation (Debrief + Rating) | Planning |
| --- | --- | --- | --- | --- | --- |
| **`hybrid-eval`** (*Best Balance (Default)*) | `agy-acp/gemini-4-hydrogen` → `gpt-6.1-terra` → `claude-acp/sonnet` → `glm-5.3-flash` | `inkling-2-small` → `gpt-6.1-terra` → `glm-5.3-flash` → `beam` → `gemini-4-hydrogen` | `gpt-oss:120b` → `deepseek-v4.1-flash:1017` → `gemma4:31b` → `glm-5.3-flash` | `inkling-2-small` → `gemma4:31b` → `gemini-4-hydrogen` | `glm-5.3-flash` → `gemini-4-hydrogen` → `gpt-6.1-terra` |
| **`gemini-low`** (`Antigravity · ACP`) | `agy-acp/gemini-4-hydrogen` (`neon`, `carbon`) | `agy-acp/gemini-4-hydrogen` | `agy-acp/gemini-4-hydrogen` | `agy-acp/gemini-4-hydrogen` | `agy-acp/gemini-4-hydrogen` |
| **`claude-low`** (`Claude SDK · ACP`) | `claude-acp/sonnet` (`opus`, `claude-fable-5-2`) | `claude-acp/haiku` (`sonnet`) | `claude-acp/haiku` (`sonnet`) | `claude-acp/sonnet` (`opus`, `claude-fable-5-2`) | `claude-acp/sonnet` (`haiku`) |
| **`openai-low`** (`Codex · ChatGPT`) | `gpt-6.1-terra` (`gpt-6.2-astra`) | `gpt-6.1-terra` (`gpt-6.2-sol`) | `gpt-6-luna` → `gpt-6.1-terra` → `gpt-6.2-astra` → `gpt-6.2-sol` | `gpt-6.1-terra` (`gpt-6.2-astra`) | `gpt-6.1-terra` (`gpt-6.2-sol`) |
| **`ollama-eval`** (`Ollama Cloud · Low-Cost`) | `glm-5.3-flash` (refl) / `gemma4:31b` (coach) | `inkling-2-small` (`glm-5.3-flash`, `beam`) | `gpt-oss:120b` → `deepseek-v4.1-flash:1017` → `gemma4:31b` | `inkling-2-small` (`gemma4:31b`, `beam`) | `glm-5.3-flash` (`gemma4:31b`) |

Explicitly excluded from automatic selection across all profiles: `mistral-large-4`, `kimi-k3.1-pro`, `ergo`, `glm-5.4`, `muse-spark-open`, `deepseek-v4-pro:0813`, `minimax-m3.1-flash`, and `mimo-v2.6-flash`.

### 2. Defer `ollama/clef:27b` (`/v1/systemone`) — Do Not Wire Into Production Now
Although `clef:27b` returns decision-head probabilities in `0.41s–1.00s` median with `0` output tokens, it does **not** deliver a net latency or quota win today:
- **Stage-B Auditor fast-approve cascade math:** On the 52 semantic Stage-B fixtures, `clef:27b` alone takes `1.0s` median (`915,258` input tokens across 52 calls ≈ `17.6K` input tok/check), whereas `ollama/inkling-2-small` already completes full generative verification + repair feedback in `2.5s` median (`100%` recall, `0%` FPR) and `ollama/glm-5.3-flash` / `beam` use only `~16.8K` total tok/check.
  - At the zero-miss threshold (`maxBug < 0.20`: `100%` recall, `33.3%` clean fast-approved): `E[t] ≈ 1.0s + 0.667 × 2.5s = 2.67s` (**slower** than running `inkling-2-small` directly at `2.5s`, while adding ~`17.6K` extra input tokens per check).
  - At `maxBug < 0.25` (`72.2%` clean fast-approved): `E[t] ≈ 1.0s + 0.278 × 2.5s = 1.70s`, saving only `~0.8s` at the cost of dropping bug recall from `100%` to `95.8%`, consuming extra Ollama Cloud session quota on the same provider, and adding a custom `/v1/systemone` client path alongside Stage B still being needed for repair instructions.
- **Other workflows fail accuracy bar:** Eval Judge vs `agy/gemini-4-neon-low` has weak rank correlation (`pearson=0.287`, `spearman=0.146`, `MAE=0.734`, compressed near `~3.86`); QR Stage-2/3 triage scored only `64%` decision / `68%` worthSharing / `52%` askUser; Rating Attribution (`92.9%` clamped rubric, `71.4%` domain, `0.46s` p50) trails `100%`-accurate `glm-5.3-flash` (`1.3s` p50) and `inkling-2-small` (`1.7s` p50).
- **Revisit trigger:** Re-evaluate `/v1/systemone` only if `clef:27b` runs locally (zero Ollama Cloud quota pressure) or if Cue2Code introduces a high-volume sub-second binary triage gate where `0.8s`–`2s` savings outweigh full generative reasoning.

## Alternatives Considered

| Alternative | Why Rejected |
| --- | --- |
| Keep `gemini-4-neon` / `claude-acp/opus` as primary defaults in `gemini-low` and `claude-low` | `gemini-4-hydrogen` outperforms `neon` on rollout premature readies (`0` vs `2`), auditor (`5/5` @ `5.1s` vs `12.0s`), and QR latency (`42.5s` vs `122.7s`); `claude-acp/sonnet` beats `opus` on auditor goalposts (`0%` vs `8.3%`), debrief/rating gates (`5/5`), opening (`5/5`), and QR speed (`76.5s` vs `92.7s`). |
| Include `kimi-k3.1-pro`, `ergo`, or `mistral-large-4` in `ollama-eval` / `hybrid-eval` | Good quality (`ergo`/`kimi` `4/4` rollout; `mistral-large-4` `9/9` QR) is outweighed by slower latency and repeated `HTTP 429` Ollama Cloud session exhaustion compared to `gemini-4-hydrogen`, `sonnet`, `inkling-2-small`, `gpt-oss:120b`, and `glm-5.3-flash`. |
| Ship `clef:27b` `/v1/systemone` Stage-B Auditor fast-approve gate immediately | `0.8s` savings at `<0.25` costs `4.2%` blocking recall (`95.8%` vs `100%`) and `~17.6K` input tok/check against Ollama Cloud quota; zero-miss `<0.20` is slower (`2.67s` expected) than `inkling-2-small` alone (`2.5s`). |

## Consequences
- Users opening **Settings → Agents** see **`Best Balance (Default)`** first with a `Recommended` badge and clean provider-specific teams tuned directly to observed `@low`-effort metrics.
- `recommendedDefaultProfile()` and `recommendedDefaultSettings()` provide programmatic access to the cross-provider or single-provider default without altering `Low` baseline `baselineAgentModel()` semantics or test isolation.

## Related Documentation
- [[components/agent-runtime-and-harness/agent-settings-and-routing|Agent Settings and Routing]]
- [[decisions/chose-acp-and-openai-compat-runtimes|Chose ACP and OpenAI-Compat Runtimes]]
