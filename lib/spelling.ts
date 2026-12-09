import type { LanguageId } from "./languages";

export type SpellingWord = { word: string; offset: number; length: number };

// Only prose in code comments: strings, text blocks and identifiers are code.
// Keep UTF-16 offsets unchanged so Monaco edits exactly the misspelled word.
export function commentWords(
  source: string,
  language: LanguageId = "java",
): SpellingWord[] {
  const comments: { text: string; offset: number }[] = [];
  const blank = (text: string) => text.replace(/[^\r\n]/g, " ");

  const tokenRegex =
    language === "python"
      ? /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|#[^\r\n]*/g
      : language === "javascript" || language === "typescript"
        ? /`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g
        : language === "rust"
          ? /r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})|[^'\\\r\n])'|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g
          : /"""[\s\S]*?(?:"""|$)|R"([^()\s\\]{0,16})\([\s\S]*?\)\1"|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g;

  const code = source.replace(tokenRegex, (...args: unknown[]) => {
    const text = String(args[0]);
    // Offset is always the second-to-last argument in String.prototype.replace callbacks.
    const offset = Number(args[args.length - 2]);
    if (
      text.startsWith("//") ||
      text.startsWith("/*") ||
      (language === "python" && text.startsWith("#"))
    ) {
      comments.push({ text, offset });
    }
    return blank(text);
  });

  const identifiers = new Set(code.match(/[A-Za-z_$][\w$]*/g) ?? []);
  const words: SpellingWord[] = [];
  let end = 0;
  const commentSource = comments
    .map(({ text, offset }) => {
      const gap = blank(source.slice(end, offset));
      end = offset + text.length;
      return gap + text;
    })
    .join("");
  const prose = commentSource.replace(
    /```[\s\S]*?(?:```|$)|`[^`\r\n]*`|\{@(?:code|link|literal)\s[^}]*\}|https?:\/\/\S+|\b[^\s@]+@[^\s@]+\.[^\s@]+|<\/?[A-Za-z][^>]*>|@[A-Za-z]+/g,
    blank,
  );
  for (const match of prose.matchAll(
    /[A-Za-z_$][A-Za-z0-9_$]*(?:['’][A-Za-z]+)*/g,
  )) {
    const word = match[0];
    if (
      word.length < 3 ||
      word.length > 40 ||
      /[_$0-9]|[a-z][A-Z]|^[A-Z]+$/.test(word) ||
      identifiers.has(word)
    )
      continue;
    words.push({ word, offset: match.index!, length: word.length });
  }
  return words;
}

export const codingVocabulary =
  "leetcode hackerrank javacs clangd pyodide pyright ruff rustc clippy libcxx libstdc int ints boolean hashmap hashmaps hashset hashsets arraylist runtime runtimes comparator comparators iterable iterables memoization memoize deque deques subarray subarrays substring substrings subtree subtrees nums nullptr javadoc bigo constexpr consteval constinit noexcept decltype typename std emplace unordered multiset multimap bitset stringview mdspan flatmap flatset println ranges views struct typedef iter vec vecs str strs umap uset pq int64 uint64 usize isize i32 u32 i64 u64 defaultdict heapq sortedcontainers sortedlist sorteddict bisect lodash minheap maxheap priorityqueue tuple dict impl unwrap mut fn elif".split(
    " ",
  );
