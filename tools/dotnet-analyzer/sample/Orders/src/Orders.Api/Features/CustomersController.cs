using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Orders.Api.Infra;

namespace Orders.Api.Features;

[ApiController]
[Route("api/[controller]")]
public class CustomersController(OrdersDbContext db, IMemoryCache cache) : ControllerBase
{
    [HttpGet]
    [ResponseCache(Duration = 60)]
    public IActionResult List(int page) => Ok(db.Customers.Skip(page * 20).Take(20).ToList());

    [HttpGet("{id:int}")]
    public async Task<IActionResult> Get(int id)
    {
        var customer = await cache.GetOrCreateAsync($"customer:{id}", entry => db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Id == id));
        return customer is null ? NotFound() : Ok(customer);
    }

    [HttpGet("by-email")]
    public IActionResult ByEmail(string email) => Ok(db.Customers.AsNoTracking().FirstOrDefaultAsync(c => c.Email == email).Result);
}
