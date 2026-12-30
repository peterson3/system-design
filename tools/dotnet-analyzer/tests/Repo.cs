namespace SysDesign.Analyzer.Tests;

/// <summary>Repositório temporário: cada teste escreve só o código que interessa.</summary>
public sealed class Repo : IDisposable
{
    public string Dir { get; } = Directory.CreateTempSubdirectory("sysdesign-").FullName;
    public string Code => Path.Combine(Dir, "App");

    public const string Usings = "using System; using Microsoft.AspNetCore.Mvc; using System.Linq; using System.Collections.Generic; using System.Net.Http; using System.Net.Http.Json; using System.Threading; using System.Threading.Tasks; using Microsoft.EntityFrameworkCore; using Dapper;\n";
    public const string Model = """
        public class Order { public int Id { get; set; } public int CustomerId { get; set; } public string Status { get; set; } = ""; public Customer Customer { get; set; } = null!; public List<Item> Items { get; set; } = new(); public List<Note> Notes { get; set; } = new(); }
        public class Customer { public int Id { get; set; } public string Email { get; set; } = ""; }
        public class Item { public int Id { get; set; } public int OrderId { get; set; } }
        public class Note { public int Id { get; set; } public int OrderId { get; set; } }
        public class ShopDbContext : DbContext { public DbSet<Order> Orders => Set<Order>(); public DbSet<Customer> Customers => Set<Customer>(); public DbSet<Item> Items => Set<Item>(); }
        """;

    public Repo Write(string path, string text)
    {
        var file = Path.Combine(Dir, path);
        Directory.CreateDirectory(Path.GetDirectoryName(file)!);
        File.WriteAllText(file, text);
        return this;
    }

    public Workspace Workspace()
    {
        Write("App/App.csproj", "<Project Sdk=\"Microsoft.NET.Sdk.Web\"><PropertyGroup><TargetFramework>net8.0</TargetFramework></PropertyGroup></Project>");
        return Analyzer.Workspace.Load(Code);
    }

    public (Graph graph, Settings settings, Schema schema) Analyze(string code, string? stats = null)
    {
        Write("App/Code.cs", Usings + code + "\n" + Model);
        var ws = Workspace();
        var schema = Schema.Load(ws, stats); var graph = new Graph();
        var settings = Settings.Load(RepoGroup.FromCode(Code), "prod");
        new CodeWalker(ws, schema, settings, graph).Run();
        return (graph, settings, schema);
    }

    /// <summary>Analisa o corpo de um endpoint que recebe db, http e um id.</summary>
    public static Graph Endpoint(string body, string more = "")
    {
        using var repo = new Repo();
        return repo.Analyze($$"""
            [Route("orders")]
            public class OrdersController(ShopDbContext db, System.Data.IDbConnection sql, HttpClient http) : ControllerBase
            {
                [HttpGet("{id}")]
                public async Task<object?> Get(int id, string term) { {{body}} }
            }
            {{more}}
            """).graph;
    }

    public void Dispose() => Directory.Delete(Dir, true);
}

public static class GraphAssert
{
    public static HashSet<string> Rules(this Graph g) => g.Nodes.Values.SelectMany(n => n.Findings).Select(f => f.Rule).ToHashSet();
    public static List<GraphNode> Of(this Graph g, string type) => g.Nodes.Values.Where(n => n.Type == type).ToList();
}
