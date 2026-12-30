using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Metadata.Builders;

namespace Orders.Api.Infra;

public class Order
{
    public int Id { get; set; }
    public int CustomerId { get; set; }
    public string Status { get; set; } = "";
    public string Notes { get; set; } = "";
    public DateTime CreatedAt { get; set; }
    public virtual Customer Customer { get; set; } = null!;
    public virtual ICollection<OrderItem> Items { get; set; } = new List<OrderItem>();
    public virtual ICollection<Payment> Payments { get; set; } = new List<Payment>();
}
public class Customer { public int Id { get; set; } public string Name { get; set; } = ""; public string Email { get; set; } = ""; }
public class OrderItem { public int Id { get; set; } public int OrderId { get; set; } public virtual Order Order { get; set; } = null!; public int ProductId { get; set; } public decimal Price { get; set; } }
public class Payment { public int Id { get; set; } public int OrderId { get; set; } public virtual Order Order { get; set; } = null!; public decimal Amount { get; set; } }

public class OrdersDbContext(DbContextOptions<OrdersDbContext> options) : DbContext(options)
{
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<Customer> Customers => Set<Customer>();
    public DbSet<OrderItem> Items => Set<OrderItem>();
    protected override void OnModelCreating(ModelBuilder b) => b.ApplyConfiguration(new OrderMap());
}
public class OrderMap : IEntityTypeConfiguration<Order>
{
    public void Configure(EntityTypeBuilder<Order> b)
    {
        b.ToTable("TB_ORDER");
        b.HasIndex(x => new { x.CreatedAt, x.CustomerId });
    }
}

public interface IOrderRepository
{
    Task<Order?> GetByIdAsync(int id, CancellationToken ct);
    Task<Order?> GetFullAsync(int id, CancellationToken ct);
    Task<List<Order>> SearchAsync(string term, CancellationToken ct);
    Task<List<Order>> AllAsync();
    Task SaveAsync(Order order, CancellationToken ct);
}
public class OrderRepository(OrdersDbContext db) : IOrderRepository
{
    public Task<Order?> GetByIdAsync(int id, CancellationToken ct) => db.Orders.AsNoTracking().FirstOrDefaultAsync(o => o.Id == id, ct);

    public Task<Order?> GetFullAsync(int id, CancellationToken ct) =>
        db.Orders.Include(o => o.Items).Include(o => o.Payments).Include(o => o.Customer).FirstOrDefaultAsync(o => o.Id == id, ct);

    public async Task<List<Order>> SearchAsync(string term, CancellationToken ct)
    {
        var query = db.Orders.AsQueryable();
        if (!string.IsNullOrEmpty(term)) query = query.Where(o => o.Notes.ToLower().Contains(term));
        return await query.ToListAsync(ct);
    }

    public Task<List<Order>> AllAsync() => db.Orders.ToListAsync();

    public async Task SaveAsync(Order order, CancellationToken ct) { db.Orders.Add(order); await db.SaveChangesAsync(ct); }
}
