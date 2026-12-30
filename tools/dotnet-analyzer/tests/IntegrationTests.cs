namespace SysDesign.Analyzer.Tests;

public class IntegrationTests
{
    private const string Client = "public class StockClient(HttpClient http) { public async Task<string> Read(int id) => await http.GetStringAsync($\"/stock/{id}?full=1\"); }";

    private static Graph Call(string body) { using var repo = new Repo(); return repo.Analyze($$"""
        [Route("s")] public class C(StockClient stock, ShopDbContext db) : ControllerBase
        { [HttpGet("{id}")] public async Task<object?> G(int id) { {{body}} } }
        {{Client}}
        """).graph; }

    [Fact]
    public void Guarda_verbo_e_rota_da_integracao()
    {
        var call = Assert.Single(Call("return await stock.Read(id);").Of("httpcall"));
        Assert.Equal("GET /stock/{p}", call.Route);
    }

    [Fact]
    public void Aponta_falta_de_timeout_e_resiliencia() => Assert.Superset(new HashSet<string> { "http-timeout", "http-no-resilience" }, Call("return await stock.Read(id);").Rules());

    [Fact]
    public void Aponta_http_dentro_de_transacao() => Assert.Contains("http-in-transaction", Call("await using var t = await db.Database.BeginTransactionAsync(); await stock.Read(id); await t.CommitAsync(); return null;").Rules());

    [Fact]
    public void Lock_em_memoria_com_io_e_apontado()
    {
        using var repo = new Repo();
        var g = repo.Analyze("""
            [Route("l")] public class C(ShopDbContext db) : ControllerBase
            { static readonly SemaphoreSlim Gate = new(1, 1);
              [HttpPost] public async Task P(int id) { await Gate.WaitAsync(); try { await db.Orders.FirstAsync(o => o.Id == id); } finally { Gate.Release(); } } }
            """).graph;
        Assert.Contains("lock-io", g.Rules());
        Assert.Equal("process", g.Of("endpoint").Single().Config["lock"]);
    }
}
