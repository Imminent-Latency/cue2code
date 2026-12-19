import { test } from "node:test";
import assert from "node:assert/strict";
import {
  applyFunctionCallCompletion,
  parseSignatureArity,
  shouldSkipAutoParens,
  stripTrailingCallParens,
} from "../packages/intellisense/src/completion-parens";

test("parseSignatureArity distinguishes zero-arg, parameterized, receiver-only, and unknown signatures", () => {
  // Java
  assert.equal(parseSignatureArity("int size()", "java"), "zero");
  assert.equal(parseSignatureArity("boolean isEmpty()", "java"), "zero");
  assert.equal(parseSignatureArity("E get(int arg0)", "java"), "params");
  assert.equal(parseSignatureArity("void add(int arg0, E arg1)", "java"), "params");

  // C#
  assert.equal(parseSignatureArity("void List<string>.Clear()", "csharp"), "zero");
  assert.equal(parseSignatureArity("void List<string>.Add(string item)", "csharp"), "params");

  // C++ (void param list treated as 0-arg)
  assert.equal(parseSignatureArity("size_type size() const", "cpp"), "zero");
  assert.equal(parseSignatureArity("int foo(void)", "cpp"), "zero");
  assert.equal(parseSignatureArity("void push_back(const int& val)", "cpp"), "params");

  // Rust (receiver-only self / &self / &mut self / &'a mut self stripped)
  assert.equal(parseSignatureArity("fn new() -> Vec<T>", "rust"), "zero");
  assert.equal(parseSignatureArity("fn len(&self) -> usize", "rust"), "zero");
  assert.equal(parseSignatureArity("fn sort(&mut self) where T: Ord", "rust"), "zero");
  assert.equal(parseSignatureArity("fn push(&mut self, value: T)", "rust"), "params");
  assert.equal(parseSignatureArity("fn get(&'a mut self, idx: usize) -> Option<&T>", "rust"), "params");
  assert.equal(parseSignatureArity("fn unwrap_or(self, default: T) -> T", "rust"), "params");

  // Python (self / cls stripped)
  assert.equal(parseSignatureArity("(self) -> int", "python"), "zero");
  assert.equal(parseSignatureArity("(cls) -> MyType", "python"), "zero");
  assert.equal(parseSignatureArity("(self, key: str, default: int = 0) -> int", "python"), "params");

  // JS/TS (strip leading (method) / (function) tag and generic <...> params)
  assert.equal(parseSignatureArity("(method) String.trim(): string", "typescript"), "zero");
  assert.equal(
    parseSignatureArity("(method) Array<number>.push(...items: number[]): number", "typescript"),
    "params",
  );
  assert.equal(
    parseSignatureArity("(method) Map<string, Array<(a: number) => void>>.clear(): void", "javascript"),
    "zero",
  );
  assert.equal(
    parseSignatureArity("function parseInt(string: string, radix?: number): number", "typescript"),
    "params",
  );

  // Unknown
  assert.equal(parseSignatureArity(undefined, "java"), "unknown");
  assert.equal(parseSignatureArity("", "python"), "unknown");
  assert.equal(parseSignatureArity("String length property", "java"), "unknown");
});

test("shouldSkipAutoParens guards existing (, Java/C++ ::, Rust macros, and import/def declarations", () => {
  assert.equal(shouldSkipAutoParens("java", "items.", "()", "size"), true);
  assert.equal(shouldSkipAutoParens("java", "items.", "   (x)", "get"), true);
  assert.equal(shouldSkipAutoParens("java", "String::", "", "length"), true);
  assert.equal(shouldSkipAutoParens("cpp", "Foo::", "", "bar"), true);
  // Rust associated functions (Vec::new()) must NOT skip ::
  assert.equal(shouldSkipAutoParens("rust", "Vec::", "", "new"), false);
  // Rust macros end in !
  assert.equal(shouldSkipAutoParens("rust", "", "", "println!"), true);
  // Imports and function definitions
  assert.equal(shouldSkipAutoParens("python", "from collections import ", "", "deque"), true);
  assert.equal(shouldSkipAutoParens("python", "def ", "", "solve"), true);
  assert.equal(shouldSkipAutoParens("rust", "fn ", "", "solve"), true);
});

test("stripTrailingCallParens removes clangd-style snippets when disabled or redundant", () => {
  assert.deepEqual(stripTrailingCallParens("push_back(${1:val})"), {
    insertText: "push_back",
    stripped: true,
  });
  assert.deepEqual(stripTrailingCallParens("size()$0"), {
    insertText: "size",
    stripped: true,
  });
  assert.deepEqual(stripTrailingCallParens("length"), {
    insertText: "length",
    stripped: false,
  });
});

test("applyFunctionCallCompletion adds ()/$1 by arity across all languages and strips when disabled", () => {
  // Java 0-arg vs parameterized
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "java",
      kind: 2,
      label: "size",
      insertText: "size",
      detail: "int size()",
      linePrefix: "items.",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "size()$0", insertTextFormat: 2, triggerParameterHints: false },
  );
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "java",
      kind: 2,
      label: "get",
      insertText: "get",
      detail: "E get(int arg0)",
      linePrefix: "items.",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "get($1)$0", insertTextFormat: 2, triggerParameterHints: true },
  );

  // Java method reference skipped
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "java",
      kind: 2,
      label: "length",
      insertText: "length",
      detail: "int length()",
      linePrefix: "String::",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "length" },
  );

  // Existing `(` after cursor skips adding parens
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "java",
      kind: 2,
      label: "size",
      insertText: "size",
      detail: "int size()",
      linePrefix: "items.",
      lineSuffix: "()",
      enabled: true,
    }),
    { insertText: "size" },
  );

  // Properties / fields / classes untouched
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "csharp",
      kind: 10, // Property
      label: "Count",
      insertText: "Count",
      detail: "int List<int>.Count",
      linePrefix: "items.",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "Count" },
  );

  // C++ clangd snippet preserved when enabled, stripped when disabled or followed by (
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "cpp",
      kind: 2,
      label: "push_back",
      insertText: "push_back(${1:val})",
      insertTextFormat: 2,
      linePrefix: "v.",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "push_back(${1:val})", insertTextFormat: 2 },
  );
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "cpp",
      kind: 2,
      label: "push_back",
      insertText: "push_back(${1:val})",
      insertTextFormat: 2,
      linePrefix: "v.",
      lineSuffix: "",
      enabled: false,
    }),
    { insertText: "push_back", insertTextFormat: 1 },
  );

  // Rust associated call vs macro
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "rust",
      kind: 3,
      label: "new",
      insertText: "new",
      detail: "fn new() -> Vec<T>",
      linePrefix: "Vec::",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "new()$0", insertTextFormat: 2, triggerParameterHints: false },
  );
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "rust",
      kind: 3,
      label: "println!",
      insertText: "println!",
      linePrefix: "",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "println!" },
  );

  // Python & JS/TS stay bare when disabled (their default) and add () when opted in
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "python",
      kind: 2,
      label: "append",
      insertText: "append",
      detail: "(self, object: int) -> None",
      linePrefix: "nums.",
      lineSuffix: "",
      enabled: false,
    }),
    { insertText: "append" },
  );
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "python",
      kind: 2,
      label: "append",
      insertText: "append",
      detail: "(self, object: int) -> None",
      linePrefix: "nums.",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "append($1)$0", insertTextFormat: 2, triggerParameterHints: true },
  );
  assert.deepEqual(
    applyFunctionCallCompletion({
      language: "typescript",
      kind: 2,
      label: "trim",
      insertText: "trim",
      detail: "(method) String.trim(): string",
      linePrefix: "s.",
      lineSuffix: "",
      enabled: true,
    }),
    { insertText: "trim()$0", insertTextFormat: 2, triggerParameterHints: false },
  );
});
