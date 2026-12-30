namespace SysDesign.Analyzer;

public record Finding(string Rule, string Severity, string Message, string Fix, string File, int Line)
{
    public string? Tool { get; init; } // analisador externo que apontou ou confirmou
    public string? Link { get; init; }
}

public record TableUse(string Table, string Op);

/// <summary>Uma gravação (ou chamada a outro use case), na ordem do código. Tx: transação em que acontece; 0 = só ela.</summary>
public record Step(string Kind, List<TableUse> Uses, int Tx, bool Loop, bool Scan, string At, string? Node)
{
    [System.Text.Json.Serialization.JsonIgnore] public Microsoft.CodeAnalysis.SyntaxNode? Site { get; init; }
}

public class GraphNode
{
    public required string Id { get; init; }
    public required string Type { get; init; }
    public required string Name { get; init; }
    public Dictionary<string, object> Config { get; } = new();
    public List<Finding> Findings { get; } = new();
    public string? Source { get; set; }
    public string? Detail { get; set; }
    /// <summary>Tabelas que a query usa, para casar com planos de execução e Query Store.</summary>
    public SortedSet<string>? Tables { get; set; }
    /// <summary>Verbo e rota de uma integração, para ligar com o endpoint de outro repositório.</summary>
    public string? Route { get; set; }
    /// <summary>O que o endpoint, job ou use case grava, em ordem.</summary>
    [System.Text.Json.Serialization.JsonIgnore(Condition = System.Text.Json.Serialization.JsonIgnoreCondition.WhenWritingNull)]
    public List<Step>? Steps { get; set; }

    public void Add(Finding f) { if (!Findings.Any(x => x.Rule == f.Rule && x.File == f.File && x.Line == f.Line && x.Message == f.Message)) Findings.Add(f); }
}

public class GraphEdge
{
    public required string From { get; init; }
    public required string To { get; init; }
    public double Ratio { get; set; }
    public bool Async { get; set; }
    public string? Why { get; set; }
}

public record EntryPoint(string Id, string Node, string Kind, string Label)
{
    public double Weight { get; set; } = 1;
    /// <summary>Nó anterior ao entrypoint (fila que alimenta um consumidor).</summary>
    public string? Via { get; init; }
    /// <summary>Já é alimentado por uma publicação deste mesmo repositório.</summary>
    public bool Linked { get; set; }
}

public class Graph
{
    public Dictionary<string, GraphNode> Nodes { get; } = new();
    public List<GraphEdge> Edges { get; } = new();
    public List<EntryPoint> Entries { get; } = new();

    public GraphNode Node(string id, string type, string name)
    {
        if (!Nodes.TryGetValue(id, out var n)) Nodes[id] = n = new GraphNode { Id = id, Type = type, Name = name };
        return n;
    }

    private readonly Dictionary<(string, string), GraphEdge> index = new();
    private readonly Dictionary<string, List<string>> outs = new();
    public int Changes { get; private set; }

    public void Link(string from, string to, double ratio, bool isAsync = false, string? why = null)
    {
        Changes++;
        if (from == to) return;
        ratio = Math.Min(ratio, 10_000); // até 100 chamadas por requisição
        if (index.TryGetValue((from, to), out var e)) { if (to.StartsWith("ext:") || to.StartsWith("db:")) e.Ratio = Math.Max(e.Ratio, ratio); else e.Ratio = Math.Min(10_000, e.Ratio + ratio); return; }
        var summary = from.StartsWith('~'); // efeitos de um método, ainda sem dono
        if (!summary && Reaches(to, from)) return; // o simulador não aceita ciclos
        (summary ? Pending(from) : Edges).Add(e = new GraphEdge { From = from, To = to, Ratio = ratio, Async = isAsync, Why = why });
        index[(from, to)] = e;
        if (!summary) (outs.TryGetValue(from, out var l) ? l : outs[from] = new()).Add(to);
    }

    private readonly Dictionary<string, List<GraphEdge>> pending = new();
    public List<GraphEdge> Pending(string id) => pending.TryGetValue(id, out var l) ? l : pending[id] = new();

    private bool Reaches(string from, string target)
    {
        var stack = new Stack<string>([from]); var seen = new HashSet<string>();
        while (stack.TryPop(out var id))
        {
            if (id == target) return true;
            if (seen.Add(id)) foreach (var to in outs.GetValueOrDefault(id) ?? []) stack.Push(to);
        }
        return false;
    }
}
