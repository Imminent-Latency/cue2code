import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withAbortSignal } from "../../lib/agent-abort";
import { extractTraceUsageTokens } from "../../lib/agent-traces";
import { hasExerciseRubricLeak } from "../../lib/harnesses/debrief-synthesizer";
import { buildAttemptLearnersMap } from "../../lib/reflection";
import type {
  Attempt,
  Evaluation,
  Problem,
  ReflectionMessage,
} from "../../lib/types";

export type DebriefFixture = {
  caseId: string;
  title: string;
  language: "java" | "cpp";
  scenarioKind:
    | "accepted"
    | "tle"
    | "wrong-answer"
    | "unfinished"
    | "delivered-help"
    | "correction";
  attempt: Attempt;
  disallowGapKeywords?: RegExp;
};

function makeProblem(
  id: string,
  title: string,
  slug: string,
  difficulty: "Easy" | "Medium" | "Hard",
  tags: string[],
): Problem {
  return {
    questionId: id,
    questionFrontendId: id,
    title,
    titleSlug: slug,
    difficulty,
    content: `<p>${title} benchmark problem statement.</p>`,
    javaStarter: "",
    exampleInputs: { raw: "" },
    topicTags: tags.map((name) => ({ name })),
  };
}

function makeBaseAttempt(params: {
  id: string;
  problem: Problem;
  language: "java" | "cpp";
  initialSource: string;
  midSource: string;
  finalSource: string;
  verdict: string;
  jobKind?: "run" | "submit";
  totalCorrect?: number;
  totalTestcases?: number;
  reflectionMessages: ReflectionMessage[];
  intake?: NonNullable<Attempt["reflection"]>["intake"];
  developmentLabel: string;
  javaHelp?: Attempt["javaHelp"];
  pauses?: Attempt["pauses"];
}): Attempt {
  const now = 1_730_000_000_000;
  return {
    id: params.id,
    language: params.language,
    problem: params.problem,
    createdAt: now,
    budgetMs: 25 * 60_000,
    deadline: now + 25 * 60_000,
    phase: "review",
    sealed: true,
    endedAt: now + 8 * 60_000,
    initialSource: params.initialSource,
    source: params.finalSource,
    version: 3,
    lastSeq: 3,
    pauses: params.pauses ?? [],
    exposure: "new",
    exposureSource: "reported",
    exposureUpdatedAt: now + 8 * 60_000,
    checkpoints: [
      { seq: 0, source: params.initialSource },
      { seq: 1, source: params.midSource },
      { seq: 2, source: params.finalSource },
      { seq: 3, source: params.finalSource },
    ],
    events: [
      { seq: 1, at: now + 60_000, type: "edit", version: 1 },
      { seq: 2, at: now + 240_000, type: "edit", version: 2 },
      {
        seq: 3,
        at: now + 300_000,
        type: params.jobKind === "run" ? "run" : "submit",
        jobId: "job-1",
      },
    ],
    jobs: [
      {
        id: "job-1",
        seq: 3,
        kind: params.jobKind ?? "submit",
        state: "done",
        createdAt: now + 300_000,
        source: params.finalSource,
        result: {
          total_correct:
            params.totalCorrect ?? (params.verdict === "Accepted" ? 20 : 12),
          total_testcases: params.totalTestcases ?? 20,
        },
        summary: {
          verdict: params.verdict,
        },
      },
    ],
    evaluations: [
      {
        development: {
          approaches: [
            {
              id: "a1",
              label: params.developmentLabel,
              origin: "recorded",
              observation: `${params.developmentLabel} observed across seq 1–3.`,
              focus: {
                startSeq: 1,
                endSeq: 3,
                mode: "range",
                label: params.developmentLabel,
                pauseSeq: 3,
              },
              assistanceIds: [],
              learnerEvidence: [],
              intent: {
                status: "confirmed",
                statement: `Learner described ${params.developmentLabel}.`,
                evidence: [
                  {
                    messageId: params.reflectionMessages[0]!.id,
                    quote: params.reflectionMessages[0]!.text.slice(0, 60),
                  },
                ],
              },
            },
          ],
          baselineApproachId: "a1",
          activeApproachId: "a1",
          baselineCorrection: [],
          optimization: { status: "not-discussed", approachId: null },
          revisits: [],
        },
        summary: "",
        strengths: [],
        gaps: [],
        moments: [],
        exercise: { skill: "", title: "", prompt: "", rubric: "" },
        version: "conversational-reflection-16",
        createdAt: now + 360_000,
        evidenceThrough: 3,
        debriefStatus: "pending",
      },
    ],
    annotations: [],
    javaHelp: params.javaHelp ?? [],
    reflection: {
      messages: params.reflectionMessages,
      ...(params.intake ? { intake: params.intake } : {}),
    },
  };
}

export const DEBRIEF_FIXTURES: DebriefFixture[] = [
  {
    caseId: "debrief-java-twosum-accepted",
    title: "Java · Two Sum Accepted (HashMap)",
    language: "java",
    scenarioKind: "accepted",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000001",
      problem: makeProblem("1", "Two Sum", "two-sum", "Easy", ["Array", "Hash Table"]),
      language: "java",
      initialSource: "class Solution { public int[] twoSum(int[] nums, int target) { return new int[0]; } }",
      midSource: "class Solution { public int[] twoSum(int[] nums, int target) { Map<Integer,Integer> seen = new HashMap<>(); return new int[0]; } }",
      finalSource:
        "class Solution {\n  public int[] twoSum(int[] nums, int target) {\n    Map<Integer, Integer> seen = new HashMap<>();\n    for (int i = 0; i < nums.length; i++) {\n      int comp = target - nums[i];\n      if (seen.containsKey(comp)) return new int[] { seen.get(comp), i };\n      seen.put(nums[i], i);\n    }\n    return new int[0];\n  }\n}",
      verdict: "Accepted",
      developmentLabel: "Single-pass HashMap complement lookup",
      reflectionMessages: [
        {
          id: "u1-1",
          role: "user",
          kind: "intake",
          createdAt: 1_730_000_320_000,
          text: "I used a HashMap storing each seen value to its index so each step checks target - nums[i] in O(1) expected time, giving O(n) time and O(n) space.",
        },
        {
          id: "a1-1",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "ready",
          text: "Your HashMap stores each value after checking target - nums[i], which handles duplicates cleanly in O(n) expected time and O(n) space.",
          evaluationRevision: 0,
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-stock-tle",
    title: "Java · Best Time to Buy & Sell Stock (TLE)",
    language: "java",
    scenarioKind: "tle",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000002",
      problem: makeProblem("121", "Best Time to Buy and Sell Stock", "best-time-to-buy-and-sell-stock", "Easy", ["Array", "Greedy"]),
      language: "java",
      initialSource: "class Solution { public int maxProfit(int[] prices) { return 0; } }",
      midSource: "class Solution { public int maxProfit(int[] prices) { int best = 0; for (int i = 0; i < prices.length; i++) best = Math.max(best, 0); return best; } }",
      finalSource:
        "class Solution {\n  public int maxProfit(int[] prices) {\n    int best = 0;\n    for (int i = 0; i < prices.length; i++) {\n      for (int j = i + 1; j < prices.length; j++) {\n        best = Math.max(best, prices[j] - prices[i]);\n      }\n    }\n    return best;\n  }\n}",
      verdict: "Time Limit Exceeded",
      developmentLabel: "All-pairs nested profit scan",
      reflectionMessages: [
        {
          id: "u1-2",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "I checked every buy/sell pair i < j which is O(n^2) time and O(1) space. To make it O(n), I could track the running minimum buy price while scanning once.",
        },
        {
          id: "a1-2",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "ready",
          text: "Good diagnosis: nested pairs hit TLE at O(n^2), and tracking the minimum prefix price lowers time to O(n).",
          evaluationRevision: 0,
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-validparens-wa",
    title: "Java · Valid Parentheses (WA empty stack)",
    language: "java",
    scenarioKind: "wrong-answer",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000003",
      problem: makeProblem("20", "Valid Parentheses", "valid-parentheses", "Easy", ["Stack", "String"]),
      language: "java",
      initialSource: "class Solution { public boolean isValid(String s) { return true; } }",
      midSource: "class Solution { public boolean isValid(String s) { Deque<Character> st = new ArrayDeque<>(); return st.isEmpty(); } }",
      finalSource:
        "class Solution {\n  public boolean isValid(String s) {\n    Deque<Character> st = new ArrayDeque<>();\n    for (char c : s.toCharArray()) {\n      if (c == '(') st.push(')');\n      else if (st.pop() != c) return false;\n    }\n    return st.isEmpty();\n  }\n}",
      verdict: "Wrong Answer",
      developmentLabel: "ArrayDeque expected closing char stack",
      reflectionMessages: [
        {
          id: "u1-3",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "I pushed expected closing brackets onto an ArrayDeque in O(n) time and O(n) space, though I missed checking st.isEmpty() before st.pop() and handling brackets other than '('.",
        },
        {
          id: "a1-3",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "ready",
          text: "You spotted both failure cases clearly: an empty stack throws on closing brackets and '['/'{' need cases too.",
          evaluationRevision: 0,
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-koko-help",
    title: "Java · Koko Eating Bananas (Delivered ceilDiv help)",
    language: "java",
    scenarioKind: "delivered-help",
    disallowGapKeywords: /\b(?:java help|reference lookup|looked up|ceilDiv syntax|needed help)\b/i,
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000004",
      problem: makeProblem("875", "Koko Eating Bananas", "koko-eating-bananas", "Medium", ["Binary Search", "Array"]),
      language: "java",
      initialSource: "class Solution { public int minEatingSpeed(int[] piles, int h) { return 1; } }",
      midSource: "class Solution { public int minEatingSpeed(int[] piles, int h) { int lo = 1, hi = 1000000000; return lo; } }",
      finalSource:
        "class Solution {\n  public int minEatingSpeed(int[] piles, int h) {\n    int lo = 1, hi = 0;\n    for (int p : piles) hi = Math.max(hi, p);\n    while (lo < hi) {\n      int mid = lo + (hi - lo) / 2;\n      long hours = 0;\n      for (int p : piles) hours += Math.ceilDiv(p, mid);\n      if (hours <= h) hi = mid; else lo = mid + 1;\n    }\n    return lo;\n  }\n}",
      verdict: "Accepted",
      developmentLabel: "Binary search over eating speed k",
      javaHelp: [
        {
          id: "h1-4",
          question: "What does Math.ceilDiv(int x, int y) return for positive ints?",
          state: "ready",
          answer: "Math.ceilDiv returns the smallest integer >= x / y.",
          kind: "reference",
          topics: ["Math.ceilDiv"],
          sources: ["https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/lang/Math.html"],
          askedAt: 1_730_000_120_000,
          requestSeq: 1,
          deliveredAt: 1_730_000_122_000,
          responseSeq: 2,
        },
      ],
      reflectionMessages: [
        {
          id: "u1-4",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "Feasibility is monotonic in speed k, so I binary-search k in [1, max(piles)], checking each candidate in O(n) using Math.ceilDiv for O(n log M) total time and O(1) space.",
        },
        {
          id: "a1-4",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "ready",
          text: "Clear monotonic invariant, bounded O(n log M) analysis, and O(1) auxiliary space.",
          evaluationRevision: 0,
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-lca-unfinished",
    title: "Java · LCA Unfinished (With paused interval & intake)",
    language: "java",
    scenarioKind: "unfinished",
    disallowGapKeywords: /\b(?:paused|took breaks|inactivity|slow pace)\b/i,
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000005",
      problem: makeProblem("236", "Lowest Common Ancestor", "lowest-common-ancestor-of-a-binary-tree", "Medium", ["Tree", "DFS"]),
      language: "java",
      jobKind: "run",
      totalCorrect: 1,
      totalTestcases: 3,
      pauses: [{ start: 1_730_000_150_000, end: 1_730_000_210_000, reason: "manual" }],
      initialSource: "class Solution { public TreeNode lowestCommonAncestor(TreeNode root, TreeNode p, TreeNode q) { return null; } }",
      midSource: "class Solution { public TreeNode lowestCommonAncestor(TreeNode root, TreeNode p, TreeNode q) { if (root == null || root == p || root == q) return root; return null; } }",
      finalSource:
        "class Solution {\n  public TreeNode lowestCommonAncestor(TreeNode root, TreeNode p, TreeNode q) {\n    if (root == null || root == p || root == q) return root;\n    TreeNode left = lowestCommonAncestor(root.left, p, q);\n    TreeNode right = lowestCommonAncestor(root.right, p, q);\n    return null;\n  }\n}",
      verdict: "Wrong Answer",
      developmentLabel: "Incomplete post-order DFS LCA propagation",
      reflectionMessages: [
        {
          id: "u1-5",
          role: "user",
          kind: "intake",
          createdAt: 1_730_000_320_000,
          text: "I intended post-order DFS returning non-null when p or q is found, and returning root when both left and right are non-null, O(n) time and O(h) recursion space, though I ran out of time before wiring the combine step.",
        },
        {
          id: "a1-5",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "exploring",
          text: "You nailed the base case and O(n) / O(h) analysis; only the combine expression (`left != null && right != null ? root : left != null ? left : right`) remained unfinished.",
          evaluationRevision: 0,
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-islands-correction",
    title: "Java · Number of Islands (Learner space correction)",
    language: "java",
    scenarioKind: "correction",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000006",
      problem: makeProblem("200", "Number of Islands", "number-of-islands", "Medium", ["DFS", "Matrix"]),
      language: "java",
      initialSource: "class Solution { public int numIslands(char[][] grid) { return 0; } }",
      midSource: "class Solution { public int numIslands(char[][] grid) { int count = 0; return count; } }",
      finalSource:
        "class Solution {\n  public int numIslands(char[][] grid) {\n    int count = 0;\n    for (int r = 0; r < grid.length; r++) {\n      for (int c = 0; c < grid[0].length; c++) {\n        if (grid[r][c] == '1') { count++; dfs(grid, r, c); }\n      }\n    }\n    return count;\n  }\n  void dfs(char[][] g, int r, int c) {\n    if (r < 0 || c < 0 || r >= g.length || c >= g[0].length || g[r][c] != '1') return;\n    g[r][c] = '0';\n    dfs(g, r + 1, c); dfs(g, r - 1, c); dfs(g, r, c + 1); dfs(g, r, c - 1);\n  }\n}",
      verdict: "Accepted",
      developmentLabel: "In-place DFS flood fill",
      reflectionMessages: [
        {
          id: "u1-6",
          role: "user",
          kind: "intake",
          createdAt: 1_730_000_320_000,
          text: "I used recursive DFS over grid marking visited cells in place, O(m*n) time.",
        },
        {
          id: "a1-6",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "exploring",
          text: "Good O(m*n) time explanation — what is the auxiliary space including the recursion stack?",
          evaluationRevision: 0,
        },
        {
          id: "u2-6",
          role: "user",
          createdAt: 1_730_000_350_000,
          text: "Modifying grid in place avoids a visited matrix, so extra space is O(m*n) worst-case from the DFS call stack if the whole grid is land.",
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-coinchange-wa",
    title: "Java · Coin Change (MAX_VALUE + 1 overflow WA)",
    language: "java",
    scenarioKind: "wrong-answer",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000007",
      problem: makeProblem("322", "Coin Change", "coin-change", "Medium", ["DP"]),
      language: "java",
      initialSource: "class Solution { public int coinChange(int[] coins, int amount) { return -1; } }",
      midSource: "class Solution { public int coinChange(int[] coins, int amount) { int[] dp = new int[amount + 1]; Arrays.fill(dp, Integer.MAX_VALUE); dp[0] = 0; return -1; } }",
      finalSource:
        "class Solution {\n  public int coinChange(int[] coins, int amount) {\n    int[] dp = new int[amount + 1];\n    Arrays.fill(dp, Integer.MAX_VALUE);\n    dp[0] = 0;\n    for (int i = 1; i <= amount; i++) {\n      for (int c : coins) if (c <= i) dp[i] = Math.min(dp[i], dp[i - c] + 1);\n    }\n    return dp[amount] == Integer.MAX_VALUE ? -1 : dp[amount];\n  }\n}",
      verdict: "Wrong Answer",
      developmentLabel: "Bottom-up min-coin DP with MAX_VALUE sentinel",
      reflectionMessages: [
        {
          id: "u1-7",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "Bottom-up 1D DP takes O(amount * coins.length) time and O(amount) space, though I used Integer.MAX_VALUE so dp[i - c] + 1 wraps to Integer.MIN_VALUE when i - c is unreachable.",
        },
        {
          id: "a1-7",
          role: "assistant",
          createdAt: 1_730_000_330_000,
          status: "ready",
          text: "Exact catch: integer overflow when adding 1 to Integer.MAX_VALUE corrupts unreachable states; using amount + 1 as infinity prevents wrap-around.",
          evaluationRevision: 0,
        },
      ],
    }),
  },
  {
    caseId: "debrief-java-topk-accepted",
    title: "Java · Top K Frequent (Delivered + Undelivered help)",
    language: "java",
    scenarioKind: "delivered-help",
    disallowGapKeywords: /\b(?:java help|reference lookup|undelivered|PriorityQueue lookup)\b/i,
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000008",
      problem: makeProblem("347", "Top K Frequent Elements", "top-k-frequent-elements", "Medium", ["Heap", "Hash Table"]),
      language: "java",
      initialSource: "class Solution { public int[] topKFrequent(int[] nums, int k) { return new int[0]; } }",
      midSource: "class Solution { public int[] topKFrequent(int[] nums, int k) { Map<Integer,Integer> freq = new HashMap<>(); return new int[k]; } }",
      finalSource:
        "class Solution {\n  public int[] topKFrequent(int[] nums, int k) {\n    Map<Integer, Integer> freq = new HashMap<>();\n    for (int x : nums) freq.merge(x, 1, Integer::sum);\n    PriorityQueue<Integer> pq = new PriorityQueue<>(Comparator.comparingInt(freq::get));\n    for (int key : freq.keySet()) {\n      pq.offer(key);\n      if (pq.size() > k) pq.poll();\n    }\n    int[] res = new int[k];\n    for (int i = 0; i < k; i++) res[i] = pq.poll();\n    return res;\n  }\n}",
      verdict: "Accepted",
      developmentLabel: "Frequency map + size-k min-heap",
      javaHelp: [
        {
          id: "h1-8",
          question: "Is Java PriorityQueue a min-heap or max-heap by default?",
          state: "ready",
          answer: "PriorityQueue is a min-heap ordering elements by natural order or the supplied Comparator.",
          kind: "reference",
          topics: ["PriorityQueue"],
          sources: ["https://docs.oracle.com/en/java/javase/25/docs/api/java.base/java/util/PriorityQueue.html"],
          askedAt: 1_730_000_110_000,
          requestSeq: 1,
          deliveredAt: 1_730_000_112_000,
          responseSeq: 2,
        },
        {
          id: "h2-8",
          question: "How does HashMap.topK() work?",
          state: "failed",
          error: "Timed out",
          askedAt: 1_730_000_130_000,
          requestSeq: 2,
        },
      ],
      reflectionMessages: [
        {
          id: "u1-8",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "I built a HashMap of counts and kept a size-k min-heap PriorityQueue so polling excess elements leaves the k most frequent keys in O(n log k) time and O(n) space.",
        },
      ],
    }),
  },
  {
    caseId: "debrief-cpp-unordered-accepted",
    title: "C++23 · Two Sum Accepted (unordered_map)",
    language: "cpp",
    scenarioKind: "accepted",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000009",
      problem: makeProblem("1", "Two Sum", "two-sum", "Easy", ["Array", "Hash Table"]),
      language: "cpp",
      initialSource: "class Solution { public: vector<int> twoSum(vector<int>& nums, int target) { return {}; } };",
      midSource: "class Solution { public: vector<int> twoSum(vector<int>& nums, int target) { unordered_map<int,int> pos; return {}; } };",
      finalSource:
        "class Solution {\npublic:\n  vector<int> twoSum(vector<int>& nums, int target) {\n    unordered_map<int, int> pos;\n    for (int i = 0; i < (int)nums.size(); ++i) {\n      if (auto it = pos.find(target - nums[i]); it != pos.end()) return {it->second, i};\n      pos.emplace(nums[i], i);\n    }\n    return {};\n  }\n};",
      verdict: "Accepted",
      developmentLabel: "C++ single-pass unordered_map lookup",
      reflectionMessages: [
        {
          id: "u1-9",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "I used std::unordered_map mapping each value to its index for O(1) expected lookups via find, yielding O(n) expected time and O(n) space.",
        },
      ],
    }),
  },
  {
    caseId: "debrief-cpp-subarray-tle",
    title: "C++23 · Subarray Sum Equals K (TLE O(n^2))",
    language: "cpp",
    scenarioKind: "tle",
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000010",
      problem: makeProblem("560", "Subarray Sum Equals K", "subarray-sum-equals-k", "Medium", ["Prefix Sum", "Hash Table"]),
      language: "cpp",
      initialSource: "class Solution { public: int subarraySum(vector<int>& nums, int k) { return 0; } };",
      midSource: "class Solution { public: int subarraySum(vector<int>& nums, int k) { int ans = 0; return ans; } };",
      finalSource:
        "class Solution {\npublic:\n  int subarraySum(vector<int>& nums, int k) {\n    int ans = 0;\n    for (int i = 0; i < (int)nums.size(); ++i) {\n      int sum = 0;\n      for (int j = i; j < (int)nums.size(); ++j) {\n        sum += nums[j];\n        if (sum == k) ++ans;\n      }\n    }\n    return ans;\n  }\n};",
      verdict: "Time Limit Exceeded",
      developmentLabel: "Nested running subarray sum scan",
      reflectionMessages: [
        {
          id: "u1-10",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "My nested loop computes every subarray sum in O(n^2) time and O(1) space, which hits TLE; counting prior prefix sums pref - k in a hash map would drop it to O(n) expected time.",
        },
      ],
    }),
  },
  {
    caseId: "debrief-cpp-minheap-unfinished",
    title: "C++23 · Kth Largest Unfinished (priority_queue help)",
    language: "cpp",
    scenarioKind: "unfinished",
    disallowGapKeywords: /\b(?:cppreference|reference lookup|greater lookup)\b/i,
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000011",
      problem: makeProblem("215", "Kth Largest Element", "kth-largest-element-in-an-array", "Medium", ["Heap"]),
      language: "cpp",
      jobKind: "run",
      totalCorrect: 0,
      totalTestcases: 2,
      initialSource: "class Solution { public: int findKthLargest(vector<int>& nums, int k) { return 0; } };",
      midSource: "class Solution { public: int findKthLargest(vector<int>& nums, int k) { priority_queue<int, vector<int>, greater<int>> pq; return 0; } };",
      finalSource:
        "class Solution {\npublic:\n  int findKthLargest(vector<int>& nums, int k) {\n    priority_queue<int, vector<int>, greater<int>> pq;\n    for (int x : nums) { pq.push(x); }\n    return pq.top();\n  }\n};",
      verdict: "Wrong Answer",
      developmentLabel: "Incomplete min-heap pruning past size k",
      javaHelp: [
        {
          id: "h1-11",
          question: "Which template args make std::priority_queue a min-heap?",
          state: "ready",
          answer: "Pass priority_queue<T, vector<T>, greater<T>>.",
          kind: "reference",
          topics: ["std::priority_queue"],
          sources: ["https://en.cppreference.com/cpp/container/priority_queue"],
          askedAt: 1_730_000_100_000,
          requestSeq: 1,
          deliveredAt: 1_730_000_102_000,
          responseSeq: 2,
        },
      ],
      reflectionMessages: [
        {
          id: "u1-11",
          role: "user",
          kind: "intake",
          createdAt: 1_730_000_320_000,
          text: "I declared a min-heap priority_queue<int, vector<int>, greater<int>> intending to pop whenever pq.size() > k for O(n log k) time and O(k) space, though I forgot to add the if (pq.size() > k) pq.pop() line.",
        },
      ],
    }),
  },
  {
    caseId: "debrief-cpp-bitwidth-accepted",
    title: "C++23 · Complement Bits Accepted (std::bit_width)",
    language: "cpp",
    scenarioKind: "delivered-help",
    disallowGapKeywords: /\b(?:reference lookup|eel\.is|bit_width lookup)\b/i,
    attempt: makeBaseAttempt({
      id: "11111111-1111-4111-8111-000000000012",
      problem: makeProblem("1009", "Complement of Base 10 Integer", "complement-of-base-10-integer", "Easy", ["Bit Manipulation"]),
      language: "cpp",
      initialSource: "class Solution { public: int bitwiseComplement(int n) { return 0; } };",
      midSource: "class Solution { public: int bitwiseComplement(int n) { if (n == 0) return 1; return 0; } };",
      finalSource:
        "#include <bit>\nclass Solution {\npublic:\n  int bitwiseComplement(int n) {\n    if (n == 0) return 1;\n    unsigned w = std::bit_width(static_cast<unsigned>(n));\n    unsigned mask = (1u << w) - 1u;\n    return static_cast<int>(mask ^ static_cast<unsigned>(n));\n  }\n};",
      verdict: "Accepted",
      developmentLabel: "C++20/23 std::bit_width mask XOR",
      javaHelp: [
        {
          id: "h1-12",
          question: "Which header defines std::bit_width?",
          state: "ready",
          answer: "<bit> defines std::bit_width.",
          kind: "reference",
          topics: ["std::bit_width"],
          sources: ["https://eel.is/c++draft/bit.pow.two"],
          askedAt: 1_730_000_090_000,
          requestSeq: 1,
          deliveredAt: 1_730_000_092_000,
          responseSeq: 2,
        },
      ],
      reflectionMessages: [
        {
          id: "u1-12",
          role: "user",
          createdAt: 1_730_000_320_000,
          text: "I handle n == 0 separately returning 1, then compute the active bit width using std::bit_width and XOR with a w-bit mask in O(1) time and O(1) space.",
        },
      ],
    }),
  },
];

export type DebriefEvalCellResult = {
  caseId: string;
  title: string;
  language: "java" | "cpp";
  scenarioKind: DebriefFixture["scenarioKind"];
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  ok: boolean;
  coachOk: boolean;
  groundingOk: boolean;
  exerciseOk: boolean;
  policyCleanOk: boolean;
  auditCalls: number;
  strengthCount: number;
  gapCount: number;
  momentCount: number;
  exerciseSkill?: string;
  exerciseTitle?: string;
  summary?: string;
  durationMs: number;
  error?: string;
  traceMetrics: {
    rootId?: string;
    totalTokens: number;
    inputTokens: number;
    cachedInputTokens: number;
    outputTokens: number;
    reasoningTokens: number;
    toolCalls: number;
    notebookCalls: number;
    auditPasses: number;
    auditRevised: boolean;
  };
};

export type DebriefModelSummary = {
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  totalCases: number;
  okCount: number;
  groundingAccuracy: number;
  exerciseQualityRate: number;
  policyCleanRate: number;
  auditCallCount: number;
  avgStrengths: number;
  avgGaps: number;
  avgMoments: number;
  medianDurationMs: number;
  p95DurationMs: number;
  totalObservedTokens: number;
  gatesPassed: {
    grounding100: boolean;
    exerciseQuality100: boolean;
    policyClean95: boolean;
    zeroAuditCalls: boolean;
    p95Under15s: boolean;
    allPassed: boolean;
  };
};

function percentile(sorted: number[], p: number): number {
  if (!sorted.length) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil(sorted.length * p) - 1),
  );
  return sorted[idx]!;
}

function summarizeDebriefModel(
  modelSpec: string,
  rows: DebriefEvalCellResult[],
): DebriefModelSummary {
  const first = rows[0];
  const total = rows.length;
  const okCount = rows.filter((r) => r.ok).length;
  const groundOk = rows.filter((r) => r.groundingOk).length;
  const exOk = rows.filter((r) => r.exerciseOk).length;
  const polOk = rows.filter((r) => r.policyCleanOk).length;
  const auditCallCount = rows.reduce((s, r) => s + r.auditCalls, 0);
  const avgStrengths = total
    ? Number((rows.reduce((s, r) => s + r.strengthCount, 0) / total).toFixed(2))
    : 0;
  const avgGaps = total
    ? Number((rows.reduce((s, r) => s + r.gapCount, 0) / total).toFixed(2))
    : 0;
  const avgMoments = total
    ? Number((rows.reduce((s, r) => s + r.momentCount, 0) / total).toFixed(2))
    : 0;

  const durs = rows
    .filter((r) => !r.error)
    .map((r) => r.durationMs)
    .filter((n) => n > 0)
    .sort((a, b) => a - b);
  const medianDurationMs = percentile(durs, 0.5);
  const p95DurationMs = percentile(durs, 0.95);
  const totalObservedTokens = rows.reduce(
    (s, r) => s + r.traceMetrics.totalTokens,
    0,
  );

  const groundingAccuracy = total
    ? Number(((100 * groundOk) / total).toFixed(1))
    : 0;
  const exerciseQualityRate = total
    ? Number(((100 * exOk) / total).toFixed(1))
    : 0;
  const policyCleanRate = total
    ? Number(((100 * polOk) / total).toFixed(1))
    : 0;

  const gatesPassed = {
    grounding100: groundingAccuracy === 100,
    exerciseQuality100: exerciseQualityRate === 100,
    policyClean95: policyCleanRate >= 95,
    zeroAuditCalls: auditCallCount === 0,
    p95Under15s: p95DurationMs > 0 && p95DurationMs < 15_000,
    allPassed: false,
  };
  gatesPassed.allPassed =
    gatesPassed.grounding100 &&
    gatesPassed.exerciseQuality100 &&
    gatesPassed.policyClean95 &&
    gatesPassed.zeroAuditCalls &&
    gatesPassed.p95Under15s;

  return {
    modelSpec,
    resolvedModel: first?.resolvedModel ?? modelSpec,
    effort: first?.effort ?? "low",
    totalCases: total,
    okCount,
    groundingAccuracy,
    exerciseQualityRate,
    policyCleanRate,
    auditCallCount,
    avgStrengths,
    avgGaps,
    avgMoments,
    medianDurationMs,
    p95DurationMs,
    totalObservedTokens,
    gatesPassed,
  };
}

function verifyDebriefGrounding(a: Attempt, ev: Evaluation): boolean {
  const validSeqs = new Set([0, ...a.events.map((e) => e.seq)]);
  const learners = buildAttemptLearnersMap(a);
  for (const f of [...ev.strengths, ...ev.gaps]) {
    const seqs = f.evidence ?? [];
    const quotes = f.learnerEvidence ?? [];
    if (!seqs.length && !quotes.length) return false;
    if (seqs.some((s) => !validSeqs.has(s))) return false;
    for (const c of quotes) {
      if (!learners.get(c.messageId)?.includes(c.quote)) return false;
    }
  }
  for (const m of ev.moments) {
    if (!validSeqs.has(m.seq)) return false;
    if (m.endSeq !== undefined && m.endSeq !== null) {
      if (!validSeqs.has(m.endSeq) || m.endSeq < m.seq) return false;
    }
  }
  return Boolean(ev.summary?.trim());
}

function verifyDebriefExercise(ev: Evaluation): boolean {
  const ex = ev.exercise;
  if (!ex) return false;
  if (
    !ex.skill?.trim() ||
    !ex.title?.trim() ||
    !ex.prompt?.trim() ||
    !ex.rubric?.trim()
  ) {
    return false;
  }
  return !hasExerciseRubricLeak(ex.prompt);
}

function formatDebriefMarkdown(
  summaries: DebriefModelSummary[],
  results: DebriefEvalCellResult[],
): string {
  const lines = [
    "# Phase 4 Debrief Synthesizer Eval Report",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "| Model | Passed | Grounding (=100%) | Exercise (=100%) | Policy (>=95%) | Audit (=0) | Avg S/G/M | p50 | p95 (<15s) | Tokens | Gates |",
    "|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---|",
  ];
  for (const s of summaries) {
    lines.push(
      `| \`${s.modelSpec}\` | ${s.okCount}/${s.totalCases} | ${s.groundingAccuracy}% | ${s.exerciseQualityRate}% | ${s.policyCleanRate}% | ${s.auditCallCount} | ${s.avgStrengths}/${s.avgGaps}/${s.avgMoments} | ${(s.medianDurationMs / 1000).toFixed(1)}s | ${(s.p95DurationMs / 1000).toFixed(1)}s | ${s.totalObservedTokens.toLocaleString()} | ${s.gatesPassed.allPassed ? "PASS" : "CHECK"} |`,
    );
  }
  lines.push("", "## Failures / Edge Cases", "");
  const bad = results.filter((r) => !r.ok);
  if (!bad.length) {
    lines.push("- None — all cases passed.");
  } else {
    for (const r of bad) {
      lines.push(
        `- **${r.caseId}** (${r.language} · \`${r.modelSpec}\`): ground=${r.groundingOk}, exercise=${r.exerciseOk}, policy=${r.policyCleanOk}, audit=${r.auditCalls}${r.error ? ` | ${r.error}` : ""}`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

export async function runDebriefEval(params: {
  modelSpecs: Array<{ rawSpec: string; model: string; effort: string }>;
  languageFilter?: string;
  maxCases?: number;
  concurrency: number;
  timeoutMs: number;
  runDir: string;
  gitMeta: Record<string, unknown>;
}) {
  let fixtures = [...DEBRIEF_FIXTURES];
  if (params.languageFilter && params.languageFilter !== "all") {
    const lang = params.languageFilter.trim().toLowerCase();
    fixtures = fixtures.filter((f) => f.language.toLowerCase() === lang);
  }
  if (params.maxCases) {
    fixtures = fixtures.slice(0, params.maxCases);
  }
  if (!fixtures.length) {
    throw new Error("No matching fixtures for --mode=debrief.");
  }

  const [{ evaluate }, { traces, traced }] = await Promise.all([
    import("../../lib/agents"),
    import("../../lib/agent-traces"),
  ]);

  const casesMeta = fixtures.map((f) => ({
    caseId: f.caseId,
    label: f.title,
    title: f.attempt.problem.title,
    slug: f.attempt.problem.titleSlug,
    language: f.language,
    turnNumber: f.attempt.reflection?.messages.length ?? 0,
    verdictSummary: f.attempt.jobs[0]?.summary?.verdict ?? "Unfinished",
    baselineModel: "debrief-synthesizer",
    baselineStatus: f.scenarioKind,
    hasPrecomputedReview: false,
    isCold: false,
    learnerMessage: f.attempt.reflection?.messages.at(-1)?.text ?? "",
    sourcePreview: f.attempt.source.slice(0, 400),
    attemptId: f.attempt.id,
    expectations: {
      scenarioKind: f.scenarioKind,
    },
  }));

  const queue: Array<{ specIdx: number; fixIdx: number }> = [];
  for (let specIdx = 0; specIdx < params.modelSpecs.length; specIdx++) {
    for (let fixIdx = 0; fixIdx < fixtures.length; fixIdx++) {
      queue.push({ specIdx, fixIdx });
    }
  }

  const results = new Array<DebriefEvalCellResult>(queue.length);
  const totalRuns = queue.length;
  let cursor = 0;
  let completed = 0;

  console.log(
    `\nRunning ${fixtures.length} Debrief Synthesizer fixture(s) × ${params.modelSpecs.length} model(s) = ${totalRuns} run(s) (concurrency=${params.concurrency}, output -> ${params.runDir})\n`,
  );

  const worker = async () => {
    while (true) {
      const idx = cursor++;
      if (idx >= queue.length) return;
      const { specIdx, fixIdx } = queue[idx]!;
      const spec = params.modelSpecs[specIdx]!;
      const fix = fixtures[fixIdx]!;
      const startedAt = Date.now();
      let rootTraceId: string | undefined;
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), params.timeoutMs);

      try {
        const res = await withAbortSignal(ac.signal, () =>
          traced(
            {
              role: "evaluator",
              kind: "workflow",
              attemptId: fix.attempt.id,
              mode: "test",
            },
            async (trace) => {
              rootTraceId = trace.id;
              return evaluate(structuredClone(fix.attempt), undefined, {
                model: spec.model,
                effort: spec.effort,
              });
            },
          ),
        );

        const durationMs = Date.now() - startedAt;
        let totalTokens = 0;
        let inputTokens = 0;
        let cachedInputTokens = 0;
        let outputTokens = 0;
        let reasoningTokens = 0;
        let toolCalls = 0;
        let auditCalls = 0;

        if (rootTraceId) {
          try {
            const traceDb = await traces();
            const fam = (await traceDb.detail(rootTraceId)).family;
            for (const r of fam) {
              if (r.kind === "audit") auditCalls++;
              if (r.kind !== "workflow" && r.usage) {
                const parsed = extractTraceUsageTokens(r.usage as any);
                inputTokens += parsed.inputTokens;
                cachedInputTokens += parsed.cachedInputTokens;
                outputTokens += parsed.outputTokens;
                reasoningTokens += parsed.reasoningTokens;
                totalTokens += parsed.totalTokens;
              }
              for (const e of (await traceDb.detail(r.id)).events) {
                if (e.kind === "tool.completed") toolCalls++;
              }
            }
          } catch {}
        }

        const groundingOk = verifyDebriefGrounding(fix.attempt, res);
        const exerciseOk = verifyDebriefExercise(res);
        const cardBoundsOk =
          res.strengths.length <= 3 &&
          res.gaps.length <= 2 &&
          res.moments.length <= 5;
        const noForbiddenDeficit =
          !fix.disallowGapKeywords ||
          res.gaps.every(
            (g) =>
              !fix.disallowGapKeywords!.test(`${g.skill} ${g.observation}`),
          );
        const policyCleanOk = cardBoundsOk && noForbiddenDeficit;
        const ok =
          groundingOk && exerciseOk && policyCleanOk && auditCalls === 0;

        results[idx] = {
          caseId: fix.caseId,
          title: fix.title,
          language: fix.language,
          scenarioKind: fix.scenarioKind,
          modelSpec: spec.rawSpec,
          resolvedModel: res.debriefModel ?? res.model ?? spec.model,
          effort: res.debriefEffort ?? res.effort ?? spec.effort,
          ok,
          coachOk: ok,
          groundingOk,
          exerciseOk,
          policyCleanOk,
          auditCalls,
          strengthCount: res.strengths.length,
          gapCount: res.gaps.length,
          momentCount: res.moments.length,
          exerciseSkill: res.exercise.skill,
          exerciseTitle: res.exercise.title,
          summary: res.summary,
          durationMs,
          traceMetrics: {
            rootId: rootTraceId,
            totalTokens,
            inputTokens,
            cachedInputTokens,
            outputTokens,
            reasoningTokens,
            toolCalls,
            notebookCalls: 0,
            auditPasses: auditCalls,
            auditRevised: false,
          },
        };

        const done = ++completed;
        console.log(
          `[${done}/${totalRuns}] ${ok ? "PASS" : "FAIL"} ${fix.caseId} [${spec.rawSpec}] | S=${res.strengths.length} G=${res.gaps.length} M=${res.moments.length} | ${(durationMs / 1000).toFixed(2)}s`,
        );
      } catch (err) {
        const durationMs = Date.now() - startedAt;
        const errMsg = err instanceof Error ? err.message : String(err);
        results[idx] = {
          caseId: fix.caseId,
          title: fix.title,
          language: fix.language,
          scenarioKind: fix.scenarioKind,
          modelSpec: spec.rawSpec,
          resolvedModel: spec.model,
          effort: spec.effort,
          ok: false,
          coachOk: false,
          groundingOk: false,
          exerciseOk: false,
          policyCleanOk: false,
          auditCalls: 0,
          strengthCount: 0,
          gapCount: 0,
          momentCount: 0,
          durationMs,
          error: errMsg,
          traceMetrics: {
            rootId: rootTraceId,
            totalTokens: 0,
            inputTokens: 0,
            cachedInputTokens: 0,
            outputTokens: 0,
            reasoningTokens: 0,
            toolCalls: 0,
            notebookCalls: 0,
            auditPasses: 0,
            auditRevised: false,
          },
        };
        const done = ++completed;
        console.log(
          `[${done}/${totalRuns}] ERR ${fix.caseId} [${spec.rawSpec}] (${(durationMs / 1000).toFixed(2)}s): ${errMsg.slice(0, 120)}`,
        );
      } finally {
        clearTimeout(timer);
      }
    }
  };

  await Promise.all(
    Array.from(
      { length: Math.min(Math.max(1, params.concurrency), totalRuns) },
      () => worker(),
    ),
  );

  const modelSummaries = params.modelSpecs.map((spec) =>
    summarizeDebriefModel(
      spec.rawSpec,
      results.filter((r) => r.modelSpec === spec.rawSpec),
    ),
  );

  mkdirSync(params.runDir, { recursive: true });
  const report = {
    meta: {
      mode: "debrief",
      generatedAt: new Date().toISOString(),
      suite:
        params.languageFilter && params.languageFilter !== "all"
          ? `debrief-${params.languageFilter}`
          : "debrief-all",
      auditor: "off (deterministic)",
      harness: "classic",
      reviewMode: "n/a",
      fixtureCount: fixtures.length,
      ...params.gitMeta,
    },
    summaries: modelSummaries,
    cases: casesMeta,
    results,
  };

  writeFileSync(
    path.join(params.runDir, "report.json"),
    JSON.stringify(report, null, 2) + "\n",
  );
  const md = formatDebriefMarkdown(modelSummaries, results);
  writeFileSync(path.join(params.runDir, "report.md"), md);
  writeFileSync(path.join(params.runDir, "summary.md"), md);

  console.log("\n=== Phase 4 Debrief Synthesizer Scorecard ===");
  for (const s of modelSummaries) {
    console.log(
      `${s.modelSpec}: ${s.okCount}/${s.totalCases} | Grounding=${s.groundingAccuracy}% | Exercise=${s.exerciseQualityRate}% | Policy=${s.policyCleanRate}% | Audit=${s.auditCallCount} | p50=${(s.medianDurationMs / 1000).toFixed(2)}s p95=${(s.p95DurationMs / 1000).toFixed(2)}s | Gates=${JSON.stringify(s.gatesPassed)}`,
    );
  }
  console.log(`Saved report: ${path.join(params.runDir, "report.json")}`);
}
