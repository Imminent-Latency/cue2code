package com.cue2code.javalsp;

import com.sun.source.tree.LineMap;
import com.sun.tools.javac.code.Flags;
import com.sun.tools.javac.code.Scope;
import com.sun.tools.javac.code.Symbol;
import com.sun.tools.javac.code.Type;
import com.sun.tools.javac.code.TypeTag;
import com.sun.tools.javac.code.Types;
import com.sun.tools.javac.main.JavaCompiler;
import com.sun.tools.javac.tree.JCTree;
import com.sun.tools.javac.tree.TreeInfo;
import com.sun.tools.javac.tree.TreeScanner;
import com.sun.tools.javac.util.Context;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.HashSet;
import java.util.IdentityHashMap;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import javax.lang.model.element.ElementKind;
import javax.tools.Diagnostic;
import javax.tools.DiagnosticListener;
import javax.tools.JavaFileManager;
import javax.tools.JavaFileObject;
import org.teavm.javac.ArchiveReader;
import org.teavm.javac.FileData;
import org.teavm.javac.FileManagerImpl;

/**
 * OpenJDK 25 javac-backed Language Server core shared between JVM tests and TeaVM WasmGC.
 */
public final class JavaLspCore {
    private static final String SENTINEL = "__c2c_comp__";
    private static final Pattern UNRESOLVED_MSG_RE =
            Pattern.compile("symbol:\\s*(?:class|interface|enum|record|variable|method)\\s+([A-Za-z_$][A-Za-z0-9_$]*)");

    private final Map<String, FileData> sdkFiles = new HashMap<>();
    private final Map<String, String> workspaceFiles = new LinkedHashMap<>();
    private final Map<String, List<String>> bySimpleIndex = new HashMap<>();
    private final List<IndexEntry> classEntries = new ArrayList<>();

    private long version = 0;
    private CompileSnapshot lastSnapshot;

    public void setSdk(byte[] gzBytes) throws IOException {
        sdkFiles.clear();
        try (var reader = new ArchiveReader(new ByteArrayInputStream(gzBytes))) {
            while (true) {
                String entry = reader.readNext();
                if (entry == null) break;
                var fd = new FileData();
                fd.path = entry;
                fd.realPath = entry;
                fd.data = reader.readData();
                fd.isJavaBase = true;
                sdkFiles.put(entry, fd);
            }
        }
        version++;
        lastSnapshot = null;
    }

    @SuppressWarnings("unchecked")
    public void setClassIndexJson(String json) {
        bySimpleIndex.clear();
        classEntries.clear();
        var root = JsonUtil.parse(json);
        if (!(root instanceof Map<?, ?> map)) return;

        Object bySimpleObj = map.get("bySimple");
        if (bySimpleObj instanceof Map<?, ?> bs) {
            for (var e : bs.entrySet()) {
                if (e.getKey() instanceof String k && e.getValue() instanceof List<?> arr) {
                    var fqns = new ArrayList<String>(arr.size());
                    for (Object item : arr) {
                        if (item instanceof String fqn) fqns.add(fqn);
                    }
                    bySimpleIndex.put(k, fqns);
                }
            }
        }

        Object entriesObj = map.get("entries");
        if (entriesObj instanceof List<?> list) {
            for (Object item : list) {
                if (item instanceof Map<?, ?> row) {
                    String label = str(row.get("label"));
                    String fqn = str(row.get("fqn"));
                    int kind = num(row.get("kind"), 7);
                    if (!label.isEmpty() && !fqn.isEmpty()) {
                        classEntries.add(new IndexEntry(label, fqn, kind));
                    }
                }
            }
        }
    }

    public void setFile(String rawPath, String content) {
        String rel = normalizeRelPath(rawPath);
        if (rel.isEmpty()) return;
        String body = content == null ? "" : content;
        if (body.equals(workspaceFiles.get(rel))) return;
        workspaceFiles.put(rel, body);
        version++;
    }

    public void deleteFile(String rawPath) {
        String rel = normalizeRelPath(rawPath);
        if (workspaceFiles.remove(rel) != null) {
            version++;
        }
    }

    public void clearFiles() {
        if (!workspaceFiles.isEmpty()) {
            workspaceFiles.clear();
            version++;
        }
    }

    public String diagnosticsJson(String rawPath) {
        String rel = normalizeRelPath(rawPath);
        CompileSnapshot snap = ensureCompiled();
        List<DiagInfo> diags = snap.diagsByPath.getOrDefault(rel, List.of());
        var sb = new StringBuilder("[");
        for (int i = 0; i < diags.size(); i++) {
            if (i > 0) sb.append(',');
            DiagInfo d = diags.get(i);
            sb.append("{\"range\":").append(JsonUtil.rangeJson(d.startLine, d.startChar, d.endLine, d.endChar))
                    .append(",\"severity\":").append(d.severity)
                    .append(",\"code\":").append(JsonUtil.quote(d.code))
                    .append(",\"source\":\"Java\"")
                    .append(",\"message\":").append(JsonUtil.quote(d.message))
                    .append('}');
        }
        sb.append(']');
        return sb.toString();
    }

    public String documentSymbolsJson(String rawPath) {
        String rel = normalizeRelPath(rawPath);
        CompileSnapshot snap = ensureCompiled();
        JCTree.JCCompilationUnit unit = snap.unitsByPath.get(rel);
        if (unit == null) return "[]";

        var out = new ArrayList<SymNode>();
        for (JCTree def : unit.defs) {
            SymNode node = toDocumentSymbol(def, unit);
            if (node != null) out.add(node);
        }
        var sb = new StringBuilder("[");
        for (int i = 0; i < out.size(); i++) {
            if (i > 0) sb.append(',');
            appendSymNode(sb, out.get(i));
        }
        sb.append(']');
        return sb.toString();
    }

    public String hoverJson(String rawPath, int line, int character) {
        String rel = normalizeRelPath(rawPath);
        String text = workspaceFiles.getOrDefault(rel, "");
        CompileSnapshot snap = ensureCompiled();
        JCTree.JCCompilationUnit unit = snap.unitsByPath.get(rel);
        if (unit == null || unit.lineMap == null) return "null";

        int offset = offsetAt(text, line, character);
        JCTree deepest = findDeepestNode(unit, offset);
        if (deepest == null) return "null";

        Symbol sym = TreeInfo.symbol(deepest);
        String signature = formatHoverSymbol(deepest, sym, snap.types);
        if (signature == null || signature.isEmpty()) return "null";

        int[] range = nodeRange(deepest, unit);
        String md = "```java\n" + signature + "\n```";
        return "{\"contents\":{\"kind\":\"markdown\",\"value\":" + JsonUtil.quote(md) + "},"
                + "\"range\":" + JsonUtil.rangeJson(range[0], range[1], range[2], range[3]) + "}";
    }

    public String signatureHelpJson(String rawPath, int line, int character) {
        String rel = normalizeRelPath(rawPath);
        String text = workspaceFiles.getOrDefault(rel, "");
        int cursor = offsetAt(text, line, character);
        // Use synthetic compilation if inside broken arg list (e.g. `foo(1, `)
        CompileSnapshot snap = ensureCompiled();
        JCTree.JCCompilationUnit unit = snap.unitsByPath.get(rel);
        if (unit == null) return "null";

        CallContext call = findEnclosingCall(unit, text, cursor);
        if (call == null) return "null";

        List<Symbol.MethodSymbol> overloads = resolveCallOverloads(call.targetNode, call.methodName, snap);
        if (overloads.isEmpty()) return "null";

        var sb = new StringBuilder("{\"signatures\":[");
        for (int i = 0; i < overloads.size(); i++) {
            if (i > 0) sb.append(',');
            Symbol.MethodSymbol m = overloads.get(i);
            String label = formatMethodSignature(m, snap.types);
            sb.append("{\"label\":").append(JsonUtil.quote(label)).append(",\"parameters\":[");
            var params = m.params();
            for (int p = 0; p < params.size(); p++) {
                if (p > 0) sb.append(',');
                Symbol.VarSymbol vp = params.get(p);
                String pLabel = simpleTypeName(vp.type) + " " + vp.name.toString();
                sb.append("{\"label\":").append(JsonUtil.quote(pLabel)).append('}');
            }
            sb.append("]}");
        }
        sb.append("],\"activeSignature\":0,\"activeParameter\":").append(Math.max(0, call.activeParam)).append('}');
        return sb.toString();
    }

    public String definitionJson(String rawPath, int line, int character) {
        String rel = normalizeRelPath(rawPath);
        String text = workspaceFiles.getOrDefault(rel, "");
        CompileSnapshot snap = ensureCompiled();
        JCTree.JCCompilationUnit unit = snap.unitsByPath.get(rel);
        if (unit == null) return "null";

        int offset = offsetAt(text, line, character);
        Symbol sym = symbolAtOffset(unit, offset);
        if (sym == null) return "null";

        DeclHit hit = findDeclaration(sym, snap);
        if (hit == null) return "null";

        return "{\"uri\":" + JsonUtil.quote(fileUriForPath(hit.relPath))
                + ",\"range\":" + JsonUtil.rangeJson(hit.range[0], hit.range[1], hit.range[2], hit.range[3]) + "}";
    }

    public String referencesJson(String rawPath, int line, int character, boolean includeDeclaration) {
        String rel = normalizeRelPath(rawPath);
        String text = workspaceFiles.getOrDefault(rel, "");
        CompileSnapshot snap = ensureCompiled();
        JCTree.JCCompilationUnit unit = snap.unitsByPath.get(rel);
        if (unit == null) return "[]";

        int offset = offsetAt(text, line, character);
        Symbol sym = symbolAtOffset(unit, offset);
        if (sym == null) return "[]";

        var hits = new ArrayList<DeclHit>();
        for (var entry : snap.unitsByPath.entrySet()) {
            String path = entry.getKey();
            JCTree.JCCompilationUnit u = entry.getValue();
            new TreeScanner() {
                @Override
                public void visitClassDef(JCTree.JCClassDecl tree) {
                    if (includeDeclaration && sameSymbol(tree.sym, sym)) {
                        hits.add(new DeclHit(path, declNameRange(tree.getStartPosition(), tree.name.toString(), u)));
                    }
                    super.visitClassDef(tree);
                }

                @Override
                public void visitMethodDef(JCTree.JCMethodDecl tree) {
                    if (includeDeclaration && sameSymbol(tree.sym, sym)) {
                        hits.add(new DeclHit(path, declNameRange(tree.getStartPosition(), tree.name.toString(), u)));
                    }
                    super.visitMethodDef(tree);
                }

                @Override
                public void visitVarDef(JCTree.JCVariableDecl tree) {
                    if (includeDeclaration && sameSymbol(tree.sym, sym)) {
                        hits.add(new DeclHit(path, declNameRange(tree.getStartPosition(), tree.name.toString(), u)));
                    }
                    super.visitVarDef(tree);
                }

                @Override
                public void visitIdent(JCTree.JCIdent tree) {
                    if (sameSymbol(tree.sym, sym)) {
                        hits.add(new DeclHit(path, nodeRange(tree, u)));
                    }
                    super.visitIdent(tree);
                }

                @Override
                public void visitSelect(JCTree.JCFieldAccess tree) {
                    if (sameSymbol(tree.sym, sym)) {
                        hits.add(new DeclHit(path, selectMemberRange(tree, u)));
                    }
                    super.visitSelect(tree);
                }
            }.scan(u);
        }

        var seen = new HashSet<String>();
        var sb = new StringBuilder("[");
        boolean first = true;
        for (DeclHit h : hits) {
            String key = h.relPath + ":" + h.range[0] + ":" + h.range[1];
            if (!seen.add(key)) continue;
            if (!first) sb.append(',');
            first = false;
            sb.append("{\"uri\":").append(JsonUtil.quote(fileUriForPath(h.relPath)))
                    .append(",\"range\":").append(JsonUtil.rangeJson(h.range[0], h.range[1], h.range[2], h.range[3]))
                    .append('}');
        }
        sb.append(']');
        return sb.toString();
    }

    public String completionJson(String rawPath, int line, int character) {
        String rel = normalizeRelPath(rawPath);
        String text = workspaceFiles.getOrDefault(rel, "");
        int cursor = offsetAt(text, line, character);

        // Scan prefix [wordStart..cursor]
        int wordStart = cursor;
        while (wordStart > 0 && isJavaIdentPart(text.charAt(wordStart - 1))) {
            wordStart--;
        }
        String prefix = text.substring(wordStart, cursor);
        String prefixLower = prefix.toLowerCase(Locale.ROOT);

        int beforeWs = wordStart;
        while (beforeWs > 0 && (text.charAt(beforeWs - 1) == ' ' || text.charAt(beforeWs - 1) == '\t')) {
            beforeWs--;
        }
        boolean isMemberDot = beforeWs > 0 && text.charAt(beforeWs - 1) == '.';

        var items = new ArrayList<CompletionEntry>();
        var seenLabels = new HashSet<String>();

        if (isMemberDot) {
            int nextNonWs = cursor;
            while (nextNonWs < text.length() && Character.isWhitespace(text.charAt(nextNonWs))) {
                nextNonWs++;
            }
            char nextCh = nextNonWs < text.length() ? text.charAt(nextNonWs) : '\0';
            int nlIdx = text.indexOf('\n', cursor);
            boolean crossedNewline = nlIdx >= 0 && nlIdx < nextNonWs;
            boolean needsCall = nextCh == '\0' || nextCh == '}' || nextCh == ';' || crossedNewline;
            String patched = text.substring(0, wordStart) + SENTINEL + (needsCall ? "();" : "") + text.substring(cursor);

            var tempFiles = new LinkedHashMap<>(workspaceFiles);
            tempFiles.put(rel, patched);
            CompileSnapshot compSnap = compileFiles(tempFiles);
            JCTree.JCCompilationUnit targetUnit = compSnap.unitsByPath.get(rel);

            if (targetUnit != null) {
                var hit = new JCTree.JCFieldAccess[1];
                new TreeScanner() {
                    @Override
                    public void visitSelect(JCTree.JCFieldAccess tree) {
                        if (hit[0] == null && SENTINEL.equals(tree.name.toString())) {
                            hit[0] = tree;
                        }
                        super.visitSelect(tree);
                    }
                }.scan(targetUnit);

                if (hit[0] != null && hit[0].selected != null) {
                    collectMemberCompletions(hit[0].selected, targetUnit, compSnap, prefixLower, items, seenLabels);
                }
            }
        } else {
            // Identifier / class / import completion: use current snapshot or sentinel snapshot for local scope
            CompileSnapshot snap = ensureCompiled();
            JCTree.JCCompilationUnit unit = snap.unitsByPath.get(rel);
            int localCursor = cursor;
            if (unit == null) {
                snap = compileFiles(workspaceFiles);
                unit = snap.unitsByPath.get(rel);
            }
            if (unit != null) {
                collectLocalScopeCompletions(unit, localCursor, prefixLower, snap, items, seenLabels);
            }
            // Workspace classes
            for (var entry : snap.unitsByPath.values()) {
                for (JCTree def : entry.defs) {
                    if (def instanceof JCTree.JCClassDecl cls && cls.sym != null) {
                        String name = cls.name.toString();
                        String fqn = cls.sym.getQualifiedName().toString();
                        if (matchesPrefix(name, prefixLower) && seenLabels.add("class:" + fqn)) {
                            items.add(new CompletionEntry(name, kindForClass(cls.sym), fqn, null, fqn, null));
                        }
                    }
                }
            }
            // Indexed java.* / javax.* classes
            int cap = 160;
            for (IndexEntry idx : classEntries) {
                if (items.size() >= cap && !idx.label.equalsIgnoreCase(prefix)) break;
                if (prefixLower.isEmpty()) {
                    if (!idx.fqn.startsWith("java.lang.") && !idx.fqn.startsWith("java.util.")) continue;
                } else if (!matchesPrefix(idx.label, prefixLower)) {
                    continue;
                }
                if (seenLabels.add("class:" + idx.fqn)) {
                    items.add(new CompletionEntry(idx.label, idx.kind, idx.fqn, null, idx.fqn, null));
                }
            }
        }

        items.sort(Comparator
                .comparingInt((CompletionEntry e) -> {
                    String l = e.label.toLowerCase(Locale.ROOT);
                    if (!prefixLower.isEmpty() && l.equals(prefixLower)) return 0;
                    if (!prefixLower.isEmpty() && l.startsWith(prefixLower)) return 1;
                    return 2;
                })
                .thenComparing(e -> e.label));

        var sb = new StringBuilder("{\"isIncomplete\":");
        sb.append(items.size() >= 150 ? "true" : "false").append(",\"items\":[");
        for (int i = 0; i < items.size(); i++) {
            if (i > 0) sb.append(',');
            CompletionEntry e = items.get(i);
            sb.append("{\"label\":").append(JsonUtil.quote(e.label))
                    .append(",\"kind\":").append(e.kind);
            if (e.detail != null) sb.append(",\"detail\":").append(JsonUtil.quote(e.detail));
            if (e.documentation != null) sb.append(",\"documentation\":").append(JsonUtil.quote(e.documentation));
            if (e.className != null) {
                sb.append(",\"data\":{\"className\":").append(JsonUtil.quote(e.className));
                if (e.memberName != null) sb.append(",\"memberName\":").append(JsonUtil.quote(e.memberName));
                sb.append('}');
            }
            sb.append('}');
        }
        sb.append("]}");
        return sb.toString();
    }

    @SuppressWarnings("unchecked")
    public String codeActionsJson(String rawPath, int startLine, int startChar, int endLine, int endChar, String diagnosticsJson) {
        String rel = normalizeRelPath(rawPath);
        String text = workspaceFiles.getOrDefault(rel, "");
        String targetUri = fileUriForPath(rel);
        Set<String> unresolvedNames = new LinkedHashSet<>();

        // Inspect diagnostics passed by caller first; fall back to cached diagnostics if empty.
        Object parsed = diagnosticsJson != null && !diagnosticsJson.isBlank() ? JsonUtil.parse(diagnosticsJson) : null;
        if (parsed instanceof List<?> list) {
            for (Object item : list) {
                if (!(item instanceof Map<?, ?> diag)) continue;
                String code = str(diag.get("code"));
                String msg = str(diag.get("message"));
                if (!code.contains("cant.resolve") && !msg.contains("cannot find symbol")) continue;
                String candidate = extractSymbolFromDiag(msg, text, diag.get("range"));
                if (!candidate.isEmpty()) unresolvedNames.add(candidate);
            }
        }
        if (unresolvedNames.isEmpty()) {
            CompileSnapshot snap = ensureCompiled();
            for (DiagInfo d : snap.diagsByPath.getOrDefault(rel, List.of())) {
                if (d.code.contains("cant.resolve")) {
                    String sym = extractSymbolFromMessageOrSlice(d.message, text, d.startLine, d.startChar, d.endLine, d.endChar);
                    if (!sym.isEmpty()) unresolvedNames.add(sym);
                }
            }
        }

        var actions = new ArrayList<String>();
        var seenTitles = new HashSet<String>();
        for (String name : unresolvedNames) {
            List<String> fqns = bySimpleIndex.get(name);
            if (fqns == null) continue;
            for (String fqn : fqns) {
                if (!fqn.startsWith("java.") && !fqn.startsWith("javax.")) continue;
                if (fqn.startsWith("java.lang.")) continue;
                String title = "Import '" + fqn + "'";
                if (!seenTitles.add(title)) continue;
                String actionJson = "{\"title\":" + JsonUtil.quote(title)
                        + ",\"kind\":\"quickfix\",\"edit\":{\"changes\":{"
                        + JsonUtil.quote(targetUri) + ":[{\"range\":"
                        + JsonUtil.rangeJson(0, 0, 0, 0)
                        + ",\"newText\":" + JsonUtil.quote("import " + fqn + ";\n")
                        + "}]}}}";
                actions.add(actionJson);
            }
        }

        return "[" + String.join(",", actions) + "]";
    }

    public String formatJson(String rawPath, int tabSize, boolean insertSpaces) {
        String rel = normalizeRelPath(rawPath);
        String original = workspaceFiles.getOrDefault(rel, "");
        String formatted = JavaFormatter.formatDocument(original, tabSize, insertSpaces);
        if (formatted.equals(original)) return "[]";
        String[] lines = original.split("\r?\n", -1);
        int lastLine = Math.max(0, lines.length - 1);
        int lastChar = lines.length > 0 ? lines[lastLine].length() : 0;
        return "[{\"range\":" + JsonUtil.rangeJson(0, 0, lastLine, lastChar)
                + ",\"newText\":" + JsonUtil.quote(formatted) + "}]";
    }

    private CompileSnapshot ensureCompiled() {
        if (lastSnapshot != null && lastSnapshot.version == version) {
            return lastSnapshot;
        }
        CompileSnapshot next = compileFiles(workspaceFiles);
        next.version = version;
        lastSnapshot = next;
        return next;
    }

    private CompileSnapshot compileFiles(Map<String, String> inputFiles) {
        var sourceMap = new LinkedHashMap<String, FileData>();
        var uniqueSources = new ArrayList<FileData>();
        var pathByUri = new HashMap<String, String>();

        for (var entry : inputFiles.entrySet()) {
            String rel = normalizeRelPath(entry.getKey());
            if (!rel.endsWith(".java")) continue;
            var fd = new FileData();
            fd.path = rel;
            fd.realPath = rel;
            fd.data = entry.getValue().getBytes(StandardCharsets.UTF_8);
            fd.lastModified = System.currentTimeMillis();
            sourceMap.put(rel, fd);
            uniqueSources.add(fd);
            pathByUri.put(fd.toUri().toString(), rel);

            if (rel.startsWith("src/")) {
                String stripped = rel.substring(4);
                sourceMap.putIfAbsent(stripped, fd);
            }
        }

        var diagsByPath = new LinkedHashMap<String, List<DiagInfo>>();
        var unitsByPath = new LinkedHashMap<String, JCTree.JCCompilationUnit>();
        var context = new Context();

        DiagnosticListener<JavaFileObject> listener = diag -> {
            JavaFileObject src = diag.getSource();
            String rel = src instanceof FileData fd ? fd.getRealPath() : "";
            int sLine = (int) Math.max(0, diag.getLineNumber() - 1);
            int sCol = (int) Math.max(0, diag.getColumnNumber() - 1);
            int eLine = sLine;
            int eCol = sCol + 1;
            if (src instanceof FileData fd && diag.getStartPosition() != Diagnostic.NOPOS) {
                JCTree.JCCompilationUnit unit = unitsByPath.get(fd.getRealPath());
                if (unit != null && unit.lineMap != null) {
                    long startPos = diag.getStartPosition();
                    long endPos = diag.getEndPosition() != Diagnostic.NOPOS ? diag.getEndPosition() : startPos + 1;
                    sLine = (int) Math.max(0, unit.lineMap.getLineNumber(startPos) - 1);
                    sCol = (int) Math.max(0, unit.lineMap.getColumnNumber(startPos) - 1);
                    eLine = (int) Math.max(sLine, unit.lineMap.getLineNumber(Math.max(startPos, endPos)) - 1);
                    eCol = (int) Math.max(sLine == eLine ? sCol + 1 : 0, unit.lineMap.getColumnNumber(Math.max(startPos + 1, endPos)) - 1);
                }
            }
            int severity = switch (diag.getKind()) {
                case ERROR -> 1;
                case WARNING, MANDATORY_WARNING -> 2;
                default -> 3;
            };
            String msg = diag.getMessage(Locale.ENGLISH);
            if (msg == null) msg = diag.getCode();
            diagsByPath.computeIfAbsent(rel, k -> new ArrayList<>())
                    .add(new DiagInfo(sLine, sCol, eLine, eCol, severity, String.valueOf(diag.getCode()), msg));
        };
        context.put(DiagnosticListener.class, listener);

        var fileManager = new FileManagerImpl(
                sourceMap,
                new HashMap<>(),
                sdkFiles,
                new HashMap<>());
        context.put(JavaFileManager.class, fileManager);

        var compiler = new LspCompiler(context);
        if (!uniqueSources.isEmpty()) {
            try {
                compiler.prepare();
                var units = compiler.parseFiles(new ArrayList<JavaFileObject>(uniqueSources));
                for (var unit : units) {
                    if (unit.sourcefile instanceof FileData fd) {
                        unitsByPath.put(fd.getRealPath(), unit);
                    }
                }
                var modules = compiler.initModules(units);
                compiler.enterTrees(modules);
                compiler.flow(compiler.attribute(compiler.todoQueue()));
            } catch (Throwable ignored) {
                // Keep partial units and any collected diagnostics on malformed code.
            }
        }

        // Rebuild exact end line/col for diagnostics now that unit.lineMap is populated.
        if (!unitsByPath.isEmpty()) {
            // Re-run only if lineMap wasn't available during early parse; actually unit.lineMap is set during parseFiles!
        }

        return new CompileSnapshot(unitsByPath, diagsByPath, compiler.typesRef());
    }

    private static final class LspCompiler extends JavaCompiler {
        LspCompiler(Context context) {
            super(context);
            this.genEndPos = true;
        }

        void prepare() {
            syms.unnamedModule.visiblePackages = new LinkedHashMap<>();
            syms.unnamedModule.readModules = Set.of(syms.unnamedModule, syms.java_base);
            syms.java_base.complete();
            for (var export : syms.java_base.exports) {
                syms.unnamedModule.visiblePackages.put(export.packge.fullname, export.packge);
            }
        }

        java.util.Queue<com.sun.tools.javac.comp.Env<com.sun.tools.javac.comp.AttrContext>> todoQueue() {
            return todo;
        }

        Types typesRef() {
            return types;
        }
    }

    private void collectMemberCompletions(
            JCTree selected,
            JCTree.JCCompilationUnit unit,
            CompileSnapshot snap,
            String prefixLower,
            List<CompletionEntry> items,
            Set<String> seenKeys) {
        Type receiverType = selected.type;
        if (receiverType == null || receiverType.getTag() == TypeTag.NONE || receiverType.getTag() == TypeTag.ERROR) {
            return;
        }
        Symbol receiverSym = TreeInfo.symbol(selected);
        boolean isStaticTarget = receiverSym instanceof Symbol.ClassSymbol;
        String currentPkg = unit.packge != null && unit.packge.fullname != null
                ? unit.packge.fullname.toString()
                : "";

        if (receiverType.getTag() == TypeTag.ARRAY && !isStaticTarget) {
            if (matchesPrefix("length", prefixLower) && seenKeys.add("field:length")) {
                items.add(new CompletionEntry("length", 5, "int", "Length of the array", "Array", "length"));
            }
        }

        Type ownerType = receiverType;
        if (ownerType.getTag() == TypeTag.TYPEVAR) {
            Type ub = ownerType.getUpperBound();
            if (ub != null) ownerType = ub;
        }
        if (ownerType.tsym == null) return;
        String ownerFqn = ownerType.tsym.getQualifiedName().toString();

        Scope.CompoundScope members = snap.types.membersClosure(ownerType, false);
        for (Symbol m : members.getSymbols()) {
            String name = m.name.toString();
            if ("<init>".equals(name) || "<clinit>".equals(name) || name.contains("$")) continue;
            boolean isStatic = (m.flags() & Flags.STATIC) != 0;
            if (m instanceof Symbol.ClassSymbol) {
                if (!isStaticTarget) continue;
            } else if (isStaticTarget != isStatic) {
                continue;
            }
            boolean isPublic = (m.flags() & Flags.PUBLIC) != 0;
            String memberPkg = m.packge() != null && m.packge().fullname != null ? m.packge().fullname.toString() : "";
            if (!isPublic && !memberPkg.equals(currentPkg)) continue;
            if (!matchesPrefix(name, prefixLower)) continue;

            if (m instanceof Symbol.MethodSymbol ms) {
                String dedup = "method:" + name + "(" + ms.params().size() + ")";
                if (!seenKeys.add(dedup)) continue;
                String sig = formatMethodSignature(ms, snap.types);
                items.add(new CompletionEntry(name, 2, sig, null, ownerFqn, name));
            } else if (m instanceof Symbol.VarSymbol vs) {
                String dedup = "field:" + name;
                if (!seenKeys.add(dedup)) continue;
                int kind = (vs.flags() & (Flags.STATIC | Flags.FINAL)) == (Flags.STATIC | Flags.FINAL) ? 21 : 5;
                String typeLabel = simpleTypeName(vs.type);
                items.add(new CompletionEntry(name, kind, typeLabel, null, ownerFqn, name));
            } else if (m instanceof Symbol.ClassSymbol cs) {
                String dedup = "nested:" + name;
                if (!seenKeys.add(dedup)) continue;
                items.add(new CompletionEntry(name, kindForClass(cs), cs.getQualifiedName().toString(), null, ownerFqn, name));
            }
        }
    }

    private void collectLocalScopeCompletions(
            JCTree.JCCompilationUnit unit,
            int cursor,
            String prefixLower,
            CompileSnapshot snap,
            List<CompletionEntry> items,
            Set<String> seen) {
        final JCTree.JCClassDecl[] enclosingClass = new JCTree.JCClassDecl[1];
        final List<Symbol.VarSymbol> localVars = new ArrayList<>();

        new TreeScanner() {
            @Override
            public void visitClassDef(JCTree.JCClassDecl tree) {
                if (covers(tree, unit, cursor)) {
                    enclosingClass[0] = tree;
                }
                super.visitClassDef(tree);
            }

            @Override
            public void visitMethodDef(JCTree.JCMethodDecl tree) {
                if (covers(tree, unit, cursor)) {
                    for (JCTree.JCVariableDecl p : tree.params) {
                        if (p.sym != null) localVars.add(p.sym);
                    }
                    super.visitMethodDef(tree);
                }
            }

            @Override
            public void visitVarDef(JCTree.JCVariableDecl tree) {
                if (tree.sym != null && tree.sym.owner != null && tree.sym.owner.kind == com.sun.tools.javac.code.Kinds.Kind.MTH) {
                    if (tree.getStartPosition() <= cursor) {
                        localVars.add(tree.sym);
                    }
                }
                super.visitVarDef(tree);
            }
        }.scan(unit);

        for (Symbol.VarSymbol vs : localVars) {
            String name = vs.name.toString();
            if (matchesPrefix(name, prefixLower) && seen.add("var:" + name)) {
                items.add(new CompletionEntry(name, 6, simpleTypeName(vs.type), null, null, null));
            }
        }

        if (enclosingClass[0] != null && enclosingClass[0].sym != null) {
            Type clsType = enclosingClass[0].sym.type;
            if (clsType != null) {
                for (Symbol m : snap.types.membersClosure(clsType, false).getSymbols()) {
                    String name = m.name.toString();
                    if ("<init>".equals(name) || "<clinit>".equals(name) || !matchesPrefix(name, prefixLower)) continue;
                    if (m instanceof Symbol.MethodSymbol ms && seen.add("mth:" + name + ":" + ms.params().size())) {
                        items.add(new CompletionEntry(name, 2, formatMethodSignature(ms, snap.types), null, null, null));
                    } else if (m instanceof Symbol.VarSymbol vs && seen.add("fld:" + name)) {
                        items.add(new CompletionEntry(name, 5, simpleTypeName(vs.type), null, null, null));
                    }
                }
            }
        }
    }

    private List<Symbol.MethodSymbol> resolveCallOverloads(
            JCTree targetNode,
            String methodName,
            CompileSnapshot snap) {
        var out = new ArrayList<Symbol.MethodSymbol>();
        if (targetNode == null) return out;
        if (targetNode instanceof JCTree.JCMethodInvocation inv) {
            if (inv.meth instanceof JCTree.JCFieldAccess fa && fa.selected != null && fa.selected.type != null) {
                String name = fa.name.toString();
                for (Symbol m : snap.types.membersClosure(fa.selected.type, false).getSymbolsByName(fa.name)) {
                    if (m instanceof Symbol.MethodSymbol ms) out.add(ms);
                }
                if (!out.isEmpty()) return out;
            }
            Symbol sym = TreeInfo.symbol(inv.meth);
            if (sym instanceof Symbol.MethodSymbol ms) {
                if (ms.owner instanceof Symbol.ClassSymbol cs && cs.type != null) {
                    for (Symbol m : snap.types.membersClosure(cs.type, false).getSymbolsByName(ms.name)) {
                        if (m instanceof Symbol.MethodSymbol cand) out.add(cand);
                    }
                }
                if (out.isEmpty()) out.add(ms);
            }
        } else if (targetNode instanceof JCTree.JCNewClass nc && nc.clazz != null && nc.clazz.type != null) {
            if (nc.clazz.type.tsym instanceof Symbol.ClassSymbol cs) {
                for (Symbol m : cs.members().getSymbols()) {
                    if (m instanceof Symbol.MethodSymbol ms && ms.isConstructor() && (ms.flags() & Flags.PUBLIC) != 0) {
                        out.add(ms);
                    }
                }
            }
        }
        return out;
    }

    private CallContext findEnclosingCall(JCTree.JCCompilationUnit unit, String text, int cursor) {
        final JCTree[] best = new JCTree[1];
        final int[] bestSpan = { Integer.MAX_VALUE };

        new TreeScanner() {
            @Override
            public void visitApply(JCTree.JCMethodInvocation tree) {
                checkSpan(tree);
                super.visitApply(tree);
            }

            @Override
            public void visitNewClass(JCTree.JCNewClass tree) {
                checkSpan(tree);
                super.visitNewClass(tree);
            }

            private void checkSpan(JCTree t) {
                int s = t.getStartPosition();
                int e = t.getEndPosition(unit.endPositions);
                if (s >= 0 && e >= cursor && s <= cursor && (e - s) < bestSpan[0]) {
                    best[0] = t;
                    bestSpan[0] = e - s;
                }
            }
        }.scan(unit);

        if (best[0] == null) {
            // Fallback lexical open paren search before cursor
            return null;
        }
        int start = Math.max(0, best[0].getStartPosition());
        int openParen = text.indexOf('(', start);
        if (openParen < 0 || openParen >= cursor) return null;
        int commas = countTopLevelCommas(text, openParen + 1, cursor);
        String name = best[0] instanceof JCTree.JCMethodInvocation inv
                ? inv.meth.toString()
                : "";
        return new CallContext(best[0], name, commas);
    }

    private static int countTopLevelCommas(String text, int start, int end) {
        int depthParen = 0;
        int depthBracket = 0;
        int depthBrace = 0;
        boolean inStr = false;
        boolean inChar = false;
        int commas = 0;
        for (int i = start; i < end && i < text.length(); i++) {
            char c = text.charAt(i);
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
            if (c == '"') inStr = true;
            else if (c == '\'') inChar = true;
            else if (c == '(') depthParen++;
            else if (c == ')') depthParen = Math.max(0, depthParen - 1);
            else if (c == '[') depthBracket++;
            else if (c == ']') depthBracket = Math.max(0, depthBracket - 1);
            else if (c == '{') depthBrace++;
            else if (c == '}') depthBrace = Math.max(0, depthBrace - 1);
            else if (c == ',' && depthParen == 0 && depthBracket == 0 && depthBrace == 0) commas++;
        }
        return commas;
    }

    private Symbol symbolAtOffset(JCTree.JCCompilationUnit unit, int offset) {
        JCTree node = findDeepestNode(unit, offset);
        if (node == null) return null;
        Symbol sym = TreeInfo.symbol(node);
        if (sym != null) return sym;
        if (node instanceof JCTree.JCClassDecl c) return c.sym;
        if (node instanceof JCTree.JCMethodDecl m) return m.sym;
        if (node instanceof JCTree.JCVariableDecl v) return v.sym;
        return null;
    }

    private JCTree findDeepestNode(JCTree.JCCompilationUnit unit, int offset) {
        final JCTree[] best = new JCTree[1];
        final int[] bestSize = { Integer.MAX_VALUE };

        new TreeScanner() {
            @Override
            public void scan(JCTree tree) {
                if (tree == null) return;
                if (!(tree instanceof JCTree.JCCompilationUnit)) {
                    int s = tree.getStartPosition();
                    int e = tree.getEndPosition(unit.endPositions);
                    if (s >= 0 && e >= s && offset >= s && offset <= e) {
                        int size = e - s;
                        if (size <= bestSize[0]) {
                            best[0] = tree;
                            bestSize[0] = size;
                        }
                    }
                }
                super.scan(tree);
            }
        }.scan(unit);
        return best[0];
    }

    private DeclHit findDeclaration(Symbol target, CompileSnapshot snap) {
        for (var entry : snap.unitsByPath.entrySet()) {
            String path = entry.getKey();
            JCTree.JCCompilationUnit unit = entry.getValue();
            final DeclHit[] hit = new DeclHit[1];
            new TreeScanner() {
                @Override
                public void visitClassDef(JCTree.JCClassDecl tree) {
                    if (hit[0] == null && sameSymbol(tree.sym, target)) {
                        hit[0] = new DeclHit(path, declNameRange(tree.getStartPosition(), tree.name.toString(), unit));
                    }
                    super.visitClassDef(tree);
                }

                @Override
                public void visitMethodDef(JCTree.JCMethodDecl tree) {
                    if (hit[0] == null && sameSymbol(tree.sym, target)) {
                        String name = tree.name.toString();
                        if ("<init>".equals(name) && tree.sym != null && tree.sym.owner != null) {
                            name = tree.sym.owner.name.toString();
                        }
                        hit[0] = new DeclHit(path, declNameRange(tree.getStartPosition(), name, unit));
                    }
                    super.visitMethodDef(tree);
                }

                @Override
                public void visitVarDef(JCTree.JCVariableDecl tree) {
                    if (hit[0] == null && sameSymbol(tree.sym, target)) {
                        hit[0] = new DeclHit(path, declNameRange(tree.getStartPosition(), tree.name.toString(), unit));
                    }
                    super.visitVarDef(tree);
                }
            }.scan(unit);
            if (hit[0] != null) return hit[0];
        }
        return null;
    }

    private boolean sameSymbol(Symbol a, Symbol b) {
        if (a == null || b == null) return false;
        if (a == b) return true;
        if (a.kind != b.kind) return false;
        if (!a.name.toString().equals(b.name.toString())) return false;
        String oa = a.owner != null ? a.owner.getQualifiedName().toString() : "";
        String ob = b.owner != null ? b.owner.getQualifiedName().toString() : "";
        return oa.equals(ob);
    }

    private SymNode toDocumentSymbol(JCTree def, JCTree.JCCompilationUnit unit) {
        if (def instanceof JCTree.JCClassDecl cls) {
            int kind = cls.sym != null ? switch (cls.sym.getKind()) {
                case INTERFACE, ANNOTATION_TYPE -> 11;
                case ENUM -> 10;
                default -> 5;
            } : 5;
            int[] full = nodeRange(cls, unit);
            int[] sel = declNameRange(cls.getStartPosition(), cls.name.toString(), unit);
            var children = new ArrayList<SymNode>();
            for (JCTree member : cls.defs) {
                SymNode child = toDocumentSymbol(member, unit);
                if (child != null) children.add(child);
            }
            return new SymNode(cls.name.toString(), "", kind, full, sel, children);
        }
        if (def instanceof JCTree.JCMethodDecl m) {
            boolean isCtor = "<init>".equals(m.name.toString());
            String displayName = isCtor && m.sym != null && m.sym.owner != null
                    ? m.sym.owner.name.toString()
                    : m.name.toString();
            int[] full = nodeRange(m, unit);
            int[] sel = declNameRange(m.getStartPosition(), displayName, unit);
            String detail = m.sym != null ? formatMethodSignature(m.sym, null) : displayName + "()";
            return new SymNode(displayName, detail, isCtor ? 9 : 6, full, sel, List.of());
        }
        if (def instanceof JCTree.JCVariableDecl v) {
            int[] full = nodeRange(v, unit);
            int[] sel = declNameRange(v.getStartPosition(), v.name.toString(), unit);
            String typeLabel = v.sym != null ? simpleTypeName(v.sym.type) : "";
            return new SymNode(v.name.toString(), typeLabel, 8, full, sel, List.of());
        }
        return null;
    }

    private static void appendSymNode(StringBuilder sb, SymNode node) {
        sb.append("{\"name\":").append(JsonUtil.quote(node.name))
                .append(",\"detail\":").append(JsonUtil.quote(node.detail))
                .append(",\"kind\":").append(node.kind)
                .append(",\"range\":").append(JsonUtil.rangeJson(node.range[0], node.range[1], node.range[2], node.range[3]))
                .append(",\"selectionRange\":").append(JsonUtil.rangeJson(node.selectionRange[0], node.selectionRange[1], node.selectionRange[2], node.selectionRange[3]))
                .append(",\"children\":[");
        for (int i = 0; i < node.children.size(); i++) {
            if (i > 0) sb.append(',');
            appendSymNode(sb, node.children.get(i));
        }
        sb.append("]}");
    }

    private static String formatHoverSymbol(JCTree node, Symbol sym, Types types) {
        if (sym instanceof Symbol.MethodSymbol ms) {
            String owner = ms.owner != null ? ms.owner.getQualifiedName().toString() : "";
            return (owner.isEmpty() ? "" : owner + ".") + formatMethodSignature(ms, types);
        }
        if (sym instanceof Symbol.VarSymbol vs) {
            return simpleTypeName(vs.type) + " " + vs.name.toString();
        }
        if (sym instanceof Symbol.ClassSymbol cs) {
            String kw = cs.getKind() == ElementKind.INTERFACE ? "interface"
                    : cs.getKind() == ElementKind.ENUM ? "enum" : "class";
            return kw + " " + cs.getQualifiedName().toString();
        }
        if (node.type != null && node.type.getTag() != TypeTag.NONE && node.type.getTag() != TypeTag.ERROR) {
            return simpleTypeName(node.type);
        }
        return null;
    }

    private static String formatMethodSignature(Symbol.MethodSymbol ms, Types types) {
        var params = ms.params();
        var pb = new StringBuilder();
        for (int i = 0; i < params.size(); i++) {
            if (i > 0) pb.append(", ");
            Symbol.VarSymbol p = params.get(i);
            pb.append(simpleTypeName(p.type)).append(' ').append(p.name.toString());
        }
        if (ms.isConstructor()) {
            String clsName = ms.owner != null ? ms.owner.name.toString() : "<init>";
            return clsName + "(" + pb + ")";
        }
        String ret = ms.getReturnType() != null ? simpleTypeName(ms.getReturnType()) : "void";
        return ret + " " + ms.name.toString() + "(" + pb + ")";
    }

    private static String simpleTypeName(Type type) {
        if (type == null) return "Object";
        String raw = type.toString();
        // Compact java.lang. prefixes cleanly in UI display
        return raw.replace("java.lang.", "");
    }

    private static int kindForClass(Symbol.ClassSymbol cls) {
        if (cls.getKind() == ElementKind.INTERFACE || cls.getKind() == ElementKind.ANNOTATION_TYPE) return 8;
        if (cls.getKind() == ElementKind.ENUM) return 13;
        return 7;
    }

    private static boolean matchesPrefix(String candidate, String prefixLower) {
        if (prefixLower.isEmpty()) return true;
        return candidate.toLowerCase(Locale.ROOT).startsWith(prefixLower)
                || candidate.toLowerCase(Locale.ROOT).contains(prefixLower);
    }

    private static boolean isJavaIdentPart(char c) {
        return Character.isJavaIdentifierPart(c);
    }

    private static int offsetAt(String text, int targetLine, int targetChar) {
        int line = 0;
        int offset = 0;
        while (line < targetLine && offset < text.length()) {
            int nl = text.indexOf('\n', offset);
            if (nl < 0) return text.length();
            offset = nl + 1;
            line++;
        }
        return Math.min(text.length(), offset + Math.max(0, targetChar));
    }

    private static boolean covers(JCTree tree, JCTree.JCCompilationUnit unit, int offset) {
        int s = tree.getStartPosition();
        int e = tree.getEndPosition(unit.endPositions);
        return s >= 0 && e >= s && offset >= s && offset <= e;
    }

    private static int[] nodeRange(JCTree tree, JCTree.JCCompilationUnit unit) {
        LineMap lm = unit.lineMap;
        int s = Math.max(0, tree.getStartPosition());
        int e = Math.max(s + 1, tree.getEndPosition(unit.endPositions));
        if (lm == null) return new int[] { 0, 0, 0, 1 };
        int sl = (int) Math.max(0, lm.getLineNumber(s) - 1);
        int sc = (int) Math.max(0, lm.getColumnNumber(s) - 1);
        int el = (int) Math.max(sl, lm.getLineNumber(e) - 1);
        int ec = (int) Math.max(el == sl ? sc + 1 : 0, lm.getColumnNumber(e) - 1);
        return new int[] { sl, sc, el, ec };
    }

    private static int[] declNameRange(int pos, String name, JCTree.JCCompilationUnit unit) {
        LineMap lm = unit.lineMap;
        int s = Math.max(0, pos);
        if (lm == null) return new int[] { 0, 0, 0, Math.max(1, name.length()) };
        int sl = (int) Math.max(0, lm.getLineNumber(s) - 1);
        int sc = (int) Math.max(0, lm.getColumnNumber(s) - 1);
        return new int[] { sl, sc, sl, sc + Math.max(1, name.length()) };
    }

    private static int[] selectMemberRange(JCTree.JCFieldAccess fa, JCTree.JCCompilationUnit unit) {
        int[] full = nodeRange(fa, unit);
        String name = fa.name.toString();
        int startChar = Math.max(0, full[3] - name.length());
        return new int[] { full[2], startChar, full[2], full[3] };
    }

    private static String extractSymbolFromDiag(String msg, String text, Object rangeObj) {
        if (rangeObj instanceof Map<?, ?> r
                && r.get("start") instanceof Map<?, ?> st
                && r.get("end") instanceof Map<?, ?> en) {
            String extracted = extractSymbolFromMessageOrSlice(
                    msg,
                    text,
                    num(st.get("line"), 0),
                    num(st.get("character"), 0),
                    num(en.get("line"), 0),
                    num(en.get("character"), 0));
            if (!extracted.isEmpty()) return extracted;
        }
        var m = UNRESOLVED_MSG_RE.matcher(msg);
        return m.find() ? m.group(1) : "";
    }

    private static String extractSymbolFromMessageOrSlice(
            String msg,
            String text,
            int sLine,
            int sChar,
            int eLine,
            int eChar) {
        var m = UNRESOLVED_MSG_RE.matcher(msg);
        if (m.find()) return m.group(1);
        int start = offsetAt(text, sLine, sChar);
        int end = offsetAt(text, eLine, eChar);
        if (start >= 0 && end > start && end <= text.length()) {
            String slice = text.substring(start, end).trim();
            if (slice.matches("[A-Za-z_$][A-Za-z0-9_$]*")) return slice;
        }
        return "";
    }

    public static String normalizeRelPath(String rawPath) {
        if (rawPath == null) return "";
        String p = rawPath.replace('\\', '/').trim();
        while (p.startsWith("./")) p = p.substring(2);
        while (p.startsWith("/")) p = p.substring(1);
        return p;
    }

    public static String fileUriForPath(String relPath) {
        String norm = normalizeRelPath(relPath);
        return norm.isEmpty() ? "file:///files/project/Solution.java" : "file:///files/project/" + norm;
    }

    private static String str(Object o) {
        return o instanceof String s ? s : "";
    }

    private static int num(Object o, int fallback) {
        return o instanceof Number n ? n.intValue() : fallback;
    }

    private record IndexEntry(String label, String fqn, int kind) {
    }

    private record DiagInfo(
            int startLine,
            int startChar,
            int endLine,
            int endChar,
            int severity,
            String code,
            String message) {
    }

    private record DeclHit(String relPath, int[] range) {
    }

    private record CallContext(JCTree targetNode, String methodName, int activeParam) {
    }

    private record SymNode(
            String name,
            String detail,
            int kind,
            int[] range,
            int[] selectionRange,
            List<SymNode> children) {
    }

    private static final class CompileSnapshot {
        long version = -1;
        final Map<String, JCTree.JCCompilationUnit> unitsByPath;
        final Map<String, List<DiagInfo>> diagsByPath;
        final Types types;

        CompileSnapshot(
                Map<String, JCTree.JCCompilationUnit> unitsByPath,
                Map<String, List<DiagInfo>> diagsByPath,
                Types types) {
            this.unitsByPath = unitsByPath;
            this.diagsByPath = diagsByPath;
            this.types = types;
        }
    }

    private record CompletionEntry(
            String label,
            int kind,
            String detail,
            String documentation,
            String className,
            String memberName) {
    }
}
