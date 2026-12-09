import { createWebDocProvider } from "./web-doc-provider";

const PY_ALLOWED_RE =
  /^https:\/\/(?:docs\.python\.org\/3\.14\/|grantjenks\.com\/docs\/sortedcontainers\/)/i;

export const pythonReferenceProvider = createWebDocProvider({
  id: "python",
  displayName: "Python 3.14",
  shortName: "Python",
  fence: "python",
  toolName: "read_python_reference",
  toolDescription:
    "Read official Python 3.14 standard library docs (docs.python.org/3.14/...) or sortedcontainers docs (grantjenks.com/docs/sortedcontainers/...). Example path: 'library/collections.html' or 'library/heapq.html'.",
  defaultVersion: "python-3.14",
  editorProfile: "Python 3.14 (ty_wasm)",
  executionProfile: "Pyodide CPython 3.14.2 + sortedcontainers",
  policyNotes:
    "The reference profile is Python 3.14 (with collections, heapq, bisect, functools, itertools, and sortedcontainers). Mention time complexity of list/deque/heapq/SortedList operations when relevant without solving the user's exercise.",
  allowedUrlRe: PY_ALLOWED_RE,
  buildUrl(docPath: string) {
    if (docPath.startsWith("sortedcontainers/")) {
      return `https://grantjenks.com/docs/${docPath}`;
    }
    return `https://docs.python.org/3.14/${docPath}`;
  },
  solutionEntryPatterns: [/\bclass\s+Solution\b/, /\bdef\s+[a-z_][A-Za-z0-9_]*\s*\(/],
  entries: [
    { id: "collections", path: "library/collections.html", title: "collections (deque, defaultdict, Counter)", aliases: ["collections", "deque", "defaultdict", "counter", "popleft", "most_common"] },
    { id: "heapq", path: "library/heapq.html", title: "heapq (min-heap priority queue)", aliases: ["heapq", "heappush", "heappop", "heapify", "nlargest", "nsmallest"] },
    { id: "bisect", path: "library/bisect.html", title: "bisect (binary search)", aliases: ["bisect", "bisect_left", "bisect_right", "insort"] },
    { id: "functools", path: "library/functools.html", title: "functools (lru_cache, cache, cmp_to_key)", aliases: ["functools", "lru_cache", "@cache", "cmp_to_key", "reduce"] },
    { id: "itertools", path: "library/itertools.html", title: "itertools", aliases: ["itertools", "accumulate", "combinations", "permutations", "product", "groupby"] },
    { id: "builtins", path: "library/functions.html", title: "Built-in Functions (sorted, enumerate, zip, any, all)", aliases: ["sorted(", "enumerate(", "zip(", "min(", "max(", "ord(", "chr("] },
    { id: "stdtypes", path: "library/stdtypes.html", title: "Built-in Types (list, dict, set, str)", aliases: ["list.sort", "setdefault", "dict.get", "str.split", "str.join", "bit_length"] },
    { id: "sortedlist", path: "sortedcontainers/sortedlist.html", title: "sortedcontainers.SortedList", aliases: ["sortedcontainers", "sortedlist", "bisect_key", "irange"] },
    { id: "sorteddict", path: "sortedcontainers/sorteddict.html", title: "sortedcontainers.SortedDict", aliases: ["sorteddict", "peekitem"] },
  ],
});
