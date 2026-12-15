import {
  codingVocabulary,
  DEFAULT_C_STYLE_TOKEN_RE,
  extractCommentWords,
  isCStyleComment,
  type SpellingWord,
} from "@cue2code/intellisense";
import type { LanguageId } from "./languages";

export type { SpellingWord };
export { codingVocabulary };

// Keep UTF-16 offsets unchanged while excluding language-specific strings, char literals, and Rust lifetimes.
export function commentWords(
  source: string,
  language: LanguageId = "java",
): SpellingWord[] {
  const tokenRegex =
    language === "python"
      ? /"""[\s\S]*?(?:"""|$)|'''[\s\S]*?(?:'''|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|#[^\r\n]*/g
      : language === "javascript" || language === "typescript"
        ? /`(?:\\[\s\S]|[^`\\])*`|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g
        : language === "rust"
          ? /r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\(?:[nrt0\\'"]|x[0-9a-fA-F]{2}|u\{[0-9a-fA-F_]{1,6}\})|[^'\\\r\n])'|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g
          : language === "csharp"
            ? /"""[\s\S]*?(?:"""|$)|\$?@"(?:""|[^"])*(?:"|$)|"(?:\\[\s\S]|[^"\\\r\n])*(?:"|(?=\r|\n|$))|'(?:\\[\s\S]|[^'\\\r\n])*(?:'|(?=\r|\n|$))|\/\/[^\r\n]*|\/\*[\s\S]*?(?:\*\/|$)/g
            : DEFAULT_C_STYLE_TOKEN_RE;

  const isComment =
    language === "python"
      ? (text: string) => text.startsWith("#")
      : isCStyleComment;

  return extractCommentWords(source, tokenRegex, isComment);
}
