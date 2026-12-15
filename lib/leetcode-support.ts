import { maskJavaNonCode } from "./java-imports";
import type { LanguageId } from "./languages";

export type SupportContext = {
  initialSource?: string;
  supportCode?: string;
  content?: string;
};

export type LspPosition = { line: number; character: number };
export type LspRange = { start: LspPosition; end: LspPosition };

export type JavaWrapResult = {
  text: string;
  insertLine: number;
  addedLines: number;
  definedTypes: string[];
};

export type CppWrapResult = {
  text: string;
  lineOffset: number;
  definedTypes: string[];
};

export type SupportAnalysis = {
  extractedCode: string;
  definedTypes: string[];
  unresolvedTypes: string[];
};

const JAVA_UTIL_TYPES = new Set([
  "List",
  "ArrayList",
  "LinkedList",
  "Map",
  "HashMap",
  "Set",
  "HashSet",
  "Queue",
  "Deque",
  "ArrayDeque",
  "Stack",
  "Collection",
  "Iterator",
  "PriorityQueue",
  "TreeMap",
  "TreeSet",
  "Comparator",
]);

const JAVA_STD_TYPES = new Set([
  // java.lang & primitives/wrappers
  "Object",
  "String",
  "StringBuilder",
  "StringBuffer",
  "CharSequence",
  "Character",
  "Byte",
  "Short",
  "Integer",
  "Long",
  "Float",
  "Double",
  "Boolean",
  "Void",
  "Number",
  "Math",
  "StrictMath",
  "System",
  "Runtime",
  "Thread",
  "Runnable",
  "Comparable",
  "Iterable",
  "Cloneable",
  "AutoCloseable",
  "Override",
  "SuppressWarnings",
  "FunctionalInterface",
  "Deprecated",
  "Exception",
  "RuntimeException",
  "IllegalArgumentException",
  "IllegalStateException",
  "UnsupportedOperationException",
  "IndexOutOfBoundsException",
  "NullPointerException",
  "ArithmeticException",
  "Throwable",
  "Error",
  "Enum",
  "Record",
  "Class",
  "Process",
  // java.util & java.util.function / stream
  ...JAVA_UTIL_TYPES,
  "Arrays",
  "Collections",
  "Objects",
  "Optional",
  "OptionalInt",
  "OptionalLong",
  "OptionalDouble",
  "BitSet",
  "Random",
  "SplittableRandom",
  "AbstractMap",
  "SimpleEntry",
  "SimpleImmutableEntry",
  "EnumMap",
  "EnumSet",
  "IdentityHashMap",
  "LinkedHashMap",
  "LinkedHashSet",
  "WeakHashMap",
  "SortedMap",
  "NavigableMap",
  "SortedSet",
  "NavigableSet",
  "ListIterator",
  "Spliterator",
  "Scanner",
  "StringTokenizer",
  "Stream",
  "IntStream",
  "LongStream",
  "DoubleStream",
  "Collectors",
  "Function",
  "BiFunction",
  "Consumer",
  "BiConsumer",
  "Supplier",
  "Predicate",
  "BiPredicate",
  "UnaryOperator",
  "BinaryOperator",
  "IntUnaryOperator",
  "IntBinaryOperator",
  "IntPredicate",
  "ToIntFunction",
  "ConcurrentHashMap",
  "ArrayBlockingQueue",
  "LinkedBlockingQueue",
  "BigInteger",
  "BigDecimal",
]);

const CPP_STD_TYPES = new Set([
  "Solution",
  "String",
  "Vector",
  "Pair",
  "Tuple",
  "Optional",
  "Variant",
  "Expected",
  "Span",
  "Generator",
  "Mdspan",
]);

const CANONICAL_JAVA_HELPERS: Record<string, string> = {
  ListNode: `class ListNode {
    int val;
    ListNode next;
    ListNode() {}
    ListNode(int val) { this.val = val; }
    ListNode(int val, ListNode next) { this.val = val; this.next = next; }
}`,
  TreeNode: `class TreeNode {
    int val;
    TreeNode left;
    TreeNode right;
    TreeNode() {}
    TreeNode(int val) { this.val = val; }
    TreeNode(int val, TreeNode left, TreeNode right) {
        this.val = val;
        this.left = left;
        this.right = right;
    }
}`,
  VersionControl: `class VersionControl {
    boolean isBadVersion(int version) { return false; }
}`,
  GuessGame: `class GuessGame {
    int guess(int num) { return 0; }
}`,
  Reader4: `class Reader4 {
    int read4(char[] buf4) { return 0; }
}`,
  Relation: `class Relation {
    boolean knows(int a, int b) { return false; }
}`,
  SolBase: `class SolBase {
    public int rand7() { return 1; }
}`,
  NestedInteger: `interface NestedInteger {
    boolean isInteger();
    Integer getInteger();
    void setInteger(int value);
    void add(NestedInteger ni);
    java.util.List<NestedInteger> getList();
}`,
  MountainArray: `interface MountainArray {
    int get(int index);
    int length();
}`,
  ImmutableListNode: `interface ImmutableListNode {
    void printValue();
    ImmutableListNode getNext();
}`,
  BinaryMatrix: `interface BinaryMatrix {
    int get(int row, int col);
    java.util.List<Integer> dimensions();
}`,
  ArrayReader: `interface ArrayReader {
    int get(int index);
}`,
  HtmlParser: `interface HtmlParser {
    java.util.List<String> getUrls(String url);
}`,
  Robot: `interface Robot {
    boolean move();
    void turnLeft();
    void turnRight();
    void clean();
}`,
  Master: `interface Master {
    int guess(String word);
}`,
  Sea: `class Sea {
    public boolean hasShips(int[] topRight, int[] bottomLeft) { return false; }
}`,
  CustomFunction: `class CustomFunction {
    public int f(int x, int y) { return 0; }
}`,
  Employee: `class Employee {
    public int id;
    public int importance;
    public java.util.List<Integer> subordinates;
}`,
  Interval: `class Interval {
    public int start;
    public int end;
    public Interval() {}
    public Interval(int start, int end) { this.start = start; this.end = end; }
}`,
  Point: `class Point {
    public int x;
    public int y;
    public Point() {}
    public Point(int x, int y) { this.x = x; this.y = y; }
}`,
};

const CANONICAL_CPP_HELPERS: Record<string, string> = {
  ListNode: `struct ListNode {
    int val;
    ListNode *next;
    ListNode() : val(0), next(nullptr) {}
    ListNode(int x) : val(x), next(nullptr) {}
    ListNode(int x, ListNode *next) : val(x), next(next) {}
};`,
  TreeNode: `struct TreeNode {
    int val;
    TreeNode *left;
    TreeNode *right;
    TreeNode() : val(0), left(nullptr), right(nullptr) {}
    TreeNode(int x) : val(x), left(nullptr), right(nullptr) {}
    TreeNode(int x, TreeNode *left, TreeNode *right) : val(x), left(left), right(right) {}
};`,
  NestedInteger: `class NestedInteger {
  public:
    bool isInteger() const;
    int getInteger() const;
    void add(const NestedInteger &ni);
    const vector<NestedInteger> &getList() const;
};`,
  MountainArray: `class MountainArray {
  public:
    int get(int index);
    int length();
};`,
  ImmutableListNode: `class ImmutableListNode {
  public:
    void printValue();
    ImmutableListNode* getNext();
};`,
  BinaryMatrix: `class BinaryMatrix {
  public:
    int get(int row, int col);
    vector<int> dimensions();
};`,
  ArrayReader: `class ArrayReader {
  public:
    int get(int index);
};`,
  HtmlParser: `class HtmlParser {
  public:
    vector<string> getUrls(string url);
};`,
  Robot: `class Robot {
  public:
    bool move();
    void turnLeft();
    void turnRight();
    void clean();
};`,
  Master: `class Master {
  public:
    int guess(string word);
};`,
  Sea: `class Sea {
  public:
    bool hasShips(vector<int> topRight, vector<int> bottomLeft);
};`,
  CustomFunction: `class CustomFunction {
  public:
    int f(int x, int y);
};`,
  Employee: `class Employee {
  public:
    int id;
    int importance;
    vector<int> subordinates;
};`,
  Interval: `struct Interval {
    int start;
    int end;
    Interval() : start(0), end(0) {}
    Interval(int s, int e) : start(s), end(e) {}
};`,
  Point: `struct Point {
    int x;
    int y;
    Point() : x(0), y(0) {}
    Point(int a, int b) : x(a), y(b) {}
};`,
};

const CANONICAL_CPP_APIS: Record<string, { fn: string; decl: string }> = {
  isBadVersion: { fn: "isBadVersion", decl: "bool isBadVersion(int version);" },
  guess: { fn: "guess", decl: "int guess(int num);" },
  read4: { fn: "read4", decl: "int read4(char *buf4);" },
  knows: { fn: "knows", decl: "bool knows(int a, int b);" },
  rand7: { fn: "rand7", decl: "int rand7();" },
};

function stripCommentsFromCpp(source: string): string {
  return source
    .replace(/R"([^()\s\\]{0,16})\([\s\S]*?\)\1"/g, " ")
    .replace(/"(?:\\[\s\S]|[^"\\\r\n])*"/g, " ")
    .replace(/'(?:\\[\s\S]|[^'\\\r\n])*'/g, " ")
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\r\n]*/g, " ");
}

function extractCommentPayloads(source: string): string[] {
  const payloads: string[] = [];
  const tokenRe =
    /\/\*[\s\S]*?\*\/|(?:^[ \t]*\/\/[^\r\n]*(?:\r?\n|$))+|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'/gm;
  for (const m of source.matchAll(tokenRe)) {
    const raw = m[0];
    if (raw.startsWith("/*")) {
      const inner = raw
        .replace(/^\/\*\*?/, "")
        .replace(/\*\/$/, "")
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*\*\s?/, ""))
        .join("\n")
        .trim();
      if (inner) payloads.push(inner);
    } else if (/^\s*\/\//.test(raw)) {
      const inner = raw
        .split(/\r?\n/)
        .map((line) => line.replace(/^\s*\/\/\s?/, ""))
        .join("\n")
        .trim();
      if (inner) payloads.push(inner);
    }
  }
  return payloads;
}

function balanceBracesEnd(text: string, openBraceIndex: number): number {
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inLineComment = false;
  let inBlockComment = false;
  for (let i = openBraceIndex; i < text.length; i++) {
    const ch = text[i];
    const next = text[i + 1] ?? "";
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      if (ch === "\\") {
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      if (ch === "\\") {
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function stripJavaHelperLineComments(code: string): string {
  let out = "";
  let inSingle = false;
  let inDouble = false;
  let inBlockComment = false;
  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1] ?? "";
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inSingle) {
      out += ch;
      if (ch === "\\") {
        out += next;
        i++;
      } else if (ch === "'") {
        inSingle = false;
      }
      continue;
    }
    if (inDouble) {
      out += ch;
      if (ch === "\\") {
        out += next;
        i++;
      } else if (ch === '"') {
        inDouble = false;
      }
      continue;
    }
    if (ch === "/" && next === "/") {
      while (i < code.length && code[i] !== "\n") i++;
      if (i < code.length && code[i] === "\n") out += "\n";
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === "'") inSingle = true;
    else if (ch === '"') inDouble = true;
    out += ch;
  }
  return out
    .split(/\r?\n/)
    .filter((l) => l.trim().length > 0)
    .join("\n");
}

function qualifyJavaUtilTypesOutsideLiterals(code: string): string {
  // Replace bare java.util identifiers outside strings/comments with java.util.<Name>
  const tokenRe =
    /\/\*[\s\S]*?\*\/|"(?:\\[\s\S]|[^"\\\r\n])*"|'(?:\\[\s\S]|[^'\\\r\n])*'|([.\w$]*)\b([A-Za-z_$][\w$]*)\b/g;
  return code.replace(tokenRe, (full, _prefix, ident, offset) => {
    if (!ident || !JAVA_UTIL_TYPES.has(ident)) return full;
    // Check character immediately before ident inside full match
    const prefixLen = full.length - ident.length;
    if (prefixLen > 0 && full[prefixLen - 1] === ".") return full;
    // Check character immediately before match in source if match starts at ident
    if (prefixLen === 0 && offset > 0 && code[offset - 1] === ".") return full;
    return full.slice(0, prefixLen) + `java.util.${ident}`;
  });
}

function stubConcreteBodylessMethods(code: string, isInterfaceOrAbstract: boolean): string {
  if (isInterfaceOrAbstract) return code;
  // Walk lines tracking brace depth so we only rewrite top-level class member signatures (depth === 1).
  const lines = code.split(/\r?\n/);
  let depth = 0;
  const result = lines.map((line) => {
    const trimmed = line.trim();
    const atMemberLevel = depth === 1;
    let rewritten = line;
    if (
      atMemberLevel &&
      !/\b(?:abstract|native)\b/.test(trimmed) &&
      !trimmed.includes("=") &&
      /^(?:(?:public|protected|private|static|final|synchronized)\s+)*[A-Za-z_$][\w$.<>\[\],\s]*\([^;{}]*\)\s*;$/.test(
        trimmed,
      )
    ) {
      rewritten = line.replace(/;\s*$/, " { throw new UnsupportedOperationException(); }");
    }
    const clean = maskJavaNonCode(line);
    for (const ch of clean) {
      if (ch === "{") depth++;
      else if (ch === "}") depth--;
    }
    return rewritten;
  });
  return result.join("\n");
}

const STRING_FIELD_INIT_RE =
  /^([ \t]*(?:(?:public|protected|private|static|final|const|constexpr)\s+)*[A-Za-z_:<>*$\[\]\s]+\s+[A-Za-z_$][\w$]*)\s*=\s*(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')\s*;/gm;

function stripMemberStringInitializers(code: string): string {
  return code.replace(STRING_FIELD_INIT_RE, "$1;");
}

function boundSupportCode(code: string, maxBytes = 16_000): string {
  if (!code || Buffer.byteLength(code, "utf8") <= maxBytes) return code;
  const lines = code.split("\n");
  const out: string[] = [];
  let used = 0;
  for (const line of lines) {
    const nextBytes = Buffer.byteLength(line + "\n", "utf8");
    if (used + nextBytes > maxBytes) break;
    out.push(line);
    used += nextBytes;
  }
  return out.length > 0 ? out.join("\n") + "\n" : "";
}

export function normalizeJavaHelperDeclaration(raw: string): string {
  let cleaned = stripJavaHelperLineComments(raw).trim();
  // Strip top-level `public ` modifier so helper classes/interfaces can live alongside `class Solution` in Solution.java
  cleaned = cleaned.replace(/^public\s+/, "");
  cleaned = stripMemberStringInitializers(cleaned);
  const headerMatch = /^([^{]+)\{/.exec(cleaned);
  const header = headerMatch?.[1] ?? "";
  const isInterfaceOrAbstract = /\b(?:interface|abstract)\b/.test(header);
  cleaned = stubConcreteBodylessMethods(cleaned, isInterfaceOrAbstract);
  cleaned = qualifyJavaUtilTypesOutsideLiterals(cleaned);
  return cleaned;
}

const JAVA_TYPE_HEADER_RE =
  /(?:^|[\r\n;])\s*((?:(?:public|protected|private|static|abstract|final|sealed|non-sealed)\s+)*(class|interface|enum|record)\s+([A-Za-z_$][\w$]*)(?:\s*<[^>{}]*>)?(?:\s+(?:extends|implements)\s+[^{;]+)?)\s*\{/g;

function extractJavaDeclsFromText(
  text: string,
  skipNames: Set<string>,
): { name: string; code: string }[] {
  const out: { name: string; code: string }[] = [];
  JAVA_TYPE_HEADER_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = JAVA_TYPE_HEADER_RE.exec(text)) !== null) {
    const name = match[3];
    const bracePos = match.index + match[0].length - 1;
    const end = balanceBracesEnd(text, bracePos);
    if (end < 0) continue;
    JAVA_TYPE_HEADER_RE.lastIndex = end + 1;
    if (name === "Solution" || skipNames.has(name)) continue;
    const declStart = match.index + match[0].indexOf(match[1]);
    const rawDecl = text.slice(declStart, end + 1).trim();
    skipNames.add(name);
    out.push({ name, code: normalizeJavaHelperDeclaration(rawDecl) });
  }
  return out;
}

function inferCanonicalNodeJava(source: string, content?: string): string {
  const combined = `${source}\n${content ?? ""}`;
  if (/\bneighbors\b/.test(combined)) {
    return `class Node {
    public int val;
    public java.util.List<Node> neighbors;
    public Node() { val = 0; neighbors = new java.util.ArrayList<Node>(); }
    public Node(int _val) { val = _val; neighbors = new java.util.ArrayList<Node>(); }
    public Node(int _val, java.util.ArrayList<Node> _neighbors) { val = _val; neighbors = _neighbors; }
}`;
  }
  if (/\brandom\b/.test(combined)) {
    return `class Node {
    int val;
    Node next;
    Node random;
    public Node(int val) { this.val = val; this.next = null; this.random = null; }
}`;
  }
  if (/\bprev\b/.test(combined) && /\bchild\b/.test(combined)) {
    return `class Node {
    public int val;
    public Node prev;
    public Node next;
    public Node child;
}`;
  }
  if (/\btopLeft\b|\bisLeaf\b/.test(combined)) {
    return `class Node {
    public boolean val;
    public boolean isLeaf;
    public Node topLeft;
    public Node topRight;
    public Node bottomLeft;
    public Node bottomRight;
    public Node() {}
    public Node(boolean val, boolean isLeaf, Node topLeft, Node topRight, Node bottomLeft, Node bottomRight) {
        this.val = val; this.isLeaf = isLeaf;
        this.topLeft = topLeft; this.topRight = topRight;
        this.bottomLeft = bottomLeft; this.bottomRight = bottomRight;
    }
}`;
  }
  if (/\bleft\b|\bright\b/.test(combined)) {
    return `class Node {
    public int val;
    public Node left;
    public Node right;
    public Node next;
    public Node() {}
    public Node(int _val) { val = _val; }
    public Node(int _val, Node _left, Node _right, Node _next) {
        val = _val; left = _left; right = _right; next = _next;
    }
}`;
  }
  return `class Node {
    public int val;
    public java.util.List<Node> children;
    public Node() {}
    public Node(int _val) { val = _val; }
    public Node(int _val, java.util.List<Node> _children) { val = _val; children = _children; }
}`;
}

function inferCanonicalNodeCpp(source: string, content?: string): string {
  const combined = `${source}\n${content ?? ""}`;
  if (/\bneighbors\b/.test(combined)) {
    return `class Node {
public:
    int val;
    vector<Node*> neighbors;
    Node() { val = 0; neighbors = vector<Node*>(); }
    Node(int _val) { val = _val; neighbors = vector<Node*>(); }
    Node(int _val, vector<Node*> _neighbors) { val = _val; neighbors = _neighbors; }
};`;
  }
  if (/\brandom\b/.test(combined)) {
    return `class Node {
public:
    int val;
    Node* next;
    Node* random;
    Node(int _val) { val = _val; next = NULL; random = NULL; }
};`;
  }
  if (/\bprev\b/.test(combined) && /\bchild\b/.test(combined)) {
    return `class Node {
public:
    int val;
    Node* prev;
    Node* next;
    Node* child;
};`;
  }
  if (/\bleft\b|\bright\b/.test(combined)) {
    return `class Node {
public:
    int val;
    Node* left;
    Node* right;
    Node* next;
    Node() : val(0), left(NULL), right(NULL), next(NULL) {}
    Node(int _val) : val(_val), left(NULL), right(NULL), next(NULL) {}
    Node(int _val, Node* _left, Node* _right, Node* _next)
        : val(_val), left(_left), right(_right), next(_next) {}
};`;
  }
  return `class Node {
public:
    int val;
    vector<Node*> children;
    Node() {}
    Node(int _val) { val = _val; }
    Node(int _val, vector<Node*> _children) { val = _val; children = _children; }
};`;
}

function extractJavaCommentedApiMethods(
  commentPayloads: string[],
): string[] {
  const methods: string[] = [];
  const seen = new Set<string>();
  const apiRe =
    /^[ \t]*(?:(?:public|protected|private|static|abstract)\s+)*([A-Za-z_$][\w$.<>\[\]]*)\s+([A-Za-z_$][\w$]*)\s*\(([^();{}]*)\)\s*;/gm;
  for (const payload of commentPayloads) {
    // Skip payloads that already contain a full class/interface wrapper so we don't duplicate methods inside classes
    const strippedPayload = payload.replace(/\{[\s\S]*\}/g, " ");
    apiRe.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = apiRe.exec(strippedPayload)) !== null) {
      const ret = m[1].trim();
      const name = m[2].trim();
      const params = m[3].trim();
      if (["return", "throw", "new"].includes(ret)) continue;
      if (seen.has(name)) continue;
      seen.add(name);
      const retExpr =
        ret === "void"
          ? ""
          : ret === "boolean"
            ? " return false;"
            : /^(?:int|long|short|byte|char|float|double)$/.test(ret)
              ? " return 0;"
              : " return null;";
      methods.push(`    ${ret} ${name}(${params}) {${retExpr} }`);
    }
  }
  return methods;
}

export function extractJavaSupportTypes(
  source: string,
  opts?: SupportContext,
): { code: string; definedTypes: string[] } {
  const maskedActive = maskJavaNonCode(source);
  const existingTypes = new Set<string>();
  for (const m of maskedActive.matchAll(
    /\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)\b/g,
  )) {
    if (m[1] !== "Solution") existingTypes.add(m[1]);
  }

  const seen = new Set<string>(existingTypes);
  const extracted: { name: string; code: string }[] = [];

  // 1. Scan active source comments, then initialSource comments (handles deleted starter comments)
  const sourcesToScan = [source];
  if (opts?.initialSource && opts.initialSource !== source) {
    sourcesToScan.push(opts.initialSource);
  }
  const allCommentPayloads: string[] = [];
  for (const src of sourcesToScan) {
    const payloads = extractCommentPayloads(src);
    allCommentPayloads.push(...payloads);
    for (const payload of payloads) {
      extracted.push(...extractJavaDeclsFromText(payload, seen));
    }
  }

  // 2. Merge persisted/prescribed supportCode
  if (opts?.supportCode?.trim()) {
    extracted.push(...extractJavaDeclsFromText(opts.supportCode, seen));
  }

  // 3. Hidden parent classes (e.g., `class Solution extends VersionControl`)
  const parentCheckSources = [maskedActive];
  if (opts?.initialSource && opts.initialSource !== source) {
    parentCheckSources.push(maskJavaNonCode(opts.initialSource));
  }
  for (const checkText of parentCheckSources) {
    for (const m of checkText.matchAll(
      /\bclass\s+Solution\b[^{]*\bextends\s+([A-Za-z_$][\w$]*)\b/g,
    )) {
      const parentName = m[1];
      if (parentName === "Solution" || seen.has(parentName)) continue;
      if (CANONICAL_JAVA_HELPERS[parentName]) {
        seen.add(parentName);
        extracted.push({
          name: parentName,
          code: normalizeJavaHelperDeclaration(CANONICAL_JAVA_HELPERS[parentName]),
        });
      } else {
        const apiMethods = extractJavaCommentedApiMethods(allCommentPayloads);
        seen.add(parentName);
        extracted.push({
          name: parentName,
          code: apiMethods.length
            ? `class ${parentName} {\n${apiMethods.join("\n")}\n}`
            : `class ${parentName} {}`,
        });
      }
    }
  }

  // 4. Canonical LeetCode Java fallbacks for active referenced types (e.g., deleted ListNode/TreeNode comments)
  const activeIdents = new Set<string>();
  for (const m of maskedActive.matchAll(/\b([A-Za-z_$][\w$]*)\b/g)) {
    activeIdents.add(m[1]);
  }
  for (const [name, stub] of Object.entries(CANONICAL_JAVA_HELPERS)) {
    if (!seen.has(name) && activeIdents.has(name)) {
      seen.add(name);
      extracted.push({ name, code: normalizeJavaHelperDeclaration(stub) });
    }
  }
  if (!seen.has("Node") && activeIdents.has("Node")) {
    seen.add("Node");
    extracted.push({
      name: "Node",
      code: normalizeJavaHelperDeclaration(inferCanonicalNodeJava(source, opts?.content)),
    });
  }

  const definedTypes = extracted.map((e) => e.name);
  const code = extracted.length
    ? boundSupportCode(extracted.map((e) => e.code).join("\n") + "\n")
    : "";
  return { code, definedTypes };
}

function findJavaHelperInsertLine(source: string): number {
  const masked = maskJavaNonCode(source);
  const lines = masked.split("\n");
  let insertLine = 0;
  let inStatement = false;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    if (!trimmed && !inStatement) continue;
    if (inStatement || /^(?:package|import)\b/.test(trimmed)) {
      if (trimmed.includes(";")) {
        inStatement = false;
        insertLine = i + 1;
      } else {
        inStatement = true;
      }
      continue;
    }
    break;
  }
  return insertLine;
}

export function wrapJavaForLsp(
  source: string,
  opts?: SupportContext,
): JavaWrapResult {
  const { code, definedTypes } = extractJavaSupportTypes(source, opts);
  if (!code) {
    return { text: source, insertLine: 0, addedLines: 0, definedTypes: [] };
  }
  const insertLine = findJavaHelperInsertLine(source);
  const helperLines = code.replace(/\n$/, "").split("\n");
  const lines = source.split("\n");
  const merged = [
    ...lines.slice(0, insertLine),
    ...helperLines,
    ...lines.slice(insertLine),
  ];
  return {
    text: merged.join("\n"),
    insertLine,
    addedLines: helperLines.length,
    definedTypes,
  };
}

export function isSyntheticJavaLine(
  line: number,
  insertLine: number,
  addedLines: number,
): boolean {
  return addedLines > 0 && line >= insertLine && line < insertLine + addedLines;
}

export function shiftJavaPosition(
  pos: LspPosition,
  insertLine: number,
  addedLines: number,
): LspPosition {
  if (addedLines <= 0 || pos.line < insertLine) return pos;
  return { line: pos.line + addedLines, character: pos.character };
}

export function unshiftJavaPosition(
  pos: LspPosition,
  insertLine: number,
  addedLines: number,
): LspPosition {
  if (addedLines <= 0 || pos.line < insertLine + addedLines) return pos;
  return { line: pos.line - addedLines, character: pos.character };
}

export function shiftJavaRange(
  range: LspRange,
  insertLine: number,
  addedLines: number,
): LspRange {
  return {
    start: shiftJavaPosition(range.start, insertLine, addedLines),
    end: shiftJavaPosition(range.end, insertLine, addedLines),
  };
}

export function unshiftJavaRange(
  range: LspRange,
  insertLine: number,
  addedLines: number,
): LspRange {
  return {
    start: unshiftJavaPosition(range.start, insertLine, addedLines),
    end: unshiftJavaPosition(range.end, insertLine, addedLines),
  };
}

function extractCppDeclsFromText(
  text: string,
  skipTypes: Set<string>,
  skipFns: Set<string>,
): { names: string[]; decls: string[] } {
  const names: string[] = [];
  const decls: string[] = [];

  const headerRe = /\b(struct|class)\s+([A-Za-z_]\w*)\s*(?::[^{;]+)?\{/g;
  let match: RegExpExecArray | null;
  while ((match = headerRe.exec(text)) !== null) {
    const name = match[2];
    const bracePos = match.index + match[0].length - 1;
    const braceEnd = balanceBracesEnd(text, bracePos);
    if (braceEnd < 0) continue;
    const rest = text.slice(braceEnd + 1);
    const semi = /^\s*;/.exec(rest);
    if (!semi) continue;
    const end = braceEnd + 1 + semi[0].length;
    headerRe.lastIndex = end;
    if (name === "Solution" || skipTypes.has(name)) continue;
    skipTypes.add(name);
  const rawDecl = stripCommentsFromCpp(text.slice(match.index, end)).trim();
  names.push(name);
  decls.push(stripMemberStringInitializers(rawDecl));
  }

  // Also extract standalone commented LeetCode C++ API forward declarations (e.g., `bool isBadVersion(int version);`)
  const withoutBlocks = text.replace(/\{[\s\S]*\}/g, " ");
  const fnRe =
    /^[ \t]*(?:[A-Za-z_][\w:<>*&\s]*?)\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*;/gm;
  let fnMatch: RegExpExecArray | null;
  while ((fnMatch = fnRe.exec(withoutBlocks)) !== null) {
    const fnName = fnMatch[1];
    if (skipFns.has(fnName) || /^(?:return|if|for|while|switch)$/.test(fnName)) {
      continue;
    }
    const decl = fnMatch[0].trim();
    if (!decl.includes("(")) continue;
    skipFns.add(fnName);
    names.push(fnName);
    decls.push(decl);
  }

  return { names, decls };
}

export function extractCppSupportTypes(
  source: string,
  opts?: SupportContext,
): { code: string; definedTypes: string[] } {
  const nonComment = stripCommentsFromCpp(source);
  const existingTypes = new Set<string>();
  for (const m of nonComment.matchAll(/\b(?:struct|class)\s+([A-Za-z_]\w*)\b/g)) {
    if (m[1] !== "Solution") existingTypes.add(m[1]);
  }
  const existingFns = new Set<string>();
  for (const m of nonComment.matchAll(
    /(?:^|[\r\n;])\s*[A-Za-z_][\w:<>*&\s]*\b([A-Za-z_]\w*)\s*\([^;{}]*\)\s*(?:;|\{)/g,
  )) {
    existingFns.add(m[1]);
  }

  const seenTypes = new Set<string>(existingTypes);
  const seenFns = new Set<string>(existingFns);
  const extractedNames: string[] = [];
  const extractedDecls: string[] = [];

  // 1. Scan active source comments, then initialSource comments
  const sourcesToScan = [source];
  if (opts?.initialSource && opts.initialSource !== source) {
    sourcesToScan.push(opts.initialSource);
  }
  for (const src of sourcesToScan) {
    for (const payload of extractCommentPayloads(src)) {
      const res = extractCppDeclsFromText(payload, seenTypes, seenFns);
      extractedNames.push(...res.names);
      extractedDecls.push(...res.decls);
    }
  }

  // 2. Merge persisted/prescribed supportCode
  if (opts?.supportCode?.trim()) {
    const res = extractCppDeclsFromText(opts.supportCode, seenTypes, seenFns);
    extractedNames.push(...res.names);
    extractedDecls.push(...res.decls);
  }

  // 3. Canonical C++ fallbacks for active referenced types/APIs
  const activeIdents = new Set<string>();
  for (const m of nonComment.matchAll(/\b([A-Za-z_]\w*)\b/g)) {
    activeIdents.add(m[1]);
  }
  for (const [name, stub] of Object.entries(CANONICAL_CPP_HELPERS)) {
    if (!seenTypes.has(name) && activeIdents.has(name)) {
      seenTypes.add(name);
      extractedNames.push(name);
      extractedDecls.push(stub);
    }
  }
  if (!seenTypes.has("Node") && activeIdents.has("Node")) {
    seenTypes.add("Node");
    extractedNames.push("Node");
    extractedDecls.push(inferCanonicalNodeCpp(source, opts?.content));
  }
  for (const { fn, decl } of Object.values(CANONICAL_CPP_APIS)) {
    if (!seenFns.has(fn) && new RegExp(`\\b${fn}\\s*\\(`).test(nonComment)) {
      seenFns.add(fn);
      extractedNames.push(fn);
      extractedDecls.push(decl);
    }
  }

  return {
    code: extractedDecls.length
      ? boundSupportCode(extractedDecls.join("\n") + "\n")
      : "",
    definedTypes: extractedNames,
  };
}

export function wrapCppForLsp(
  source: string,
  opts?: SupportContext,
): CppWrapResult {
  const { code, definedTypes } = extractCppSupportTypes(source, opts);
  return {
    text: code + source,
    lineOffset: code ? code.split("\n").length - 1 : 0,
    definedTypes,
  };
}

export type LineOffsetWrapResult = {
  text: string;
  lineOffset: number;
  definedTypes: string[];
};

export const PYTHON_PREAMBLE_STUB = `from typing import Optional, List, Dict, Set, Tuple, Deque, Any
from collections import defaultdict, Counter, deque
import heapq, bisect, math, functools, itertools

class ListNode:
    def __init__(self, val: int = 0, next: Optional["ListNode"] = None) -> None:
        self.val = val
        self.next = next

class TreeNode:
    def __init__(
        self,
        val: int = 0,
        left: Optional["TreeNode"] = None,
        right: Optional["TreeNode"] = None,
    ) -> None:
        self.val = val
        self.left = left
        self.right = right
`;

export function wrapPythonForLsp(
  source: string,
  _opts?: SupportContext,
): LineOffsetWrapResult {
  const needsTyping = !/\bfrom\s+typing\s+import\b/.test(source);
  const needsListNode = /\bListNode\b/.test(source) && !/\bclass\s+ListNode\b/.test(source);
  const needsTreeNode = /\bTreeNode\b/.test(source) && !/\bclass\s+TreeNode\b/.test(source);
  if (!needsTyping && !needsListNode && !needsTreeNode) {
    return { text: source, lineOffset: 0, definedTypes: [] };
  }
  const chunks: string[] = [];
  const definedTypes: string[] = [];
  if (needsTyping) {
    chunks.push(
      "from typing import Optional, List, Dict, Set, Tuple, Deque, Any",
      "from collections import defaultdict, Counter, deque",
      "import heapq, bisect, math, functools, itertools",
    );
  }
  if (needsListNode) {
    definedTypes.push("ListNode");
    chunks.push(
      "class ListNode:",
      '    def __init__(self, val: int = 0, next: Optional["ListNode"] = None) -> None:',
      "        self.val = val",
      "        self.next = next",
    );
  }
  if (needsTreeNode) {
    definedTypes.push("TreeNode");
    chunks.push(
      "class TreeNode:",
      '    def __init__(self, val: int = 0, left: Optional["TreeNode"] = None, right: Optional["TreeNode"] = None) -> None:',
      "        self.val = val",
      "        self.left = left",
      "        self.right = right",
    );
  }
  const prefix = chunks.join("\n") + "\n";
  return {
    text: prefix + source,
    lineOffset: chunks.length,
    definedTypes,
  };
}

export function wrapRustForLsp(
  source: string,
  _opts?: SupportContext,
): LineOffsetWrapResult {
  const chunks: string[] = [];
  const definedTypes: string[] = [];
  if (!/\bstd::collections\b/.test(source)) {
    chunks.push("use std::collections::{HashMap, HashSet, BinaryHeap, VecDeque, BTreeMap, BTreeSet};", "use std::cmp::{Reverse, Ordering};");
  }
  if (/\bListNode\b/.test(source) && !/\bstruct\s+ListNode\b/.test(source)) {
    definedTypes.push("ListNode");
    chunks.push(
      "#[derive(PartialEq, Eq, Clone, Debug)]",
      "pub struct ListNode { pub val: i32, pub next: Option<Box<ListNode>> }",
    );
  }
  if (/\bTreeNode\b/.test(source) && !/\bstruct\s+TreeNode\b/.test(source)) {
    definedTypes.push("TreeNode");
    chunks.push(
      "#[derive(Debug, PartialEq, Eq)]",
      "pub struct TreeNode { pub val: i32, pub left: Option<std::rc::Rc<std::cell::RefCell<TreeNode>>>, pub right: Option<std::rc::Rc<std::cell::RefCell<TreeNode>>> }",
    );
  }
  if (!chunks.length) {
    return { text: source, lineOffset: 0, definedTypes: [] };
  }
  return {
    text: chunks.join("\n") + "\n" + source,
    lineOffset: chunks.length,
    definedTypes,
  };
}

const CANONICAL_CSHARP_HELPERS: Record<string, string> = {
  ListNode: `public class ListNode {
    public int val;
    public ListNode? next;
    public ListNode(int val = 0, ListNode? next = null) {
        this.val = val;
        this.next = next;
    }
}`,
  TreeNode: `public class TreeNode {
    public int val;
    public TreeNode? left;
    public TreeNode? right;
    public TreeNode(int val = 0, TreeNode? left = null, TreeNode? right = null) {
        this.val = val;
        this.left = left;
        this.right = right;
    }
}`,
  VersionControl: `public class VersionControl {
    public bool IsBadVersion(int version) => false;
}`,
  GuessGame: `public class GuessGame {
    public int guess(int num) => 0;
}`,
  Reader4: `public class Reader4 {
    public int Read4(char[] buf4) => 0;
}`,
  Relation: `public class Relation {
    public bool Knows(int a, int b) => false;
}`,
  SolBase: `public class SolBase {
    public int Rand7() => 1;
}`,
  NestedInteger: `public interface NestedInteger {
    bool IsInteger();
    int GetInteger();
    void SetInteger(int value);
    void Add(NestedInteger ni);
    IList<NestedInteger> GetList();
}`,
  MountainArray: `public class MountainArray {
    public int Get(int index) => 0;
    public int Length() => 0;
}`,
  ImmutableListNode: `public class ImmutableListNode {
    public void PrintValue() {}
    public ImmutableListNode? GetNext() => null;
}`,
  BinaryMatrix: `public class BinaryMatrix {
    public int Get(int row, int col) => 0;
    public IList<int> Dimensions() => new List<int>();
}`,
  ArrayReader: `public class ArrayReader {
    public int Get(int index) => 0;
}`,
  HtmlParser: `public class HtmlParser {
    public IList<string> GetUrls(string url) => new List<string>();
}`,
  Robot: `public interface Robot {
    bool Move();
    void TurnLeft();
    void TurnRight();
    void Clean();
}`,
  Master: `public interface Master {
    int Guess(string word);
}`,
  Sea: `public class Sea {
    public bool HasShips(int[] topRight, int[] bottomLeft) => false;
}`,
  CustomFunction: `public class CustomFunction {
    public int f(int x, int y) => 0;
}`,
  Employee: `public class Employee {
    public int id;
    public int importance;
    public IList<int> subordinates = new List<int>();
}`,
  Interval: `public class Interval {
    public int start;
    public int end;
    public Interval() {}
    public Interval(int s, int e) { start = s; end = e; }
}`,
  Point: `public class Point {
    public int x;
    public int y;
    public Point() {}
    public Point(int a, int b) { x = a; y = b; }
}`,
};

function inferCanonicalNodeCSharp(source: string, content?: string): string {
  const combined = `${source}\n${content ?? ""}`;
  if (/\bneighbors\b/.test(combined)) {
    return `public class Node {
    public int val;
    public IList<Node> neighbors;
    public Node() { val = 0; neighbors = new List<Node>(); }
    public Node(int _val) { val = _val; neighbors = new List<Node>(); }
    public Node(int _val, List<Node> _neighbors) { val = _val; neighbors = _neighbors; }
}`;
  }
  if (/\brandom\b/.test(combined)) {
    return `public class Node {
    public int val;
    public Node? next;
    public Node? random;
    public Node(int _val) { val = _val; next = null; random = null; }
}`;
  }
  if (/\bprev\b/.test(combined) && /\bchild\b/.test(combined)) {
    return `public class Node {
    public int val;
    public Node? prev;
    public Node? next;
    public Node? child;
}`;
  }
  if (/\btopLeft\b|\bisLeaf\b/.test(combined)) {
    return `public class Node {
    public bool val;
    public bool isLeaf;
    public Node? topLeft;
    public Node? topRight;
    public Node? bottomLeft;
    public Node? bottomRight;
    public Node() {}
    public Node(bool _val, bool _isLeaf, Node? _topLeft = null, Node? _topRight = null, Node? _bottomLeft = null, Node? _bottomRight = null) {
        val = _val; isLeaf = _isLeaf;
        topLeft = _topLeft; topRight = _topRight;
        bottomLeft = _bottomLeft; bottomRight = _bottomRight;
    }
}`;
  }
  if (/\bleft\b|\bright\b/.test(combined)) {
    return `public class Node {
    public int val;
    public Node? left;
    public Node? right;
    public Node? next;
    public Node() {}
    public Node(int _val) { val = _val; }
    public Node(int _val, Node? _left, Node? _right, Node? _next) {
        val = _val; left = _left; right = _right; next = _next;
    }
}`;
  }
  return `public class Node {
    public int val;
    public IList<Node> children = new List<Node>();
    public Node() {}
    public Node(int _val) { val = _val; }
    public Node(int _val, IList<Node> _children) { val = _val; children = _children; }
}`;
}

export function wrapCSharpForLsp(
  source: string,
  opts?: SupportContext,
): LineOffsetWrapResult {
  const masked = maskJavaNonCode(source);
  const existingTypes = new Set<string>();
  for (const m of masked.matchAll(
    /\b(?:class|struct|record|interface|enum)\s+([A-Za-z_]\w*)\b/g,
  )) {
    if (m[1] !== "Solution") existingTypes.add(m[1]);
  }

  const definedTypes: string[] = [];
  const headerChunks: string[] = [];

  if (!/\busing\s+System\s*;/.test(masked)) {
    headerChunks.push(
      "using System;",
      "using System.Collections.Generic;",
      "using System.Linq;",
      "using System.Numerics;",
      "using System.Text;",
      "using System.Text.RegularExpressions;",
    );
  }

  const activeIdents = new Set<string>();
  for (const m of masked.matchAll(/\b([A-Za-z_]\w*)\b/g)) {
    activeIdents.add(m[1]);
  }
  if (opts?.initialSource && opts.initialSource !== source) {
    for (const m of maskJavaNonCode(opts.initialSource).matchAll(/\b([A-Za-z_]\w*)\b/g)) {
      activeIdents.add(m[1]);
    }
  }
  if (opts?.supportCode) {
    for (const m of maskJavaNonCode(opts.supportCode).matchAll(/\b([A-Za-z_]\w*)\b/g)) {
      activeIdents.add(m[1]);
    }
  }

  for (const [name, stub] of Object.entries(CANONICAL_CSHARP_HELPERS)) {
    if (!existingTypes.has(name) && activeIdents.has(name)) {
      existingTypes.add(name);
      definedTypes.push(name);
      headerChunks.push(...stub.split("\n"));
    }
  }
  if (!existingTypes.has("Node") && activeIdents.has("Node")) {
    existingTypes.add("Node");
    definedTypes.push("Node");
    headerChunks.push(...inferCanonicalNodeCSharp(source, opts?.content).split("\n"));
  }

  if (headerChunks.length === 0) {
    return { text: source, lineOffset: 0, definedTypes: [] };
  }
  const prefix = headerChunks.join("\n") + "\n";
  return {
    text: prefix + source,
    lineOffset: headerChunks.length,
    definedTypes,
  };
}

export const LEETCODE_JS_TS_DTS = `declare class ListNode {
  val: number;
  next: ListNode | null;
  constructor(val?: number, next?: ListNode | null);
}
declare class TreeNode {
  val: number;
  left: TreeNode | null;
  right: TreeNode | null;
  constructor(val?: number, left?: TreeNode | null, right?: TreeNode | null);
}
declare class _Node {
  val: number;
  neighbors: _Node[];
  next?: _Node | null;
  random?: _Node | null;
  children?: _Node[];
  constructor(val?: number);
}
declare class PriorityQueue<T> {
  constructor(compare: (a: T, b: T) => number, values?: T[]);
  enqueue(element: T): PriorityQueue<T>;
  push(element: T): PriorityQueue<T>;
  dequeue(): T | null;
  pop(): T | null;
  front(): T | null;
  back(): T | null;
  size(): number;
  isEmpty(): boolean;
  toArray(): T[];
  clear(): void;
}
declare class MinPriorityQueue<T = number> {
  constructor(getPriority?: (value: T) => number, values?: T[]);
  enqueue(element: T, priority?: number): MinPriorityQueue<T>;
  dequeue(): T | null;
  front(): T | null;
  back(): T | null;
  size(): number;
  isEmpty(): boolean;
  toArray(): T[];
  clear(): void;
}
declare class MaxPriorityQueue<T = number> {
  constructor(getPriority?: (value: T) => number, values?: T[]);
  enqueue(element: T, priority?: number): MaxPriorityQueue<T>;
  dequeue(): T | null;
  front(): T | null;
  back(): T | null;
  size(): number;
  isEmpty(): boolean;
  toArray(): T[];
  clear(): void;
}
declare class Heap<T> {
  constructor(compare: (a: T, b: T) => number, values?: T[]);
  insert(value: T): Heap<T>;
  push(value: T): Heap<T>;
  extractRoot(): T | null;
  pop(): T | null;
  root(): T | null;
  top(): T | null;
  size(): number;
  isEmpty(): boolean;
  clear(): void;
}
declare class MinHeap<T = number> extends Heap<T> { constructor(values?: T[]); }
declare class MaxHeap<T = number> extends Heap<T> { constructor(values?: T[]); }
declare class Queue<T> {
  constructor(elements?: T[]);
  enqueue(element: T): Queue<T>;
  push(element: T): Queue<T>;
  dequeue(): T | null;
  pop(): T | null;
  front(): T | null;
  back(): T | null;
  size(): number;
  isEmpty(): boolean;
  toArray(): T[];
  clear(): void;
}
declare class Deque<T> {
  constructor(elements?: T[]);
  pushFront(element: T): Deque<T>;
  pushBack(element: T): Deque<T>;
  popFront(): T | null;
  popBack(): T | null;
  front(): T | null;
  back(): T | null;
  size(): number;
  isEmpty(): boolean;
  toArray(): T[];
  clear(): void;
}
declare class Stack<T> {
  constructor(elements?: T[]);
  push(element: T): Stack<T>;
  pop(): T | null;
  peek(): T | null;
  size(): number;
  isEmpty(): boolean;
  toArray(): T[];
  clear(): void;
}
declare class LinkedListNode<T = any> { constructor(value: T, next?: LinkedListNode<T> | null); getValue(): T; getNext(): LinkedListNode<T> | null; }
declare class LinkedList<T = any> { head(): LinkedListNode<T> | null; insertFirst(value: T): LinkedListNode<T>; insertLast(value: T): LinkedListNode<T>; count(): number; isEmpty(): boolean; toArray(): T[]; }
declare class DoublyLinkedListNode<T = any> { constructor(value: T); getValue(): T; getNext(): DoublyLinkedListNode<T> | null; getPrev(): DoublyLinkedListNode<T> | null; }
declare class DoublyLinkedList<T = any> { head(): DoublyLinkedListNode<T> | null; tail(): DoublyLinkedListNode<T> | null; insertFirst(value: T): DoublyLinkedListNode<T>; insertLast(value: T): DoublyLinkedListNode<T>; count(): number; isEmpty(): boolean; toArray(): T[]; }
declare class EnhancedSet<T = any> extends Set<T> {}
declare class BinarySearchTreeNode<T = number> { getValue(): T; getLeft(): BinarySearchTreeNode<T> | null; getRight(): BinarySearchTreeNode<T> | null; }
declare class BinarySearchTree<T = number> { insert(value: T): BinarySearchTreeNode<T>; has(value: T): boolean; find(value: T): BinarySearchTreeNode<T> | null; min(): BinarySearchTreeNode<T> | null; max(): BinarySearchTreeNode<T> | null; remove(value: T): boolean; count(): number; }
declare class AvlTree<T = number> extends BinarySearchTree<T> {}
declare class TrieNode { hasChild(ch: string): boolean; getChild(ch: string): TrieNode | null; isEndOfWord(): boolean; }
declare class Trie { insert(word: string): Trie; has(word: string): boolean; find(word: string): TrieNode | null; remove(word: string): boolean; wordsCount(): number; }
declare class Graph { addVertex(key: any, value?: any): Graph; addEdge(src: any, dest: any, weight?: number): Graph; hasVertex(key: any): boolean; hasEdge(src: any, dest: any): boolean; }
declare class DirectedGraph extends Graph {}
declare const _: {
  chunk<T>(arr: readonly T[], size?: number): T[][];
  uniq<T>(arr: readonly T[]): T[];
  sortBy<T>(arr: readonly T[], iteratees?: any): T[];
  groupBy<T>(arr: readonly T[], iteratee?: any): Record<string, T[]>;
  countBy<T>(arr: readonly T[], iteratee?: any): Record<string, number>;
  sum(arr: readonly number[]): number;
  sumBy<T>(arr: readonly T[], iteratee: ((v: T) => number) | string): number;
  min<T>(arr: readonly T[]): T | undefined;
  max<T>(arr: readonly T[]): T | undefined;
  range(start: number, end?: number, step?: number): number[];
  memoize<F extends (...args: any[]) => any>(fn: F, resolver?: (...args: any[]) => any): F;
  cloneDeep<T>(val: T): T;
  isEqual(a: any, b: any): boolean;
};
`;

export function analyzeLeetCodeSupport(
  starter: string,
  language: LanguageId,
  content?: string,
): SupportAnalysis {
  if (language === "python") {
    const res = wrapPythonForLsp(starter, { content });
    return {
      extractedCode: res.definedTypes.length ? PYTHON_PREAMBLE_STUB : "",
      definedTypes: res.definedTypes,
      unresolvedTypes: [],
    };
  }
  if (language === "javascript" || language === "typescript") {
    const defs = ["ListNode", "TreeNode", "MinPriorityQueue", "MaxPriorityQueue", "PriorityQueue", "Heap", "Queue", "Deque", "Stack"].filter((t) =>
      new RegExp(`\\b${t}\\b`).test(starter),
    );
    return {
      extractedCode: LEETCODE_JS_TS_DTS,
      definedTypes: defs,
      unresolvedTypes: [],
    };
  }
  if (language === "rust") {
    const res = wrapRustForLsp(starter, { content });
    return {
      extractedCode: res.text !== starter ? res.text.slice(0, res.text.length - starter.length) : "",
      definedTypes: res.definedTypes,
      unresolvedTypes: [],
    };
  }
  if (language === "csharp") {
    const res = wrapCSharpForLsp(starter, { content });
    return {
      extractedCode: res.text !== starter ? res.text.slice(0, res.text.length - starter.length) : "",
      definedTypes: res.definedTypes,
      unresolvedTypes: [],
    };
  }
  if (language === "cpp") {
    const { code, definedTypes } = extractCppSupportTypes(starter, { content });
    const nonComment = stripCommentsFromCpp(starter);
    const activeDefined = new Set<string>(definedTypes);
    for (const m of nonComment.matchAll(/\b(?:struct|class|using|typedef)\s+([A-Za-z_]\w*)\b/g)) {
      activeDefined.add(m[1]);
    }
    const unresolved: string[] = [];
    const seenUnresolved = new Set<string>();
    // Match PascalCase type references (at least 1 lowercase letter so ALL_CAPS macros aren't flagged)
    for (const m of nonComment.matchAll(/\b([A-Z](?=[A-Za-z0-9_]*[a-z])[A-Za-z0-9_]*)\b/g)) {
      const idx = m.index ?? 0;
      const ident = m[1];
      if (idx > 0 && (nonComment[idx - 1] === "." || nonComment.slice(Math.max(0, idx - 2), idx) === "::" || nonComment.slice(Math.max(0, idx - 2), idx) === "->")) {
        continue;
      }
      if (CPP_STD_TYPES.has(ident) || activeDefined.has(ident) || seenUnresolved.has(ident)) {
        continue;
      }
      seenUnresolved.add(ident);
      unresolved.push(ident);
    }
    return {
      extractedCode: code,
      definedTypes: [...activeDefined].filter((t) => t !== "Solution"),
      unresolvedTypes: unresolved,
    };
  }

  const { code, definedTypes } = extractJavaSupportTypes(starter, { content });
  const masked = maskJavaNonCode(starter);
  const activeDefined = new Set<string>(definedTypes);
  for (const m of masked.matchAll(/\b(?:class|interface|enum|record)\s+([A-Za-z_$][\w$]*)\b/g)) {
    activeDefined.add(m[1]);
  }
  const unresolved: string[] = [];
  const seenUnresolved = new Set<string>();
  for (const m of masked.matchAll(/\b([A-Z](?=[A-Za-z0-9_$]*[a-z])[A-Za-z0-9_$]*)\b/g)) {
    const idx = m.index ?? 0;
    const ident = m[1];
    if (ident === "Solution") continue;
    if (idx > 0 && masked[idx - 1] === ".") continue;
    if (JAVA_STD_TYPES.has(ident) || activeDefined.has(ident) || seenUnresolved.has(ident)) {
      continue;
    }
    seenUnresolved.add(ident);
    unresolved.push(ident);
  }
  return {
    extractedCode: code,
    definedTypes: [...activeDefined].filter((t) => t !== "Solution"),
    unresolvedTypes: unresolved,
  };
}
