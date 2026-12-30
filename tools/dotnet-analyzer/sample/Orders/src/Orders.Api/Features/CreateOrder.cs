using MassTransit;
using Microsoft.EntityFrameworkCore;
using Orders.Api.Infra;

namespace Orders.Api.Features;

public record CreateOrderRequest(int CustomerId, bool Express);
public record OrderCreated(int OrderId);

public class CreateOrderUseCase(OrdersDbContext db, IFraudClient fraud, IPricingApi pricing, IPublishEndpoint bus)
{
    private static readonly SemaphoreSlim Gate = new(1, 1);

    public async Task<int> ExecuteAsync(CreateOrderRequest request, CancellationToken ct)
    {
        await Gate.WaitAsync(ct);
        try
        {
            await using var transaction = await db.Database.BeginTransactionAsync(ct);
            var approved = await fraud.CheckAsync(request.CustomerId, ct);
            var quote = await pricing.GetQuoteAsync(request.CustomerId);
            var order = new Order { CustomerId = request.CustomerId };

            switch (request.Express)
            {
                case true:
                    await db.Items.Where(i => i.ProductId == 10).CountAsync(ct);
                    break;
                default:
                    await db.Customers.FindAsync(request.CustomerId);
                    break;
            }

            db.Orders.Add(order);
            await db.SaveChangesAsync(ct);
            await transaction.CommitAsync(ct);
            await bus.Publish(new OrderCreated(order.Id), ct);
            return order.Id;
        }
        finally { Gate.Release(); }
    }
}

public class OrderCreatedConsumer(IOrderRepository repository) : IConsumer<OrderCreated>
{
    public async Task Consume(ConsumeContext<OrderCreated> context)
    {
        var all = await repository.AllAsync();
        var mine = all.Where(o => o.Id == context.Message.OrderId).ToList();
    }
}
