---
type: decision
status: accepted
date: 2026-12-11
related_features:
  - "[[features/platform-runtime-and-blob-seams]]"
  - "[[features/workspace-shell-and-routing]]"
  - "[[features/agent-runtime-and-harness]]"
last_updated: 2026-12-14
tags:
  - doctrack/type/decision
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "Decision: Chose a Host-Reported AI Allowance Meter"
summary: "The host reports; the app displays."
---

# Decision: Chose a Host-Reported AI Allowance Meter

> [!abstract] At a glance
> Hosts metering AI usage expose quota figures via `PlatformContext.readAiAllowance` and `GET /api/agent/allowance` rather than piggybacking on `/api/state` or polling timers. `AiAllowanceMeter` shows the peak meter percentage in the sidebar with neutral, amber (80%+), and red thresholds linking to Settings › AI.

## Status
**Accepted** (2026-12-11)

## Context
A host can provide the AI behind coaching and review and say so through `PlatformContext.aiConfiguration`. A host that limits how much of it an account may use had no way to show that use. The first sign of a limit was a failed request.

The local app has no such limit. Its own usage figures (calls and tokens per feature) are on Agents › Usage and answer a different question.

## Decision
1. **The host reports; the app displays.** `PlatformContext.readAiAllowance` returns `AiAllowance`: a list of meters (`id`, `unit`, `used`, `limit`) and an optional reset time, or `null` when no allowance applies. The runtime owns quota policy. Meters can carry a short description and fractional display precision. A preview report indicates that the figures are informational.
2. **One read route.** `GET /api/agent/allowance` returns the report after `normalizeAiAllowance` has dropped anything that cannot be shown. Without a hook it returns `null`, so the local app shows nothing.
3. **The sidebar shows one number.** `AiAllowanceMeter` renders `"AI usage"` (or `"AI usage preview"` in preview mode), the fullest percentage, and a 4px bar linking to Settings › AI.
4. **Settings › AI shows the figures.** A "Usage" row under "AI mode" lists each meter with its bar and "used of limit", then the reset time, with the host’s explanation for each figure when supplied.
5. **The percentage does not round to a state it is not in.** It reads 100% only at a limit and at least 1% once anything is used. Use past a limit reads as the limit in enforced reports. Preview shows actual use alongside the proposed limits.
6. **The browser asks only when something may have changed.** `useAiAllowance` fetches on load, tab focus, app/search changes, Settings › AI open, and reset time expiration (`>= 5s` cooldown) with zero background polling.

> [!info]- Details: bar color thresholds and refresh timer
> - Bar stays neutral below 80%, turns amber from 80% (showing `"Resets in…"` refreshed every minute locally), and turns red at limit; icon-only sidebars show percentage and bar. Preview always uses the neutral bar.
> - Only hosts with an AI policy trigger `useAiAllowance`, keeping idle tabs silent so sleeping hosts stay asleep while failed reads keep prior values.

## Alternatives considered
- **Put the figures in `/api/state`.** Rejected: the state response is rebuilt after most actions and a host's counters may sit in another store, so every state read would pay for a figure that changes only when AI is used.
- **Show requests and tokens in the sidebar.** Rejected: two bars and four numbers in the densest part of the shell. One percentage answers "am I close"; the figures are one click away.
- **Show what is left instead of what is used.** Rejected: a bar that fills as use grows matches the limit it runs into, and "used of limit" needs no arithmetic to read.
- **Poll every minute.** Rejected: use changes only when the person does something, and a timer would send a request a minute from every open tab for as long as it stayed visible.
- **A toast near the limit.** Rejected: being near a limit is a standing condition, not an event.
- **Use the accent for the bar.** Rejected: mint marks the primary action and the selection. Ordinary use is neither, and amber and red need a neutral to stand out from.
- **Derive the meter from the app's own trace usage.** Rejected: those figures count every provider and reset on other boundaries, so they would disagree with the limit that actually stops a request.

## Consequences
- A host that meters AI implements one function. The sidebar reserves space from first paint when account settings are present. It clears the placeholder when policy excludes usage or the host returns no meter. If the first allowance read fails, the slot links to retry in AI settings. The standalone menu stays unmetered.
- Use from another tab or device shows when this tab regains focus or its state next reloads, not before.
- A meter with no positive limit is not shown, so a host cannot use a zero limit to mean "blocked".
- Covered by `tests/ai-allowance.test.ts`.
