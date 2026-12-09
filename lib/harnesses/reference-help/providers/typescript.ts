import { createWebDocProvider } from "./web-doc-provider";

const TS_ALLOWED_RE =
  /^https:\/\/(?:www\.typescriptlang\.org\/docs\/|developer\.mozilla\.org\/en-US\/docs\/Web\/JavaScript\/)/i;

export const typescriptReferenceProvider = createWebDocProvider({
  id: "typescript",
  displayName: "TypeScript 7",
  shortName: "TS",
  fence: "typescript",
  toolName: "read_ts_reference",
  toolDescription:
    "Read official TypeScript docs (typescriptlang.org/docs/...) or MDN ES2024 built-in docs. Example path: 'handbook/utility-types.html'.",
  defaultVersion: "ts-7.0",
  editorProfile: "TypeScript 5.9.3 LSP + @tsrs/wasm TS 7 (--strict false)",
  executionProfile: "Sucrase + QuickJS-NG WASM (--target ES2024 --strict false)",
  policyNotes:
    "LeetCode's TypeScript 7 environment compiles with `--target ES2024 --strict false --alwaysStrict --strictBindCallApply --strictFunctionTypes` and globals (_, MinPriorityQueue, PriorityQueue, ListNode, TreeNode). Keep examples accurate for non-strict LeetCode TS 7.",
  allowedUrlRe: TS_ALLOWED_RE,
  buildUrl(docPath: string) {
    if (docPath.startsWith("mdn/")) {
      return `https://developer.mozilla.org/en-US/docs/Web/JavaScript/${docPath.slice(4)}`;
    }
    return `https://www.typescriptlang.org/docs/${docPath}`;
  },
  solutionEntryPatterns: [/\bfunction\s+[a-zA-Z_$][\w$]*\s*\([^)]*:\s*[A-Za-z_]/],
  entries: [
    { id: "utility-types", path: "handbook/utility-types.html", title: "TypeScript Utility Types (Record, Partial, Pick)", aliases: ["record<", "partial<", "pick<", "omit<", "readonly<"] },
    { id: "everyday-types", path: "handbook/2/everyday-types.html", title: "Everyday Types & Union Narrowing", aliases: ["union", "nullable", "type ", "interface ", "keyof", "as const"] },
    { id: "generics", path: "handbook/2/generics.html", title: "Generics", aliases: ["generic", "<t>", "extends ", "priorityqueue<"] },
    { id: "mdn-array", path: "mdn/Reference/Global_Objects/Array", title: "Array (ES2024)", aliases: ["array", "tosorted", ".sort(", ".map("] },
    { id: "mdn-map", path: "mdn/Reference/Global_Objects/Map", title: "Map", aliases: ["new map", "map<", ".get(", ".set("] },
  ],
});
