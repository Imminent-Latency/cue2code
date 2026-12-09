import { createWebDocProvider } from "./web-doc-provider";

const RUST_ALLOWED_RE = /^https:\/\/doc\.rust-lang\.org\/std\//i;

export const rustReferenceProvider = createWebDocProvider({
  id: "rust",
  displayName: "Rust (2024 Edition)",
  shortName: "Rust",
  fence: "rust",
  toolName: "read_rust_reference",
  toolDescription:
    "Read official Rust standard library docs (doc.rust-lang.org/std/...). Example path: 'vec/struct.Vec.html' or 'collections/struct.BinaryHeap.html'.",
  defaultVersion: "rust-2024",
  editorProfile: "Rust 2024 stdlib LSP",
  executionProfile: null,
  policyNotes:
    "The reference profile is Rust 2024 standard library (`std::vec::Vec`, `HashMap`, `HashSet`, `BinaryHeap`, `VecDeque`, `BTreeMap`, `Reverse`, `Option`, `Result`). Highlight ownership/borrowing rules, `Option`/`Result` combinators, and `usize` indexing.",
  allowedUrlRe: RUST_ALLOWED_RE,
  buildUrl(docPath: string) {
    return `https://doc.rust-lang.org/std/${docPath}`;
  },
  solutionEntryPatterns: [/\bimpl\s+Solution\b/, /\bpub\s+fn\s+[a-z_][a-z0-9_]*\s*\(/],
  entries: [
    { id: "vec", path: "vec/struct.Vec.html", title: "std::vec::Vec", aliases: ["vec", "vec!", "push", "binary_search", "partition_point", "sort_unstable", "windows"] },
    { id: "hashmap", path: "collections/struct.HashMap.html", title: "std::collections::HashMap", aliases: ["hashmap", "entry(", "or_insert", "contains_key", "get_mut"] },
    { id: "hashset", path: "collections/struct.HashSet.html", title: "std::collections::HashSet", aliases: ["hashset"] },
    { id: "binaryheap", path: "collections/struct.BinaryHeap.html", title: "std::collections::BinaryHeap", aliases: ["binaryheap", "reverse(", "peek", "min-heap"] },
    { id: "vecdeque", path: "collections/struct.VecDeque.html", title: "std::collections::VecDeque", aliases: ["vecdeque", "push_front", "pop_front", "push_back"] },
    { id: "btreemap", path: "collections/struct.BTreeMap.html", title: "std::collections::BTreeMap", aliases: ["btreemap", "btreeset", "range(", "first_key_value"] },
    { id: "option", path: "option/enum.Option.html", title: "std::option::Option", aliases: ["option<", "unwrap_or", "and_then", "as_ref", "as_deref", "take("] },
    { id: "iterator", path: "iter/trait.Iterator.html", title: "std::iter::Iterator", aliases: ["iter()", "into_iter", "enumerate(", "collect::<", "fold("] },
  ],
});
