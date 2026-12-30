namespace SysDesign.Analyzer.Tests;

public class QueryTests
{
    [Theory]
    [InlineData("return await db.Orders.ToListAsync();", "ef-unbounded")]
    [InlineData("return await db.Orders.Where(o => o.Status == term).ToListAsync();", "ef-no-index")]
    [InlineData("return await db.Customers.FirstOrDefaultAsync(c => c.Email.ToLower() == term);", "ef-non-sargable")]
    [InlineData("return await db.Orders.Include(o => o.Items).Include(o => o.Notes).Where(o => o.Id == id).ToListAsync();", "ef-cartesian")]
    [InlineData("return db.Orders.Where(o => o.Id == id).ToList();", "sync-io")]
    [InlineData("return db.Orders.Where(o => o.Id == id).ToListAsync().Result;", "async-blocking")]
    [InlineData("foreach (var x in new[] { 1, 2 }) await db.Customers.FirstAsync(c => c.Id == x); return null;", "ef-n1")]
    [InlineData("foreach (var x in new[] { 1, 2 }) { db.Items.Add(new Item()); await db.SaveChangesAsync(); } return null;", "ef-save-loop")]
    [InlineData("return await sql.QueryAsync<Order>(\"SELECT * FROM Orders WHERE Id = @id\", new { id });", "sql-select-star")]
    [InlineData("return await sql.QueryAsync<Order>($\"SELECT Id FROM Orders WHERE Status = '{term}'\");", "sql-injection")]
    public void Aponta(string body, string rule) => Assert.Contains(rule, Repo.Endpoint(body).Rules());

    [Fact]
    public void Query_boa_nao_gera_achado_grave()
    {
        var g = Repo.Endpoint("return await db.Orders.AsNoTracking().Where(o => o.Id == id).Select(o => new { o.Id }).FirstOrDefaultAsync();");
        Assert.DoesNotContain(g.Nodes.Values.SelectMany(n => n.Findings), f => f.Severity is "alta" or "media");
        var q = Assert.Single(g.Of("dbquery"));
        Assert.Equal("seek", q.Config["access"]);
        Assert.Contains("Orders", q.Tables!);
    }

    [Fact]
    public void Laco_multiplica_as_execucoes_e_ramo_divide_a_chance()
    {
        var g = Repo.Endpoint("if (id > 5) return await db.Customers.FirstAsync(c => c.Id == id); foreach (var x in new[] { 1, 2 }) await db.Orders.FirstAsync(o => o.Id == x); return null;");
        Assert.Contains(g.Of("dbquery"), q => q.Config.TryGetValue("executions", out var n) && Convert.ToDouble(n) == 10);
        Assert.Contains(g.Edges, e => e.Ratio == 50);
    }

    [Fact]
    public void Volume_informado_substitui_a_suposicao()
    {
        using var repo = new Repo();
        repo.Write("stats.csv", "table,rows,indexes\nOrders,5000000,Id;Status\n");
        var (g, _, _) = repo.Analyze("""
            [Route("o")] public class C(ShopDbContext db) : ControllerBase
            { [HttpGet] public async Task<object> G(string s) => await db.Orders.AsNoTracking().Where(o => o.Status == s).Take(10).ToListAsync(); }
            """, Path.Combine(repo.Dir, "stats.csv"));
        var q = Assert.Single(g.Of("dbquery"));
        Assert.Equal(5_000_000L, q.Config["rows"]);
        Assert.DoesNotContain("ef-no-index", g.Rules());
    }

    [Theory]
    [InlineData("SELECT a FROM dbo.Pedidos p JOIN [Clientes] c ON c.Id = p.Id WHERE p.X = 1", new[] { "Pedidos", "Clientes" })]
    [InlineData("UPDATE Pedidos SET X = 1 WHERE Id = 2", new[] { "Pedidos" })]
    [InlineData("INSERT INTO Log (a) VALUES (1)", new[] { "Log" })]
    public void Sql_lista_as_tabelas(string sql, string[] tables) => Assert.Equal(tables, SqlText.Tables(sql));

    [Theory]
    [InlineData("SELECT Id FROM T WHERE YEAR(D) = 2024", "sql-non-sargable")]
    [InlineData("SELECT Id FROM T WHERE Nome LIKE '%a'", "sql-like")]
    [InlineData("DELETE FROM T", "sql-write-all")]
    [InlineData("SELECT Id FROM T WITH (NOLOCK) WHERE Id = 1", "sql-nolock")]
    [InlineData("SELECT Id FROM T WHERE Id NOT IN (SELECT Id FROM U)", "sql-not-in")]
    [InlineData("SELECT Id FROM T", "sql-unbounded")]
    public void Sql_aponta(string sql, string rule) => Assert.Contains(SqlText.Analyze(sql, new Schema()).Issues, i => i.rule == rule);
}
