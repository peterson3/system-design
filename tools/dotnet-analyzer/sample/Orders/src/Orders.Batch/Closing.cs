using Microsoft.EntityFrameworkCore;
using Orders.Api.Infra;

namespace Orders.Batch;

public static class Closing
{
    public static async Task Main(string[] args)
    {
        await using var db = new OrdersDbContext(new DbContextOptions<OrdersDbContext>());
        var open = await db.Orders.Where(o => o.Status == "OPEN").ToListAsync();
        foreach (var order in open)
        {
            order.Status = "CLOSED";
            await db.SaveChangesAsync();
        }
        // DbContext não aceita consultas em paralelo
        await Task.WhenAll(open.Select(o => db.Customers.FirstAsync(c => c.Id == o.CustomerId)));
    }
}
