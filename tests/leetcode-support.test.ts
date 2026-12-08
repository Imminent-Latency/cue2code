import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  analyzeLeetCodeSupport,
  extractCppSupportTypes,
  extractJavaSupportTypes,
  isSyntheticJavaLine,
  shiftJavaPosition,
  unshiftJavaPosition,
  unshiftJavaRange,
  wrapCppForLsp,
  wrapJavaForLsp,
} from "../lib/leetcode-support";
import { AttemptStore } from "../lib/store";
import { demoProblem } from "../lib/demo";

function javacAvailable() {
  try {
    const res = spawnSync("javac", ["-version"], { encoding: "utf8" });
    return res.status === 0;
  } catch {
    return false;
  }
}

function compileJavaSource(wrapped: string) {
  const dir = mkdtempSync(path.join(os.tmpdir(), "duo-javac-"));
  try {
    const file = path.join(dir, "Solution.java");
    writeFileSync(file, wrapped, "utf8");
    const res = spawnSync("javac", ["-Xlint:none", file], {
      encoding: "utf8",
    });
    return {
      ok: res.status === 0,
      stderr: res.stderr || "",
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("extractJavaSupportTypes & wrapJavaForLsp support ListNode, TreeNode, Node, interfaces, concrete stubs, and VersionControl", () => {
  const listNodeStarter = `/**
 * Definition for singly-linked list.
 * public class ListNode {
 *     int val;
 *     ListNode next;
 *     ListNode() {}
 *     ListNode(int val) { this.val = val; }
 *     ListNode(int val, ListNode next) { this.val = val; this.next = next; }
 * }
 */
import java.util.Map;
class Solution {
    public ListNode middleNode(ListNode head) {
        ListNode slow = head, fast = head;
        while (fast != null && fast.next != null) {
            slow = slow.next;
            fast = fast.next.next;
        }
        return slow;
    }
}`;
  const wrapped = wrapJavaForLsp(listNodeStarter);
  assert.deepEqual(wrapped.definedTypes, ["ListNode"]);
  assert.equal(wrapped.insertLine, 11);
  assert.ok(wrapped.addedLines >= 5);
  assert.doesNotMatch(wrapped.text, /^public class ListNode/m);
  assert.match(wrapped.text, /^class ListNode \{/m);

  // Shifted user cursor on `return slow;` round-trips accurately
  const userPos = { line: 17, character: 8 };
  const shifted = shiftJavaPosition(userPos, wrapped.insertLine, wrapped.addedLines);
  assert.equal(shifted.line, 17 + wrapped.addedLines);
  assert.deepEqual(
    unshiftJavaPosition(shifted, wrapped.insertLine, wrapped.addedLines),
    userPos,
  );
  assert.equal(
    isSyntheticJavaLine(wrapped.insertLine, wrapped.insertLine, wrapped.addedLines),
    true,
  );
  assert.equal(
    isSyntheticJavaLine(wrapped.insertLine + wrapped.addedLines, wrapped.insertLine, wrapped.addedLines),
    false,
  );

  // Graph Node qualifies java.util.List/ArrayList inside Node without leaking `import java.util.*` into Solution
  const graphNodeCode = `/*
// Definition for a Node.
class Node {
    public int val;
    public List<Node> neighbors;
    public Node() {
        val = 0;
        neighbors = new ArrayList<Node>();
    }
    public Node(int _val) {
        val = _val;
        neighbors = new ArrayList<Node>();
    }
}
*/
class Solution {
    public Node cloneGraph(Node node) {
        return node;
    }
}`;
  const nodeWrapped = wrapJavaForLsp(graphNodeCode);
  assert.deepEqual(nodeWrapped.definedTypes, ["Node"]);
  assert.match(nodeWrapped.text, /java\.util\.List<Node>/);
  assert.match(nodeWrapped.text, /java\.util\.ArrayList<Node>/);
  assert.doesNotMatch(nodeWrapped.text, /^\s*import java\.util\.\*/m);

  // Concrete class with bodyless API signature (`Sea`) and `extends VersionControl`
  const seaCode = `/**
 * // This is Sea's API interface.
 * // You should not implement it, or speculate about its implementation
 * class Sea {
 *     public boolean hasShips(int[] topRight, int[] bottomLeft);
 * }
 */
class Solution {
    public int countShips(Sea sea, int[] topRight, int[] bottomLeft) {
        return sea.hasShips(topRight, bottomLeft) ? 1 : 0;
    }
}`;
  const seaWrapped = wrapJavaForLsp(seaCode);
  assert.deepEqual(seaWrapped.definedTypes, ["Sea"]);
  assert.match(seaWrapped.text, /throw new UnsupportedOperationException\(\);/);

  const versionControlCode = `/* The isBadVersion API is defined in the parent class VersionControl.
      boolean isBadVersion(int version); */
public class Solution extends VersionControl {
    public int firstBadVersion(int n) {
        return isBadVersion(1) ? 1 : n;
    }
}`;
  const vcWrapped = wrapJavaForLsp(versionControlCode);
  assert.deepEqual(vcWrapped.definedTypes, ["VersionControl"]);
  assert.match(vcWrapped.text, /class VersionControl/);
  assert.match(vcWrapped.text, /boolean isBadVersion\(int version\)/);

  // Deleted comment still recovers ListNode via initialSource OR canonical fallback
  const deletedComment = `class Solution {
    public ListNode middleNode(ListNode head) {
        return head;
    }
}`;
  const recovered = wrapJavaForLsp(deletedComment, {
    initialSource: listNodeStarter,
  });
  assert.deepEqual(recovered.definedTypes, ["ListNode"]);
  const fallbackOnly = wrapJavaForLsp(deletedComment);
  assert.deepEqual(fallbackOnly.definedTypes, ["ListNode"]);

  // User-defined ListNode skips synthetic injection completely
  const userDefined = `class ListNode { int val; ListNode next; }\n` + deletedComment;
  const noInject = wrapJavaForLsp(userDefined);
  assert.equal(noInject.addedLines, 0);
  assert.deepEqual(noInject.definedTypes, []);

  // Optional real javac check when JDK is present
  if (javacAvailable()) {
    assert.equal(compileJavaSource(wrapped.text).ok, true);
    assert.equal(compileJavaSource(nodeWrapped.text).ok, true);
    assert.equal(compileJavaSource(seaWrapped.text).ok, true);
    assert.equal(compileJavaSource(vcWrapped.text).ok, true);

    // Exact paused Middle of the Linked List user code: ListNode itself resolves,
    // while `while (ListNode.next != null)` produces the genuine static-context error at line 17!
    const pausedBug = `/**
 * Definition for singly-linked list.
 * public class ListNode {
 *     int val;
 *     ListNode next;
 *     ListNode() {}
 *     ListNode(int val) { this.val = val; }
 *     ListNode(int val, ListNode next) { this.val = val; this.next = next; }
 * }
 */
class Solution {
    public ListNode middleNode(ListNode head) {
        int size = Integer.MIN_VALUE;
        ListNode curr = head;
        ListNode midpt = null;

        while (ListNode.next != null) {

        }
        return midpt;
    }
}`;
    const bugWrap = wrapJavaForLsp(pausedBug);
    const compiled = compileJavaSource(bugWrap.text);
    assert.equal(compiled.ok, false);
    assert.doesNotMatch(compiled.stderr, /cannot find symbol[\s\S]*class ListNode/);
    assert.match(compiled.stderr, /non-static variable next/);
    const lineMatch = /Solution\.java:(\d+):/.exec(compiled.stderr);
    assert.ok(lineMatch, `Expected javac line in: ${compiled.stderr}`);
    const unshiftedLine = unshiftJavaRange(
      {
        start: { line: Number(lineMatch[1]) - 1, character: 0 },
        end: { line: Number(lineMatch[1]) - 1, character: 10 },
      },
      bugWrap.insertLine,
      bugWrap.addedLines,
    ).start.line;
    assert.equal(unshiftedLine + 1, 17);
  }
});

test("extractCppSupportTypes & wrapCppForLsp support line comments, deleted comments, API forward decls, and canonical fallbacks", () => {
  const apiStarter = `// The API isBadVersion is defined for you.
// bool isBadVersion(int version);

class Solution {
public:
    int firstBadVersion(int n) {
        return isBadVersion(1) ? 1 : n;
    }
};`;
  const apiWrap = wrapCppForLsp(apiStarter);
  assert.match(apiWrap.text, /^bool isBadVersion\(int version\);/m);
  assert.ok(apiWrap.lineOffset > 0);

  const deletedList = `class Solution {
public:
    ListNode* middleNode(ListNode* head) {
        return head;
    }
};`;
  const cppFallback = extractCppSupportTypes(deletedList);
  assert.deepEqual(cppFallback.definedTypes, ["ListNode"]);
  assert.match(cppFallback.code, /struct ListNode/);
});

test("analyzeLeetCodeSupport clears known types and reports truly unresolved custom types; AttemptStore persists supportCode", async () => {
  const known = analyzeLeetCodeSupport(
    `/**
 * public class ListNode { int val; ListNode next; }
 */
class Solution {
    public ListNode f(ListNode head) { return head; }
}`,
    "java",
  );
  assert.deepEqual(known.unresolvedTypes, []);
  assert.ok(known.definedTypes.includes("ListNode"));

  const exotic = analyzeLeetCodeSupport(
    `class Solution {
    public CustomWidget build(WidgetSpec spec, java.util.List<Integer> ids) {
        return null;
    }
}`,
    "java",
  );
  assert.deepEqual(exotic.unresolvedTypes, ["CustomWidget", "WidgetSpec"]);

  const db = await AttemptStore.open(":memory:");
  try {
    const linkedProblem = {
      ...demoProblem,
      questionId: "876",
      questionFrontendId: "876",
      title: "Middle of the Linked List",
      titleSlug: "middle-of-the-linked-list",
      javaStarter: `/**
 * Definition for singly-linked list.
 * public class ListNode {
 *     int val;
 *     ListNode next;
 *     ListNode() {}
 *     ListNode(int val) { this.val = val; }
 *     ListNode(int val, ListNode next) { this.val = val; this.next = next; }
 * }
 */
class Solution {
    public ListNode middleNode(ListNode head) {
        return head;
    }
}`,
    };
    const attempt = await db.create(linkedProblem, 60_000, false, undefined, "java");
    assert.ok(
      attempt.problem.supportCode?.java?.includes("class ListNode"),
      "Expected AttemptStore.create to persist extracted ListNode supportCode",
    );
  } finally {
    await db.close();
  }
});
