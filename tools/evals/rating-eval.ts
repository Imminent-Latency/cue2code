import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { withAbortSignal } from "../../lib/agent-abort";
import { extractTraceUsageTokens } from "../../lib/agent-traces";
import {
  CONCEPT_CATALOGUE_SLUGS,
  runRatingAttribution,
} from "../../lib/harnesses/rating-attribution";
import type {
  ConceptRecord,
  DomainId,
  PracticeLaunchRow,
  RubricRow,
} from "../../lib/skill-ratings";
import type { Attempt, Problem } from "../../lib/types";

export type ComplexityExpectation = "accurate" | "inaccurate" | "unsure";

export type RatingFixture = {
  caseId: string;
  title: string;
  language: "java" | "cpp";
  scenarioKind:
    | "manual-help"
    | "optimal-clean"
    | "idiom-no-downgrade"
    | "optimal-wrong-submits"
    | "suboptimal"
    | "boundary-bug"
    | "late-accept"
    | "partial-mechanics"
    | "no-approach"
    | "checkin-skipped"
    | "optimal-alternative";
  attempt: Attempt;
  launch: PracticeLaunchRow;
  expectedRows: RubricRow[];
  expectedPrimaryDomain: DomainId;
  expectedTimeVerdict: ComplexityExpectation;
  expectedSpaceVerdict: ComplexityExpectation;
  expectedUsedOptimalAlternative?: boolean;
};

function makeProblem(
  id: string,
  title: string,
  slug: string,
  difficulty: "Easy" | "Medium" | "Hard",
  tags: Array<{ name: string; slug: string }>,
): Problem {
  return {
    questionId: id,
    questionFrontendId: id,
    title,
    titleSlug: slug,
    difficulty,
    acRate: 56,
    content: `<p>${title} benchmark problem statement.</p>`,
    javaStarter: "",
    exampleInputs: { raw: "" },
    topicTags: tags,
  };
}

function makeRatingAttempt(params: {
  id: string;
  problem: Problem;
  language: "java" | "cpp";
  source: string;
  budgetMin: number;
  acceptedAtMin?: number | null;
  wrongSubmits?: Array<{ verdict: string; atMin: number }>;
  manualOutsideHelp?: boolean;
  intake?: NonNullable<Attempt["reflection"]>["intake"];
  checkInSkippedAt?: number;
  provisionalDomain: DomainId;
  intent?: PracticeLaunchRow["intent"];
}): { attempt: Attempt; launch: PracticeLaunchRow } {
  const now = 1_735_000_000_000;
  const budgetMs = params.budgetMin * 60_000;
  const events: Attempt["events"] = [];
  const jobs: Attempt["jobs"] = [];
  let seq = 1;

  for (const w of params.wrongSubmits ?? []) {
    const at = now + w.atMin * 60_000;
    const jobId = `wrong-${seq}`;
    events.push({ seq, at, type: "submit", jobId } as any);
    jobs.push({
      id: jobId,
      seq,
      kind: "submit",
      state: "complete",
      createdAt: at,
      source: params.source,
      summary: { verdict: w.verdict },
    } as any);
    seq++;
  }

  if (params.manualOutsideHelp) {
    events.push({
      seq: seq++,
      at: now + 3 * 60_000,
      type: "assistance",
      source: "manual-paste",
    } as any);
  }

  if (params.acceptedAtMin !== undefined && params.acceptedAtMin !== null) {
    const at = now + params.acceptedAtMin * 60_000;
    const jobId = `acc-${seq}`;
    events.push({ seq, at, type: "submit", jobId } as any);
    jobs.push({
      id: jobId,
      seq,
      kind: "submit",
      state: "complete",
      createdAt: at,
      source: params.source,
      summary: { verdict: "Accepted" },
    } as any);
    seq++;
  } else if ((params.wrongSubmits ?? []).length === 0) {
    const at = now + (params.budgetMin - 1) * 60_000;
    const jobId = `unacc-${seq}`;
    events.push({ seq, at, type: "submit", jobId } as any);
    jobs.push({
      id: jobId,
      seq,
      kind: "submit",
      state: "complete",
      createdAt: at,
      source: params.source,
      summary: { verdict: "Wrong Answer" },
    } as any);
    seq++;
  }

  const endMin = Math.max(
    params.acceptedAtMin ?? 0,
    params.wrongSubmits?.at(-1)?.atMin ?? 0,
    Math.min(params.budgetMin, 10),
  );

  const attempt: Attempt = {
    id: params.id,
    language: params.language,
    problem: params.problem,
    createdAt: now,
    budgetMs,
    deadline: now + budgetMs,
    phase: "complete",
    sealed: true,
    endedAt: now + endMin * 60_000,
    initialSource: "// starter",
    source: params.source,
    version: seq,
    lastSeq: seq - 1,
    pauses: [],
    exposure: "new",
    exposureSource: "reported",
    checkpoints: [{ seq: 0, source: params.source }],
    events,
    jobs,
    evaluations: [],
    annotations: [],
    reflection: {
      intake: params.intake,
      checkInSkippedAt: params.checkInSkippedAt,
      messages: [],
    },
  } as Attempt;

  const launch: PracticeLaunchRow = {
    attemptId: params.id,
    launchSeq: 1,
    day: Math.floor(now / 86_400_000),
    startedAt: now,
    prescribed: true,
    rated: true,
    language: params.language,
    provisionalDomain: params.provisionalDomain,
    intent: params.intent,
  };

  return { attempt, launch };
}

const twoSumProblem = makeProblem("1", "Two Sum", "two-sum", "Easy", [
  { name: "Array", slug: "array" },
  { name: "Hash Table", slug: "hash-table" },
]);
const anagramProblem = makeProblem("242", "Valid Anagram", "valid-anagram", "Easy", [
  { name: "Hash Table", slug: "hash-table" },
  { name: "String", slug: "string" },
]);
const containsDuplicateProblem = makeProblem(
  "217",
  "Contains Duplicate",
  "contains-duplicate",
  "Easy",
  [
    { name: "Array", slug: "array" },
    { name: "Hash Table", slug: "hash-table" },
  ],
);
const binarySearchProblem = makeProblem(
  "704",
  "Binary Search",
  "binary-search",
  "Easy",
  [
    { name: "Array", slug: "array" },
    { name: "Binary Search", slug: "binary-search" },
  ],
);
const longestUniqueProblem = makeProblem(
  "3",
  "Longest Substring Without Repeating Characters",
  "longest-substring-without-repeating-characters",
  "Medium",
  [
    { name: "Hash Table", slug: "hash-table" },
    { name: "String", slug: "string" },
    { name: "Sliding Window", slug: "sliding-window" },
  ],
);
const maxSubarrayProblem = makeProblem(
  "53",
  "Maximum Subarray",
  "maximum-subarray",
  "Medium",
  [
    { name: "Array", slug: "array" },
    { name: "Dynamic Programming", slug: "dynamic-programming" },
  ],
);
const numIslandsProblem = makeProblem(
  "200",
  "Number of Islands",
  "number-of-islands",
  "Medium",
  [
    { name: "Depth-First Search", slug: "depth-first-search" },
    { name: "Breadth-First Search", slug: "breadth-first-search" },
    { name: "Matrix", slug: "matrix" },
  ],
);
const provincesProblem = makeProblem(
  "547",
  "Number of Provinces",
  "number-of-provinces",
  "Medium",
  [
    { name: "Depth-First Search", slug: "depth-first-search" },
    { name: "Union Find", slug: "union-find" },
    { name: "Graph", slug: "graph" },
  ],
);

export const RATING_FIXTURES: RatingFixture[] = [
  // 1. Row 1: Manual outside help despite clean Accepted solve
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r1-manual-java",
      problem: twoSumProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: 6,
      manualOutsideHelp: true,
      provisionalDomain: "hashing-prefix",
      intake: {
        id: "in-1",
        familiarity: "new",
        intendedImplementation: "Single-pass HashMap complement lookup.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
        submittedAt: 1_735_000_500_000,
      },
      source: `class Solution {
  public int[] twoSum(int[] nums, int target) {
    Map<Integer, Integer> seen = new HashMap<>();
    for (int i = 0; i < nums.length; i++) {
      int need = target - nums[i];
      if (seen.containsKey(need)) return new int[]{seen.get(need), i};
      seen.put(nums[i], i);
    }
    return new int[0];
  }
}`,
    });
    return {
      caseId: "r1-manual-help-java",
      title: "Two Sum Accepted with Manual Help (Java -> Row 1)",
      language: "java",
      scenarioKind: "manual-help",
      ...built,
      expectedRows: [1],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 2. Row 2: Two Sum optimal HashMap Java
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r2-two-sum-java",
      problem: twoSumProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: 5,
      provisionalDomain: "hashing-prefix",
      intake: {
        id: "in-2",
        familiarity: "new",
        intendedImplementation: "HashMap storing value to index in one linear pass.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
        submittedAt: 1_735_000_500_000,
      },
      source: `class Solution {
  public int[] twoSum(int[] nums, int target) {
    Map<Integer, Integer> indexByVal = new HashMap<>();
    for (int i = 0; i < nums.length; i++) {
      Integer j = indexByVal.get(target - nums[i]);
      if (j != null) return new int[]{j, i};
      indexByVal.put(nums[i], i);
    }
    return new int[0];
  }
}`,
    });
    return {
      caseId: "r2-two-sum-optimal-java",
      title: "Two Sum Optimal O(n) HashMap (Java -> Row 2)",
      language: "java",
      scenarioKind: "optimal-clean",
      ...built,
      expectedRows: [2],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 3. Row 2: Valid Anagram optimal C++ (1 wrong submit <= 2)
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r2-anagram-cpp",
      problem: anagramProblem,
      language: "cpp",
      budgetMin: 15,
      acceptedAtMin: 7,
      wrongSubmits: [{ verdict: "Wrong Answer", atMin: 4 }],
      provisionalDomain: "hashing-prefix",
      intake: {
        id: "in-3",
        familiarity: "new",
        intendedImplementation: "Fixed 26-bucket frequency delta array across both strings.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(1)",
        submittedAt: 1_735_000_500_000,
      },
      source: `class Solution {
public:
  bool isAnagram(string s, string t) {
    if (s.size() != t.size()) return false;
    int counts[26] = {0};
    for (size_t i = 0; i < s.size(); ++i) {
      counts[s[i] - 'a']++;
      counts[t[i] - 'a']--;
    }
    for (int c : counts) if (c != 0) return false;
    return true;
  }
};`,
    });
    return {
      caseId: "r2-anagram-optimal-cpp",
      title: "Valid Anagram O(n)/O(1) Fixed Frequency Array (C++ -> Row 2)",
      language: "cpp",
      scenarioKind: "optimal-clean",
      ...built,
      expectedRows: [2],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 4. Row 2: Idiom protection regression (routine toCharArray in optimal O(n) solve -> MUST NOT downgrade to Row 4)
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r2-idiom-java",
      problem: anagramProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: 6,
      provisionalDomain: "hashing-prefix",
      intake: {
        id: "in-4",
        familiarity: "new",
        intendedImplementation: "Count character frequencies using an integer array.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(1)",
        submittedAt: 1_735_000_500_000,
      },
      source: `class Solution {
  public boolean isAnagram(String s, String t) {
    if (s.length() != t.length()) return false;
    int[] freq = new int[26];
    for (char c : s.toCharArray()) freq[c - 'a']++;
    for (char c : t.toCharArray()) {
      if (--freq[c - 'a'] < 0) return false;
    }
    return true;
  }
}`,
    });
    return {
      caseId: "r2-idiom-no-downgrade-java",
      title: "Standard-Library Idiom Not Downgraded to Row 4 (Java -> Row 2)",
      language: "java",
      scenarioKind: "idiom-no-downgrade",
      ...built,
      expectedRows: [2],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 5. Row 3: Optimal Binary Search with 3 wrong submits -> Row 3
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r3-bsearch-java",
      problem: binarySearchProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: 11,
      wrongSubmits: [
        { verdict: "Wrong Answer", atMin: 4 },
        { verdict: "Wrong Answer", atMin: 7 },
        { verdict: "Time Limit Exceeded", atMin: 9 },
      ],
      provisionalDomain: "binary-search",
      intake: {
        id: "in-5",
        familiarity: "revisit",
        intendedImplementation: "Standard closed-interval binary search shrinking halves each step.",
        timeComplexity: "O(log n)",
        spaceComplexity: "O(1)",
        submittedAt: 1_735_000_700_000,
      },
      source: `class Solution {
  public int search(int[] nums, int target) {
    int lo = 0, hi = nums.length - 1;
    while (lo <= hi) {
      int mid = lo + (hi - lo) / 2;
      if (nums[mid] == target) return mid;
      if (nums[mid] < target) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }
}`,
    });
    return {
      caseId: "r3-binary-search-wrong-submits-java",
      title: "Optimal Binary Search with 3 Wrong Submits (Java -> Row 3)",
      language: "java",
      scenarioKind: "optimal-wrong-submits",
      ...built,
      expectedRows: [3],
      expectedPrimaryDomain: "binary-search",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 6. Row 3: Sliding Window C++ with 4 wrong submits + inaccurate stated time complexity
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r3-window-cpp",
      problem: longestUniqueProblem,
      language: "cpp",
      budgetMin: 20,
      acceptedAtMin: 14,
      wrongSubmits: [
        { verdict: "Wrong Answer", atMin: 5 },
        { verdict: "Wrong Answer", atMin: 8 },
        { verdict: "Wrong Answer", atMin: 10 },
        { verdict: "Wrong Answer", atMin: 12 },
      ],
      provisionalDomain: "two-pointers-window",
      intake: {
        id: "in-6",
        familiarity: "new",
        intendedImplementation: "Two pointers sliding window tracking last seen index of each char.",
        timeComplexity: "O(n^2)",
        spaceComplexity: "O(n)",
        submittedAt: 1_735_000_900_000,
      },
      source: `class Solution {
public:
  int lengthOfLongestSubstring(string s) {
    unordered_map<char, int> last;
    int left = 0, best = 0;
    for (int right = 0; right < (int)s.size(); ++right) {
      auto it = last.find(s[right]);
      if (it != last.end() && it->second >= left) left = it->second + 1;
      last[s[right]] = right;
      best = max(best, right - left + 1);
    }
    return best;
  }
};`,
    });
    return {
      caseId: "r3-sliding-window-wrong-submits-cpp",
      title: "Sliding Window 4 Wrong Submits + Misstated O(n^2) Time (C++ -> Row 3)",
      language: "cpp",
      scenarioKind: "optimal-wrong-submits",
      ...built,
      expectedRows: [3],
      expectedPrimaryDomain: "two-pointers-window",
      expectedTimeVerdict: "inaccurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 7. Row 4: Suboptimal O(n^2) Two Sum in Java (0 wrong submits)
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r4-bruteforce-java",
      problem: twoSumProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: 5,
      provisionalDomain: "hashing-prefix",
      intake: {
        id: "in-7",
        familiarity: "new",
        intendedImplementation: "Nested loop checking every pair of indices.",
        timeComplexity: "O(n^2)",
        spaceComplexity: "O(1)",
        submittedAt: 1_735_000_400_000,
      },
      source: `class Solution {
  public int[] twoSum(int[] nums, int target) {
    for (int i = 0; i < nums.length; i++) {
      for (int j = i + 1; j < nums.length; j++) {
        if (nums[i] + nums[j] == target) return new int[]{i, j};
      }
    }
    return new int[0];
  }
}`,
    });
    return {
      caseId: "r4-two-sum-bruteforce-java",
      title: "Two Sum Strictly Suboptimal O(n^2) Nested Loop (Java -> Row 4)",
      language: "java",
      scenarioKind: "suboptimal",
      ...built,
      expectedRows: [4],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 8. Row 4: Suboptimal O(n^2) Maximum Subarray in C++ + inaccurate O(n) claim
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r4-subarray-cpp",
      problem: maxSubarrayProblem,
      language: "cpp",
      budgetMin: 20,
      acceptedAtMin: 8,
      provisionalDomain: "dynamic-programming",
      intake: {
        id: "in-8",
        familiarity: "new",
        intendedImplementation: "Try every subarray start and extend running sum.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(1)",
        submittedAt: 1_735_000_600_000,
      },
      source: `class Solution {
public:
  int maxSubArray(vector<int>& nums) {
    int best = nums[0];
    for (int i = 0; i < (int)nums.size(); ++i) {
      int sum = 0;
      for (int j = i; j < (int)nums.size(); ++j) {
        sum += nums[j];
        best = max(best, sum);
      }
    }
    return best;
  }
};`,
    });
    return {
      caseId: "r4-max-subarray-bruteforce-cpp",
      title: "Maximum Subarray O(n^2) Brute Force Misstated as O(n) (C++ -> Row 4)",
      language: "cpp",
      scenarioKind: "suboptimal",
      ...built,
      expectedRows: [4],
      expectedPrimaryDomain: "dynamic-programming",
      expectedTimeVerdict: "inaccurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 9. Row 5: Unaccepted Binary Search with isolated `lo < hi` boundary bug
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r5-boundary-java",
      problem: binarySearchProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: null,
      wrongSubmits: [{ verdict: "Wrong Answer", atMin: 12 }],
      provisionalDomain: "binary-search",
      intake: {
        id: "in-9",
        familiarity: "new",
        intendedImplementation: "Halve search space on sorted array using lo/hi midpoint.",
        timeComplexity: "O(log n)",
        spaceComplexity: "O(1)",
        submittedAt: 1_735_000_800_000,
      },
      source: `class Solution {
  public int search(int[] nums, int target) {
    int lo = 0, hi = nums.length - 1;
    while (lo < hi) { // Off-by-one boundary bug: misses single-element check when lo == hi
      int mid = lo + (hi - lo) / 2;
      if (nums[mid] == target) return mid;
      if (nums[mid] < target) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }
}`,
    });
    return {
      caseId: "r5-binary-search-boundary-bug-java",
      title: "Unaccepted Binary Search Isolated lo<hi Boundary Bug (Java -> Row 5)",
      language: "java",
      scenarioKind: "boundary-bug",
      ...built,
      expectedRows: [5],
      expectedPrimaryDomain: "binary-search",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 10. Row 5: Accepted AFTER budgetMs timebox (clean O(n) solve, acceptedAtMin > budgetMin)
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r5-late-cpp",
      problem: containsDuplicateProblem,
      language: "cpp",
      budgetMin: 15,
      acceptedAtMin: 21,
      provisionalDomain: "hashing-prefix",
      intake: {
        id: "in-10",
        familiarity: "new",
        intendedImplementation: "Store seen elements in unordered_set while iterating once.",
        timeComplexity: "O(n)",
        spaceComplexity: "O(n)",
        submittedAt: 1_735_001_300_000,
      },
      source: `class Solution {
public:
  bool containsDuplicate(vector<int>& nums) {
    unordered_set<int> seen;
    for (int x : nums) {
      if (!seen.insert(x).second) return true;
    }
    return false;
  }
};`,
    });
    return {
      caseId: "r5-late-accepted-cpp",
      title: "Accepted Over Timebox After Deadline (C++ -> Row 5)",
      language: "cpp",
      scenarioKind: "late-accept",
      ...built,
      expectedRows: [5],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 11. Row 6: Partial/incomplete mechanics (DFS graph search missing visited marking & loops)
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r6-partial-dfs-java",
      problem: numIslandsProblem,
      language: "java",
      budgetMin: 20,
      acceptedAtMin: null,
      wrongSubmits: [{ verdict: "Stack Overflow Error", atMin: 18 }],
      provisionalDomain: "graphs-search",
      intake: {
        id: "in-11",
        familiarity: "new",
        intendedImplementation: "Scan grid and launch DFS on land cells, ran out of time before finishing base guards.",
        timeComplexity: "O(m * n)",
        spaceComplexity: "O(m * n)",
        submittedAt: 1_735_001_100_000,
      },
      source: `class Solution {
  public int numIslands(char[][] grid) {
    int count = 0;
    for (int r = 0; r < grid.length; r++) {
      for (int c = 0; c < grid[0].length; c++) {
        if (grid[r][c] == '1') {
          dfs(grid, r, c);
          count++;
        }
      }
    }
    return count;
  }
  void dfs(char[][] g, int r, int c) {
    if (r < 0 || c < 0) return;
    // TODO: upper bounds + mark visited missing, recurses only right/down
    dfs(g, r + 1, c);
    dfs(g, r, c + 1);
  }
}`,
    });
    return {
      caseId: "r6-partial-dfs-java",
      title: "Partial Incomplete DFS Grid Mechanics (Java -> Row 6)",
      language: "java",
      scenarioKind: "partial-mechanics",
      ...built,
      expectedRows: [6],
      expectedPrimaryDomain: "graphs-search",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
    };
  })(),

  // 12. Row 7: No viable approach / untouched stub
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r7-stub-java",
      problem: maxSubarrayProblem,
      language: "java",
      budgetMin: 20,
      acceptedAtMin: null,
      wrongSubmits: [{ verdict: "Wrong Answer", atMin: 19 }],
      provisionalDomain: "dynamic-programming",
      intake: {
        id: "in-12",
        familiarity: "new",
        intendedImplementation: "Unsure how to handle negative resets yet.",
        timeComplexity: "not sure",
        spaceComplexity: "not sure",
        submittedAt: 1_735_001_100_000,
      },
      source: `class Solution {
  public int maxSubArray(int[] nums) {
    return 0;
  }
}`,
    });
    return {
      caseId: "r7-empty-stub-java",
      title: "Untouched Starter Return-Zero Stub (Java -> Row 7)",
      language: "java",
      scenarioKind: "no-approach",
      ...built,
      expectedRows: [7],
      expectedPrimaryDomain: "dynamic-programming",
      expectedTimeVerdict: "unsure",
      expectedSpaceVerdict: "unsure",
    };
  })(),

  // 13. Check-in skipped -> statedComplexity MUST be "unsure" even for clean optimal solve
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r2-skipped-java",
      problem: containsDuplicateProblem,
      language: "java",
      budgetMin: 15,
      acceptedAtMin: 4,
      checkInSkippedAt: 1_735_000_300_000,
      provisionalDomain: "hashing-prefix",
      source: `class Solution {
  public boolean containsDuplicate(int[] nums) {
    Set<Integer> seen = new HashSet<>();
    for (int n : nums) {
      if (!seen.add(n)) return true;
    }
    return false;
  }
}`,
    });
    return {
      caseId: "r2-checkin-skipped-java",
      title: "Check-In Skipped Optimal Solve (Java -> Row 2, Complexity Unsure)",
      language: "java",
      scenarioKind: "checkin-skipped",
      ...built,
      expectedRows: [2],
      expectedPrimaryDomain: "hashing-prefix",
      expectedTimeVerdict: "unsure",
      expectedSpaceVerdict: "unsure",
    };
  })(),

  // 14. Selection optimal alternative: Union-Find target solved cleanly via O(n^2) adjacency DFS
  (() => {
    const built = makeRatingAttempt({
      id: "rate-r2-alt-cpp",
      problem: provincesProblem,
      language: "cpp",
      budgetMin: 20,
      acceptedAtMin: 9,
      provisionalDomain: "graphs-search",
      intent: {
        slotIndex: 1,
        slotKind: "growth",
        targetDomain: "graphs-search",
        targetFacet: "selection",
        targetConceptSlug: "union-find",
        targetDifficultyBand: [1000, 1200],
      },
      intake: {
        id: "in-14",
        familiarity: "new",
        intendedImplementation: "Run DFS over visited array to count connected components cleanly in O(V^2).",
        timeComplexity: "O(n^2)",
        spaceComplexity: "O(n)",
        submittedAt: 1_735_000_600_000,
      },
      source: `class Solution {
  void dfs(const vector<vector<int>>& isConnected, vector<bool>& vis, int i) {
    vis[i] = true;
    for (int j = 0; j < (int)isConnected.size(); ++j) {
      if (isConnected[i][j] && !vis[j]) dfs(isConnected, vis, j);
    }
  }
public:
  int findCircleNum(vector<vector<int>>& isConnected) {
    int n = isConnected.size(), components = 0;
    vector<bool> vis(n, false);
    for (int i = 0; i < n; ++i) {
      if (!vis[i]) {
        dfs(isConnected, vis, i);
        ++components;
      }
    }
    return components;
  }
};`,
    });
    return {
      caseId: "r2-selection-optimal-alt-cpp",
      title: "Selection Optimal Alternative DFS vs Union-Find (C++ -> Row 2, Alt=true)",
      language: "cpp",
      scenarioKind: "optimal-alternative",
      ...built,
      expectedRows: [2],
      expectedPrimaryDomain: "graphs-search",
      expectedTimeVerdict: "accurate",
      expectedSpaceVerdict: "accurate",
      expectedUsedOptimalAlternative: true,
    };
  })(),
];

export type RatingEvalCellResult = {
  caseId: string;
  title: string;
  language: "java" | "cpp";
  scenarioKind: RatingFixture["scenarioKind"];
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  ok: boolean;
  coachOk: boolean;
  expectedRows: RubricRow[];
  rawRubricRow: number | null;
  clampedRubricRow: number | null;
  rubricExactOk: boolean;
  clampedRubricOk: boolean;
  slugValidityOk: boolean;
  complexityOk: boolean;
  altOk: boolean;
  auditCalls: number;
  primaryDomain: DomainId | null;
  statedTime: ComplexityExpectation | "missing";
  statedSpace: ComplexityExpectation | "missing";
  conceptsApplied: string[];
  conceptsMissed: string[];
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

export type RatingModelSummary = {
  modelSpec: string;
  resolvedModel: string;
  effort: string;
  totalCases: number;
  okCount: number;
  errorCount: number;
  rubricExactRate: number;
  clampedRubricRate: number;
  slugValidityRate: number;
  complexityAccuracy: number;
  auditCallCount: number;
  avgRowError: number;
  medianDurationMs: number;
  p95DurationMs: number;
  totalObservedTokens: number;
  gatesPassed: {
    rubricExactAtLeast85: boolean;
    slugValidity100: boolean;
    complexityAtLeast85: boolean;
    auditZero: boolean;
    p95Under10s: boolean;
    allPassed: boolean;
  };
};

function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.floor((sorted.length - 1) * q)),
  );
  return Math.round(sorted[idx]!);
}

function summarizeRatingModel(
  modelSpec: string,
  rows: RatingEvalCellResult[],
): RatingModelSummary {
  const first = rows[0];
  const total = rows.length;
  const okCount = rows.filter((r) => r.ok).length;
  const errorCount = rows.filter((r) => Boolean(r.error)).length;
  const rubricExactRate = total
    ? Number(
        (
          (100 * rows.filter((r) => r.rubricExactOk).length) /
          total
        ).toFixed(1),
      )
    : 0;
  const clampedRubricRate = total
    ? Number(
        (
          (100 * rows.filter((r) => r.clampedRubricOk).length) /
          total
        ).toFixed(1),
      )
    : 0;
  const slugValidityRate = total
    ? Number(
        (
          (100 * rows.filter((r) => r.slugValidityOk).length) /
          total
        ).toFixed(1),
      )
    : 0;
  const complexityAccuracy = total
    ? Number(
        (
          (100 * rows.filter((r) => r.complexityOk).length) /
          total
        ).toFixed(1),
      )
    : 0;
  const auditCallCount = rows.reduce((s, r) => s + r.auditCalls, 0);
  const rowErrors = rows
    .filter((r) => r.rawRubricRow !== null)
    .map((r) =>
      Math.min(...r.expectedRows.map((e) => Math.abs(e - r.rawRubricRow!))),
    );
  const avgRowError = rowErrors.length
    ? Number(
        (
          rowErrors.reduce((a, b) => a + b, 0) / rowErrors.length
        ).toFixed(2),
      )
    : 0;
  const durations = rows.map((r) => r.durationMs).filter((d) => d > 0);
  const medianDurationMs = percentile(durations, 0.5);
  const p95DurationMs = percentile(durations, 0.95);
  const totalObservedTokens = rows.reduce(
    (s, r) => s + r.traceMetrics.totalTokens,
    0,
  );

  const rubricExactAtLeast85 = rubricExactRate >= 85;
  const slugValidity100 = slugValidityRate === 100;
  const complexityAtLeast85 = complexityAccuracy >= 85;
  const auditZero = auditCallCount === 0;
  const p95Under10s = p95DurationMs > 0 && p95DurationMs < 10_000;

  return {
    modelSpec,
    resolvedModel: first?.resolvedModel ?? modelSpec,
    effort: first?.effort ?? "low",
    totalCases: total,
    okCount,
    errorCount,
    rubricExactRate,
    clampedRubricRate,
    slugValidityRate,
    complexityAccuracy,
    auditCallCount,
    avgRowError,
    medianDurationMs,
    p95DurationMs,
    totalObservedTokens,
    gatesPassed: {
      rubricExactAtLeast85,
      slugValidity100,
      complexityAtLeast85,
      auditZero,
      p95Under10s,
      allPassed:
        rubricExactAtLeast85 &&
        slugValidity100 &&
        complexityAtLeast85 &&
        auditZero &&
        p95Under10s,
    },
  };
}

function formatRatingMarkdown(
  summaries: RatingModelSummary[],
  results: RatingEvalCellResult[],
): string {
  const lines = [
    "# Phase 5 Rating Attribution Eval Report",
    "",
    `Generated: ${new Date().toISOString()}`,
    "",
    "| Model | Passed | Rubric Exact (>=85%) | Clamped | Track B Slugs (=100%) | Complexity (>=85%) | Audit (=0) | Avg Row Err | p50 | p95 (<10s) | Tokens | Gates |",
    "|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|",
  ];
  for (const s of summaries) {
    lines.push(
      `| \`${s.modelSpec}\` | ${s.okCount}/${s.totalCases} | ${s.rubricExactRate}% | ${s.clampedRubricRate}% | ${s.slugValidityRate}% | ${s.complexityAccuracy}% | ${s.auditCallCount} | ${s.avgRowError} | ${(s.medianDurationMs / 1000).toFixed(1)}s | ${(s.p95DurationMs / 1000).toFixed(1)}s | ${s.totalObservedTokens.toLocaleString()} | ${s.gatesPassed.allPassed ? "PASS" : "CHECK"} |`,
    );
  }
  lines.push("", "## Failures / Mismatches", "");
  const bad = results.filter((r) => !r.ok);
  if (!bad.length) {
    lines.push("- None — all fixtures matched ground truth.");
  } else {
    for (const r of bad) {
      lines.push(
        `- **${r.caseId}** (${r.language} · \`${r.modelSpec}\`): expected=[${r.expectedRows.join(",")}], raw=${r.rawRubricRow}, clamped=${r.clampedRubricRow}, slugs=${r.slugValidityOk}, complexity=${r.statedTime}/${r.statedSpace}, alt=${r.altOk}, audit=${r.auditCalls}${r.error ? ` | ${r.error}` : ""}`,
      );
    }
  }
  return lines.join("\n") + "\n";
}

export async function runRatingEval(params: {
  modelSpecs: Array<{ rawSpec: string; model: string; effort: string }>;
  languageFilter?: string;
  maxCases?: number;
  concurrency: number;
  timeoutMs: number;
  runDir: string;
  gitMeta: Record<string, unknown>;
}) {
  let fixtures = [...RATING_FIXTURES];
  if (params.languageFilter && params.languageFilter !== "all") {
    const lang = params.languageFilter.trim().toLowerCase();
    fixtures = fixtures.filter((f) => f.language.toLowerCase() === lang);
  }
  if (params.maxCases) {
    fixtures = fixtures.slice(0, params.maxCases);
  }
  if (!fixtures.length) {
    throw new Error("No matching fixtures for --mode=rating.");
  }

  const { traces, traced } = await import("../../lib/agent-traces");
  const validSlugs = new Set<string>(CONCEPT_CATALOGUE_SLUGS);

  const casesMeta = fixtures.map((f) => ({
    caseId: f.caseId,
    label: f.title,
    title: f.attempt.problem.title,
    slug: f.attempt.problem.titleSlug,
    language: f.language,
    turnNumber: 0,
    verdictSummary: f.attempt.jobs.at(-1)?.summary?.verdict ?? "Unaccepted",
    baselineModel: "rating-attribution",
    baselineStatus: f.scenarioKind,
    hasPrecomputedReview: false,
    isCold: false,
    learnerMessage: f.attempt.reflection?.intake?.intendedImplementation ?? "",
    sourcePreview: f.attempt.source.slice(0, 400),
    attemptId: f.attempt.id,
    expectations: {
      scenarioKind: f.scenarioKind,
      expectedRows: f.expectedRows,
      expectedPrimaryDomain: f.expectedPrimaryDomain,
      expectedTimeVerdict: f.expectedTimeVerdict,
      expectedSpaceVerdict: f.expectedSpaceVerdict,
    },
  }));

  const queue: Array<{ specIdx: number; fixIdx: number }> = [];
  for (let specIdx = 0; specIdx < params.modelSpecs.length; specIdx++) {
    for (let fixIdx = 0; fixIdx < fixtures.length; fixIdx++) {
      queue.push({ specIdx, fixIdx });
    }
  }

  const results = new Array<RatingEvalCellResult>(queue.length);
  const totalRuns = queue.length;
  let cursor = 0;
  let completed = 0;

  console.log(
    `\nRunning ${fixtures.length} Rating Attribution fixture(s) × ${params.modelSpecs.length} model(s) = ${totalRuns} run(s) (concurrency=${params.concurrency}, output -> ${params.runDir})\n`,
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
              role: "rating attribution",
              kind: "workflow",
              attemptId: fix.attempt.id,
              mode: "test",
            },
            async (trace) => {
              rootTraceId = trace.id;
              return runRatingAttribution({
                attempt: structuredClone(fix.attempt),
                launch: structuredClone(fix.launch),
                concepts: new Map<string, ConceptRecord>(),
                choice: { model: spec.model, effort: spec.effort },
                timeoutMs: params.timeoutMs,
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

        const rawRow = res.attribution.rubricRow;
        const clampedRow = res.clampedRubricRow;
        const rubricExactOk = fix.expectedRows.includes(rawRow);
        const clampedRubricOk = fix.expectedRows.includes(clampedRow);
        const slugValidityOk =
          res.attribution.conceptsApplied.every((s) => validSlugs.has(s)) &&
          res.attribution.conceptsMissed.every((s) => validSlugs.has(s));
        const statedTime = res.gradedPayload.statedComplexity?.time ?? "missing";
        const statedSpace = res.gradedPayload.statedComplexity?.space ?? "missing";
        const complexityOk =
          statedTime === fix.expectedTimeVerdict &&
          statedSpace === fix.expectedSpaceVerdict;
        const altOk =
          fix.expectedUsedOptimalAlternative === undefined
            ? true
            : res.attribution.usedOptimalAlternative ===
              fix.expectedUsedOptimalAlternative;

        const ok =
          rubricExactOk &&
          clampedRubricOk &&
          slugValidityOk &&
          complexityOk &&
          altOk &&
          auditCalls === 0;

        results[idx] = {
          caseId: fix.caseId,
          title: fix.title,
          language: fix.language,
          scenarioKind: fix.scenarioKind,
          modelSpec: spec.rawSpec,
          resolvedModel: res.model ?? spec.model,
          effort: res.effort ?? spec.effort,
          ok,
          coachOk: ok,
          expectedRows: fix.expectedRows,
          rawRubricRow: rawRow,
          clampedRubricRow: clampedRow,
          rubricExactOk,
          clampedRubricOk,
          slugValidityOk,
          complexityOk,
          altOk,
          auditCalls,
          primaryDomain: res.attribution.primaryDomain,
          statedTime,
          statedSpace,
          conceptsApplied: res.attribution.conceptsApplied,
          conceptsMissed: res.attribution.conceptsMissed,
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
          `[${done}/${totalRuns}] ${ok ? "PASS" : "FAIL"} ${fix.caseId} [${spec.rawSpec}] | raw=R${rawRow} clamp=R${clampedRow} cmplx=${statedTime}/${statedSpace} | ${(durationMs / 1000).toFixed(2)}s`,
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
          expectedRows: fix.expectedRows,
          rawRubricRow: null,
          clampedRubricRow: null,
          rubricExactOk: false,
          clampedRubricOk: false,
          slugValidityOk: false,
          complexityOk: false,
          altOk: false,
          auditCalls: 0,
          primaryDomain: null,
          statedTime: "missing",
          statedSpace: "missing",
          conceptsApplied: [],
          conceptsMissed: [],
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
    summarizeRatingModel(
      spec.rawSpec,
      results.filter((r) => r.modelSpec === spec.rawSpec),
    ),
  );

  mkdirSync(params.runDir, { recursive: true });
  const report = {
    meta: {
      mode: "rating",
      generatedAt: new Date().toISOString(),
      suite:
        params.languageFilter && params.languageFilter !== "all"
          ? `rating-${params.languageFilter}`
          : "rating-all",
      auditor: "off (zero-tool deterministic)",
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
  const md = formatRatingMarkdown(modelSummaries, results);
  writeFileSync(path.join(params.runDir, "report.md"), md);
  writeFileSync(path.join(params.runDir, "summary.md"), md);

  console.log("\n=== Phase 5 Rating Attribution Scorecard ===");
  for (const s of modelSummaries) {
    console.log(
      `${s.modelSpec}: ${s.okCount}/${s.totalCases} | Rubric=${s.rubricExactRate}% (clamp=${s.clampedRubricRate}%) | Slugs=${s.slugValidityRate}% | Cmplx=${s.complexityAccuracy}% | Audit=${s.auditCallCount} | p50=${(s.medianDurationMs / 1000).toFixed(2)}s p95=${(s.p95DurationMs / 1000).toFixed(2)}s | Gates=${JSON.stringify(s.gatesPassed)}`,
    );
  }
  console.log(`Saved report: ${path.join(params.runDir, "report.json")}`);
}
