package com.cue2code.javalsp;

/** Lightweight comment/string-aware Java indentation formatter returning full-document TextEdits. */
public final class JavaFormatter {
    private JavaFormatter() {
    }

    public static String formatDocument(String source, int tabSize, boolean insertSpaces) {
        if (source == null || source.isEmpty()) {
            return source == null ? "" : source;
        }
        String eol = source.contains("\r\n") ? "\r\n" : "\n";
        String unit = insertSpaces ? " ".repeat(Math.max(1, Math.min(8, tabSize))) : "\t";
        String[] lines = source.split("\r?\n", -1);
        var out = new StringBuilder(source.length());

        int braceDepth = 0;
        boolean inBlockComment = false;
        boolean inTextBlock = false;

        for (int lineIdx = 0; lineIdx < lines.length; lineIdx++) {
            String rawLine = lines[lineIdx];
            if (inTextBlock) {
                out.append(rawLine);
                inTextBlock = scanTextBlockLine(rawLine);
                if (lineIdx < lines.length - 1) out.append(eol);
                continue;
            }

            String trimmed = rawLine.trim();
            if (trimmed.isEmpty()) {
                if (lineIdx < lines.length - 1) out.append(eol);
                continue;
            }

            if (inBlockComment) {
                String indent = unit.repeat(Math.max(0, braceDepth));
                if (trimmed.startsWith("*")) {
                    out.append(indent).append(' ').append(trimmed);
                } else {
                    out.append(indent).append(trimmed);
                }
                inBlockComment = scanCommentState(trimmed, true);
                if (lineIdx < lines.length - 1) out.append(eol);
                continue;
            }

            int leadingClosing = 0;
            while (leadingClosing < trimmed.length() && trimmed.charAt(leadingClosing) == '}') {
                leadingClosing++;
            }
            int indentDepth = Math.max(0, braceDepth - leadingClosing);
            out.append(unit.repeat(indentDepth)).append(trimmed);
            if (lineIdx < lines.length - 1) out.append(eol);

            StateDelta delta = scanCodeLine(trimmed);
            braceDepth = Math.max(0, braceDepth + delta.braceDelta);
            inBlockComment = delta.endsInBlockComment;
            inTextBlock = delta.endsInTextBlock;
        }

        return out.toString();
    }

    private static boolean scanTextBlockLine(String line) {
        for (int i = 0; i < line.length() - 2; i++) {
            if (line.charAt(i) == '"' && line.charAt(i + 1) == '"' && line.charAt(i + 2) == '"') {
                return false;
            }
        }
        return true;
    }

    private static boolean scanCommentState(String line, boolean initiallyInBlock) {
        boolean inBlock = initiallyInBlock;
        for (int i = 0; i < line.length() - 1; i++) {
            if (inBlock && line.charAt(i) == '*' && line.charAt(i + 1) == '/') {
                inBlock = false;
                i++;
            } else if (!inBlock && line.charAt(i) == '/' && line.charAt(i + 1) == '*') {
                inBlock = true;
                i++;
            }
        }
        return inBlock;
    }

    private static StateDelta scanCodeLine(String line) {
        int delta = 0;
        boolean inStr = false;
        boolean inChar = false;
        boolean inBlock = false;
        boolean inText = false;

        for (int i = 0; i < line.length(); i++) {
            char c = line.charAt(i);
            char next = i + 1 < line.length() ? line.charAt(i + 1) : '\0';
            if (inBlock) {
                if (c == '*' && next == '/') {
                    inBlock = false;
                    i++;
                }
                continue;
            }
            if (inText) {
                if (c == '"' && next == '"' && i + 2 < line.length() && line.charAt(i + 2) == '"') {
                    inText = false;
                    i += 2;
                }
                continue;
            }
            if (inStr) {
                if (c == '\\') i++;
                else if (c == '"') inStr = false;
                continue;
            }
            if (inChar) {
                if (c == '\\') i++;
                else if (c == '\'') inChar = false;
                continue;
            }
            if (c == '/' && next == '/') break;
            if (c == '/' && next == '*') {
                inBlock = true;
                i++;
                continue;
            }
            if (c == '"' && next == '"' && i + 2 < line.length() && line.charAt(i + 2) == '"') {
                inText = true;
                i += 2;
                continue;
            }
            if (c == '"') {
                inStr = true;
                continue;
            }
            if (c == '\'') {
                inChar = true;
                continue;
            }
            if (c == '{') delta++;
            else if (c == '}') delta--;
        }
        return new StateDelta(delta, inBlock, inText);
    }

    private record StateDelta(int braceDelta, boolean endsInBlockComment, boolean endsInTextBlock) {
    }
}
