using System.Diagnostics;
using System.Text.Encodings.Web;
using System.Text.Json;
using SysDesign.Analyzer;

const string help = """
    Lê um repositório .NET e gera um .analysis.json para abrir no SysDesign Simulator. Roda local, sem rede e sem IA.

      dotnet run --project tools/dotnet-analyzer -- <pasta do repo>       analisa um repositório
      dotnet run --project tools/dotnet-analyzer -- <C:/repos> --list     lista os sistemas encontrados
      dotnet run --project tools/dotnet-analyzer -- <C:/repos> --all      analisa todos

      --env prod          ambiente a procurar no repositório de config (padrão: prod)
      --config <pasta>    repositório de config, se o nome não seguir o padrão
      --load <pasta>      repositório de testes de carga, idem
      --stats <csv>       volumes e índices reais (table,rows,indexes)
      --rules-time <s>    limite para os analisadores prontos (padrão: 60)
      --out <arquivo>     destino (padrão: <repo>.analysis.json na pasta atual)
    """;

string? Option(string name) { var i = Array.IndexOf(args, name); return i >= 0 && i + 1 < args.Length ? args[i + 1] : null; }
if (args.Length == 0 || args[0].StartsWith('-')) { Console.WriteLine(help); return args.Length == 0 ? 1 : 0; }
var path = args[0];
if (!Directory.Exists(path)) { Console.Error.WriteLine($"Pasta não encontrada: {path}"); return 1; }
foreach (var (name, value) in new[] { ("--config", Option("--config")), ("--load", Option("--load")) })
    if (value != null && !Directory.Exists(value)) { Console.Error.WriteLine($"Pasta de {name} não encontrada: {value}"); return 1; }
if (Option("--stats") is { } csv && !File.Exists(csv)) { Console.Error.WriteLine($"Arquivo de --stats não encontrado: {csv}"); return 1; }

if (!double.TryParse(Option("--rules-time") ?? "60", out var rulesTime) || rulesTime is < 0 or > 86400) { Console.Error.WriteLine("--rules-time precisa ser um número de segundos."); return 1; }

if (args.Contains("--list") || args.Contains("--all"))
{
    var groups = RepoGroup.Discover(path);
    if (groups.Count == 0) { Console.Error.WriteLine("Nenhum repositório com .csproj encontrado."); return 1; }
    if (args.Contains("--list"))
    {
        foreach (var g in groups) Console.WriteLine($"{g.Name,-40} config: {Path.GetFileName(g.Config) ?? "—",-34} carga: {Path.GetFileName(g.LoadTests) ?? "—"}");
        return 0;
    }
    var failures = 0;
    foreach (var g in groups)
        try { Analyze(g, null); }
        catch (Exception e) { failures++; Console.Error.WriteLine($"✗ {g.Name}: {e.Message}"); }
    return failures == 0 ? 0 : 1;
}

var group = RepoGroup.FromCode(path);
Analyze(group with { Config = Option("--config") ?? group.Config, LoadTests = Option("--load") ?? group.LoadTests }, Option("--out"));
return 0;

void Analyze(RepoGroup g, string? output)
{
    var clock = Stopwatch.StartNew();
    var env = Option("--env") ?? "prod";
    var notes = new List<string>();
    var settings = Settings.Load(g, env);
    var ws = Workspace.Load(g.Code);
    var schema = Schema.Load(ws, Option("--stats"));
    var graph = new Graph();
    new CodeWalker(ws, schema, settings, graph).Run();
    var external = new ExternalRules(ws, graph).Apply(TimeSpan.FromSeconds(rulesTime));

    notes.Add(ws.BuildReferences > 0 ? $"Tipos externos resolvidos com {ws.BuildReferences} bibliotecas do build." : "Repositório sem build: rode dotnet build antes para resolver os tipos externos com mais precisão.");
    notes.Add(g.Config != null ? $"Configuração de {env}: {settings.Files.Count} arquivos lidos, incluindo {Path.GetFileName(g.Config)}." : "Repositório de config não encontrado; use --config.");
    notes.Add($"LinqContraband, Dapper.Advisor e analisadores da Microsoft: {external.matched} achados novos e {external.confirmed} confirmações" + (external.others.Count > 0 ? $"; outros {external.others.Count} estão em código que nenhuma entrada alcança." : "."));
    if (external.skipped.Count > 0) notes.Add($"Repositório grande: não houve tempo para {string.Join(", ", external.skipped)}. Aumente com --rules-time.");
    if (g.LoadTests == null) notes.Add("Repositório de testes de carga não encontrado; use --load.");
    var load = LoadTests.Apply(g.LoadTests, graph, notes);
    if (!schema.ByEntity.Values.Any(t => t.Rows != null)) notes.Add("Sem --stats: todas as tabelas foram supostas com 100 mil registros. Informe os volumes reais.");

    var file = output ?? $"{g.Name}.analysis.json";
    File.WriteAllText(file, JsonSerializer.Serialize(new
    {
        kind = "dotnet-analysis", version = 1, repo = g.Name, env, rps = load.Rps, pod = settings.Pod, notes,
        repos = new
        {
            config = g.Config == null ? null : new { name = Path.GetFileName(Path.TrimEndingDirectorySeparator(g.Config)), files = settings.FromConfig },
            loadTests = g.LoadTests == null ? null : new { name = Path.GetFileName(Path.TrimEndingDirectorySeparator(g.LoadTests)), scripts = load.Scripts, endpoints = load.Endpoints },
        },
        tables = schema.Tables.Select(t => new { name = t.Name, entity = t.Entity?.Name, rows = t.Rows, indexes = t.Indexed.Order() }),
        entries = graph.Entries, nodes = graph.Nodes.Values, edges = graph.Edges, unreached = external.others,
    }, new JsonSerializerOptions { WriteIndented = true, PropertyNamingPolicy = JsonNamingPolicy.CamelCase, Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping }));

    var findings = graph.Nodes.Values.SelectMany(n => n.Findings).DistinctBy(f => (f.Rule, f.File, f.Line)).ToList();
    Console.WriteLine($"✓ {g.Name}: {ws.FileCount} arquivos, {graph.Entries.Count} entradas, {graph.Nodes.Count} nós, {findings.Count} achados ({findings.Count(f => f.Severity == "alta")} graves) em {clock.Elapsed.TotalSeconds:0.0}s");
    foreach (var n in notes) Console.WriteLine("  · " + n);
    Console.WriteLine("  → " + Path.GetFullPath(file));
}
