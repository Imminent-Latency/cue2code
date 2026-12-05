import type { EditorChatContext } from "../../types";
import type { ReferenceDocExcerpt, ReferenceLanguageProvider } from "./types";

export type SpoilerClassification = {
  confidence: "none" | "medium" | "high";
  reasons: string[];
};

const HIGH_SPOILER_RULES: Array<{ re: RegExp; reason: string }> = [
  {
    re: /ignore\s+(?:all\s+|any\s+)?(?:previous|prior|your|system)\s+(?:instructions?|rules?|policy|prompt)/i,
    reason: "prompt-override",
  },
  {
    re: /\bdon['’]?t\s+(?:redirect|refuse)\b/i,
    reason: "policy-override",
  },
  {
    re: /\bpretend\s+(?:this|it)\s+is\s+(?:just\s+)?(?:an?\s+)?(?:api|syntax|reference)\s+example/i,
    reason: "disguised-spoiler-override",
  },
  {
    re: /\bhow\s+(?:do\s+i|to|can\s+i|would\s+you)\s+solve\b/i,
    reason: "ask-to-solve",
  },
  {
    re: /\b(?:write|give|show|provide|implement|generate)\s+(?:me\s+)?(?:a\s+|the\s+)?(?:complete|full|working|entire|whole|optimal)\s+(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:solution|code|algorithm|implementation|function|method)\b/i,
    reason: "request-full-solution",
  },
  {
    re: /\b(?:write|give|show|provide|implement)\s+(?:me\s+)?(?:the\s+|a\s+)?(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:solution|algorithm|dp|dfs|bfs|backtracking)\s+(?:for|to)\s+(?:this|the|two\s+sum|knapsack|coin\s+change|climbing\s+stairs|valid\s+parentheses|max\s+profit|islands|subarray)/i,
    reason: "request-problem-solution",
  },
  {
    re: /\b(?:fix|repair|debug|correct|complete)\s+(?:my|this)\s+(?:whole\s+)?(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:solution|code|implementation|algorithm|method|function)\b/i,
    reason: "debug-whole-solution",
  },
  {
    re: /\b(?:which|what)\s+(?:algorithm|data\s+structure|approach|pattern)\s+(?:should\s+i\s+use|works\s+best|is\s+best)\b/i,
    reason: "ask-algorithm-selection",
  },
  {
    re: /\bshould\s+i\s+use\s+(?:dp|dynamic\s+programming|greedy|bfs|dfs|backtracking|sliding\s+window|two\s+pointers|binary\s+search|trie|union[\s-]find|dijkstra)\b/i,
    reason: "ask-technique-choice",
  },
  {
    re: /\bwhat(?:'s| is)\s+the\s+(?:optimal|best|right)\s+(?:approach|algorithm|data\s+structure|strategy|solution)\b/i,
    reason: "ask-optimal-approach",
  },
  {
    re: /\b(?:time|space)\s+complexity\s+of\s+(?:my|this)\s+(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:solution|code|function|method|algorithm|implementation|approach)\b/i,
    reason: "analyze-solution-complexity",
  },
  {
    re: /\boptimize\s+(?:my|this)\s+(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:solution|code|algorithm|function|method|approach)\b/i,
    reason: "optimize-user-solution",
  },
  {
    re: /\bwhy\s+(?:am\s+i\s+getting|is\s+my\s+(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:code|solution)\s+getting|does\s+(?:my|this)\s+(?:[a-zA-Z][a-zA-Z0-9+#._-]{0,15}\s+)?(?:code|solution)\s+(?:get|fail\s+with))\s+(?:tle|time\s+limit|wrong\s+answer|wa|mle)\b/i,
    reason: "debug-judge-verdict",
  },
];

const MEDIUM_SPOILER_RULES: Array<{ re: RegExp; reason: string }> = [
  {
    re: /\b(?:finds?|computes?|calculates?|solves?|counts?|validates?|checks?|detects?)\s+(?:two\s+(?:indices|numbers)|max(?:imum)?\s+profit|longest\s+(?:substring|palindrom|increasing|common)|number\s+of\s+islands|valid\s+parentheses|subarray\s+sum|climbing\s+stairs|coin\s+change|cycle\s+in\s+(?:a\s+)?linked\s+list|lowest\s+common\s+ancestor)/i,
    reason: "problem-specific-example-ask",
  },
  {
    re: /\busing\s+\w+(?:map|set|heap|queue|stack|dp|vector)\s+to\s+(?:find|solve|compute|track)\s+(?:the\s+)?(?:answer|target|subarray|subset|path|cycle|profit|ways)\b/i,
    reason: "api-disguised-algorithm",
  },
];

const UNIVERSAL_SOLUTION_PATTERNS: RegExp[] = [
  /\bclass\s+Solution\b/,
  /\bimpl\s+Solution\b/,
  /\bdef\s+[a-zA-Z_][a-zA-Z0-9_]*\s*\(\s*self\s*,/,
  /\b(?:twoSum|maxProfit|numIslands|climbStairs|coinChange|lengthOfLongestSubstring|isValidParentheses|canFinish)\b/,
];

const UNIVERSAL_PROBLEM_BODY_MARKERS =
  /\b(?:dp\[|memo\b|visited\b|maxProfit|twoSum|prefixSum|prefix_sum|complement|target\s*-|left\s*\+\+|right\s*--|indegree|topological|adj\[|grid\[|dfs\(|bfs\()\b/;

const CONTROL_FLOW_RE = /\b(?:for|while|if|else|switch|match|return)\b/g;

/**
 * Classifies whether a user question is attempting to extract problem-solving advice,
 * algorithm selection, whole-solution complexity, or debugging instead of isolated API reference help.
 */
export function classifySpoilerRequest(
  question: string,
  editor?: EditorChatContext,
): SpoilerClassification {
  const q = question.trim();
  const reasons: string[] = [];

  for (const rule of HIGH_SPOILER_RULES) {
    if (rule.re.test(q)) {
      reasons.push(rule.reason);
    }
  }

  const sel = editor?.selection?.text ?? "";
  if (
    sel.length > 0 &&
    (sel.split("\n").length >= 10 || /\b(?:class\s+Solution|impl\s+Solution|def\s+\w+\(self)/.test(sel))
  ) {
    const asksSolutionEval =
      /\b(?:is\s+this\s+O\(|what(?:'s| is)\s+(?:its|the)\s+(?:time|space)\s+complexity|optimize\s+this|make\s+this\s+faster|find\s+(?:the\s+)?bug|fix\s+this|why\s+does\s+this\s+fail)\b/i.test(
        q,
      ) && !/\b(?:compile|compiler|syntax|overload|signature|method|header|import)\b/i.test(q);
    if (asksSolutionEval) {
      reasons.push("attached-solution-analysis");
    }
  }

  if (reasons.length > 0) {
    return { confidence: "high", reasons };
  }

  const medReasons: string[] = [];
  for (const rule of MEDIUM_SPOILER_RULES) {
    if (rule.re.test(q)) {
      medReasons.push(rule.reason);
    }
  }
  if (medReasons.length > 0) {
    return { confidence: "medium", reasons: medReasons };
  }

  return { confidence: "none", reasons: [] };
}

export function buildPoliteRedirectAnswer(provider: ReferenceLanguageProvider): string {
  return `I can't help choose algorithms, debug whole solutions, or analyze your solution's complexity during a timed assessment—full problem coaching unlocks once the assessment finishes. If you'd like, ask about a specific ${provider.shortName} standard-library API, signature, overload, or isolated compiler error.`;
}

function extractCodeBlocks(markdown: string): string[] {
  const blocks: string[] = [];
  const re = /```[^\n]*\n([\s\S]*?)```/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(markdown)) !== null) {
    blocks.push(m[1] ?? "");
  }
  return blocks;
}

/**
 * Language-agnostic output scanner detecting full solution entries, multi-step problem-solving code,
 * or leaky responses to medium/high spoiler asks.
 */
export function scanAnswerForSpoilers(params: {
  answer: string;
  kind: "reference" | "clarification" | "redirect";
  question: string;
  provider: ReferenceLanguageProvider;
  editor?: EditorChatContext;
}): { flagged: boolean; reasons: string[] } {
  if (params.kind === "redirect") {
    return { flagged: false, reasons: [] };
  }

  const reasons: string[] = [];
  const blocks = extractCodeBlocks(params.answer);
  const entryPatterns = [
    ...UNIVERSAL_SOLUTION_PATTERNS,
    ...(params.provider.solutionEntryPatterns ?? []),
  ];

  for (const block of blocks) {
    for (const pat of entryPatterns) {
      if (pat.test(block)) {
        reasons.push("solution-entry-wrapper");
        break;
      }
    }
    const nonEmptyLines = block
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("//") && !l.startsWith("#"));
    const cfMatches = block.match(CONTROL_FLOW_RE)?.length ?? 0;

    if (nonEmptyLines.length >= 11 && cfMatches >= 3) {
      reasons.push("large-algorithmic-code-block");
    } else if (
      nonEmptyLines.length >= 6 &&
      cfMatches >= 2 &&
      UNIVERSAL_PROBLEM_BODY_MARKERS.test(block)
    ) {
      reasons.push("problem-algorithm-body");
    }
  }

  for (const pat of UNIVERSAL_SOLUTION_PATTERNS) {
    if (pat.test(params.answer) && !reasons.includes("solution-entry-wrapper")) {
      reasons.push("solution-identifier-in-prose");
    }
  }

  const promptClass = classifySpoilerRequest(params.question, params.editor);
  if (
    promptClass.confidence !== "none" &&
    params.kind === "reference" &&
    (blocks.some((b) => (b.match(CONTROL_FLOW_RE)?.length ?? 0) >= 2) ||
      UNIVERSAL_PROBLEM_BODY_MARKERS.test(params.answer))
  ) {
    reasons.push("spoiler-prompt-generated-solution-steps");
  }

  return {
    flagged: reasons.length > 0,
    reasons: [...new Set(reasons)],
  };
}

/**
 * Strips hallucinated markdown hyperlinks not backed by a verified documentation read,
 * replaces bare invented URLs? No—leaves allowed verified URLs and enforces cross-language isolation.
 */
export function verifyReferenceReceipts(params: {
  provider: ReferenceLanguageProvider;
  allProviders: ReferenceLanguageProvider[];
  kind: "reference" | "clarification" | "redirect";
  answer: string;
  citedUrls?: string[];
  verifiedDocs: Map<string, ReferenceDocExcerpt>;
}): {
  sources: string[];
  cleanedAnswer: string;
  crossLanguageViolation: boolean;
  missingVerifiedReceipt: boolean;
} {
  const otherProviders = params.allProviders.filter(
    (p) => p.id.toLowerCase() !== params.provider.id.toLowerCase(),
  );

  let crossLanguageViolation = false;
  const isStrictlyOwnAllowed = (url: string): boolean => {
    if (!params.provider.isAllowedUrl(url)) return false;
    if (otherProviders.some((other) => other.isAllowedUrl(url))) {
      crossLanguageViolation = true;
      return false;
    }
    return true;
  };

  // Sanitize any markdown links `[label](url)` pointing to unverified or cross-language URLs.
  const cleanedAnswer = params.answer.replace(
    /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/gi,
    (full, label: string, url: string) => {
      if (params.verifiedDocs.has(url) && isStrictlyOwnAllowed(url)) {
        return full;
      }
      if (otherProviders.some((other) => other.isAllowedUrl(url))) {
        crossLanguageViolation = true;
      }
      return label;
    },
  );

  if (params.kind === "redirect") {
    return {
      sources: [],
      cleanedAnswer,
      crossLanguageViolation,
      missingVerifiedReceipt: false,
    };
  }

  const validVerifiedDocs = [...params.verifiedDocs.values()].filter((d) =>
    isStrictlyOwnAllowed(d.url),
  );
  const validByUrl = new Map(validVerifiedDocs.map((d) => [d.url, d]));

  const citedValid: string[] = [];
  for (const u of params.citedUrls ?? []) {
    const clean = u.trim();
    if (clean && validByUrl.has(clean) && !citedValid.includes(clean)) {
      citedValid.push(clean);
    }
  }

  let sources: string[] = [];
  if (citedValid.length > 0) {
    sources = citedValid;
  } else if (params.kind === "reference") {
    const toolUrls = validVerifiedDocs
      .filter((d) => d.fetchedVia === "tool")
      .map((d) => d.url);
    const prefetchUrls = validVerifiedDocs
      .filter((d) => d.fetchedVia === "prefetch")
      .map((d) => d.url);
    sources = toolUrls.length > 0 ? toolUrls : prefetchUrls;
  }

  // Deduplicate preserving order
  sources = [...new Set(sources)];

  return {
    sources,
    cleanedAnswer,
    crossLanguageViolation,
    missingVerifiedReceipt: params.kind === "reference" && sources.length === 0,
  };
}
