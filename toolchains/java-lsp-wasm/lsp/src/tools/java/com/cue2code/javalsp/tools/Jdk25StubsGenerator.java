package com.cue2code.javalsp.tools;

import java.io.IOException;
import java.lang.module.ModuleFinder;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.FileSystems;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.stream.Collectors;
import org.objectweb.asm.ClassReader;
import org.objectweb.asm.ClassVisitor;
import org.objectweb.asm.ClassWriter;
import org.objectweb.asm.MethodVisitor;
import org.objectweb.asm.Opcodes;
import org.teavm.javac.ArchiveBuilder;

/**
 * Builds stripped OpenJDK 25 java.base API stubs (jdk25-api-stubs.bin)
 * and the exported class index (jdk25-class-index.json) directly from jrt:/modules/java.base.
 */
public final class Jdk25StubsGenerator {
    public static void main(String[] args) throws IOException {
        if (args.length < 2) {
            throw new IllegalArgumentException("Usage: Jdk25StubsGenerator <stubs-out.bin> <class-index-out.json>");
        }
        var outStubs = Path.of(args[0]);
        var outIndex = Path.of(args[1]);
        Files.createDirectories(outStubs.getParent());
        Files.createDirectories(outIndex.getParent());

        var javaBaseDesc = ModuleFinder.ofSystem()
                .find("java.base")
                .orElseThrow(() -> new IllegalStateException("java.base module not found"))
                .descriptor();

        Set<String> exportedPackages = javaBaseDesc.exports().stream()
                .filter(e -> !e.isQualified() && (e.source().startsWith("java.") || e.source().startsWith("javax.")))
                .map(e -> e.source())
                .collect(Collectors.toSet());

        var jrt = FileSystems.getFileSystem(URI.create("jrt:/"));
        var baseRoot = jrt.getPath("/modules/java.base");

        var bySimple = new TreeMap<String, List<IndexEntry>>();
        int classCount = 0;

        try (var walk = Files.walk(baseRoot);
             var archive = new ArchiveBuilder(Files.newOutputStream(outStubs))) {
            List<Path> files = walk
                    .filter(Files::isRegularFile)
                    .sorted(Comparator.comparing(Path::toString))
                    .toList();

            for (Path file : files) {
                var rel = baseRoot.relativize(file).toString().replace('\\', '/');
                if (!rel.endsWith(".class")) {
                    continue;
                }
                byte[] raw = Files.readAllBytes(file);
                if (rel.equals("module-info.class")) {
                    archive.append(rel, raw);
                    continue;
                }

                // Strip method bodies and debug tables while keeping full API signatures & generic attributes.
                var reader = new ClassReader(raw);
                var writer = new ClassWriter(0);
                final int[] accessHolder = new int[1];
                reader.accept(new ClassVisitor(Opcodes.ASM9, writer) {
                    @Override
                    public void visit(int version, int access, String name, String signature, String superName, String[] interfaces) {
                        accessHolder[0] = access;
                        super.visit(version, access, name, signature, superName, interfaces);
                    }

                    @Override
                    public MethodVisitor visitMethod(int access, String name, String descriptor, String signature, String[] exceptions) {
                        return super.visitMethod(access, name, descriptor, signature, exceptions);
                    }
                }, ClassReader.SKIP_CODE | ClassReader.SKIP_DEBUG | ClassReader.SKIP_FRAMES);

                archive.append(rel, writer.toByteArray());
                classCount++;

                // Record public top-level classes in exported java.* / javax.* packages.
                if (!rel.contains("$") && !rel.endsWith("/package-info.class")) {
                    int slash = rel.lastIndexOf('/');
                    if (slash > 0) {
                        String pkg = rel.substring(0, slash).replace('/', '.');
                        if (exportedPackages.contains(pkg) && (accessHolder[0] & Opcodes.ACC_PUBLIC) != 0) {
                            String simple = rel.substring(slash + 1, rel.length() - ".class".length());
                            String fqn = pkg + "." + simple;
                            int lspKind = (accessHolder[0] & Opcodes.ACC_INTERFACE) != 0
                                    ? 8
                                    : (accessHolder[0] & Opcodes.ACC_ENUM) != 0 ? 13 : 7;
                            bySimple.computeIfAbsent(simple, k -> new ArrayList<>())
                                    .add(new IndexEntry(simple, fqn, lspKind));
                        }
                    }
                }
            }
        }

        // Write compact JSON index sorted by simple name -> priority order (java.util.* first).
        var priorityOrder = Map.of(
                "java.util", 0,
                "java.lang", 1,
                "java.io", 2,
                "java.nio.file", 3,
                "java.math", 4,
                "java.util.stream", 5,
                "java.util.function", 6,
                "java.util.concurrent", 7,
                "java.time", 8
        );

        var flatEntries = new ArrayList<IndexEntry>();
        var json = new StringBuilder();
        json.append("{\"bySimple\":{");
        boolean firstKey = true;
        for (var entry : bySimple.entrySet()) {
            entry.getValue().sort(Comparator
                    .comparingInt((IndexEntry e) -> {
                        String pkg = e.fqn.substring(0, e.fqn.lastIndexOf('.'));
                        return priorityOrder.getOrDefault(pkg, 99);
                    })
                    .thenComparing(e -> e.fqn));
            if (!firstKey) json.append(',');
            firstKey = false;
            json.append(quote(entry.getKey())).append(":[");
            for (int i = 0; i < entry.getValue().size(); i++) {
                if (i > 0) json.append(',');
                json.append(quote(entry.getValue().get(i).fqn));
                flatEntries.add(entry.getValue().get(i));
            }
            json.append(']');
        }
        json.append("},\"entries\":[");
        for (int i = 0; i < flatEntries.size(); i++) {
            if (i > 0) json.append(',');
            var e = flatEntries.get(i);
            json.append("{\"label\":").append(quote(e.label))
                    .append(",\"fqn\":").append(quote(e.fqn))
                    .append(",\"kind\":").append(e.kind).append('}');
        }
        json.append("]}");

        Files.writeString(outIndex, json.toString(), StandardCharsets.UTF_8);
        System.out.println("Generated JDK 25 stubs: " + classCount + " classes (" + Files.size(outStubs) + " bytes), "
                + flatEntries.size() + " exported types (" + Files.size(outIndex) + " bytes)");
    }

    private static String quote(String s) {
        return "\"" + s.replace("\\", "\\\\").replace("\"", "\\\"") + "\"";
    }

    private record IndexEntry(String label, String fqn, int kind) {
    }
}
