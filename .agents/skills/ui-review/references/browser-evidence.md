# Browser evidence

Use the project's fixtures, tolerances and scripts when provided. Keep those tools in their repository. For a project without a procedure, choose the few states and widths that test the user's task.

- Record route, expected destination, role, state, data, viewport, theme and font availability. Avoid storing real personal information or session tokens.
- Compare the same cases on both sides. Count missing, duplicate, failed, redirected and unready cases explicitly. Verify that a screenshot shows the intended state. A clean process exit can still mean zero matches.
- Check page-wide overflow separately from intentional scroll regions. Check clipped text with long content and zoom. Use the actual clickable region for target size and inspect focus and keyboard behavior.
- Sample console and network errors, missing assets and layout shifts. Separate fixture failures from product defects. Inspect screenshots for hierarchy, spacing, contrast and copy that probes cannot evaluate.
- Report counts with denominators, significant changes and unresolved gaps. Without a baseline, report current observations only. Never claim regression coverage for unpaired renders.

## Optional loading checks

If the project already uses Playwright, import [watchRegions and assertStable](../scripts/regions.mjs) and [observeLoading](../scripts/loading.mjs) into its guarded local test harness. Use Node.js 22 or later. The helpers use the supplied page and do not set up isolation or access controls.

Call `const finish = await watchRegions(page, rootSelector, { summary: slotSelector, menu: menuSelector })` before navigation. Use a root visible before the dependent request starts. Match both the placeholder and final content with the slot selector.

Call `observeLoading(page, options)` with the exact local origin as `base`, a GET pathname as `endpoint`, a `trigger` that returns before the response, an `anchor` locator, a screenshot path prefix as `output` and a `ready` callback that verifies the actual result. Use a new page for each dependency and timing. The default delay is one second. Use `delay: 0` for normal timing or `fail: true` for a simulated 503 with a corresponding error assertion.

After readiness, call `const samples = await finish()` and `assertStable(samples, "summary")` for each persistent region. The default tolerance is one CSS pixel. Check optional regions against the expected eligibility and preserve evidence of intentional changes. A page reload resets the samples, so collect them before leaving the document.
