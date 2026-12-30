using System.Collections.Immutable;
using System.Diagnostics;
using System.Reflection;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;
using Microsoft.CodeAnalysis.Diagnostics;

namespace SysDesign.Analyzer;

/// <summary>
/// Roda analisadores consolidados sobre a mesma compilação em memória e liga cada diagnóstico ao nó do desenho:
/// LinqContraband (EF Core), Dapper.Advisor (Dapper e T-SQL), EF Core Analyzers e VS Threading Analyzers.
/// </summary>
public class ExternalRules(Workspace ws, Graph graph)
{
    // regra externa → regra equivalente daqui: o achado não se repete, ganha a confirmação
    private static readonly Dictionary<string, string> Same = new()
    {
        ["LC002"] = "ef-client-eval", ["LC003"] = "ef-count-any", ["LC006"] = "ef-cartesian", ["LC007"] = "ef-n1", ["LC008"] = "sync-io", ["LC009"] = "ef-tracking",
        ["LC010"] = "ef-save-loop", ["LC014"] = "ef-non-sargable", ["LC015"] = "ef-page-order", ["LC018"] = "sql-injection", ["LC031"] = "ef-unbounded", ["LC034"] = "sql-injection",
        ["LC037"] = "sql-injection", ["LC046"] = "ef-parallel", ["LC049"] = "ef-include-ignored", ["LC062"] = "async-blocking", ["EF1002"] = "sql-injection", ["EF1003"] = "sql-injection",
        ["VSTHRD002"] = "async-blocking", ["VSTHRD103"] = "sync-io", ["DAP219"] = "sql-select-star", ["DAP241"] = "sql-injection", ["DAP242"] = "sql-injection",
    };
    private static readonly HashSet<string> Severe = ["LC001", "LC002", "LC006", "LC007", "LC010", "LC018", "LC034", "LC037", "LC044", "LC046", "LC062", "EF1002", "EF1003", "VSTHRD002", "DAP206", "DAP214", "DAP223", "DAP224", "DAP241", "DAP242"];

    // As regras de Dapper.AOT, estilo e modelagem não dizem respeito ao comportamento em produção
    private static bool Wanted(string id) => id.StartsWith("LC") && id is not ("LC011" or "LC027" or "LC033" or "LC042")
        || id.StartsWith("DAP2") && id is not ("DAP200" or "DAP201" or "DAP234" or "DAP236") || id is "DAP025" or "DAP026" or "DAP027" or "DAP028"
        || id is "EF1002" or "EF1003" || id is "VSTHRD002" or "VSTHRD100" or "VSTHRD103";

    private static readonly Dictionary<string, string> Portuguese = new()
    {
        ["LC001"] = "Método local dentro da query: não traduz para SQL e pode rodar em memória.", ["LC002"] = "A query é materializada antes de terminar: o restante roda em memória.",
        ["LC003"] = "Count() usado só para saber se existe algum registro; Any() para no primeiro.", ["LC004"] = "IQueryable passado como IEnumerable: quem recebe filtra em memória ou executa de novo.",
        ["LC005"] = "OrderBy repetido descarta a ordenação anterior.", ["LC006"] = "Vários Includes de coleção multiplicam as linhas (explosão cartesiana).", ["LC007"] = "Consulta ao banco dentro de laço (N+1).",
        ["LC008"] = "Método síncrono do EF Core em código assíncrono.", ["LC009"] = "Leitura sem AsNoTracking().", ["LC010"] = "SaveChanges dentro de laço.",
        ["LC012"] = "RemoveRange carrega os registros para excluir; ExecuteDelete() exclui direto no banco.", ["LC013"] = "Query devolvida depois que o DbContext foi descartado.",
        ["LC014"] = "ToLower()/ToUpper() na query impede o uso de índice.", ["LC015"] = "Skip/Take sem OrderBy: páginas não determinísticas.", ["LC016"] = "DateTime.Now dentro da query; calcule antes para reaproveitar o plano.",
        ["LC017"] = "Carrega a entidade inteira para usar poucas propriedades; projete com Select().", ["LC018"] = "FromSqlRaw com texto interpolado: risco de injeção de SQL.", ["LC019"] = "Condição dentro do Include não é suportada.",
        ["LC020"] = "Sobrecarga de comparação de string que não traduz para SQL.", ["LC021"] = "IgnoreQueryFilters desliga filtros globais (tenant, exclusão lógica).", ["LC022"] = "ToList() dentro da projeção: pode gerar uma query por item.",
        ["LC023"] = "Busca por chave primária: Find/FindAsync aproveita a entidade já carregada.", ["LC024"] = "GroupBy com projeção que não traduz para SQL.", ["LC025"] = "AsNoTracking seguido de Update/Remove.",
        ["LC026"] = "CancellationToken não repassado: a query continua mesmo se o cliente desistir.", ["LC028"] = "Cadeia profunda de ThenInclude.", ["LC030"] = "Tempo de vida do DbContext possivelmente errado.",
        ["LC031"] = "Lista materializada sem limite de registros.", ["LC032"] = "Atualização em massa um a um; ExecuteUpdate faz em um comando.", ["LC034"] = "ExecuteSqlRaw com texto interpolado: risco de injeção de SQL.",
        ["LC035"] = "ExecuteUpdate/ExecuteDelete sem Where: afeta a tabela inteira.", ["LC036"] = "DbContext capturado por outra thread.", ["LC037"] = "SQL montado por concatenação: risco de injeção.",
        ["LC038"] = "Carregamento antecipado em excesso (muitos Includes).", ["LC039"] = "SaveChanges repetido no mesmo contexto: várias idas ao banco e transações.", ["LC040"] = "Mistura de consultas com e sem tracking no mesmo contexto.",
        ["LC041"] = "Carrega a entidade inteira para usar uma única propriedade.", ["LC043"] = "Stream assíncrono acumulado em memória; prefira await foreach.", ["LC044"] = "Entidade lida com AsNoTracking é alterada antes do SaveChanges: a mudança se perde em silêncio.",
        ["LC045"] = "Navegação acessada sem Include: vem nula ou dispara lazy loading.", ["LC046"] = "Operações simultâneas no mesmo DbContext, que não é thread-safe.", ["LC047"] = "ExecuteDelete ignora o fluxo de exclusão rastreado.",
        ["LC048"] = "A atualização pode sobrescrever uma mudança concorrente.", ["LC049"] = "Include ignorado por causa do Select.", ["LC050"] = "OrderBy antes de Distinct é descartado.", ["LC051"] = "ToAsyncEnumerable() executa a query de forma síncrona.",
        ["LC054"] = "Migrate chamado dentro de uma transação.", ["LC056"] = "LINQ composto sobre stored procedure.", ["LC057"] = "Min/Max/Average falha quando não há registros.", ["LC058"] = "TransactionScope sem fluxo assíncrono atravessa um await.",
        ["LC059"] = "Conexão do DbContext descartada pelo código.", ["LC060"] = "Operador assíncrono do EF em consulta que está em memória.", ["LC061"] = "Compiled query recriada a cada chamada.", ["LC062"] = "Bloqueio síncrono em chamada assíncrona do EF Core.",
        ["LC063"] = "Transação manual com estratégia de retry: falha em tempo de execução.",
        ["EF1002"] = "SQL cru com texto interpolado: risco de injeção.", ["EF1003"] = "SQL cru concatenado: risco de injeção.",
        ["VSTHRD002"] = "Espera síncrona por código assíncrono: risco de thread pool starvation.", ["VSTHRD100"] = "async void: uma exceção derruba o processo.", ["VSTHRD103"] = "Versão síncrona chamada dentro de método assíncrono.",
        ["DAP025"] = "Execute usado com uma query que devolve dados.", ["DAP026"] = "Query usada com um comando que não devolve dados.", ["DAP027"] = "Use QueryFirst/QuerySingle em vez de Query(...).First().", ["DAP028"] = "Use AsList(): ToList() copia a lista que o Dapper já criou.",
        ["DAP203"] = "@@identity pode devolver a chave de outra tabela; use SCOPE_IDENTITY() ou OUTPUT.", ["DAP204"] = "Prefira OUTPUT a um SELECT separado.", ["DAP205"] = "Comparação com NULL usando = ou <>: nunca é verdadeira.", ["DAP206"] = "Erro de sintaxe no SQL.",
        ["DAP212"] = "EXEC com SQL montado: risco de injeção.", ["DAP214"] = "O SQL usa um parâmetro que não foi informado.", ["DAP216"] = "INSERT sem lista de colunas.", ["DAP217"] = "INSERT com número de colunas diferente do de valores.", ["DAP219"] = "SELECT * traz colunas desnecessárias.",
        ["DAP223"] = "DELETE sem WHERE.", ["DAP224"] = "UPDATE sem WHERE.", ["DAP225"] = "FROM com várias tabelas sem alias.", ["DAP226"] = "Coluna sem alias em query com várias tabelas.", ["DAP229"] = "QueryFirst sem TOP 1: o banco prepara mais linhas do que o necessário.",
        ["DAP230"] = "QuerySingle sem TOP 2: o banco prepara mais linhas do que o necessário.", ["DAP231"] = "Busca de um registro sem WHERE.", ["DAP241"] = "SQL interpolado: use parâmetros.", ["DAP242"] = "SQL concatenado: use parâmetros.",
    };

    private static readonly string[] Heavy = ["LC023", "LC047", "LC004", "LC048", "VSTHRD103"];

    public (int matched, int confirmed, List<Finding> others, List<string> skipped) Apply(TimeSpan budget)
    {
        var analyzers = Load();
        var options = ws.Compilation.Options.WithSpecificDiagnosticOptions(analyzers.SelectMany(a => a.SupportedDiagnostics).Select(d => d.Id).Distinct().ToDictionary(id => id, id => Wanted(id) ? ReportDiagnostic.Default : ReportDiagnostic.Suppress));
        var compilation = ws.Compilation.WithOptions(options);
        var result = new List<Diagnostic>(); var skipped = new List<string>();
        // Em repositórios enormes algumas regras levam minutos: as rápidas vão juntas, as pesadas uma a uma até acabar o tempo
        var clock = Stopwatch.StartNew();
        foreach (var batch in analyzers.GroupBy(a => a.SupportedDiagnostics.Select(d => d.Id).FirstOrDefault(Heavy.Contains) ?? "").OrderBy(g => Array.IndexOf(Heavy, g.Key)))
        {
            var ids = batch.Key == "" ? "demais regras" : batch.Key;
            var left = budget - clock.Elapsed;
            if (left <= TimeSpan.Zero) { skipped.Add(ids); continue; }
            using var limit = new CancellationTokenSource(left);
            // programa de console: não há contexto de sincronização para travar
            try { result.AddRange(compilation.WithAnalyzers([.. batch], new CompilationWithAnalyzersOptions(new AnalyzerOptions([]), (_, _, _) => { }, true, false)).GetAnalyzerDiagnosticsAsync(limit.Token).GetAwaiter().GetResult()); }
            catch (OperationCanceledException) { skipped.Add(ids); }
        }
        int matched = 0, confirmed = 0; var others = new List<Finding>();
        foreach (var d in result.Where(d => d.Location.IsInSource && Wanted(d.Id)).DistinctBy(d => (d.Id, d.Location)).OrderBy(d => d.Location.SourceTree!.FilePath).ThenBy(d => d.Location.SourceSpan.Start))
        {
            var at = d.Location.SourceTree!.GetRoot().FindNode(d.Location.SourceSpan, getInnermostNodeForTie: true);
            var tool = d.Id[0] switch { 'L' => "LinqContraband", 'D' => "Dapper.Advisor", 'E' => "EF Core Analyzers", _ => "VS Threading Analyzers" };
            var (file, line) = ws.Where(at);
            // SQL em constante da classe: o alcance é a classe, que contém a query que o usa
            var constant = at.AncestorsAndSelf().OfType<FieldDeclarationSyntax>().FirstOrDefault()?.Parent;
            // mesma regra na mesma instrução: só registra que outra ferramenta concorda
            var (first, last) = Lines(at.AncestorsAndSelf().FirstOrDefault(n => n is StatementSyntax or ArrowExpressionClauseSyntax) ?? at);
            if (constant != null) (first, last) = Lines(constant);
            if (Same.TryGetValue(d.Id, out var rule))
            {
                var twins = graph.Nodes.Values.SelectMany(n => n.Findings.Select((f, i) => (n, f, i))).Where(x => x.f.Rule == rule && x.f.File == file && x.f.Line >= first && x.f.Line <= last).ToList();
                if (twins.Count > 0) { foreach (var (n, f, i) in twins) n.Findings[i] = f with { Tool = $"{tool} {d.Id}", Link = d.Descriptor.HelpLinkUri }; confirmed++; continue; }
            }
            var finding = new Finding(d.Id, Severe.Contains(d.Id) ? "alta" : d.Severity == DiagnosticSeverity.Error ? "alta" : d.Severity == DiagnosticSeverity.Warning ? "media" : "baixa",
                Portuguese.GetValueOrDefault(d.Id) ?? d.GetMessage(), d.GetMessage(), file, line) { Tool = $"{tool} {d.Id}", Link = d.Descriptor.HelpLinkUri };
            var nodes = Place(at, file, first, last);
            if (nodes.Count == 0) others.Add(finding); else { matched++; foreach (var n in nodes) n.Add(finding); }
        }
        return (matched, confirmed, others, skipped);
    }

    private (int, int) Lines(SyntaxNode n) { var s = n.GetLocation().GetLineSpan(); return (s.StartLinePosition.Line + 1, s.EndLinePosition.Line + 1); }

    // Query na mesma instrução; senão as do método; senão o use case ou endpoint que contém o trecho
    private List<GraphNode> Place(SyntaxNode at, string file, int first, int last)
    {
        var here = graph.Nodes.Values.Where(n => n.Source?.StartsWith(file + ":") == true).Select(n => (n, line: int.Parse(n.Source![(file.Length + 1)..]))).ToList();
        List<GraphNode> In(int a, int b, bool leaf) => here.Where(x => x.line >= a && x.line <= b && x.n.Type is "dbquery" or "httpcall" == leaf).Select(x => x.n).ToList();
        var found = In(first, last, true);
        if (found.Count > 0) return found;
        var method = at.AncestorsAndSelf().FirstOrDefault(n => n is BaseMethodDeclarationSyntax or LocalFunctionStatementSyntax);
        if (method == null) return [];
        var (a, b) = Lines(method);
        found = In(a, b, false);
        return found.Count > 0 ? found : In(a, b, true);
    }

    private static List<DiagnosticAnalyzer> Load()
    {
        var list = new List<DiagnosticAnalyzer>();
        var dir = Path.Combine(AppContext.BaseDirectory, "rules");
        if (!Directory.Exists(dir)) return list;
        foreach (var dll in Directory.GetFiles(dir, "*.dll"))
        {
            Type?[] types;
            try { types = Assembly.LoadFrom(dll).GetTypes(); } catch (ReflectionTypeLoadException e) { types = e.Types; }
            foreach (var t in types.OfType<Type>().Where(t => !t.IsAbstract && typeof(DiagnosticAnalyzer).IsAssignableFrom(t) && t.GetConstructor(Type.EmptyTypes) != null))
            {
                var a = (DiagnosticAnalyzer)Activator.CreateInstance(t)!;
                if (a.SupportedDiagnostics.Any(d => Wanted(d.Id))) list.Add(a);
            }
        }
        return list;
    }
}
