using MassTransit;
using MediatR;
using Microsoft.EntityFrameworkCore;
using Orders.Api.Features;
using Orders.Api.Infra;
using Refit;

var builder = WebApplication.CreateBuilder(args);
builder.Services.AddControllers();
builder.Services.AddMemoryCache();
builder.Services.AddStackExchangeRedisCache(o => o.Configuration = builder.Configuration["Redis:Endpoint"]);
builder.Services.AddDbContext<OrdersDbContext>(o => o.UseLazyLoadingProxies().UseSqlServer(builder.Configuration.GetConnectionString("Orders")));
builder.Services.AddMediatR(c => c.RegisterServicesFromAssemblyContaining<Program>());
builder.Services.AddScoped<IOrderRepository, OrderRepository>();
builder.Services.AddScoped<CreateOrderUseCase>();
builder.Services.AddScoped<ApproveOrderUseCase>();
builder.Services.AddScoped<CancelOrderUseCase>();
builder.Services.AddRefitClient<IPricingApi>();
builder.Services.AddHttpClient<IFraudClient, FraudClient>(c => c.Timeout = TimeSpan.FromSeconds(builder.Configuration.GetValue<int>("Fraud:TimeoutSeconds"))).AddStandardResilienceHandler();
builder.Services.AddMassTransit(x => { x.AddConsumer<OrderCreatedConsumer>(); x.UsingRabbitMq((_, _) => { }); });

var app = builder.Build();
app.MapControllers();
app.MapGroup("/orders").MapOrders();
app.Run();

public static class OrderEndpoints
{
    public static void MapOrders(this IEndpointRouteBuilder group)
    {
        group.MapGet("/{id:int}", async (int id, ISender sender) => Results.Ok(await sender.Send(new GetOrderQuery(id))));
        group.MapGet("/", async (string term, ISender sender) => Results.Ok(await sender.Send(new SearchOrdersQuery(term))));
        group.MapGet("/report", async (DateTime day, ISender sender) => Results.Ok(await sender.Send(new ReportQuery(day))));
        group.MapPost("/", async (CreateOrderRequest body, CreateOrderUseCase useCase, CancellationToken ct) => Results.Ok(await useCase.ExecuteAsync(body, ct)));
        group.MapPost("/{id:int}/approve", async (int id, ApproveOrderUseCase useCase, CancellationToken ct) => { await useCase.ExecuteAsync(id, ct); return Results.NoContent(); });
        group.MapPost("/{id:int}/cancel", async (int id, CancelOrderUseCase useCase, CancellationToken ct) => { await useCase.ExecuteAsync(id, ct); return Results.NoContent(); });
    }
}
