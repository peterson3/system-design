using Microsoft.EntityFrameworkCore;
using Orders.Api.Infra;

namespace Orders.Api.Features;

// Os dois mexem no pedido e nos itens, em ordem contrária: aparece no mapa de locks como risco de deadlock.
public class ApproveOrderUseCase(OrdersDbContext db)
{
    public async Task ExecuteAsync(int id, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        var order = await db.Orders.FirstAsync(o => o.Id == id, ct);
        order.Status = "APPROVED";
        await db.SaveChangesAsync(ct);
        await db.Items.Where(i => i.OrderId == id).ExecuteUpdateAsync(s => s.SetProperty(i => i.Price, i => i.Price * 0.9m), ct);
        await transaction.CommitAsync(ct);
    }
}

public class CancelOrderUseCase(OrdersDbContext db)
{
    public async Task ExecuteAsync(int id, CancellationToken ct)
    {
        await using var transaction = await db.Database.BeginTransactionAsync(ct);
        await db.Items.Where(i => i.OrderId == id).ExecuteDeleteAsync(ct);
        await db.Orders.Where(o => o.Id == id).ExecuteUpdateAsync(s => s.SetProperty(o => o.Status, "CANCELLED"), ct);
        await transaction.CommitAsync(ct);
    }
}
