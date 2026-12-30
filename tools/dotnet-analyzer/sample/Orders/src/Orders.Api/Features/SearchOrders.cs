using Dapper;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Microsoft.Data.SqlClient;
using Orders.Api.Infra;

namespace Orders.Api.Features;

public record SearchOrdersQuery(string Term) : IRequest<List<OrderRow>>;
public record OrderRow(int Id, string Customer, decimal Total);

public class SearchOrdersHandler(IOrderRepository repository, OrdersDbContext db, IPricingApi pricing) : IRequestHandler<SearchOrdersQuery, List<OrderRow>>
{
    public async Task<List<OrderRow>> Handle(SearchOrdersQuery request, CancellationToken ct)
    {
        var rows = new List<OrderRow>();
        foreach (var order in await repository.SearchAsync(request.Term, ct))
        {
            var customer = await db.Customers.FirstOrDefaultAsync(c => c.Id == order.CustomerId, ct);
            var quote = await pricing.GetQuoteAsync(order.Id);
            rows.Add(new OrderRow(order.Id, customer!.Name, quote.Total + order.Items.Sum(i => i.Price)));
        }
        return rows;
    }
}

public record ReportQuery(DateTime Day) : IRequest<IEnumerable<OrderRow>>;
public class ReportHandler(IConfiguration configuration) : IRequestHandler<ReportQuery, IEnumerable<OrderRow>>
{
    private const string Sql = """
        SELECT * FROM TB_ORDER o WITH (NOLOCK)
        JOIN Customers c ON c.Id = o.CustomerId
        LEFT JOIN Items i ON i.OrderId = o.Id
        WHERE CONVERT(date, o.CreatedAt) = @day AND c.Name LIKE '%' + @name
        """;

    public async Task<IEnumerable<OrderRow>> Handle(ReportQuery request, CancellationToken ct)
    {
        using var connection = new SqlConnection(configuration.GetConnectionString("Orders"));
        return await connection.QueryAsync<OrderRow>(Sql, new { day = request.Day });
    }
}
