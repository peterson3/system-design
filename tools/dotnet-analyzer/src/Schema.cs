using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

public class Table
{
    public required string Name { get; set; }
    public INamedTypeSymbol? Entity { get; init; }
    /// <summary>Colunas que lideram algum índice: só elas permitem seek.</summary>
    public HashSet<string> Indexed { get; } = new(StringComparer.OrdinalIgnoreCase);
    public HashSet<string> Unique { get; } = new(StringComparer.OrdinalIgnoreCase);
    public int IndexCount => Math.Max(1, Indexed.Count);
    public long? Rows { get; set; }
    public bool Known { get; set; }
}

/// <summary>Tabelas, índices e volumes: modelo do EF, scripts .sql e o CSV opcional de estatísticas.</summary>
public class Schema
{
    public Dictionary<string, Table> ByEntity { get; } = new();
    private readonly Dictionary<string, Table> byTable = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, string> Procedures { get; } = new(StringComparer.OrdinalIgnoreCase);

    public IEnumerable<Table> Tables => byTable.Values.Concat(ByEntity.Values).Distinct().OrderBy(t => t.Name);
    public Table? Find(string name) => byTable.GetValueOrDefault(Clean(name)) ?? ByEntity.GetValueOrDefault(name);
    public static string Clean(string name) => name.Split('.').Last().Trim('[', ']', '"', '`', ' ');

    public static Schema Load(Workspace ws, string? stats)
    {
        var s = new Schema();
        var types = ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<ClassDeclarationSyntax>()).ToList();
        foreach (var c in types)
        {
            if (ws.Model(c).GetDeclaredSymbol(c) is not INamedTypeSymbol type) continue;
            foreach (var p in type.GetMembers().OfType<IPropertySymbol>())
                if (p.Type is INamedTypeSymbol { Name: "DbSet", TypeArguments: [INamedTypeSymbol e] } && e.Locations.Any(l => l.IsInSource)) s.Entity(e, p.Name);
        }
        foreach (var c in types)
            foreach (var inv in c.DescendantNodes().OfType<InvocationExpressionSyntax>())
            {
                if (inv.Expression is not MemberAccessExpressionSyntax { Name.Identifier.Text: "HasIndex" or "HasKey" or "ToTable" or "HasAlternateKey" or "HasForeignKey" } ma) continue;
                if (s.ConfiguredEntity(ws, inv, c) is not { } table) continue;
                var args = inv.ArgumentList.Arguments;
                if (args.Count == 0) continue;
                if (ma.Name.Identifier.Text == "ToTable") { if (args[0].Expression is LiteralExpressionSyntax l) { table.Name = l.Token.ValueText; s.byTable[l.Token.ValueText] = table; } continue; }
                var first = args[0].Expression.DescendantNodesAndSelf().OfType<MemberAccessExpressionSyntax>().Select(m => m.Name.Identifier.Text).FirstOrDefault()
                    ?? (args[0].Expression as LiteralExpressionSyntax)?.Token.ValueText;
                if (first == null) continue;
                table.Indexed.Add(first);
                if (ma.Name.Identifier.Text is "HasKey" or "HasAlternateKey" && args[0].Expression.DescendantNodes().OfType<AnonymousObjectMemberDeclaratorSyntax>().Count() < 2) table.Unique.Add(first);
                if (ma.Name.Identifier.Text == "HasIndex" && inv.Parent?.Parent is InvocationExpressionSyntax { Expression: MemberAccessExpressionSyntax { Name.Identifier.Text: "IsUnique" } }) table.Unique.Add(first);
            }
        foreach (var f in Files.Find(ws.Root, "*.sql")) s.ReadSql(File.ReadAllText(f));
        if (stats != null) s.ReadStats(stats);
        return s;
    }

    private Table Entity(INamedTypeSymbol e, string setName)
    {
        if (ByEntity.TryGetValue(e.Name, out var t)) return t;
        t = new Table { Name = setName, Entity = e, Known = true };
        var props = new List<IPropertySymbol>();
        for (INamedTypeSymbol? x = e; x != null; x = x.BaseType) props.AddRange(x.GetMembers().OfType<IPropertySymbol>());
        foreach (var a in e.GetAttributes().Concat(props.SelectMany(p => p.GetAttributes())))
            if (a.AttributeClass?.Name is "TableAttribute" or "Table" && a.ApplicationSyntaxReference?.GetSyntax() is AttributeSyntax { ArgumentList.Arguments: [{ Expression: LiteralExpressionSyntax l }, ..] }) t.Name = l.Token.ValueText;
        foreach (var r in e.DeclaringSyntaxReferences.Select(r => r.GetSyntax()).OfType<TypeDeclarationSyntax>())
            foreach (var a in r.AttributeLists.SelectMany(l => l.Attributes).Where(a => a.Name.ToString() is "Index" or "IndexAttribute"))
                if (a.ArgumentList?.Arguments.FirstOrDefault()?.ToString() is { } arg) t.Indexed.Add(Regex.Match(arg, @"(\w+)\W*$").Groups[1].Value);
        foreach (var p in props)
        {
            var isKey = p.Name == "Id" || p.Name == e.Name + "Id" || p.GetAttributes().Any(a => a.AttributeClass?.Name is "KeyAttribute" or "Key");
            if (isKey) { t.Indexed.Add(p.Name); t.Unique.Add(p.Name); }
            // convenção do EF: toda chave estrangeira ganha índice
            if (p.Name.EndsWith("Id") && props.Any(n => n.Name == p.Name[..^2])) t.Indexed.Add(p.Name);
        }
        return ByEntity[e.Name] = byTable[t.Name] = byTable[setName] = t;
    }

    private Table? ConfiguredEntity(Workspace ws, InvocationExpressionSyntax inv, ClassDeclarationSyntax owner)
    {
        // modelBuilder.Entity<T>()... na cadeia ou em volta do lambda; senão, IEntityTypeConfiguration<T>
        var text = inv.DescendantNodes().OfType<GenericNameSyntax>().Concat(inv.Ancestors().OfType<InvocationExpressionSyntax>().Select(a => a.Expression).OfType<MemberAccessExpressionSyntax>().Select(m => m.Name).OfType<GenericNameSyntax>())
            .FirstOrDefault(g => g.Identifier.Text == "Entity")?.TypeArgumentList.Arguments[0].ToString()
            ?? owner.BaseList?.Types.Select(t => t.Type).OfType<GenericNameSyntax>().FirstOrDefault(g => g.TypeArgumentList.Arguments.Count == 1)?.TypeArgumentList.Arguments[0].ToString();
        return text == null ? null : ByEntity.GetValueOrDefault(text.Split('.').Last());
    }

    private void ReadSql(string sql)
    {
        foreach (Match m in Regex.Matches(sql, @"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?([\w.\[\]""]+)\s*\((.*?)(?:\n\s*\)|\)\s*;|\bGO\b|\z)", RegexOptions.IgnoreCase | RegexOptions.Singleline))
        {
            var t = ForSql(m.Groups[1].Value);
            foreach (Match k in Regex.Matches(m.Groups[2].Value, @"(?:^|,)\s*\[?(\w+)\]?\s[^,]*?PRIMARY\s+KEY(?!\s*(?:NON)?CLUSTERED?\s*\()|PRIMARY\s+KEY\s*(?:NON)?(?:CLUSTERED)?\s*\(\s*\[?(\w+)", RegexOptions.IgnoreCase))
            { var c = k.Groups[1].Success && k.Groups[1].Value != "CONSTRAINT" ? k.Groups[1].Value : k.Groups[2].Value; if (c != "") { t.Indexed.Add(c); t.Unique.Add(c); } }
        }
        foreach (Match m in Regex.Matches(sql, @"CREATE\s+(UNIQUE\s+)?(?:NON)?(?:CLUSTERED\s+)?INDEX\s+\S+\s+ON\s+([\w.\[\]""]+)\s*\(\s*\[?(\w+)", RegexOptions.IgnoreCase)) ForSql(m.Groups[2].Value).Indexed.Add(m.Groups[3].Value);
        foreach (Match m in Regex.Matches(sql, @"CREATE\s+(?:OR\s+(?:ALTER|REPLACE)\s+)?PROC(?:EDURE)?\s+([\w.\[\]""]+)(.*?)(?=\bGO\b|\z)", RegexOptions.IgnoreCase | RegexOptions.Singleline)) Procedures[Clean(m.Groups[1].Value)] = m.Groups[2].Value;
    }

    private Table ForSql(string name)
    {
        name = Clean(name);
        if (!byTable.TryGetValue(name, out var t)) byTable[name] = t = new Table { Name = name };
        t.Known = true;
        return t;
    }

    // table,rows,indexes  (primeira coluna de cada índice, separadas por ;)
    private void ReadStats(string file)
    {
        foreach (var line in File.ReadLines(file).Skip(1))
        {
            var p = line.Split(',');
            if (p.Length < 2 || !long.TryParse(p[1].Trim().Trim('"'), out var rows)) continue;
            var t = ForSql(p[0].Trim().Trim('"'));
            t.Rows = rows;
            if (p.Length <= 2) continue;
            t.Indexed.Clear();
            foreach (var c in p[2].Trim().Trim('"').Split(';', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)) t.Indexed.Add(c);
        }
    }
}
