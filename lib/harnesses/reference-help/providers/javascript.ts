import { createWebDocProvider } from "./web-doc-provider";

const JS_ALLOWED_RE =
  /^https:\/\/developer\.mozilla\.org\/en-US\/docs\/Web\/JavaScript\//i;

export const javascriptReferenceProvider = createWebDocProvider({
  id: "javascript",
  displayName: "JavaScript (ES2024 / Node 26)",
  shortName: "JS",
  fence: "javascript",
  toolName: "read_js_reference",
  toolDescription:
    "Read official MDN JavaScript standard built-in documentation (developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/...). Example path: 'Reference/Global_Objects/Array'.",
  defaultVersion: "es2024",
  editorProfile: "ES2024 (Monaco TS 5.9.3 allowJs)",
  executionProfile: "QuickJS-NG WASM (ES2024 + @datastructures-js + lodash)",
  policyNotes:
    "The reference profile is ES2024 JavaScript with LeetCode globals (_, MinPriorityQueue, MaxPriorityQueue, PriorityQueue, Heap, Queue, Deque, Stack, Trie, Graph). Note V8/JS comparison callbacks `(a, b) => a - b` and 32-bit vs BigInt arithmetic.",
  allowedUrlRe: JS_ALLOWED_RE,
  buildUrl(docPath: string) {
    return `https://developer.mozilla.org/en-US/docs/Web/JavaScript/${docPath}`;
  },
  solutionEntryPatterns: [/\bvar\s+[a-zA-Z_$][\w$]*\s*=\s*function\s*\(/, /\bfunction\s+[a-zA-Z_$][\w$]*\s*\(/],
  entries: [
    { id: "array", path: "Reference/Global_Objects/Array", title: "Array", aliases: ["array", ".sort(", "tosorted", ".map(", ".reduce(", ".splice(", ".slice("] },
    { id: "map", path: "Reference/Global_Objects/Map", title: "Map", aliases: ["new map", "map.get", "map.set", "map.has", "map.size"] },
    { id: "set", path: "Reference/Global_Objects/Set", title: "Set", aliases: ["new set", "set.add", "set.has", "set.delete"] },
    { id: "object", path: "Reference/Global_Objects/Object/groupBy", title: "Object.groupBy", aliases: ["groupby", "object.entries", "object.keys", "object.values"] },
    { id: "string", path: "Reference/Global_Objects/String", title: "String", aliases: ["charcodeat", "fromcharcode", "substring", "split("] },
    { id: "math", path: "Reference/Global_Objects/Math", title: "Math & BigInt", aliases: ["math.floor", "math.trunc", "math.max", "bigint"] },
  ],
});
