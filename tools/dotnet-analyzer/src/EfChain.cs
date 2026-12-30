using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

public record Call(string Name, InvocationExpressionSyntax Node);

/// <summary>Uma consulta EF montada em cadeia, inclusive quando passa por variáveis ou métodos que devolvem IQueryable.</summary>
public class EfChain
{
    public static readonly HashSet<string> Terminals = [.. new[]
    {
        "ToList", "ToArray", "ToDictionary", "ToHashSet", "First", "FirstOrDefault", "Single", "SingleOrDefault", "Last", "LastOrDefault", "Any", "All",
        "Count", "LongCount", "Sum", "Min", "Max", "Average", "Find", "Load", "ForEach", "ExecuteUpdate", "ExecuteDelete", "Contains",
    }.SelectMany(n => new[] { n, n + "Async" }), "AsAsyncEnumerable", "AsEnumerable", "ToLookup"];

    public required string Entity { get; init; }
    public INamedTypeSymbol? Context { get; init; }
    public List<Call> Calls { get; } = new();

    public bool Has(params string[] names) => Calls.Any(c => names.Contains(c.Name));
    public bool InMemory => Calls.Take(Math.Max(0, Calls.Count - 1)).Any(c => Terminals.Contains(c.Name));

    public static bool IsContext(ITypeSymbol? t) { for (; t != null; t = t.BaseType) if (t.Name is "DbContext" or "IdentityDbContext") return true; return false; }

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<(ExpressionSyntax, string), EfChain?> collected = new();
    public static EfChain? Collect(Workspace ws, ExpressionSyntax? e, IReadOnlyDictionary<string, string> env, int depth = 0)
    {
        if (e == null || depth > 8) return null;
        var key = (e, string.Join(",", env.Values));
        if (!collected.TryGetValue(key, out var chain)) collected[key] = chain = Build(ws, e, env, depth);
        if (chain == null) return null;
        var copy = new EfChain { Entity = chain.Entity, Context = chain.Context }; // quem chama acrescenta operações
        copy.Calls.AddRange(chain.Calls);
        return copy;
    }

    private static EfChain? Build(Workspace ws, ExpressionSyntax e, IReadOnlyDictionary<string, string> env, int depth)
    {
        switch (e)
        {
            case AwaitExpressionSyntax a: return Collect(ws, a.Expression, env, depth);
            case ParenthesizedExpressionSyntax p: return Collect(ws, p.Expression, env, depth);
            case CastExpressionSyntax c: return Collect(ws, c.Expression, env, depth);
            case PostfixUnaryExpressionSyntax u: return Collect(ws, u.Operand, env, depth);
        }
        var model = ws.Model(e);
        var type = model.GetTypeInfo(e).Type as INamedTypeSymbol;
        var symbol = model.GetSymbolInfo(e).Symbol;
        if (e is not InvocationExpressionSyntax && type?.Name == "DbSet" && type.TypeArguments.Length == 1) return Root(type.TypeArguments[0].Name, ContextOf(symbol, e, model));

        if (e is InvocationExpressionSyntax inv)
        {
            var called = (model.GetSymbolInfo(inv).Symbol ?? model.GetSymbolInfo(inv).CandidateSymbols.FirstOrDefault()) as IMethodSymbol;
            var nameSyntax = inv.Expression is MemberAccessExpressionSyntax m0 ? m0.Name : inv.Expression as SimpleNameSyntax;
            if (nameSyntax is GenericNameSyntax { Identifier.Text: "Set", TypeArgumentList.Arguments.Count: 1 } g)
                return Root(g.TypeArgumentList.Arguments[0].ToString().Split('.').Last(), inv.Expression is MemberAccessExpressionSyntax sm ? model.GetTypeInfo(sm.Expression).Type as INamedTypeSymbol : null);
            if (called?.Locations.Any(l => l.IsInSource) == true)
            {
                if (!ReturnsQuery(called.ReturnType)) return null;
                var decl = Implementation(ws, called);
                var inner = env;
                if (called.ContainingType.TypeArguments.Length > 0) inner = Bind(called.ContainingType, env);
                return decl == null ? null : Collect(ws, Returned(decl), inner, depth + 1);
            }
            if (inv.Expression is not MemberAccessExpressionSyntax ma) return null;
            var chain = Collect(ws, ma.Expression, env, depth);
            chain?.Calls.Add(new Call(ma.Name.Identifier.Text, inv));
            return chain;
        }
        if (symbol is ILocalSymbol local && (ReturnsQuery(local.Type) || local.Type.TypeKind == TypeKind.Error) && local.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is VariableDeclaratorSyntax v)
        {
            var chain = Collect(ws, v.Initializer?.Value, env, depth + 1);
            var scope = v.Ancestors().FirstOrDefault(a => a is BaseMethodDeclarationSyntax or LocalFunctionStatementSyntax or AnonymousFunctionExpressionSyntax or CompilationUnitSyntax);
            // query = query.Where(...) — inclusive filtros condicionais
            foreach (var asg in scope?.DescendantNodes().OfType<AssignmentExpressionSyntax>().Where(a => a.Left is IdentifierNameSyntax id && id.Identifier.Text == local.Name && a.SpanStart < e.SpanStart) ?? [])
            {
                if (chain == null) { chain = Collect(ws, asg.Right, env, depth + 1); continue; }
                var calls = new List<Call>();
                for (var x = asg.Right; x is InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax xm } xi; x = xm.Expression) calls.Insert(0, new Call(xm.Name.Identifier.Text, xi));
                chain.Calls.AddRange(calls);
            }
            return chain;
        }
        if (symbol is IPropertySymbol prop && prop.Locations.Any(l => l.IsInSource) && ReturnsQuery(prop.Type) && prop.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is PropertyDeclarationSyntax pd)
            return Collect(ws, pd.ExpressionBody?.Expression, env, depth + 1);
        return null;

        EfChain Root(string entity, INamedTypeSymbol? ctx) => new() { Entity = env.GetValueOrDefault(entity, entity), Context = ctx };
    }

    private static INamedTypeSymbol? ContextOf(ISymbol? s, ExpressionSyntax e, CachedModel model)
    {
        if (IsContext(s?.ContainingType)) return s!.ContainingType;
        return e is MemberAccessExpressionSyntax ma ? model.GetTypeInfo(ma.Expression).Type as INamedTypeSymbol : null;
    }

    private static bool ReturnsQuery(ITypeSymbol t) => t.Name is "IQueryable" or "IOrderedQueryable" or "DbSet" or "IIncludableQueryable";
    private static ExpressionSyntax? Returned(SyntaxNode decl) => decl is BaseMethodDeclarationSyntax m
        ? m.ExpressionBody?.Expression ?? m.Body?.DescendantNodes().OfType<ReturnStatementSyntax>().LastOrDefault()?.Expression : null;

    public static SyntaxNode? Implementation(Workspace ws, IMethodSymbol m)
    {
        if (m.ContainingType.TypeKind == TypeKind.Interface || m.IsAbstract) m = Implementations(ws, m).FirstOrDefault() ?? m;
        return m.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax();
    }

    /// <summary>Interfaces da classe. Sem o build, a interface externa aparece como classe-base com erro.</summary>
    public static IEnumerable<INamedTypeSymbol> Interfaces(INamedTypeSymbol c) =>
        c.BaseType is { TypeKind: TypeKind.Error } b ? c.AllInterfaces.Append(b) : c.AllInterfaces;

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<Workspace, List<INamedTypeSymbol>> classes = new();
    public static List<INamedTypeSymbol> Classes(Workspace ws)
    {
        if (classes.TryGetValue(ws, out var list)) return list;
        return classes[ws] = ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<TypeDeclarationSyntax>().Where(t => t is ClassDeclarationSyntax or RecordDeclarationSyntax))
            .Select(c => ws.Model(c).GetDeclaredSymbol(c)).OfType<INamedTypeSymbol>().Distinct<INamedTypeSymbol>(SymbolEqualityComparer.Default).ToList();
    }

    private static readonly System.Collections.Concurrent.ConcurrentDictionary<ISymbol, List<IMethodSymbol>> implementations = new(SymbolEqualityComparer.Default);
    public static List<IMethodSymbol> Implementations(Workspace ws, IMethodSymbol m) =>
        implementations.TryGetValue(m, out var known) ? known : implementations[m] = FindImplementations(ws, m);

    private static List<IMethodSymbol> FindImplementations(Workspace ws, IMethodSymbol m)
    {
        var result = new List<IMethodSymbol>();
        foreach (var c in Classes(ws).Where(c => !c.IsAbstract))
        {
            if (m.ContainingType.TypeKind == TypeKind.Interface)
            {
                foreach (var i in c.AllInterfaces.Where(i => SymbolEqualityComparer.Default.Equals(i.OriginalDefinition, m.ContainingType.OriginalDefinition)))
                {
                    // Repository<T> serve qualquer T; OrderRepository : IRepository<Order> só serve Order
                    if (!i.TypeArguments.Any(a => a is ITypeParameterSymbol) && !m.ContainingType.TypeArguments.Any(a => a is ITypeParameterSymbol) && !SymbolEqualityComparer.Default.Equals(i, m.ContainingType)) continue;
                    var member = i.GetMembers(m.Name).OfType<IMethodSymbol>().FirstOrDefault(x => SymbolEqualityComparer.Default.Equals(x.OriginalDefinition, m.OriginalDefinition));
                    if (member != null && c.FindImplementationForInterfaceMember(member) is IMethodSymbol impl) result.Add(impl);
                }
            }
            else for (var b = c.BaseType; b != null; b = b.BaseType)
                if (SymbolEqualityComparer.Default.Equals(b.OriginalDefinition, m.ContainingType.OriginalDefinition))
                    result.AddRange(c.GetMembers(m.Name).OfType<IMethodSymbol>().Where(x => x.IsOverride));
        }
        return result.Distinct<IMethodSymbol>(SymbolEqualityComparer.Default).ToList();
    }

    /// <summary>T → tipo concreto, para seguir repositórios genéricos.</summary>
    public static Dictionary<string, string> Bind(INamedTypeSymbol type, IReadOnlyDictionary<string, string> env)
    {
        var map = new Dictionary<string, string>();
        for (var i = 0; i < type.TypeArguments.Length; i++) { var a = type.TypeArguments[i].Name; map[type.OriginalDefinition.TypeParameters[i].Name] = env.GetValueOrDefault(a, a); }
        return map;
    }
}
