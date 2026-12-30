using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

/// <summary>Contexto de execução de um trecho: quem o chamou, com que chance e quantas vezes.</summary>
public record Ctx(GraphNode Owner, double P, int Loops, bool Parallel, int Tx, IReadOnlyDictionary<string, string> Env, IReadOnlyList<ISymbol> Stack, string? Why)
{
    public bool Once => Loops == 0 && P > 0.99;
    public bool InTransaction => Tx != 0;
}

/// <summary>Segue cada requisição do endpoint até banco, cache, filas e integrações, montando o grafo e os achados.</summary>
public partial class CodeWalker(Workspace ws, Schema schema, Settings settings, Graph graph)
{
    private const double Branch = 0.5, CacheMiss = 0.2, Rare = 0.02;
    private const int LoopRuns = 10;

    // Estado do corpo de método em análise
    private class Body
    {
        public HashSet<string> CacheVars = new();
        public bool Miss;
        public int Tx; // transação aberta neste corpo
        public HashSet<int> Closed = new();
        public List<(InvocationExpressionSyntax node, string name)> Integrations = new();
    }
    private Body body = new();
    private readonly HashSet<string> writers = new();                    // donos que gravam (SaveChanges)
    private readonly Dictionary<string, HashSet<(GraphNode query, SyntaxNode at)>> tracked = new(); // por dono
    private readonly Dictionary<string, List<IMethodSymbol>> handlers = new();
    private Dictionary<string, int> navigationUse = new();
    private bool lazyProxies, hasResilience;
    private string dbType = "sqlserver", broker = "rabbitmq";

    public void Run()
    {
        lazyProxies = ws.Mentions("UseLazyLoadingProxies");
        hasResilience = Regex.IsMatch(ws.AllText, @"AddPolicyHandler|AddTransientHttpErrorPolicy|AddStandardResilienceHandler|AddResilienceHandler");
        dbType = Regex.IsMatch(ws.AllText, @"UseNpgsql|NpgsqlConnection") ? "postgres" : Regex.IsMatch(ws.AllText, @"UseMySql|UseMySQL|MySqlConnection") ? "mysql"
            : Regex.IsMatch(ws.AllText, @"UseOracle|OracleConnection") ? "oracle" : "sqlserver";
        broker = Regex.IsMatch(ws.AllText, @"UsingRabbitMq|using RabbitMQ") ? "rabbitmq" : Regex.IsMatch(ws.AllText, @"using Confluent\.Kafka|AddRider") ? "kafka"
            : Regex.IsMatch(ws.AllText, @"UsingAzureServiceBus|Azure\.Messaging|UsingAmazonSqs|Amazon\.SQS") ? "sqs" : "queue";
        navigationUse = ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<MemberAccessExpressionSyntax>())
            .Where(m => !m.Ancestors().OfType<InvocationExpressionSyntax>().Any(i => i.Expression is MemberAccessExpressionSyntax { Name.Identifier.Text: "Include" or "ThenInclude" or "HasOne" or "HasMany" or "WithMany" or "WithOne" or "HasForeignKey" }))
            .GroupBy(m => m.Name.Identifier.Text).ToDictionary(g => g.Key, g => g.Count());
        IndexHandlers();
        new EntryPoints(ws, this, graph).Discover();
        CleanSteps();
        Messaging();
        foreach (var t in tracked.Values.SelectMany(t => t)) t.query.Config["tracking"] = true;
        foreach (var (q, at) in tracked.Where(t => !t.Key.StartsWith('~') && !writers.Contains(t.Key)).SelectMany(t => t.Value))
        {
            Report(q, "ef-tracking", "media", "Consulta só de leitura com change tracking ligado.", "Adicione AsNoTracking() ou projete para um DTO com Select.", at);
        }
    }

    // ── Handlers (MediatR, MassTransit, NServiceBus, próprios) ──
    private void IndexHandlers()
    {
        foreach (var c in EfChain.Classes(ws).Where(c => !c.IsAbstract))
            foreach (var i in EfChain.Interfaces(c).Where(i => i.TypeArguments.Length > 0 && Regex.IsMatch(i.Name, @"Handler$|^IConsumer$|^IHandleMessages$|UseCase$|Interactor$")))
                foreach (var m in Members(c).Where(m => m.Parameters.Length > 0 && Regex.IsMatch(m.Name, "^(Handle|Consume|Execute|Run)")))
                    if (m.Parameters[0].Type.ToDisplayString().Contains(i.TypeArguments[0].Name)) Register(i.TypeArguments[0], m);
        foreach (var c in EfChain.Classes(ws).Where(c => c.Name.EndsWith("Handler") && !c.IsAbstract)) // Wolverine e afins: por convenção
            foreach (var m in c.GetMembers().OfType<IMethodSymbol>().Where(m => m.Name is "Handle" or "HandleAsync" && m.Parameters.Length > 0)) Register(m.Parameters[0].Type, m);
        // inclui o Handle herdado de uma base genérica, já com os tipos concretos
        static IEnumerable<IMethodSymbol> Members(INamedTypeSymbol c)
        {
            for (INamedTypeSymbol? t = c; t is { SpecialType: SpecialType.None }; t = t.BaseType) foreach (var m in t.GetMembers().OfType<IMethodSymbol>().Where(m => !m.IsAbstract)) yield return m;
        }
        void Register(ITypeSymbol message, IMethodSymbol m)
        {
            var list = handlers.TryGetValue(message.ToDisplayString(), out var l) ? l : handlers[message.ToDisplayString()] = new();
            if (!list.Contains(m, SymbolEqualityComparer.Default)) list.Add(m);
        }
    }

    // ── Percurso ──
    public void Enter(GraphNode owner, SyntaxNode bodyNode, ISymbol? symbol = null)
    {
        partial.Clear();
        VisitBody(bodyNode, new Ctx(owner, 1, 0, false, 0, new Dictionary<string, string>(), symbol == null ? [] : [symbol], null));
    }

    private Body VisitBody(SyntaxNode node, Ctx c)
    {
        var outer = body; body = new Body();
        Visit(node, c);
        SequentialIntegrations(c.Owner);
        var done = body;
        body = outer;
        return done;
    }

    private static bool EndsFlow(StatementSyntax s) => s is ReturnStatementSyntax or ThrowStatementSyntax || s is BlockSyntax { Statements: [.., ReturnStatementSyntax or ThrowStatementSyntax] };
    private bool TestsCache(ExpressionSyntax e) => body.CacheVars.Count > 0 && e.DescendantNodesAndSelf().OfType<IdentifierNameSyntax>().Any(i => body.CacheVars.Contains(i.Identifier.Text))
        || e.DescendantNodesAndSelf().OfType<InvocationExpressionSyntax>().Any(i => i.Expression is MemberAccessExpressionSyntax m && m.Name.Identifier.Text.StartsWith("TryGet") && CacheKind(m.Expression) != null);
    private static bool MeansMiss(ExpressionSyntax e)
    {
        var t = e.ToString();
        return !Regex.IsMatch(t, @"!=\s*null|is\s+not\s+null|is\s*\{|^!string|HasValue") && (Regex.IsMatch(t, @"==\s*null|is\s+null|IsNull|^!|IsNullOrEmpty") || t.StartsWith('!'));
    }

    private void Children(SyntaxNode n, Ctx c) { foreach (var x in n.ChildNodes()) Visit(x, Adjust(c)); }
    private Ctx Adjust(Ctx c) => c.Tx != 0 && !body.Closed.Contains(c.Tx) ? c : c with { Tx = body.Tx };

    private void Visit(SyntaxNode? n, Ctx c)
    {
        switch (n)
        {
            case null or TypeSyntax and not NameSyntax or LocalFunctionStatementSyntax: return;
            case BlockSyntax block:
                foreach (var s in block.Statements)
                {
                    Visit(s, Adjust(body.Miss ? c with { P = c.P * CacheMiss, Why = "cache miss" } : c));
                }
                return;
            case IfStatementSyntax i:
            {
                Visit(i.Condition, c);
                if (TestsCache(i.Condition))
                {
                    var miss = MeansMiss(i.Condition);
                    Visit(i.Statement, c with { P = c.P * (miss ? CacheMiss : 1), Why = miss ? "cache miss" : c.Why });
                    if (i.Else != null) Visit(i.Else.Statement, c with { P = c.P * (miss ? 1 : CacheMiss), Why = miss ? c.Why : "cache miss" });
                    if (!miss && EndsFlow(i.Statement)) body.Miss = true; // o restante só roda no miss
                    return;
                }
                var branch = c with { P = c.P * Branch, Why = "if " + Short(i.Condition) };
                Visit(i.Statement, branch);
                if (i.Else != null) Visit(i.Else.Statement, branch with { Why = "else de " + Short(i.Condition) });
                return;
            }
            case SwitchStatementSyntax s:
                Visit(s.Expression, c);
                foreach (var sec in s.Sections) foreach (var st in sec.Statements) Visit(st, c with { P = c.P / s.Sections.Count, Why = Short(sec.Labels[0]).TrimEnd(':') });
                return;
            case SwitchExpressionSyntax s:
                Visit(s.GoverningExpression, c);
                foreach (var a in s.Arms) Visit(a.Expression, c with { P = c.P / s.Arms.Count, Why = "caso " + Short(a.Pattern) });
                return;
            case ConditionalExpressionSyntax t:
                Visit(t.Condition, c);
                Visit(t.WhenTrue, c with { P = c.P * Branch, Why = Short(t.Condition) }); Visit(t.WhenFalse, c with { P = c.P * Branch, Why = "senão de " + Short(t.Condition) });
                return;
            case BinaryExpressionSyntax { RawKind: (int)SyntaxKind.CoalesceExpression } b:
                Visit(b.Left, c);
                Visit(b.Right, c with { P = c.P * (CacheRead(b.Left) || TestsCache(b.Left) ? CacheMiss : Branch), Why = "valor ausente" });
                return;
            case CatchClauseSyntax k: Visit(k.Block, c with { P = c.P * Rare, Why = "catch" }); return;
            case ForEachStatementSyntax f:
                Visit(f.Expression, c);
                if (EfChain.Collect(ws, f.Expression, c.Env) is { } q && !q.Calls.Any(x => EfChain.Terminals.Contains(x.Name))) EfOperation(q, f.Expression, "ToList", c, f);
                Visit(f.Statement, c with { Loops = c.Loops + 1 });
                return;
            case ForStatementSyntax f: Visit(f.Declaration, c); Visit(f.Statement, c with { Loops = c.Loops + 1 }); return;
            case WhileStatementSyntax w:
            {
                // laço infinito de worker/consumidor não é repetição dentro da requisição
                var forever = Regex.IsMatch(w.Condition.ToString(), "true|Cancel|token|WaitForNextTick", RegexOptions.IgnoreCase);
                Visit(w.Condition, c); Visit(w.Statement, forever ? c : c with { Loops = c.Loops + 1 });
                return;
            }
            case DoStatementSyntax d: Visit(d.Statement, c with { Loops = c.Loops + 1 }); return;
            case LockStatementSyntax l: Locked(l, l.Statement, "process", 1, "lock", c); return;
            case AssignmentExpressionSyntax a: Children(a, c); EntityAssignment(a.Left, a.Right, c); return;
            case PostfixUnaryExpressionSyntax { RawKind: (int)SyntaxKind.PostIncrementExpression or (int)SyntaxKind.PostDecrementExpression } u: Children(u, c); EntityAssignment(u.Operand, null, c); return;
            case InvocationExpressionSyntax inv: Invocation(inv, c); return;
            case ObjectCreationExpressionSyntax o:
                Children(o, c);
                if (o.Type.ToString().Split('.').Last() == "HttpClient" && c.Stack.Count > 0)
                    Report(c.Owner, "http-new-client", "alta", "new HttpClient() a cada chamada esgota portas (sockets) sob carga.", "Injete via IHttpClientFactory / AddHttpClient.", o);
                if (o.Type.ToString().EndsWith("TransactionScope")) OpenTransaction();
                return;
            case MemberAccessExpressionSyntax m:
                Visit(m.Expression, c);
                if (m.Name.Identifier.Text == "Result" && (ws.Model(m).GetTypeInfo(m.Expression).Type?.Name is "Task" or "ValueTask" || m.Expression is InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax { Name.Identifier.Text: var called } } && called.EndsWith("Async"))) Blocking(m, ".Result", c);
                LazyNavigation(m, c);
                return;
            case AnonymousFunctionExpressionSyntax: return; // só é percorrida quando sabemos quem a executa
            default: Children(n, c); return;
        }
    }

    private void Blocking(SyntaxNode at, string what, Ctx c)
    {
        Behave(c.Owner, "blocking", true);
        Report(c.Owner, "async-blocking", "alta", $"{what} bloqueia uma thread do pool enquanto espera I/O; sob carga causa thread pool starvation.", "Use await de ponta a ponta.", at);
    }

    private void LazyNavigation(MemberAccessExpressionSyntax m, Ctx c)
    {
        if (!lazyProxies || c.Loops == 0) return;
        if (ws.Model(m).GetSymbolInfo(m).Symbol is not IPropertySymbol { IsVirtual: true } p || !schema.ByEntity.ContainsKey(p.ContainingType.Name)) return;
        var target = p.Type is INamedTypeSymbol { TypeArguments: [var t] } ? t.Name : p.Type.Name;
        if (!schema.ByEntity.TryGetValue(target, out var table)) return;
        var q = Query($"{p.ContainingType.Name}.{p.Name} (lazy)", m, table, c, "read", "seek", p.Type.Name == target ? 1 : 10, 0, 1);
        q.Findings.RemoveAll(f => f.Rule == "ef-n1");
        Report(q, "ef-lazy-n1", "alta", $"Lazy loading de {p.Name} dentro de um laço: uma query por item.", $"Carregue junto com Include(x => x.{p.Name}) ou, melhor, projete só o necessário com Select.", m);
    }

    // ── Chamadas ──
    private void Invocation(InvocationExpressionSyntax inv, Ctx c)
    {
        var model = ws.Model(inv);
        var info = model.GetSymbolInfo(inv);
        var symbol = (info.Symbol ?? info.CandidateSymbols.FirstOrDefault()) as IMethodSymbol;
        var access = inv.Expression as MemberAccessExpressionSyntax;
        var receiver = access?.Expression ?? (inv.Expression is MemberBindingExpressionSyntax ? inv.Ancestors().OfType<ConditionalAccessExpressionSyntax>().FirstOrDefault()?.Expression : null);
        var name = access?.Name.Identifier.Text ?? (inv.Expression as SimpleNameSyntax)?.Identifier.Text ?? (inv.Expression as MemberBindingExpressionSyntax)?.Name.Identifier.Text ?? "";
        var type = receiver == null ? null : model.GetTypeInfo(receiver).Type;
        var typeName = type?.Name ?? "";
        var args = inv.ArgumentList.Arguments;
        var cache = receiver == null ? null : CacheKind(receiver);

        if (access != null) Visit(access.Expression, c);
        var isQuery = access != null && EfChain.Collect(ws, inv, c.Env) is { InMemory: false };
        foreach (var a in args)
        {
            if (a.Expression is not AnonymousFunctionExpressionSyntax f) { Visit(a.Expression, c); continue; }
            if (isQuery) continue; // expressão traduzida para SQL
            var inner = c;
            if (cache != null || Regex.IsMatch(name, "^GetOr(Create|Add|Set)")) inner = c with { P = c.P * CacheMiss, Why = "cache miss" };
            else if (name is "Select" or "SelectMany" or "ForEach" or "ForEachAsync" or "Where" or "Any" or "All" or "Sum")
            {
                var all = inv.Ancestors().OfType<StatementSyntax>().FirstOrDefault()?.ToString() ?? "";
                var method = inv.Ancestors().FirstOrDefault(x => x is BaseMethodDeclarationSyntax)?.ToString() ?? all;
                var parallel = name == "ForEachAsync" && typeName == "Parallel" || f.AsyncKeyword != default && method.Contains("WhenAll") || all.Contains("WhenAll");
                inner = c with { Loops = c.Loops + 1, Parallel = c.Parallel || parallel };
            }
            Visit((SyntaxNode?)f.Block ?? f.ExpressionBody, inner);
        }

        // Bloqueio síncrono
        if (name == "Wait" && typeName is "Task" or "ValueTask" || name == "GetResult" && typeName.EndsWith("Awaiter")) { Blocking(inv, name == "Wait" ? ".Wait()" : ".GetAwaiter().GetResult()", c); return; }
        if (typeName == "Thread" && name == "Sleep" || receiver?.ToString() == "Thread" && name == "Sleep") { Blocking(inv, "Thread.Sleep", c); return; }

        // Locks
        if (typeName == "SemaphoreSlim" && name.StartsWith("Wait"))
        {
            var slots = SemaphoreSlots(receiver!);
            Locked(inv, inv.Ancestors().OfType<BlockSyntax>().LastOrDefault(), "process", slots, "SemaphoreSlim", c, visit: false);
            return;
        }
        if (Regex.IsMatch(name, "^(LockTake|CreateLock|AcquireLock|TryAcquireLock)") || Regex.IsMatch(typeName, "^IDistributedLock") || name.StartsWith("StringSet") && args.ToString().Contains("When.NotExists"))
        {
            Locked(inv, inv.Ancestors().OfType<BlockSyntax>().LastOrDefault(), "distributed", args.ToString().Contains('$') || args.ToString().Contains('+') ? 100 : 1, "lock distribuído", c, visit: false);
            graph.Link(c.Owner.Id, CacheNode("redis").Id, c.P * 100, why: "lock");
            return;
        }

        // Transações
        if (name.StartsWith("BeginTransaction") || name is "Begin" or "BeginAsync" && Regex.IsMatch(typeName, "UnitOfWork|Uow|Transaction", RegexOptions.IgnoreCase)) { OpenTransaction(); if (args.ToString().Contains("Serializable")) Report(c.Owner, "db-serializable", "alta", "Transação Serializable: bloqueia intervalos e favorece deadlocks.", "Use Read Committed Snapshot e controle de concorrência otimista (RowVersion).", inv); return; }
        if (name is "Commit" or "CommitAsync" or "Rollback" or "RollbackAsync" && (typeName.Contains("Transaction") || typeName == "")) { if (name.StartsWith("Commit")) CloseTransaction(c); return; }
        if (name == "Complete" && typeName == "TransactionScope") { CloseTransaction(c); return; }
        EntityChange(name, type, receiver, args, c);

        if (cache != null) { CacheOperation(inv, name, cache, c); return; }

        // EF Core
        if (name.StartsWith("SaveChanges") && (EfChain.IsContext(type) || ContextBehind(typeName) != null)) { Save(inv, type!, name, c); return; }
        if (name.StartsWith("ExecuteSql") || name.StartsWith("SqlQuery")) { if (receiver!.ToString().EndsWith("Database")) { Sql(inv, args.FirstOrDefault()?.Expression, name, c); return; } }
        if (EfChain.Terminals.Contains(name) && EfChain.Collect(ws, inv, c.Env) is { InMemory: false } chain) { EfOperation(chain, inv, name, c, inv); return; }

        // Dapper / ADO.NET
        if ((symbol?.ContainingType?.Name == "SqlMapper" || typeName.EndsWith("Connection")) && Regex.IsMatch(name, "^(Query|Execute)")) { Sql(inv, args.FirstOrDefault()?.Expression, name, c, args.ToString().Contains("StoredProcedure")); return; }
        if (typeName.EndsWith("Command") && Regex.IsMatch(name, "^Execute(Reader|NonQuery|Scalar)")) { Sql(inv, CommandText(receiver!), name, c, (inv.Ancestors().OfType<BaseMethodDeclarationSyntax>().FirstOrDefault()?.ToString() ?? "").Contains("CommandType.StoredProcedure")); return; }

        // HTTP
        if (typeName == "HttpClient" && Regex.IsMatch(name, "^(Get|Post|Put|Patch|Delete|Send)")) { Integration(inv, Owner(inv) is { } o ? $"{o.type}.{o.method}" : "HttpClient." + name, Owner(inv)?.type ?? "HTTP", c); return; }
        if (symbol?.ContainingType is { TypeKind: TypeKind.Interface } refit && symbol.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is MethodDeclarationSyntax rd
            && rd.AttributeLists.SelectMany(a => a.Attributes).Any(a => a.Name.ToString() is "Get" or "Post" or "Put" or "Patch" or "Delete")) { Integration(inv, $"{refit.Name}.{name}", refit.Name, c); return; }

        // Mensageria
        var message = args.Select(a => model.GetTypeInfo(a.Expression).Type).FirstOrDefault(t => t is { SpecialType: SpecialType.None, Name: not "CancellationToken" });
        if (Regex.IsMatch(typeName, "^(IBus|IBusControl|IPublishEndpoint|ISendEndpoint|ISendEndpointProvider|ConsumeContext|IMessageSession|IProducer|ServiceBusSender|IAmazonSQS|IAmazonSimpleNotificationService|IModel|IChannel|ITopicProducer)$")
            && Regex.IsMatch(name, "^(Publish|Send|Produce|BasicPublish)"))
        {
            var q = Broker((name.StartsWith("BasicPublish") ? PublishedTo(args) : null) ?? message?.Name ?? receiver!.ToString());
            published.TryAdd(c.Owner.Id, inv);
            graph.Link(c.Owner.Id, q.Id, c.P * 100 * Math.Pow(LoopRuns, Math.Min(c.Loops, 3)), true, c.Why);
            if (c.InTransaction && !Outbox.IsMatch(ws.AllText)) Report(c.Owner, "msg-in-transaction", "media", "Mensagem publicada com a transação aberta: se o commit falhar, o evento já saiu.", "Use o padrão outbox.", inv);
            if (c.Loops > 0) Report(c.Owner, "msg-in-loop", "baixa", "Publicação uma a uma dentro de laço.", "Use PublishBatch / envio em lote.", inv);
            return;
        }

        // Mediator
        if (Regex.IsMatch(name, "^(Send|Publish|Invoke|Dispatch|Execute|Query|Handle)") && message != null && HandlersFor(message, c) is { Count: > 0 } hs
            && (symbol?.ContainingType?.TypeKind != TypeKind.Class || !symbol.OriginalDefinition.Parameters.Any(p => p.Type.Name == message.Name)))
        {
            foreach (var h in hs) Follow(h, c, inv);
            return;
        }

        // Arquivos e e-mail
        if (Regex.IsMatch(typeName, "^(IAmazonS3|BlobClient|BlobContainerClient|StorageClient)$")) { graph.Link(c.Owner.Id, graph.Node("s3", "s3", "Object Storage").Id, c.P * 100, why: c.Why); return; }

        if (symbol == null && receiver is IdentifierNameSyntax) symbol = EntityMethod(receiver, name, args.Count, c);
        if (symbol == null) return;
        symbol = symbol.ReducedFrom ?? symbol;
        if (symbol.Locations.Any(l => l.IsInSource))
        {
            if (symbol.ContainingType is { } ct && (ct.TypeKind == TypeKind.Interface || symbol.IsAbstract))
            {
                var impls = EfChain.Implementations(ws, symbol);
                if (impls.Count > 1 && Registered(ct.Name) is { Count: > 0 } reg) { var only = impls.Where(i => reg.Contains(i.ContainingType.Name)).ToList(); if (only.Count > 0) impls = only; }
                foreach (var impl in impls) Follow(impl, impls.Count == 1 ? c : c with { P = c.P / impls.Count, Why = impl.ContainingType.Name }, inv, type as INamedTypeSymbol);
                if (impls.Count == 0) External(inv, ct.Name, name, c);
            }
            else Follow(symbol, c, inv, type as INamedTypeSymbol);
            if (Regex.IsMatch(name, "^Commit") && body.Tx != 0) CloseTransaction(c); // unit of work próprio
        }
        else if (receiver != null) External(inv, typeName, name, c);
    }

    // Num handler genérico a mensagem é T: o contexto diz qual é o tipo concreto
    private List<IMethodSymbol>? HandlersFor(ITypeSymbol message, Ctx c) => message is ITypeParameterSymbol
        ? c.Env.TryGetValue(message.Name, out var real) ? handlers.FirstOrDefault(h => h.Key.Split('.').Last() == real).Value : null
        : handlers.GetValueOrDefault(message.ToDisplayString());

    // Biblioteca interna ou cliente gerado cujo código não está neste repositório
    private void External(InvocationExpressionSyntax inv, string typeName, string method, Ctx c)
    {
        var isGrpc = EfChain.Classes(ws).Count > 0 && ws.Model(inv).GetTypeInfo((inv.Expression as MemberAccessExpressionSyntax)?.Expression ?? inv).Type?.BaseType?.Name == "ClientBase";
        if (!isGrpc && !Regex.IsMatch(typeName, @"(Client|Gateway|Integration|Integracao|Proxy|Api)$") || Regex.IsMatch(typeName, "^(HttpClient|IHttpClient|TelemetryClient)")) return;
        var n = Integration(inv, $"{typeName}.{method}", typeName, c);
        if (!isGrpc) Report(n, "external-code", "baixa", $"{typeName} é implementado fora deste repositório; latência e erros são estimativas.", "Ajuste os valores com dados reais do APM.", inv);
    }

    private static readonly Regex UseCaseName = new(@"(UseCase|Handler|Interactor|Consumer|CommandService)$");

    private void Follow(IMethodSymbol m, Ctx c, SyntaxNode at, INamedTypeSymbol? receiver = null)
    {
        m = m.PartialImplementationPart ?? m;
        var decl = m.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
        SyntaxNode? code = decl switch { BaseMethodDeclarationSyntax d => (SyntaxNode?)d.Body ?? d.ExpressionBody, LocalFunctionStatementSyntax l => (SyntaxNode?)l.Body ?? l.ExpressionBody, _ => null };
        if (code == null) return;
        var open = 0;
        while (open < c.Stack.Count && !SymbolEqualityComparer.Default.Equals(c.Stack[open], m.OriginalDefinition)) open++;
        if (open < c.Stack.Count || c.Stack.Count > 60) { cut = Math.Min(cut, open < c.Stack.Count ? open : 0); return; }
        var env = m.ContainingType.Arity > 0 ? EfChain.Bind(receiver?.Arity == m.ContainingType.Arity ? Rebind(m.ContainingType, receiver!) : m.ContainingType, c.Env) : c.Env;
        var stack = c.Stack.Append(m.OriginalDefinition).ToList();

        // método auxiliar chamado de dentro do próprio use case não vira outro nó
        if (UseCaseName.IsMatch(m.ContainingType.Name) && !c.Stack.Any(s => SymbolEqualityComparer.Default.Equals(s.ContainingType, m.ContainingType.OriginalDefinition)))
        {
            var id = "uc:" + m.ContainingType.ToDisplayString() + (m.ContainingType.GetMembers().OfType<IMethodSymbol>().Count(x => x.MethodKind == MethodKind.Ordinary && x.DeclaredAccessibility == Accessibility.Public) > 1 ? "." + m.Name : "");
            var known = graph.Nodes.ContainsKey(id);
            var node = graph.Node(id, "usecase", id.EndsWith("." + m.Name) ? $"{m.ContainingType.Name}.{m.Name}" : m.ContainingType.Name);
            node.Source = Location(decl!);
            graph.Link(c.Owner.Id, id, c.P * 100 * Math.Pow(LoopRuns, Math.Min(c.Loops, 3)), why: c.Why);
            if (c.Loops > 0) Report(node, "usecase-in-loop", "media", "Use case inteiro executado dentro de um laço.", "Crie uma operação em lote.", at);
            AddStep(c.Owner, NewStep("call", [], c, at, id));
            if (!known) VisitBody(code, new Ctx(node, 1, 0, false, c.InTransaction ? Inherited : 0, env, stack, null));
            return;
        }
        // Cada método é percorrido uma vez, como se fosse chamado sempre; o resumo é reaplicado com a chance de cada chamada.
        var key = $"{m.ToDisplayString()}|{string.Join(",", env.Values)}|{c.Loops}|{c.Parallel}|{c.InTransaction}|{c.Why == "cache miss"}";
        if (!summaries.TryGetValue(key, out var sum) && !partial.TryGetValue(key, out sum))
        {
            sum = new Summary(new GraphNode { Id = "~" + key, Type = "usecase", Name = m.Name });
            var outerCut = cut; cut = int.MaxValue;
            sum.Integration = VisitBody(code, c with { Owner = sum.Node, P = 1, Why = c.Why == "cache miss" ? c.Why : null, Stack = stack, Env = env }).Integrations.FirstOrDefault().name;
            // interrompido por recursão a um método que ainda está sendo percorrido: só vale para esta entrada
            (cut < c.Stack.Count ? partial : summaries)[key] = sum;
            cut = Math.Min(outerCut, cut < c.Stack.Count ? cut : int.MaxValue);
        }
        Replay(sum, c, at);
    }

    private class Summary(GraphNode node) { public GraphNode Node => node; public string? Integration; }
    private readonly Dictionary<string, Summary> summaries = new(), partial = new();
    private int cut = int.MaxValue;

    private void Replay(Summary sum, Ctx c, SyntaxNode at)
    {
        foreach (var e in graph.Pending(sum.Node.Id)) graph.Link(c.Owner.Id, e.To, e.Ratio * c.P, e.Async, e.Why ?? c.Why);
        ReplaySteps(sum.Node, c);
        foreach (var f in sum.Node.Findings) c.Owner.Add(f);
        foreach (var (k, v) in sum.Node.Config) Behave(c.Owner, k, v);
        if (writers.Contains(sum.Node.Id)) writers.Add(c.Owner.Id);
        if (tracked.TryGetValue(sum.Node.Id, out var list)) foreach (var t in list) Track(t.query, c.Owner, t.at);
        // a chamada ao método que integra conta como integração de quem chamou
        if (c.Once && sum.Integration != null && at is InvocationExpressionSyntax call) body.Integrations.Add((call, sum.Integration));
    }

    private void Track(GraphNode query, GraphNode owner, SyntaxNode at) => (tracked.TryGetValue(owner.Id, out var l) ? l : tracked[owner.Id] = new()).Add((query, at));

    // Repository<T> implementando IRepository<Order>: T = Order
    private static INamedTypeSymbol Rebind(INamedTypeSymbol impl, INamedTypeSymbol receiver)
    {
        try { return impl.OriginalDefinition.Construct([.. receiver.TypeArguments]); } catch (ArgumentException) { return impl; }
    }

    private Dictionary<string, HashSet<string>>? registrations;
    private HashSet<string>? Registered(string iface)
    {
        if (registrations == null)
        {
            registrations = new();
            foreach (Match m in Regex.Matches(ws.AllText, @"(?:Add|TryAdd)(?:Keyed)?(?:Scoped|Transient|Singleton)<\s*([\w.]+)\s*,\s*([\w.]+)\s*>"))
                (registrations.TryGetValue(m.Groups[1].Value.Split('.').Last(), out var l) ? l : registrations[m.Groups[1].Value.Split('.').Last()] = new()).Add(m.Groups[2].Value.Split('.').Last());
        }
        return registrations.GetValueOrDefault(iface);
    }
}
