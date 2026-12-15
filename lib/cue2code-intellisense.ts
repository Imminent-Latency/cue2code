"use client";

import {
  identityCoordinateMap,
  IntelliSenseRegistry,
  type CoordinateMap,
  type DocumentTransformInput,
  type LspPosition,
  type LspRange,
} from "@cue2code/intellisense";
import { createAllLanguagePacks, type HostHooksByLanguage } from "@cue2code/languages";
import { api } from "./browser";
import type { LanguageId } from "./languages";
import {
  extractCppSupportTypes,
  isSyntheticJavaLine,
  LEETCODE_JS_TS_DTS,
  shiftJavaPosition,
  shiftJavaRange,
  unshiftJavaPosition,
  unshiftJavaRange,
  wrapCppForLsp,
  wrapCSharpForLsp,
  wrapJavaForLsp,
  wrapPythonForLsp,
  wrapRustForLsp,
  type SupportContext,
} from "./leetcode-support";

function isMultiFile(
  workspaceFiles?: Record<string, string>,
  filePath?: string,
): boolean {
  if (workspaceFiles && Object.keys(workspaceFiles).length > 1) return true;
  if (filePath && filePath.includes("/")) return true;
  return false;
}

function makeLineOffsetMap(lineOffset: number): CoordinateMap {
  if (lineOffset <= 0) return identityCoordinateMap();
  return {
    toEnginePosition(pos: LspPosition): LspPosition {
      return { line: pos.line + lineOffset, character: pos.character };
    },
    toUserPosition(pos: LspPosition): LspPosition {
      return {
        line: Math.max(0, pos.line - lineOffset),
        character: pos.character,
      };
    },
    toEngineRange(range: LspRange): LspRange {
      return {
        start: { line: range.start.line + lineOffset, character: range.start.character },
        end: { line: range.end.line + lineOffset, character: range.end.character },
      };
    },
    toUserRange(range: LspRange): LspRange {
      return {
        start: {
          line: Math.max(0, range.start.line - lineOffset),
          character: range.start.character,
        },
        end: {
          line: Math.max(0, range.end.line - lineOffset),
          character: range.end.character,
        },
      };
    },
    isSyntheticLine(line: number): boolean {
      return line < lineOffset;
    },
  };
}

let singletonRegistry: IntelliSenseRegistry | undefined;

export const javaLeetCodeDocumentTransform = {
  transform(input: DocumentTransformInput) {
    const supportContext = input.hostContext as SupportContext | undefined;
    if (isMultiFile(input.workspaceFiles, input.filePath)) {
      return {
        text: input.text,
        map: identityCoordinateMap(),
        meta: { insertLine: 0, addedLines: 0 },
      };
    }
    const wrap = wrapJavaForLsp(input.text, supportContext);
    const { insertLine, addedLines } = wrap;
    const map: CoordinateMap =
      addedLines <= 0
        ? identityCoordinateMap()
        : {
            toEnginePosition: (pos) =>
              shiftJavaPosition(pos, insertLine, addedLines),
            toUserPosition: (pos) =>
              unshiftJavaPosition(pos, insertLine, addedLines),
            toEngineRange: (range) =>
              shiftJavaRange(range, insertLine, addedLines),
            toUserRange: (range) =>
              unshiftJavaRange(range, insertLine, addedLines),
            isSyntheticLine: (line) =>
              isSyntheticJavaLine(line, insertLine, addedLines),
          };
    return {
      text: wrap.text,
      map,
      meta: { insertLine, addedLines },
    };
  },
};

export function cue2codeIntelliSenseRegistry(): IntelliSenseRegistry {
  if (singletonRegistry) return singletonRegistry;

  const hooks: HostHooksByLanguage = {
    java: {
      isWorkspaceMultiFile: isMultiFile,
      documentTransform: javaLeetCodeDocumentTransform,
      fallbackTransport: async (method: string, params: Record<string, unknown>) =>
        api("/api/java/lsp", {
          method: "POST",
          body: JSON.stringify({ method, ...params }),
        }),
    },
    cpp: {
      isWorkspaceMultiFile: isMultiFile,
      documentTransform: {
        transform(input: DocumentTransformInput) {
          const supportContext = input.hostContext as SupportContext | undefined;
          if (isMultiFile(input.workspaceFiles, input.filePath)) {
            return {
              text: input.text,
              map: identityCoordinateMap(),
              meta: { lineOffset: 0 },
            };
          }
          const wrap = wrapCppForLsp(input.text, supportContext);
          return {
            text: wrap.text,
            map: makeLineOffsetMap(wrap.lineOffset),
            meta: {
              lineOffset: wrap.lineOffset,
              supportCode: supportContext
                ? extractCppSupportTypes(input.text, supportContext).code
                : "",
            },
          };
        },
      },
      fallbackTransport: async (method: string, params: Record<string, unknown>) =>
        api("/api/cpp/lsp", {
          method: "POST",
          body: JSON.stringify({ method, ...params }),
        }),
    },
    python: {
      isWorkspaceMultiFile: isMultiFile,
      documentTransform: {
        transform(input: DocumentTransformInput) {
          const supportContext = input.hostContext as SupportContext | undefined;
          if (!supportContext || isMultiFile(input.workspaceFiles, input.filePath)) {
            return {
              text: input.text,
              map: identityCoordinateMap(),
              meta: { lineOffset: 0 },
            };
          }
          const wrap = wrapPythonForLsp(input.text, supportContext);
          return {
            text: wrap.text,
            map: makeLineOffsetMap(wrap.lineOffset),
            meta: { lineOffset: wrap.lineOffset },
          };
        },
      },
    },
    javascript: {
      extraLibs: [{ filePath: "js:leetcode.d.ts", content: LEETCODE_JS_TS_DTS }],
    },
    typescript: {
      extraLibs: [{ filePath: "ts:leetcode.d.ts", content: LEETCODE_JS_TS_DTS }],
    },
    rust: {
      isWorkspaceMultiFile: isMultiFile,
      fallbackTransport: async (method: string, params: Record<string, unknown>) =>
        api("/api/rust/lsp", {
          method: "POST",
          body: JSON.stringify({ method, ...params }),
        }),
      documentTransform: {
        transform(input: DocumentTransformInput) {
          const supportContext = input.hostContext as SupportContext | undefined;
          if (!supportContext || isMultiFile(input.workspaceFiles, input.filePath)) {
            return {
              text: input.text,
              map: identityCoordinateMap(),
              meta: { lineOffset: 0 },
            };
          }
          const wrap = wrapRustForLsp(input.text, supportContext);
          return {
            text: wrap.text,
            map: makeLineOffsetMap(wrap.lineOffset),
            meta: { lineOffset: wrap.lineOffset },
          };
        },
      },
    },
    csharp: {
      isWorkspaceMultiFile: isMultiFile,
      documentTransform: {
        transform(input: DocumentTransformInput) {
          const supportContext = input.hostContext as SupportContext | undefined;
          if (isMultiFile(input.workspaceFiles, input.filePath)) {
            return {
              text: input.text,
              map: identityCoordinateMap(),
              meta: { lineOffset: 0 },
            };
          }
          const wrap = wrapCSharpForLsp(input.text, supportContext);
          return {
            text: wrap.text,
            map: makeLineOffsetMap(wrap.lineOffset),
            meta: { lineOffset: wrap.lineOffset },
          };
        },
      },
    },
  };

  const registry = new IntelliSenseRegistry();
  for (const pack of createAllLanguagePacks(hooks)) {
    registry.register(pack.intelligence, hooks[pack.id] ?? {});
  }
  singletonRegistry = registry;
  return registry;
}

export function getCue2CodeEngine(language: LanguageId) {
  return cue2codeIntelliSenseRegistry().getEngine(language);
}
