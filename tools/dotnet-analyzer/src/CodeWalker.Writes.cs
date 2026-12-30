using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

// O que cada use case grava, em que ordem e em qual transação: base do mapa de locks.
public partial class CodeWalker
{
    private const int Inherited = -1, MaxSteps = 300; // Inherited: a transação foi aberta por quem chamou o use case
    private int transactions;
    private readonly Dictionary<string, List<TableUse>> dirty = new(); // por dono: alterado e ainda não gravado
    private List<TableUse> Dirty(string owner) => dirty.TryGetValue(owner, out var l) ? l : dirty[owner] = new();

    private void OpenTransaction() { if (body.Tx == 0) body.Tx = ++transactions; }
    private void CloseTransaction(Ctx c) { if (body.Tx != 0) { body.Closed.Add(body.Tx); body.Tx = 0; } else if (c.Tx > 0) body.Closed.Add(c.Tx); }

    private static void AddStep(GraphNode owner, Step s) { var l = owner.Steps ??= new(); if (l.Count < MaxSteps) l.Add(s); }
    private Step NewStep(string kind, List<TableUse> uses, Ctx c, SyntaxNode at, string? query = null, bool scan = false) =>
        new(kind, uses, Math.Max(0, c.Tx), c.Loops > 0, scan, Location(at), query) { Site = at };

    private void SavedChanges(GraphNode query, Ctx c, SyntaxNode at)
    {
        var uses = Dirty(c.Owner.Id).Distinct().ToList();
        dirty.Remove(c.Owner.Id);
        AddStep(c.Owner, NewStep("save", uses, c, at, query.Id));
    }

    // Um método só sabe o que ele mesmo mudou; o SaveChanges dele também grava o que quem chamou deixou pendente.
    private void ReplaySteps(GraphNode from, Ctx c)
    {
        foreach (var s in from.Steps ?? [])
        {
            var uses = s.Uses;
            if (s.Kind == "save") { uses = Dirty(c.Owner.Id).Concat(uses).Distinct().ToList(); dirty.Remove(c.Owner.Id); }
            AddStep(c.Owner, s with { Uses = uses, Tx = c.Tx > 0 ? c.Tx : c.Tx < 0 ? 0 : s.Tx, Loop = s.Loop || c.Loops > 0 });
        }
        if (dirty.TryGetValue(from.Id, out var left)) Dirty(c.Owner.Id).AddRange(left);
        if (published.TryGetValue(from.Id, out var at)) published.TryAdd(c.Owner.Id, at);
    }

    private Table? EntityTable(ITypeSymbol? t, Ctx c)
    {
        if (t is ITypeParameterSymbol p) return c.Env.TryGetValue(p.Name, out var real) ? schema.ByEntity.GetValueOrDefault(real) : null;
        if (t is INamedTypeSymbol { TypeArguments: [var inner] } && !schema.ByEntity.ContainsKey(t.Name)) return EntityTable(inner, c); // lista
        if (t is IArrayTypeSymbol a) return EntityTable(a.ElementType, c);
        for (; t != null; t = t.BaseType) if (schema.ByEntity.GetValueOrDefault(t.Name) is { } table) return table;
        return null;
    }
    // Sem o build, "var x = await db.Orders.FindAsync(id)" fica sem tipo: a entidade vem da própria query
    private Table? InferredEntity(ExpressionSyntax e, Ctx c, int depth = 0)
    {
        if (depth > 4) return null;
        if (EntityTable(ws.Model(e).GetTypeInfo(e).Type, c) is { Entity: not null } known) return known;
        if (e is AwaitExpressionSyntax w) return InferredEntity(w.Expression, c, depth + 1);
        if (e is ParenthesizedExpressionSyntax p) return InferredEntity(p.Expression, c, depth + 1);
        if (e is InvocationExpressionSyntax) return EfChain.Collect(ws, e, c.Env) is { InMemory: false } q && !q.Has("Select", "ProjectTo", "SelectMany", "GroupBy") ? schema.ByEntity.GetValueOrDefault(q.Entity) : null;
        return e is not IdentifierNameSyntax ? null : ws.Model(e).GetSymbolInfo(e).Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() switch
        {
            VariableDeclaratorSyntax { Initializer.Value: { } v } => InferredEntity(v, c, depth + 1),
            ForEachStatementSyntax f => InferredEntity(f.Expression, c, depth + 1),
            _ => null,
        };
    }
    private IMethodSymbol? EntityMethod(ExpressionSyntax receiver, string name, int args, Ctx c)
    {
        for (var t = InferredEntity(receiver, c)?.Entity; t != null; t = t.BaseType)
            if (t.GetMembers(name).OfType<IMethodSymbol>().FirstOrDefault(m => m.Parameters.Length >= args) is { } m) return m;
        return null;
    }

    private void Touch(Table? table, string op, Ctx c) { if (table != null) Dirty(c.Owner.Id).Add(new TableUse(table.Name, op)); }

    // db.Orders.Add(x), db.Remove(x), order.Items.Add(x)
    private void EntityChange(string name, ITypeSymbol? type, ExpressionSyntax? receiver, SeparatedSyntaxList<ArgumentSyntax> args, Ctx c)
    {
        var plain = name.EndsWith("Async") ? name[..^5] : name;
        var op = plain switch { "Add" or "AddRange" => "insert", "Update" or "UpdateRange" => "update", "Remove" or "RemoveRange" => "delete", _ => null };
        if (op == null || receiver == null || args.Count == 0) return;
        if (type is INamedTypeSymbol { Name: "DbSet", TypeArguments: [var entity] }) { Touch(EntityTable(entity, c), op, c); return; }
        if (EfChain.IsContext(type) || ContextBehind(type?.Name) != null) { Touch(EntityTable(ws.Model(args[0].Expression).GetTypeInfo(args[0].Expression).Type, c), op, c); return; }
        // coleção de navegação: a linha filha é inserida ou removida junto
        if (ws.Model(receiver).GetSymbolInfo(receiver).Symbol is { Kind: SymbolKind.Property or SymbolKind.Field, ContainingType: { } parent } && schema.ByEntity.ContainsKey(parent.Name)
            && type is INamedTypeSymbol { TypeArguments: [var child] } && op != "update") Touch(EntityTable(child, c), op, c);
    }

    // order.Status = x, stock.Quantity -= 1, db.Entry(x).State = EntityState.Modified
    private void EntityAssignment(ExpressionSyntax left, ExpressionSyntax? right, Ctx c)
    {
        if (left.Parent?.Parent is InitializerExpressionSyntax || left.Ancestors().Any(a => a is ConstructorDeclarationSyntax)) return;
        if (left is MemberAccessExpressionSyntax { Name.Identifier.Text: "State", Expression: InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax { Name.Identifier.Text: "Entry" } } entry } && entry.ArgumentList.Arguments.Count == 1)
        {
            var op = right?.ToString().Split('.').Last() switch { "Added" => "insert", "Modified" => "update", "Deleted" => "delete", _ => null };
            if (op != null) Touch(EntityTable(ws.Model(entry).GetTypeInfo(entry.ArgumentList.Arguments[0].Expression).Type, c), op, c);
            return;
        }
        if (ws.Model(left).GetSymbolInfo(left).Symbol is not IPropertySymbol { ContainingType: { } owner })
        {
            if (left is MemberAccessExpressionSyntax { Expression: IdentifierNameSyntax x } && ws.Model(left).GetSymbolInfo(left).Symbol == null) Touch(InferredEntity(x, c), "update", c);
            return;
        }
        if (!schema.ByEntity.ContainsKey(owner.Name)) return;
        // objeto recém-criado: se for gravado, o Add já conta
        if (left is MemberAccessExpressionSyntax { Expression: IdentifierNameSyntax v } && ws.Model(v).GetSymbolInfo(v).Symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is VariableDeclaratorSyntax { Initializer.Value: BaseObjectCreationExpressionSyntax }) return;
        Touch(EntityTable(owner, c), "update", c);
    }

    // Várias instruções na mesma string: cada uma trava na sua vez. BEGIN TRAN no texto abre a transação.
    private void SqlSteps(string sql, SqlInfo info, GraphNode query, Ctx c, SyntaxNode at)
    {
        var writes = SqlText.Writes(sql, schema).ToList(); var tx = c.Tx;
        if (tx == 0 && SqlText.OpensTransaction(sql)) tx = ++transactions;
        foreach (var w in writes) AddStep(c.Owner, NewStep("sql", [w], c with { Tx = tx }, at, query.Id, info.Access == "scan" && w.Op != "insert"));
        if (!info.IsWrite && info.LockHint is "update" or "table" && info.Table != null) AddStep(c.Owner, NewStep("lock", [new TableUse(info.Table, "lock")], c with { Tx = tx }, at, query.Id, info.LockHint == "table"));
    }

    private void CleanSteps()
    {
        foreach (var n in graph.Nodes.Values.Where(n => n.Steps != null))
        {
            n.Steps!.RemoveAll(s => s.Kind != "call" && s.Uses.Count == 0);
            if (n.Steps.Count == 0) n.Steps = null;
        }
        // chamada a use case que não grava nada não interessa
        for (var again = true; again;)
        {
            again = false;
            foreach (var n in graph.Nodes.Values.Where(n => n.Steps != null))
                if (n.Steps!.RemoveAll(s => s.Kind == "call" && graph.Nodes.GetValueOrDefault(s.Node!)?.Steps == null) > 0) { again = true; if (n.Steps.Count == 0) n.Steps = null; }
        }
    }
}
