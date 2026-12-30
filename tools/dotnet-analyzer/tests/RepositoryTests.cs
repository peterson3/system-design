namespace SysDesign.Analyzer.Tests;

public class RepositoryTests
{
    [Theory]
    [InlineData("App.Config", "App.LoadTests")]
    [InlineData("App-.config", "App-.loadTests")]
    [InlineData("app_config", "app-k6")]
    public void Encontra_o_trio(string config, string load)
    {
        using var repo = new Repo();
        repo.Workspace(); repo.Write($"{config}/a.json", "{}").Write($"{load}/a.js", "").Write("Outro/leia.md", "");
        var g = Assert.Single(RepoGroup.Discover(repo.Dir));
        Assert.Equal((config, load), (Path.GetFileName(g.Config), Path.GetFileName(g.LoadTests)));
    }

    [Fact]
    public void Sem_os_outros_dois_fica_nulo()
    {
        using var repo = new Repo(); repo.Workspace();
        var g = RepoGroup.FromCode(repo.Code);
        Assert.Null(g.Config); Assert.Null(g.LoadTests);
    }

    [Fact]
    public void Config_usa_o_ambiente_pedido_e_le_os_pods()
    {
        using var repo = new Repo(); repo.Workspace();
        repo.Write("App.Config/prod/appsettings.json", "{\"Db\":\"Max Pool Size=77\"}").Write("App.Config/dev/appsettings.json", "{\"Db\":\"Max Pool Size=5\"}")
            .Write("App.Config/prod/k8s.yaml", "spec:\n  replicas: 6\n  template:\n    spec:\n      containers:\n      - resources:\n          limits:\n            cpu: 750m\n");
        var s = Settings.Load(RepoGroup.FromCode(repo.Code), "prod");
        Assert.Equal(77, s.MaxPoolSize); Assert.Equal(6, s.Pod["replicas"]); Assert.Equal(750, s.Pod["cpu"]); Assert.Equal(2, s.FromConfig);
        Assert.Equal(5, Settings.Load(RepoGroup.FromCode(repo.Code), "dev").MaxPoolSize);
    }

    [Fact]
    public void Teste_de_carga_define_pesos_e_taxa()
    {
        using var repo = new Repo();
        repo.Write("L/a.js", "import http from 'k6/http';\nexport const options = { rate: 30 };\nhttp.get(`${B}/orders/1`); http.get(`${B}/orders/2`);");
        var g = new Graph(); g.Entries.Add(new EntryPoint("a", "a", "http", "GET /orders/{id}")); g.Entries.Add(new EntryPoint("b", "b", "http", "POST /orders"));
        var r = LoadTests.Apply(Path.Combine(repo.Dir, "L"), g, new());
        Assert.Equal((60d, 1, 1), (r.Rps, r.Scripts, r.Endpoints));
        Assert.Equal([2d, 0d], g.Entries.Select(e => e.Weight));
    }

    [Fact]
    public void Script_sql_informa_indices()
    {
        using var repo = new Repo();
        repo.Write("App/db.sql", "CREATE TABLE dbo.Pedidos (\n Id int PRIMARY KEY,\n Codigo varchar(10)\n);\nCREATE INDEX IX_C ON dbo.Pedidos (Codigo);");
        var (_, _, schema) = repo.Analyze("");
        var t = schema.Find("[dbo].[Pedidos]")!;
        Assert.Superset(new HashSet<string> { "Id", "Codigo" }, t.Indexed); Assert.Contains("Id", t.Unique);
    }
}

public class EntryPointTests
{
    [Theory]
    [InlineData("[Route(\"api/[controller]\")] public class A : ControllerBase { [HttpGet(\"{id}\")] public int G(int id) => 1; }", "GET /api/a/{id}")]
    [InlineData("[Microsoft.AspNetCore.Mvc.Route(\"x\")] public class A : Microsoft.AspNetCore.Mvc.ControllerBase { [Microsoft.AspNetCore.Mvc.HttpPostAttribute] public int G() => 1; }", "POST /x")]
    [InlineData("public static class P { public static void M(WebApplication app) { var g = app.MapGroup(\"/v1\"); g.MapPut(\"/y/{id}\", (int id) => id); } }", "PUT /v1/y/{id}")]
    [InlineData("public record Pago(int Id); public class PagoConsumer : MassTransit.IConsumer<Pago> { public Task Consume(MassTransit.ConsumeContext<Pago> c) => Task.CompletedTask; }", "Consumir Pago")]
    [InlineData("public class Limpeza : Microsoft.Extensions.Hosting.BackgroundService { protected override Task ExecuteAsync(CancellationToken c) => Task.CompletedTask; }", "Limpeza")]
    public void Reconhece(string code, string label)
    {
        using var repo = new Repo();
        Assert.Equal(label, Assert.Single(repo.Analyze(code).graph.Entries).Label);
    }
}

public class GraphTests
{
    [Fact]
    public void Nao_cria_ciclo_nem_laco()
    {
        var g = new Graph(); foreach (var id in new[] { "a", "b", "c" }) g.Node(id, "usecase", id);
        g.Link("a", "b", 100); g.Link("b", "c", 100); g.Link("c", "a", 100); g.Link("a", "a", 100);
        Assert.Equal(2, g.Edges.Count);
    }

    [Fact]
    public void Chamadas_repetidas_somam_ate_o_limite()
    {
        var g = new Graph(); g.Node("a", "usecase", "a"); g.Node("b", "usecase", "b");
        g.Link("a", "b", 100); g.Link("a", "b", 50); Assert.Equal(150, g.Edges.Single().Ratio);
        g.Link("a", "b", 1e9); Assert.Equal(10_000, g.Edges.Single().Ratio);
    }

    [Fact]
    public void Achado_repetido_entra_uma_vez()
    {
        var n = new Graph().Node("a", "usecase", "a"); var f = new Finding("r", "alta", "m", "f", "a.cs", 1);
        n.Add(f); n.Add(f with { }); Assert.Single(n.Findings);
    }
}
