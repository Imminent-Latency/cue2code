import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MantineProvider } from "@mantine/core";
import { ConfirmButton, EmptyState, StatTile } from "../components/ui";
import {
  EditorSurface,
  FileExplorer,
  TerminalPane,
  WorkbenchToolbar,
} from "../components/workbench";
import { ChatComposer, PromptbookPanel } from "../components/chat";
import { JavaHelpLog } from "../components/java-help";
import AocHelpChat from "../components/aoc-help";
import type { EditorChatBinding } from "../components/use-editor-chat";
import { initialBridgeState } from "../lib/leetcode-bridge";
import { initialAocConnection } from "../lib/aoc-bridge";
import { initialSystemsCheckConnection } from "../lib/systemscheck-bridge";
import { initialLocalOllamaConnection } from "../lib/local-ollama-bridge";
import { initialLocalAcpConnection } from "../lib/local-acp-bridge";
import ProblemPrescription from "../components/problem-prescription";
import IdeSettings from "../components/ide-settings";
import {
  classifyRuntimeInstall,
  classifyRuntimeWarmth,
} from "../lib/runtime-status";
import SettingsView from "../components/settings-view";
import PuzzlesView from "../components/puzzles-view";
import ConnectionsView from "../components/connections-view";
import { AiConnections } from "../components/ai-connections";
import { AiAllowanceMeter, AllowanceMeterSkeleton } from "../components/ai-allowance";
import AgentSettings from "../components/agent-settings";
import ProblemCatalog from "../components/problem-catalog";
import CoachText from "../components/coach-text";
import QuestionReviewDetails from "../components/question-review-details";
import ProgressView, { SKILLS_VIEW_INTRO } from "../components/progress-view";
import {
  ProgressSkillProfile,
  ProgressSkillSummary,
  type RatingsProfileDto,
} from "../components/skill-profile";
import { computeMovedPath, parentFolderPath } from "../lib/file-tree";
import { prescriptionPolicyFor } from "../lib/prescription";
import { DOMAIN_LABELS, DOMAINS } from "../lib/skill-ratings";
import { WhatsNewButton } from "../components/whats-new";
import { RELEASE_NOTES, unreadReleaseNotesCount } from "../lib/release-notes";
import { countAnsweredReflectionChains } from "../lib/revisit-chain";
import { formatSignalLabel } from "../lib/timeline-markers";
import type { AocHelpEntry } from "../lib/aoc-types";
import type { ResearchSource } from "../lib/research-types";
import type { JavaHelp } from "../lib/types";

function render(node: ReturnType<typeof createElement>): string {
  return renderToStaticMarkup(createElement(MantineProvider, null, node));
}

test("sidebar usage reserves space without claiming figures while loading or unavailable", () => {
  const pending = render(createElement(AllowanceMeterSkeleton));
  assert.match(pending, /class="ai-usage" aria-hidden="true"/);
  assert.match(pending, /loading-shape/);
  assert.doesNotMatch(pending, /AI usage|ai-usage-value|href=/);
  const failed = render(createElement(AiAllowanceMeter, {
    allowance: null, now: 0, href: "/settings/ai", onOpen() {},
  }));
  assert.match(failed, /href="\/settings\/ai"/);
  assert.match(failed, /AI usage unavailable/);
  assert.doesNotMatch(failed, /loading-shape|ai-usage-value/);
});

test("Settings offers the snapshot tab and library tab and mounts panels appropriately", () => {
  const pages = {
    profiles: "Profile settings",
    ai: "AI",
    ide: "IDE",
    connections: "Connections",
    library: "Catalog panel",
    reports: "Reports",
  };
  const showSettings = (data: string | null) => render(createElement(SettingsView, {
    page: "data", onPageChange() {}, pages: { ...pages, data },
  }));
  const local = showSettings("Snapshot shelf");
  assert.match(local, /Data &amp; snapshots/);
  assert.match(local, /Problem library/);
  assert.match(local, /Snapshot shelf/);
  assert.doesNotMatch(showSettings(null), /Data &amp; snapshots|Snapshot shelf/);

  const libraryView = render(createElement(SettingsView, {
    page: "library", onPageChange() {}, pages: { ...pages, data: null },
  }));
  assert.match(libraryView, /Catalog panel/);
});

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

  const hiddenEmptyHtml = render(
    createElement(ChatComposer, {
      value: "   ",
      placeholder: "Write…",
      onChange: () => {},
      onSubmit: () => {},
      hideSubmitWhenEmpty: true,
      submitLabel: null,
      submitAriaLabel: "Send message",
    }),
  );
  assert.doesNotMatch(hiddenEmptyHtml, /type="submit"/);

  const visibleFilledHtml = render(
    createElement(ChatComposer, {
      value: "Hello Cue",
      placeholder: "Write…",
      onChange: () => {},
      onSubmit: () => {},
      hideSubmitWhenEmpty: true,
      submitLabel: null,
      submitAriaLabel: "Send message",
    }),
  );
  assert.match(visibleFilledHtml, /type="submit"/);
  assert.match(visibleFilledHtml, /aria-label="Send message"/);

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
  assert.match(pbHtml, /aria-label="Cue"/);
  assert.match(pbHtml, /aria-label="Cue chat"/);
  assert.match(pbHtml, /Java record syntax \(2\)/);
  assert.doesNotMatch(pbHtml, /aria-label="New Cue chat"/);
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
      onOpenDemo: () => {},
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
        onOpenDemo: () => {},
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
  assert.doesNotMatch(breadthHtml, /Next challenge/);
  assert.match(renderRx({ kind: "revisit" }), /Useful revisit/);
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
      onOpenDemo: () => {},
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

test("Promptbook exchanges highlight user messages as chat bubbles without speaker headers", () => {
  const entries: JavaHelp[] = [
    {
      id: "h1",
      threadId: "t1",
      question: "How do I declare a Java record?",
      requestSeq: 1,
      askedAt: 100,
      state: "ready",
      kind: "reference",
      answer: "Use `record Name(Type field) {}`.",
      editor: {
        file: "Solution.java",
        cursor: { line: 3, column: 20, lineText: "record Pair(int a, int b) {}" },
        source: "recording",
        seq: 4,
      },
    },
    {
      id: "h2",
      threadId: "t2",
      question: "Can you solve the problem for me?",
      requestSeq: 2,
      askedAt: 200,
      state: "ready",
      kind: "redirect",
      answer: "Use the review chat after submitting.",
    },
  ];

  const multiThreadHtml = render(
    createElement(JavaHelpLog, {
      entries,
      language: "java",
      showThreadTags: true,
    }),
  );
  assert.match(
    multiThreadHtml,
    /class="promptbook-user-row"[\s\S]*?class="promptbook-user-bubble"[\s\S]*?How do I declare a Java record\?[\s\S]*?class="chat-code-context saved"/,
  );
  assert.doesNotMatch(multiThreadHtml, /class="reflection-speaker"/);
  assert.doesNotMatch(multiThreadHtml, /You ·/);
  assert.doesNotMatch(multiThreadHtml, /Java 25 reference/);
  assert.doesNotMatch(multiThreadHtml, />Cue(?: ·|<)/);
  assert.match(
    multiThreadHtml,
    /<span class="promptbook-redirect-note">Coaching deferred<\/span>/,
  );
  assert.match(
    multiThreadHtml,
    /<span class="promptbook-meta-tag">Chat 1<\/span>/,
  );
  assert.match(
    multiThreadHtml,
    /<span class="promptbook-meta-tag">Chat 2<\/span>/,
  );

  const singlePaneHtml = render(
    createElement(JavaHelpLog, {
      entries: [entries[0]!],
      language: "java",
      showThreadTags: false,
    }),
  );
  assert.doesNotMatch(singlePaneHtml, /promptbook-meta-tag/);
  assert.doesNotMatch(singlePaneHtml, /promptbook-redirect-note/);

  const aocEntries: AocHelpEntry[] = [
    {
      id: "a1",
      threadId: "t1",
      language: "java",
      question: "How do I read all lines from a file?",
      askedAt: 100,
      state: "ready",
      kind: "reference",
      answer: "Use `Files.readAllLines(Path.of(\"input.txt\"))`.",
      editor: {
        file: "src/Main.java",
        cursor: { line: 10, column: 5, lineText: "Files.readAllLines(...)" },
        source: "coached",
      },
    },
    {
      id: "a2",
      threadId: "t1",
      language: "java",
      question: "Write the entire Day 1 solver for me",
      askedAt: 200,
      state: "ready",
      kind: "redirect",
      answer:
        "I can help with Java APIs and syntax, not full puzzle solutions.",
    },
  ];
  const aocHtml = render(
    createElement(AocHelpChat, {
      day: 1,
      language: "java",
      open: true,
      embedded: true,
      entries: aocEntries,
      onChange: () => {},
      onClose: () => {},
      editor: mockEditorBinding,
    }),
  );
  assert.match(
    aocHtml,
    /class="promptbook-user-row"[\s\S]*?class="promptbook-user-bubble"[\s\S]*?How do I read all lines from a file\?[\s\S]*?class="chat-code-context saved"/,
  );
  assert.match(
    aocHtml,
    /<span class="promptbook-redirect-note">Reference boundary<\/span>/,
  );
  assert.doesNotMatch(aocHtml, /class="reflection-speaker"/);
  assert.doesNotMatch(aocHtml, /You ·/);
  assert.doesNotMatch(aocHtml, /Java 25 reference/);
  assert.doesNotMatch(aocHtml, />Cue(?: ·|<)/);

  // When an entry is pending, AocHelpChat exposes a working Stop control instead of a disabled Ask button.
  const pendingAocHtml = render(
    createElement(AocHelpChat, {
      day: 1,
      language: "java",
      open: true,
      embedded: true,
      entries: [
        {
          id: "a-pending",
          threadId: "t1",
          language: "java",
          question: "Still running lookup",
          askedAt: 300,
          state: "pending",
        },
      ],
      onChange: () => {},
      onClose: () => {},
      editor: mockEditorBinding,
    }),
  );
  assert.match(pendingAocHtml, /Stop/);
  assert.match(pendingAocHtml, /Looking up the Java 25 reference/);
});

test("Progress Overview and Skills render calibration disclaimers and About these ratings disclosure", () => {
  const sampleRatings: RatingsProfileDto = {
    revealed: false,
    prescribedCount: 1,
    prescribedGradedCount: 1,
    calibrationTarget: 4,
    revealText: "1000 ± 220",
    globalMu: 1000,
    globalSigma: 220,
    consecutiveMisses: 0,
    complexityCalibration: {
      time: { accurate: 1, inaccurate: 0, unsure: 0, formatted: "1 of 1 accurate, 0 unsure" },
      space: { accurate: 0, inaccurate: 1, unsure: 0, formatted: "0 of 1 accurate, 0 unsure" },
    },
    domains: DOMAINS.map((id) => ({
      id,
      label: DOMAIN_LABELS[id],
      implDisplay: 1000,
      implLatent: 1000,
      implSigma: 110,
      implProvisional: true,
      selDisplay: 1000,
      selLatent: 1000,
      selSigma: 110,
      selProvisional: true,
      rusty: false,
      implAttempts: 0,
      lastDay: null,
    })),
    concepts: [],
    trajectory: [],
    preferences: { focusDomains: [], mutedDomains: [] },
    onboarding: {
      startingTier: "foundations",
      welcomeDismissed: true,
      showWelcomePicker: false,
    },
    pendingJobCount: 0,
    failedJobCount: 0,
    failedJobs: [],
    gate: { allowed: true },
    deferredReflections: [],
    catalogSync: {
      catalogCount: 50,
      totalNum: 50,
      nextSkip: 0,
      lastCompletedAt: Date.now(),
      needsRefresh: false,
      consecutiveErrors: 0,
      backoffUntil: null,
    },
  };

  assert.match(SKILLS_VIEW_INTRO.ratings, /Don't be discouraged by early dips/);
  assert.match(SKILLS_VIEW_INTRO.recall, /Recall naturally dips between sessions/);
  assert.equal(SKILLS_VIEW_INTRO.evidence, "Observations, not mastery scores.");

  const summaryHtml = render(
    createElement(ProgressSkillSummary, {
      ratings: sampleRatings,
      onViewSkills: () => {},
    }),
  );
  assert.match(
    summaryHtml,
    /<p class="skill-summary-note">Early ratings swing and often dip as the model calibrates from 1000 and probes weaker domains\.<\/p>/,
  );

  const skillsViewHtml = render(
    createElement(ProgressView, {
      state: {
        attempts: [],
        followups: [],
        ratings: sampleRatings,
        importedHistory: [],
        profiles: { activeProfileId: "default", profiles: [] },
      },
      tab: "skills",
      onTabChange: () => {},
      onOpen: () => {},
      onRefresh: async () => {},
      onError: () => {},
    }),
  );
  assert.match(
    skillsViewHtml,
    /<p class="progress-intro">Don(?:&#x27;|&#39;|')t be discouraged by early dips—ratings start at a neutral 1000 baseline and often drop while calibrating and finding weaker domains\.<\/p>/,
  );
  assert.match(skillsViewHtml, /<details class="ratings-about">/);
  assert.match(skillsViewHtml, /About these ratings/);
  assert.match(skillsViewHtml, /Neutral 1000 ± 220 start:/);
  assert.match(skillsViewHtml, /Provisional/);
  assert.match(skillsViewHtml, /Rusty/);

  const recallOnlyHtml = render(
    createElement(ProgressSkillProfile, {
      ratings: sampleRatings,
      view: "recall",
      onRefresh: async () => {},
      onError: () => {},
    }),
  );
  assert.doesNotMatch(recallOnlyHtml, /class="ratings-about"/);
});

test("Today offers the demo when Bridge is missing or signed out", () => {
  const today = (kind: "extension-missing" | "signed-out" | "ready" | "checking") =>
    render(createElement(ProblemPrescription, {
      controller: {
        status: {}, setStatus: () => {}, error: "", busy: false, start: async () => {},
      },
      bridgeConnection: {
        ...initialBridgeState(), kind, isSignedIn: kind === "ready",
        bridgeReachable: kind === "signed-out" || kind === "ready",
      },
      ready: kind === "ready",
      disabled: false,
      onOpen: () => {},
      onChoose: () => {},
      onOpenDemo: () => {},
      onConnect: () => {},
    }));
  const missing = today("extension-missing");
  assert.match(missing, /Set up Cue2Code Bridge/);
  assert.match(missing, /Try demo exercise/);
  assert.doesNotMatch(missing, /Browse problems|your connected LeetCode/);
  assert.match(today("signed-out"), /Sign in to LeetCode.*Try demo exercise/s);
  assert.doesNotMatch(today("checking"), /Try demo exercise/);
  const readyHtml = today("ready");
  assert.match(readyHtml, /Choose my next problem/);
  assert.doesNotMatch(readyHtml, /Browse problems|Try demo exercise/);
});

test("Progress reserves its cards without displaying a zero history before the first read", () => {
  const props = {
    tab: "overview" as const,
    onTabChange: () => {},
    onOpen: () => {},
    onRefresh: async () => {},
    onError: () => {},
  };
  const pending = render(createElement(ProgressView, { ...props, state: undefined }));
  assert.match(pending, /aria-busy="true"/);
  assert.doesNotMatch(pending, /<strong>0<|0 sessions|Current streak/);
  const empty = render(createElement(ProgressView, {
    ...props, state: { attempts: [], followups: [] },
  }));
  assert.match(empty, /<strong>0<\/strong>/);
  assert.doesNotMatch(empty, /loading-shape/);
});

test("AI usage distinguishes a pending read, no allowance, a failed read and measured zero", () => {
  const policy = { mode: "managed" as const, label: "Cue2Code AI", available: true, allowManagedFallback: true };
  const pending = render(createElement(AgentSettings, { policy, loadingAllowance: true }));
  assert.match(pending, /Loading AI usage/);
  assert.doesNotMatch(pending, /role="meter"|0 of|Platform preset/);
  const none = render(createElement(AgentSettings, { policy, allowance: null }));
  assert.doesNotMatch(none, /Loading AI usage|>Usage<|role="meter"/);
  const failed = render(createElement(AgentSettings, { policy, onRetryAllowance: () => {} }));
  assert.match(failed, /AI usage is unavailable/);
  assert.match(failed, /Retry/);
  assert.doesNotMatch(failed, /loading-shape/);
  const ready = render(createElement(AgentSettings, {
    policy, allowance: { meters: [{ id: "credits", unit: "credits", used: 0, limit: 100 }] },
  }));
  assert.match(ready, /aria-valuenow="0"/);
  assert.doesNotMatch(ready, /loading-shape/);
});

test("Library reserves rows during the first search only when Bridge can list problems", () => {
  const props = {
    disabled: false, onChoose: () => {}, onBridgeAction: () => {},
    onRecheck: () => {}, onOpenExtensionSetup: () => {},
  };
  const pending = render(createElement(ProblemCatalog, {
    ...props, connection: { ...initialBridgeState(), kind: "ready", bridgeReachable: true, isSignedIn: true },
  }));
  assert.match(pending, /Loading problems/);
  const missing = render(createElement(ProblemCatalog, {
    ...props, connection: { ...initialBridgeState(), kind: "extension-missing" },
  }));
  assert.doesNotMatch(missing, /Loading problems/);
  assert.match(missing, /Try demo exercise/);
});

test("PuzzlesView renders Puzzles tabs for Advent of Code and Systems Check", () => {
  const html = render(createElement(PuzzlesView, {
    collection: "systemscheck",
    aocConnection: initialAocConnection(),
    systemsCheckConnection: initialSystemsCheckConnection(),
    onCollectionChange: () => {},
    onAocBridgeAction: () => {},
    onRecheckAocBridge: () => {},
    onSystemsCheckBridgeAction: () => {},
    onRecheckSystemsCheckBridge: () => {},
    onOpenExtensionSetup: () => {},
    onActiveAocDayChange: () => {},
    onActiveSystemsCheckMissionChange: () => {},
  }));
  assert.match(html, /Puzzles/);
  assert.doesNotMatch(html, /Collected puzzles/);
  assert.match(html, /Advent of Code/);
  assert.match(html, /Systems Check/);
});

test("ConnectionsView splits Connected sites vs Local AI & agents, shows ACP companion status, and AiConnections explains Bridge requirement", () => {
  const checkingHtml = render(createElement(ConnectionsView, {
    connection: initialBridgeState(),
    aocConnection: initialAocConnection(),
    systemsCheckConnection: initialSystemsCheckConnection(),
    localOllamaConnection: initialLocalOllamaConnection(),
    localAcpConnection: initialLocalAcpConnection(),
    busy: false,
    onBridgeAction: () => {},
    onRecheckBridge: () => {},
  }));
  assert.match(checkingHtml, /Browser extension/);
  assert.match(checkingHtml, /Connected sites/);
  assert.match(checkingHtml, /Local AI &amp; agents/);
  assert.match(checkingHtml, /Allowed practice sites \(LeetCode, Advent of Code, and Systems Check\) appear here/);
  assert.doesNotMatch(checkingHtml, /<h2>LeetCode<\/h2>/);
  assert.doesNotMatch(checkingHtml, /<h2>Local Ollama/);

  // Smart default selects Local AI & agents when only Local Ollama is granted.
  const grantedOllamaHtml = render(createElement(ConnectionsView, {
    connection: { ...initialBridgeState(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    aocConnection: { ...initialAocConnection(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    systemsCheckConnection: { ...initialSystemsCheckConnection(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    localOllamaConnection: {
      kind: "ready",
      bridgeReachable: true,
      hasPermission: true,
      version: "0.5.3",
      label: "Local Ollama ready via Cue2Code Bridge",
      detail: "Connected.",
      checkedAt: 1,
    },
    localAcpConnection: {
      kind: "permissions-missing",
      bridgeReachable: true,
      hasPermission: false,
      acpRelay: true,
      version: "0.5.3",
      label: "Native messaging permission needed",
      detail: "Allow Local coding agents (ACP).",
      checkedAt: 1,
    },
    busy: false,
    onBridgeAction: () => {},
    onRecheckBridge: () => {},
    onRecheckLocalAcp: () => {},
    onOpenExtensionSetup: () => {},
  }));
  assert.match(grantedOllamaHtml, /Local Ollama &amp; localhost AI/);
  assert.match(grantedOllamaHtml, /Local coding agents \(ACP\)/);
  assert.match(grantedOllamaHtml, /Allow in extension/);
  assert.match(grantedOllamaHtml, /Companion host setup \(macOS &amp; Linux\)/);
  assert.doesNotMatch(grantedOllamaHtml, /<h2>LeetCode<\/h2>/);

  // Explicit initialSection="sites" renders practice site Add more prompt when ungranted.
  const sitesTabHtml = render(createElement(ConnectionsView, {
    connection: { ...initialBridgeState(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    aocConnection: { ...initialAocConnection(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    systemsCheckConnection: { ...initialSystemsCheckConnection(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    localOllamaConnection: {
      kind: "ready",
      bridgeReachable: true,
      hasPermission: true,
      version: "0.5.3",
      label: "Local Ollama ready via Cue2Code Bridge",
      detail: "Connected.",
      checkedAt: 1,
    },
    initialSection: "sites",
    busy: false,
    onBridgeAction: () => {},
    onRecheckBridge: () => {},
    onOpenExtensionSetup: () => {},
  }));
  assert.match(sitesTabHtml, /No practice sites are allowed in Cue2Code Bridge yet\./);
  assert.match(sitesTabHtml, /Add more/);

  const partialSitesHtml = render(createElement(ConnectionsView, {
    connection: { ...initialBridgeState(), kind: "ready", bridgeReachable: true, isSignedIn: true, label: "Signed in", detail: "Ok", actionLabel: "Check status" },
    aocConnection: { ...initialAocConnection(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    systemsCheckConnection: { ...initialSystemsCheckConnection(), kind: "permissions-missing", bridgeReachable: true, label: "Off", detail: "Off", actionLabel: "Open extension" },
    initialSection: "sites",
    busy: false,
    onBridgeAction: () => {},
    onRecheckBridge: () => {},
    onOpenExtensionSetup: () => {},
  }));
  assert.match(partialSitesHtml, /<h2>LeetCode<\/h2>/);
  assert.match(partialSitesHtml, /Not yet allowed in extension: Advent of Code and Systems Check\./);
  assert.match(partialSitesHtml, /Add more/);

  // Local AI & agents tab shows Test companion when nativeMessaging is granted, and Chromium-only on Firefox.
  const acpReadyHtml = render(createElement(ConnectionsView, {
    connection: { ...initialBridgeState(), kind: "ready", bridgeReachable: true, isSignedIn: true, label: "Signed in", detail: "Ok", actionLabel: "Sign out" },
    localOllamaConnection: initialLocalOllamaConnection(),
    localAcpConnection: {
      kind: "ready",
      bridgeReachable: true,
      hasPermission: true,
      acpRelay: true,
      version: "0.5.3",
      label: "Native messaging allowed",
      detail: "Ready.",
      checkedAt: 1,
    },
    initialSection: "local-ai",
    busy: false,
    onBridgeAction: () => {},
    onRecheckBridge: () => {},
  }));
  assert.match(acpReadyHtml, /Test companion/);

  const acpFirefoxHtml = render(createElement(ConnectionsView, {
    connection: { ...initialBridgeState(), kind: "ready", bridgeReachable: true, isSignedIn: true, label: "Signed in", detail: "Ok", actionLabel: "Sign out" },
    localOllamaConnection: initialLocalOllamaConnection(),
    localAcpConnection: {
      kind: "unsupported-browser",
      bridgeReachable: true,
      hasPermission: false,
      acpRelay: false,
      version: "0.5.3",
      label: "Desktop Chromium required",
      detail: "Local coding agents (ACP) require Chrome, Edge, or Brave.",
      checkedAt: 1,
    },
    initialSection: "local-ai",
    busy: false,
    onBridgeAction: () => {},
    onRecheckBridge: () => {},
  }));
  assert.match(acpFirefoxHtml, /Desktop Chromium required/);
  assert.doesNotMatch(acpFirefoxHtml, /Test companion/);

  const aiConnHtml = render(createElement(AiConnections, {
    agentStatus: {
      signedIn: false,
      providers: [
        {
          id: "openai-compat",
          name: "Ollama (Local)",
          signedIn: false,
          transport: "Local via Cue2Code Bridge",
          detail: "Enable Ollama (Local) in Settings.",
        },
      ],
    },
    localOllamaConnection: initialLocalOllamaConnection(),
    busy: false,
    onRefreshRuntimes: () => {},
  }));
  assert.match(aiConnHtml, /Extension setup or enable needed/);
  assert.match(aiConnHtml, /Requires Cue2Code Bridge extension/);
});

test("IdeSettings renders Editor preferences and separates Installed offline vs Warmed up memory states", () => {
  const html = render(createElement(IdeSettings, {
    busy: false,
    javaStatus: "Java ready",
    cppStatus: "C++23 sleeping",
    cppDetail: "Paused while window was inactive · warms automatically when active",
    engineStatuses: {
      javascript: { state: "JS ready", detail: "ES2024" },
      python: { state: "Not loaded", detail: "Python 3.14" },
      typescript: { state: "Warming TS 7…", detail: "Loading @tsrs/wasm" },
      rust: { state: "Rust unavailable", detail: "Failed to boot" },
    },
    cacheSupportedOverride: true,
    initialCacheStatuses: {
      java: { language: "java", cachedAssets: 12, totalAssets: 12, ready: true },
      cpp: { language: "cpp", cachedAssets: 0, totalAssets: 14, ready: false },
      python: { language: "python", cachedAssets: 0, totalAssets: 12, ready: false },
      javascript: { language: "javascript", cachedAssets: 4, totalAssets: 4, ready: true },
      typescript: { language: "typescript", cachedAssets: 2, totalAssets: 9, ready: false },
      rust: { language: "rust", cachedAssets: 0, totalAssets: 5, ready: false },
      csharp: { language: "csharp", cachedAssets: 0, totalAssets: 10, ready: false },
    },
    onWarmJava: () => {},
    onWarmCpp: () => {},
    onWarmEngine: () => {},
    onOpenDemo: () => {},
  }));
  assert.match(html, /Editor preferences/);
  assert.match(html, /Editor theme/);
  assert.match(html, /Syntax highlighting/);
  assert.match(html, /Font family/);
  assert.match(html, /Font size/);
  assert.match(html, /Tab size/);
  assert.match(html, /Page-edge guide/);
  assert.match(html, /Guide column/);
  assert.match(html, /Auto \(by language\)/);
  assert.match(html, /Python 88, Rust 100, others 120/);
  assert.match(html, /Bounded \(at guide\)/);
  assert.match(html, /Font ligatures/);
  assert.match(html, /Settings scope/);
  assert.match(html, /Rainbow braces/);
  assert.match(html, /Bracket pair guides/);
  assert.match(html, /Rainbow tabs/);
  assert.match(html, /Bram de Haan/);
  assert.match(html, /Live editor theme and typography preview/);

  // Distinct Installed vs Warmed up summary and per-language states
  assert.match(html, /2 of 7 installed · 2 of 7 warmed up/);
  assert.match(html, /Offline/);
  assert.match(html, /Memory/);
  assert.match(html, />Installed</);
  assert.doesNotMatch(html, /Partial \(/);
  assert.match(html, /2 of 9 files cached from warm-up/);
  assert.match(html, />Not installed</);
  assert.match(html, />Warmed up</);
  assert.match(html, />Built-in</);
  assert.match(html, />Sleeping</);
  assert.match(html, />Cold</);
  assert.match(html, />Warming…</);
  assert.match(html, />Rust unavailable</);
  assert.match(html, /Failed to boot/);
  assert.doesNotMatch(
    html,
    /OpenJDK 25 javac WasmGC LSP|Paused while window was inactive|Loading @tsrs\/wasm/,
  );
  assert.match(html, /aria-label="Remove Java 25 offline cache"/);
  assert.match(html, /aria-label="Install Python 3\.14 offline"/);
  assert.match(html, /aria-label="Warm up Python 3\.14"/);
  assert.doesNotMatch(html, /needs an internet connection/);
  assert.doesNotMatch(html, /Standalone IDE|Open standalone IDE/);

  // Web IDE sits under Code while Today and Progress stay top-level in the sidebar
  const workspaceSrc = readFileSync("components/workspace.tsx", "utf8");
  const standaloneSrc = readFileSync("components/standalone-ide.tsx", "utf8");
  const idePageSrc = readFileSync("app/ide/page.tsx", "utf8");
  assert.match(workspaceSrc, /TOP_LEVEL_NAV_IDS\s*=\s*\["today",\s*"history"\]/);
  assert.match(workspaceSrc, /id:\s*"code",\s*\n?\s*label:\s*"Code"/);
  assert.match(workspaceSrc, /id:\s*"ai",\s*\n?\s*label:\s*"AI"/);
  assert.doesNotMatch(
    workspaceSrc.match(/id:\s*"code"[\s\S]*?id:\s*"ai"/)?.[0] ?? "",
    /SIDEBAR_NAV_BY_ID\.history/,
  );
  assert.match(workspaceSrc, /sidebar-nav-section/);
  assert.match(workspaceSrc, /sidebar-nav-heading/);
  assert.match(workspaceSrc, /href:\s*"\/ide"/);
  assert.match(workspaceSrc, /label:\s*"Web IDE"/);
  assert.match(html, /Offline app/);
  assert.match(standaloneSrc, /title="Cue2Code Web IDE"/);
  assert.match(idePageSrc, /title: "Cue2Code Web IDE"/);
  assert.doesNotMatch(standaloneSrc, /browser IDE/i);
  assert.doesNotMatch(idePageSrc, /browser IDE/i);
});

test("runtime status classifiers distinguish warmth and offline cache states accurately", () => {
  assert.equal(classifyRuntimeWarmth("javascript", "JS ready").kind, "built-in");
  assert.equal(classifyRuntimeWarmth("java", "Java ready").kind, "warm");
  assert.equal(classifyRuntimeWarmth("python", "Not loaded").kind, "cold");
  assert.equal(classifyRuntimeWarmth("cpp", "C++23 sleeping").kind, "sleeping");
  assert.equal(classifyRuntimeWarmth("java", "Warming Java index…").kind, "warming");
  assert.equal(classifyRuntimeWarmth("rust", "Checking Rust…").kind, "checking");
  assert.equal(classifyRuntimeWarmth("rust", "Rust unavailable").tone, "warn");

  assert.equal(
    classifyRuntimeInstall({ cacheSupported: false }).kind,
    "unsupported",
  );
  const checkingInstall = classifyRuntimeInstall({
    cacheSupported: true,
    checking: true,
    approxSizeMb: 15,
  });
  assert.equal(checkingInstall.kind, "checking");
  assert.equal(checkingInstall.label, "Checking…");
  assert.equal(checkingInstall.canInstall, false);
  assert.equal(checkingInstall.canRemove, false);
  assert.equal(
    classifyRuntimeInstall({
      cacheSupported: true,
      installing: { completed: 3, total: 9 },
    }).label,
    "Installing… 3/9",
  );
  assert.equal(
    classifyRuntimeInstall({
      cacheSupported: true,
      approxSizeMb: 15,
      status: { language: "java", cachedAssets: 12, totalAssets: 12, ready: true },
    }).kind,
    "installed",
  );
  const partialWarmCache = classifyRuntimeInstall({
    cacheSupported: true,
    approxSizeMb: 11,
    status: { language: "typescript", cachedAssets: 5, totalAssets: 9, ready: false },
  });
  assert.equal(partialWarmCache.kind, "not-installed");
  assert.equal(partialWarmCache.label, "Not installed");
  assert.match(partialWarmCache.description, /5 of 9 files cached from warm-up/);
  assert.equal(
    classifyRuntimeInstall({
      cacheSupported: true,
      approxSizeMb: 37,
      status: { language: "python", cachedAssets: 0, totalAssets: 12, ready: false },
    }).kind,
    "not-installed",
  );
});

test("countAnsweredReflectionChains collapses revisit chains and formatSignalLabel labels checkpoints", () => {
  const attempts = [
    { id: "a1" },
    { id: "a2", revisitOf: { attemptId: "a1", rootAttemptId: "a1" } },
    { id: "a3", revisitOf: { attemptId: "a2", rootAttemptId: "a1" } },
    { id: "b1" },
  ];
  const followups = [
    { attemptId: "a1", hasResponse: true },
    { attemptId: "a2", hasReflectionResponse: true },
    { attemptId: "a3", hasResponse: true },
    { attemptId: "b1", hasResponse: true },
  ];
  assert.equal(countAnsweredReflectionChains(followups, attempts), 2);
  assert.equal(formatSignalLabel("quiet-interval"), "Coding checkpoint");
});

test("WhatsNewButton and release notes track unread updates cleanly", () => {
  assert.equal(unreadReleaseNotesCount(RELEASE_NOTES, null), RELEASE_NOTES.length);
  assert.equal(unreadReleaseNotesCount(RELEASE_NOTES, RELEASE_NOTES[0].id), 0);
  if (RELEASE_NOTES.length >= 2) {
    assert.equal(unreadReleaseNotesCount(RELEASE_NOTES, RELEASE_NOTES[1].id), 1);
  }
  const html = render(createElement(WhatsNewButton, { onNavigate: () => {} }));
  assert.match(html, /class="whats-new-btn"/);
  assert.match(html, /aria-label="What&#x27;s new/);
  assert.doesNotMatch(html, /<span>Updates<\/span>/);
});
