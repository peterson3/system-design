using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

/// <summary>Por onde o trabalho entra: controllers, minimal APIs, FastEndpoints, consumidores, workers e jobs.</summary>
public class EntryPoints(Workspace ws, CodeWalker walker, Graph graph)
{
    public void Discover()
    {
        foreach (var c in EfChain.Classes(ws).Where(c => !c.IsAbstract))
        {
            if (Bases(c).Any(b => b is "ControllerBase" or "Controller") || c.GetAttributes().Any(a => a.AttributeClass?.Name is "ApiControllerAttribute" or "ApiController")) Controller(c);
            else if (Bases(c).Contains("PageModel")) RazorPage(c);
            else if (Bases(c).Any(b => b is "Endpoint" or "EndpointWithoutRequest")) FastEndpoint(c);
        }
        MinimalApis();
        foreach (var c in EfChain.Classes(ws).Where(c => !c.IsAbstract))
        {
            foreach (var i in EfChain.Interfaces(c).Where(i => i.Name is "IConsumer" or "IHandleMessages" && i.TypeArguments.Length == 1))
                if (Method(c, "Consume", "Handle") is { } m)
                {
                    var via = walker.BrokerFor(i.TypeArguments[0].Name);
                    var node = Entry($"Consumir {i.TypeArguments[0].Name}", "consumer", m.decl, "EVENT", via);
                    graph.Link(via, node.Id, 100, true);
                    walker.Consumer(node, via, m.decl);
                    walker.Enter(node, m.body, m.symbol);
                }
            var subscribes = c.DeclaringSyntaxReferences.Any(r => r.GetSyntax() is TypeDeclarationSyntax t && CodeWalker.Subscribes(t));
            if (!subscribes && Bases(c).Contains("BackgroundService") && Method(c, "ExecuteAsync") is { } w) walker.Enter(Entry(c.Name, "job", w.decl, "EVENT"), w.body, w.symbol);
            if (EfChain.Interfaces(c).Any(i => i.Name is "IJob" or "IInvocable") && Method(c, "Execute", "Invoke") is { } j) walker.Enter(Entry(c.Name, "job", j.decl, "EVENT"), j.body, j.symbol);
        }
        foreach (var (queue, decl, body, symbol, _) in walker.RawConsumers().ToList())
        {
            var via = walker.BrokerFor(queue); var node = Entry($"Consumir {queue}", "consumer", decl, "EVENT", via);
            graph.Link(via, node.Id, 100, true);
            walker.Consumer(node, via, decl, raw: true);
            walker.Enter(node, body, symbol);
        }
        foreach (var dir in ws.ConsoleApps) Console(dir);
        // utilitários de console sem banco nem integração não interessam ao desenho
        foreach (var e in graph.Entries.Where(e => graph.Nodes[e.Node].Type == "controlm" && !graph.Edges.Any(x => x.From == e.Node)).ToList()) { graph.Entries.Remove(e); graph.Nodes.Remove(e.Node); }
        // uma publicação encontrada depois do consumidor também o alimenta
        foreach (var e in graph.Entries.Where(e => e.Via != null)) e.Linked |= graph.Edges.Any(x => x.To == e.Via);
    }

    private static IEnumerable<string> Bases(INamedTypeSymbol t) { for (var b = t.BaseType; b != null; b = b.BaseType) yield return b.Name; }

    private (SyntaxNode decl, SyntaxNode body, IMethodSymbol symbol)? Method(INamedTypeSymbol c, params string[] names)
    {
        foreach (var m in c.GetMembers().OfType<IMethodSymbol>().Where(m => names.Contains(m.Name)))
            if (m.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is MethodDeclarationSyntax d && ((SyntaxNode?)d.Body ?? d.ExpressionBody) is { } b) return (d, b, m);
        return null;
    }

    private GraphNode Entry(string label, string kind, SyntaxNode at, string verb, string? via = null, string type = "endpoint")
    {
        var id = "ep:" + label; var n = 2;
        while (graph.Nodes.ContainsKey(id)) id = $"ep:{label}#{n++}";
        var node = graph.Node(id, type, label);
        var (file, line) = ws.Where(at);
        node.Source = $"{file}:{line}";
        if (type == "endpoint") node.Config["verb"] = verb;
        graph.Entries.Add(new EntryPoint(id, id, kind, label) { Via = via });
        return node;
    }

    private static string Join(params string?[] parts) => "/" + string.Join("/", parts.Where(p => !string.IsNullOrWhiteSpace(p)).Select(p => p!.Trim('/', '~')).Where(p => p != ""));
    // [Microsoft.AspNetCore.Mvc.HttpGetAttribute] → HttpGet
    private static string Name(AttributeSyntax a) => Regex.Replace(a.Name.ToString().Split('.').Last(), "(?<=.)Attribute$", "");
    private static string? Literal(AttributeSyntax a) => (a.ArgumentList?.Arguments.FirstOrDefault(x => x.NameEquals == null)?.Expression as LiteralExpressionSyntax)?.Token.ValueText;

    private void Controller(INamedTypeSymbol c)
    {
        var name = Regex.Replace(c.Name, "Controller$", "");
        var attrs = c.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).OfType<ClassDeclarationSyntax>().SelectMany(d => d.AttributeLists).SelectMany(l => l.Attributes).ToList();
        var route = attrs.Where(a => Name(a) == "Route").Select(Literal).FirstOrDefault(x => x != null);
        for (var b = c.BaseType; route == null && b != null; b = b.BaseType)
            route = b.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).OfType<ClassDeclarationSyntax>().SelectMany(d => d.AttributeLists).SelectMany(l => l.Attributes).Where(a => Name(a) == "Route").Select(Literal).FirstOrDefault();
        foreach (var m in c.GetMembers().OfType<IMethodSymbol>())
        {
            if (m.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is not MethodDeclarationSyntax d) continue;
            var ma = d.AttributeLists.SelectMany(l => l.Attributes).ToList();
            // MVC convencional: ação pública sem atributo de verbo
            if (Bases(c).Contains("Controller") && m is { DeclaredAccessibility: Accessibility.Public, IsStatic: false, IsOverride: false } && !ma.Any(a => Regex.IsMatch(Name(a), "^(Http|NonAction)"))
                && ((SyntaxNode?)d.Body ?? d.ExpressionBody) is { } plain) walker.Enter(Entry($"GET {Conventional(route, name, m.Name)}", "http", d, "GET"), plain, m);
            foreach (var a in ma)
            {
                var verb = Regex.Match(Name(a), "^Http(Get|Post|Put|Patch|Delete)$").Groups[1].Value.ToUpperInvariant();
                if (verb == "") continue;
                var own = Literal(a) ?? ma.Where(x => Name(x) == "Route").Select(Literal).FirstOrDefault();
                var path = route == null && own == null ? Conventional(null, name, m.Name) : Join(own?.StartsWith('/') == true || own?.StartsWith('~') == true ? null : route, own).Replace("[controller]", name.ToLowerInvariant()).Replace("[action]", m.Name.ToLowerInvariant());
                var node = Entry($"{verb} {path}", "http", d, verb);
                OutputCache(node, verb, string.Join(" ", ma.Concat(attrs).Select(x => x.ToString())), d);
                if (((SyntaxNode?)d.Body ?? d.ExpressionBody) is { } body) walker.Enter(node, body, m);
            }
        }
    }

    private static string Conventional(string? route, string controller, string action) =>
        route == null ? Join(controller, action).ToLowerInvariant() : Join(route).Replace("[controller]", controller.ToLowerInvariant()).Replace("[action]", action.ToLowerInvariant());

    // Pages/Students/Edit.cshtml.cs, OnPostAsync → POST /students/edit
    private void RazorPage(INamedTypeSymbol c)
    {
        foreach (var m in c.GetMembers().OfType<IMethodSymbol>())
        {
            var on = Regex.Match(m.Name, "^On(Get|Post|Put|Delete)(.*?)(Async)?$");
            if (!on.Success || m.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is not MethodDeclarationSyntax d || ((SyntaxNode?)d.Body ?? d.ExpressionBody) is not { } body) continue;
            var page = Regex.Match(ws.Where(d).file, @"Pages/(.+?)\.cshtml").Groups[1].Value;
            var verb = on.Groups[1].Value.ToUpperInvariant();
            walker.Enter(Entry($"{verb} {Join(page == "" ? c.Name : page).ToLowerInvariant()}{(on.Groups[2].Value is { Length: > 0 } h ? "?handler=" + h : "")}", "http", d, verb), body, m);
        }
    }

    private void OutputCache(GraphNode node, string verb, string text, SyntaxNode at)
    {
        if (!Regex.IsMatch(text, @"\b(OutputCache|ResponseCache|CacheOutput)\b") || text.Contains("NoStore = true")) return;
        node.Config["outputCache"] = 60;
        var (f, l) = ws.Where(at);
        node.Add(new Finding("output-cache", "info", text.Contains("ResponseCache") ? "ResponseCache só envia cabeçalhos: o ganho depende do cliente ou proxy respeitá-los." : "Endpoint com cache de saída no servidor.", "Ajuste a taxa de acerto (supus 60%).", f, l));
    }

    private void FastEndpoint(INamedTypeSymbol c)
    {
        if (Method(c, "Configure") is not { } conf || Method(c, "HandleAsync", "ExecuteAsync") is not { } h) return;
        foreach (var inv in conf.body.DescendantNodesAndSelf().OfType<InvocationExpressionSyntax>().Where(i => i.Expression is IdentifierNameSyntax { Identifier.Text: "Get" or "Post" or "Put" or "Patch" or "Delete" }))
        {
            var verb = inv.Expression.ToString().ToUpperInvariant();
            walker.Enter(Entry($"{verb} {Join((inv.ArgumentList.Arguments.FirstOrDefault()?.Expression as LiteralExpressionSyntax)?.Token.ValueText)}", "http", h.decl, verb), h.body, h.symbol);
        }
    }

    private void MinimalApis()
    {
        var all = ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<InvocationExpressionSyntax>()).ToList();
        foreach (var inv in all)
        {
            if (inv.Expression is not MemberAccessExpressionSyntax ma) continue;
            var verb = Regex.Match(ma.Name.Identifier.Text, "^Map(Get|Post|Put|Patch|Delete)$").Groups[1].Value.ToUpperInvariant();
            if (verb == "" || inv.ArgumentList.Arguments.Count == 0) continue;
            // aceita MapGet("/rota", handler) e extensões próprias como MapGet(handler, "/rota")
            var texts = inv.ArgumentList.Arguments.Select(a => (a.Expression, text: ws.Model(inv).GetConstantValue(a.Expression).Value as string)).ToList();
            var path = texts.FirstOrDefault(t => t.text != null).text;
            var handler = texts.FirstOrDefault(t => t.text == null).Expression;
            if (handler == null || ws.Model(handler).GetSymbolInfo(handler).Symbol is IParameterSymbol) continue; // a própria extensão
            var node = Entry($"{verb} {Join(Prefix(ma.Expression, all, 0), path)}", "http", inv, verb);
            OutputCache(node, verb, inv.Ancestors().OfType<StatementSyntax>().FirstOrDefault()?.ToString() is { } s && s.Contains("CacheOutput") ? "CacheOutput" : "", inv);
            if (handler is AnonymousFunctionExpressionSyntax f) { if (((SyntaxNode?)f.Block ?? f.ExpressionBody) is { } b) walker.Enter(node, b); }
            else
            {
                var info = ws.Model(handler).GetSymbolInfo(handler);
                if ((info.Symbol ?? info.CandidateSymbols.FirstOrDefault()) is IMethodSymbol m && m.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is { } d)
                {
                    var b = d switch { MethodDeclarationSyntax x => (SyntaxNode?)x.Body ?? x.ExpressionBody, LocalFunctionStatementSyntax x => (SyntaxNode?)x.Body ?? x.ExpressionBody, _ => null };
                    if (b != null) walker.Enter(node, b, m);
                }
            }
        }
    }

    // app.MapGroup("/x") direto, por variável, ou passado a um método de extensão
    private string? Prefix(ExpressionSyntax e, List<InvocationExpressionSyntax> all, int depth)
    {
        if (depth > 6) return null;
        if (e is InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax ma } inv)
        {
            var before = Prefix(ma.Expression, all, depth + 1);
            return ma.Name.Identifier.Text == "MapGroup" ? Join(before, ws.Model(inv).GetConstantValue(inv.ArgumentList.Arguments[0].Expression).Value as string) : before;
        }
        switch (ws.Model(e).GetSymbolInfo(e).Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax())
        {
            case VariableDeclaratorSyntax { Initializer.Value: { } v }: return Prefix(v, all, depth + 1);
            case ParameterSyntax { Parent.Parent: MethodDeclarationSyntax m } p:
                var index = m.ParameterList.Parameters.IndexOf(p);
                var extension = p.Modifiers.Any(SyntaxKind.ThisKeyword);
                var call = all.FirstOrDefault(i => (i.Expression as MemberAccessExpressionSyntax)?.Name.Identifier.Text == m.Identifier.Text || i.Expression.ToString() == m.Identifier.Text);
                if (call == null) return p.Type?.ToString() == "RouteGroupBuilder" ? Regex.Replace((m.Parent as TypeDeclarationSyntax)?.Identifier.Text ?? "", "Endpoints?$", "").ToLowerInvariant() : null; // grupo registrado por reflexão
                var arg = extension && call.Expression is MemberAccessExpressionSyntax cm ? cm.Expression : call.ArgumentList.Arguments.ElementAtOrDefault(index)?.Expression;
                return arg == null ? null : Prefix(arg, all, depth + 1);
            default: return null;
        }
    }

    private void Console(string dir)
    {
        foreach (var tree in ws.Compilation.SyntaxTrees.Where(t => t.FilePath.StartsWith(dir + Path.DirectorySeparatorChar)))
        {
            var root = tree.GetCompilationUnitRoot();
            var name = Path.GetFileName(dir) + " (job)";
            var main = root.DescendantNodes().OfType<MethodDeclarationSyntax>().FirstOrDefault(m => m.Identifier.Text == "Main" && m.Modifiers.Any(SyntaxKind.StaticKeyword));
            if (main != null && ((SyntaxNode?)main.Body ?? main.ExpressionBody) is { } b) { walker.Enter(Entry(name, "job", main, "EVENT", type: "controlm"), b, ws.Model(main).GetDeclaredSymbol(main)); return; }
            var top = root.Members.OfType<GlobalStatementSyntax>().Select(g => g.Statement).ToList();
            if (top.Count > 0)
            {
                var node = Entry(name, "job", top[0], "EVENT", type: "controlm");
                foreach (var s in top) walker.Enter(node, s);
                return;
            }
        }
    }
}
