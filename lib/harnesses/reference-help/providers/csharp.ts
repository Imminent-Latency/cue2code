import { createWebDocProvider } from "./web-doc-provider";

const CSHARP_ALLOWED_RE = /^https:\/\/learn\.microsoft\.com\/en-us\/dotnet\/api\//i;

export const csharpReferenceProvider = createWebDocProvider({
  id: "csharp",
  displayName: "C# 14 (.NET 10)",
  shortName: "C#",
  fence: "csharp",
  toolName: "read_csharp_reference",
  toolDescription:
    "Read official .NET 10 BCL API docs (learn.microsoft.com/en-us/dotnet/api/...). Example path: 'system.collections.generic.dictionary-2' or 'system.collections.generic.priorityqueue-2'.",
  defaultVersion: "dotnet-10",
  editorProfile: "C# 14 (.NET 10) Roslyn browser LSP",
  executionProfile: ".NET 10 browser WASM runner",
  policyNotes:
    "The reference profile is C# 14 on .NET 10 (`System.Collections.Generic.List<T>`, `Dictionary<TKey, TValue>`, `HashSet<T>`, `PriorityQueue<TElement, TPriority>`, `Queue<T>`, `Stack<T>`, `SortedSet<T>`, `System.Linq.Enumerable`, `System.Numerics.BigInteger`, `Span<T>`). Emphasize exact method signatures, nullability, and key equality/comparer semantics.",
  allowedUrlRe: CSHARP_ALLOWED_RE,
  buildUrl(docPath: string) {
    const clean = docPath.trim().replace(/^\/+/, "");
    return clean.includes("?")
      ? `https://learn.microsoft.com/en-us/dotnet/api/${clean}`
      : `https://learn.microsoft.com/en-us/dotnet/api/${clean}?view=net-10.0`;
  },
  solutionEntryPatterns: [/\bclass\s+Solution\b/, /\bpublic\s+[\w<>\[\]?]+\s+[A-Z]\w*\s*\(/],
  entries: [
    {
      id: "list",
      path: "system.collections.generic.list-1",
      title: "System.Collections.Generic.List<T>",
      aliases: ["list<", ".add(", ".binarysearch(", ".sort(", "tolist("],
    },
    {
      id: "dictionary",
      path: "system.collections.generic.dictionary-2",
      title: "System.Collections.Generic.Dictionary<TKey, TValue>",
      aliases: ["dictionary<", "trygetvalue", "containskey", "tryadd"],
    },
    {
      id: "hashset",
      path: "system.collections.generic.hashset-1",
      title: "System.Collections.Generic.HashSet<T>",
      aliases: ["hashset<", "unionwith", "intersectwith"],
    },
    {
      id: "priorityqueue",
      path: "system.collections.generic.priorityqueue-2",
      title: "System.Collections.Generic.PriorityQueue<TElement, TPriority>",
      aliases: ["priorityqueue<", "enqueue(", "dequeue(", "trypeek("],
    },
    {
      id: "queue",
      path: "system.collections.generic.queue-1",
      title: "System.Collections.Generic.Queue<T>",
      aliases: ["queue<", "enqueue", "dequeue", "trydequeue"],
    },
    {
      id: "stack",
      path: "system.collections.generic.stack-1",
      title: "System.Collections.Generic.Stack<T>",
      aliases: ["stack<", "trypop", "trypeek"],
    },
    {
      id: "sortedset",
      path: "system.collections.generic.sortedset-1",
      title: "System.Collections.Generic.SortedSet<T>",
      aliases: ["sortedset<", "getviewbetween", "min", "max"],
    },
    {
      id: "sorteddictionary",
      path: "system.collections.generic.sorteddictionary-2",
      title: "System.Collections.Generic.SortedDictionary<TKey, TValue>",
      aliases: ["sorteddictionary<"],
    },
    {
      id: "enumerable",
      path: "system.linq.enumerable",
      title: "System.Linq.Enumerable",
      aliases: ["linq", ".select(", ".where(", ".orderby(", ".groupby(", ".aggregate("],
    },
    {
      id: "array",
      path: "system.array",
      title: "System.Array",
      aliases: ["array.sort", "array.binarysearch", "array.fill", "array.copy"],
    },
    {
      id: "stringbuilder",
      path: "system.text.stringbuilder",
      title: "System.Text.StringBuilder",
      aliases: ["stringbuilder"],
    },
    {
      id: "span",
      path: "system.span-1",
      title: "System.Span<T>",
      aliases: ["span<", "readonlyspan<", "asspan("],
    },
    {
      id: "biginteger",
      path: "system.numerics.biginteger",
      title: "System.Numerics.BigInteger",
      aliases: ["biginteger", "modpow"],
    },
    {
      id: "bitoperations",
      path: "system.numerics.bitoperations",
      title: "System.Numerics.BitOperations",
      aliases: ["bitoperations", "popcount", "leadingzerocount", "trailingzerocount"],
    },
    {
      id: "regex",
      path: "system.text.regularexpressions.regex",
      title: "System.Text.RegularExpressions.Regex",
      aliases: ["regex", "matches(", "match("],
    },
  ],
});
