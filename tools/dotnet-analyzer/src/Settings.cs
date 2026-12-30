using System.Text.Json;
using System.Text.RegularExpressions;
using YamlDotNet.RepresentationModel;

namespace SysDesign.Analyzer;

/// <summary>
/// Configuração efetiva: appsettings do código + repositório de config do ambiente escolhido.
/// Valores ficam só na memória; o relatório recebe apenas números (timeouts, réplicas, pool).
/// </summary>
public class Settings
{
    private static readonly string[][] Envs =
    [
        ["prod", "prd", "production", "producao"], ["hml", "hom", "homolog", "homologacao", "staging", "stg", "uat"],
        ["dev", "development", "des", "local"], ["qa", "test", "tst", "sit"], ["sandbox", "sbx"], ["dr"],
    ];
    public Dictionary<string, string> Values { get; } = new(StringComparer.OrdinalIgnoreCase);
    public Dictionary<string, double> Pod { get; } = new();
    public List<string> Files { get; } = new();
    /// <summary>Quantos vieram do repositório de config.</summary>
    public int FromConfig { get; private set; }

    public string? Get(string key) => Values.GetValueOrDefault(key.Replace("__", ":"));
    public int? MaxPoolSize => Values.Values.Select(v => Regex.Match(v, @"Max(imum)?\s*Pool\s*Size\s*=\s*(\d+)", RegexOptions.IgnoreCase))
        .Where(m => m.Success).Select(m => (int?)int.Parse(m.Groups[2].Value)).FirstOrDefault();

    public static Settings Load(RepoGroup g, string env)
    {
        var s = new Settings();
        var wanted = Envs.FirstOrDefault(e => e.Contains(env.ToLowerInvariant())) ?? [env.ToLowerInvariant()];
        bool ForEnv(string root, string file)
        {
            var tokens = Regex.Split(Path.GetRelativePath(root, file).ToLowerInvariant(), @"[^a-z0-9]+");
            return tokens.Any(wanted.Contains) || !tokens.Any(t => Envs.Any(e => e.Contains(t)));
        }
        int Specific(string root, string file) => Regex.Split(Path.GetRelativePath(root, file).ToLowerInvariant(), @"[^a-z0-9]+").Any(wanted.Contains) ? 1 : 0;

        void Read(string root, IEnumerable<string> files)
        {
            foreach (var f in files.Where(f => ForEnv(root, f)).OrderBy(f => Specific(root, f)).ThenBy(f => f))
            {
                try
                {
                    var text = File.ReadAllText(f);
                    if (f.EndsWith(".json", StringComparison.OrdinalIgnoreCase))
                    {
                        using var doc = JsonDocument.Parse(text, new JsonDocumentOptions { CommentHandling = JsonCommentHandling.Skip, AllowTrailingCommas = true });
                        s.Flatten("", doc.RootElement);
                    }
                    s.ReadPod(text);
                    s.Files.Add(Path.GetRelativePath(root, f).Replace('\\', '/'));
                }
                catch (Exception e) when (e is JsonException or IOException or YamlDotNet.Core.YamlException) { /* template ou arquivo inválido */ }
            }
        }

        Read(g.Code, SysDesign.Analyzer.Files.Find(g.Code, "appsettings*.json").Where(f => !Regex.IsMatch(f, @"[\\/][^\\/]*Tests?[\\/]")));
        Read(g.Code, SysDesign.Analyzer.Files.Find(g.Code, "*.yaml", "*.yml"));
        var own = s.Files.Count;
        if (g.Config != null) Read(g.Config, SysDesign.Analyzer.Files.Find(g.Config, "*.json", "*.yaml", "*.yml"));
        s.FromConfig = s.Files.Count - own;
        return s;
    }

    private void Flatten(string prefix, JsonElement e)
    {
        if (e.ValueKind == JsonValueKind.Object) foreach (var p in e.EnumerateObject()) Flatten(prefix == "" ? p.Name : prefix + ":" + p.Name, p.Value);
        else if (e.ValueKind == JsonValueKind.Array) { var i = 0; foreach (var x in e.EnumerateArray()) Flatten($"{prefix}:{i++}", x); }
        else Values[prefix.Replace("__", ":")] = e.ToString();
    }

    // Kubernetes, valores do Helm ou JSON próprio: procura as chaves conhecidas em qualquer profundidade.
    private void ReadPod(string text)
    {
        if (!Regex.IsMatch(text, "replica|cpu|memory", RegexOptions.IgnoreCase)) return;
        if (text.Contains("{{")) text = Regex.Replace(text, @"^.*\{\{.*$", "", RegexOptions.Multiline);
        var yaml = new YamlStream();
        yaml.Load(new StringReader(text));
        foreach (var d in yaml.Documents) Walk(d.RootNode, "");
    }

    private void Walk(YamlNode n, string path)
    {
        if (n is YamlSequenceNode seq) foreach (var c in seq) Walk(c, path);
        if (n is not YamlMappingNode map) return;
        foreach (var (k, v) in map.Children)
        {
            var key = ((k as YamlScalarNode)?.Value ?? "").ToLowerInvariant();
            if (v is not YamlScalarNode { Value: { } raw }) { Walk(v, path + "/" + key); continue; }
            var limit = path.EndsWith("limits");
            switch (key)
            {
                case "replicas" or "replicacount" when double.TryParse(raw, out var r): Pod["replicas"] = r; break;
                case "minreplicas" when double.TryParse(raw, out var r): Pod["min"] = r; break;
                case "maxreplicas" when double.TryParse(raw, out var r): Pod["max"] = r; break;
                case "averageutilization" or "targetcpuutilizationpercentage" when double.TryParse(raw, out var r): Pod["target"] = r; break;
                case "cpu" when limit || !Pod.ContainsKey("cpu"):
                    if (double.TryParse(raw.TrimEnd('m'), System.Globalization.CultureInfo.InvariantCulture, out var c)) Pod["cpu"] = raw.EndsWith('m') ? c : c * 1000;
                    break;
            }
        }
    }
}
