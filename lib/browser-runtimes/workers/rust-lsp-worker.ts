/// <reference lib="webworker" />
// Clean-room MIT OR Apache-2.0 Rust browser LSP worker + @cue2code/rustc-wasm `--emit metadata` diagnostics.

import { checkRustWasm, parseRiwb1Bundle } from "@cue2code/rustc-wasm";
import {
  fetchCachedRuntimeAsset,
  workerRuntimeAssetUrl,
} from "../asset-cache";

const ctx =
  typeof self !== "undefined" ? (self as DedicatedWorkerGlobalScope) : null;

const RUSTC_WASM_URL = workerRuntimeAssetUrl("/runtimes/rust/rustc.wasm");
const SYSROOT_BUNDLE_URL = workerRuntimeAssetUrl(
  "/runtimes/rust/sysroot-wasip1.bundle",
);

let rustcToolchainPromise: Promise<{
  rustcModule: WebAssembly.Module;
  sysrootFiles: Map<string, Uint8Array>;
}> | null = null;
let metadataQueue: Promise<unknown> = Promise.resolve();

async function ensureRustcToolchain(): Promise<{
  rustcModule: WebAssembly.Module;
  sysrootFiles: Map<string, Uint8Array>;
}> {
  if (!rustcToolchainPromise) {
    rustcToolchainPromise = (async () => {
      const [wasmRes, bundleRes] = await Promise.all([
        fetchCachedRuntimeAsset(RUSTC_WASM_URL),
        fetchCachedRuntimeAsset(SYSROOT_BUNDLE_URL),
      ]);
      if (!wasmRes.ok) {
        throw new Error(`Rust compiler (${RUSTC_WASM_URL}) HTTP ${wasmRes.status}`);
      }
      if (!bundleRes.ok) {
        throw new Error(`Rust sysroot (${SYSROOT_BUNDLE_URL}) HTTP ${bundleRes.status}`);
      }
      const [wasmBytes, bundleBytes] = await Promise.all([
        wasmRes.arrayBuffer(),
        bundleRes.arrayBuffer(),
      ]);
      return {
        rustcModule: await WebAssembly.compile(wasmBytes),
        sysrootFiles: parseRiwb1Bundle(new Uint8Array(bundleBytes)),
      };
    })().catch((err) => {
      rustcToolchainPromise = null;
      throw err;
    });
  }
  return rustcToolchainPromise;
}

function enqueueMetadataCheck<T>(fn: () => Promise<T>): Promise<T> {
  const next = metadataQueue.catch(() => {}).then(fn);
  metadataQueue = next.catch(() => {});
  return next;
}

function prepareRustCheckSource(source: string): string {
  // LeetCode Rust snippets omit `pub struct Solution;` around `impl Solution`.
  // Appending at EOF avoids shifting line/column diagnostics in user code.
  if (/\bimpl\s+Solution\b/.test(source) && !/\b(?:pub\s+)?struct\s+Solution\b/.test(source)) {
    return `${source}\n#[allow(dead_code)]\npub struct Solution;\n`;
  }
  return source;
}

type StdEntry = {
  label: string;
  kind: number;
  detail: string;
  documentation: string;
  params?: string[];
  isAssociated?: boolean;
};

function isAssociatedEntry(entry: StdEntry): boolean {
  if (typeof entry.isAssociated === "boolean") return entry.isAssociated;
  return !/\(\s*(?:mut\s+|&(?:'[a-zA-Z_]\w*\s+)?(?:mut\s+)?)?self\b/.test(entry.detail);
}

const RUST_PRELUDE_TYPES: Record<string, StdEntry[]> = {
  Vec: [
    { label: "new", kind: 2, detail: "fn new() -> Vec<T>", documentation: "Constructs a new, empty Vec<T>.", params: [] },
    { label: "with_capacity", kind: 2, detail: "fn with_capacity(capacity: usize) -> Vec<T>", documentation: "Constructs a new, empty Vec<T> with at least the specified capacity.", params: ["capacity: usize"] },
    { label: "push", kind: 2, detail: "fn push(&mut self, value: T)", documentation: "Appends an element to the back of a collection.", params: ["value: T"] },
    { label: "pop", kind: 2, detail: "fn pop(&mut self) -> Option<T>", documentation: "Removes the last element from a vector and returns it, or None if empty.", params: [] },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the vector.", params: [] },
    { label: "is_empty", kind: 2, detail: "fn is_empty(&self) -> bool", documentation: "Returns true if the vector contains no elements.", params: [] },
    { label: "sort", kind: 2, detail: "fn sort(&mut self) where T: Ord", documentation: "Sorts the slice (stable driftsort, O(n log n)).", params: [] },
    { label: "sort_unstable", kind: 2, detail: "fn sort_unstable(&mut self) where T: Ord", documentation: "Faster unstable sort without allocation.", params: [] },
    { label: "sort_by", kind: 2, detail: "fn sort_by<F>(&mut self, compare: F)", documentation: "Sorts the slice with a comparator function.", params: ["compare: F"] },
    { label: "binary_search", kind: 2, detail: "fn binary_search(&self, x: &T) -> Result<usize, usize>", documentation: "Binary searches this slice for a given element.", params: ["x: &T"] },
    { label: "partition_point", kind: 2, detail: "fn partition_point<P>(&self, pred: P) -> usize", documentation: "Returns the index of the partition point according to the predicate.", params: ["pred: P"] },
    { label: "iter", kind: 2, detail: "fn iter(&self) -> slice::Iter<'_, T>", documentation: "Returns an iterator over the slice.", params: [] },
    { label: "into_iter", kind: 2, detail: "fn into_iter(self) -> vec::IntoIter<T>", documentation: "Creates a consuming iterator.", params: [] },
    { label: "windows", kind: 2, detail: "fn windows(&self, size: usize) -> Windows<'_, T>", documentation: "Returns an iterator over all contiguous windows of length size.", params: ["size: usize"] },
    { label: "chunks", kind: 2, detail: "fn chunks(&self, chunk_size: usize) -> Chunks<'_, T>", documentation: "Returns an iterator over chunk_size elements at a time.", params: ["chunk_size: usize"] },
    { label: "resize", kind: 2, detail: "fn resize(&mut self, new_len: usize, value: T)", documentation: "Resizes the Vec in-place so that len is equal to new_len.", params: ["new_len: usize", "value: T"] },
    { label: "clear", kind: 2, detail: "fn clear(&mut self)", documentation: "Clears the vector, removing all values.", params: [] },
    { label: "reverse", kind: 2, detail: "fn reverse(&mut self)", documentation: "Reverses the order of elements in the slice, in place.", params: [] },
    { label: "first", kind: 2, detail: "fn first(&self) -> Option<&T>", documentation: "Returns the first element of the slice, or None if empty.", params: [] },
    { label: "last", kind: 2, detail: "fn last(&self) -> Option<&T>", documentation: "Returns the last element of the slice, or None if empty.", params: [] },
  ],
  HashMap: [
    { label: "new", kind: 2, detail: "fn new() -> HashMap<K, V>", documentation: "Creates an empty HashMap.", params: [] },
    { label: "with_capacity", kind: 2, detail: "fn with_capacity(capacity: usize) -> HashMap<K, V>", documentation: "Creates an empty HashMap with at least the specified capacity.", params: ["capacity: usize"] },
    { label: "insert", kind: 2, detail: "fn insert(&mut self, k: K, v: V) -> Option<V>", documentation: "Inserts a key-value pair into the map.", params: ["k: K", "v: V"] },
    { label: "get", kind: 2, detail: "fn get(&self, k: &Q) -> Option<&V>", documentation: "Returns a reference to the value corresponding to the key.", params: ["k: &Q"] },
    { label: "get_mut", kind: 2, detail: "fn get_mut(&mut self, k: &Q) -> Option<&mut V>", documentation: "Returns a mutable reference to the value corresponding to the key.", params: ["k: &Q"] },
    { label: "entry", kind: 2, detail: "fn entry(&mut self, key: K) -> Entry<'_, K, V>", documentation: "Gets the given key's corresponding entry in the map.", params: ["key: K"] },
    { label: "contains_key", kind: 2, detail: "fn contains_key(&self, k: &Q) -> bool", documentation: "Returns true if the map contains a value for the key.", params: ["k: &Q"] },
    { label: "remove", kind: 2, detail: "fn remove(&mut self, k: &Q) -> Option<V>", documentation: "Removes a key from the map.", params: ["k: &Q"] },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the map.", params: [] },
  ],
  HashSet: [
    { label: "new", kind: 2, detail: "fn new() -> HashSet<T>", documentation: "Creates an empty HashSet.", params: [] },
    { label: "insert", kind: 2, detail: "fn insert(&mut self, value: T) -> bool", documentation: "Adds a value to the set.", params: ["value: T"] },
    { label: "contains", kind: 2, detail: "fn contains(&self, value: &Q) -> bool", documentation: "Returns true if the set contains a value.", params: ["value: &Q"] },
    { label: "remove", kind: 2, detail: "fn remove(&mut self, value: &Q) -> bool", documentation: "Removes a value from the set.", params: ["value: &Q"] },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the number of elements in the set.", params: [] },
  ],
  BinaryHeap: [
    { label: "new", kind: 2, detail: "fn new() -> BinaryHeap<T>", documentation: "Creates an empty BinaryHeap (max-heap; use Reverse<T> for min-heap).", params: [] },
    { label: "push", kind: 2, detail: "fn push(&mut self, item: T)", documentation: "Pushes an item onto the binary heap.", params: ["item: T"] },
    { label: "pop", kind: 2, detail: "fn pop(&mut self) -> Option<T>", documentation: "Removes the greatest item from the heap.", params: [] },
    { label: "peek", kind: 2, detail: "fn peek(&self) -> Option<&T>", documentation: "Returns the greatest item, or None if empty.", params: [] },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns the length of the binary heap.", params: [] },
    { label: "is_empty", kind: 2, detail: "fn is_empty(&self) -> bool", documentation: "Checks if the binary heap is empty.", params: [] },
  ],
  VecDeque: [
    { label: "new", kind: 2, detail: "fn new() -> VecDeque<T>", documentation: "Creates an empty deque.", params: [] },
    { label: "push_back", kind: 2, detail: "fn push_back(&mut self, value: T)", documentation: "Appends an element to the back.", params: ["value: T"] },
    { label: "push_front", kind: 2, detail: "fn push_front(&mut self, value: T)", documentation: "Prepends an element to the front.", params: ["value: T"] },
    { label: "pop_front", kind: 2, detail: "fn pop_front(&mut self) -> Option<T>", documentation: "Removes the first element.", params: [] },
    { label: "pop_back", kind: 2, detail: "fn pop_back(&mut self) -> Option<T>", documentation: "Removes the last element.", params: [] },
    { label: "front", kind: 2, detail: "fn front(&self) -> Option<&T>", documentation: "Provides a reference to the front element.", params: [] },
    { label: "back", kind: 2, detail: "fn back(&self) -> Option<&T>", documentation: "Provides a reference to the back element.", params: [] },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Returns deque length.", params: [] },
  ],
  BTreeMap: [
    { label: "new", kind: 2, detail: "fn new() -> BTreeMap<K, V>", documentation: "Makes a new, empty BTreeMap.", params: [] },
    { label: "insert", kind: 2, detail: "fn insert(&mut self, key: K, value: V) -> Option<V>", documentation: "Inserts a key-value pair.", params: ["key: K", "value: V"] },
    { label: "range", kind: 2, detail: "fn range<T, R>(&self, range: R) -> Range<'_, K, V>", documentation: "Iterator over sub-range.", params: ["range: R"] },
    { label: "first_key_value", kind: 2, detail: "fn first_key_value(&self) -> Option<(&K, &V)>", documentation: "Returns first key-value pair.", params: [] },
    { label: "last_key_value", kind: 2, detail: "fn last_key_value(&self) -> Option<(&K, &V)>", documentation: "Returns last key-value pair.", params: [] },
  ],
  String: [
    { label: "new", kind: 3, detail: "fn new() -> String", documentation: "Creates a new empty String.", params: [], isAssociated: true },
    { label: "from", kind: 3, detail: "fn from(s: &str) -> String", documentation: "Converts a &str into a String.", params: ["s: &str"], isAssociated: true },
    { label: "with_capacity", kind: 3, detail: "fn with_capacity(capacity: usize) -> String", documentation: "Creates a new empty String with at least the specified capacity.", params: ["capacity: usize"], isAssociated: true },
    { label: "push_str", kind: 2, detail: "fn push_str(&mut self, string: &str)", documentation: "Appends a given string slice onto the end of this String.", params: ["string: &str"] },
    { label: "push", kind: 2, detail: "fn push(&mut self, ch: char)", documentation: "Appends the given char to the end of this String.", params: ["ch: char"] },
    { label: "len", kind: 2, detail: "fn len(&self) -> usize", documentation: "Byte length of this String.", params: [] },
    { label: "is_empty", kind: 2, detail: "fn is_empty(&self) -> bool", documentation: "Returns true if this String has length zero.", params: [] },
    { label: "bytes", kind: 2, detail: "fn bytes(&self) -> Bytes<'_>", documentation: "Byte iterator.", params: [] },
    { label: "chars", kind: 2, detail: "fn chars(&self) -> Chars<'_>", documentation: "Char iterator.", params: [] },
    { label: "as_bytes", kind: 2, detail: "fn as_bytes(&self) -> &[u8]", documentation: "Byte slice view.", params: [] },
    { label: "split", kind: 2, detail: "fn split<'a, P>(&'a self, pat: P) -> Split<'a, P>", documentation: "Splits slice by pattern.", params: ["pat: P"] },
    { label: "lines", kind: 2, detail: "fn lines(&self) -> Lines<'_>", documentation: "Line iterator.", params: [] },
    { label: "trim", kind: 2, detail: "fn trim(&self) -> &str", documentation: "Trimmed string slice.", params: [] },
    { label: "parse", kind: 2, detail: "fn parse<F: FromStr>(&self) -> Result<F, F::Err>", documentation: "Parses slice into F.", params: [] },
  ],
  Option: [
    { label: "Some", kind: 20, detail: "Some(T)", documentation: "Some value of type T.", isAssociated: true },
    { label: "None", kind: 20, detail: "None", documentation: "No value.", isAssociated: true },
    { label: "unwrap_or", kind: 2, detail: "fn unwrap_or(self, default: T) -> T", documentation: "Returns value or default.", params: ["default: T"] },
    { label: "unwrap_or_default", kind: 2, detail: "fn unwrap_or_default(self) -> T", documentation: "Returns value or T::default().", params: [] },
    { label: "map", kind: 2, detail: "fn map<U, F>(self, f: F) -> Option<U>", documentation: "Maps Option<T> -> Option<U>.", params: ["f: F"] },
    { label: "and_then", kind: 2, detail: "fn and_then<U, F>(self, f: F) -> Option<U>", documentation: "Flatmaps Option<T>.", params: ["f: F"] },
    { label: "is_some", kind: 2, detail: "fn is_some(&self) -> bool", documentation: "True if Some.", params: [] },
    { label: "is_none", kind: 2, detail: "fn is_none(&self) -> bool", documentation: "True if None.", params: [] },
  ],
  Result: [
    { label: "Ok", kind: 20, detail: "Ok(T)", documentation: "Contains the success value.", isAssociated: true },
    { label: "Err", kind: 20, detail: "Err(E)", documentation: "Contains the error value.", isAssociated: true },
    { label: "unwrap_or", kind: 2, detail: "fn unwrap_or(self, default: T) -> T", documentation: "Returns the contained Ok value or a provided default.", params: ["default: T"] },
    { label: "map", kind: 2, detail: "fn map<U, F>(self, op: F) -> Result<U, E>", documentation: "Maps a Result<T, E> to Result<U, E>.", params: ["op: F"] },
    { label: "and_then", kind: 2, detail: "fn and_then<U, F>(self, op: F) -> Result<U, E>", documentation: "Calls op if the result is Ok.", params: ["op: F"] },
    { label: "is_ok", kind: 2, detail: "fn is_ok(&self) -> bool", documentation: "Returns true if the result is Ok.", params: [] },
    { label: "is_err", kind: 2, detail: "fn is_err(&self) -> bool", documentation: "Returns true if the result is Err.", params: [] },
  ],
};

const RUST_TOP_LEVEL: StdEntry[] = [
  { label: "Vec", kind: 7, detail: "struct std::vec::Vec<T>", documentation: "A contiguous growable array type." },
  { label: "HashMap", kind: 7, detail: "struct std::collections::HashMap<K, V>", documentation: "Hash map using SipHash/SwissTable." },
  { label: "HashSet", kind: 7, detail: "struct std::collections::HashSet<T>", documentation: "Hash set backed by HashMap." },
  { label: "BinaryHeap", kind: 7, detail: "struct std::collections::BinaryHeap<T>", documentation: "Priority queue implemented with a binary heap." },
  { label: "VecDeque", kind: 7, detail: "struct std::collections::VecDeque<T>", documentation: "Double-ended growable ring buffer." },
  { label: "BTreeMap", kind: 7, detail: "struct std::collections::BTreeMap<K, V>", documentation: "Ordered map based on a B-Tree." },
  { label: "BTreeSet", kind: 7, detail: "struct std::collections::BTreeSet<T>", documentation: "Ordered set based on a B-Tree." },
  { label: "Reverse", kind: 7, detail: "struct std::cmp::Reverse<T>", documentation: "Reverses ordering for min-heaps." },
  { label: "Option", kind: 13, detail: "enum std::option::Option<T>", documentation: "Some(T) or None." },
  { label: "Result", kind: 13, detail: "enum std::result::Result<T, E>", documentation: "Ok(T) or Err(E)." },
  { label: "String", kind: 7, detail: "struct std::string::String", documentation: "UTF-8 encoded, growable string." },
];

export type RustParsedDecl = {
  name: string;
  kind: number;
  detail: string;
  params?: string[];
  uri: string;
  line: number;
  character: number;
  endCharacter: number;
};

export function parseRustDeclarations(
  source: string,
  uri = "solution.rs",
): RustParsedDecl[] {
  const decls: RustParsedDecl[] = [];
  const lines = source.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("//")) continue;

    const fnM = /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\(([^)]*)\)(?:\s*->\s*([^\{;]+))?/.exec(trimmed);
    if (fnM) {
      const name = fnM[1]!;
      const rawParams = fnM[2]!.trim();
      const ret = fnM[3]?.trim();
      const col = line.indexOf(name);
      decls.push({
        name,
        kind: 12,
        detail: `fn ${name}(${rawParams})${ret ? ` -> ${ret}` : ""}`,
        params: rawParams ? rawParams.split(",").map((p) => p.trim()).filter(Boolean) : [],
        uri,
        line: i,
        character: Math.max(0, col),
        endCharacter: Math.max(0, col) + name.length,
      });
      continue;
    }

    const typeM = /^(?:pub(?:\([^)]*\))?\s+)?(struct|enum|trait|mod|type|const)\s+([A-Za-z_]\w*)/.exec(trimmed);
    if (typeM) {
      const kw = typeM[1]!;
      const name = typeM[2]!;
      const col = line.indexOf(name);
      decls.push({
        name,
        kind: kw === "struct" ? 23 : kw === "enum" ? 10 : kw === "trait" ? 11 : kw === "mod" ? 2 : 14,
        detail: `${kw} ${name}`,
        uri,
        line: i,
        character: Math.max(0, col),
        endCharacter: Math.max(0, col) + name.length,
      });
    }
  }
  return decls;
}

export function checkRustSyntax(source: string) {
  const diagnostics: any[] = [];
  const stack: Array<{ ch: string; line: number; col: number }> = [];
  const lines = source.split("\n");
  let inBlock = false;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx] ?? "";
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
        stack.push({ ch: ch!, line: lineIdx, col });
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

type RustCompletionEntry = StdEntry & { sortText?: string };

function symbolKindToCompletionKind(symKind: number): number {
  switch (symKind) {
    case 12:
      return 3; // Function
    case 23:
      return 22; // Struct
    case 10:
      return 13; // Enum
    case 11:
      return 8; // Interface (Trait)
    case 2:
      return 9; // Module
    case 14:
      return 21; // Constant / Type alias
    default:
      return 6; // Variable
  }
}

function findBalancedBraceEnd(source: string, openBraceIdx: number): number {
  let depth = 0;
  let inStr = false;
  for (let i = openBraceIdx; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"' && source[i - 1] !== "\\") {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth === 0) return i;
    }
  }
  return source.length;
}

function parseRustUserTypes(source: string): Map<string, StdEntry[]> {
  const types = new Map<string, StdEntry[]>();
  const ensureList = (name: string) => {
    let list = types.get(name);
    if (!list) {
      list = [];
      types.set(name, list);
    }
    return list;
  };

  for (const m of source.matchAll(
    /\b(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\{([^}]*)\}/g,
  )) {
    const structName = m[1]!;
    const list = ensureList(structName);
    for (const part of m[2]!.split(",")) {
      const fm = /^\s*(?:pub(?:\([^)]*\))?\s+)?([A-Za-z_]\w*)\s*:\s*([^,\n]+)\s*$/.exec(part);
      if (fm) {
        const fieldName = fm[1]!;
        const fieldType = fm[2]!.trim();
        list.push({
          label: fieldName,
          kind: 5,
          detail: `${fieldName}: ${fieldType}`,
          documentation: `Field on struct ${structName}`,
          isAssociated: false,
        });
      }
    }
  }

  for (const m of source.matchAll(
    /\b(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\{([^}]*)\}/g,
  )) {
    const enumName = m[1]!;
    const list = ensureList(enumName);
    for (const part of m[2]!.split(",")) {
      const vm = /^\s*([A-Za-z_]\w*)/.exec(part);
      if (vm) {
        list.push({
          label: vm[1]!,
          kind: 20,
          detail: `${enumName}::${vm[1]!}`,
          documentation: `Variant of enum ${enumName}`,
          isAssociated: true,
        });
      }
    }
  }

  for (const m of source.matchAll(
    /\bimpl(?:<[^>]*>)?\s+(?:[A-Za-z_]\w*(?:::[A-Za-z_]\w*)*\s+for\s+)?([A-Za-z_]\w*)(?:<[^>]*>)?\s*\{/g,
  )) {
    const typeName = m[1]!;
    const openIdx = (m.index ?? 0) + m[0].length - 1;
    const endIdx = findBalancedBraceEnd(source, openIdx);
    const body = source.slice(openIdx + 1, endIdx);
    const list = ensureList(typeName);
    for (const fm of body.matchAll(
      /\b(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)(?:<[^>]*>)?\s*\(([^)]*)\)(?:\s*->\s*([^\{\n;]+))?/g,
    )) {
      const fnName = fm[1]!;
      const rawParams = fm[2]!.trim();
      const ret = fm[3]?.trim();
      const isInstance = /^(?:mut\s+|&(?:'[A-Za-z_]\w*\s+)?(?:mut\s+)?)?self\b/.test(
        rawParams,
      );
      list.push({
        label: fnName,
        kind: isInstance ? 2 : 3,
        detail: `fn ${fnName}(${rawParams})${ret ? ` -> ${ret}` : ""}`,
        documentation: `${isInstance ? "Method" : "Associated function"} on ${typeName}`,
        params: rawParams
          ? rawParams.split(",").map((p) => p.trim()).filter(Boolean)
          : [],
        isAssociated: !isInstance,
      });
    }
  }

  return types;
}

function parseRustLocals(source: string, cursorLine: number): StdEntry[] {
  const scoped: Array<{ depth: number; entry: StdEntry }> = [];
  const lines = source.split("\n");
  const limit = Math.min(lines.length, Math.max(0, cursorLine));
  let depth = 0;

  for (let i = 0; i < limit; i++) {
    const line = lines[i] ?? "";
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith("//")) {
      const fnM =
        /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?fn\s+[A-Za-z_]\w*(?:<[^>]*>)?\s*\(([^)]*)\)/.exec(
          trimmed,
        );
      if (fnM) {
        const paramDepth = depth + 1;
        for (const part of fnM[1]!.split(",")) {
          const pm = /^\s*(?:mut\s+)?([A-Za-z_]\w*)\s*:\s*(.+)$/.exec(part);
          if (pm && pm[1] !== "self") {
            scoped.push({
              depth: paramDepth,
              entry: {
                label: pm[1],
                kind: 6,
                detail: `${pm[1]}: ${pm[2].trim()}`,
                documentation: `Parameter (line ${i + 1})`,
              },
            });
          }
        }
      } else {
        const letM = /^\blet\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*:\s*([^=;\n]+))?/.exec(trimmed);
        if (letM) {
          scoped.push({
            depth,
            entry: {
              label: letM[1]!,
              kind: 6,
              detail: letM[2] ? `let ${letM[1]!}: ${letM[2].trim()}` : `let ${letM[1]!}`,
              documentation: `Local binding (line ${i + 1})`,
            },
          });
        }
      }
    }

    let inStr = false;
    for (let c = 0; c < line.length; c++) {
      const ch = line[c];
      if (!inStr && ch === "/" && line[c + 1] === "/") break;
      if (ch === '"' && line[c - 1] !== "\\") {
        inStr = !inStr;
        continue;
      }
      if (inStr) continue;
      if (ch === "{") depth++;
      else if (ch === "}" && depth > 0) {
        while (scoped.length > 0 && scoped[scoped.length - 1]!.depth >= depth) {
          scoped.pop();
        }
        depth--;
      }
    }
  }

  const locals: StdEntry[] = [];
  const seen = new Set<string>();
  for (let i = scoped.length - 1; i >= 0; i--) {
    const entry = scoped[i]!.entry;
    if (!seen.has(entry.label)) {
      seen.add(entry.label);
      locals.unshift(entry);
    }
  }
  return locals;
}

function inferVarTypes(
  source: string,
  extraTypes: Iterable<string> = [],
): Map<string, string> {
  const vars = new Map<string, string>();
  const knownTypes = [...Object.keys(RUST_PRELUDE_TYPES), ...extraTypes];
  const re =
    /\blet\s+(?:mut\s+)?([A-Za-z_]\w*)(?:\s*:\s*([A-Za-z_][A-Za-z0-9_<>:,\s]*))?(?:\s*=\s*([^\n;]+))?/g;
  for (const match of source.matchAll(re)) {
    const [, name, explicitType, rhs = ""] = match;
    if (explicitType) {
      const hit = knownTypes.find((key) => new RegExp(`\\b${key}\\b`).test(explicitType));
      if (hit) {
        vars.set(name!, hit);
        continue;
      }
    }
    if (/\bvec!/.test(rhs)) {
      vars.set(name!, "Vec");
      continue;
    }
    if (/\.to_string\s*\(|\.to_owned\s*\(/.test(rhs)) {
      vars.set(name!, "String");
      continue;
    }
    if (/\bSome\s*\(/.test(rhs)) {
      vars.set(name!, "Option");
      continue;
    }
    if (/\b(?:Ok|Err)\s*\(/.test(rhs)) {
      vars.set(name!, "Result");
      continue;
    }
    const hit = knownTypes.find((key) =>
      new RegExp(`\\b${key}\\s*(?:::|\\{)`).test(rhs),
    );
    if (hit) {
      vars.set(name!, hit);
    }
  }
  const typeAlternation = knownTypes.join("|");
  if (typeAlternation) {
    const paramRe = new RegExp(
      `\\b([A-Za-z_]\\w*)\\s*:\\s*(?:&(?:mut\\s+)?)?(${typeAlternation})\\b`,
      "g",
    );
    for (const match of source.matchAll(paramRe)) {
      vars.set(match[1]!, match[2]!);
    }
  }
  return vars;
}

function wordAt(lineText: string, col: number): string {
  const left = lineText.slice(0, col).match(/[A-Za-z_]\w*$/)?.[0] ?? "";
  const right = lineText.slice(col).match(/^[A-Za-z_]\w*/)?.[0] ?? "";
  return `${left}${right}`;
}

export function handleRustWorkerMessage(msg: any): any {
  const source = String(msg.content ?? "");
  const filePath = String(msg.filePath ?? "solution.rs");
  const workspaceFiles = (msg.workspaceFiles ?? {}) as Record<string, string>;

  if (msg.type === "init" || msg.type === "ping") {
    return { ready: true, mode: "clean-room-std-index" };
  }
  if (msg.type === "diagnostics") {
    return { diagnostics: checkRustSyntax(source) };
  }
  if (msg.type === "documentSymbols") {
    return parseRustDeclarations(source, filePath).map((d) => ({
      name: d.name,
      detail: d.detail,
      kind: d.kind,
      range: {
        start: { line: d.line, character: d.character },
        end: { line: d.line, character: d.endCharacter },
      },
      selectionRange: {
        start: { line: d.line, character: d.character },
        end: { line: d.line, character: d.endCharacter },
      },
      children: [],
    }));
  }

  const allDecls: RustParsedDecl[] = [
    ...parseRustDeclarations(source, filePath),
    ...Object.entries(workspaceFiles)
      .filter(([p]) => p !== filePath && p.endsWith(".rs"))
      .flatMap(([p, body]) => parseRustDeclarations(body, p)),
  ];

  if (msg.type === "completion") {
    const lines = source.split("\n");
    const lineIdx = Math.max(0, Number(msg.line ?? 0));
    const charIdx = Math.max(0, Number(msg.character ?? 0));
    const prefix = (lines[lineIdx] ?? "").slice(0, charIdx);
    const userTypes = parseRustUserTypes(source);
    const varTypes = inferVarTypes(source, userTypes.keys());

    const withCuratedOrder = (entries: StdEntry[], tier = "1"): RustCompletionEntry[] =>
      entries.map((entry, idx) => ({
        ...entry,
        sortText: `${tier}_${String(idx).padStart(4, "0")}_${entry.label.toLowerCase()}`,
      }));

    const dotMatch = /([A-Za-z_]\w*)\s*\.\s*([A-Za-z_]\w*)?$/.exec(prefix);
    const pathMatch = /([A-Za-z_]\w*)\s*::\s*([A-Za-z_]\w*)?$/.exec(prefix);
    let items: RustCompletionEntry[];

    if (pathMatch) {
      const targetType = pathMatch[1]!;
      const stdEntries = RUST_PRELUDE_TYPES[targetType];
      const userEntries = userTypes.get(targetType);
      const rawAssociated = [
        ...(stdEntries ?? []).filter(isAssociatedEntry),
        ...(userEntries ?? []).filter(isAssociatedEntry),
      ];
      items = withCuratedOrder(rawAssociated, "1");
    } else if (dotMatch) {
      const receiver = dotMatch[1]!;
      const inferred = varTypes.get(receiver);
      if (!inferred) {
        items = [];
      } else if (RUST_PRELUDE_TYPES[inferred]) {
        items = withCuratedOrder(
          RUST_PRELUDE_TYPES[inferred]!.filter((entry) => !isAssociatedEntry(entry)),
          "1",
        );
      } else if (userTypes.has(inferred)) {
        const members = userTypes.get(inferred)!;
        const fields = members.filter((m) => m.kind === 5);
        const methods = members.filter((m) => m.kind !== 5 && !isAssociatedEntry(m));
        items = [...withCuratedOrder(fields, "1"), ...withCuratedOrder(methods, "2")];
      } else {
        items = [];
      }
    } else {
      const localItems = parseRustLocals(source, lineIdx);
      const declItems: StdEntry[] = allDecls.map((d) => ({
        label: d.name,
        kind: symbolKindToCompletionKind(d.kind),
        detail: d.detail,
        documentation: `Declared in ${d.uri}:${d.line + 1}`,
      }));
      const seen = new Set<string>();
      const pushTier = (entries: StdEntry[], tier: string, out: RustCompletionEntry[]) => {
        entries.forEach((entry, idx) => {
          if (seen.has(entry.label)) return;
          seen.add(entry.label);
          out.push({
            ...entry,
            sortText: `${tier}_${String(idx).padStart(4, "0")}_${entry.label.toLowerCase()}`,
          });
        });
      };
      items = [];
      pushTier(localItems, "1", items);
      pushTier(declItems, "2", items);
      pushTier(RUST_TOP_LEVEL, "3", items);
    }
    return { items };
  }

  if (msg.type === "definition") {
    const lines = source.split("\n");
    const lineText = lines[Number(msg.line ?? 0)] ?? "";
    const word = wordAt(lineText, Number(msg.character ?? 0));
    return allDecls
      .filter((d) => d.name === word)
      .map((d) => ({
        uri: d.uri,
        range: {
          start: { line: d.line, character: d.character },
          end: { line: d.line, character: d.endCharacter },
        },
      }));
  }

  if (msg.type === "signatureHelp") {
    const lines = source.split("\n");
    const lineIdx = Number(msg.line ?? 0);
    const charIdx = Number(msg.character ?? 0);
    const before = (lines[lineIdx] ?? "").slice(0, charIdx);
    const callM = /(?:([A-Za-z_]\w*)\s*(?:\.|::)\s*)?([A-Za-z_]\w*)\s*\(([^()]*)$/.exec(before);
    if (!callM) return null;
    const recv = callM[1];
    const fnName = callM[2]!;
    const argText = callM[3] ?? "";
    const activeParameter = argText.trim() ? argText.split(",").length - 1 : 0;

    let entry: StdEntry | undefined;
    if (recv) {
      const resolvedType = inferVarTypes(source).get(recv) ?? recv;
      entry = RUST_PRELUDE_TYPES[resolvedType]?.find((m) => m.label === fnName);
    }
    if (!entry) {
      const local = allDecls.find((d) => d.name === fnName && d.kind === 12);
      if (local) {
        entry = {
          label: local.name,
          kind: local.kind,
          detail: local.detail,
          documentation: `Local declaration (${local.uri}:${local.line + 1})`,
          params: local.params,
        };
      }
    }
    if (!entry) {
      for (const list of Object.values(RUST_PRELUDE_TYPES)) {
        entry = list.find((m) => m.label === fnName);
        if (entry) break;
      }
    }
    if (!entry) return null;
    return {
      signatures: [
        {
          label: entry.detail,
          documentation: entry.documentation,
          parameters: (entry.params ?? []).map((p) => ({ label: p })),
        },
      ],
      activeSignature: 0,
      activeParameter,
    };
  }

  if (msg.type === "hover" || msg.type === "inspect") {
    const lines = source.split("\n");
    const lineText = lines[Number(msg.line ?? 0)] ?? "";
    const word = wordAt(lineText, Number(msg.character ?? 0));
    const localDecl = allDecls.find((d) => d.name === word);
    const hitTop = RUST_TOP_LEVEL.find((e) => e.label === word);
    let hitMethod: StdEntry | undefined;
    for (const list of Object.values(RUST_PRELUDE_TYPES)) {
      hitMethod = list.find((e) => e.label === word);
      if (hitMethod) break;
    }
    const match = localDecl
      ? {
          detail: localDecl.detail,
          documentation: `Declared in ${localDecl.uri}:${localDecl.line + 1}`,
        }
      : hitTop ?? hitMethod;
    return {
      hover: match
        ? {
            contents: [
              { value: `\`\`\`rust\n${match.detail}\n\`\`\`\n${match.documentation}` },
            ],
          }
        : null,
    };
  }

  throw new Error(`Unknown rust-lsp message: ${msg.type}`);
}

export async function handleRustWorkerMessageAsync(msg: any): Promise<any> {
  if (msg.type === "diagnostics" && msg.syntaxOnly !== true) {
    const source = String(msg.content ?? "");
    const syntaxDiags = checkRustSyntax(source);
    if (syntaxDiags.length > 0) {
      return { diagnostics: syntaxDiags };
    }
    if (typeof fetch !== "function" || typeof WebAssembly === "undefined") {
      return { diagnostics: syntaxDiags };
    }
    try {
      const filePath = String(msg.filePath ?? "solution.rs");
      const workspaceFiles = (msg.workspaceFiles ?? {}) as Record<string, string>;
      const checkRes = await enqueueMetadataCheck(async () => {
        const { rustcModule, sysrootFiles } = await ensureRustcToolchain();
        return checkRustWasm({
          rustcModule,
          sysrootFiles,
          code: prepareRustCheckSource(source),
          entryPath: filePath,
          files: workspaceFiles,
        });
      });
      return {
        diagnostics: checkRes.diagnostics.map((d) => ({
          message: d.message,
          severity: d.severity,
          code: d.code,
          source: "rustc",
          range: d.range,
        })),
      };
    } catch {
      // Graceful fallback to instant clean-room syntax checks if WASM assets are unstaged.
      return { diagnostics: syntaxDiags };
    }
  }
  return handleRustWorkerMessage(msg);
}

if (ctx && typeof ctx.postMessage === "function") {
  ctx.onmessage = async (event: MessageEvent) => {
    const msg = event.data;
    try {
      const result = await handleRustWorkerMessageAsync(msg);
      ctx.postMessage({ id: msg.id, ok: true, result });
    } catch (err) {
      ctx.postMessage({
        id: msg.id,
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  };
}

export {};
