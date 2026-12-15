using System;
using System.Collections.Immutable;
using System.IO;
using System.Linq;
using System.Text.Json;
using System.Threading.Tasks;
using Cue2Code.DotNetWasm;
using Microsoft.CodeAnalysis;

static void Assert(bool cond, string msg)
{
    if (!cond) throw new Exception($"Assertion failed: {msg}");
}

static ImmutableArray<MetadataReference> LoadHostBclRefs()
{
    var tpa = (AppContext.GetData("TRUSTED_PLATFORM_ASSEMBLIES") as string) ?? "";
    var list = ImmutableArray.CreateBuilder<MetadataReference>();
    foreach (var path in tpa.Split(Path.PathSeparator, StringSplitOptions.RemoveEmptyEntries))
    {
        var name = Path.GetFileName(path);
        if (name.StartsWith("System.", StringComparison.OrdinalIgnoreCase) ||
            name.Equals("netstandard.dll", StringComparison.OrdinalIgnoreCase) ||
            name.Equals("mscorlib.dll", StringComparison.OrdinalIgnoreCase))
        {
            list.Add(MetadataReference.CreateFromFile(path));
        }
    }
    return list.ToImmutable();
}

var engine = new CSharpEngineCore();
engine.InitRefsFromReferences(LoadHostBclRefs());
Assert(engine.ReferenceCount > 10, $"Expected BCL refs loaded, got {engine.ReferenceCount}");

// 1. LeetCode Solution.cs (no Main) produces 0 diagnostics on valid C# 14 code
const string leetCodeValid = """
public class Solution {
    public int[] TwoSum(int[] nums, int target) {
        var seen = new Dictionary<int, int>();
        for (int i = 0; i < nums.Length; i++) {
            int need = target - nums[i];
            if (seen.TryGetValue(need, out int j)) {
                return [j, i];
            }
            seen[nums[i]] = i;
        }
        return [];
    }
}
""";
engine.SetFile("Solution.cs", leetCodeValid);
var validDiags = JsonDocument.Parse(engine.DiagnosticsJson("Solution.cs")).RootElement;
Assert(validDiags.GetArrayLength() == 0, $"Expected 0 diagnostics on valid Solution.cs, got: {validDiags}");

// 2. Type error catches CS0029
engine.SetFile("Solution.cs", "public class Solution { public int Foo() { int x = \"bad\"; return x; } }");
var errDiags = JsonDocument.Parse(engine.DiagnosticsJson("Solution.cs")).RootElement;
Assert(errDiags.GetArrayLength() > 0 && errDiags[0].GetProperty("code").GetString() == "CS0029", $"Expected CS0029, got: {errDiags}");

// 3. Completion (dot member access + LINQ), Hover, SignatureHelp, DocumentSymbols, Definition, References, CodeActions
const string compSample = """
public class CompTest {
    public void Demo() {
        var nums = new List<int> { 1, 2, 3 };
        nums.
    }
}
""";
engine.SetFile("Solution.cs", compSample);
var comp = JsonDocument.Parse(engine.CompletionJson("Solution.cs", 3, 13)).RootElement;
var labels = comp.GetProperty("items").EnumerateArray().Select(i => i.GetProperty("label").GetString()).ToHashSet();
Assert(labels.Contains("Add") && labels.Contains("Where") && labels.Contains("Select"), $"Expected List + LINQ completions, got: {string.Join(", ", labels.Take(20))}");

const string lspSample = """
public class Greeter {
    public string Prefix { get; set; } = "Hi";
    public int Add(int a, int b) => a + b;
    public void Demo() {
        var nums = new List<int> { 1, 2, 3 };
        Add(1, 2);
        Regex r;
    }
}
""";
engine.SetFile("Solution.cs", lspSample);

var hover = JsonDocument.Parse(engine.HoverJson("Solution.cs", 5, 9)).RootElement;
Assert(hover.ValueKind == JsonValueKind.Object && hover.GetProperty("contents")[0].GetProperty("value").GetString()!.Contains("Add("), $"Expected hover for Add, got: {hover}");

var sigHelp = JsonDocument.Parse(engine.SignatureHelpJson("Solution.cs", 5, 15)).RootElement;
Assert(sigHelp.ValueKind == JsonValueKind.Object && sigHelp.GetProperty("signatures").GetArrayLength() > 0 && sigHelp.GetProperty("activeParameter").GetInt32() == 1, $"Expected signature help with activeParameter=1, got: {sigHelp}");

var syms = JsonDocument.Parse(engine.DocumentSymbolsJson("Solution.cs")).RootElement;
Assert(syms.GetArrayLength() == 1 && syms[0].GetProperty("name").GetString() == "Greeter", $"Expected Greeter symbol, got: {syms}");

var defs = JsonDocument.Parse(engine.DefinitionJson("Solution.cs", 5, 9)).RootElement;
Assert(defs.GetArrayLength() == 1 && defs[0].GetProperty("range").GetProperty("start").GetProperty("line").GetInt32() == 2, $"Expected definition line 2, got: {defs}");

var refs = JsonDocument.Parse(engine.ReferencesJson("Solution.cs", 2, 16, true)).RootElement;
Assert(refs.GetArrayLength() >= 2, $"Expected >=2 references for Add, got: {refs}");

var actions = JsonDocument.Parse(engine.CodeActionsJson("Solution.cs", 6, 8, 6, 13, "[{\"message\":\"The type or namespace name 'Regex' could not be found\"}]")).RootElement;
Assert(actions.GetArrayLength() >= 1 && actions[0].GetProperty("title").GetString() == "using System.Text.RegularExpressions;", $"Expected Regex using quickfix, got: {actions}");

// 4. Execute C# 14 `field` keyword, multi-file, stdin, CLI args, input.txt, PriorityQueue, BigInteger, async Task Main, ignoring second entry file
var runFiles = JsonSerializer.Serialize(new
{
    __entry = 0,
    __unused = ""
});
var filesJson = """
{
  "Program.cs": "using System;\nusing System.IO;\nusing System.Numerics;\nvar b = new Box { Value = 21 };\nvar pq = new PriorityQueue<string, int>();\npq.Enqueue(\"ok\", 1);\nvar big = BigInteger.Parse(\"1000000000000\");\nvar fileTxt = File.ReadAllText(\"input.txt\").Trim();\nvar stdinTxt = Console.In.ReadToEnd().Trim();\nConsole.WriteLine($\"{b.Value}|{pq.Dequeue()}|{big + Helper.Offset()}|{fileTxt}|{stdinTxt}|{string.Join(',', args)}\");\nawait Task.Yield();\nclass Box { public int Value { get => field; set => field = value * 2; } }",
  "Helper.cs": "public static class Helper { public static long Offset() => 7; }",
  "OtherEntry.cs": "Console.WriteLine(\"SHOULD NOT CONFLICT\");",
  "input.txt": "file-data\n"
}
""";
var runResJson = await engine.RunJsonAsync(filesJson, "Program.cs", "[\"a\",\"b\"]", "stdin-data\n", true);
var runRes = JsonDocument.Parse(runResJson).RootElement;
Assert(runRes.GetProperty("ok").GetBoolean(), $"Expected RunJsonAsync ok=true, got: {runResJson}");
Assert(runRes.GetProperty("stdout").GetString()!.Trim() == "42|ok|1000000000007|file-data|stdin-data|a,b", $"Unexpected stdout: {runResJson}");

Console.WriteLine("PASS: C# 14 Roslyn CSharpEngineCore host suite passed!");
