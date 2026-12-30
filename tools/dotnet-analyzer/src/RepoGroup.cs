using System.Text.RegularExpressions;

namespace SysDesign.Analyzer;

/// <summary>O trio de repositórios de um sistema: código, configuração e testes de carga.</summary>
public partial record RepoGroup(string Name, string Code, string? Config, string? LoadTests)
{
    [GeneratedRegex(@"[._-]?(configs?|configurations?|configuracao|configuracoes|settings|deploy|infra)$", RegexOptions.IgnoreCase)]
    private static partial Regex ConfigSuffix();
    [GeneratedRegex(@"[._-]?(load[._-]?tests?|performance[._-]?tests?|perf[._-]?tests?|k6|stress)$", RegexOptions.IgnoreCase)]
    private static partial Regex LoadSuffix();

    private static string Key(string name) => Regex.Replace(name, @"[._\-\s]", "").ToLowerInvariant();
    private static bool HasCode(string dir) => Files.Find(dir, "*.csproj").Any();

    public static List<RepoGroup> Discover(string root)
    {
        var dirs = Directory.GetDirectories(root).Where(d => !Path.GetFileName(d).StartsWith('.')).OrderBy(d => d).ToList();
        var configs = new Dictionary<string, string>(); var loads = new Dictionary<string, string>(); var main = new List<string>();
        foreach (var d in dirs)
        {
            var n = Path.GetFileName(d);
            if (LoadSuffix().IsMatch(n)) loads[Key(LoadSuffix().Replace(n, ""))] = d;
            else if (ConfigSuffix().IsMatch(n)) configs[Key(ConfigSuffix().Replace(n, ""))] = d;
            else main.Add(d);
        }
        return main.Where(HasCode).Select(d =>
        {
            var k = Key(Path.GetFileName(d));
            return new RepoGroup(Path.GetFileName(d), d, configs.GetValueOrDefault(k), loads.GetValueOrDefault(k));
        }).ToList();
    }

    public static RepoGroup FromCode(string path)
    {
        var full = Path.GetFullPath(path).TrimEnd('/', '\\');
        var parent = Path.GetDirectoryName(full);
        var found = parent == null ? null : Discover(parent).FirstOrDefault(g => string.Equals(g.Code, full, StringComparison.OrdinalIgnoreCase));
        return found ?? new RepoGroup(Path.GetFileName(full), full, null, null);
    }
}

public static class Files
{
    private static readonly HashSet<string> Skip = new(StringComparer.OrdinalIgnoreCase) { "bin", "obj", "node_modules", ".git", ".vs", ".idea", "packages", "TestResults" };

    public static IEnumerable<string> Find(string dir, params string[] patterns)
    {
        var stack = new Stack<string>([dir]);
        while (stack.TryPop(out var d))
        {
            string[] files, subs;
            try { files = patterns.SelectMany(p => Directory.GetFiles(d, p)).ToArray(); subs = Directory.GetDirectories(d); }
            catch (Exception e) when (e is UnauthorizedAccessException or IOException) { continue; }
            foreach (var f in files) yield return f;
            foreach (var s in subs) if (!Skip.Contains(Path.GetFileName(s)) && !new DirectoryInfo(s).Attributes.HasFlag(FileAttributes.ReparsePoint)) stack.Push(s);
        }
    }
}
