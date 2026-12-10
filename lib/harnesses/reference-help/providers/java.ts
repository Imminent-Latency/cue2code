import {
  javaReferenceTool,
  javaReferenceUrl,
  readJavaReference,
} from "../../../java-reference";
import type { EditorChatContext } from "../../../types";
import type { ReferenceDocCandidate, ReferenceLanguageProvider } from "../types";

type JavaIndexEntry = {
  document: "api" | "language";
  path: string;
  title: string;
  aliases: string[];
};

const JAVA_DOC_INDEX: JavaIndexEntry[] = [
  // Core Collections & Maps
  { document: "api", path: "java.base/java/util/HashMap.html", title: "HashMap", aliases: ["hashmap", "map.getordefault", "map.putifabsent", "map.computeifabsent", "map.merge", "entryset", "keyset"] },
  { document: "api", path: "java.base/java/util/LinkedHashMap.html", title: "LinkedHashMap", aliases: ["linkedhashmap", "removeeldestentry"] },
  { document: "api", path: "java.base/java/util/TreeMap.html", title: "TreeMap", aliases: ["treemap", "floorkey", "ceilingkey", "lowerkey", "higherkey", "floorentry", "ceilingentry", "navigablemap"] },
  { document: "api", path: "java.base/java/util/Map.html", title: "Map", aliases: ["map.of", "map.entry", "getordefault", "computeifabsent", "putifabsent"] },
  { document: "api", path: "java.base/java/util/HashSet.html", title: "HashSet", aliases: ["hashset", "hashset.add"] },
  { document: "api", path: "java.base/java/util/TreeSet.html", title: "TreeSet", aliases: ["treeset", "navigableset"] },
  { document: "api", path: "java.base/java/util/Set.html", title: "Set", aliases: ["set.of", "set.add"] },
  { document: "api", path: "java.base/java/util/ArrayList.html", title: "ArrayList", aliases: ["arraylist", "sublist", "ensurecapacity"] },
  { document: "api", path: "java.base/java/util/LinkedList.html", title: "LinkedList", aliases: ["linkedlist"] },
  { document: "api", path: "java.base/java/util/List.html", title: "List", aliases: ["list.of", "list.copyof", "list.sort"] },
  { document: "api", path: "java.base/java/util/ArrayDeque.html", title: "ArrayDeque", aliases: ["arraydeque", "deque", "offerfirst", "offerlast", "pollfirst", "polllast", "peekfirst", "peeklast"] },
  { document: "api", path: "java.base/java/util/PriorityQueue.html", title: "PriorityQueue", aliases: ["priorityqueue", "max-heap", "min-heap"] },
  { document: "api", path: "java.base/java/util/Queue.html", title: "Queue", aliases: ["queue.poll", "queue.offer"] },
  { document: "api", path: "java.base/java/util/Stack.html", title: "Stack", aliases: ["java.util.stack"] },
  { document: "api", path: "java.base/java/util/BitSet.html", title: "BitSet", aliases: ["bitset"] },
  // Utility helpers
  { document: "api", path: "java.base/java/util/Arrays.html", title: "Arrays", aliases: ["arrays", "arrays.sort", "arrays.binarysearch", "arrays.fill", "arrays.copyof", "arrays.copyofrange", "copyofrange", "copy range", "arrays.aslist", "arrays.equals", "arrays.deepequals", "arrays.stream", "reverse array", "reverse an array", "sort array", "int[]"] },
  { document: "api", path: "java.base/java/util/Collections.html", title: "Collections", aliases: ["collections", "collections.sort", "collections.binarysearch", "collections.reverseorder", "collections.reverse", "collections.swap", "collections.min", "collections.max", "collections.frequency", "reverse array", "reverse an array", "reverse list", "reverse a list"] },
  { document: "api", path: "java.base/java/util/Comparator.html", title: "Comparator", aliases: ["comparator", "comparingint", "comparinglong", "reverseorder", "thencomparing"] },
  { document: "api", path: "java.base/java/util/Objects.html", title: "Objects", aliases: ["objects.equals", "objects.hash", "objects.requirenonnull"] },
  { document: "api", path: "java.base/java/util/Optional.html", title: "Optional", aliases: ["optional", "orelse", "orelseget", "ispresent", "ifpresent"] },
  { document: "api", path: "java.base/java/util/Iterator.html", title: "Iterator", aliases: ["iterator", "hasnext", "listiterator"] },
  // java.lang & Numbers
  { document: "api", path: "java.base/java/lang/String.html", title: "String", aliases: ["string", "substring", "tochararray", "charat", "indexof", "lastindexof", "split", "string.join", "string.valueof", "codepointat", "strip"] },
  { document: "api", path: "java.base/java/lang/StringBuilder.html", title: "StringBuilder", aliases: ["stringbuilder", "deletecharat", "setlength"] },
  { document: "api", path: "java.base/java/lang/Character.html", title: "Character", aliases: ["character", "isletterordigit", "isdigit", "isletter", "tolowercase", "touppercase", "getnumericvalue"] },
  { document: "api", path: "java.base/java/lang/Integer.html", title: "Integer", aliases: ["integer", "integer.max_value", "integer.min_value", "parseint", "bitcount", "numberofleadingzeros", "highestonebit", "integer.compare", "tobinarystring"] },
  { document: "api", path: "java.base/java/lang/Long.html", title: "Long", aliases: ["long.max_value", "long.min_value", "parselong", "long.compare", "long.bitcount"] },
  { document: "api", path: "java.base/java/lang/Math.html", title: "Math", aliases: ["math", "math.ceildiv", "math.floordiv", "math.floormod", "math.max", "math.min", "math.abs", "math.pow", "math.sqrt", "math.clamp"] },
  { document: "api", path: "java.base/java/lang/Comparable.html", title: "Comparable", aliases: ["comparable", "compareto"] },
  { document: "api", path: "java.base/java/lang/Record.html", title: "Record", aliases: ["java record", "record class"] },
  // Math / Regex / Streams / Function
  { document: "api", path: "java.base/java/math/BigInteger.html", title: "BigInteger", aliases: ["biginteger"] },
  { document: "api", path: "java.base/java/util/regex/Pattern.html", title: "Pattern", aliases: ["regex", "pattern.compile", "matcher"] },
  { document: "api", path: "java.base/java/util/stream/Stream.html", title: "Stream", aliases: ["stream", "maptoint", "flatmap", "collect"] },
  { document: "api", path: "java.base/java/util/stream/IntStream.html", title: "IntStream", aliases: ["intstream", "rangeclosed", "boxed"] },
  { document: "api", path: "java.base/java/util/stream/Collectors.html", title: "Collectors", aliases: ["collectors", "groupingby", "tolist", "joining"] },
  // JLS chapters
  { document: "language", path: "jls-4.html", title: "JLS §4 Types & Values", aliases: ["autoboxing", "unboxing", "primitive", "widening", "integer cache", "overflow"] },
  { document: "language", path: "jls-10.html", title: "JLS §10 Arrays", aliases: ["array initialization", "jagged array", "2d array"] },
  { document: "language", path: "jls-14.html", title: "JLS §14 Blocks & Statements", aliases: ["enhanced for", "switch expression", "yield", "try-with-resources"] },
  { document: "language", path: "jls-15.html", title: "JLS §15 Expressions & Lambdas", aliases: ["lambda", "effectively final", "method reference", "ternary", "operator precedence"] },
];

const JAVA_ALLOWED_URL_RE =
  /^https:\/\/docs\.oracle\.com\/(?:en\/java\/javase\/(?:11|17|21|25)\/docs\/api\/|javase\/8\/docs\/api\/|javase\/specs\/jls\/se(?:8|11|17|21|25)\/html\/)/i;

function scoreCandidate(entry: JavaIndexEntry, haystack: string): number {
  let best = 0;
  const titleLower = entry.title.toLowerCase();
  if (new RegExp(`\\b${titleLower.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`).test(haystack)) {
    best += 10;
  }
  for (const alias of entry.aliases) {
    if (haystack.includes(alias)) {
      best += alias.includes(".") ? 14 : 6;
    }
  }
  return best;
}

export const javaReferenceProvider: ReferenceLanguageProvider = {
  id: "java",
  displayName: "Java 25",
  shortName: "Java",
  fence: "java",
  toolName: javaReferenceTool.name,
  toolDescription: javaReferenceTool.description,
  toolInputSchema: javaReferenceTool.inputSchema as Record<string, unknown>,
  defaultVersion: "25",
  runtimeInfo: {
    language: "java",
    editorJava: 25,
    executionJava: null,
    editorProfile: "Java 25",
    executionProfile: null,
  },
  policyNotes:
    "The reference profile is Java 25 matching this editor; do not claim a method is supported by LeetCode's runtime without evidence.",
  solutionEntryPatterns: [
    /\bclass\s+Solution\b/,
    /\bpublic\s+(?:int|long|boolean|double|void|String|List|int\[\]|boolean\[\]|void)\s+[a-z][A-Za-z0-9_]*\s*\([^)]*(?:\[\]|List<|Map<|TreeNode|ListNode)[^)]*\)\s*\{/,
  ],
  isAllowedUrl(url: string): boolean {
    return JAVA_ALLOWED_URL_RE.test(url.trim());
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

    const scored = JAVA_DOC_INDEX.map((entry) => ({
      entry,
      score: scoreCandidate(entry, haystack),
    }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 3);

    return scored.map(({ entry, score }) => {
      const fetchArgs = {
        version: 25,
        document: entry.document,
        path: entry.path,
        section: null,
      };
      const resolved = javaReferenceUrl(fetchArgs);
      return {
        id: `java:${entry.path}`,
        title: `Java 25 · ${entry.title}`,
        url: resolved.url,
        fetchArgs,
        priority: score,
      };
    });
  },
  async readDoc(args: unknown) {
    const doc = await readJavaReference(args);
    return {
      url: doc.url,
      title: `Java ${doc.version} Documentation`,
      text: doc.text,
      version: String(doc.version),
      kind: "official-docs",
      note: doc.note,
    };
  },
};
