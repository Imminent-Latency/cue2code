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
import { computeMovedPath, parentFolderPath } from "../lib/file-tree";
import { prescriptionPolicyFor } from "../lib/prescription";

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
          label: "HashSet add",
          count: 1,
          createdAt: 100,
          updatedAt: 100,
          isDraft: false,
        },
        {
          id: "t2",
          index: 2,
          label: "New chat",
          count: 0,
          createdAt: 0,
          updatedAt: 0,
          isDraft: true,
        },
      ],
      activeThreadId: "t2",
      onSelectThread: () => {},
      onNewChat: () => {},
      hasVisibleMessages: false,
      messages: null,
      draft: "",
      onDraftChange: () => {},
      onAsk: () => {},
      onStop: () => {},
      editor: mockEditorBinding,
      barActions: createElement("button", { type: "button" }, "Clear"),
    }),
  );
  assert.match(pbHtml, /aria-label="Promptbook"/);
  assert.match(pbHtml, /aria-label="Promptbook chat"/);
  assert.match(pbHtml, /New chat/);
  assert.match(pbHtml, /Clear/);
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

  // No raw Unicode ▶ runnable markers remain; CodeEditor wires IntelliJ-style gutter icons.
  assert.doesNotMatch(read("components/workbench/file-explorer.tsx"), /▶|aoc-entry-tag/);
  assert.doesNotMatch(read("components/workbench/editor-surface.tsx"), /▶|aoc-entry-tag/);
  assert.doesNotMatch(read("components/aoc-workbench.tsx"), /▶/);
  assert.match(read("components/code-editor.tsx"), /findRunnableGutterLines/);
  assert.match(read("components/code-editor.tsx"), /editor-run-glyph/);
  assert.match(read("components/code-editor.tsx"), /GlyphMarginLane\.Left/);
  assert.match(read("components/aoc-workbench.tsx"), /onRunFile=/);
  assert.match(read("components/aoc-workbench.tsx"), /runBusy=\{runBusy\}/);

  // AoC submit bar lives inside Submissions tab rather than TerminalPane bottomSlot.
  const aocSource = read("components/aoc-workbench.tsx");
  const termMatch = aocSource.match(/id:\s*"terminal",\s*title:[\s\S]*?id:\s*"submissions",\s*title:/);
  assert.ok(termMatch, "Expected terminal window before submissions window");
  assert.doesNotMatch(termMatch[0], /bottomSlot=/);
  const subMatch = aocSource.match(/id:\s*"submissions",\s*title:[\s\S]*?id:\s*"help",\s*title:/);
  assert.ok(subMatch, "Expected submissions window before help window");
  assert.match(subMatch[0], /className="aoc-submissions-pane"[\s\S]*?className="aoc-submit-bar"/);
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
