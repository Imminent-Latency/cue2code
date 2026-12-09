/// <reference lib="webworker" />
// Clean-room MIT OR Apache-2.0 Rust browser LSP worker (zero code from unlicensed ra-monaco-astro).

const ctx = self as DedicatedWorkerGlobalScope;

type StdEntry = {
  label: string;
  kind: number;
  detail: string;
  documentation: string;
  insertText?: string;
  snippet?: boolean;
};

const RUST_PRELUDE_TYPES: Record<string, StdEntry[]> = {
  Vec: [
    { label: "push", kind: 2, detail: "fn push(&mut self, value: T)", documentation: "Appends an element to the back of a collection." },
    { label: "pop", kind: 2, detail: "fn pop(&mut self) -> Option<T>", documentation: "Removes the last element from a vector and returns it, or None if empty." },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the vector." },
    { label: "is_empty", kind: 2, detail: "fn is_empty(&self) -> bool", documentation: "Returns true if the vector contains no elements." },
    { label: "sort", kind: 2, detail: "fn sort(&mut self) where T: Ord", documentation: "Sorts the slice (timsort/driftsort, O(n log n))." },
    { label: "sort_unstable", kind: 2, detail: "fn sort_unstable(&mut self) where T: Ord", documentation: "Faster unstable sort without allocation." },
    { label: "binary_search", kind: 2, detail: "fn binary_search(&self, x: &T) -> Result<usize, usize>", documentation: "Binary searches this slice for a given element." },
    { label: "partition_point", kind: 2, detail: "fn partition_point<P>(&self, pred: P) -> usize", documentation: "Returns the index of the partition point according to the predicate." },
    { label: "iter", kind: 2, detail: "fn iter(&self) -> slice::Iter<'_, T>", documentation: "Returns an iterator over the slice." },
    { label: "into_iter", kind: 2, detail: "fn into_iter(self) -> vec::IntoIter<T>", documentation: "Creates a consuming iterator." },
    { label: "windows", kind: 2, detail: "fn windows(&self, size: usize) -> Windows<'_, T>", documentation: "Returns an iterator over all contiguous windows of length size." },
    { label: "chunks", kind: 2, detail: "fn chunks(&self, chunk_size: usize) -> Chunks<'_, T>", documentation: "Returns an iterator over chunk_size elements at a time." },
    { label: "resize", kind: 2, detail: "fn resize(&mut self, new_len: usize, value: T)", documentation: "Resizes the Vec in-place so that len is equal to new_len." },
    { label: "clear", kind: 2, detail: "fn clear(&mut self)", documentation: "Clears the vector, removing all values." },
    { label: "reverse", kind: 2, detail: "fn reverse(&mut self)", documentation: "Reverses the order of elements in the slice, in place." },
    { label: "first", kind: 2, detail: "fn first(&self) -> Option<&T>", documentation: "Returns the first element of the slice, or None if it is empty." },
    { label: "last", kind: 2, detail: "fn last(&self) -> Option<&T>", documentation: "Returns the last element of the slice, or None if it is empty." },
  ],
  HashMap: [
    { label: "new", kind: 2, detail: "fn new() -> HashMap<K, V>", documentation: "Creates an empty HashMap." },
    { label: "with_capacity", kind: 2, detail: "fn with_capacity(capacity: usize) -> HashMap<K, V>", documentation: "Creates an empty HashMap with at least the specified capacity." },
    { label: "insert", kind: 2, detail: "fn insert(&mut self, k: K, v: V) -> Option<V>", documentation: "Inserts a key-value pair into the map." },
    { label: "get", kind: 2, detail: "fn get(&self, k: &Q) -> Option<&V>", documentation: "Returns a reference to the value corresponding to the key." },
    { label: "get_mut", kind: 2, detail: "fn get_mut(&mut self, k: &Q) -> Option<&mut V>", documentation: "Returns a mutable reference to the value corresponding to the key." },
    { label: "entry", kind: 2, detail: "fn entry(&mut self, key: K) -> Entry<'_, K, V>", documentation: "Gets the given key's corresponding entry in the map for in-place manipulation." },
    { label: "contains_key", kind: 2, detail: "fn contains_key(&self, k: &Q) -> bool", documentation: "Returns true if the map contains a value for the specified key." },
    { label: "remove", kind: 2, detail: "fn remove(&mut self, k: &Q) -> Option<V>", documentation: "Removes a key from the map, returning the value if previously in the map." },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the map." },
  ],
  HashSet: [
    { label: "new", kind: 2, detail: "fn new() -> HashSet<T>", documentation: "Creates an empty HashSet." },
    { label: "insert", kind: 2, detail: "fn insert(&mut self, value: T) -> bool", documentation: "Adds a value to the set. Returns true if newly inserted." },
    { label: "contains", kind: 2, detail: "fn contains(&self, value: &Q) -> bool", documentation: "Returns true if the set contains a value." },
    { label: "remove", kind: 2, detail: "fn remove(&mut self, value: &Q) -> bool", documentation: "Removes a value from the set." },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the set." },
  ],
  BinaryHeap: [
    { label: "new", kind: 2, detail: "fn new() -> BinaryHeap<T>", documentation: "Creates an empty BinaryHeap (max-heap by default; wrap with std::cmp::Reverse for min-heap)." },
    { label: "push", kind: 2, detail: "fn push(&mut self, item: T)", documentation: "Pushes an item onto the binary heap." },
    { label: "pop", kind: 2, detail: "fn pop(&mut self) -> Option<T>", documentation: "Removes the greatest item from the binary heap and returns it." },
    { label: "peek", kind: 2, detail: "fn peek(&self) -> Option<&T>", documentation: "Returns the greatest item in the binary heap, or None if empty." },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the length of the binary heap." },
    { label: "is_empty", kind: 2, detail: "fn is_empty(&self) -> bool", documentation: "Checks if the binary heap is empty." },
  ],
  VecDeque: [
    { label: "new", kind: 2, detail: "fn new() -> VecDeque<T>", documentation: "Creates an empty deque." },
    { label: "push_back", kind: 2, detail: "fn push_back(&mut self, value: T)", documentation: "Appends an element to the back of the deque." },
    { label: "push_front", kind: 2, detail: "fn push_front(&mut self, value: T)", documentation: "Prepends an element to the deque." },
    { label: "pop_front", kind: 2, detail: "fn pop_front(&mut self) -> Option<T>", documentation: "Removes the first element and returns it, or None." },
    { label: "pop_back", kind: 2, detail: "fn pop_back(&mut self) -> Option<T>", documentation: "Removes the last element and returns it, or None." },
    { label: "front", kind: 2, detail: "fn front(&self) -> Option<&T>", documentation: "Provides a reference to the front element." },
    { label: "back", kind: 2, detail: "fn back(&self) -> Option<&T>", documentation: "Provides a reference to the back element." },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the deque." },
    { label: "is_empty", kind: 2, detail: "fn is_empty(&self) -> bool", documentation: "Returns true if the deque is empty." },
  ],
  BTreeMap: [
    { label: "new", kind: 2, detail: "fn new() -> BTreeMap<K, V>", documentation: "Makes a new, empty BTreeMap." },
    { label: "insert", kind: 2, detail: "fn insert(&mut self, key: K, value: V) -> Option<V>", documentation: "Inserts a key-value pair into the map." },
    { label: "range", kind: 2, detail: "fn range<T, R>(&self, range: R) -> Range<'_, K, V>", documentation: "Constructs a double-ended iterator over a sub-range of elements." },
    { label: "first_key_value", kind: 2, detail: "fn first_key_value(&self) -> Option<(&K, &V)>", documentation: "Returns the first key-value pair in the map." },
    { label: "last_key_value", kind: 2, detail: "fn last_key_value(&self) -> Option<(&K, &V)>", documentation: "Returns the last key-value pair in the map." },
  ],
  String: [
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the length of this String, in bytes." },
    { label: "bytes", kind: 2, detail: "fn bytes(&self) -> Bytes<'_>", documentation: "An iterator over the bytes of a string slice." },
    { label: "chars", kind: 2, detail: "fn chars(&self) -> Chars<'_>", documentation: "Returns an iterator over the chars of a string slice." },
    { label: "as_bytes", kind: 2, detail: "fn as_bytes(&self) -> &[u8]", documentation: "Converts a string slice to a byte slice." },
    { label: "split", kind: 2, detail: "fn split<'a, P>(&'a self, pat: P) -> Split<'a, P>", documentation: "An iterator over substrings separated by characters matched by a pattern." },
    { label: "lines", kind: 2, detail: "fn lines(&self) -> Lines<'_>", documentation: "An iterator over the lines of a string." },
    { label: "trim", kind: 2, detail: "fn trim(&self) -> &str", documentation: "Returns a string slice with leading and trailing whitespace removed." },
    { label: "parse", kind: 2, detail: "fn parse<F: FromStr>(&self) -> Result<F, F::Err>", documentation: "Parses this string slice into another type." },
  ],
  Option: [
    { label: "unwrap_or", kind: 2, detail: "fn unwrap_or(self, default: T) -> T", documentation: "Returns the contained Some value or a provided default." },
    { label: "unwrap_or_default", kind: 2, detail: "fn unwrap_or_default(self) -> T", documentation: "Returns the contained Some value or a default." },
    { label: "map", kind: 2, detail: "fn map<U, F>(self, f: F) -> Option<U>", documentation: "Maps an Option<T> to Option<U>." },
    { label: "and_then", kind: 2, detail: "fn and_then<U, F>(self, f: F) -> Option<U>", documentation: "Returns None if the option is None, otherwise calls f." },
    { label: "is_some", kind: 2, detail: "fn is_some(&self) -> bool", documentation: "Returns true if the option is a Some value." },
    { label: "is_none", kind: 2, detail: "fn is_none(&self) -> bool", documentation: "Returns true if the option is a None value." },
  ],
};

const RUST_TOP_LEVEL: StdEntry[] = [
  { label: "Vec", kind: 7, detail: "struct std::vec::Vec<T>", documentation: "A contiguous growable array type." },
  { label: "HashMap", kind: 7, detail: "struct std::collections::HashMap<K, V>", documentation: "A hash map implemented with quadratic probing and SIMD lookup." },
  { label: "HashSet", kind: 7, detail: "struct std::collections::HashSet<T>", documentation: "A hash set implemented as a HashMap where the value is ()." },
  { label: "BinaryHeap", kind: 7, detail: "struct std::collections::BinaryHeap<T>", documentation: "A priority queue implemented with a binary heap." },
  { label: "VecDeque", kind: 7, detail: "struct std::collections::VecDeque<T>", documentation: "A double-ended queue implemented with a growable ring buffer." },
  { label: "BTreeMap", kind: 7, detail: "struct std::collections::BTreeMap<K, V>", documentation: "An ordered map based on a B-Tree." },
  { label: "BTreeSet", kind: 7, detail: "struct std::collections::BTreeSet<T>", documentation: "An ordered set based on a B-Tree." },
  { label: "Reverse", kind: 7, detail: "struct std::cmp::Reverse<T>", documentation: "A helper struct for reverse ordering in BinaryHeap." },
  { label: "Option", kind: 13, detail: "enum std::option::Option<T>", documentation: "Optional value: Some(T) or None." },
  { label: "Result", kind: 13, detail: "enum std::result::Result<T, E>", documentation: "Result representing either success (Ok(T)) or failure (Err(E))." },
];

function checkRustSyntax(source: string) {
  const diagnostics: any[] = [];
  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const lines = source.split("\n");
  let inBlock = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    let inStr = false;
    for (let col = 0; col < line.length; col++) {
      const ch = line[col];
      const next = line[col + 1];
      if (inBlock) {
        if (ch === "*" && next === "/") {
          inBlock = false;
          col++;
        }
        continue;
      }
      if (!inStr && ch === "/" && next === "/") break;
      if (!inStr && ch === "/" && next === "*") {
        inBlock = true;
        col++;
        continue;
      }
      if (ch === '"' && line[col - 1] !== "\\") {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (ch === "{" || ch === "(" || ch === "[") {
        stack.push({ ch, line: lineIdx, col });
      } else if (ch === "}" || ch === ")" || ch === "]") {
        const expected = ch === "}" ? "{" : ch === ")" ? "(" : "[";
        const top = stack.pop();
        if (!top || top.ch !== expected) {
          diagnostics.push({
            code: "unbalanced-delimiter",
            severity: 1,
            message: `Unmatched closing delimiter '${ch}'`,
            range: {
              start: { line: lineIdx, character: col },
              end: { line: lineIdx, character: col + 1 },
            },
          });
        }
      }
    }
    if (inStr) {
      diagnostics.push({
        code: "unterminated-string",
        severity: 1,
        message: "Unterminated double-quoted string literal",
        range: {
          start: { line: lineIdx, character: Math.max(0, line.length - 1) },
          end: { line: lineIdx, character: line.length },
        },
      });
    }
  }

  for (const unclosed of stack) {
    diagnostics.push({
      code: "unclosed-delimiter",
      severity: 1,
      message: `Unclosed delimiter '${unclosed.ch}'`,
      range: {
        start: { line: unclosed.line, character: unclosed.col },
        end: { line: unclosed.line, character: unclosed.col + 1 },
      },
    });
  }

  return diagnostics;
}

function inferVarTypes(source: string): Map<string, string> {
  const vars = new Map<string, string>();
  const re = /\blet\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*:\s*([A-Za-z_][A-Za-z0-9_<>:,\s]*))?(?:\s*=\s*([^\n;]+))?/g;
  for (const match of source.matchAll(re)) {
    const [, name, explicitType, rhs = ""] = match;
    const typeSrc = explicitType || rhs;
    for (const key of Object.keys(RUST_PRELUDE_TYPES)) {
      if (typeSrc.includes(key) || (key === "Vec" && /\bvec!/.test(rhs))) {
        vars.set(name, key);
        break;
      }
    }
  }
  const paramRe = /\b([A-Za-z_]\w*)\s*:\s*(?:&(?:mut\s+)?)?(Vec|HashMap|HashSet|BinaryHeap|VecDeque|BTreeMap|String|Option)\b/g;
  for (const match of source.matchAll(paramRe)) {
    vars.set(match[1], match[2]);
  }
  return vars;
}

ctx.onmessage = (event: MessageEvent) => {
  const msg = event.data;
  try {
    if (msg.type === "init" || msg.type === "ping") {
      ctx.postMessage({ id: msg.id, ok: true, result: { ready: true, mode: "clean-room-std-index" } });
      return;
    }
    if (msg.type === "diagnostics") {
      const diagnostics = checkRustSyntax(String(msg.content ?? ""));
      ctx.postMessage({ id: msg.id, ok: true, result: { diagnostics } });
      return;
    }
    if (msg.type === "completion") {
      const source = String(msg.content ?? "");
      const lines = source.split("\n");
      const lineIdx = Math.max(0, Number(msg.line ?? 0));
      const charIdx = Math.max(0, Number(msg.character ?? 0));
      const prefix = (lines[lineIdx] ?? "").slice(0, charIdx);
      const varTypes = inferVarTypes(source);

      const dotMatch = /([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)?$/.exec(prefix);
      const pathMatch = /([A-Za-z_]\w*)\s*::\s*([A-Za-z_]\w*)?$/.exec(prefix);
      let items: StdEntry[] = RUST_TOP_LEVEL;
      if (pathMatch) {
        items = RUST_PRELUDE_TYPES[pathMatch[1]] ?? [];
      } else if (dotMatch) {
        const inferred = varTypes.get(dotMatch[1]);
        items = inferred ? RUST_PRELUDE_TYPES[inferred] ?? RUST_PRELUDE_TYPES.Vec : RUST_PRELUDE_TYPES.Vec;
      }
      ctx.postMessage({ id: msg.id, ok: true, result: { items } });
      return;
    }
    if (msg.type === "inspect") {
      const source = String(msg.content ?? "");
      const lines = source.split("\n");
      const lineText = lines[Number(msg.line ?? 0)] ?? "";
      const col = Number(msg.character ?? 0);
      const left = lineText.slice(0, col).match(/[A-Za-z_]\w*$/)?.[0] ?? "";
      const right = lineText.slice(col).match(/^[A-Za-z_]\w*/)?.[0] ?? "";
      const word = `${left}${right}`;
      const hitTop = RUST_TOP_LEVEL.find((e) => e.label === word);
      let hitMethod: StdEntry | undefined;
      for (const list of Object.values(RUST_PRELUDE_TYPES)) {
        hitMethod = list.find((e) => e.label === word);
        if (hitMethod) break;
      }
      const match = hitTop ?? hitMethod;
      ctx.postMessage({
        id: msg.id,
        ok: true,
        result: {
          hover: match
            ? { contents: [{ value: `\`\`\`rust\n${match.detail}\n\`\`\`\n${match.documentation}` }] }
            : null,
        },
      });
      return;
    }
    ctx.postMessage({ id: msg.id, ok: false, error: `Unknown rust-lsp message: ${msg.type}` });
  } catch (err) {
    ctx.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
};

export {};
