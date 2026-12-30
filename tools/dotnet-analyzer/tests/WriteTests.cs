namespace SysDesign.Analyzer.Tests;

public class WriteTests
{
    private static List<Step> Steps(string body, string more = "") => Repo.Endpoint(body, more).Of("endpoint").Single().Steps ?? [];
    private static string Show(IEnumerable<Step> steps) => string.Join(" ", steps.Select(s => string.Join("+", s.Uses.Select(u => $"{u.Op}:{u.Table}")) + (s.Tx > 0 ? "*" : "") + (s.Loop ? "~" : "")));

    [Theory]
    [InlineData("db.Orders.Add(new Order()); await db.SaveChangesAsync(); return null;", "insert:Orders")]
    [InlineData("var o = await db.Orders.FirstAsync(x => x.Id == id); o.Status = \"X\"; await db.SaveChangesAsync(); return o;", "update:Orders")]
    [InlineData("var o = await db.Orders.FirstAsync(x => x.Id == id); o.CustomerId--; o.Items.Add(new Item()); db.Remove(o.Customer); await db.SaveChangesAsync(); return o;", "update:Orders+insert:Items+delete:Customers")]
    [InlineData("var o = new Order(); o.Status = \"X\"; await db.SaveChangesAsync(); return o;", "")]
    [InlineData("return new Order { Status = \"X\" };", "")]
    public void Tabelas_gravadas_pelo_SaveChanges(string body, string expected) => Assert.Equal(expected, Show(Steps(body)));

    [Fact]
    public void Metodo_da_entidade_conta_como_alteracao() => Assert.Equal("update:Contas", Show(Steps("var x = await more.Contas.FindAsync(id); x?.Debitar(1); await more.SaveChangesAsync(); return null;".Replace("more.", "((OutroDbContext)null!)."),
        "public class Conta { public int Id { get; set; } public decimal Saldo { get; private set; } public void Debitar(decimal v) { Saldo -= v; } } public class OutroDbContext : DbContext { public DbSet<Conta> Contas => Set<Conta>(); }")));

    [Fact]
    public void Transacao_cobre_do_begin_ao_commit() => Assert.Equal("update:Customers* insert:Items* delete:Orders", Show(Steps("""
        using (var t = await db.Database.BeginTransactionAsync())
        {
            await sql.ExecuteAsync("UPDATE c SET Email = '' FROM Customers c WHERE c.Id = @id");
            db.Items.Add(new Item()); await db.SaveChangesAsync();
            await t.CommitAsync();
            await sql.ExecuteAsync("DELETE FROM Orders WHERE Id = @id");
        }
        return null;
        """)));

    [Fact]
    public void Unit_of_work_grava_o_que_o_chamador_mudou()
    {
        const string uow = "public class UnitOfWork(ShopDbContext db) { public async Task CommitAsync() => await db.SaveChangesAsync(); } public class Repo1(ShopDbContext db) { public void Add(Order o) => db.Orders.Add(o); }";
        using var repo = new Repo();
        var g = repo.Analyze($$"""
            [Route("x")] public class C(Repo1 orders, UnitOfWork uow, ShopDbContext db) : ControllerBase
            { [HttpPost("a")] public async Task A() { orders.Add(new Order()); await uow.CommitAsync(); }
              [HttpPost("b")] public async Task B() { db.Items.Add(new Item()); await uow.CommitAsync(); db.Customers.Add(new Customer()); await uow.CommitAsync(); } }
            {{uow}}
            """).graph;
        Assert.Equal(["insert:Orders", "insert:Items insert:Customers"], g.Of("endpoint").Select(n => Show(n.Steps!)));
    }

    [Fact]
    public void Sql_com_varias_instrucoes_e_transacao_no_texto() => Assert.Equal("update:Orders* insert:Items*", Show(Steps("await sql.ExecuteAsync(\"BEGIN TRAN; UPDATE Orders SET Status = 1 WHERE Id = @id; INSERT INTO Items (OrderId) VALUES (@id); COMMIT\"); return null;")));

    [Fact]
    public void Use_case_vira_chamada_e_so_aparece_se_grava()
    {
        const string more = "public class PagarUseCase(ShopDbContext db) { public async Task Execute() { db.Orders.Add(new Order()); await db.SaveChangesAsync(); } } public class LerUseCase { public Task Execute() => Task.CompletedTask; }";
        using var repo = new Repo();
        var g = repo.Analyze($$"""[Route("x")] public class C(PagarUseCase p, LerUseCase l) : ControllerBase { [HttpPost] public async Task A() { await l.Execute(); await p.Execute(); } } {{more}}""").graph;
        var call = Assert.Single(g.Of("endpoint").Single().Steps!);
        Assert.Equal(("call", "PagarUseCase"), (call.Kind, g.Nodes[call.Node!].Name));
    }
}

public class MessagingTests
{
    private const string Mass = "namespace MassTransit { public interface IConsumer<T> { Task Consume(ConsumeContext<T> c); } public interface ConsumeContext<T> { T Message { get; } Guid? MessageId { get; } } public interface IPublishEndpoint { Task Publish<T>(T m); } }";
    private static Graph Consumer(string body, string more = "") { using var repo = new Repo(); return repo.Analyze($$"""
        public record Pago(int Id); public class PagoConsumer(ShopDbContext db) : MassTransit.IConsumer<Pago> { public async Task Consume(MassTransit.ConsumeContext<Pago> c) { {{body}} } }
        {{more}} {{Mass}} public static class Marca { public const string A = "UsingRabbitMq"; }
        """).graph; }
    private const string Insert = "db.Orders.Add(new Order()); await db.SaveChangesAsync();";

    [Fact]
    public void Consumidor_sem_retry_e_sem_idempotencia()
    {
        var g = Consumer(Insert);
        Assert.Superset(new HashSet<string> { "msg-no-retry", "msg-not-idempotent" }, g.Rules());
        var q = g.Of("rabbitmq").Single().Config;
        Assert.Equal(("drop", true, false), (q["onFail"], q["dlq"], q["idempotent"]));
    }

    [Fact]
    public void Retry_configurado_e_mensagem_verificada()
    {
        var g = Consumer("if (await db.Items.AnyAsync(i => i.Id == 1)) return; " + Insert, "public static class Bus { public static void X(dynamic r) { r.UseMessageRetry(new Action<dynamic>(k => k.Interval(4, TimeSpan.FromSeconds(30)))); } }");
        Assert.DoesNotContain("msg-no-retry", g.Rules()); Assert.DoesNotContain("msg-not-idempotent", g.Rules());
        var q = g.Of("rabbitmq").Single().Config;
        Assert.Equal(("retry", 4, 30d, true), (q["onFail"], q["maxRetries"], q["retryDelay"], q["idempotent"]));
    }

    [Theory]
    [InlineData("", true)]
    [InlineData("public class OutboxMessage { }", false)]
    public void Publicar_depois_de_gravar_pede_outbox(string more, bool expected)
    {
        using var repo = new Repo();
        var g = repo.Analyze($$"""
            public record Pago(int Id);
            [Route("x")] public class C(ShopDbContext db, MassTransit.IPublishEndpoint bus) : ControllerBase { [HttpPost] public async Task A() { {{Insert}} await bus.Publish(new Pago(1)); } }
            {{more}} {{Mass}}
            """).graph;
        Assert.Equal(expected, g.Rules().Contains("msg-no-outbox"));
    }

    [Fact]
    public void Cliente_RabbitMQ_puro()
    {
        using var repo = new Repo();
        var g = repo.Analyze("""
            [Route("x")] public class C(RabbitMQ.Client.IModel ch) : ControllerBase { [HttpPost] public void A() { ch.BasicPublish("", "pedidos", null, Array.Empty<byte>()); } }
            public class Ouvinte(RabbitMQ.Client.IModel ch, ShopDbContext db) : Microsoft.Extensions.Hosting.BackgroundService {
              protected override Task ExecuteAsync(CancellationToken t) {
                var consumer = new RabbitMQ.Client.Events.EventingBasicConsumer(ch);
                consumer.Received += async (_, ea) => { try { db.Orders.Add(new Order()); await db.SaveChangesAsync(); ch.BasicAck(1, false); } catch { ch.BasicNack(1, false, requeue: true); } };
                ch.BasicConsume(queue: "pedidos", autoAck: true, consumer: consumer); return Task.CompletedTask; } }
            public static class Marca { public const string A = "using RabbitMQ"; }
            """).graph;
        Assert.Equal(["http", "consumer"], g.Entries.Select(e => e.Kind));
        Assert.Equal("pedidos", g.Of("rabbitmq").Single().Name);
        Assert.Superset(new HashSet<string> { "msg-auto-ack", "msg-requeue-loop", "msg-no-dlq", "msg-no-prefetch", "msg-not-idempotent" }, g.Rules());
        Assert.Equal("requeue", g.Of("rabbitmq").Single().Config["onFail"]);
    }

    [Fact]
    public void Script_k6_do_simulador_traz_pesos_e_carga()
    {
        using var repo = new Repo();
        repo.Write("L/a.js", "// sysdesign-k6 rps=120\nconst R = [\n  { weight: 75.5, name: 'GET /orders/{id}', run: () => 1 },\n  { weight: 24.5, name: 'POST /orders', run: () => 1 },\n];");
        var g = new Graph(); g.Entries.Add(new EntryPoint("a", "a", "http", "GET /orders/{id}")); g.Entries.Add(new EntryPoint("b", "b", "http", "POST /orders"));
        Assert.Equal(120, LoadTests.Apply(Path.Combine(repo.Dir, "L"), g, new()).Rps);
        Assert.Equal([75.5, 24.5], g.Entries.Select(e => e.Weight));
    }
}
