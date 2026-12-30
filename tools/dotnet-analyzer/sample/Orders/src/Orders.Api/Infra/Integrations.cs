using Refit;

namespace Orders.Api.Infra;

public record Quote(decimal Total);
public interface IPricingApi { [Get("/quotes/{id}")] Task<Quote> GetQuoteAsync(int id); }

public interface IFraudClient { Task<bool> CheckAsync(int customerId, CancellationToken ct); }
public class FraudClient(HttpClient http) : IFraudClient
{
    public async Task<bool> CheckAsync(int customerId, CancellationToken ct)
    {
        var response = await http.PostAsJsonAsync("/fraud/check", new { customerId }, ct);
        return response.IsSuccessStatusCode;
    }
}
