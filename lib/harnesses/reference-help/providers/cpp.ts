import {
  cppReferenceTool,
  cppReferenceUrl,
  readCppReference,
} from "../../../cpp-reference";
import type { EditorChatContext } from "../../../types";
import type { ReferenceDocCandidate, ReferenceLanguageProvider } from "../types";

type CppIndexEntry = {
  source: "standard" | "cppreference";
  path: string;
  title: string;
  aliases: string[];
};

const CPP_DOC_INDEX: CppIndexEntry[] = [
  // Containers
  { source: "cppreference", path: "cpp/container/vector", title: "std::vector", aliases: ["vector", "emplace_back", "push_back", "shrink_to_fit", "reserve"] },
  { source: "cppreference", path: "cpp/container/unordered_map", title: "std::unordered_map", aliases: ["unordered_map", "try_emplace", "insert_or_assign"] },
  { source: "cppreference", path: "cpp/container/unordered_map/emplace", title: "std::unordered_map::emplace", aliases: ["unordered_map::emplace", "emplace"] },
  { source: "cppreference", path: "cpp/container/unordered_set", title: "std::unordered_set", aliases: ["unordered_set"] },
  { source: "cppreference", path: "cpp/container/map", title: "std::map", aliases: ["std::map", "lower_bound", "upper_bound"] },
  { source: "cppreference", path: "cpp/container/set", title: "std::set", aliases: ["std::set"] },
  { source: "cppreference", path: "cpp/container/deque", title: "std::deque", aliases: ["deque", "push_front", "pop_front"] },
  { source: "cppreference", path: "cpp/container/priority_queue", title: "std::priority_queue", aliases: ["priority_queue", "min-heap", "max-heap"] },
  { source: "cppreference", path: "cpp/container/queue", title: "std::queue", aliases: ["std::queue"] },
  { source: "cppreference", path: "cpp/container/stack", title: "std::stack", aliases: ["std::stack"] },
  { source: "cppreference", path: "cpp/container/array", title: "std::array", aliases: ["std::array"] },
  { source: "cppreference", path: "cpp/container/span", title: "std::span", aliases: ["std::span", "subspan"] },
  // Strings
  { source: "cppreference", path: "cpp/string/basic_string", title: "std::string", aliases: ["std::string", "substr", "npos", "stoi", "to_string", "starts_with", "ends_with"] },
  { source: "cppreference", path: "cpp/string/basic_string_view", title: "std::string_view", aliases: ["string_view"] },
  { source: "cppreference", path: "cpp/string/byte", title: "Character classification", aliases: ["isalnum", "isalpha", "isdigit", "tolower", "toupper"] },
  // Algorithms & Ranges
  { source: "cppreference", path: "cpp/algorithm/sort", title: "std::sort", aliases: ["std::sort", "ranges::sort", "comparator"] },
  { source: "cppreference", path: "cpp/algorithm/stable_sort", title: "std::stable_sort", aliases: ["stable_sort"] },
  { source: "cppreference", path: "cpp/algorithm/lower_bound", title: "std::lower_bound", aliases: ["lower_bound"] },
  { source: "cppreference", path: "cpp/algorithm/upper_bound", title: "std::upper_bound", aliases: ["upper_bound"] },
  { source: "cppreference", path: "cpp/algorithm/binary_search", title: "std::binary_search", aliases: ["binary_search"] },
  { source: "cppreference", path: "cpp/algorithm/nth_element", title: "std::nth_element", aliases: ["nth_element"] },
  { source: "cppreference", path: "cpp/algorithm/max_element", title: "std::max_element", aliases: ["max_element", "min_element", "minmax_element"] },
  { source: "cppreference", path: "cpp/algorithm/reverse", title: "std::reverse", aliases: ["std::reverse"] },
  { source: "cppreference", path: "cpp/algorithm/next_permutation", title: "std::next_permutation", aliases: ["next_permutation"] },
  { source: "cppreference", path: "cpp/algorithm/ranges/sort", title: "std::ranges::sort", aliases: ["ranges::sort"] },
  // Numeric & Bit & Utility
  { source: "cppreference", path: "cpp/algorithm/accumulate", title: "std::accumulate", aliases: ["accumulate", "partial_sum", "iota"] },
  { source: "cppreference", path: "cpp/numeric/gcd", title: "std::gcd", aliases: ["std::gcd", "std::lcm"] },
  { source: "standard", path: "bit.pow.two", title: "std::bit_width / <bit>", aliases: ["bit_width", "has_single_bit", "bit_ceil", "bit_floor"] },
  { source: "cppreference", path: "cpp/utility/pair", title: "std::pair", aliases: ["std::pair", "make_pair", "structured binding"] },
  { source: "cppreference", path: "cpp/utility/tuple", title: "std::tuple", aliases: ["std::tuple", "std::tie"] },
  { source: "cppreference", path: "cpp/utility/optional", title: "std::optional", aliases: ["std::optional", "value_or"] },
  { source: "cppreference", path: "cpp/utility/functional/greater", title: "std::greater / comparators", aliases: ["std::greater", "std::less", "priority_queue comparator"] },
  { source: "cppreference", path: "cpp/iterator/distance", title: "Iterator operations", aliases: ["std::distance", "std::advance", "std::next", "std::prev", "iterator invalidation"] },
  { source: "cppreference", path: "cpp/types/climits", title: "Numeric limits", aliases: ["int_max", "int_min", "numeric_limits", "climits"] },
  // Language / Standard draft
  { source: "cppreference", path: "cpp/language/structured_binding", title: "Structured bindings", aliases: ["structured binding", "auto ["] },
  { source: "cppreference", path: "cpp/language/lambda", title: "Lambda expressions", aliases: ["lambda", "capture list"] },
];

const CPP_ALLOWED_URL_RE =
  /^https:\/\/(?:eel\.is\/c\+\+draft\/|en\.cppreference\.com\/(?:w\/)?cpp\/)/i;

function scoreCandidate(entry: CppIndexEntry, haystack: string): number {
  let best = 0;
  const bare = entry.title.replace(/^std::/, "").toLowerCase();
  if (
    bare.length >= 3 &&
    new RegExp(`\\b${bare.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(haystack)
  ) {
    best += 10;
  }
  for (const alias of entry.aliases) {
    if (haystack.includes(alias)) {
      best += alias.includes("::") ? 14 : 6;
    }
  }
  return best;
}

export const cppReferenceProvider: ReferenceLanguageProvider = {
  id: "cpp",
  displayName: "C++23",
  shortName: "C++",
  fence: "cpp",
  toolName: cppReferenceTool.name,
  toolDescription: cppReferenceTool.description,
  toolInputSchema: cppReferenceTool.inputSchema as Record<string, unknown>,
  defaultVersion: "c++23",
  runtimeInfo: {
    language: "cpp",
    editorProfile: "C++23",
    executionProfile: null,
  },
  policyNotes:
    "The reference profile is C++23 matching this editor; stick to C++23 standard APIs/syntax (call out if a feature requires C++26) and do not claim a library feature or standard version is supported by LeetCode's runtime without evidence. Include required headers and iterator/reference invalidation notes when relevant.",
  solutionEntryPatterns: [
    /\bclass\s+Solution\b/,
    /\b(?:vector|int|bool|string|long\s+long|double)\s+[a-z][A-Za-z0-9_]*\s*\([^)]*(?:vector<|string\b|TreeNode|ListNode)[^)]*\)\s*\{/,
  ],
  isAllowedUrl(url: string): boolean {
    return CPP_ALLOWED_URL_RE.test(url.trim());
  },
  resolveCandidates(
    question: string,
    editor?: EditorChatContext,
  ): ReferenceDocCandidate[] {
    const haystack = [
      question,
      editor?.selection?.text ?? "",
      editor?.cursor?.lineText ?? "",
    ]
      .join("\n")
      .toLowerCase();

    const scored = CPP_DOC_INDEX.map((entry) => ({
      entry,
      score: scoreCandidate(entry, haystack),
    }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    return scored.map(({ entry, score }) => {
      const fetchArgs = {
        source: entry.source,
        standard: "c++23",
        path: entry.path,
        section: null,
      };
      const resolved = cppReferenceUrl(fetchArgs);
      return {
        id: `cpp:${entry.source}:${entry.path}`,
        title: `C++23 · ${entry.title}`,
        url: resolved.url,
        fetchArgs,
        priority: score,
      };
    });
  },
  async readDoc(args: unknown) {
    const doc = await readCppReference(args);
    return {
      url: doc.url,
      title: `C++ ${doc.standard} Documentation`,
      text: doc.text,
      version: doc.standard,
      kind: "official-docs",
      note: doc.note,
    };
  },
};
