using System.Text.RegularExpressions;

namespace SysDesign.Analyzer;

/// <summary>Lê scripts de carga (k6, JMeter, NBomber, Locust, Gatling) atrás de rotas chamadas e taxa alvo.</summary>
public static class LoadTests
{
    public record Result(double? Rps, int Scripts, int Endpoints);

    public static Result Apply(string? dir, Graph graph, List<string> notes)
    {
        if (dir == null) return new(null, 0, 0);
        var hits = new Dictionary<EntryPoint, double>(); double? rps = null; var scripts = 0;
        var routes = graph.Entries.Where(e => e.Kind == "http").Select(e => (e, verb: e.Label.Split(' ')[0], rx: RouteRegex(e.Label.Split(' ', 2)[1]), literal: Regex.Replace(e.Label, @"\{[^}]*\}", "").Length)).ToList();
        foreach (var f in Files.Find(dir, "*.js", "*.ts", "*.jmx", "*.cs", "*.py", "*.scala", "*.json", "*.yaml", "*.yml"))
        {
            var text = File.ReadAllText(f);
            if (text.Length > 5_000_000) continue;
            var calls = 0; double? rate = null;
            // script gerado pelo simulador: traz a carga e o peso de cada rota
            if (Regex.Match(text, @"sysdesign-k6 rps=([\d.]+)") is { Success: true } own)
            {
                foreach (Match m in Regex.Matches(text, @"weight: ([\d.]+), name: '([^'\n]+)'"))
                    if (routes.FirstOrDefault(r => r.e.Label.Equals(m.Groups[2].Value, StringComparison.OrdinalIgnoreCase)).e is { } known)
                        hits[known] = hits.GetValueOrDefault(known) + double.Parse(m.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture);
                scripts++; rps = Math.Max(rps ?? 0, double.Parse(own.Groups[1].Value, System.Globalization.CultureInfo.InvariantCulture));
                continue;
            }
            foreach (Match m in Regex.Matches(text, @"\b(?:rate|constantArrivalRate|constantUsersPerSec|InjectPerSec|Inject)\s*[:(=]\s*(?:rate\s*:\s*)?(\d+)", RegexOptions.IgnoreCase))
                rate = Math.Max(rate ?? 0, double.Parse(m.Groups[1].Value));
            // cada literal com cara de caminho, com o verbo que aparece logo antes
            foreach (Match m in Regex.Matches(text, @"[""'`>]([^""'`<>\s]*/[^""'`<>\s]*)[""'`<]"))
            {
                var before = text[Math.Max(0, m.Index - 60)..m.Index];
                var verb = Regex.Matches(before, @"\b(get|post|put|patch|del|delete)\b", RegexOptions.IgnoreCase).LastOrDefault()?.Value.ToUpperInvariant();
                if (verb == "DEL") verb = "DELETE";
                var path = Regex.Replace(m.Groups[1].Value, @"^\$\{[^}]*\}|^\w+://[^/]+|\?.*$", "").TrimEnd('/');
                path = Regex.Replace(path, @"\$?\{[^}]*\}", "1");
                var best = routes.Where(r => (verb == null || r.verb == verb) && r.rx.IsMatch(path)).OrderByDescending(r => r.literal).FirstOrDefault();
                if (best.e != null) { hits[best.e] = hits.GetValueOrDefault(best.e) + 1; calls++; }
            }
            if (calls > 0 || rate != null) scripts++;
            // no k6 a taxa é de iterações, e cada iteração faz todas as chamadas do script
            if (rate != null) rps = Math.Max(rps ?? 0, rate.Value * (text.Contains("k6/http") ? Math.Max(1, calls) : 1));
        }
        if (hits.Count > 0)
        {
            foreach (var e in graph.Entries.Where(e => e.Kind == "http")) e.Weight = hits.GetValueOrDefault(e);
            notes.Add($"Pesos dos endpoints vieram dos testes de carga ({hits.Count} de {routes.Count} endpoints são exercitados).");
        }
        else notes.Add("Os testes de carga não citam nenhuma rota reconhecida; todos os endpoints começam com o mesmo peso.");
        return new(rps, scripts, hits.Count);
    }

    private static Regex RouteRegex(string route) =>
        new("(^|/)" + string.Join("/", route.Trim('/').Split('/').Select(s => s.StartsWith('{') ? "[^/]+" : Regex.Escape(s))) + "$", RegexOptions.IgnoreCase);
}
