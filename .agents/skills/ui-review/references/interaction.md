# Motion, responsive behavior and accessibility

Choose relevant cases only. A signal invites judgment. A check needs direct evidence. The numbers identify research entries, not severity.

## 61 · Staggered reveal on every section

**Signal** — Can a fast reader reach content before the animation ends?

**Try** — Render essential content immediately and limit transitions.

**Keep** — A sequence teaches an actual order.

Related reading · CU, VE

## 62 · Hover lift on inert cards

**Check** — Does every element that reacts to pointing also do something?

**Try** — Align motion and cursor with real affordances.

**Keep** — A selectable card benefits from feedback.

Related reading · ME, VE

## 63 · Looping counters and fake live indicators

**Check** — Does the animation reflect a real event or data refresh?

**Try** — Show an actual timestamp or static value.

**Keep** — Confirmed live activity deserves feedback.

Related reading · FG, AD

## 64 · Blank or shifting screens while loading

**Check** — Follow the [loading and layout stability procedure](#loading-and-layout-stability). Include failed assets when relevant.

**Try** — Reserve stable space and make meaningful progress visible.

**Keep** — A very fast action may need no loading treatment.

Related reading · TS, VE

## 65 · Desktop panels stacked into an endless phone page

**Check** — Can a phone user reach the main action before secondary detail?

**Try** — Reprioritize content and preserve important comparisons.

**Keep** — Independent stories can stack naturally.

Related reading · MB, DS

## 66 · Floating action button and crowded bottom navigation

**Check** — Try the last row with keyboard, safe area and overlays open.

**Try** — Give the main action a reachable location that obscures nothing.

**Keep** — One frequent creation action justifies prominence.

Related reading · MB, VE

## 67 · Icon-only controls without names or focus

**Check** — Can keyboard and screen-reader users identify and operate each one?

**Try** — Use native controls, accessible names and visible focus.

**Keep** — A named, familiar compact control can remain icon-only.

Related reading · VE, NS

## 68 · Surprise motion or inaccessible scrolling

**Check** — Try reduced motion, keyboard scrolling and zoom.

**Try** — Preserve ordinary scroll and provide a stable alternative.

**Keep** — Purposeful animation has an equivalent accessible state.

Related reading · VE, TS

## Loading and layout stability

List every place that displays the result and what must load before each place can render. For example, a sidebar summary and a details page can depend on the same data. Holding the final read tests only the time after that request starts. Repeat with the earlier permission or configuration read held.

1. Start recording before first paint or the triggering action. Compare a fresh visit with an in-app revisit. Watch for a blank shell, fallback content that flashes, and controls that move beneath the pointer.
2. In an isolated fixture, hold a specific read or asset for about a second. Keep other reads running. Capture the pending view, release it and capture the arrival and confirmed result. Verify that the intended request was held and that the intended content arrived. Missing evidence means the check is incomplete.
3. Compare the component bounds and a nearby control or reading position at wide and narrow widths. Look for a panel appearing in previously empty space even when nothing else moves. Check keyboard focus and scroll position. Review a recording for brief flashes that still frames miss.
4. Exercise fast completion, failure and retry where available. Check reduced motion. During refresh, retain valid content when safe and indicate that it is updating. Clear stale content when identity, permissions or context changes.
5. Prefer a stable shell and reserved space matching the expected rows, text or media. Use an unobtrusive placeholder or a specific pending status when waiting is perceptible. Never imply a real zero, empty result or success before it is known. Keep available actions usable. Mark the updating region busy when appropriate, hide decorative placeholders from assistive technology and avoid repeated announcements.
6. Let fast results render immediately. Avoid a minimum wait, a spinner on every panel or an entrance animation that hides a layout jump. A subtle transition is optional once space is stable. Provide a static equivalent for reduced motion and replace placeholders with useful error or empty states.
7. Leave the settled page idle for longer than any on-page clock or polling interval and count its requests. Explain every repeat. Then answer each read on its own, later than that interval. A page that restarts a read on every tick discards each slow reply and never loads, yet it looks fine on a fast local server. A check that holds repeated reads and releases them together hides this.
8. If the server renders dates, times, numbers or greetings, open the page in a browser whose language and time zone differ from the server's. Check for page errors on load and compare the text with what that browser would write.

Choose a parent visible independently of the result. Sample each expected slot and its neighbors every animation frame starting when that parent appears. A selector should match both placeholder and content. Flag missing frames, temporary disappearance and changes in position or size, even when the parent stays still. Verify final content separately. If the parent never appeared, report missing coverage. For conditional content also run an ineligible case and check for leftover placeholders or misleading values.

Record the trigger, dependency, timing, viewport, observed effect and recovery. Explain intentional growth such as expanding details on request. Use geometry changes to guide visual review.

## Related reading

These prompts synthesize ideas from the following sources. The tests and exceptions are review suggestions.

- [AD · DefiTanjiro](https://github.com/DefiTanjiro/ai-slop-detector)
- [CU · claudiusararu](https://github.com/claudiusararu/unslop-ui-skill)
- [DS · mridulthareja](https://github.com/mridulthareja/dashboard-skill)
- [FG · febbhav](https://github.com/febbhav/signs-of-ai-design)
- [MB · draftbit](https://github.com/draftbit/mobile-taste-skill)
- [ME · MengTo](https://github.com/MengTo/Skills/blob/main/agent-skills/ui/audit-ai-design-slop/SKILL.md)
- [NS · LeoStehlik](https://github.com/LeoStehlik/no-slop-ui)
- [TS · Leonxlnx](https://github.com/Leonxlnx/taste-skill)
- [VE · vercel-labs](https://github.com/vercel-labs/agent-skills/blob/main/skills/web-design-guidelines/references/command.md)
