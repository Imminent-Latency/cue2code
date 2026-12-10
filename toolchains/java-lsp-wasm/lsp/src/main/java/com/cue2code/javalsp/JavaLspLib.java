package com.cue2code.javalsp;

import java.io.IOException;
import org.teavm.jso.JSClass;
import org.teavm.jso.JSExport;
import org.teavm.jso.typedarrays.Int8Array;

/** TeaVM WasmGC JavaScript entrypoint exposing JavaLspCore as JavaLspAnalyzer. */
public final class JavaLspLib {
    private JavaLspLib() {
    }

    @JSExport
    public static JavaLspAnalyzer createAnalyzer() {
        return new JavaLspAnalyzer();
    }

    @JSClass(name = "JavaLspAnalyzer")
    public static final class JavaLspAnalyzer {
        private final JavaLspCore core = new JavaLspCore();

        @JSExport
        public void setSdk(Int8Array content) throws IOException {
            core.setSdk(content.copyToJavaArray());
        }

        @JSExport
        public void setClassIndex(String json) {
            core.setClassIndexJson(json);
        }

        @JSExport
        public void setFile(String path, String content) {
            core.setFile(path, content);
        }

        @JSExport
        public void deleteFile(String path) {
            core.deleteFile(path);
        }

        @JSExport
        public void clearFiles() {
            core.clearFiles();
        }

        @JSExport
        public String diagnosticsJson(String path) {
            return core.diagnosticsJson(path);
        }

        @JSExport
        public String completionJson(String path, int line, int character) {
            return core.completionJson(path, line, character);
        }

        @JSExport
        public String codeActionsJson(
                String path,
                int startLine,
                int startChar,
                int endLine,
                int endChar,
                String diagnosticsJson) {
            return core.codeActionsJson(path, startLine, startChar, endLine, endChar, diagnosticsJson);
        }

        @JSExport
        public String hoverJson(String path, int line, int character) {
            return core.hoverJson(path, line, character);
        }

        @JSExport
        public String signatureHelpJson(String path, int line, int character) {
            return core.signatureHelpJson(path, line, character);
        }

        @JSExport
        public String definitionJson(String path, int line, int character) {
            return core.definitionJson(path, line, character);
        }

        @JSExport
        public String referencesJson(String path, int line, int character, boolean includeDeclaration) {
            return core.referencesJson(path, line, character, includeDeclaration);
        }

        @JSExport
        public String documentSymbolsJson(String path) {
            return core.documentSymbolsJson(path);
        }

        @JSExport
        public String formatJson(String path, int tabSize, boolean insertSpaces) {
            return core.formatJson(path, tabSize, insertSpaces);
        }
    }
}
