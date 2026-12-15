import type { LanguageId } from "./languages";
import { javaSnippets } from "./java-snippets";
import { cppSnippets, shouldOfferSnippets } from "./cpp-snippets";

export { shouldOfferSnippets };

export type LanguageSnippet = {
  label: string;
  detail: string;
  insertText: string;
};

export const pythonSnippets: LanguageSnippet[] = [
  {
    label: "pr",
    detail: "Print output",
    insertText: "print(${1})$0",
  },
  {
    label: "fori",
    detail: "Indexed range loop",
    insertText: "for ${1:i} in range(${2:n}):\n    $0",
  },
  {
    label: "dd",
    detail: "defaultdict container",
    insertText: "defaultdict(${1:list})$0",
  },
  {
    label: "dq",
    detail: "BFS deque loop",
    insertText: "q = deque([${1:start}])\nwhile q:\n    cur = q.popleft()\n    $0",
  },
  {
    label: "sl",
    detail: "SortedList import",
    insertText: "from sortedcontainers import SortedList$0",
  },
];

export const jsSnippets: LanguageSnippet[] = [
  {
    label: "log",
    detail: "console.log output",
    insertText: "console.log(${1});$0",
  },
  {
    label: "fori",
    detail: "Indexed for loop",
    insertText: "for (let ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    $0\n}",
  },
  {
    label: "minpq",
    detail: "LeetCode MinPriorityQueue",
    insertText: "const pq = new MinPriorityQueue();$0",
  },
];

export const tsSnippets: LanguageSnippet[] = [
  ...jsSnippets,
  {
    label: "pq",
    detail: "Typed PriorityQueue comparator",
    insertText: "const pq = new PriorityQueue<${1:number}>((a, b) => a - b);$0",
  },
];

export const rustSnippets: LanguageSnippet[] = [
  {
    label: "pr",
    detail: "println! output",
    insertText: 'println!("${1:{}}", ${2});$0',
  },
  {
    label: "fori",
    detail: "Range loop",
    insertText: "for ${1:i} in 0..${2:n} {\n    $0\n}",
  },
  {
    label: "minheap",
    detail: "Min-heap using BinaryHeap<Reverse<T>>",
    insertText: "let mut heap = BinaryHeap::new();\nheap.push(Reverse(${1:val}));$0",
  },
];

export const csharpSnippets: LanguageSnippet[] = [
  {
    label: "cw",
    detail: "Console.WriteLine output",
    insertText: "Console.WriteLine(${1});$0",
  },
  {
    label: "fori",
    detail: "Indexed for loop",
    insertText: "for (int ${1:i} = 0; ${1:i} < ${2:n}; ${1:i}++) {\n    $0\n}",
  },
  {
    label: "pq",
    detail: ".NET PriorityQueue<TElement, TPriority>",
    insertText: "var pq = new PriorityQueue<${1:int}, ${2:int}>();$0",
  },
];

export function snippetsForLanguage(language: LanguageId): LanguageSnippet[] {
  switch (language) {
    case "cpp":
      return cppSnippets;
    case "python":
      return pythonSnippets;
    case "javascript":
      return jsSnippets;
    case "typescript":
      return tsSnippets;
    case "rust":
      return rustSnippets;
    case "csharp":
      return csharpSnippets;
    case "java":
    default:
      return javaSnippets;
  }
}
