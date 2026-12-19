const LSP_KIND_METHOD = 2;
const LSP_KIND_FUNCTION = 3;

const TS_PREFIX_RE =
  /^\((?:method|function|local function|getter|setter|property|constructor)\)\s*/;

const RUST_RECEIVER_RE =
  /^(?:mut\s+|&(?:'[A-Za-z_]\w*\s+)?(?:mut\s+)?)?self(?:\s*:\s*[^,]+)?\s*(?:,\s*)?/;

const PYTHON_RECEIVER_RE =
  /^(?:self|cls)(?:\s*:\s*[^,=]+(?:\s*=\s*[^,]+)?)?\s*(?:,\s*)?/;

/**
 * Extracts the top-level parameter list from a completion item's `detail`
 * signature string and reports whether the callable takes zero parameters,
 * one or more parameters, or an unknown signature.
 */
export function parseSignatureArity(
  detail: string | undefined,
  language: string,
): "zero" | "params" | "unknown" {
  if (!detail || typeof detail !== "string") return "unknown";
  let text = detail.trim();
  if (!text) return "unknown";

  const lang = language.toLowerCase();
  if (lang === "javascript" || lang === "typescript") {
    text = text.replace(TS_PREFIX_RE, "");
  }

  let angleDepth = 0;
  let bracketDepth = 0;
  let startIdx = -1;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "<") {
      angleDepth++;
    } else if (ch === ">") {
      if (angleDepth > 0) angleDepth--;
    } else if (ch === "[") {
      bracketDepth++;
    } else if (ch === "]") {
      if (bracketDepth > 0) bracketDepth--;
    } else if (ch === "(" && angleDepth === 0 && bracketDepth === 0) {
      startIdx = i;
      break;
    }
  }

  if (startIdx === -1) return "unknown";

  let parenDepth = 1;
  let endIdx = -1;
  for (let i = startIdx + 1; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "(") parenDepth++;
    else if (ch === ")") {
      parenDepth--;
      if (parenDepth === 0) {
        endIdx = i;
        break;
      }
    }
  }

  if (endIdx === -1) return "unknown";

  let inner = text.slice(startIdx + 1, endIdx).trim();
  if ((lang === "cpp" || lang === "c") && inner === "void") {
    inner = "";
  } else if (lang === "rust") {
    inner = inner.replace(RUST_RECEIVER_RE, "").trim();
  } else if (lang === "python") {
    inner = inner.replace(PYTHON_RECEIVER_RE, "").trim();
  }

  return inner.length === 0 ? "zero" : "params";
}

/**
 * Strips trailing snippet or plain call parentheses emitted by an LSP (such as clangd)
 * when the user has disabled auto-parentheses or when the cursor context already has `(`.
 */
export function stripTrailingCallParens(insertText: string): {
  insertText: string;
  stripped: boolean;
} {
  const match = /^([A-Za-z_$][\w$]*(?:<[^()]*>)?)\s*\([\s\S]*\)\s*(?:\$0)?$/.exec(
    insertText,
  );
  if (!match) {
    return { insertText, stripped: false };
  }
  return { insertText: match[1]!, stripped: true };
}

/**
 * Returns true when inserting `()` on a method/function completion would produce
 * invalid syntax or redundant double parentheses at the cursor location.
 */
export function shouldSkipAutoParens(
  language: string,
  linePrefix: string,
  lineSuffix: string,
  label: string,
): boolean {
  if (/^\s*\(/.test(lineSuffix)) return true;
  const lang = language.toLowerCase();
  if (lang === "rust" && label.endsWith("!")) return true;
  if ((lang === "java" || lang === "cpp") && /::\s*$/.test(linePrefix)) {
    return true;
  }
  if (/^\s*(?:import|from|package|using)\b/.test(linePrefix)) return true;
  if (/\b(?:def|fn|function|func)\s+$/.test(linePrefix)) return true;
  return false;
}

export function applyFunctionCallCompletion(params: {
  language: string;
  kind?: number;
  label: string;
  insertText: string;
  insertTextFormat?: number;
  detail?: string;
  linePrefix: string;
  lineSuffix: string;
  enabled: boolean;
}): {
  insertText: string;
  insertTextFormat?: number;
  triggerParameterHints?: boolean;
} {
  const passThrough = () => ({
    insertText: params.insertText,
    ...(params.insertTextFormat !== undefined
      ? { insertTextFormat: params.insertTextFormat }
      : {}),
  });

  if (params.kind !== LSP_KIND_METHOD && params.kind !== LSP_KIND_FUNCTION) {
    return passThrough();
  }

  if (
    !params.enabled ||
    shouldSkipAutoParens(
      params.language,
      params.linePrefix,
      params.lineSuffix,
      params.label,
    )
  ) {
    const cleaned = stripTrailingCallParens(params.insertText);
    if (cleaned.stripped) {
      return { insertText: cleaned.insertText, insertTextFormat: 1 };
    }
    return passThrough();
  }

  if (params.insertText.includes("(")) {
    return passThrough();
  }

  if (!/^[A-Za-z_$][\w$]*$/.test(params.insertText)) {
    return passThrough();
  }

  const arity = parseSignatureArity(params.detail, params.language);
  if (arity === "zero") {
    return {
      insertText: `${params.insertText}()$0`,
      insertTextFormat: 2,
      triggerParameterHints: false,
    };
  }
  return {
    insertText: `${params.insertText}($1)$0`,
    insertTextFormat: 2,
    triggerParameterHints: true,
  };
}
