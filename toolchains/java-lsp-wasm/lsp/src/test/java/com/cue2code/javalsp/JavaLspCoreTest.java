package com.cue2code.javalsp;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Map;

/** Host JVM verification suite for JavaLspCore against JDK 25 stubs. */
public final class JavaLspCoreTest {
    public static void main(String[] args) throws Exception {
        byte[] sdkBytes = Files.readAllBytes(Path.of(args[0]));
        String indexJson = Files.readString(Path.of(args[1]));

        var lsp = new JavaLspCore();
        lsp.setSdk(sdkBytes);
        lsp.setClassIndexJson(indexJson);

        // 1. Diagnostics + unresolved symbol quickfix
        String src1 = String.join("\n",
                "class Solution {",
                "    public int solve(List<String> items) {",
                "        int x = \"wrong\";",
                "        return items.size();",
                "    }",
                "}");
        lsp.setFile("Solution.java", src1);
        String diags1 = lsp.diagnosticsJson("Solution.java");
        assertTrue(diags1.contains("cant.resolve"), "Expected cant.resolve diagnostic: " + diags1);
        assertTrue(diags1.contains("incompatible types"), "Expected incompatible types diagnostic: " + diags1);

        String actions = lsp.codeActionsJson("Solution.java", 1, 21, 1, 25, diags1);
        assertTrue(actions.contains("Import 'java.util.List'"), "Expected Import 'java.util.List' action: " + actions);

        // 2. Dot completion on imported List<String> and static Arrays.
        String src2 = String.join("\n",
                "import java.util.*;",
                "class Solution {",
                "    public void demo(List<String> items) {",
                "        items.",
                "    }",
                "}");
        lsp.setFile("Solution.java", src2);
        String compDot = lsp.completionJson("Solution.java", 3, 14);
        assertTrue(compDot.contains("\"label\":\"size\""), "Expected List.size completion: " + compDot);
        assertTrue(compDot.contains("\"label\":\"stream\""), "Expected Collection.stream completion: " + compDot);

        String srcStatic = String.join("\n",
                "import java.util.Arrays;",
                "class Solution {",
                "    void demo(int[] a) { Arrays.so }",
                "}");
        lsp.setFile("Solution.java", srcStatic);
        String compStatic = lsp.completionJson("Solution.java", 2, 34);
        assertTrue(compStatic.contains("\"label\":\"sort\""), "Expected Arrays.sort completion: " + compStatic);

        // 3. Unimported class completion (`import ArrayL` / PriorityQueue detail)
        String srcUnimp = "class Solution { void completion() { PriorityQu } }";
        lsp.setFile("Solution.java", srcUnimp);
        String compType = lsp.completionJson("Solution.java", 0, 47);
        assertTrue(compType.contains("java.util.PriorityQueue"), "Expected java.util.PriorityQueue class item: " + compType);

        // 4. Multi-file workspace definition, references, hover, signatureHelp, symbols, format
        lsp.clearFiles();
        lsp.setFile("src/utils/Adder.java", "package utils;\npublic class Adder { public static int add(int a, int b) { return a + b; } }\n");
        lsp.setFile("src/Main.java", "import utils.Adder;\npublic class Main {\npublic static void main(String[] args) {\nint ans = Adder.add(1, 2);\n}\n}");

        String multiDiags = lsp.diagnosticsJson("src/Main.java");
        assertTrue(multiDiags.equals("[]"), "Expected clean multi-file build, got: " + multiDiags);

        String hover = lsp.hoverJson("src/Main.java", 3, 17);
        assertTrue(hover.contains("add(int a, int b)"), "Expected hover signature, got: " + hover);

        String sig = lsp.signatureHelpJson("src/Main.java", 3, 21);
        assertTrue(sig.contains("int add(int a, int b)"), "Expected signature help, got: " + sig);

        String def = lsp.definitionJson("src/Main.java", 3, 17);
        assertTrue(def.contains("src/utils/Adder.java"), "Expected cross-file definition URI, got: " + def);

        String refs = lsp.referencesJson("src/Main.java", 3, 17, true);
        assertTrue(refs.contains("src/utils/Adder.java") && refs.contains("src/Main.java"),
                "Expected declaration + usage refs, got: " + refs);

        String syms = lsp.documentSymbolsJson("src/Main.java");
        assertTrue(syms.contains("\"name\":\"Main\"") && syms.contains("\"name\":\"main\""),
                "Expected DocumentSymbols, got: " + syms);

        String fmt = lsp.formatJson("src/Main.java", 4, true);
        assertTrue(fmt.contains("    public static void main"), "Expected formatted indentation: " + fmt);

        // 5. LeetCode JDK 25 valid collection features -> 0 diagnostics
        lsp.clearFiles();
        lsp.setFile("Solution.java", String.join("\n",
                "import java.util.*;",
                "import java.math.BigInteger;",
                "class Solution {",
                "    public int test(int[] nums) {",
                "        var pq = new PriorityQueue<Integer>();",
                "        pq.offer(nums.length);",
                "        return BigInteger.valueOf(pq.poll()).intValue();",
                "    }",
                "}"));
        String lcDiags = lsp.diagnosticsJson("Solution.java");
        assertTrue(lcDiags.equals("[]"), "Expected clean LeetCode compile, got: " + lcDiags);

        System.out.println("PASS: JavaLspCoreTest all parity assertions passed!");
    }

    private static void assertTrue(boolean cond, String msg) {
        if (!cond) throw new AssertionError(msg);
    }
}
