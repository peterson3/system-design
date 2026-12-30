using System.Text.RegularExpressions;
using Microsoft.CodeAnalysis;
using Microsoft.CodeAnalysis.CSharp;
using Microsoft.CodeAnalysis.CSharp.Syntax;

namespace SysDesign.Analyzer;

// Filas: consumidor sem retry, sem DLQ ou sem idempotência, e publicação sem outbox.
public partial class CodeWalker
{
    private readonly Dictionary<string, SyntaxNode> published = new(); // dono → primeira publicação
    private readonly List<(GraphNode node, string queue, SyntaxNode decl, bool raw)> consumers = new();
    public void Consumer(GraphNode node, string queue, SyntaxNode decl, bool raw = false) => consumers.Add((node, queue, decl, raw));

    private static readonly Regex Outbox = new(@"AddEntityFrameworkOutbox|UseBusOutbox|AddMongoDbOutbox|EnableOutbox|\bI?Outbox(Message|Service|Repository|Publisher|Store)?\b|ICapPublisher|AddCap\s*\(|IntegrationEventLog|UseTransactionalSession|PersistMessagesWith");
    private static readonly Regex Inbox = new(@"UseEntityFrameworkOutbox|UseInMemoryInboxOutbox|InboxState|\bI?Inbox(Message|Service|Repository|Store)?\b|EnableOutbox");
    private static readonly Regex Verified = new(@"MessageId|[Ii]dempot|Process(ed|ad[ao])|Duplicat|DeliveryTag\s*==|\.Any(Async)?\(|\.Exists(Async)?\(|NOT\s+EXISTS|\bMERGE\b|ON\s+CONFLICT|IGNORE_DUP_KEY", RegexOptions.IgnoreCase);

    // Fila de BasicPublish: a routing key ou, sem ela, a exchange
    private string? PublishedTo(SeparatedSyntaxList<ArgumentSyntax> args)
    {
        string? Arg(string name, int i) => Text((args.FirstOrDefault(a => a.NameColon?.Name.Identifier.Text == name) ?? args.ElementAtOrDefault(i))?.Expression, 0);
        return Arg("routingKey", 1) is { Length: > 0 } key ? key : Arg("exchange", 0) is { Length: > 0 } ex ? ex : null;
    }

    private static bool IsReceived(AssignmentExpressionSyntax a) => a.IsKind(SyntaxKind.AddAssignmentExpression) && a.Left is MemberAccessExpressionSyntax { Name.Identifier.Text: "Received" or "ReceivedAsync" };
    public static bool Subscribes(TypeDeclarationSyntax t) => t.DescendantNodes().OfType<AssignmentExpressionSyntax>().Any(IsReceived);

    /// <summary>Consumidores com RabbitMQ.Client: consumer.Received += ...</summary>
    public IEnumerable<(string queue, SyntaxNode decl, SyntaxNode body, ISymbol? symbol, TypeDeclarationSyntax type)> RawConsumers()
    {
        if (broker != "rabbitmq") yield break;
        foreach (var a in ws.Compilation.SyntaxTrees.SelectMany(t => t.GetRoot().DescendantNodes().OfType<AssignmentExpressionSyntax>()).Where(IsReceived))
        {
            if (a.Ancestors().OfType<TypeDeclarationSyntax>().FirstOrDefault() is not { } type) continue;
            var symbol = ws.Model(a).GetSymbolInfo(a.Right).Symbol as IMethodSymbol ?? ws.Model(a).GetSymbolInfo(a.Right).CandidateSymbols.FirstOrDefault() as IMethodSymbol;
            var code = a.Right is AnonymousFunctionExpressionSyntax f ? (SyntaxNode?)f.Block ?? f.ExpressionBody
                : symbol?.DeclaringSyntaxReferences.FirstOrDefault()?.GetSyntax() is MethodDeclarationSyntax m ? (SyntaxNode?)m.Body ?? m.ExpressionBody : null;
            if (code == null) continue;
            var consume = Calls(type, "^BasicConsume").FirstOrDefault();
            var queue = consume?.ArgumentList.Arguments is { Count: > 0 } args ? Text((args.FirstOrDefault(x => x.NameColon?.Name.Identifier.Text == "queue") ?? args[0]).Expression, 0) : null;
            yield return (string.IsNullOrWhiteSpace(queue) || queue.Contains('@') ? type.Identifier.Text : queue, a, code, a.Right is AnonymousFunctionExpressionSyntax ? null : symbol, type);
        }
    }

    private static IEnumerable<InvocationExpressionSyntax> Calls(SyntaxNode n, string name) => n.DescendantNodes().OfType<InvocationExpressionSyntax>().Where(i => i.Expression is MemberAccessExpressionSyntax m && Regex.IsMatch(m.Name.Identifier.Text, name));
    private static bool IsTrue(InvocationExpressionSyntax i, string arg, int index) => (i.ArgumentList.Arguments.FirstOrDefault(a => a.NameColon?.Name.Identifier.Text == arg) ?? (i.ArgumentList.Arguments.ElementAtOrDefault(index) is { NameColon: null } p ? p : null))?.Expression.IsKind(SyntaxKind.TrueLiteralExpression) == true;

    private void Messaging()
    {
        var outbox = Outbox.IsMatch(ws.AllText);
        if (!outbox) foreach (var (id, at) in published)
        {
            if (id.StartsWith('~') || graph.Nodes.GetValueOrDefault(id) is not { } n || n.Findings.Any(f => f.Rule == "msg-in-transaction") || !Writes(n).Any()) continue;
            Report(n, "msg-no-outbox", "media", "Grava no banco e publica em seguida: se o processo cair entre os dois, o evento se perde.", "Use o padrão outbox: grave o evento na mesma transação e publique depois (AddEntityFrameworkOutbox no MassTransit).", at);
        }
        var mass = ws.Mentions("MassTransit"); var nsb = ws.Mentions("NServiceBus");
        var policy = Regex.Match(ws.AllText, @"\.(Immediate|Interval|Exponential|Incremental)\(\s*(\d+)\s*(?:,\s*(?:TimeSpan\.From(\w+)\(\s*(\d+)|(\d+)))?");
        var retries = Regex.IsMatch(ws.AllText, @"UseMessageRetry|UseDelayedRedelivery|UseScheduledRedelivery");
        foreach (var (node, queue, decl, raw) in consumers)
        {
            var type = decl.AncestorsAndSelf().OfType<TypeDeclarationSyntax>().First();
            var text = type.ToString(); var q = graph.Nodes[queue].Config;
            string fail; var dlq = true;
            if (raw)
            {
                // o canal costuma ser configurado em outra classe
                dlq = ws.Mentions("x-dead-letter-exchange");
                var requeue = Calls(type, "^BasicNack").FirstOrDefault(i => IsTrue(i, "requeue", 2)) ?? Calls(type, "^BasicReject").FirstOrDefault(i => IsTrue(i, "requeue", 1));
                fail = requeue != null ? "requeue" : "drop";
                if (Calls(type, "^BasicConsume").FirstOrDefault(i => IsTrue(i, "autoAck", 1)) is { } auto) Report(node, "msg-auto-ack", "alta", "autoAck: a mensagem sai da fila antes de ser processada. Se o consumidor falhar ou cair, ela se perde.", "Use autoAck: false e BasicAck no fim do processamento.", auto);
                if (requeue != null) Report(node, "msg-requeue-loop", "alta", "Falha devolve a mensagem para a fila sem limite: uma mensagem inválida roda para sempre e ocupa o consumidor.", "Conte as tentativas (cabeçalho x-death), espere entre elas e mande para uma DLQ no fim.", requeue);
                if (!dlq) Report(node, "msg-no-dlq", "media", "Nenhuma DLQ foi encontrada (x-dead-letter-exchange): mensagem rejeitada é descartada.", "Declare a fila com x-dead-letter-exchange. Se a DLQ é criada por policy no servidor, marque como falso positivo.", decl);
                if (!ws.Mentions("BasicQos")) Report(node, "msg-no-prefetch", "media", "Sem BasicQos o RabbitMQ entrega a fila inteira a um consumidor, que acumula tudo na memória.", "Chame BasicQos com um prefetch pequeno, como 20 a 50.", decl);
            }
            else
            {
                fail = retries || nsb ? "retry" : "drop";
                if (mass && !retries) Report(node, "msg-no-retry", "media", "Consumidor sem retry: qualquer falha momentânea manda a mensagem direto para a fila _error.", "Configure UseMessageRetry (falhas rápidas) e UseDelayedRedelivery (integração fora do ar).", decl);
            }
            var inserts = Writes(node).Where(s => s.Uses.Any(u => u.Op == "insert")).ToList();
            var verified = Inbox.IsMatch(ws.AllText) || Verified.IsMatch(text) || inserts.Any(s => s.Site?.Ancestors().OfType<TypeDeclarationSyntax>().FirstOrDefault() is { } t && Verified.IsMatch(t.ToString()));
            if (inserts.Count > 0 && !verified) Report(node, "msg-not-idempotent", "media", $"Insere em {string.Join(", ", inserts.SelectMany(s => s.Uses).Where(u => u.Op == "insert").Select(u => u.Table).Distinct())} sem verificar se a mensagem já foi processada. O RabbitMQ pode entregar a mesma mensagem de novo.", "Guarde o MessageId com índice único na mesma transação (inbox) ou use uma chave natural única.", decl);
            if (graph.Nodes[queue].Type != "rabbitmq") continue;
            q["onFail"] = fail; q["dlq"] = dlq; q["idempotent"] = verified;
            if (fail == "retry" && policy.Success)
            {
                q["maxRetries"] = Math.Clamp(int.Parse(policy.Groups[2].Value), 1, 100);
                var wait = policy.Groups[4].Success ? double.Parse(policy.Groups[4].Value) * policy.Groups[3].Value switch { "Milliseconds" => 0.001, "Minutes" => 60, "Hours" => 3600, _ => 1 } : policy.Groups[5].Success ? double.Parse(policy.Groups[5].Value) / 1000 : 0;
                q["retryDelay"] = Math.Min(wait, 86400);
            }
        }
        if (outbox) foreach (var n in graph.Nodes.Values.Where(n => n.Type == "rabbitmq" && graph.Edges.Any(e => e.To == n.Id))) n.Config["outbox"] = true;
    }

    // Gravações do nó e dos use cases que ele chama
    private IEnumerable<Step> Writes(GraphNode n, int depth = 0) => (n.Steps ?? []).SelectMany(s => s.Kind == "call" ? depth < 20 && graph.Nodes.TryGetValue(s.Node!, out var t) ? Writes(t, depth + 1) : [] : s.Kind == "lock" ? [] : [s]);
}
