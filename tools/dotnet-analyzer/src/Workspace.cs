using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

/// <summary>
/// Código do repositório compilado em memória. As referências vêm do build (bin/ e obj/project.assets.json);
/// sem build a análise continua, só que apoiada em nomes para o que é externo.
/// </summary>
public class Workspace
{
    public required CSharpCompilation Compilation { get; init; }
    public required string Root { get; init; }
    public int FileCount { get; init; }
    public int BuildReferences { get; init; }
    public List<string> ConsoleApps { get; init; } = new();
    public string AllText { get; init; } = "";

    private readonly Dictionary<string, bool> mentions = new();
    public bool Mentions(string text) => mentions.TryGetValue(text, out var found) ? found : mentions[text] = AllText.Contains(text);

    private readonly Dictionary<SyntaxTree, CachedModel> models = new();
    public CachedModel Model(SyntaxNode n)
    {
        if (!models.TryGetValue(n.SyntaxTree, out var m)) models[n.SyntaxTree] = m = new CachedModel(Compilation.GetSemanticModel(n.SyntaxTree));
        return m;
    }
    public (string file, int line) Where(SyntaxNode n) =>
        (Path.GetRelativePath(Root, n.SyntaxTree.FilePath).Replace('\\', '/'), n.GetLocation().GetLineSpan().StartLinePosition.Line + 1);

    private const string ImplicitUsings = """
        global using System; global using System.IO; global using System.Linq; global using System.Net.Http; global using System.Threading;
        global using System.Threading.Tasks; global using System.Collections.Generic;
        """;
    private const string WebUsings = """
        global using System.Net.Http.Json; global using Microsoft.AspNetCore.Builder; global using Microsoft.AspNetCore.Hosting;
        global using Microsoft.AspNetCore.Http; global using Microsoft.AspNetCore.Routing; global using Microsoft.Extensions.Configuration;
        global using Microsoft.Extensions.DependencyInjection; global using Microsoft.Extensions.Hosting; global using Microsoft.Extensions.Logging;
        """;

    public static Workspace Load(string root)
    {
        var projects = Files.Find(root, "*.csproj").Select(p => (path: p, dir: Path.GetDirectoryName(p)!, name: Path.GetFileNameWithoutExtension(p), xml: File.ReadAllText(p))).ToList();
        bool IsTest(string name, string xml) => Regex.IsMatch(name, @"(^|[._-])(\w*Tests?|Benchmarks?|LoadTests?)$", RegexOptions.IgnoreCase) || xml.Contains("Microsoft.NET.Test.Sdk");
        var tests = projects.Where(p => IsTest(p.name, p.xml)).Select(p => p.dir + Path.DirectorySeparatorChar).ToList();
        var app = projects.Where(p => !IsTest(p.name, p.xml)).ToList();

        var options = new CSharpParseOptions(LanguageVersion.Preview, DocumentationMode.None);
        var files = Files.Find(root, "*.cs").Where(f => !tests.Any(t => f.StartsWith(t, StringComparison.OrdinalIgnoreCase))
            && !Regex.IsMatch(f, @"(\.g\.cs|\.Designer\.cs|AssemblyInfo\.cs|ModelSnapshot\.cs)$") && !Regex.IsMatch(f, @"[\\/]Migrations[\\/]")).ToList();
        var texts = files.AsParallel().AsOrdered().Select(File.ReadAllText).ToList();
        var trees = files.Zip(texts).AsParallel().AsOrdered().Select(x => CSharpSyntaxTree.ParseText(x.Second, options, x.First)).ToList();
        trees.Add(CSharpSyntaxTree.ParseText(ImplicitUsings + (app.Any(p => p.xml.Contains("Sdk.Web")) ? WebUsings : ""), options, Path.Combine(root, "_implicit.cs")));
        foreach (var u in app.SelectMany(p => Regex.Matches(p.xml, @"<Using\s+Include=""([\w.]+)""\s*/>")).Select(m => m.Groups[1].Value).Distinct())
            trees.Add(CSharpSyntaxTree.ParseText($"global using {u};", options, Path.Combine(root, $"_using_{u}.cs")));

        // Referências: runtime + ASP.NET + o que o build do projeto resolveu
        var refs = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        void Add(string dll) { if (File.Exists(dll)) refs.TryAdd(Path.GetFileNameWithoutExtension(dll), dll); }
        var runtime = Path.GetDirectoryName(typeof(object).Assembly.Location)!;
        foreach (var d in Directory.GetFiles(runtime, "*.dll")) Add(d);
        var shared = Path.Combine(runtime, "..", "..", "Microsoft.AspNetCore.App");
        if (Directory.Exists(shared)) foreach (var d in Directory.GetDirectories(shared).OrderByDescending(d => d).Take(1).SelectMany(d => Directory.GetFiles(d, "*.dll"))) Add(d);
        var before = refs.Count;
        var own = projects.Select(p => p.name).Concat(projects.Select(p => Regex.Match(p.xml, "<AssemblyName>(.*?)</AssemblyName>").Groups[1].Value)).ToHashSet(StringComparer.OrdinalIgnoreCase);
        foreach (var p in app)
        {
            Assets(Path.Combine(p.dir, "obj", "project.assets.json"), Add);
            var bin = Path.Combine(p.dir, "bin");
            if (Directory.Exists(bin))
                foreach (var d in Directory.GetFiles(bin, "*.dll", SearchOption.AllDirectories).Where(d => !d.Contains("runtimes")).OrderByDescending(File.GetLastWriteTimeUtc))
                    if (!own.Contains(Path.GetFileNameWithoutExtension(d))) Add(d);
        }
        var fromBuild = refs.Count - before;
        // sem build, EF Core e Dapper que acompanham esta ferramenta bastam para reconhecer as queries
        foreach (var d in Directory.GetFiles(AppContext.BaseDirectory, "*.dll").Where(d => Path.GetFileName(d).StartsWith("Microsoft.EntityFrameworkCore") || Path.GetFileName(d) == "Dapper.dll")) Add(d);
        var metadata = refs.Where(r => !own.Contains(r.Key)).Select(r => { try { System.Reflection.AssemblyName.GetAssemblyName(r.Value); return (MetadataReference?)MetadataReference.CreateFromFile(r.Value); } catch (Exception e) when (e is BadImageFormatException or IOException) { return null; } }).OfType<MetadataReference>();

        var all = string.Join("\n", texts);
        var hosted = Regex.IsMatch(all, @"AddHostedService|BackgroundService|IHostedService");
        return new Workspace
        {
            Root = root, FileCount = files.Count, BuildReferences = fromBuild, AllText = all,
            ConsoleApps = hosted ? [] : app.Where(p => p.xml.Contains("<OutputType>Exe") && !p.xml.Contains("Sdk.Web") && !p.xml.Contains("Sdk.Worker")).Select(p => p.dir).ToList(),
            Compilation = CSharpCompilation.Create("Analysis", trees, metadata, new CSharpCompilationOptions(OutputKind.ConsoleApplication, nullableContextOptions: NullableContextOptions.Enable)),
        };
    }

    private static void Assets(string file, Action<string> add)
    {
        if (!File.Exists(file)) return;
        using var doc = JsonDocument.Parse(File.ReadAllText(file));
        var folders = doc.RootElement.GetProperty("packageFolders").EnumerateObject().Select(f => f.Name).ToList();
        foreach (var target in doc.RootElement.GetProperty("targets").EnumerateObject().Take(1))
            foreach (var lib in target.Value.EnumerateObject())
                if (lib.Value.TryGetProperty("compile", out var compile) && doc.RootElement.GetProperty("libraries").TryGetProperty(lib.Name, out var info) && info.TryGetProperty("path", out var path))
                    foreach (var dll in compile.EnumerateObject().Where(d => d.Name.EndsWith(".dll")))
                        foreach (var folder in folders) add(Path.Combine(folder, path.GetString()!, dll.Name));
    }
}

/// <summary>O mesmo trecho é consultado por muitos caminhos, e o Roslyn refaz a análise a cada pergunta.</summary>
public class CachedModel(SemanticModel model)
{
    private readonly Dictionary<SyntaxNode, SymbolInfo> symbols = new();
    private readonly Dictionary<SyntaxNode, TypeInfo> types = new();
    public SymbolInfo GetSymbolInfo(SyntaxNode n) => symbols.TryGetValue(n, out var i) ? i : symbols[n] = model.GetSymbolInfo(n);
    public TypeInfo GetTypeInfo(SyntaxNode n) => types.TryGetValue(n, out var i) ? i : types[n] = model.GetTypeInfo(n);
    public Optional<object?> GetConstantValue(SyntaxNode n) => model.GetConstantValue(n);
    public ISymbol? GetDeclaredSymbol(SyntaxNode n) => model.GetDeclaredSymbol(n);
}
