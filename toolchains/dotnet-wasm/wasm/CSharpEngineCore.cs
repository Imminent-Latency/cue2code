using System;
using System.Collections.Generic;
using System.Collections.Immutable;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.Loader;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using System.Threading;
using System.Threading.Tasks;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Text;

namespace Cue2Code.DotNetWasm;

public sealed class CSharpEngineCore
{
    public const string GlobalUsingsPath = "<GlobalUsings>.g.cs";
    public const string DefaultUriPrefix = "file:///files/project/";

    private static readonly CSharpParseOptions ParseOptions =
        new(LanguageVersion.CSharp14);

    private static readonly SymbolDisplayFormat HoverDisplayFormat =
        new(
            globalNamespaceStyle: SymbolDisplayGlobalNamespaceStyle.Omitted,
            typeQualificationStyle: SymbolDisplayTypeQualificationStyle.NameAndContainingTypesAndNamespaces,
            genericsOptions: SymbolDisplayGenericsOptions.IncludeTypeParameters | SymbolDisplayGenericsOptions.IncludeVariance,
            memberOptions:
                SymbolDisplayMemberOptions.IncludeType |
                SymbolDisplayMemberOptions.IncludeModifiers |
                SymbolDisplayMemberOptions.IncludeParameters |
                SymbolDisplayMemberOptions.IncludeContainingType |
                SymbolDisplayMemberOptions.IncludeConstantValue,
            parameterOptions:
                SymbolDisplayParameterOptions.IncludeType |
                SymbolDisplayParameterOptions.IncludeName |
                SymbolDisplayParameterOptions.IncludeParamsRefOut |
                SymbolDisplayParameterOptions.IncludeOptionalBrackets |
                SymbolDisplayParameterOptions.IncludeDefaultValue,
            miscellaneousOptions:
                SymbolDisplayMiscellaneousOptions.UseSpecialTypes |
                SymbolDisplayMiscellaneousOptions.EscapeKeywordIdentifiers |
                SymbolDisplayMiscellaneousOptions.AllowDefaultLiteral);

    private static readonly SymbolDisplayFormat CompletionDetailFormat =
        new(
            globalNamespaceStyle: SymbolDisplayGlobalNamespaceStyle.Omitted,
            typeQualificationStyle: SymbolDisplayTypeQualificationStyle.NameOnly,
            genericsOptions: SymbolDisplayGenericsOptions.IncludeTypeParameters,
            memberOptions:
                SymbolDisplayMemberOptions.IncludeType |
                SymbolDisplayMemberOptions.IncludeParameters,
            parameterOptions:
                SymbolDisplayParameterOptions.IncludeType |
                SymbolDisplayParameterOptions.IncludeName |
                SymbolDisplayParameterOptions.IncludeParamsRefOut,
            miscellaneousOptions: SymbolDisplayMiscellaneousOptions.UseSpecialTypes);

    private static readonly SyntaxTree ImplicitUsingsTree = CSharpSyntaxTree.ParseText(
        """
        global using System;
        global using System.Collections.Generic;
        global using System.IO;
        global using System.Linq;
        global using System.Numerics;
        global using System.Text;
        global using System.Text.RegularExpressions;
        global using System.Threading;
        global using System.Threading.Tasks;
        """,
        ParseOptions,
        GlobalUsingsPath);

    private static readonly string[] CSharpKeywords =
    [
        "var", "int", "long", "double", "float", "decimal", "bool", "char", "string", "object", "void",
        "class", "struct", "record", "interface", "enum", "namespace", "using", "public", "private",
        "protected", "internal", "static", "readonly", "const", "virtual", "override", "abstract",
        "sealed", "async", "await", "return", "if", "else", "for", "foreach", "in", "while", "do",
        "switch", "case", "default", "break", "continue", "new", "null", "true", "false", "this",
        "base", "is", "as", "out", "ref", "params", "field", "when", "where", "yield", "throw",
        "try", "catch", "finally", "typeof", "nameof", "sizeof", "stackalloc", "Span", "ReadOnlySpan"
    ];

    private static readonly string[] QuickFixNamespaces =
    [
        "System",
        "System.Collections",
        "System.Collections.Generic",
        "System.Collections.Concurrent",
        "System.Collections.Immutable",
        "System.Diagnostics",
        "System.IO",
        "System.Linq",
        "System.Numerics",
        "System.Text",
        "System.Text.Json",
        "System.Text.RegularExpressions",
        "System.Threading",
        "System.Threading.Tasks",
    ];

    private readonly Dictionary<string, string> _files = new(StringComparer.Ordinal);
    private readonly Dictionary<string, SyntaxTree> _trees = new(StringComparer.Ordinal);
    private ImmutableArray<MetadataReference> _refs = ImmutableArray<MetadataReference>.Empty;
    private CSharpCompilation? _cachedCompilation;
    private readonly SemaphoreSlim _runGate = new(1, 1);

    public void InitRefsFromZip(byte[] zipBytes)
    {
        if (zipBytes is null || zipBytes.Length == 0)
            throw new ArgumentException("Empty BCL reference archive.", nameof(zipBytes));

        var list = ImmutableArray.CreateBuilder<MetadataReference>();
        using var ms = new MemoryStream(zipBytes, writable: false);
        using var archive = new ZipArchive(ms, ZipArchiveMode.Read, leaveOpen: false);
        foreach (var entry in archive.Entries)
        {
            if (!entry.FullName.EndsWith(".dll", StringComparison.OrdinalIgnoreCase))
                continue;
            using var entryStream = entry.Open();
            using var copy = new MemoryStream();
            entryStream.CopyTo(copy);
            var bytes = copy.ToArray();
            if (bytes.Length > 0)
            {
                list.Add(MetadataReference.CreateFromImage(bytes, filePath: entry.Name));
            }
        }
        _refs = list.ToImmutable();
        _cachedCompilation = null;
    }

    public void InitRefsFromReferences(ImmutableArray<MetadataReference> refs)
    {
        _refs = refs;
        _cachedCompilation = null;
    }

    public int ReferenceCount => _refs.Length;

    public static string NormalizeRelPath(string? raw)
    {
        if (string.IsNullOrWhiteSpace(raw)) return "Solution.cs";
        var cleaned = raw.Replace('\\', '/');
        if (cleaned.StartsWith(DefaultUriPrefix, StringComparison.Ordinal))
            cleaned = cleaned[DefaultUriPrefix.Length..];
        while (cleaned.StartsWith("./", StringComparison.Ordinal))
            cleaned = cleaned[2..];
        cleaned = cleaned.TrimStart('/');
        return string.IsNullOrEmpty(cleaned) ? "Solution.cs" : cleaned;
    }

    public void SetFile(string rawPath, string content)
    {
        var path = NormalizeRelPath(rawPath);
        content ??= string.Empty;
        if (_files.TryGetValue(path, out var existing) && existing == content)
            return;
        _files[path] = content;
        if (IsCSharpPath(path))
        {
            _trees[path] = CSharpSyntaxTree.ParseText(content, ParseOptions, path);
            _cachedCompilation = null;
        }
    }

    public void DeleteFile(string rawPath)
    {
        var path = NormalizeRelPath(rawPath);
        _files.Remove(path);
        if (_trees.Remove(path))
            _cachedCompilation = null;
    }

    public void ClearFiles()
    {
        _files.Clear();
        _trees.Clear();
        _cachedCompilation = null;
    }

    private static bool IsCSharpPath(string path) =>
        path.EndsWith(".cs", StringComparison.OrdinalIgnoreCase);

    private CSharpCompilation GetOrCreateCompilation()
    {
        if (_cachedCompilation is not null)
            return _cachedCompilation;

        var trees = new List<SyntaxTree>(_trees.Count + 1) { ImplicitUsingsTree };
        bool hasTopLevelStatements = false;
        foreach (var kv in _trees.OrderBy(static k => k.Key, StringComparer.Ordinal))
        {
            var tree = kv.Value;
            trees.Add(tree);
            if (!hasTopLevelStatements && HasTopLevelStatements(tree))
                hasTopLevelStatements = true;
        }

        var kind = hasTopLevelStatements
            ? OutputKind.ConsoleApplication
            : OutputKind.DynamicallyLinkedLibrary;

        var options = new CSharpCompilationOptions(
            kind,
            concurrentBuild: false,
            nullableContextOptions: NullableContextOptions.Annotations,
            optimizationLevel: OptimizationLevel.Release);

        _cachedCompilation = CSharpCompilation.Create(
            assemblyName: "Cue2CodeWorkspace",
            syntaxTrees: trees,
            references: _refs,
            options: options);

        return _cachedCompilation;
    }

    private static bool HasTopLevelStatements(SyntaxTree tree)
    {
        var root = tree.GetCompilationUnitRoot();
        return root.Members.OfType<GlobalStatementSyntax>().Any();
    }

    private static bool HasMainMethod(SyntaxTree tree)
    {
        var root = tree.GetCompilationUnitRoot();
        return root.DescendantNodes()
            .OfType<MethodDeclarationSyntax>()
            .Any(static m => m.Identifier.ValueText == "Main" &&
                             m.Modifiers.Any(static mod => mod.IsKind(SyntaxKind.StaticKeyword)));
    }

    private (SyntaxTree Tree, SemanticModel Model, SourceText Text, int Position)? ResolveContext(
        string rawPath,
        int line,
        int character)
    {
        var path = NormalizeRelPath(rawPath);
        if (!_trees.TryGetValue(path, out var tree))
            return null;

        var compilation = GetOrCreateCompilation();
        var model = compilation.GetSemanticModel(tree);
        var text = tree.GetText();
        var safeLine = Math.Clamp(line, 0, Math.Max(0, text.Lines.Count - 1));
        var textLine = text.Lines[safeLine];
        var safeChar = Math.Clamp(character, 0, textLine.Span.Length);
        var pos = textLine.Start + safeChar;
        return (tree, model, text, pos);
    }

    public string DiagnosticsJson(string rawPath)
    {
        var path = NormalizeRelPath(rawPath);
        if (!_trees.TryGetValue(path, out var tree))
            return "[]";

        var compilation = GetOrCreateCompilation();
        var diagnostics = compilation.GetSemanticModel(tree).GetDiagnostics();
        var all = compilation.GetParseDiagnostics(CancellationToken.None)
            .Where(d => d.Location.SourceTree == tree)
            .Concat(diagnostics)
            .Distinct()
            .Where(d => d.Severity >= DiagnosticSeverity.Warning && d.Id != "CS8019")
            .OrderBy(d => d.Location.SourceSpan.Start);

        return WriteJson(w =>
        {
            w.WriteStartArray();
            foreach (var d in all)
            {
                if (!d.Location.IsInSource || d.Location.SourceTree != tree)
                    continue;
                var span = d.Location.GetLineSpan();
                w.WriteStartObject();
                w.WriteString("code", d.Id);
                w.WriteString("source", "roslyn");
                w.WriteNumber("severity", d.Severity == DiagnosticSeverity.Error ? 1 : d.Severity == DiagnosticSeverity.Warning ? 2 : 3);
                w.WriteString("message", d.GetMessage());
                WriteRange(w, "range",
                    span.StartLinePosition.Line, span.StartLinePosition.Character,
                    span.EndLinePosition.Line, span.EndLinePosition.Character);
                w.WriteEndObject();
            }
            w.WriteEndArray();
        });
    }

    public string CompletionJson(string rawPath, int line, int character)
    {
        var ctx = ResolveContext(rawPath, line, character);
        if (ctx is null)
            return "{\"isIncomplete\":false,\"items\":[]}";

        var (tree, model, text, pos) = ctx.Value;
        var root = tree.GetCompilationUnitRoot();

        // Check if cursor is after '.' (either `expr.` or `expr.pref`)
        var lineSpan = text.Lines.GetLinePosition(pos);
        var currentLine = text.Lines[lineSpan.Line].ToString();
        var prefixLen = Math.Clamp(lineSpan.Character, 0, currentLine.Length);
        var beforeCursor = currentLine[..prefixLen];
        var dotMatch = Regex.Match(beforeCursor, @"^(.*\.)([A-Za-z_@][A-Za-z0-9_]*)?$");

        var items = new List<(string Label, int Kind, string Detail, string Doc, string? SortText)>();
        var seen = new HashSet<string>(StringComparer.Ordinal);

        if (dotMatch.Success)
        {
            var dotCol = dotMatch.Groups[1].Length - 1;
            var memberPrefix = dotMatch.Groups[2].Value;
            var dotPos = text.Lines[lineSpan.Line].Start + dotCol;
            var dotToken = root.FindToken(Math.Max(0, dotPos));
            var parent = dotToken.Parent;
            while (parent is not null && parent is not MemberAccessExpressionSyntax)
                parent = parent.Parent;

            ISymbol? container = null;
            if (parent is MemberAccessExpressionSyntax ma)
            {
                var typeInfo = model.GetTypeInfo(ma.Expression);
                var symInfo = model.GetSymbolInfo(ma.Expression);
                if (symInfo.Symbol is INamespaceSymbol nsSym)
                    container = nsSym;
                else if (symInfo.Symbol is INamedTypeSymbol staticType)
                    container = staticType;
                else if (typeInfo.Type is not null && typeInfo.Type.TypeKind != TypeKind.Error)
                    container = typeInfo.Type;
            }

            if (container is INamespaceOrTypeSymbol nsOrType)
            {
                var symbols = model.LookupSymbols(pos, container: nsOrType, includeReducedExtensionMethods: true);
                var candidates = new List<(ISymbol Sym, int Kind, string Detail)>();
                foreach (var sym in symbols)
                {
                    if (sym.IsImplicitlyDeclared || sym.DeclaredAccessibility == Accessibility.Private && sym.ContainingType is null)
                        continue;
                    if (sym is IMethodSymbol m && m.MethodKind is MethodKind.PropertyGet or MethodKind.PropertySet or MethodKind.EventAdd or MethodKind.EventRemove)
                        continue;
                    if (!string.IsNullOrEmpty(memberPrefix) &&
                        !sym.Name.StartsWith(memberPrefix, StringComparison.OrdinalIgnoreCase))
                        continue;
                    candidates.Add((sym, LspCompletionKind(sym), sym.ToDisplayString(CompletionDetailFormat)));
                }
                foreach (var (sym, kind, detail) in candidates.OrderBy(
                    static c => !string.IsNullOrEmpty(c.Sym.Name) ? c.Sym.Name : "",
                    StringComparer.Ordinal))
                {
                    var label = sym.Name;
                    var sigKey = $"{label}\0{kind}";
                    if (!seen.Add(sigKey)) continue;
                    var doc = ExtractXmlSummary(sym);
                    items.Add((label, kind, detail, doc, $"1_{label}"));
                    if (items.Count >= 400) break;
                }
            }
        }
        else
        {
            var identPrefixMatch = Regex.Match(beforeCursor, @"([A-Za-z_@][A-Za-z0-9_]*)$");
            var identPrefix = identPrefixMatch.Success ? identPrefixMatch.Groups[1].Value : string.Empty;
            var symbols = model.LookupSymbols(pos);
            foreach (var sym in symbols)
            {
                if (sym.IsImplicitlyDeclared) continue;
                if (sym is IMethodSymbol m && m.MethodKind is MethodKind.PropertyGet or MethodKind.PropertySet or MethodKind.EventAdd or MethodKind.EventRemove)
                    continue;
                var label = sym.Name;
                if (!string.IsNullOrEmpty(identPrefix) &&
                    !label.StartsWith(identPrefix, StringComparison.OrdinalIgnoreCase))
                    continue;
                var kind = LspCompletionKind(sym);
                var sigKey = $"{label}\0{kind}";
                if (!seen.Add(sigKey)) continue;
                var detail = sym.ToDisplayString(CompletionDetailFormat);
                var doc = ExtractXmlSummary(sym);
                var isLocal = sym.Kind is SymbolKind.Local or SymbolKind.Parameter;
                items.Add((label, kind, detail, doc, $"{(isLocal ? "0" : "1")}_{label}"));
                if (items.Count >= 350) break;
            }

            foreach (var kw in CSharpKeywords)
            {
                if (!string.IsNullOrEmpty(identPrefix) &&
                    !kw.StartsWith(identPrefix, StringComparison.OrdinalIgnoreCase))
                    continue;
                if (!seen.Add($"{kw}\014")) continue;
                items.Add((kw, 14, "C# keyword", string.Empty, $"2_{kw}"));
            }
        }

        return WriteJson(w =>
        {
            w.WriteStartObject();
            w.WriteBoolean("isIncomplete", false);
            w.WriteStartArray("items");
            foreach (var item in items)
            {
                w.WriteStartObject();
                w.WriteString("label", item.Label);
                w.WriteNumber("kind", item.Kind);
                w.WriteString("detail", item.Detail);
                if (!string.IsNullOrEmpty(item.Doc))
                    w.WriteString("documentation", item.Doc);
                if (!string.IsNullOrEmpty(item.SortText))
                    w.WriteString("sortText", item.SortText);
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteEndObject();
        });
    }

    public string HoverJson(string rawPath, int line, int character)
    {
        var ctx = ResolveContext(rawPath, line, character);
        if (ctx is null) return "null";
        var (tree, model, _, pos) = ctx.Value;
        var root = tree.GetCompilationUnitRoot();

        var token = FindIdentifierOrSymbolToken(root, pos);
        if (token.IsKind(SyntaxKind.None) || token.Parent is null)
            return "null";

        ISymbol? sym = model.GetDeclaredSymbol(token.Parent);
        if (sym is null)
        {
            var symInfo = model.GetSymbolInfo(token.Parent);
            sym = symInfo.Symbol ?? symInfo.CandidateSymbols.FirstOrDefault();
        }
        if (sym is null)
        {
            var typeInfo = model.GetTypeInfo(token.Parent);
            sym = typeInfo.Type ?? typeInfo.ConvertedType;
        }
        if (sym is null) return "null";

        var sig = sym.ToDisplayString(HoverDisplayFormat);
        var doc = ExtractXmlSummary(sym);
        var md = new StringBuilder();
        md.Append("```csharp\n").Append(sig).Append("\n```");
        if (!string.IsNullOrEmpty(doc))
            md.Append("\n\n").Append(doc);

        var lineSpan = token.GetLocation().GetLineSpan();
        return WriteJson(w =>
        {
            w.WriteStartObject();
            w.WriteStartArray("contents");
            w.WriteStartObject();
            w.WriteString("value", md.ToString());
            w.WriteEndObject();
            w.WriteEndArray();
            WriteRange(w, "range",
                lineSpan.StartLinePosition.Line, lineSpan.StartLinePosition.Character,
                lineSpan.EndLinePosition.Line, lineSpan.EndLinePosition.Character);
            w.WriteEndObject();
        });
    }

    public string SignatureHelpJson(string rawPath, int line, int character)
    {
        var ctx = ResolveContext(rawPath, line, character);
        if (ctx is null) return "null";
        var (tree, model, _, pos) = ctx.Value;
        var root = tree.GetCompilationUnitRoot();

        var token = root.FindToken(Math.Max(0, pos > 0 ? pos - 1 : 0));
        ArgumentListSyntax? argList = token.Parent?
            .AncestorsAndSelf()
            .OfType<ArgumentListSyntax>()
            .FirstOrDefault(a => pos >= a.OpenParenToken.Span.End && pos <= a.CloseParenToken.SpanStart + 1);

        if (argList is null) return "null";

        int activeParam = 0;
        foreach (var sep in argList.Arguments.GetSeparators())
        {
            if (sep.Span.End <= pos) activeParam++;
        }

        ImmutableArray<IMethodSymbol> methods = ImmutableArray<IMethodSymbol>.Empty;
        ISymbol? chosen = null;

        if (argList.Parent is InvocationExpressionSyntax inv)
        {
            var info = model.GetSymbolInfo(inv);
            chosen = info.Symbol;
            methods = model.GetMemberGroup(inv.Expression).OfType<IMethodSymbol>().ToImmutableArray();
            if (methods.IsEmpty && info.CandidateSymbols.Length > 0)
                methods = info.CandidateSymbols.OfType<IMethodSymbol>().ToImmutableArray();
            if (methods.IsEmpty && chosen is IMethodSymbol direct)
                methods = ImmutableArray.Create(direct);
        }
        else if (argList.Parent is BaseObjectCreationExpressionSyntax objCreate)
        {
            var info = model.GetSymbolInfo(objCreate);
            chosen = info.Symbol;
            if (model.GetTypeInfo(objCreate).Type is INamedTypeSymbol createdType)
            {
                methods = createdType.InstanceConstructors
                    .Where(c => c.DeclaredAccessibility == Accessibility.Public || c.IsInSource())
                    .ToImmutableArray();
            }
        }

        if (methods.IsEmpty) return "null";

        int activeSig = 0;
        if (chosen is not null)
        {
            for (int i = 0; i < methods.Length; i++)
            {
                if (SymbolEqualityComparer.Default.Equals(methods[i], chosen))
                {
                    activeSig = i;
                    break;
                }
            }
        }

        return WriteJson(w =>
        {
            w.WriteStartObject();
            w.WriteStartArray("signatures");
            foreach (var m in methods.Take(12))
            {
                w.WriteStartObject();
                w.WriteString("label", m.ToDisplayString(HoverDisplayFormat));
                var doc = ExtractXmlSummary(m);
                if (!string.IsNullOrEmpty(doc))
                    w.WriteString("documentation", doc);
                w.WriteStartArray("parameters");
                foreach (var p in m.Parameters)
                {
                    w.WriteStartObject();
                    w.WriteString("label", p.ToDisplayString(CompletionDetailFormat));
                    w.WriteEndObject();
                }
                w.WriteEndArray();
                w.WriteEndObject();
            }
            w.WriteEndArray();
            w.WriteNumber("activeSignature", activeSig);
            w.WriteNumber("activeParameter", activeParam);
            w.WriteEndObject();
        });
    }

    public string DefinitionJson(string rawPath, int line, int character)
    {
        var ctx = ResolveContext(rawPath, line, character);
        if (ctx is null) return "[]";
        var (tree, model, _, pos) = ctx.Value;
        var token = FindIdentifierOrSymbolToken(tree.GetCompilationUnitRoot(), pos);
        if (token.IsKind(SyntaxKind.None) || token.Parent is null)
            return "[]";

        var symInfo = model.GetSymbolInfo(token.Parent);
        var sym = symInfo.Symbol
            ?? symInfo.CandidateSymbols.FirstOrDefault()
            ?? model.GetDeclaredSymbol(token.Parent);
        if (sym is null) return "[]";

        return WriteJson(w =>
        {
            w.WriteStartArray();
            foreach (var loc in sym.Locations)
            {
                if (!loc.IsInSource || loc.SourceTree?.FilePath == GlobalUsingsPath)
                    continue;
                var lineSpan = loc.GetLineSpan();
                w.WriteStartObject();
                w.WriteString("uri", DefaultUriPrefix + NormalizeRelPath(loc.SourceTree?.FilePath));
                WriteRange(w, "range",
                    lineSpan.StartLinePosition.Line, lineSpan.StartLinePosition.Character,
                    lineSpan.EndLinePosition.Line, lineSpan.EndLinePosition.Character);
                w.WriteEndObject();
            }
            w.WriteEndArray();
        });
    }

    public string ReferencesJson(string rawPath, int line, int character, bool includeDeclaration)
    {
        var ctx = ResolveContext(rawPath, line, character);
        if (ctx is null) return "[]";
        var (tree, model, _, pos) = ctx.Value;
        var token = FindIdentifierOrSymbolToken(tree.GetCompilationUnitRoot(), pos);
        if (token.IsKind(SyntaxKind.None) || token.Parent is null)
            return "[]";

        var target = model.GetDeclaredSymbol(token.Parent)
            ?? model.GetSymbolInfo(token.Parent).Symbol;
        if (target is null) return "[]";

        var compilation = GetOrCreateCompilation();
        var results = new List<(string Path, FileLinePositionSpan Span)>();
        var targetOriginal = target.OriginalDefinition;

        foreach (var candidateTree in compilation.SyntaxTrees)
        {
            if (candidateTree.FilePath == GlobalUsingsPath) continue;
            var candidateModel = compilation.GetSemanticModel(candidateTree);
            var root = candidateTree.GetCompilationUnitRoot();
            foreach (var tok in root.DescendantTokens())
            {
                if (!tok.IsKind(SyntaxKind.IdentifierToken) || tok.ValueText != target.Name)
                    continue;
                if (tok.Parent is null) continue;
                var decl = candidateModel.GetDeclaredSymbol(tok.Parent);
                if (decl is not null)
                {
                    if (includeDeclaration &&
                        (SymbolEqualityComparer.Default.Equals(decl, target) ||
                         SymbolEqualityComparer.Default.Equals(decl.OriginalDefinition, targetOriginal)))
                    {
                        results.Add((NormalizeRelPath(candidateTree.FilePath), tok.GetLocation().GetLineSpan()));
                    }
                    continue;
                }
                var sym = candidateModel.GetSymbolInfo(tok.Parent).Symbol;
                if (sym is not null &&
                    (SymbolEqualityComparer.Default.Equals(sym, target) ||
                     SymbolEqualityComparer.Default.Equals(sym.OriginalDefinition, targetOriginal)))
                {
                    results.Add((NormalizeRelPath(candidateTree.FilePath), tok.GetLocation().GetLineSpan()));
                }
            }
        }

        return WriteJson(w =>
        {
            w.WriteStartArray();
            foreach (var (relPath, span) in results)
            {
                w.WriteStartObject();
                w.WriteString("uri", DefaultUriPrefix + relPath);
                WriteRange(w, "range",
                    span.StartLinePosition.Line, span.StartLinePosition.Character,
                    span.EndLinePosition.Line, span.EndLinePosition.Character);
                w.WriteEndObject();
            }
            w.WriteEndArray();
        });
    }

    public string DocumentSymbolsJson(string rawPath)
    {
        var path = NormalizeRelPath(rawPath);
        if (!_trees.TryGetValue(path, out var tree))
            return "[]";

        var root = tree.GetCompilationUnitRoot();
        return WriteJson(w =>
        {
            w.WriteStartArray();
            foreach (var member in root.Members)
                WriteMemberSymbol(w, member);
            w.WriteEndArray();
        });
    }

    private static void WriteMemberSymbol(Utf8JsonWriter w, MemberDeclarationSyntax member)
    {
        switch (member)
        {
            case BaseNamespaceDeclarationSyntax ns:
                WriteSymbolObject(w, ns.Name.ToString(), "namespace", 3, ns.GetLocation().GetLineSpan(), ns.Name.GetLocation().GetLineSpan(), () =>
                {
                    foreach (var child in ns.Members)
                        WriteMemberSymbol(w, child);
                });
                break;
            case TypeDeclarationSyntax td:
                int typeKind = td switch
                {
                    InterfaceDeclarationSyntax => 11,
                    StructDeclarationSyntax => 23,
                    _ => 5,
                };
                WriteSymbolObject(w, td.Identifier.ValueText, td.Keyword.ValueText, typeKind, td.GetLocation().GetLineSpan(), td.Identifier.GetLocation().GetLineSpan(), () =>
                {
                    foreach (var child in td.Members)
                        WriteMemberSymbol(w, child);
                });
                break;
            case EnumDeclarationSyntax ed:
                WriteSymbolObject(w, ed.Identifier.ValueText, "enum", 10, ed.GetLocation().GetLineSpan(), ed.Identifier.GetLocation().GetLineSpan(), null);
                break;
            case MethodDeclarationSyntax md:
                WriteSymbolObject(w, $"{md.Identifier.ValueText}{md.ParameterList}", md.ReturnType.ToString(), 6, md.GetLocation().GetLineSpan(), md.Identifier.GetLocation().GetLineSpan(), null);
                break;
            case ConstructorDeclarationSyntax cd:
                WriteSymbolObject(w, $"{cd.Identifier.ValueText}{cd.ParameterList}", "constructor", 9, cd.GetLocation().GetLineSpan(), cd.Identifier.GetLocation().GetLineSpan(), null);
                break;
            case PropertyDeclarationSyntax pd:
                WriteSymbolObject(w, pd.Identifier.ValueText, pd.Type.ToString(), 7, pd.GetLocation().GetLineSpan(), pd.Identifier.GetLocation().GetLineSpan(), null);
                break;
            case FieldDeclarationSyntax fd:
                foreach (var v in fd.Declaration.Variables)
                {
                    WriteSymbolObject(w, v.Identifier.ValueText, fd.Declaration.Type.ToString(), 8, fd.GetLocation().GetLineSpan(), v.Identifier.GetLocation().GetLineSpan(), null);
                }
                break;
        }
    }

    private static void WriteSymbolObject(
        Utf8JsonWriter w,
        string name,
        string detail,
        int kind,
        FileLinePositionSpan range,
        FileLinePositionSpan selectionRange,
        Action? writeChildren)
    {
        w.WriteStartObject();
        w.WriteString("name", name);
        w.WriteString("detail", detail);
        w.WriteNumber("kind", kind);
        WriteRange(w, "range", range.StartLinePosition.Line, range.StartLinePosition.Character, range.EndLinePosition.Line, range.EndLinePosition.Character);
        WriteRange(w, "selectionRange", selectionRange.StartLinePosition.Line, selectionRange.StartLinePosition.Character, selectionRange.EndLinePosition.Line, selectionRange.EndLinePosition.Character);
        w.WriteStartArray("children");
        writeChildren?.Invoke();
        w.WriteEndArray();
        w.WriteEndObject();
    }

    public string CodeActionsJson(
        string rawPath,
        int _startLine,
        int _startChar,
        int _endLine,
        int _endChar,
        string diagnosticsJson)
    {
        var path = NormalizeRelPath(rawPath);
        if (!_trees.TryGetValue(path, out var tree))
            return "[]";

        var missingNames = new HashSet<string>(StringComparer.Ordinal);
        if (!string.IsNullOrWhiteSpace(diagnosticsJson))
        {
            try
            {
                using var doc = JsonDocument.Parse(diagnosticsJson);
                if (doc.RootElement.ValueKind == JsonValueKind.Array)
                {
                    foreach (var elem in doc.RootElement.EnumerateArray())
                    {
                        var msg = elem.TryGetProperty("message", out var mp) ? mp.GetString() : null;
                        if (string.IsNullOrEmpty(msg)) continue;
                        var m = Regex.Match(msg, @"'([A-Za-z_][A-Za-z0-9_]*)'");
                        if (m.Success) missingNames.Add(m.Groups[1].Value);
                    }
                }
            }
            catch
            {
                // Ignore malformed diagnostics JSON.
            }
        }

        if (missingNames.Count == 0) return "[]";

        var compilation = GetOrCreateCompilation();
        var root = tree.GetCompilationUnitRoot();
        var existingUsings = new HashSet<string>(
            root.Usings.Select(static u => u.Name?.ToString() ?? string.Empty),
            StringComparer.Ordinal);

        int insertLine = 0;
        if (root.Usings.Count > 0)
            insertLine = root.Usings[^1].GetLocation().GetLineSpan().EndLinePosition.Line + 1;

        var actions = new List<(string Title, string UsingNamespace)>();
        foreach (var missing in missingNames)
        {
            foreach (var nsName in QuickFixNamespaces)
            {
                if (existingUsings.Contains(nsName)) continue;
                var nsSym = FindNamespace(compilation.GlobalNamespace, nsName);
                if (nsSym is null) continue;
                if (nsSym.GetTypeMembers(missing).Length > 0)
                {
                    actions.Add(($"using {nsName};", nsName));
                }
            }
        }

        var fileUri = DefaultUriPrefix + path;
        return WriteJson(w =>
        {
            w.WriteStartArray();
            foreach (var (title, ns) in actions.Distinct().Take(6))
            {
                w.WriteStartObject();
                w.WriteString("title", title);
                w.WriteString("kind", "quickfix");
                w.WriteStartObject("edit");
                w.WriteStartObject("changes");
                w.WriteStartArray(fileUri);
                w.WriteStartObject();
                WriteRange(w, "range", insertLine, 0, insertLine, 0);
                w.WriteString("newText", $"using {ns};\n");
                w.WriteEndObject();
                w.WriteEndArray();
                w.WriteEndObject();
                w.WriteEndObject();
                w.WriteEndObject();
            }
            w.WriteEndArray();
        });
    }

    public string FormatJson(string rawPath, int tabSize, bool insertSpaces)
    {
        var path = NormalizeRelPath(rawPath);
        if (!_files.TryGetValue(path, out var source))
            return "[]";

        var unit = insertSpaces ? new string(' ', Math.Clamp(tabSize, 1, 16)) : "\t";
        var lines = source.Replace("\r\n", "\n").Split('\n');
        var formatted = new StringBuilder(source.Length);
        int depth = 0;

        for (int i = 0; i < lines.Length; i++)
        {
            var trimmed = lines[i].Trim();
            if (trimmed.Length == 0)
            {
                if (i < lines.Length - 1) formatted.Append('\n');
                continue;
            }
            int lineDepth = trimmed.StartsWith('}') ? Math.Max(0, depth - 1) : depth;
            for (int d = 0; d < lineDepth; d++) formatted.Append(unit);
            formatted.Append(trimmed);
            if (i < lines.Length - 1) formatted.Append('\n');

            var delta = CountBraceDelta(trimmed);
            depth = Math.Max(0, depth + delta);
        }

        var resultText = formatted.ToString();
        if (resultText == source) return "[]";

        var sourceLines = source.Split('\n');
        int endLine = Math.Max(0, sourceLines.Length - 1);
        int endChar = sourceLines[endLine].Length;

        return WriteJson(w =>
        {
            w.WriteStartArray();
            w.WriteStartObject();
            WriteRange(w, "range", 0, 0, endLine, endChar);
            w.WriteString("newText", resultText);
            w.WriteEndObject();
            w.WriteEndArray();
        });
    }

    public async Task<string> RunJsonAsync(
        string filesJson,
        string entryPath,
        string argsJson,
        string stdinText,
        bool releaseOpt = true)
    {
        await _runGate.WaitAsync();
        try
        {
            return await RunCoreAsync(filesJson, entryPath, argsJson, stdinText, releaseOpt);
        }
        finally
        {
            _runGate.Release();
        }
    }

    private async Task<string> RunCoreAsync(
        string filesJson,
        string entryPath,
        string argsJson,
        string stdinText,
        bool releaseOpt)
    {
        var normalizedEntry = NormalizeRelPath(entryPath);
        var fileMap = new Dictionary<string, string>(StringComparer.Ordinal);
        if (!string.IsNullOrWhiteSpace(filesJson))
        {
            using var doc = JsonDocument.Parse(filesJson);
            if (doc.RootElement.ValueKind == JsonValueKind.Object)
            {
                foreach (var prop in doc.RootElement.EnumerateObject())
                {
                    if (prop.Value.ValueKind == JsonValueKind.String)
                        fileMap[NormalizeRelPath(prop.Name)] = prop.Value.GetString() ?? string.Empty;
                }
            }
        }

        var args = new List<string>();
        if (!string.IsNullOrWhiteSpace(argsJson))
        {
            using var argsDoc = JsonDocument.Parse(argsJson);
            if (argsDoc.RootElement.ValueKind == JsonValueKind.Array)
            {
                foreach (var el in argsDoc.RootElement.EnumerateArray())
                {
                    if (el.ValueKind == JsonValueKind.String)
                        args.Add(el.GetString() ?? string.Empty);
                }
            }
        }

        var compileSw = Stopwatch.StartNew();
        var syntaxTrees = new List<SyntaxTree> { ImplicitUsingsTree };

        foreach (var kv in fileMap.OrderBy(static k => k.Key, StringComparer.Ordinal))
        {
            if (!IsCSharpPath(kv.Key)) continue;
            var tree = CSharpSyntaxTree.ParseText(kv.Value, ParseOptions, kv.Key);
            if (kv.Key != normalizedEntry && (HasTopLevelStatements(tree) || HasMainMethod(tree)))
                continue;
            syntaxTrees.Add(tree);
        }

        if (syntaxTrees.Count == 1)
        {
            compileSw.Stop();
            return SerializeRunResult(false, 1, "", "", $"No C# source file found for entry '{normalizedEntry}'.", (int)compileSw.ElapsedMilliseconds, 0);
        }

        var compilation = CSharpCompilation.Create(
            assemblyName: $"Cue2CodeRun_{Guid.NewGuid():N}",
            syntaxTrees: syntaxTrees,
            references: _refs,
            options: new CSharpCompilationOptions(
                OutputKind.ConsoleApplication,
                concurrentBuild: false,
                nullableContextOptions: NullableContextOptions.Annotations,
                optimizationLevel: releaseOpt ? OptimizationLevel.Release : OptimizationLevel.Debug));

        using var peStream = new MemoryStream();
        var emitResult = compilation.Emit(peStream);
        compileSw.Stop();
        int compileMs = (int)compileSw.ElapsedMilliseconds;

        if (!emitResult.Success)
        {
            var errors = emitResult.Diagnostics
                .Where(static d => d.Severity == DiagnosticSeverity.Error)
                .Take(20)
                .Select(static d =>
                {
                    if (!d.Location.IsInSource) return $"{d.Id}: {d.GetMessage()}";
                    var span = d.Location.GetLineSpan();
                    var f = NormalizeRelPath(d.Location.SourceTree?.FilePath);
                    return $"{f}({span.StartLinePosition.Line + 1},{span.StartLinePosition.Character + 1}): error {d.Id}: {d.GetMessage()}";
                });
            return SerializeRunResult(false, 1, "", "", string.Join("\n", errors), compileMs, 0);
        }

        peStream.Position = 0;

        var workspaceRoot = Path.Combine(Path.GetTempPath(), "c2c-dotnet-workspace");
        var prevDir = Directory.GetCurrentDirectory();
        TextReader? prevIn = null;
        try { prevIn = Console.In; } catch (PlatformNotSupportedException) { prevIn = null; }
        var prevOut = Console.Out;
        var prevErr = Console.Error;

        var outWriter = new StringWriter();
        var errWriter = new StringWriter();
        CollectibleUserContext? runAlc = null;
        int exitCode = 0;
        var runSw = Stopwatch.StartNew();

        try
        {
            if (Directory.Exists(workspaceRoot))
                Directory.Delete(workspaceRoot, recursive: true);
            Directory.CreateDirectory(workspaceRoot);

            foreach (var kv in fileMap)
            {
                if (IsCSharpPath(kv.Key)) continue;
                var full = Path.GetFullPath(Path.Combine(workspaceRoot, kv.Key));
                if (!full.StartsWith(workspaceRoot + Path.DirectorySeparatorChar, StringComparison.Ordinal))
                    continue;
                var dir = Path.GetDirectoryName(full);
                if (!string.IsNullOrEmpty(dir)) Directory.CreateDirectory(dir);
                File.WriteAllText(full, kv.Value, Encoding.UTF8);
            }

            Directory.SetCurrentDirectory(workspaceRoot);
            Console.SetIn(new StringReader(stdinText ?? string.Empty));
            Console.SetOut(outWriter);
            Console.SetError(errWriter);

            Assembly asm;
            try
            {
                runAlc = new CollectibleUserContext();
                asm = runAlc.LoadFromStream(peStream);
            }
            catch (PlatformNotSupportedException)
            {
                runAlc = null;
                peStream.Position = 0;
                asm = Assembly.Load(peStream.ToArray());
            }
            var entry = asm.EntryPoint;
            if (entry is null)
            {
                errWriter.WriteLine("No entry point (Main or top-level statements) found.");
                exitCode = 1;
            }
            else
            {
                var invokeArgs = entry.GetParameters().Length == 1
                    ? new object?[] { args.ToArray() }
                    : Array.Empty<object?>();
                object? ret = entry.Invoke(null, invokeArgs);
                if (ret is Task<int> intTask)
                {
                    exitCode = await intTask;
                }
                else if (ret is Task task)
                {
                    await task;
                }
                else if (ret is int code)
                {
                    exitCode = code;
                }
            }
        }
        catch (TargetInvocationException tie) when (tie.InnerException is not null)
        {
            errWriter.WriteLine(tie.InnerException.ToString());
            exitCode = 1;
        }
        catch (Exception ex)
        {
            errWriter.WriteLine(ex.ToString());
            exitCode = 1;
        }
        finally
        {
            runSw.Stop();
            try { Console.SetIn(prevIn ?? TextReader.Null); } catch { }
            Console.SetOut(prevOut);
            Console.SetError(prevErr);
            try { Directory.SetCurrentDirectory(prevDir); } catch { }
            try { if (Directory.Exists(workspaceRoot)) Directory.Delete(workspaceRoot, recursive: true); } catch { }
            runAlc?.Unload();
        }

        return SerializeRunResult(
            exitCode == 0,
            exitCode,
            outWriter.ToString(),
            errWriter.ToString(),
            null,
            compileMs,
            (int)runSw.ElapsedMilliseconds);
    }

    private sealed class CollectibleUserContext : AssemblyLoadContext
    {
        public CollectibleUserContext() : base("Cue2CodeUserRun", isCollectible: true) { }
        protected override Assembly? Load(AssemblyName assemblyName) => null;
    }

    private static string SerializeRunResult(
        bool ok,
        int exitCode,
        string stdout,
        string stderr,
        string? compileError,
        int compileMs,
        int runMs) =>
        WriteJson(w =>
        {
            w.WriteStartObject();
            w.WriteBoolean("ok", ok);
            w.WriteNumber("exitCode", exitCode);
            w.WriteString("stdout", stdout);
            w.WriteString("stderr", stderr);
            if (!string.IsNullOrEmpty(compileError))
                w.WriteString("compileError", compileError);
            w.WriteNumber("compileMs", compileMs);
            w.WriteNumber("runMs", runMs);
            w.WriteEndObject();
        });

    private static SyntaxToken FindIdentifierOrSymbolToken(SyntaxNode root, int pos)
    {
        var token = root.FindToken(Math.Max(0, pos));
        if (pos > 0 && (token.IsKind(SyntaxKind.None) || token.SpanStart > pos || !token.IsKind(SyntaxKind.IdentifierToken)))
        {
            var prev = root.FindToken(pos - 1);
            if (prev.Span.End >= pos && prev.IsKind(SyntaxKind.IdentifierToken))
                return prev;
        }
        return token;
    }

    private static int LspCompletionKind(ISymbol sym) => sym switch
    {
        IMethodSymbol { MethodKind: MethodKind.Constructor } => 4,
        IMethodSymbol => 2,
        IPropertySymbol => 10,
        IFieldSymbol f => f.ContainingType?.TypeKind == TypeKind.Enum ? 20 : f.IsConst ? 21 : 5,
        ILocalSymbol or IParameterSymbol => 6,
        INamedTypeSymbol t => t.TypeKind switch
        {
            TypeKind.Interface => 8,
            TypeKind.Enum => 13,
            TypeKind.Struct => 22,
            _ => 7,
        },
        INamespaceSymbol => 9,
        ITypeParameterSymbol => 25,
        _ => 6,
    };

    private static INamespaceSymbol? FindNamespace(INamespaceSymbol root, string dottedName)
    {
        var current = root;
        foreach (var part in dottedName.Split('.'))
        {
            current = current.GetNamespaceMembers().FirstOrDefault(n => n.Name == part);
            if (current is null) return null;
        }
        return current;
    }

    private static string ExtractXmlSummary(ISymbol sym)
    {
        try
        {
            var xml = sym.GetDocumentationCommentXml();
            if (string.IsNullOrWhiteSpace(xml)) return string.Empty;
            var m = Regex.Match(xml, @"<summary>\s*(.*?)\s*</summary>", RegexOptions.Singleline);
            if (!m.Success) return string.Empty;
            return Regex.Replace(m.Groups[1].Value, @"<[^>]+>", " ")
                .Replace("&lt;", "<")
                .Replace("&gt;", ">")
                .Replace("&amp;", "&")
                .Trim();
        }
        catch
        {
            return string.Empty;
        }
    }

    private static int CountBraceDelta(string line)
    {
        int delta = 0;
        bool inStr = false;
        bool inChar = false;
        for (int i = 0; i < line.Length; i++)
        {
            char c = line[i];
            char next = i + 1 < line.Length ? line[i + 1] : '\0';
            if (!inStr && !inChar && c == '/' && next == '/') break;
            if (!inStr && c == '\'' && (i == 0 || line[i - 1] != '\\')) { inChar = !inChar; continue; }
            if (!inChar && c == '"' && (i == 0 || line[i - 1] != '\\')) { inStr = !inStr; continue; }
            if (inStr || inChar) continue;
            if (c == '{') delta++;
            else if (c == '}') delta--;
        }
        return delta;
    }

    private static void WriteRange(Utf8JsonWriter w, string prop, int sl, int sc, int el, int ec)
    {
        w.WriteStartObject(prop);
        w.WriteStartObject("start");
        w.WriteNumber("line", Math.Max(0, sl));
        w.WriteNumber("character", Math.Max(0, sc));
        w.WriteEndObject();
        w.WriteStartObject("end");
        w.WriteNumber("line", Math.Max(0, el));
        w.WriteNumber("character", Math.Max(0, ec));
        w.WriteEndObject();
        w.WriteEndObject();
    }

    private static string WriteJson(Action<Utf8JsonWriter> write)
    {
        using var ms = new MemoryStream();
        using (var w = new Utf8JsonWriter(ms))
        {
            write(w);
        }
        return Encoding.UTF8.GetString(ms.ToArray());
    }
}

internal static class SymbolLocationExt
{
    public static bool IsInSource(this ISymbol symbol) =>
        symbol.Locations.Any(static l => l.IsInSource);
}
