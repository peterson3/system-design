using System.Text.Json;
using MediatR;
using Microsoft.Extensions.Caching.Distributed;
using Orders.Api.Infra;

namespace Orders.Api.Features;

public record GetOrderQuery(int Id) : IRequest<Order?>;

public class GetOrderHandler(IOrderRepository repository, IDistributedCache cache) : IRequestHandler<GetOrderQuery, Order?>
{
    public async Task<Order?> Handle(GetOrderQuery request, CancellationToken ct)
    {
        var cached = await cache.GetStringAsync($"order:{request.Id}", ct);
        if (cached is not null) return JsonSerializer.Deserialize<Order>(cached);

        var order = await repository.GetFullAsync(request.Id, ct);
        await cache.SetStringAsync($"order:{request.Id}", JsonSerializer.Serialize(order), ct);
        return order;
    }
}
