using System.Runtime.InteropServices.JavaScript;
using System.Threading.Tasks;

namespace Cue2Code.DotNetWasm;

public partial class DotNetWasmExports
{
    private static readonly CSharpEngineCore Engine = new();

    [JSExport]
    public static void InitRefs(byte[] bclRefsZipBytes) =>
        Engine.InitRefsFromZip(bclRefsZipBytes);

    [JSExport]
    public static void SetFile(string path, string content) =>
        Engine.SetFile(path, content);

    [JSExport]
    public static void DeleteFile(string path) =>
        Engine.DeleteFile(path);

    [JSExport]
    public static void ClearFiles() =>
        Engine.ClearFiles();

    [JSExport]
    public static string DiagnosticsJson(string path) =>
        Engine.DiagnosticsJson(path);

    [JSExport]
    public static string CompletionJson(string path, int line, int character) =>
        Engine.CompletionJson(path, line, character);

    [JSExport]
    public static string HoverJson(string path, int line, int character) =>
        Engine.HoverJson(path, line, character);

    [JSExport]
    public static string SignatureHelpJson(string path, int line, int character) =>
        Engine.SignatureHelpJson(path, line, character);

    [JSExport]
    public static string DefinitionJson(string path, int line, int character) =>
        Engine.DefinitionJson(path, line, character);

    [JSExport]
    public static string ReferencesJson(string path, int line, int character, bool includeDeclaration) =>
        Engine.ReferencesJson(path, line, character, includeDeclaration);

    [JSExport]
    public static string DocumentSymbolsJson(string path) =>
        Engine.DocumentSymbolsJson(path);

    [JSExport]
    public static string CodeActionsJson(
        string path,
        int startLine,
        int startChar,
        int endLine,
        int endChar,
        string diagnosticsJson) =>
        Engine.CodeActionsJson(path, startLine, startChar, endLine, endChar, diagnosticsJson);

    [JSExport]
    public static string FormatJson(string path, int tabSize, bool insertSpaces) =>
        Engine.FormatJson(path, tabSize, insertSpaces);

    [JSExport]
    public static Task<string> RunJsonAsync(
        string filesJson,
        string entryPath,
        string argsJson,
        string stdinText,
        bool releaseOpt) =>
        Engine.RunJsonAsync(filesJson, entryPath, argsJson, stdinText, releaseOpt);
}
