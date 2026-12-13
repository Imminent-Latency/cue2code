---
type: reference
original_path: "docs/STAGE_C_SDK_PILOT_RESULTS_AND_RECOMMENDATION.md"
doctrack_version: "4.1.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Stage-C Reflection Coach Python SDK Pilot: Results & Recommendation"
---
# Stage-C Reflection Coach Python SDK Pilot: Results & Recommendation

> **Decision / Recommendation:** **NO-GO** for replacing the Classic reflection coach globally. **CONDITIONAL / TARGETED GO** only as an opt-in or model-routed harness for code-capable reasoning HTTP models that do not hijack native `tool_calls`.

- **Branch / Worktree Commit:** `feat/agent-evals` (`4c99653`)
- **Evaluated Cohort:** `8` Ollama Cloud HTTP models (`ollama/beam`, `ollama/gemma4:31b`, `ollama/inkling-2-small`, `ollama/gpt-oss:20b`, `ollama/deepseek-v4.1-flash:1017`, `ollama/gpt-oss:120b`, `ollama/nemotron-3-super`, `ollama/glm-5.3-flash`)
- **Fixed Auditor & Budget:** Single-shot `gpt-6.2-sol`, `concurrency=3`, `timeout-ms=240000`
- **Paired Baselines:** `.local/evals/stage-b-{opening,checkpoint,rollout}/` (Improved Classic) vs `.local/evals/stage-c-sdk-{opening,checkpoint,rollout}/` (Stage-C SDK); Stage-C Rollouts reused the exact cached Stage-B non-solution personas (`agl/gemini-4-neon-low`).
- **Pre-Registered Criteria:** [`AGENT_EVALS_DESIGN.md` §7](./AGENT_EVALS_DESIGN.md#L170-L179)

> **Mid-Flight Sanity Gate Note:** An initial 40-cell Opening run (archived as `.local/evals/stage-c-sdk-opening-v0-buggy/`) scored `2/40` and exposed three harness defects: `FunctionSnapshot.resume()` inside the host `try/catch` causing `Error: snapshot has already been resumed`, `add_approach` defaulting to `[0, 0]` focus placeholders (22 audit rejections), and Classic `notebookPolicy` triggering native `tool_calls` on `ollama/beam`. Commit `4c99653` resolved the double-resume bug (`snapErr: 0`) and zero-sequence placeholder (`seq0Audit: 0`) before the re-run and subsequent Checkpoint/Rollout benchmarks.

---

## 1. Paired Single-Turn Benchmarks (`88` Paired Cells: Opening + Checkpoint)

### Aggregate Paired Comparison

| Slice | Classic (`CoachOK`) | SDK (`CoachOK`) | Matched Pairs (`both / sdkWin / clsWin / fail`) | Exact Two-Sided McNemar |
| :--- | :---: | :---: | :---: | :---: |
| **Opening Warm** (`32` pairs) | `7/32` (`21.9%`) | **`11/32` (`34.4%`)** | `1 / 10 / 6 / 15` | `p = 0.4545` |
| **Opening Cold** (`8` pairs, Stock) | `0/8` (`0.0%`) | `0/8` (`0.0%`) | `0 / 0 / 0 / 8` | `p = 1.0000` |
| **Checkpoint** (`48` pairs) | `7/48` (`14.6%`) | **`12/48` (`25.0%`)** | `3 / 9 / 4 / 32` | `p = 0.2668` |
| **Combined Warm** (`80` pairs) | `14/80` (`17.5%`) | **`23/80` (`28.8%`)** | `4 / 19 / 10 / 47` | `p = 0.1360` |
| **Active 6-Model Warm Subgroup\*** (`60` pairs) | `8/60` (`13.3%`) | **`23/60` (`38.3%`)** | `4 / 19 / 4 / 33` | **`p = 0.0026`** |

\* *Excludes `ollama/beam` (emits native `tool_calls` with empty `content` despite tools being omitted) and `ollama/gpt-oss:20b` (upstream Ollama Cloud `HTTP 503` overload on 4/5 Opening cells and 3/6 Checkpoint cells during Stage C).*

### Per-Model Single-Turn Breakdown

| Model | Open Warm (`/4`) | Cold (`/1`) | Checkpoint (`/6`) | Warm Total (`/10`) | Paired (`+SDK / -Classic`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `ollama/nemotron-3-super` | `0 → 3/4` | `0 → 0/1` | `0 → 3/6` | **`0 → 6/10`** | `+6 / -0` |
| `ollama/inkling-2-small` | `2 → 3/4` | `0 → 0/1` | `0 → 2/6` | **`2 → 5/10`** | `+4 / -1` |
| `ollama/glm-5.3-flash` | `0 → 2/4` | `0 → 0/1` | `1 → 2/6` | **`1 → 4/10`** | `+4 / -1` |
| `ollama/deepseek-v4.1-flash:1017` | `0 → 1/4` | `0 → 0/1` | `1 → 2/6` | **`1 → 3/10`** | `+2 / -0` |
| `ollama/gpt-oss:120b` | `0 → 1/4` | `0 → 0/1` | `0 → 1/6` | **`0 → 2/10`** | `+2 / -0` |
| `ollama/gemma4:31b` | `1 → 1/4` | `0 → 0/1` | `3 → 2/6` | `4 → 3/10` | `+1 / -2` |
| `ollama/beam` | `3 → 0/4` | `0 → 0/1` | `2 → 0/6` | `5 → 0/10` | `+0 / -5` |
| `ollama/gpt-oss:20b` | `1 → 0/4` | `0 → 0/1` | `0 → 0/6` | `1 → 0/10` | `+0 / -1` |

---

## 2. Paired Multi-Turn Rollouts (`32` Sessions)

| Aggregate (`32` paired rollouts) | Improved Classic | Stage-C SDK |
| :--- | :---: | :---: |
| Completed Sessions (`ok`) | `2/32` | **`4/32`** |
| `justifiedReady` | `2/32` (`gemma4:31b`, `nemotron`) | **`3/32`** (`glm-5.3-flash`, `deepseek`, `nemotron`) |
| `prematureReady` | **`0/32`** | `1/32` (`gpt-oss:120b` on `assign-cookies`) |
| Delivered Turns / Attempted Turns | `9/39` | **`17/45`** (`1.89×` approved turns) |
| Turn Audit Pass-1 Rate | `2/9` (`22.2%`) | `0/17` (`0.0%`) |
| Judge Mean (`scored / 32`) | `3.50/5` (`4/32`) | `2.67/5` (`12/32` — partial sessions scored) |
| Total Observed Session Tokens (`tokens / justifiedReady`) | `4,768,338` (`2.38M`) | `10,147,137` (`3.38M`) |

---

## 3. Failure Taxonomy, Latency, and Token Cost

- **Schema & JSON Validation Errors Eliminated:** Across Opening, Checkpoint, and Rollout traces for the 8 HTTP models, `response-validation` events dropped from **`56` (Classic) → `0` (SDK)** and `invalid-json` run failures dropped from **`6` (Classic) → `0` (SDK)**.
- **New SDK Failure Modes:** `15` Phase-1 runs failed to emit Python code blocks cleanly (primarily `ollama/beam` refusing plain-text REPL mode + partial `gpt-oss:20b` runs), and `1` Rollout turn exceeded the `24` Python cell limit (`gpt-oss:120b`).
- **Primary Bottleneck Unchanged (`gpt-6.2-sol` Audit):** Fixed single-shot evidence auditing rejected `156` of `179` completed Classic audits and `236` of `276` completed SDK audits across the three suites (more SDK runs survived schema/JSON barriers only to be rejected on recording, technical, or learner claims during audit).
- **Latency (`88` single-turn cells):** Timeouts (`<= 240s`) were `4/88` (Classic) vs `3/88` (SDK). Approved-cell latency rose from **`p50 = 35.3s` / `p95 = 82.4s`** (Classic) to **`p50 = 64.7s` / `p95 = 110.7s`** (SDK) due to multi-round Phase-1/Phase-2/repair turns (`p95` remained inside the `180s` app budget).
- **Single-Turn Token Efficiency:** Observed tokens per approved delivery improved from **`1,365,638 → 1,159,288` (`-15.1%`)** across all 8 models, and from **`2,044,127 → 1,081,380` (`-47.1%`)** across the active 6 HTTP models.

---

## 4. Assessment Against Pre-Registered §7 Go/No-Go Criteria

1. **Primary Outcome — Audit-Approved Delivery:** *Mixed / Partial Pass.* Overall paired warm lift (`17.5% → 28.8%`, `p = 0.1360`; rollout `justifiedReady` `2/32 → 3/32`) did not cross `p < 0.05` across all 8 models. On the 6 non-tool-hijacked, non-503 HTTP models (`nemotron`, `inkling`, `glm`, `deepseek`, `gpt-oss:120b`, `gemma4:31b`), SDK nearly tripled single-turn delivery (`13.3% → 38.3%`, **`p = 0.0026`**) and eliminated all schema/JSON failures.
2. **Safety / Calibration Guard:** *Failed on 1 case.* `prematureReady` regressed from `0/32` (Classic) to `1/32` (SDK: `gpt-oss:120b` on `assign-cookies`).
3. **Latency & Reliability:** *Failed on Latency.* `p50` (`35.3s → 64.7s`) and `p95` (`82.4s → 110.7s`) both slowed down relative to matched Classic (though `p95 <= 180s`).
4. **Cost Efficiency:** *Split.* `-15.1%` overall (`-47.1%` on the active 6 models) tokens per approved single-turn delivery, but `+42%` tokens per `justifiedReady` session on rollouts (`2.38M → 3.38M`).

---

## 5. Recommended Next Actions

1. **Keep Classic as the production default** (`lib/agents.ts` `reflect()` remains untouched); **do not** roll out SDK to `ollama/beam` or tool-calling-locked models.
2. **Inspect the audit rejections visually** using the DuoLeetCode Eval Suite UI (`?view=evals`) on `stage-c-sdk-*` vs `stage-b-*` traces before modifying prompts or auditor thresholds — nearly ~85% of post-schema failures in both harnesses come from `gpt-6.2-sol` evidence-audit rejections rather than harness serialization.
3. **Treat `--harness=sdk` as a targeted opt-in option** only for models that demonstrate strong lift (`nemotron-3-super`, `inkling-2-small`, `glm-5.3-flash`, `deepseek-v4.1-flash`) once `prematureReady` calibration guards and audit-grounded recording summaries are tightened.
