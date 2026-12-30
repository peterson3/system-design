using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

// O que cada operação vira no grafo, e as regras de performance.
public partial class CodeWalker
{
    private string Location(SyntaxNode n) { var (f, l) = ws.Where(n); return $"{f}:{l}"; }
    private void Report(GraphNode node, string rule, string severity, string message, string fix, SyntaxNode at) { var (f, l) = ws.Where(at); node.Add(new Finding(rule, severity, message, fix, f, l)); }
    private static string Short(SyntaxNode n) { var t = Regex.Replace(n.ToString(), @"\s+", " "); return t.Length > 48 ? t[..47] + "…" : t; }

    private (string type, string method)? Owner(SyntaxNode n)
    {
        var type = n.Ancestors().OfType<TypeDeclarationSyntax>().FirstOrDefault()?.Identifier.Text;
        var method = n.Ancestors().Select(a => a switch { MethodDeclarationSyntax m => m.Identifier.Text, LocalFunctionStatementSyntax l => l.Identifier.Text, _ => null }).FirstOrDefault(x => x != null);
        return type == null ? null : (type, method ?? "ctor");
    }

    // Só endpoint e use case têm parâmetros de thread e lock; um job roda sozinho
    private static void Behave(GraphNode n, string key, object value) { if (n.Type is "endpoint" or "usecase") n.Config[key] = value; }

    // IApplicationDbContext → ApplicationDbContext
    private string? ContextBehind(string? name) => EfChain.Classes(ws).FirstOrDefault(c => EfChain.IsContext(c) && EfChain.Interfaces(c).Any(i => i.Name == name))?.Name;

    // ── Banco ──
    private GraphNode Database(string? context)
    {
        var contexts = EfChain.Classes(ws).Where(EfChain.IsContext).Select(c => c.Name).ToList();
        if (context == null || !contexts.Contains(context)) context = ContextBehind(context) ?? (contexts.Count == 1 ? contexts[0] : context);
        var db = graph.Node("db:" + (context ?? "sql"), dbType, context == null ? "Banco de dados" : Regex.Replace(context, "(Db)?Context$", "") + " (banco)");
        db.Config["latency"] = 1.0; // o tempo da query fica no nó da query
        db.Config["pool"] = settings.MaxPoolSize ?? 100;
        return db;
    }

    private readonly Dictionary<string, int> names = new();
    private GraphNode Query(string name, SyntaxNode at, Table? table, Ctx c, string op, string access, double returned, int joins, double cartesian, string? context = null, string? detail = null)
    {
        var id = "q:" + Location(at) + ":" + at.SpanStart + ":" + string.Join(",", c.Env.Values);
        var known = graph.Nodes.ContainsKey(id);
        var clash = known ? 0 : names[name] = names.GetValueOrDefault(name, -1) + 1;
        var q = graph.Node(id, "dbquery", clash > 0 ? $"{name} #{clash + 1}" : name);
        q.Source = Location(at);
        q.Detail = detail ?? Short(at);
        if (table != null) (q.Tables ??= new()).Add(table.Name);
        var rows = table?.Rows ?? 100_000;
        if (!known)
        {
            q.Config["op"] = op; q.Config["rows"] = rows; q.Config["access"] = access; q.Config["joins"] = joins; q.Config["cartesian"] = cartesian;
            q.Config["returned"] = Math.Min(returned, rows); q.Config["tracking"] = false;
            if (op == "write") q.Config["writeIndexes"] = table?.IndexCount ?? 2;
            if (table?.Entity != null) q.Config["rowKB"] = Math.Round(Math.Max(0.05, table.Entity.GetMembers().OfType<IPropertySymbol>().Sum(p => p.Type.SpecialType == SpecialType.System_String ? 0.06 : 0.008)), 2);
        }
        var runs = Math.Pow(LoopRuns, Math.Min(c.Loops, 3));
        if (c.Loops > 0)
        {
            q.Config["executions"] = Math.Max(runs, q.Config.TryGetValue("executions", out var e) ? Convert.ToDouble(e) : 1);
            q.Config["parallelRuns"] = c.Parallel;
            if (c.Parallel) Report(q, "ef-parallel", "alta", "Consultas em paralelo no mesmo escopo: DbContext não é thread-safe e lança exceção.", "Use IDbContextFactory por tarefa ou uma única query.", at);
            else if (op == "read") Report(q, "ef-n1", "alta", $"N+1: a query roda uma vez para cada item do laço (estimado em {runs:0}×).", "Busque tudo de uma vez: Where(x => ids.Contains(x.Id)), Include ou join.", at);
        }
        graph.Link(c.Owner.Id, q.Id, Math.Round(c.P * 100, 2), why: c.Why);
        graph.Link(q.Id, Database(context).Id, 100);
        return q;
    }

    private void Save(InvocationExpressionSyntax inv, ITypeSymbol context, string name, Ctx c)
    {
        writers.Add(c.Owner.Id);
        var q = Query($"{Owner(inv)?.type ?? "Main"}.SaveChanges", inv, null, c, "write", "seek", 1, 0, 1, context.Name);
        SavedChanges(q, c, inv);
        if (c.Loops > 0) Report(q, "ef-save-loop", "alta", "SaveChanges dentro de laço: uma ida ao banco e uma transação por item.", "Chame uma vez depois do laço ou use ExecuteUpdate.", inv);
        SyncIo(inv, name, q, c);
    }

    private void SyncIo(SyntaxNode at, string name, GraphNode n, Ctx c)
    {
        if (name.EndsWith("Async") || at.Ancestors().OfType<InvocationExpressionSyntax>().Any(i => i.ToString().Contains(name + "Async"))) return;
        Behave(c.Owner, "blocking", true);
        Report(n, "sync-io", "media", $"{name} síncrono segura a thread durante a ida ao banco.", $"Use {name}Async com await.", at);
    }

    // Sem --stats o volume é desconhecido: a gravidade não pode ser máxima
    private static string BySize(Table? t) => t?.Rows switch { null => "media", < 1000 => "baixa", _ => "alta" };

    private void EfOperation(EfChain q, ExpressionSyntax at, string terminal, Ctx c, SyntaxNode node)
    {
        var baseName = terminal.EndsWith("Async") ? terminal[..^5] : terminal;
        var table = schema.ByEntity.GetValueOrDefault(q.Entity);
        var write = baseName is "ExecuteUpdate" or "ExecuteDelete";
        if (write) writers.Add(c.Owner.Id);

        // filtro
        var predicates = q.Calls.Where(x => x.Name is "Where" || EfChain.Terminals.Contains(x.Name)).SelectMany(x => x.Node.ArgumentList.Arguments).Select(a => a.Expression).OfType<LambdaExpressionSyntax>().ToList();
        var columns = new List<(string name, bool equality)>(); var unusable = new List<(string column, string why, SyntaxNode at)>(); var byList = false;
        foreach (var l in predicates)
        {
            var p = l is SimpleLambdaExpressionSyntax s ? s.Parameter.Identifier.Text : (l as ParenthesizedLambdaExpressionSyntax)?.ParameterList.Parameters.FirstOrDefault()?.Identifier.Text;
            foreach (var m in l.DescendantNodes().OfType<MemberAccessExpressionSyntax>().Where(m => m.Expression is IdentifierNameSyntax i && i.Identifier.Text == p))
            {
                var col = m.Name.Identifier.Text; SyntaxNode up = m;
                if (m.Parent is MemberAccessExpressionSyntax { Name.Identifier.Text: var next } pm && pm.Expression == m)
                {
                    if (next is "Contains" or "EndsWith") { unusable.Add((col, $"{next} em {col} vira LIKE '%...' e varre a tabela", m)); continue; }
                    if (next is "ToLower" or "ToUpper" or "Trim" or "Date" or "Year" or "Month" or "Day" or "Substring" or "ToString") { unusable.Add((col, $"{next} sobre a coluna {col} impede o uso do índice", m)); continue; }
                    if (next is not ("Value" or "StartsWith" or "HasValue" or "Equals")) continue; // navegação
                }
                if (m.Ancestors().TakeWhile(a => a != l).OfType<InvocationExpressionSyntax>().FirstOrDefault() is { Expression: MemberAccessExpressionSyntax { Name.Identifier.Text: "Contains" } } inList && inList.ArgumentList.Span.Contains(m.Span)) { byList = true; columns.Add((col, false)); continue; }
                columns.Add((col, m.Ancestors().TakeWhile(a => a != l).OfType<BinaryExpressionSyntax>().FirstOrDefault()?.IsKind(SyntaxKind.EqualsExpression) == true));
            }
        }
        if (baseName == "Find") columns.Add(("Id", true));

        var one = baseName is "First" or "FirstOrDefault" or "Single" or "SingleOrDefault" or "Find" or "Last" or "LastOrDefault" or "Any" or "All" or "Count" or "LongCount" or "Sum" or "Min" or "Max" or "Average" || write;
        var known = table?.Known == true;
        var seek = baseName == "Find" || columns.Any(x => !known || table!.Indexed.Contains(x.name));
        var unique = columns.Any(x => x.equality && table?.Unique.Contains(x.name) == true);
        var access = seek ? "seek" : predicates.Count == 0 && (baseName is "First" or "FirstOrDefault" or "Any" || q.Has("Take")) ? "seek" : "scan";
        var rows = table?.Rows ?? 100_000;
        var take = q.Calls.Where(x => x.Name == "Take").Select(x => x.Node.ArgumentList.Arguments[0].Expression).Select(e => ws.Model(e).GetConstantValue(e) is { HasValue: true, Value: int v } ? v : 50).DefaultIfEmpty(0).Min();
        var returned = one || unique ? 1 : take > 0 ? take : byList ? 10 : columns.Count > 0 || q.Has("GroupBy") ? 100 : unusable.Count > 0 ? Math.Max(1, rows * 0.01) : rows;

        // Includes
        var includes = q.Calls.Where(x => x.Name is "Include" or "ThenInclude").ToList();
        var collections = 0;
        foreach (var inc in includes)
        {
            var member = inc.Node.ArgumentList.Arguments.FirstOrDefault()?.Expression.DescendantNodesAndSelf().OfType<MemberAccessExpressionSyntax>().LastOrDefault();
            if (member == null) continue;
            var t = ws.Model(member).GetTypeInfo(member).Type is { TypeKind: not TypeKind.Error } known0 ? known0 : (table?.Entity?.GetMembers(member.Name.Identifier.Text).FirstOrDefault() as IPropertySymbol)?.Type;
            if (t is INamedTypeSymbol { TypeArguments.Length: 1 } && t.SpecialType != SpecialType.System_String) collections++;
        }
        var split = q.Has("AsSplitQuery") || ws.Mentions("QuerySplittingBehavior.SplitQuery");
        var projected = q.Has("Select", "ProjectTo", "SelectMany", "GroupBy");
        var joins = includes.Count + q.Calls.Count(x => x.Name is "Join" or "GroupJoin" or "SelectMany" or "LeftJoin");
        if (projected) { joins -= includes.Count; collections = 0; }

        var who = Owner(at);
        var opName = who == null ? q.Entity : who.Value.type.Contains("Repositor") || who.Value.type.EndsWith("Dao") || who.Value.type.EndsWith("Queries") ? $"{who.Value.type}.{who.Value.method}" : UseCaseName.IsMatch(who.Value.type) ? $"{who.Value.type}: {q.Entity}" : $"{who.Value.type}.{who.Value.method}: {q.Entity}";
        if (c.Env.Count > 0) opName += $"<{string.Join(",", c.Env.Values)}>";
        var n = Query(opName, at, table, c, write ? "write" : "read", access, returned, joins, split ? 1 : Math.Min(1000, Math.Pow(10, collections)), q.Context?.Name);

        if (write && table != null) AddStep(c.Owner, NewStep("sql", [new TableUse(table.Name, baseName == "ExecuteDelete" ? "delete" : "update")], c, at, n.Id, access == "scan"));

        // Regras
        if (collections >= 2 && !split) Report(n, "ef-cartesian", "alta", $"{collections} Includes de coleção na mesma query multiplicam as linhas (explosão cartesiana).", "Use AsSplitQuery() ou projete com Select.", at);
        foreach (var u in unusable) Report(n, "ef-non-sargable", access == "scan" ? "alta" : "baixa", u.why + ".", "Compare a coluna sem função, use prefixo (StartsWith), coluna computada indexada ou índice full-text.", u.at);
        if (known && access == "scan" && columns.Count > 0) Report(n, "ef-no-index", BySize(table), $"Filtro por {string.Join(", ", columns.Select(x => x.name).Distinct())} sem índice conhecido em {table!.Name}: varre {rows.ToString("N0").Replace(',', '.')} registros.", $"Crie um índice em {table.Name}({columns[0].name}).", at);
        if (!one && take == 0 && !unique && !byList && !q.Has("GroupBy"))
        {
            if (predicates.Count == 0) Report(n, "ef-unbounded", BySize(table), $"Carrega a tabela {table?.Name ?? q.Entity} inteira para a memória.", "Filtre e pagine (Where + Take).", at);
            else Report(n, "ef-no-page", "media", "Lista sem limite: o tamanho da resposta cresce com a base.", "Adicione Take/paginação.", at);
        }
        if (q.Has("Skip") && !q.Has("OrderBy", "OrderByDescending", "Order", "OrderDescending")) Report(n, "ef-page-order", "media", "Skip/Take sem OrderBy: a ordem não é garantida e páginas podem repetir itens.", "Ordene por uma chave única.", at);
        if (q.Has("Skip")) Report(n, "ef-offset", "baixa", "Paginação por Skip lê e descarta todas as páginas anteriores.", "Para páginas profundas, pagine pela última chave (keyset).", at);
        if (q.Has("FromSqlRaw") && q.Calls.First(x => x.Name == "FromSqlRaw").Node.ArgumentList.Arguments.FirstOrDefault()?.Expression is InterpolatedStringExpressionSyntax or BinaryExpressionSyntax) Report(n, "sql-injection", "alta", "SQL montado por concatenação em FromSqlRaw.", "Use FromSqlInterpolated ou parâmetros.", at);
        foreach (var inc in projected ? [] : includes)
        {
            var nav = inc.Node.ArgumentList.Arguments.FirstOrDefault()?.Expression.DescendantNodesAndSelf().OfType<MemberAccessExpressionSyntax>().LastOrDefault()?.Name.Identifier.Text;
            if (nav != null && navigationUse.GetValueOrDefault(nav) == 0) Report(n, "ef-include-unused", "baixa", $"{nav} é carregado com Include, mas nenhum código do repositório o acessa.", "Se só aparece na serialização, projete com Select. Se não é usado (nem para exclusão em cascata), remova e carregue sob demanda.", at);
        }
        if (projected && includes.Count > 0) Report(n, "ef-include-ignored", "baixa", "Include junto de Select é ignorado pelo EF.", "Remova o Include.", at);
        if (!write && !projected && !q.Has("AsNoTracking", "AsNoTrackingWithIdentityResolution") && !ws.Mentions("QueryTrackingBehavior.NoTracking") && baseName is not ("Any" or "All" or "Count" or "LongCount" or "Sum" or "Min" or "Max" or "Average")) Track(n, c.Owner, at);
        if (!known) Report(n, "schema-unknown", "baixa", $"Índices de {q.Entity} não foram encontrados; o acesso foi suposto por índice.", "Informe volumes e índices com --stats.", at);
        if (evaluated.Add(n.Id)) ClientEvaluation(at, n);
        if (baseName is "Count" or "LongCount" && at.Parent is BinaryExpressionSyntax { Right: LiteralExpressionSyntax { Token.ValueText: "0" } } or ParenthesizedExpressionSyntax { Parent: BinaryExpressionSyntax { Right: LiteralExpressionSyntax { Token.ValueText: "0" } } }
            || baseName is "Count" && at.Parent is AwaitExpressionSyntax { Parent: BinaryExpressionSyntax { Right: LiteralExpressionSyntax { Token.ValueText: "0" } } }) Report(n, "ef-count-any", "baixa", "Count() > 0 conta todas as linhas só para saber se existe alguma.", "Use Any().", at);
        if (node is not ForEachStatementSyntax) SyncIo(at, terminal, n, c);
        if (c.Parallel && c.Loops == 0) Report(n, "ef-parallel", "alta", "DbContext usado em paralelo.", "Use IDbContextFactory.", at);
    }

    private readonly HashSet<string> evaluated = new();

    // ToListAsync() seguido de Where/First/Count em memória, direto ou pela variável (inclusive de quem chamou o repositório)
    private void ClientEvaluation(ExpressionSyntax at, GraphNode n)
    {
        const string late = "^(Where|First|FirstOrDefault|Single|SingleOrDefault|Any|Count|Sum|Skip|Take|OrderBy|OrderByDescending)$";
        if (!Regex.IsMatch(((at as InvocationExpressionSyntax)?.Expression as MemberAccessExpressionSyntax)?.Name.Identifier.Text ?? "", "^(ToList|ToArray|AsEnumerable)")) return;
        SyntaxNode x = at;
        while (x.Parent is AwaitExpressionSyntax or ParenthesizedExpressionSyntax) x = x.Parent;
        SyntaxNode? found = x.Parent is MemberAccessExpressionSyntax ma && Regex.IsMatch(ma.Name.Identifier.Text, late) ? ma : LateUse(x);
        if (found == null && x.Ancestors().FirstOrDefault(a => a is MethodDeclarationSyntax) is MethodDeclarationSyntax method && (x.Parent is ReturnStatementSyntax or ArrowExpressionClauseSyntax))
            foreach (var call in ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<InvocationExpressionSyntax>()).Where(i => (i.Expression as MemberAccessExpressionSyntax)?.Name.Identifier.Text == method.Identifier.Text))
            {
                SyntaxNode y = call;
                while (y.Parent is AwaitExpressionSyntax or ParenthesizedExpressionSyntax) y = y.Parent;
                if ((found = y.Parent is MemberAccessExpressionSyntax cm && Regex.IsMatch(cm.Name.Identifier.Text, late) ? cm : LateUse(y)) != null) break;
            }
        if (found != null) Report(n, "ef-client-eval", "alta", "Os dados são trazidos para a memória e só depois filtrados ou contados.", "Mova o filtro para antes do ToList, para rodar no banco.", found);

        static SyntaxNode? LateUse(SyntaxNode value)
        {
            if (value.Parent is not EqualsValueClauseSyntax { Parent: VariableDeclaratorSyntax v }) return null;
            var scope = v.Ancestors().OfType<BlockSyntax>().FirstOrDefault();
            return scope?.DescendantNodes().OfType<MemberAccessExpressionSyntax>().FirstOrDefault(m => m.Expression is IdentifierNameSyntax i && i.Identifier.Text == v.Identifier.Text
                && m.Parent is InvocationExpressionSyntax && Regex.IsMatch(m.Name.Identifier.Text, "^(Where|First|FirstOrDefault|Single|SingleOrDefault|Skip|Take)$"));
        }
    }

    private void Sql(InvocationExpressionSyntax inv, ExpressionSyntax? text, string name, Ctx c, bool procedure = false)
    {
        var sql = Text(text, 0);
        if (sql != null && (procedure || !Regex.IsMatch(sql.Trim(), @"\s"))) { procedure = true; if (schema.Procedures.TryGetValue(Schema.Clean(sql), out var p)) sql = p; else sql = null; }
        var who = Owner(inv);
        var label = $"{who?.type ?? "SQL"}.{who?.method ?? name}";
        if (sql == null)
        {
            var u = Query(label, inv, null, c, name.StartsWith("Execute") ? "write" : "read", "seek", 10, 0, 1);
            Report(u, "sql-unknown", "baixa", procedure ? "Stored procedure cujo texto não está no repositório." : "O texto do SQL é montado em tempo de execução e não pôde ser lido.", "Ajuste acesso, joins e volumes manualmente.", inv);
            return;
        }
        var info = SqlText.Analyze(sql, schema);
        if (info.IsWrite) writers.Add(c.Owner.Id);
        var table = info.Table == null ? null : schema.Find(info.Table);
        var rows = table?.Rows ?? 100_000;
        var single = info.Single || Regex.IsMatch(name, "First|Single|Scalar");
        var returned = single ? 1 : info.Top ?? (info.Access == "scan" ? Math.Max(1, rows * 0.01) : 100);
        var q = Query(label, inv, table, c, info.IsWrite ? "write" : "read", info.Access, returned, info.Joins, 1, null, Regex.Replace(sql, @"\s+", " ").Trim());
        q.Config["lockHint"] = info.LockHint;
        SqlSteps(sql, info, q, c, inv);
        foreach (var t in SqlText.Tables(sql)) (q.Tables ??= new()).Add(t);
        foreach (var (rule, severity, message, fix) in info.Issues) Report(q, rule, severity, message, fix, text ?? inv);
        if (text is InterpolatedStringExpressionSyntax s && s.Contents.OfType<InterpolationSyntax>().Any(i => !ws.Model(i.Expression).GetConstantValue(i.Expression).HasValue) && !name.Contains("Interpolated") && name is not ("ExecuteSqlAsync" or "ExecuteSql" or "SqlQuery"))
            Report(q, "sql-injection", "alta", "Valores interpolados no texto do SQL: risco de injeção e um plano de execução por valor.", "Passe parâmetros (@valor).", text);
        SyncIo(inv, name, q, c);
    }

    private string? Text(ExpressionSyntax? e, int depth)
    {
        if (e == null || depth > 5) return null;
        var m = ws.Model(e);
        if (m.GetConstantValue(e) is { HasValue: true, Value: string s }) return s;
        switch (e)
        {
            case InterpolatedStringExpressionSyntax i: return string.Concat(i.Contents.Select(x => x is InterpolatedStringTextSyntax t ? t.TextToken.ValueText : x is InterpolationSyntax p ? Text(p.Expression, depth + 1) ?? "@p" : ""));
            case BinaryExpressionSyntax { RawKind: (int)SyntaxKind.AddExpression } b: return (Text(b.Left, depth + 1) ?? "@p") + (Text(b.Right, depth + 1) ?? "@p");
            case ObjectCreationExpressionSyntax o: return Text(o.ArgumentList?.Arguments.FirstOrDefault()?.Expression, depth + 1); // CommandDefinition, SqlCommand
        }
        return m.GetSymbolInfo(e).Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() switch
        {
            VariableDeclaratorSyntax v => Text(v.Initializer?.Value, depth + 1),
            PropertyDeclarationSyntax p => Text(p.ExpressionBody?.Expression ?? p.Initializer?.Value, depth + 1),
            _ => null,
        };
    }

    private ExpressionSyntax? CommandText(ExpressionSyntax command)
    {
        var decl = ws.Model(command).GetSymbolInfo(command).Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() as VariableDeclaratorSyntax;
        if (decl?.Initializer?.Value is BaseObjectCreationExpressionSyntax { ArgumentList.Arguments: [var first, ..] }) return first.Expression;
        return command.Ancestors().OfType<BlockSyntax>().LastOrDefault()?.DescendantNodes().OfType<AssignmentExpressionSyntax>().FirstOrDefault(a => a.Left.ToString() == command + ".CommandText")?.Right;
    }

    // ── Cache ──
    private string? CacheKind(ExpressionSyntax e) => ws.Model(e).GetTypeInfo(e).Type?.Name switch
    {
        "IDistributedCache" => ws.Mentions("AddDistributedMemoryCache") && !ws.Mentions("AddStackExchangeRedisCache") ? "memorycache" : "redis",
        "IMemoryCache" or "MemoryCache" => "memorycache",
        "HybridCache" or "IFusionCache" => ws.Mentions("AddStackExchangeRedisCache") ? "redis" : "memorycache",
        "IDatabase" or "IDatabaseAsync" or "IServer" when ws.Mentions("StackExchange.Redis") => "redis",
        _ => null,
    };
    private bool CacheRead(ExpressionSyntax e) => e.DescendantNodesAndSelf().OfType<InvocationExpressionSyntax>().Any(i => i.Expression is MemberAccessExpressionSyntax m && CacheKind(m.Expression) != null);
    private GraphNode CacheNode(string kind) => graph.Node("cache:" + kind, kind, kind == "redis" ? "Redis" : "Cache em memória");

    private void CacheOperation(InvocationExpressionSyntax inv, string name, string kind, Ctx c)
    {
        var node = CacheNode(kind);
        var isSet = Regex.IsMatch(name, "^(Set|StringSet|HashSet|CreateEntry)") && !name.StartsWith("SetContains");
        if (!isSet) graph.Link(c.Owner.Id, node.Id, c.P * 100, why: c.Why);
        if (Regex.IsMatch(name, "^(Get|StringGet|HashGet|TryGet)") && !name.StartsWith("GetOr"))
        {
            // a variável que recebeu o cache decide quem é hit e quem é miss
            var target = inv.Ancestors().TakeWhile(a => a is not StatementSyntax).OfType<VariableDeclaratorSyntax>().FirstOrDefault()?.Identifier.Text
                ?? (inv.Ancestors().OfType<AssignmentExpressionSyntax>().FirstOrDefault()?.Left as IdentifierNameSyntax)?.Identifier.Text;
            if (target != null) body.CacheVars.Add(target);
            foreach (var o in inv.ArgumentList.Arguments.Where(a => a.RefKindKeyword.IsKind(SyntaxKind.OutKeyword)).Select(a => a.Expression).OfType<DeclarationExpressionSyntax>()) body.CacheVars.Add(o.Designation.ToString());
        }
        if (name is "Keys" or "KeysAsync") Report(node, "redis-keys", "alta", "Varredura de chaves do Redis bloqueia o servidor.", "Mantenha um índice (Set) com as chaves.", inv);
        var text = inv.ToString();
        if ((isSet || name.StartsWith("GetOrCreate")) && !Regex.IsMatch(text, "Expir|TimeSpan|From(Seconds|Minutes|Hours|Days)|ption|ttl", RegexOptions.IgnoreCase))
            Report(node, "cache-no-ttl", "media", "Valor gravado no cache sem expiração.", "Defina AbsoluteExpirationRelativeToNow para não servir dado velho nem crescer sem limite.", inv);
        if (kind == "redis" && c.Loops > 0) Report(node, "cache-loop", "media", "Acesso ao Redis dentro de laço: uma ida à rede por item.", "Use MGET (StringGet com várias chaves) ou pipeline.", inv);
        if (isSet && kind == "redis" && c.Why == "cache miss") Report(node, "cache-stampede", "baixa", "Quando a chave expira, várias requisições recalculam o mesmo valor ao mesmo tempo.", "Use HybridCache (.NET 9+) ou FusionCache, que agrupam as chamadas.", inv);
    }

    // ── Integrações ──
    private GraphNode Integration(InvocationExpressionSyntax inv, string name, string client, Ctx c)
    {
        var call = graph.Node("http:" + name + (c.Loops > 0 ? "@" + Location(inv) : ""), "httpcall", c.Loops > 0 ? name + " (laço)" : name);
        call.Source ??= Location(inv);
        call.Route ??= Route(inv);
        var ext = graph.Node("ext:" + client, "thirdparty", Regex.Replace(Regex.Replace(client, "^I(?=[A-Z])", ""), "(Client|Api|Gateway|Integration)$", "") is { Length: > 0 } s ? s + " (externo)" : client);
        ext.Config["jitter"] = 20; ext.Config["errorRate"] = 0.5; ext.Config["slowPct"] = 1; ext.Config["capacity"] = 5000;
        var (timeout, resilient) = HttpSetup(client);
        call.Config["timeout"] = timeout ?? 100_000;
        if (resilient) { call.Config["retries"] = 3; call.Config["breaker"] = true; }
        else Report(call, "http-no-resilience", "media", "Chamada HTTP sem retry nem circuit breaker configurados.", "Adicione AddStandardResilienceHandler() (Microsoft.Extensions.Http.Resilience).", inv);
        if (timeout == null) Report(call, "http-timeout", "media", "Sem timeout explícito: vale o padrão de 100 s do HttpClient, e requisições lentas se acumulam.", "Defina um timeout menor que o SLA do endpoint.", inv);
        if (c.Loops > 0)
        {
            call.Config["executions"] = Math.Pow(LoopRuns, Math.Min(c.Loops, 3)); call.Config["parallelRuns"] = c.Parallel;
            Report(call, "http-n1", c.Parallel ? "media" : "alta", c.Parallel ? "Uma chamada HTTP por item, em paralelo e sem limite." : "Uma chamada HTTP por item do laço, em sequência.", c.Parallel ? "Limite com Parallel.ForEachAsync(MaxDegreeOfParallelism)." : "Use um endpoint em lote ou Parallel.ForEachAsync com limite.", inv);
        }
        if (c.InTransaction) Report(call, "http-in-transaction", "alta", "Chamada HTTP com transação de banco aberta: os locks duram o tempo da integração.", "Chame a integração antes de abrir a transação.", inv);
        graph.Link(c.Owner.Id, call.Id, Math.Round(c.P * 100, 2), why: c.Why);
        graph.Link(call.Id, ext.Id, 100);
        if (c.Once) body.Integrations.Add((inv, name));
        return call;
    }

    // [Get("/x/{id}")] do Refit ou http.GetAsync($"/x/{id}")
    private string? Route(InvocationExpressionSyntax inv)
    {
        var info = ws.Model(inv).GetSymbolInfo(inv);
        var method = (info.Symbol ?? info.CandidateSymbols.FirstOrDefault()) as IMethodSymbol;
        foreach (var a in method?.OriginalDefinition.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).OfType<MethodDeclarationSyntax>().SelectMany(m => m.AttributeLists).SelectMany(l => l.Attributes) ?? [])
            if (Regex.Match(a.Name.ToString(), @"(?:^|\.)(Get|Post|Put|Patch|Delete)(Attribute)?$") is { Success: true } m && a.ArgumentList?.Arguments.FirstOrDefault()?.Expression is { } path && Clean(m.Groups[1].Value, Text(path, 0)) is { } route) return route;
        var name = (inv.Expression as MemberAccessExpressionSyntax)?.Name.Identifier.Text ?? "";
        return Regex.Match(name, "^(Get|Post|Put|Patch|Delete)") is { Success: true } v ? Clean(v.Value, Text(inv.ArgumentList.Arguments.FirstOrDefault()?.Expression, 0)) : null;

        static string? Clean(string verb, string? path)
        {
            if (path == null) return null;
            path = Regex.Replace(path, @"^(\w+://[^/]+|@p(?=/))|\?.*$", "").Trim('/');
            return path is "" or "@p" ? null : $"{verb.ToUpperInvariant()} /{Regex.Replace(path, "@p", "{p}")}";
        }
    }

    private readonly Dictionary<string, (int? timeout, bool resilient)> httpSetups = new();
    private (int? timeout, bool resilient) HttpSetup(string client) => httpSetups.TryGetValue(client, out var s) ? s : httpSetups[client] = FindHttpSetup(client);
    private (int? timeout, bool resilient) FindHttpSetup(string client)
    {
        foreach (var inv in ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<GenericNameSyntax>()).Where(g => g.Identifier.Text is "AddHttpClient" or "AddRefitClient" && g.TypeArgumentList.Arguments.Any(a => a.ToString().Split('.').Last() == client)))
        {
            var statement = inv.Ancestors().OfType<StatementSyntax>().FirstOrDefault()?.ToString() ?? "";
            int? timeout = null;
            var m = Regex.Match(statement, @"From(Seconds|Milliseconds|Minutes)\(\s*(.+?)\)\s*[;,)}]");
            if (m.Success)
            {
                var raw = m.Groups[2].Value;
                var key = Regex.Match(raw, @"""([\w:]+)""");
                if (double.TryParse(key.Success ? settings.Get(key.Groups[1].Value) : raw, System.Globalization.CultureInfo.InvariantCulture, out var v))
                    timeout = (int)(v * m.Groups[1].Value switch { "Milliseconds" => 1, "Minutes" => 60000, _ => 1000 });
            }
            return (timeout, Regex.IsMatch(statement, "PolicyHandler|ErrorPolicy|ResilienceHandler"));
        }
        return (null, hasResilience && ws.Mentions("ConfigureHttpClientDefaults"));
    }

    // Duas integrações aguardadas em sequência, sem que a segunda use o resultado da primeira
    private void SequentialIntegrations(GraphNode owner)
    {
        for (var i = 1; i < body.Integrations.Count; i++)
        {
            var (a, an) = body.Integrations[i - 1]; var (b, bn) = body.Integrations[i];
            if (a.SyntaxTree != b.SyntaxTree || a.ToString() == b.ToString() || !a.Ancestors().Any(x => x is AwaitExpressionSyntax) || a.Ancestors().OfType<StatementSyntax>().First() == b.Ancestors().OfType<StatementSyntax>().First()) continue;
            var variable = a.Ancestors().OfType<VariableDeclaratorSyntax>().FirstOrDefault()?.Identifier.Text;
            var block = a.Ancestors().OfType<BlockSyntax>().FirstOrDefault();
            var used = variable != null && block != null && block.DescendantNodes().OfType<IdentifierNameSyntax>().Any(x => x.Identifier.Text == variable && x.SpanStart > a.Span.End && x.SpanStart <= b.Span.End);
            if (variable != null && !used) Report(owner, "http-sequential", "media", $"{an} e {bn} são aguardadas em sequência, mas são independentes.", "Dispare as duas e use Task.WhenAll.", b);
        }
    }

    private GraphNode Broker(string message)
    {
        var n = graph.Node("mq:" + message, broker, message);
        foreach (var e in graph.Entries.Where(e => e.Via == n.Id)) e.Linked = true;
        return n;
    }
    public string BrokerFor(string message) => graph.Node("mq:" + message, broker, message).Id;

    // ── Locks ──
    private void Locked(SyntaxNode at, SyntaxNode? region, string kind, int keys, string what, Ctx c, bool visit = true)
    {
        var before = graph.Changes;
        if (visit) Visit(region, c);
        var io = region?.DescendantNodes().Any(n => n is AwaitExpressionSyntax && n.SpanStart > at.SpanStart) == true || graph.Changes > before;
        Behave(c.Owner, "lock", kind); Behave(c.Owner, "lockKeys", keys); Behave(c.Owner, "lockMs", io ? 50 : 0.1);
        if (keys == 1 && io) Report(c.Owner, "lock-io", "alta", $"{what} global mantido durante I/O: as requisições passam uma por vez{(kind == "process" ? " em cada pod" : " em todo o cluster")}.", "Trave por chave (id do registro), tire o I/O de dentro do lock ou use concorrência otimista.", at);
        else if (keys == 1) Report(c.Owner, "lock-global", "baixa", $"{what} em memória: trecho curto, mas serializa as threads.", "Avalie ConcurrentDictionary ou Interlocked.", at);
        if (kind == "process" && io) Report(c.Owner, "lock-process", "media", "O lock vale só dentro de um pod; com várias réplicas não garante exclusividade.", "Se a exclusividade é regra de negócio, use lock distribuído ou restrição no banco.", at);
    }

    private int SemaphoreSlots(ExpressionSyntax receiver)
    {
        var decl = ws.Model(receiver).GetSymbolInfo(receiver).Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() as VariableDeclaratorSyntax;
        return decl?.Initializer?.Value is BaseObjectCreationExpressionSyntax { ArgumentList.Arguments: [var a, ..] } && ws.Model(a).GetConstantValue(a.Expression) is { HasValue: true, Value: int n } ? Math.Max(1, n) : 1;
    }
}
