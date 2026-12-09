import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MantineProvider } from "@mantine/core";
import { ConfirmButton, EmptyState, StatTile } from "../components/ui";
import {
  EditorSurface,
  FileExplorer,
  TerminalPane,
  WorkbenchToolbar,
} from "../components/workbench";
import { ChatComposer, PromptbookPanel } from "../components/chat";
import type { EditorChatBinding } from "../components/use-editor-chat";
import ProblemPrescription from "../components/problem-prescription";
import CoachText from "../components/coach-text";
import QuestionReviewDetails from "../components/question-review-details";
import { computeMovedPath, parentFolderPath } from "../lib/file-tree";
import { prescriptionPolicyFor } from "../lib/prescription";
import type { ResearchSource } from "../lib/research-types";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MantineProvider, null, node));
}

const mockEditorBinding: EditorChatBinding = {
  current: undefined,
  selection: undefined,
  onChange: () => {},
  attach: () => {},
  clear: () => {},
  requestHelp: () => {},
  focusRequest: 0,
  context: () => ({
    file: "Solution.java",
    cursor: { line: 1, column: 1, lineText: "" },
  }),
};

test("core UI primitives EmptyState, StatTile, and ConfirmButton render expected semantics", () => {
  const defaultEmpty = render(
    createElement(EmptyState, {
      title: "Nothing here yet",
      description: "Create an item to begin.",
    }),
  );
  assert.match(defaultEmpty, /class="empty-state"/);
  assert.match(defaultEmpty, /<h3>Nothing here yet<\/h3>/);

  const resultsEmpty = render(
    createElement(EmptyState, {
      variant: "results",
      title: "No runs yet",
      description: "Run code to see output.",
    }),
  );
  assert.match(resultsEmpty, /class="results-empty"/);
  assert.match(resultsEmpty, /<strong>No runs yet<\/strong>/);

  const statHtml = render(
    createElement(StatTile, {
      asCard: true,
      label: "Accepted",
      value: 14,
      detail: createElement("small", null, "last 30d"),
    }),
  );
  assert.match(statHtml, /class="stat-label">Accepted<\/span>/);
  assert.match(statHtml, /<strong>14<\/strong>/);
  assert.match(statHtml, /last 30d/);

  const confirmHtml = render(
    createElement(ConfirmButton, {
      label: "Reset",
      confirmLabel: "Confirm reset",
      onConfirm: () => {},
    }),
  );
  assert.match(confirmHtml, /> Reset<\/span>|Reset/);
});

test("WorkbenchToolbar, FileExplorer, and TerminalPane render modular IDE surfaces", () => {
  const toolbarHtml = render(
    createElement(WorkbenchToolbar, {
      leading: createElement("button", { type: "button" }, "Back"),
      title: "Day 1: Dusty Shed",
      badges: createElement("span", { className: "aoc-stars" }, "★"),
      center: createElement("span", null, "Part 1"),
      actions: createElement("button", { type: "button" }, "Run"),
    }),
  );
  assert.match(toolbarHtml, /class="assessment-toolbar"/);
  assert.match(toolbarHtml, /class="workspace-problem-title"/);
  assert.match(toolbarHtml, /<h1>Day 1: Dusty Shed<\/h1>/);
  assert.match(toolbarHtml, /class="workspace-judge-actions"/);

  const explorerHtml = render(
    createElement(FileExplorer, {
      files: {
        "src/Main.java": "public class Main {}",
        "input.txt": "42\n",
      },
      folders: ["src", "src/utils"],
      activeFile: "src/Main.java",
      activeEntryPath: "src/Main.java",
      runnableSet: new Set(["src/Main.java"]),
      rootDir: "/tmp/day01/java",
      rootLabel: "day01/java",
      ariaLabel: "Project Files",
      onSelectFile: () => {},
      onCreateFile: async () => true,
      onCreateFolder: async () => true,
      footerActions: createElement("span", null, "Custom footer"),
    }),
  );
  assert.match(explorerHtml, /class="aoc-file-explorer"/);
  assert.match(explorerHtml, /day01\/java/);
  assert.match(explorerHtml, /Custom footer/);
  assert.match(explorerHtml, /New file/);
  assert.doesNotMatch(explorerHtml, /▶|aoc-entry-tag/);

  const surfaceHtml = render(
    createElement(EditorSurface, {
      multiFileTabs: true,
      openTabs: ["src/Main.java", "input.txt"],
      activeFile: "src/Main.java",
      activeEntryPath: "src/Main.java",
      onSelectTab: () => {},
      onCloseTab: () => {},
      editor: createElement("div", null, "editor"),
      saveStatus: "Saved",
      diagnosticErrors: 0,
      diagnosticStatus: "Java checks ready",
      statusMeta: "src/Main.java",
    }),
  );
  assert.match(surfaceHtml, /class="aoc-open-tab active"/);
  assert.doesNotMatch(surfaceHtml, /▶|aoc-entry-tag/);

  const liveTermHtml = render(
    createElement(TerminalPane, {
      busy: true,
      liveRun: {
        phase: "running",
        command: "java src/Main.java",
        stdout: "hello world\n",
        stderr: "",
      },
      runs: [],
      compileLabel: "Compiling Java…",
      onRun: () => {},
      onStop: () => {},
      onClear: () => {},
      onSelectRun: () => {},
    }),
  );
  assert.match(liveTermHtml, /\$ java src\/Main\.java/);
  assert.match(liveTermHtml, /hello world/);
  assert.match(liveTermHtml, /Running…/);

  const errTermHtml = render(
    createElement(TerminalPane, {
      runs: [
        {
          id: "r1",
          status: "compile-error",
          command: "java src/Main.java",
          compileError: "Main.java:2: ';' expected",
          stdout: "",
          stderr: "",
          compileMs: 120,
        },
      ],
      selectedRunId: "r1",
      bottomSlot: createElement("div", { className: "aoc-submit-bar" }, "Submit"),
      onRun: () => {},
      onStop: () => {},
      onClear: () => {},
      onSelectRun: () => {},
    }),
  );
  assert.match(errTermHtml, /Main\.java:2: &#x27;;&#x27; expected/);
  assert.match(errTermHtml, /\[compile failed in 120 ms\]/);
  assert.match(errTermHtml, /class="aoc-submit-bar"/);
});

test("ChatComposer and PromptbookPanel render shared chat and multi-thread surfaces", () => {
  const composerHtml = render(
    createElement(ChatComposer, {
      id: "coach-msg",
      label: "Your reply",
      value: "I used BFS",
      placeholder: "Write a reply…",
      onChange: () => {},
      onSubmit: () => {},
      hintVariant: "small",
      hint: "Enter to send",
    }),
  );
  assert.match(composerHtml, /class="reflection-composer"/);
  assert.match(composerHtml, /<label for="coach-msg">Your reply<\/label>/);
  assert.match(composerHtml, /I used BFS/);

  const customActionComposer = render(
    createElement(ChatComposer, {
      value: "",
      placeholder: "Write…",
      onChange: () => {},
      onSubmit: () => {},
      actionSlot: createElement("button", { type: "button" }, "Move on"),
    }),
  );
  assert.match(customActionComposer, /Move on/);

  const pbHtml = render(
    createElement(PromptbookPanel, {
      language: "java",
      embedded: true,
      onClose: () => {},
      threads: [
        {
          id: "t1",
          index: 1,
          label: "Java record syntax",
          count: 2,
          createdAt: 100,
          updatedAt: 200,
          isDraft: false,
        },
      ],
      activeThreadId: "t1",
      onSelectThread: () => {},
      onNewChat: () => {},
      hasVisibleMessages: true,
      messages: createElement("div", null, "Record message"),
      draft: "",
      onDraftChange: () => {},
      onAsk: () => {},
      onStop: () => {},
      editor: mockEditorBinding,
    }),
  );
  assert.match(pbHtml, /aria-label="Promptbook"/);
  assert.match(pbHtml, /aria-label="Promptbook chat"/);
  assert.match(pbHtml, /Java record syntax \(2\)/);
  assert.doesNotMatch(pbHtml, /aria-label="New Promptbook chat"/);
});

test("platform workbenches and chat wrappers delegate to modular UI primitives", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const read = (rel: string) => readFileSync(path.join(root, rel), "utf8");

  assert.match(read("components/aoc-workbench.tsx"), /<WorkbenchToolbar/);
  assert.match(read("components/aoc-workbench.tsx"), /<TerminalPane/);
  assert.match(read("components/aoc-workbench.tsx"), /<ConfirmButton/);
  assert.match(read("components/workspace.tsx"), /<WorkbenchToolbar/);
  assert.match(read("components/aoc-file-tree.tsx"), /<FileExplorer/);
  assert.match(read("components/aoc-help.tsx"), /<PromptbookPanel/);
  assert.match(read("components/java-help.tsx"), /<PromptbookPanel/);
  assert.match(read("components/focused-learning.tsx"), /<ChatComposer/);
  assert.match(read("components/reflection-workspace.tsx"), /<ChatComposer/);

  // No raw Unicode ▶ runnable markers remain; CodeEditor wires IntelliJ-style gutter icons
  // with a compact single-lane gutter (no ? glyph column, folding strip, or lane spacers).
  assert.doesNotMatch(read("components/workbench/file-explorer.tsx"), /▶|aoc-entry-tag/);
  assert.doesNotMatch(read("components/workbench/editor-surface.tsx"), /▶|aoc-entry-tag/);
  assert.doesNotMatch(read("components/aoc-workbench.tsx"), /▶/);
  const codeEditorSource = read("components/code-editor.tsx");
  assert.match(codeEditorSource, /<CoreCodeEditor/);
  assert.match(codeEditorSource, /duo\.ask-help/);
  const coreEditorSource = read("packages/code-editor/src/code-editor.tsx");
  assert.match(coreEditorSource, /editor-run-glyph/);
  assert.match(coreEditorSource, /GlyphMarginLane\.Left/);
  assert.match(coreEditorSource, /lineNumbersMinChars:\s*3/);
  assert.match(coreEditorSource, /lineDecorationsWidth:\s*6/);
  assert.match(coreEditorSource, /folding:\s*resolvedPrefs\.folding/);
  assert.match(coreEditorSource, /glyphMargin:\s*hasRunner && targets\.length > 0/);
  assert.doesNotMatch(coreEditorSource, /editor-help-glyph/);
  assert.doesNotMatch(coreEditorSource, /editor-gutter-lane-spacer/);
  const mantineCssSource = read("app/mantine.css");
  assert.doesNotMatch(mantineCssSource, /editor-help-glyph/);
  assert.doesNotMatch(mantineCssSource, /editor-gutter-lane-spacer/);
  const aocSource = read("components/aoc-workbench.tsx");
  assert.match(aocSource, /onRunFile=/);
  assert.match(aocSource, /runBusy=\{runBusy\}/);

  // AoC runner controls consolidate into a single IntelliJ-style Run Configuration popover
  // and leave the Terminal bar decluttered.
  assert.match(aocSource, /aria-label="Run configuration"/);
  assert.match(aocSource, /Execution timeout/);
  assert.match(aocSource, /Program arguments/);
  assert.doesNotMatch(aocSource, /argsPlaceholder="Args \(default input\.txt\)"/);

  // AoC submit bar lives inside Submissions tab rather than TerminalPane bottomSlot.
  const termMatch = aocSource.match(/id:\s*"terminal",\s*title:[\s\S]*?id:\s*"submissions",\s*title:/);
  assert.ok(termMatch, "Expected terminal window before submissions window");
  assert.doesNotMatch(termMatch[0], /bottomSlot=/);
  const subMatch = aocSource.match(/id:\s*"submissions",\s*title:[\s\S]*?id:\s*"help",\s*title:/);
  assert.ok(subMatch, "Expected submissions window before help window");
  assert.match(subMatch[0], /className="aoc-submissions-pane"[\s\S]*?className="aoc-submit-bar"/);

  // PromptbookPanel moves New chat inside the dropdown and AoC removes the Clear button.
  assert.doesNotMatch(read("components/aoc-help.tsx"), /aria-label="Clear chat"/);
  assert.match(read("components/chat/promptbook-panel.tsx"), /NEW_CHAT_OPTION_VALUE/);
  assert.doesNotMatch(read("components/chat/promptbook-panel.tsx"), /aria-label="New Promptbook chat"/);

  // AoC calendar unlock countdown uses a stacked layout with tabular-nums to prevent row resizing.
  const aocViewSource = read("components/aoc-view.tsx");
  assert.match(aocViewSource, /className="aoc-unlock-countdown"/);
  assert.match(aocViewSource, /className="aoc-unlock-time"/);

  // Pane tabs render as flush connected IDE tabs rather than rounded pill buttons.
  const globalsCss = read("app/globals.css");
  for (const selector of [".aoc-unlock-time", ".aoc-meta-row", ".aoc-terminal-history"]) {
    const escaped = selector.replace(".", "\\.");
    const rule = globalsCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`))?.[0];
    assert.ok(rule, `Missing rule for ${selector}`);
    assert.match(rule, /font-variant-numeric:\s*tabular-nums;/);
  }
  for (const selector of [".wb-dock-tab", ".aoc-open-tab", ".reflection-pane-tab"]) {
    const escaped = selector.replace(".", "\\.");
    const baseRule = globalsCss.match(new RegExp(`${escaped}\\s*\\{[^}]*\\}`))?.[0];
    const activeRule = globalsCss.match(new RegExp(`${escaped}\\.active\\s*\\{[^}]*\\}`))?.[0];
    assert.ok(baseRule, `Missing base rule for ${selector}`);
    assert.ok(activeRule, `Missing active rule for ${selector}`);
    assert.match(baseRule, /border-radius:\s*0;/);
    assert.match(activeRule, /box-shadow:\s*inset 0 2px 0 var\(--mint\);/);
  }
});

test("FileExplorer path helpers and draggable/context attributes support moving files and folders", () => {
  assert.equal(parentFolderPath("Main.java"), "");
  assert.equal(parentFolderPath("src/utils/Grid.java"), "src/utils");

  assert.equal(computeMovedPath("Main.java", "src", false), "src/Main.java");
  assert.equal(computeMovedPath("src/utils/Grid.java", "", false), "Grid.java");
  assert.equal(computeMovedPath("src/a/Grid.java", "src/b", false), "src/b/Grid.java");
  assert.equal(computeMovedPath("helpers", "src", true), "src/helpers");
  assert.equal(computeMovedPath("src/utils", "", true), "utils");

  // No-op & invalid self/descendant drops return null.
  assert.equal(computeMovedPath("src/Main.java", "src", false), null);
  assert.equal(computeMovedPath("Main.java", "", false), null);
  assert.equal(computeMovedPath("src", "src", true), null);
  assert.equal(computeMovedPath("src", "src/utils", true), null);

  const writableHtml = render(
    createElement(FileExplorer, {
      files: {
        "src/Main.java": "public class Main {}",
        "input.txt": "42\n",
      },
      folders: ["src"],
      activeFile: "src/Main.java",
      onSelectFile: () => {},
      onRenamePath: async () => true,
    }),
  );
  assert.match(writableHtml, /data-node-path="src"[^>]*data-node-kind="folder"[^>]*draggable="true"/);
  assert.match(writableHtml, /data-node-path="input\.txt"[^>]*data-node-kind="file"[^>]*draggable="true"/);

  const readOnlyHtml = render(
    createElement(FileExplorer, {
      files: { "src/Main.java": "public class Main {}" },
      activeFile: "src/Main.java",
      readOnly: true,
      onSelectFile: () => {},
      onRenamePath: async () => true,
    }),
  );
  assert.doesNotMatch(readOnlyHtml, /draggable="true"/);
});

test("ProblemPrescription labels prior-session evidence and prescriptionPolicyFor prevents stale framing", () => {
  const html = render(
    createElement(ProblemPrescription, {
      controller: {
        status: {
          prescription: {
            id: "rx-1",
            slug: "reduction-operations-to-make-the-array-elements-equal",
            title: "Reduction Operations to Make the Array Elements Equal",
            difficulty: "Medium",
            minutes: 21,
            difficultyModifier: 0,
            kind: "new-challenge",
            reason:
              "This counting challenge builds on your earlier Assign Cookies session.",
            language: "java",
            model: "gpt-6.2-sol",
            effort: "low",
            evidence: [
              {
                id: "ev-1",
                skill: "Isolating a counting bug",
                observation: "Adding the increment changed results from 0, 0 to 1, 2.",
                support: "Coach interpretation",
                date: 1733382300000,
                source: "Assign Cookies",
                attemptId: "att-123",
              },
            ],
            createdAt: 1733382300000,
            contextKey: "ctx-1",
            skippedSlugs: [],
          },
        },
        setStatus: () => {},
        error: "",
        busy: false,
        start: async () => {},
      },
      ready: true,
      disabled: false,
      onOpen: () => {},
      onChoose: () => {},
      onBrowse: () => {},
      onConnect: () => {},
    }),
  );
  assert.match(html, /From past session: Assign Cookies/);
  assert.match(html, /View recorded attempt · Assign Cookies/);

  const policy = prescriptionPolicyFor("java");
  assert.match(policy, /Lead reason with why the newly chosen problem is a good fit next/);
  assert.match(policy, /frame it explicitly as a prior session/);
});

test("ProblemPrescription renders breadth rationale honestly and gates selection domain before reveal", () => {
  const renderRx = (overrides: Record<string, unknown>) =>
    render(
      createElement(ProblemPrescription, {
        controller: {
          status: {
            prescription: {
              id: "rx-2",
              slug: "reduction-operations-to-make-the-array-elements-equal",
              title: "Reduction Operations to Make the Array Elements Equal",
              difficulty: "Medium",
              minutes: 20,
              difficultyModifier: 0,
              kind: "new-challenge",
              reason: "Fresh Java sorting challenge to widen your skill profile.",
              language: "java",
              model: "gpt-6.2-sol",
              effort: "low",
              evidence: [],
              createdAt: 1733382300000,
              contextKey: "ctx-2",
              skippedSlugs: [],
              ...overrides,
            } as any,
          },
          setStatus: () => {},
          error: "",
          busy: false,
          start: async () => {},
        },
        ready: true,
        disabled: false,
        onOpen: () => {},
        onChoose: () => {},
        onBrowse: () => {},
        onConnect: () => {},
      }),
    );

  const breadthHtml = renderRx({
    intent: {
      slotIndex: 1,
      slotKind: "breadth",
      targetDomain: "sorting-intervals",
      targetFacet: "implementation",
      targetDifficultyBand: [1005, 1060],
    },
  });
  assert.match(breadthHtml, /Breadth/);
  assert.match(breadthHtml, /Sorting &amp; Intervals/);
  assert.match(breadthHtml, /Implementation/);
  assert.match(
    breadthHtml,
    /Exploring a new or lightly practiced domain to widen your skill profile\./,
  );

  const hiddenSelectionHtml = renderRx({
    selectionSpoilerRevealed: false,
    intent: {
      slotIndex: 3,
      slotKind: "onboarding",
      targetDomain: "binary-search",
      targetFacet: "selection",
      targetDifficultyBand: [1089, 1179],
    },
  });
  assert.match(hiddenSelectionHtml, /Pattern selection challenge/);
  assert.doesNotMatch(hiddenSelectionHtml, /Binary Search/);

  const revealedSelectionHtml = renderRx({
    selectionSpoilerRevealed: true,
    intent: {
      slotIndex: 3,
      slotKind: "onboarding",
      targetDomain: "binary-search",
      targetFacet: "selection",
      targetDifficultyBand: [1089, 1179],
    },
  });
  assert.match(revealedSelectionHtml, /Binary Search/);
  assert.match(revealedSelectionHtml, /Pattern selection/);
});

test("CoachText inline renders phrasing Markdown safely, and ProblemPrescription + QuestionReviewDetails render agent prose as Markdown", () => {
  const verifiedSource: ResearchSource = {
    id: "r-arrays",
    title: "Java 25 Arrays",
    url: "https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html",
    kind: "official-docs",
    version: "Java 25",
    retrievedAt: 1733382300000,
    excerpt: "sort(int[])",
    digest: "sha256:test",
  };
  const inlineHtml = render(
    createElement(CoachText, {
      inline: true,
      sources: [verifiedSource],
      children:
        "Use **binary search** with `Arrays.sort()` and [verified](https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/Arrays.html) vs [unverified](https://evil.example.com).",
    }),
  );
  assert.match(inlineHtml, /<strong>binary search<\/strong>/);
  assert.match(inlineHtml, /<code>Arrays\.sort\(\)<\/code>/);
  assert.match(
    inlineHtml,
    /<a href="https:\/\/docs\.oracle\.com\/en\/java\/javase\/25\/docs\/api\/java\.base\/java\/util\/Arrays\.html"/,
  );
  assert.doesNotMatch(inlineHtml, /evil\.example\.com/);
  assert.doesNotMatch(inlineHtml, /<div\b|<p\b/);

  const rxHtml = render(
    createElement(ProblemPrescription, {
      controller: {
        status: {
          prescription: {
            id: "rx-md",
            slug: "reduction-operations-to-make-the-array-elements-equal",
            title: "Reduction Operations",
            difficulty: "Medium",
            minutes: 20,
            difficultyModifier: 0,
            kind: "new-challenge",
            reason: "Try a **fresh** problem to test `nums[i]` handling.",
            language: "java",
            model: "gpt-6.2-sol",
            effort: "low",
            evidence: [],
            createdAt: 1733382300000,
            contextKey: "ctx-md",
            skippedSlugs: [],
          },
        },
        setStatus: () => {},
        error: "",
        busy: false,
        start: async () => {},
      },
      ready: true,
      disabled: false,
      onOpen: () => {},
      onChoose: () => {},
      onBrowse: () => {},
      onConnect: () => {},
    }),
  );
  assert.match(rxHtml, /<strong>fresh<\/strong>/);
  assert.match(rxHtml, /<code>nums\[i\]<\/code>/);

  const emptyRefs = {
    sequences: [],
    learner: [],
    assistanceIds: [],
    sourceUrls: [],
  };
  const qrHtml = render(
    createElement(QuestionReviewDetails, {
      review: {
        version: "question-evidence-1",
        revision: 1,
        inputHash: "h1",
        recordingHash: "r1",
        throughMessageIds: [],
        createdAt: 1733382300000,
        model: "gpt-6.2-astra",
        effort: "low",
        coachNote: "Focus on **boundary** `midpt` updates.",
        sources: [verifiedSource],
        coverageComplete: true,
        coverage: [],
        limitations: ["One *minor* gap remained."],
        questions: [
          {
            question: {
              id: "q1",
              topic: "correctness",
              kind: "technical",
              question: "Does `Arrays.sort()` mutate **in place**?",
              purpose: "Verify *mutating* behavior.",
              priority: "high",
              anchors: { ...emptyRefs, sourceUrls: [] },
            },
            candidate: {
              questionId: "q1",
              classification: "observed",
              answer: "Candidate **yes**.",
              justification: "Candidate `sort` check.",
              supporting: emptyRefs,
              conflicting: emptyRefs,
              alternatives: [],
              uncertainty: null,
            },
            verdict: {
              questionId: "q1",
              classification: "observed",
              answer: "Yes, **in place**.",
              justification: "Confirmed via `Arrays.sort()`.",
              supporting: emptyRefs,
              conflicting: emptyRefs,
              alternatives: ["Copy with `Arrays.copyOf()`"],
              uncertainty: "Only *partially* tested.",
              decision: "accept",
              disposition: "resolved-internally",
            },
            updatedRevision: 1,
            askedMessageIds: [],
          },
        ],
      },
    }),
  );
  assert.match(qrHtml, /<strong>boundary<\/strong>/);
  assert.match(qrHtml, /<code>midpt<\/code>/);
  assert.match(qrHtml, /<code>Arrays\.sort\(\)<\/code>/);
  assert.match(qrHtml, /<em>minor<\/em>/);
  assert.match(qrHtml, /<em>partially<\/em>/);
  assert.match(qrHtml, /<code>Arrays\.copyOf\(\)<\/code>/);
});
