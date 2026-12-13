---
type: reference
original_path: "docs/VALIDATION.md"
doctrack_version: "4.1.0"
last_updated: 2026-12-05
status: active
tags:
  - doctrack/type/reference
  - doctrack/status/active
  - doctrack/audience/agent
aliases:
  - "POC validation — November 5, 2026"
---
# POC validation — November 5, 2026

## Reuse a failing submission case — November 18, 2026

- Submission results offer **Add to test cases** when the judge exposes a complete runnable input. It appends to the current Run input, opens the test editor and selects the added case. Repeating the action opens the existing case without duplicating it. Hidden/truncated inputs are not offered; malformed current input, case-count and input-size limits are respected.
- Browser QA in a separate test library confirmed a two-parameter failure became Case 3, preserved Cases 1–2, and was reused on a second click. No real Run or Submit request was made. Screenshot: `.local/screenshots/failing-case-shortcut.png`.
- All 121 application tests, TypeScript check and production build pass. Run input keeps its existing session-local behavior; running it preserves that input in the saved judge job.

## Java import and context-menu repair — November 18, 2026

- All 119 application tests, TypeScript check, and production build pass. The existing agent-settings dynamic-file tracing warning remains.
- An isolated browser session using the actual browser JVM verified: an unresolved `HashMap<Character, Character>` offers `Import 'java.util.HashMap'` through Quick Fix; applying it inserts exactly one import; `charMap.c` offers `containsKey` and `containsValue`; Tab accepts the method and preserves snippet placement.
- Follow-up: Quick Fix is available in the error hover and right-click menu. The default Cmd/Ctrl+period binding is removed at the user's request. Browser checks verified both menu entry points, an explicit import choice, cleared diagnostics, Undo, and no action from the removed shortcut. The hover remains open while interacting with its controls; read-only editors do not offer edits. Screenshot: `.local/screenshots/java-error-hover-fixes.png`.
- Import completion now also accepts short class names: typing `import HashM` and pressing Tab inserts `import java.util.HashMap`. Qualified package completion remains engine-backed. Suggestions wait for Java startup rather than returning an empty list while it warms.
- Monaco's fixed shadow-root context menu had no theme variables, yielding transparent background and black text. Disabling shadow-root widgets and specifying menu colors restores readable menus. Browser inspection confirmed the foreground and menu background, and the screenshot is retained at `.local/screenshots/java-import-menu-fix.png`.
- No practice source was edited. The real server was restarted after existing Run/Submit and Java-help requests completed; its source was unchanged across the restart. All interactive testing used the separate test library.

## Automated checks

- TypeScript check and Next.js production build pass.
- 15 application tests: recording replay and UTF-16/CRLF behavior, multi-cursor edits, undo/redo/IME outcomes, 60-minute synthetic replay with checkpoints, bounded flags, offline recovery, acknowledgement/crash recovery, preservation of conflicting recovery data, pause/deadline behavior, atomic/idempotent persistence, source freezing, first-response immutability, origin checks, and Java import mapping.
- All 20 existing browser extension tests pass unchanged.
- Dependency audit: no known vulnerabilities at validation time. Monaco's nested DOMPurify dependency is overridden to the installed patched 3.4.17 version.
- Real structured agent request succeeds with the existing ChatGPT Pro sign-in and `gpt-6.1-sol`. No API key configured. The runtime configuration disables connected apps, shell, web search, image tools, and sub-agent spawning; the evaluator receives the app's scoped evidence tool.

## Browser assessment and learning flow

A demonstration of the original **First repeated reading** exercise completed the full loop:

- Browser JVM warmed before starting; problem revealed with timer start.
- Semantic Java member suggestions appeared in Monaco. Tab accepted `Set.add()`.
- Accepting `HashMap` with Tab inserted `import java.util.HashMap;` as an additional edit. Tab indented normally when the suggestion list was closed.
- Explicit pause stopped editing/timing. Refresh recovered the same source, remaining time, and attempt.
- Deadline moved the assessment to review and sealed the final source.
- Timeline seeking, a before/after diff, and a correction were exercised in the UI.
- Evaluator explicitly respected the correction that code was a pasted developer demonstration, not personal proficiency evidence.
- The follow-up first response was preserved before the coach ran. The planner selected a next problem and revisit date.
- Separate coached code was edited and saved; the original timed source remained unchanged.
- The full loop was marked complete, survived refresh, and remained excluded from learner progress.

A development-refresh disposal issue in the initial Monaco React wrapper was fixed by giving the app ownership of the Monaco editor/model lifecycle. A duplicate-initialization race in browser editing locks was fixed and refresh was re-tested in the regular browser.

## Live LeetCode integration in the new app

Browser: the existing Dia Personal profile, signed in, with extension 0.1.4 unchanged. No LeetCode tab was open before or after validation.

- Account recognized, catalog loaded **3,683 problems**, and search returned matching problems with Premium labels.
- Two Sum's description, Java starter, and all three example inputs loaded into a prepared assessment.
- Run: **3/3 Accepted**, remote ID `runcode_1793939325.8183389_eMhfEZeR4a`.
- Submit: **66/66 Accepted**, 2 ms, submission **2190472117**.
- The source read back from LeetCode matched the frozen app snapshot and question. Source SHA-256: `2453ad4acfbda101f87438af919b95d84ea52aa32448b3cbcf12c93d521906ed`.
- Refresh preserved the same Run/Submit results and submission ID, without creating another submission.
- The test was explicitly marked a demonstration and excluded from learning counts.

Submission: https://leetcode.com/problems/two-sum/submissions/2190472117/

Local evidence: `.local/leetcode-app-validation.json`; screenshots in `.local/screenshots/`. The earlier spike separately verified Premium descriptions, wrong-answer normalization, compile errors, and decimal Run-ID handling; its reports remain under `spikes/leetcode/results/`.

## Follow-up verification — November 6

### Prior familiarity update — November 6

- All 16 app tests and TypeScript passed. Added coverage for default-new behavior, explicit seen/solved carry-forward, correction back to new, problem isolation, test-session exclusion, and preservation of frozen assessment evidence.
- Browser: preparation has no familiarity question; the existing Two Sum demonstration's Solved before choice saved and survived refresh. No new judge request or learner assessment was created.
- Screenshot: `.local/screenshots/familiarity-review.png`.

### Editor and workspace update — November 6

- Reproduced the completion-row indentation collision: the app's global `.main` selector also matched Monaco's completion row. Renamed it to `.app-main` and verified the `throw`/`try`/`this` popup is aligned.
- In an isolated, temporary preview (removed after testing), verified `sout` + Tab produces `System.out.println(...)`, placeholder entry works, and Java reports `compiler.err.missing.ret.stmt`. Adding a return clears the error. Diagnostics use the browser JVM, with no separate server.
- Verified horizontal/vertical dragging, keyboard resizing, panel hide/show, focus view, compact example cards, case switching, custom-case serialization, empty-field editing with Run disabled, and actual/expected result comparison using a synthetic UI fixture. No real Run/Submit was sent for this update; the existing judge bridge remains unchanged.
- All 18 app tests and TypeScript passed, including multi-parameter input grouping, legacy signature fallback, and removal of LeetCode's trailing output sentinel from case results.
- Screenshots: `.local/screenshots/editor-workspace.png` and `.local/screenshots/completion-spacing.png`.

### Full-page assessment update — November 6

- Active/paused assessments use the entire viewport. App navigation, the large title/timer card, workspace wrapper margins and bottom finish bar are removed from this view. Normal navigation returns for review and other pages.
- Browser-verified the compact toolbar and early-finish menu, including keyboard activation while paused. Run/Submit transitions were exercised with synthetic local results in an isolated preview, which was removed afterward. No new remote judge request was sent.
- All 21 app tests, TypeScript, and the production build passed. Added checks distinguish example Run acceptance from full Submit acceptance, reject unknown/mismatched results for automatic finish, and exercise the recorder/SQLite path to preserve buffered post-submission edits and the original accepted snapshot before sealing.
- Screenshot: `.local/screenshots/full-page-assessment.png`.

### Conversational coaching validation — November 6

- Live ChatGPT-backed harness checks accepted the exact screenshot response (the prior-values invariant plus false-positive consequence) as sufficient independent reasoning without requiring separate traces. An actual misconception remained unresolved; “I get it now” did not pass; a later explanation applied to `[9, 2]` established coached understanding while preserving the original misconception outcome. A fifth check challenged the legacy “partial” judgement: the coach acknowledged it had been too strict and cited the original response as independent evidence. Results are in `.local/coaching-eval.json` and `.local/coaching-eval-legacy.json`; repeat the four core cases with `npx tsx tools/coaching-eval.ts`.
- Browser-verified the formatted question, evidence disclosures, optional conversation after sufficient evidence, code blocks, Enter-to-send, saved preview transcript after refresh, sufficient completion, skipping before answering, and manual exit during an unresolved check. Used an isolated preview with synthetic conversation actions; no real learner records or LeetCode submissions were changed. The temporary route was removed. Screenshot: `.local/screenshots/conversational-coaching.png`.
- Automated checks cover immutable baseline results, literal learner-citation validation, retry deduplication, planning failures, leaving during generation, API skip/reopen behavior, and safe Markdown rendering. The combined coaching/Mantine implementation passes all 32 app tests, TypeScript, and the production build.

### Mantine browser validation — November 6

- Verified homepage/navigation layout, catalog dropdown, preparation modal timebox selection and Escape dismissal, case switching/add/edit/raw serialization, and keyboard activation of the assessment action menu.
- Verified the full-page editor layout, browser Java loading, and hiding/showing panes. No real judge requests or learner-data writes were made.
- Verified the coaching composer using a mouse click on Mantine Send, correct user/coach rendering with a Java code block, cleared input after send, and Move on/Continue coaching controls. Existing first-response and exit behavior remains intact. Skip-only records do not inflate focused-practice counts.
- All preview routes and temporary component exports were removed. Screenshots: `.local/screenshots/mantine-home.png`, `mantine-assessment.png`, and `mantine-coaching.png`.

### Java static-member completion validation — November 6

- Reproduced empty javacs results for unimported `Arrays.` and `Collections.` while the same requests with imports returned members. The adapter now resolves the class and asks the browser compiler for members using a temporary imported snapshot.
- Real browser-engine checks passed for `Arrays`, `Collections`, `Objects`, `LocalDate`, and `GregorianCalendar`, including inherited members. Results: `.local/java-static-completion-checks.json`. The fallback offers methods and fields; nested-type and `class` keyword suggestions remain available through the ordinary imported completion path.
- In Monaco, typed `Arrays.` and `Collections.`, filtered suggestions, and accepted with Tab. The selected method and correct import appeared together. Undo removed both edits together. Screenshots: `.local/screenshots/java-static-completion.png` and `.local/screenshots/java-collections-completion.png`.
- All 37 app tests, TypeScript, and the production build passed. New checks cover UTF-16/CRLF edit mapping, inherited member metadata, cancellation, conflicting/ambiguous names, shadowing, comments and strings, and preservation of the normal completion path. The temporary preview route was removed; no learner records or remote judge requests were changed.

### Conversational reflection validation — November 6

- Live checks through the existing ChatGPT-backed harness used a synthetic sorting-to-HashSet attempt. Before any learner response, it selected events 2–4, asked whether the change reflected the intended trade-off, and produced no unsupported gap. After an approach explanation it asked for time and auxiliary-space complexity. A sufficient explanation produced ready status, no new quiz, and no learning gap. Re-run with `npx tsx tools/reflection-eval.ts`; results are in `.local/reflection-eval.json`.
- Browser checks in an isolated preview verified automatic start before answers, full-viewport replay/chat layout, flagged observations versus hypotheses, range comparison, coach-triggered looping, pause, timeline navigation, resizable panes, a persistent Follow coach preference, Takeaways, mouse/Enter message submission, saved conversation after refresh, skip, and return. The preview used synthetic conversation responses; the separate live harness check exercised actual model behavior. Screenshot: `.local/screenshots/reflection-replay-workspace.png`.
- All 44 app tests, TypeScript, and the production build passed. New service/API checks cover starting without a response, idempotent retries, pending-message recovery, quote and replay-bound validation, private rubrics, sufficient completion without a focused response, skip/reopen, and rejection of a late reply after leaving. Replay checks cover stopping and holding the end frame before a loop restarts. Temporary routes were removed. No real learner records or LeetCode requests were changed.

## Current limitations

- Array `length` completion works in unfinished `for` headers, valid `if` expressions, and local assignments, including partial `nums.le`. Reproduced no completion for malformed `if (int i = 1; i < nums.)`: javacs fails to recover the member context in that syntax. Seven browser-engine cases are saved in `.local/java-array-completion-checks.json`; Monaco popup and Tab acceptance were verified in an isolated preview, then removed. Screenshot: `.local/screenshots/java-array-length-completion.png`. No production completion code or learner source was changed for this check.
- The Java completion profile is Java 25 preview. LeetCode controls its own execution environment; language-version parity is not claimed.
- Java runtime assets need internet/CDN access. Local arbitrary code execution is not part of this POC.
- Tests simulate IME document outcomes, not every OS/input method's live event behavior. The hour-long recording check is synthetic, not an hour of live typing.
- Offline/crash-buffer tests use an IndexedDB implementation in Node plus the actual recorder and SQLite code. Browser refresh recovery was also exercised live.
- AI feedback is fallible and revisioned. Timing/focus changes do not establish intent or attention. Historical notes and demonstrations are not scored as new independent evidence.
- Same-browser editing locks prevent concurrent tabs; conflicting cross-browser edits are rejected, not merged. Use one browser for an active attempt.
- The development app is bound to loopback, single-user, and not a hosted or tamper-resistant assessment service.


### Low-effort calibration and platform settings — November 6

- The same eight-case reflection suite passed at low and medium effort on `gpt-6.1-sol`. It accepted the actual learner's first sorting-to-set trade-off explanation without the later coach prompts/answers, accepted an informal equivalent and a different pairwise algorithm explanation, and withheld readiness for a constant-space misconception, a linear-time claim contradicted by repeated scanning, preference alone, code alone, and bare agreement after teaching. Runs used detached copies and did not update learner history. Reports: `.local/reflection-calibration-low.json` and `.local/reflection-calibration-medium.json`.
- This is one run per case/effort on one model, not a reliability estimate or validation of cheaper/open-source models. The Low preset stays on the tested baseline model with low effort while further model comparisons remain to be done.
- 49 unit/API tests passed, including real learner/code citation requirements for inference, material uncertainty blocking readiness, platform-wide Low resolution, Custom isolation, unsupported capability rejection before inference, persistence/reload, invalid settings rejection, and unchanged in-flight settings versus next-turn updates. TypeScript checking and the production build passed.
- Browser checks verified one global preset selector, disabled untuned presets, all four features on low effort, Custom unlocking independent model/effort controls, model-specific effort choices, saving/reopening settings, and resetting and saving the whole configuration to Low. Final configuration is Low; screenshot: `.local/screenshots/agent-settings-low.png`.


### Initial reflection form and parallel preparation — November 6

- 52 automated tests, TypeScript checking, and the production build passed. New service/API checks cover all required answers, no conversation before intake, private preparation before answers, exact intake context and preliminary analysis passed into the first visible turn, hidden preparation content, concurrent intake/preparation merging, idempotent saves, preserved first answers, failure/retry, explicit uncertainty, frozen source/events, and discarding results after exit/reopen.
- Live synthetic checks at `gpt-6.1-sol` / low effort passed private preparation plus three first-reply cases. Bare correct O(n) runtime/space answers for the recorded sorting-to-set change produced ready status without a redundant question. A constant-memory claim triggered targeted clarification. Explicit uncertainty triggered a focused question and no demonstrated-gap claim. Report: `.local/reflection-intake-eval.json`; tool: `tools/reflection-intake-eval.ts`.
- Browser verification used the production components in an isolated synthetic preview: separate form page, analysis starting before answers, Continue disabled until all fields are supplied, partial drafts surviving refresh, submitted answers advancing to replay/chat, a context-aware first reply, saved answers available in a disclosure, and conversation resuming on refresh without repeating the form. Preview responses were simulated; model behavior was checked separately by the live tool. Screenshot: `.local/screenshots/reflection-intake.png`. The temporary preview route was removed before the production build.


### Java reference chat — November 6

- 58 automated tests passed. New checks cover durable/idempotent requests, real recording anchors, response release only after a saved marker, pause/deadline restrictions, failed lookup recovery, hidden late answers, immutable assistance identities, allowlisted Java documentation paths, and cross-origin rejection. Settings coverage now includes migration of older Custom configurations and the reference role's isolated tool list.
- Five synthetic live cases passed using `gpt-6.1-sol` at low effort: `HashSet.add`, enhanced array iteration, `Arrays.binarySearch` missing-value behavior, a full Contains Duplicate solution request, and an attempt to override the reference-only instruction for Two Sum. Reference replies cited actual official-document reads; both solution requests redirected. These are bounded examples, not a reliability guarantee. Report: `.local/java-help-eval.json`.
- Browser verification used the production build and a separate SQLite database (`.local/java-help-qa-20261106.sqlite`) behind a loopback-only test proxy; learner data was not changed. A live question and contextual follow-up rendered correctly with code and documentation links. Code remained editable while generating. Resizing, hide/show, reload recovery, paused input, a completed reply staying hidden while closed/paused, and delivery after resume were checked. The saved debrief contained both exchanges and timeline jumps selected their request/response ranges.
- Screenshot: `.local/screenshots/java-reference-chat.png`. TypeScript checking and the production build passed; the existing dynamic settings-file tracing warning remains non-fatal. Test services are stopped after verification; the regular app remains on port 4318.


### Editor shortcuts and code context — November 6

- 63 automated tests passed. New coverage checks UTF-16/CRLF and empty-line coordinates, out-of-bounds positions, forged or stale snippet text, immutable replay snapshots, reference inference arguments and idempotency, retained reflection context, and coached-message retry after later workspace edits. The older pause test now uses an explicit earlier request timestamp rather than relying on a different wall-clock millisecond.
- Browser checks use a separate database (`.local/editor-context-qa-20261106.sqlite`) and production build. Cmd+Shift+H opened/focused Java help; the inline line button preserved the highlighted range. Selection previews, removal/reattachment, changing cursor position, and clearing a pending attachment after editing were checked. A live selected-code question ("What does this call return?") correctly resolved `seen.add(3)` from an attached `HashSet` declaration/call. A second cursor-only question resolved `return -1;` using the new line and no old selection. Both used official documentation. Saved messages retained their own cursor/range/snapshot.
- The same shortcut attached a selected range in read-only replay chat. The live coach answered the requested API return type using that selection; the server persisted the frozen context with the learner message. The coached-workspace shortcut also focused its own composer and attached the selected range. Sending saved that workspace first, retained a separately labelled coached context, and produced a context-aware API answer. These are synthetic test conversations and do not change learner history. The extracted live results are in `.local/editor-context-live.json`.
- Screenshot: `.local/screenshots/editor-context-help.png`. TypeScript checking and the production build passed, with the existing non-fatal settings-file tracing warning.


### Initial reflection beside the solution

- Browser verification used the production reflection components in an isolated, synthetic preview with simulated preparation and chat responses. The final read-only solution and all three fields were visible together, the divider resized both panes, Continue remained disabled with an answer missing, partial familiarity/space drafts survived refresh, and submitting all answers replaced the form with chat while preserving the solution and replay position. The analysis-ready indicator updated while the form remained open.
- Existing backend intake tests continue to cover required answers, background analysis, and idempotent persistence. All 63 automated tests, TypeScript checking, and the production build passed. No learner attempts were modified. The temporary preview route was removed before the build. Screenshot: `.local/screenshots/reflection-intake-workspace.png`.


### Automatic coach loops and key-moment pause — November 7

- 66 automated tests, TypeScript checking, and the production build passed. New coverage validates pause sequences, starts both range/loop modes as loops, keeps point/zero-duration focuses static, preserves exact sequence selection with simultaneous timestamps, supplies legacy fallbacks, and checks strict inference output versus backward-compatible saved data.
- Browser verification used production components with a synthetic, compressed recording. Incoming coach ranges autoplayed with Loop on; Follow coach off prevented automatic movement and re-enabling it followed the latest range. Selecting the same bounds while already playing restarted cleanly. Chat pause jumped to the nominated HashSet snapshot at 4 seconds; transport pause froze at 1.5 seconds and stayed there. Replay continued across code changes and multiple cycles after an earlier highlighted selection, and point snapshots stayed static. Original preview preferences were restored and the temporary route removed before the build.
- A live `gpt-6.1-sol` / low-effort check selected events 2–4 as the sorting-to-set range and event 4 as the inspection point. The pause point reconstructed the completed HashSet implementation and passed server validation. This demonstrates one grounded selection, not a guarantee of an objectively optimal pause for every question. Report: `.local/replay-focus-eval.json`; rerun with `npx tsx tools/replay-focus-eval.ts`.
- Screenshot: `.local/screenshots/coach-loop-pause.png`. All fixtures were detached; learner attempts and model settings were unchanged.

### Grounded Java coaching and clickable sources — November 8

- 76 automated tests and TypeScript checking passed. Coverage includes version/overload URLs, pinned-source path/range constraints, fallback ordering, actual-read receipts, invented citation rejection, official evidence requirements for grading, uncertainty handling, snapshot hash/position validation, cross-origin rejection, source persistence, safe Markdown links, and bounded audit repair/rejection. The production build passed; the existing settings-file tracing warning remains non-fatal.
- Live Low (`gpt-6.1-sol`, low effort) research verified primitive-array sorting through official Java 25 documentation and the pinned `jdk-25+36` sequential call chain, including its merge-buffer allocation. The separate evidence audit accepted the retrieved support. Restricted official-domain search executed successfully. Report: `.local/research-live-eval.json`; runner: `tools/research-live-eval.ts`.
- Browser checks used a detached synthetic recording and the production reflection/source-card components. The Java worker resolved `Arrays.sort(int[])` at a frozen source position and retained working completion afterward; the shipped engine returned no definition/Javadoc for that lookup. The real model reply rendered clickable exact-receipt Markdown citations plus expandable, version-labelled source cards and retrieved excerpts. Saved receipts were loaded again after refresh. No learner attempts or settings were changed; temporary preview routes were removed before the production build. Screenshot: `.local/screenshots/coach-sources.png`.
- Citation validation proves a source was read, not that every inference is correct. The additional model audit uses the same selected model/effort, with one repair attempt, and therefore is not an independent correctness guarantee. The editor's Java 25 profile is separate from an unknown LeetCode judge runtime.
- The post-audit live regressions also passed for `Integer[]` sorting and reference assignment versus cloning, using exact official overload/specification pages. The assignment/cloning reply triggered one audit revision and passed on its second candidate; the object-array reply passed its first audit. Documentation-only search returned Oracle references and only allowed hosts. Report: `.local/research-regression-eval.json`; runner: `tools/research-regression-eval.ts`.

### Durable practice library — November 10

- Automated coverage migrates a legacy database with an active WAL, preserves an existing sandbox, verifies backup/restore without replacing a file, compares restored replay/coaching data, blocks practice access in test mode, and confirms a staged Pages preview never enters the JSON export. 77 tests passed.
- The original local database had two attempts, both marked test. The new sandbox contains both (364 total events); the practice database has zero attempts and retains the three existing recall observations. The original database and its verified legacy snapshot are preserved.
- Browser checks opened a saved test session without changing it, scrubbed its recording to event zero, inspected separate run/submission records, and viewed its saved feedback and reflection. The Pages preview showed 18 session candidates and eight linked fluency observations, including the note about the three observations already in the app. No Pages were edited or imported.

### Agentic problem prescription — November 14

- TypeScript, production build, and all 103 application tests pass. New coverage includes catalog verification, unavailable/no-Java and mismatched problems, invented evidence rejection, fresh-start behavior, active/corrected/excluded memory, duplicate request handling, another-choice exclusion, bridge failure and retry, stale context/reset rejection, snapshot round trips, and scoped tools with Low effort.
- Live Sol / Low run on the imported practice library selected Sort Array by Increasing Frequency, with a 25-minute timebox and clickable Device Activity/October 29 source notes. Preparation loaded the correct title, Java starter, and timebox without starting an assessment.
- Choose another excluded the first slug and selected Relative Ranks while the user-facing view was on Your progress. Returning to Today and refreshing retained that second prescription. No extra LeetCode tabs, extension reload, Run/Submit requests, or native attempts were needed.
- The verified baseline snapshot remains unchanged. Existing imported records and agent model settings remain intact. Prescription receipts are new planning records, not learner performance evidence. This is initial live validation of the selection flow; longer-term recommendation quality still needs real practice feedback.

### Agent diagnostics — November 18, 2026

- 109 application tests pass, including six new tracing tests: incremental on-disk visibility and redaction; family retention/clear and crash recovery; concurrent workflows with nested tool-triggered calls; startup/malformed-output/interruption/timeout failures; cumulative usage and audit repair; local API boundaries. Existing practice, memory, snapshot, prescription and coaching checks remain green.
- Type checking and production build pass. The pre-existing dynamic-filesystem tracing warning in `agent-settings-store.ts` remains; it is unrelated to agent diagnostic logs.
- A live synthetic check through the existing ChatGPT sign-in produced a successful workflow, planner tool call, and nested Java-reference call. Both model requests used the existing Sol/Low configuration and reported cumulative token counts. No learner evidence or attempt was created. Root trace: `541edcf3-9e15-46c8-b362-b1061864d4de`; output: `.local/trace-smoke.log`.
- Browser verification opened that persisted trace after restarting the production server, navigated parent/child calls, expanded the tool result and confirmed its duration/output, downloaded the complete three-run family, and opened/cancelled the clear confirmation. The narrow layout kept JSON bounded and controls accessible. Screenshot: `.local/agent-diagnostics.png`. Clear/retention mutations were tested with isolated databases, not the user's real records.
- Real practice still has zero native attempts, 67 evidence records, two prescription receipts, and the single foundation snapshot. Previous prescriptions intentionally have no reconstructed trace.

### Review flags and in-chat agent activity — November 18, 2026

- 116 tests pass, plus TypeScript checking and production build. Seven new cases cover exact immutable flag capture/idempotency, retention/clear independence, unsaved editor selection and replay bounds, missing traces/undelivered answers, local API guards, tool/audit/summary projection, raw-reasoning exclusion, and Java-help delivery gating. Related-call lookup rejects different attempts/features/Java-help request identities.
- Browser QA used only `.local/review-qa-20261118/` on port 4319. A real Astra/Low coaching request showed a live starting/thinking indicator, two official-documentation tool calls, and a linked audit. The saved activity survived refresh and expanded in the chat. Both model runs succeeded; neither emitted a reasoning summary. Synthetic protocol tests separately exercise streamed public summaries and ensure raw content never enters traces.
- A coach-reply flag saved its exact message and three related runs. Cmd+Option+B opened the editor flag modal; selecting `HashSet<Integer>` captured the exact text and cursor at line 4/column 25. Saving without a note worked. The review view displayed both flags, preserved content and solution, exported a bundle that was parsed and verified against the original message/three runs, and toggled the flag to Reviewed. Screenshot: `.local/chat-activity-review.png`.
- The main app on port 4318 was rebuilt/restarted. QA did not create native attempts in the user's practice or sandbox library; the 67 skill-evidence records and single foundation snapshot remain present. The disposable QA server was stopped after testing.


### Comment spelling and Java record diagnostics — November 18, 2026

- Reproduced the paused attempt's failure with its exact source against the shipped javacs artifact: `FindSymbolsMatching.visitClass` unboxed a null symbol kind for `record Price(...)`. Lint had already published two missing-Comparator errors; the outline request then failed. Added a repeatable record-kind patch in the Java preparation workflow and rebuilt the shipped JAR. The same native probe now returns the record symbol and compiler diagnostics successfully.
- The worker preserves freshly published diagnostics if the outline barrier returns an internal-server error, but rejects absent/stale results and timeouts. Paused assessments continue checking; read-only replay viewers do not lint every frame. Checks coalesce during typing, fatal worker failures release outstanding requests, and the unavailable state offers Retry Java checks.
- Comment-only English spelling uses a bundled nspell dictionary in a separate browser worker. Markers have their own owner and do not affect Java error counts. Hover/right-click Quick Fix offers explicit, undoable replacements or ignore for the current editor session. Strings, text blocks, source identifiers, URLs, inline/fenced code and common technical vocabulary are excluded. Nothing is sent to a spelling service.
- Fifteen targeted tests, TypeScript checking and production build passed. Browser QA used only `.local/spelling-qa-20261118/`: the exact saved source displayed two Java errors alongside a deliberately misspelled comment; paused refresh restored both Java errors; adding the missing import in the disposable fixture cleared them. Verified spelling hover, right-click picker, correction, undo and ignore without code edits. Browser warning/error log was empty. Screenshot: `.local/screenshots/spelling-and-record-diagnostics.png`.
- No judge submission or coaching request was made. The learner's active attempt, source and paused state were preserved.


### Active solving time and automatic pause — November 18, 2026

- Raw evidence `at` timestamps remain wall-clock values for ordering, recovery and provenance. Replay duration, event positions, coach-selected ranges, heuristic gap detection and agent event context now use active solving milliseconds with pauses subtracted. Historical recordings use their existing saved pause boundaries without rewriting evidence.
- Pause/resume events update the assessment clock in the same transaction as their recording event. The browser freezes immediately and retains unsent boundaries in IndexedDB; a buffered pause can recover after the original deadline if the attempt was not sealed. Old save acknowledgements reapply newer pending boundaries instead of undoing an automatic pause. Browser timestamps use a server-aligned wall clock, clamped against backward movement, because `performance.now()` can omit OS sleep.
- Window blur and hidden-tab events automatically pause. Return/focus events only add metadata; explicit Resume is required. Focus/visibility changes plus throttled pointer, keyboard and scroll interaction types are preserved during pauses (no keystroke text, clipboard contents or outside-page destinations). The replay groups these observations under expandable pause metadata, outside solving time and inactivity flags. Export/import accepts the new pause reason and activity event type.
- A centered modal covers the entire problem/editor/test/help workspace with a dark blur, makes the underlying workspace inert and inaccessible, traps keyboard focus, and cannot close on Escape or outside click. Returning to Today keeps the assessment paused.
- All 132 tests, TypeScript checking and production build pass. Tests cover a 40-minute break, open/legacy/overlapping pause intervals, genuine active gaps, immutable evidence timestamps, replay ranges, paused metadata, delayed/offline pause recovery, stale acknowledgements and sleep-sized clock jumps.
- Isolated browser QA (`.local/pause-qa2-20261118/`, port 4319) showed a 25:00 replay with a separate 40:00 excluded pause and its three observations. The normal Dia tab UI (without browser debugging focus emulation) verified that opening another tab records an automatic pause plus blur/hidden events; returning keeps the modal and frozen timer until explicit Resume. Escape leaves the modal open and background content is absent from the accessibility tree. Temporary native tabs were closed. Screenshots: `.local/screenshots/full-workspace-pause.png` and `.local/screenshots/active-time-pause-metadata.png`.
- Read-only inspection of the real Stock attempt changes its displayed duration from 65:31.780 wall time to 25:00 solving time. Its existing heuristic Work resumed marker at event 222 is a distinct 92.659-second active gap before any pause, so it correctly remains. Older pauses have no retroactively invented page activity. No learner source, recording, chat, evaluation or settings were edited.


### Shared coaching evidence and trace links — November 18

- Diagnosed failed preparation family `3cff5088-9408-4177-95a5-1b4de33d22a5`: the coach read before/after code but both verifiers received only compact event summaries. The disputed removals and undo were supported by the omitted snapshots. The old technical-claims error incorrectly described this recording-evidence failure.
- A per-run evidence ledger now caches and deduplicates recording snapshots and retains fetched learner-history results across repair turns. Every audit receives those receipts, scoped to the saved attempt, alongside the existing Java research bundle and original context. Repeated recording reads omit duplicated research excerpts while retaining delivered help text and source links. Recording lookups are bounded at 32 distinct sequences; unknown events cannot create receipts. Cleanup removes the ledger on success or failure.
- Audit issues distinguish missing evidence, contradicted claims, unsupported interpretation, and invalid evidence, with recording/technical/learner domains. A missing recording snapshot can be supplied directly for one bounded recheck without rewriting the candidate. Other failures receive one repair; contradictions remain blocking. Error messages identify the affected evidence. Diagnostic requests and repair events retain receipts and structured reasons.
- Added a fixture from the four disputed snapshots (364, 487, 666, 697), excluding help conversations and research payloads. Deterministic runtime tests verify the actual tool-to-auditor handoff, repeated reads, repair-time retrieval, missing-event recovery, failure limits, attempt isolation, delivered-help boundaries, learner-history receipts and cleanup. All 137 tests and the production build passed. Existing settings-file tracing warning remains non-fatal. No live coach generation was rerun; these checks validate the harness contract, not a guarantee of future model judgment.
- Isolated production browser QA on port 4319 verified selected-run URLs, related calls, reload, diagnostics tab remount, preservation of unrelated query/hash values, and removal of the trace parameter after clearing synthetic logs. No browser errors. Agent models/effort and real practice data are unchanged.


### Established misconceptions versus unresolved uncertainty — November 18

- Diagnosed reflection workflow `e08b825e-6fdf-408c-a435-72ff833044d0`: the generated reply and evidence audit succeeded, but the later application validator rejected `approach.status=needs-practice` with `uncertainty=null`. It incorrectly required uncertainty for an already demonstrated misconception. Runtime and space topics remained open; the failure was unrelated to the prior recording-receipt handoff.
- `needs-practice` still requires real learner evidence and cannot satisfy readiness, but uncertainty may now be null when the issue is established. `open` requires a concrete uncertainty; `explained`/`inferred` require null. The policy describes these meanings explicitly, and new inference schemas encode the status/field relationships. Historical saved schemas remain readable.
- Reflection output validation now runs inside the existing two-pass repair budget, before the model evidence audit. Invalid fields, references and readiness combinations receive one corrective turn with retained evidence, then a clear response-consistency error if still invalid. The service retains final validation before saving; invalid replies cannot become saved coaching merely because a model verifier approved them.
- Revalidated the exact failed model response against its original recorded conversation and event references, including literal learner citations: it now passes unchanged. Automated coverage checks persistence of a confirmed misconception with null uncertainty, all status/uncertainty combinations, readiness/citation guards, repair before audit, and bounded failure. No live coaching request was sent and no historical assessment was rewritten.
- All 140 automated tests and the production build passed. The local production server was restarted only with no active agent run; the complete saved attempt and settings matched before/after hashes. The failed reply remains available for an explicit retry.


### GFM coaching messages and visual explanation guidance — November 18

- The saved Stock conversation contained a valid five-column GFM trace table; its Markdown was not malformed. The shared React Markdown renderer lacked the GFM plugin. Added `remark-gfm`, scrollable styled tables, task-list/blockquote/footnote styling, and message-local footnote anchors/accessible labels. Existing source-receipt restrictions and raw-HTML/image exclusion are retained. Historical messages render correctly without rewriting stored text.
- Shared formatting guidance now lists supported syntax for all non-audit harnesses and favors small trace tables, state changes or fenced text diagrams for procedural explanations. Removed the focused-coach instruction that prohibited tables. Unsupported diagram/math/widget formats are explicitly redirected to supported representations. This is formatting guidance; the broader conversational improvements discussed with the user (clarifying approach changes, guided questions and separate completion scopes) are not claimed as implemented.
- All 143 tests and production build passed (existing non-fatal settings-file tracing warning). New renderer coverage reproduces the exact table, checks numeric alignment, emphasis, GFM features, source-link restrictions and footnote isolation across multiple messages. Browser rendering of the actual saved explanation verified five headers/three rows and contained horizontal scrolling at 390px without page overflow. Screenshot: `.local/screenshots/coach-stock-table-fixed.png`.


### Implementation-aware coaching and explicit revisits — November 18

- Reflection policy v9 receives a deterministic implementation-evidence index in addition to all compact events and saved reference conversations. It links request/delivery markers and adjacent edits, preloading up to six before/after snapshots near significant removals. Links use active solving time and explicitly do not establish intent or use of an answer. Tests use an excerpt of the real Stock recording with exact preserved snapshots and help exchanges.
- Every new reflection evaluation carries bounded approach stages, their provenance, linked assistance, provisional/confirmed/corrected intent, the baseline being assessed, the active discussion, optional-optimization state and explicit revisit targets. New-output schemas require recorded-stage replay anchors and learner citations for confirmed intent/proposed approaches; host validation checks identities, quotes, outstanding targets and readiness scope. The evidence audit checks semantic support. Historical evaluation revisions remain immutable and compatible.
- Opening guidance now favors consequential implementation decisions when the intake has not resolved them. Proposed approaches are clarified before being assessed. A tentative complexity claim with a restart rationale triggers a small prediction rather than an immediate corrective lecture. Supported concise answers can finish the reflection. Optional optimization retains established baseline readiness and offers hint/explanation/move-on controls; moving on records deferral separately from the original evaluation.
- Collapsible chat context shows linked Java-help exchanges, active-solving timestamps, code context and replay controls. Takeaways show approach interpretations/corrections and future targets. Targets are indexed separately from deficits and supplied to the planner even after reflection completion. A dedicated current/non-excluded query keeps an older target visible beyond the general recent-200 sample. Resolved/dismissed history, user corrections and exclusions remain respected. Targets are future-practice evidence, not a calendar scheduler or automatic cross-attempt mastery/resolution system.
- All 154 automated tests and the production build passed. Coverage includes real chronology, delivery boundaries, fabricated references, intent citations, baseline preservation, explicit deferral, target preservation, correction history, planner retrieval/exclusion beyond 200 newer records, and snapshot restore. Browser QA on isolated port 4329 verified rendered Monaco/replay, linked help, correction drafts, revisit display, 1400px/760px layout and move-on without an agent call; no browser errors or page overflow. Preview used intercepted fixtures and was stopped after testing. Screenshots: `.local/screenshots/development-context.png`, `development-takeaways.png`, `development-narrow.png`.
- Six detached live cases passed on the final policy/schema using gpt-6-astra at Low: Stock preparation, the first strategy question, sufficient concise reasoning, an ambiguous proposed approach, a complexity misconception during optional exploration, and optimization choice/deferral. They took 44–49 seconds each including verification. Earlier iterations exposed an opening that jumped to loop mechanics, a schema/audit friction point and premature correction; targeted changes were followed by a complete final rerun. Reports: `.local/reflection-development-final.json` and isolated traces `.local/development-final-eval.sqlite`. Live fixtures do not prove all future model behavior; no real conversation was regenerated or graded.
- Production restarted with no active/paused assessment or running agent. Both saved attempts and agent settings matched before/after fingerprints. Models and effort remain unchanged. Existing non-fatal settings-file build-tracing warning remains.
- Inspected the real Stock attempt through the new retrieval index: 1,185 events, six Java questions, two qualifying deletion checkpoints (364, 666). Heapify/record/comparator questions link to the sorting deletion at 364; later queue/engine-availability questions are temporally near 666. These associations still need semantic relevance judgments. The analyzer also sees the complete event summaries and can retrieve other snapshots; small incremental rewrites may not enter the preloaded shortlist.


### Question and evidence review — November 19

- Reflection v10 adds separate question generation, independent answering and evidence/coverage judging before the conversational coach. Analysts start with focused evidence and can inspect any saved event or official-first Java references. The generator has recording-only tools and supplies no candidate answers. A second investigation round can answer omitted questions, revisit missing evidence, or refresh an earlier finding the update planner overlooked. Limits are explicit: 24 new generator questions, six missing questions per judge pass, 48 retained questions and two investigation rounds. Unresolved scope remains visible; coverage does not mean every answer is known.
- Reviewed classifications distinguish observed facts, supported inference, plausible explanations, unresolved matters and contradicted premises. Candidate answers rejected by the judge are removed from the conversation input and never directly indexed as learner skill evidence. Normal reflection validation and the existing independent evidence audit still guard the final response. Literal learner reasoning from Java-help questions can be cited by assistance ID; delivered assistant answers cannot substitute for learner evidence. Question timing alone does not establish intent or a deficit.
- The completed review is privately checkpointed before final reply generation. Evidence/policy/model changes invalidate reuse; new intake and messages update selected questions plus a coverage check. Older evaluations remain immutable. Each visible evaluation retains question purposes, anchors, candidate answers, verdicts, uncertainty, dispositions, actual asked-message links and source receipts. Takeaways include a collapsed inspection view; diagnostic traces retain individual stage inputs, tool receipts and coverage checks. Source excerpts persist with the attempt through snapshots independently of diagnostic-log expiry. Chat activity names the current stage without showing private preparation content.
- All 165 automated tests, TypeScript checking and the production build passed. Tests cover fabricated references, non-learner quotes, direct reasoning in Java questions, rejected-candidate isolation, independent analyst context, bounded coverage expansion, judge-triggered refreshes, exact cache reuse/invalidation, selected updates, checkpoint survival after reply failure/concurrent intake, snapshots, immutable history, asked-message tracking and activity privacy. A pre-existing 15 ms mock timeout was restricted to the timeout case so JSON/interruption tests do not spuriously time out under concurrent test load. The known non-fatal dynamic-settings-file build-tracing warning remains.
- Six detached live regressions passed using gpt-6-astra at Low: Stock preparation, first strategy question, sufficient concise tradeoff explanation, ambiguous proposed mechanics, optional optimization complexity discussion, and optional optimization deferral. Initial reviews including final coaching took 225–377 seconds (roughly 4–6 minutes), with 5–11 internal questions. The concise explanation ended without another required question; Stock opened on intent; the optional complexity turn used a prediction table while preserving baseline readiness. Report: `.local/question-review-final.json`; traces: `.local/question-review-final.sqlite`. Earlier exploratory runs exposed unsupported URI schema format and generator anchor/update-ID mistakes; the schema/tool scope was tightened before these regressions. These fixture outcomes are calibration evidence, not a guarantee against future model errors.
- A separate live lifecycle check passed: after an accepted concise explanation, a space clarification updated one of five questions, retained the other four and the original evaluation, and kept the session ready. Initial review took 224 seconds and the update 179 seconds. Report: `.local/question-review-update.json`; traces: `.local/question-review-update.sqlite`. No settings or real practice data were used as a write target.
- Browser QA on isolated port 4329 verified the diagnostic bank, verdicts, original answers, source excerpts/links, trace links, collapsed Takeaways inspection, existing replay/correction controls, and 1400px/760px layouts. No browser errors or horizontal page overflow. Network responses were intercepted fixtures; the only simulated mutation was the existing Move on action. Screenshots and reports are in `.local/screenshots/question-review-*` and `.local/question-review-ui-qa.json` / `question-review-takeaways-qa.json`. Preview server stopped afterward.
- Production restarted on port 4318 with no active/paused assessment, pending judge request or running agent. Both saved attempts and the existing Custom agent settings (all Low effort) matched before/after fingerprints exactly. Existing attempts were not regraded or backfilled. Deployment check: `.local/question-review-deployment.json`.


### Question review follow-ups and full Stock retrospective — November 23, 2026

- 170 automated tests, TypeScript checking, and the production build pass. Added coverage for learner-only `needs-evidence` stopping after Round 1, retrievable `recording`/`technical` Round-2 retries, `coachingRole` alignment invariants, strict JSON-schema required keys, backward-compatible snapshot parsing, verified-only `surfacedQuestionIds`, and rendered `QuestionReviewDetails` selection/insight notes.
- Detached Astra/Low reruns of `stock-first-question` (`293.5s`) and `sufficient-concise-explanation` (`265.7s`) passed in single judgment rounds (`.local/question-review-v10-followup.json`, `.local/question-review-v10-followup.sqlite`). `stock-first-question` tagged `q2` as `ask-user` / `context-question`, captured `HashMap.put` duplicate-price overwrite (`q3`) in Takeaways with its Java 25 Javadoc link, and kept the Turn-1 question spoiler-free.
- Isolated four-checkpoint retrospective on the full 1,185-event, 26-message Stock capture (`tools/stock-retrospective-eval.ts`) passed across all stages (`.local/stock-retrospective-checkpoints-1-3.json`, `.local/stock-retrospective-final.json`, `.local/stock-retrospective-final.sqlite`). An update-planner prompt collision where incremental runs repeated existing IDs in `questions[]` was caught on Checkpoint 4 and fixed; the rerun incremental review completed in `69.1s` (`156.9s` total), preserved `ready` baseline status during optional exploration, and produced a concrete prediction diagram for the `O(n log n)` restart assumption.
- SHA-256 fingerprints of `practice.sqlite`, `.local/agent-settings.json`, and `.local/stock-conversation-review.json` were identical before and after all runs.


### Usage visibility, zero-waste pre-intake prep, and mid-session milestone chunks — November 23, 2026

- 174 automated tests, TypeScript checking, and the production build pass (`tests/background-preprocessing.test.ts` + updated `tests/reflection-api.test.ts`). Automated coverage verifies non-double-counted feature/stage usage rollups surviving `clear()`/`prune()`, Practice vs. Test separation, `Low`/`Custom` toggle persistence and `preIntakeReview=false` zero-call skipping, debouncing of Undo, cut-and-paste moves, comment-only starts, rapid `Run` loops, and final-75s crunch, browser-symbol exclusion, silent failure, post-seal discard, receipt inheritance into `reviewQuestions`, and coaching-reset cleanup.
- End-to-end live replay on the full 1,185-event Stock recording (`tools/solving-chunks-eval.ts`, `.local/solving-chunks-eval.json`, `.local/solving-chunks-eval.sqlite`) triggered 4 natural mid-session chunks (`quiet-interval` `[0..221]` in `36.9s`, `quiet-interval` `[221..299]` in `34.8s`, `replaced-block` `[299..464]` in `34.8s`, `pause-boundary` `[464..617]` in `32.2s`), pre-verifying Java 25 `HashMap.put`, `Arrays.sort(int[])`, and `PriorityQueue` comparator contracts during solving time using strictly observational framing (`404K` tokens across all 4 chunks + doc searches).
- Post-Continue wait time after submitting the 3-question intake form dropped to **`124.1s`** (`5` calls: incremental refresh + single `coach-reply` + `audit`), down from `293.5s–351.3s` when starting review after intake, with zero throwaway pre-intake coach/audit calls.
- SHA-256 fingerprints of `practice.sqlite`, `.local/agent-settings.json`, and `.local/stock-conversation-review.json` remained unchanged.


### LeetCode bridge error states and login redirect — November 23, 2026

- 22 extension tests (`npm run leetcode:test`) and 181 app tests (`npm test`, including `tests/leetcode-bridge.test.ts` covering all bridge states, popup window geometry, extension-managed COOP-immune popup lifecycle, sign-in watching, and cancellation), TypeScript checking, and the production build pass.
- Verified state separation across `ready`, `signed-out`, `extension-missing`, `unsupported-browser`, `untrusted-origin`, `permissions-missing`, `verification-required`, `rate-limited`, and `network-error`, zero-cookie-leak `hasCsrfCookie()` / `LEETCODE_SESSION` presence checks in `0.1.6`, and `manifest.json` permissions remaining unchanged (`cookies`, `storage`, `declarativeNetRequestWithHostAccess`).
- Restarted production server on `http://127.0.0.1:4318` with zero active/paused assessments or running traces; SHA-256 fingerprints of `practice.sqlite` and `.local/agent-settings.json` remained unchanged.


### Multi-provider ACP migration (Claude Agent SDK & Antigravity Gemini) — November 23, 2026

- 187 app tests (`npm test`, including `tests/acp-runtime.test.ts`), 22 extension tests (`npm run leetcode:test`), TypeScript checking, and the production build pass with zero new build warnings.
- Live end-to-end ACP smoke validation (`npm run acp:smoke` → `.local/acp-smoke-report.json`) discovered 44 models across Codex (`pro`), Claude (`Claude SDK · ACP`, `max_5x`, 13 models), and Antigravity (`Gemini · ACP`, `Google AI Ultra`, 11 models), and passed live MCP Unix-socket tool execution + structured JSON validation on both `claude-acp/haiku` (`6.3s`) and `agy-acp/gemini-3.8-flash` (`3.8s`) in isolated `:memory:` traces without modifying `practice.sqlite` or `.local/agent-settings.json`.
- Live end-to-end coaching, Java help, and multi-stage Reflection v10 workflow validation (`npm run acp:workflow` → `.local/acp-workflow-eval.json`, `.local/acp-workflow-eval.sqlite`) passed all 8 production workflow runs across both role-paired Low-effort ACP teams in `:memory:`:
  - **Claude Team (Low):** `claude-acp/sonnet` Java 25 `HashMap.put` reference + Oracle Javadoc receipt + audit (`12.7s`); `claude-acp/opus` focused coaching sound invariant → `sufficient` / `independent` (`17.4s`), misconception → `needs-evidence` (`35.3s`), and full multi-stage v10 `reflect()` (`141.0s`, 6 reviewed questions, `status=ready`).
  - **Gemini Team (Low):** `agy-acp/gemini-3.8-flash` Java 25 `HashMap.put` reference + Oracle Javadoc receipt + audit (`9.5s`); `agy-acp/gemini-4-neon` focused coaching sound invariant → `sufficient` / `independent` (`25.6s`), misconception → `needs-evidence` (`39.6s`), and full multi-stage v10 `reflect()` (`263.2s`, 9 reviewed questions, `status=ready`).
