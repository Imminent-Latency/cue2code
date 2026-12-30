import { test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import {
  CppLspServer,
  cppLsp,
  extractLeetCodeCommentedTypes,
  wrapCppForLsp,
} from "../lib/cpp-lsp";
import { shouldOfferSnippets } from "../lib/cpp-snippets";
import {
  extractBrowserCppCodeActionEdits,
  resolveStableBrowserCppPrelude,
  sanitizeBrowserCppCompletionResult,
} from "../lib/cpp";
import { GET, POST } from "../app/api/cpp/lsp/route";

test("extractLeetCodeCommentedTypes extracts commented LeetCode structs without duplicating defined ones", () => {
  const listNodeStarter = `/**
 * Definition for singly-linked list.
 * struct ListNode {
 *     int val;
 *     ListNode *next;
 *     ListNode() : val(0), next(nullptr) {}
 *     ListNode(int x) : val(x), next(nullptr) {}
 *     ListNode(int x, ListNode *next) : val(x), next(next) {}
 * };
 */
class Solution {
public:
    ListNode* reverseList(ListNode* head) {
        return head;
    }
};`;
  const extracted = extractLeetCodeCommentedTypes(listNodeStarter);
  assert.match(extracted, /struct ListNode \{/);
  assert.match(extracted, /ListNode \*next;/);

  const wrapped = wrapCppForLsp(listNodeStarter);
  assert.ok(wrapped.lineOffset > 0);
  assert.equal(
    wrapped.text.split("\n")[wrapped.lineOffset],
    "/**",
  );

  // If ListNode is already defined outside comments, do not extract it again.
  const alreadyDefined = `struct ListNode { int val; };\n` + listNodeStarter;
  assert.equal(extractLeetCodeCommentedTypes(alreadyDefined), "");
});

test("CppLspServer supports C++23 diagnostics, exact line offsets, completion, and hover", async () => {
  const lsp = new CppLspServer();
  try {
    const status = await lsp.prepare();
    assert.equal(status.ready, true);
    assert.equal(status.standard, "c++23");
    assert.match(status.detail ?? "", /-std=c\+\+23/);

    const validWithListNode = `/**
 * Definition for singly-linked list.
 * struct ListNode {
 *     int val;
 *     ListNode *next;
 *     ListNode() : val(0), next(nullptr) {}
 * };
 */
class Solution {
public:
    int solve(ListNode* head, vector<int>& nums) {
        ranges::sort(nums);
        unordered_map<int, int> seen;
        seen[0] = head ? head->val : 0;
        return static_cast<int>(nums.size()) + seen[0];
    }
};`;
    const okDiags = await lsp.diagnostics(validWithListNode);
    assert.deepEqual(okDiags, []);

    const stdDiags = await lsp.diagnostics(
      `class Solution {\npublic:\n    static_assert(__cplusplus == 202302L);\n    int solve() { return 0; }\n};`,
    );
    assert.deepEqual(stdDiags, []);

    // Intentional error on line 14 (0-based line 13) after commented ListNode block.
    const invalid = validWithListNode.replace("nums.size()", "nums.siz()");
    const errDiags = await lsp.diagnostics(invalid);
    assert.ok(errDiags.length > 0, "Expected clangd diagnostic for nums.siz()");
    assert.equal(errDiags[0].range.start.line, 14);
    assert.match(errDiags[0].message, /siz/);

    const completionCode = `class Solution {
public:
    int solve(vector<int>& nums) {
        nums.
    }
};`;
    const comp = await lsp.completion(completionCode, { line: 3, character: 13 });
    assert.ok(
      comp.items.some((i) => String(i.label).includes("push_back")),
      "Expected vector<int>::push_back in clangd completions",
    );

    const inspectCode = `class Solution {
public:
    int solve(vector<int>& nums) {
        return static_cast<int>(nums.size());
    }
};`;
    const info = await lsp.inspect(inspectCode, { line: 3, character: 38 });
    assert.ok(info.hover, "Expected hover info for vector::size");
    assert.match(JSON.stringify(info.hover), /size/);

    // Regression: completion() followed by diagnostics() on identical text must resolve
    // immediately from cached publishDiagnostics rather than stalling for 12s.
    const sameCompCode = `class Solution {
public:
    int solve(vector<int>& nums) {
        return static_cast<int>(nums.siz());
    }
};`;
    await lsp.completion(sameCompCode, { line: 3, character: 39 });
    await new Promise((r) => setTimeout(r, 400));
    const t0 = Date.now();
    const cachedDiags = await lsp.diagnostics(sameCompCode);
    const elapsed = Date.now() - t0;
    assert.ok(elapsed < 2000, `Expected fast diagnostics after completion, took ${elapsed}ms`);
    assert.ok(cachedDiags.some((d) => /siz/.test(d.message)));

    // Quick-fix code action test: pointer '.' -> '->'
    const ptrCode = `class Solution {
public:
    int solve(vector<int>* nums) {
        return static_cast<int>(nums.size());
    }
};`;
    const ptrDiags = await lsp.diagnostics(ptrCode);
    assert.ok(ptrDiags.length > 0);
    const actions = await lsp.codeActions(ptrCode, ptrDiags[0].range, ptrDiags);
    assert.ok(
      actions.some((a: any) => /->/.test(a.title)),
      `Expected '->' quick fix in ${JSON.stringify(actions)}`,
    );
  } finally {
    await lsp.close();
  }
});

test("C++ LSP API rejects foreign origins and invalid methods before running clangd", async () => {
  try {
    const foreignGet = new Request("http://127.0.0.1:4318/api/cpp/lsp", {
      method: "GET",
      headers: {
        host: "127.0.0.1:4318",
        origin: "https://elsewhere.example",
      },
    });
    assert.equal((await GET(foreignGet)).status, 400);

    const foreignPost = new Request("http://127.0.0.1:4318/api/cpp/lsp", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        origin: "https://elsewhere.example",
        "content-type": "application/json",
      },
      body: JSON.stringify({ method: "prepare" }),
    });
    assert.equal((await POST(foreignPost)).status, 400);

    const badMethod = new Request("http://127.0.0.1:4318/api/cpp/lsp", {
      method: "POST",
      headers: {
        host: "127.0.0.1:4318",
        origin: "http://127.0.0.1:4318",
        "content-type": "application/json",
      },
      body: JSON.stringify({ method: "shell" }),
    });
    assert.equal((await POST(badMethod)).status, 400);
  } finally {
    await cppLsp().close();
  }
});

test("shouldOfferSnippets suppresses snippets after ::, ., and -> member/scope operators", () => {
  assert.equal(shouldOfferSnippets("        std::"), false);
  assert.equal(shouldOfferSnippets("        ptr->"), false);
  assert.equal(shouldOfferSnippets("        v."), false);
  assert.equal(shouldOfferSnippets("        "), true);
  assert.equal(shouldOfferSnippets("        sort("), true);
});

test("clangd completion on std::cout omits duplicate std:: and omits #include edits", async () => {
  const server = new CppLspServer();
  try {
    const status = await server.prepare();
    if (!status.ready) return;

    const code = [
      "class Solution {",
      "public:",
      "    void greet() {",
      "        std::cou",
      "    }",
      "};",
      "",
    ].join("\n");

    await server.diagnostics(code);
    const completion = (await server.completion(code, { line: 3, character: 16 })) as {
      items?: Array<{
        label?: string;
        insertText?: string;
        textEdit?: { newText?: string };
        additionalTextEdits?: Array<{ newText?: string }>;
      }>;
    };
    const items = Array.isArray(completion) ? completion : (completion.items ?? []);
    const coutItem = items.find((item) => item.label?.includes("cout"));
    assert.ok(coutItem, "Expected clangd to suggest cout after std::cou");
    assert.equal(coutItem.textEdit?.newText ?? coutItem.insertText, "cout");
    assert.equal(
      (coutItem.additionalTextEdits ?? []).some((e: { newText?: string }) =>
        e.newText?.includes("#include"),
      ),
      false,
    );
  } finally {
    await server.close();
  }
});

test("CppLspServer resolves ListNode after deleted comment via supportContext and line-commented API declarations", async () => {
  const server = new CppLspServer();
  try {
    const status = await server.prepare();
    if (!status.ready) return;

    const initialListStarter = `/**
 * struct ListNode {
 *     int val;
 *     ListNode *next;
 *     ListNode() : val(0), next(nullptr) {}
 * };
 */
class Solution {
public:
    ListNode* middleNode(ListNode* head) {
        return head;
    }
};`;
    const withoutComment = `class Solution {
public:
    ListNode* middleNode(ListNode* head) {
        return head ? head->next : nullptr;
    }
};`;
    const diags = await server.diagnostics(withoutComment, {
      initialSource: initialListStarter,
    });
    assert.deepEqual(diags, []);

    const versionControlCode = `// The API isBadVersion is defined for you.
// bool isBadVersion(int version);
class Solution {
public:
    int firstBadVersion(int n) {
        return isBadVersion(1) ? 1 : n;
    }
};`;
    const vcDiags = await server.diagnostics(versionControlCode);
    assert.deepEqual(vcDiags, []);
  } finally {
    await server.close();
  }
});

test("close() stops a clangd that ignores SIGTERM", { skip: process.platform === "win32" }, async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "cue2code-stubborn-clangd-"));
  const pidFile = path.join(dir, "pid");
  const binary = path.join(dir, "clangd");
  // The ignored signal stays ignored after exec, so `sleep` survives SIGTERM too.
  writeFileSync(
    binary,
    `#!/bin/sh\n[ "$1" = "--version" ] && echo "clangd fake" && exit 0\ntrap '' TERM\necho $$ > "${pidFile}.tmp" && mv "${pidFile}.tmp" "${pidFile}"\nexec sleep 30\n`,
  );
  chmodSync(binary, 0o755);
  const previous = process.env.C2C_CLANGD_BIN;
  process.env.C2C_CLANGD_BIN = binary;
  let pid = 0;
  const alive = () => {
    try {
      return process.kill(pid, 0);
    } catch {
      return false;
    }
  };
  t.after(() => {
    if (pid && alive()) process.kill(pid, "SIGKILL");
    if (previous === undefined) delete process.env.C2C_CLANGD_BIN;
    else process.env.C2C_CLANGD_BIN = previous;
    rmSync(dir, { recursive: true, force: true });
  });

  const server = new CppLspServer();
  const startup = server.prepare().catch(() => {});
  // Real process start and exit, so these poll real time.
  for (let i = 0; i < 250 && !existsSync(pidFile); i++) await sleep(20);
  pid = Number(readFileSync(pidFile, "utf8"));
  assert.ok(alive());

  await server.close();
  await startup;
  for (let i = 0; i < 100 && alive(); i++) await sleep(20);
  assert.equal(alive(), false);
});

test("CppLspServer ping() verifies live clangd and restarts if exited, and cooldown() respects minIdleMs", async () => {
  const server = new CppLspServer();
  try {
    const status = await server.prepare();
    if (!status.ready) return;

    // Recent activity skips cooldown when minIdleMs is positive.
    const kept = server.cooldown(60_000);
    assert.equal(kept.ready, true);
    assert.equal(kept.state, "C++23 ready");

    // Live ping succeeds.
    const pinged = await server.ping();
    assert.equal(pinged.ready, true);
    assert.equal(pinged.state, "C++23 ready");

    // Zero minIdleMs puts clangd into sleeping cold state.
    const slept = server.cooldown(0);
    assert.equal(slept.ready, false);
    assert.equal(slept.state, "C++23 sleeping");

    // Ping after cooldown warms a fresh clangd process back up.
    const woken = await server.ping();
    assert.equal(woken.ready, true);
    assert.equal(woken.state, "C++23 ready");
  } finally {
    await server.close();
  }
});

test("browser clangd helpers stabilize prelude, strip single-file includes, and extract documentChanges", () => {
  const starter = `/**
 * struct ListNode {
 *     int val;
 *     ListNode *next;
 * };
 */
class Solution {
public:
    ListNode* reverseList(ListNode* head) { return head; }
};`;
  const r1 = resolveStableBrowserCppPrelude(starter, { initialSource: starter });
  const editedCommentAndBody = `${starter}\n// user note added\n// struct Fake { int x; };`;
  const r2 = resolveStableBrowserCppPrelude(
    editedCommentAndBody,
    { initialSource: starter },
    r1.cache,
  );
  assert.equal(r2.prelude, r1.prelude);

  // Uncommenting/redeclaring ListNode updates the prelude safely without duplicating ListNode.
  const redefined = `struct ListNode { int val; };\nclass Solution {};`;
  const r3 = resolveStableBrowserCppPrelude(
    redefined,
    { initialSource: starter },
    r2.cache,
  );
  assert.notEqual(r3.prelude, r1.prelude);
  assert.equal(/\bstruct ListNode\b/.test(r3.prelude), false);

  const rawCompletions = {
    isIncomplete: false,
    items: [
      {
        label: "vector",
        additionalTextEdits: [
          { range: { start: { line: 0, character: 0 }, end: { line: 0, character: 0 } }, newText: "#include <vector>\n" },
          { range: { start: { line: 1, character: 0 }, end: { line: 1, character: 0 } }, newText: "std::" },
        ],
      },
    ],
  };
  const singleFile = sanitizeBrowserCppCompletionResult(rawCompletions, false);
  assert.equal(singleFile.items[0].additionalTextEdits.length, 1);
  assert.equal(singleFile.items[0].additionalTextEdits[0].newText, "std::");

  const workspaceMode = sanitizeBrowserCppCompletionResult(rawCompletions, true);
  assert.equal(workspaceMode.items[0].additionalTextEdits.length, 2);

  const edits = extractBrowserCppCodeActionEdits(
    {
      title: "Fix",
      edit: {
        documentChanges: [
          {
            textDocument: { uri: "file:///workspace/main.cpp", version: 1 },
            edits: [{ newText: "std::vector<int>" }],
          },
          {
            textDocument: { uri: "file:///workspace/other.cpp", version: 1 },
            edits: [{ newText: "ignore" }],
          },
        ],
      },
    },
    "file:///workspace/main.cpp",
  );
  assert.deepEqual(edits, [{ newText: "std::vector<int>" }]);
});
