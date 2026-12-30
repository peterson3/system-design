using System.Text.RegularExpressions;

namespace SysDesign.Analyzer;

public record SqlInfo(bool IsWrite, string? Table, int Joins, string Access, bool Single, string LockHint, int? Top, List<(string rule, string severity, string message, string fix)> Issues);

/// <summary>Leitura heurística de SQL escrito à mão (Dapper, ADO.NET, FromSql, procedures).</summary>
public static class SqlText
{
    private const RegexOptions O = RegexOptions.IgnoreCase | RegexOptions.Singleline;

    public static IEnumerable<string> Tables(string sql) => Regex.Matches(sql, @"\b(?:FROM|JOIN|INTO|UPDATE|MERGE)\s+([\w.\[\]""]+)", O)
        .Select(m => Schema.Clean(m.Groups[1].Value)).Where(t => t.Length > 0 && !Regex.IsMatch(t, "^(SET|INTO|SELECT|OPENJSON|STRING_SPLIT)$", O)).Distinct(StringComparer.OrdinalIgnoreCase);

    public static bool OpensTransaction(string sql) => Regex.IsMatch(sql, @"\bBEGIN\s+TRAN", O);

    /// <summary>Tabelas gravadas, na ordem das instruções. Alias de UPDATE/DELETE é trocado pela tabela.</summary>
    public static IEnumerable<TableUse> Writes(string raw, Schema schema)
    {
        var sql = Regex.Replace(Regex.Replace(raw, @"--[^\n]*", " "), @"/\*.*?\*/", " ", RegexOptions.Singleline);
        foreach (Match m in Regex.Matches(sql, @"\b(INSERT\s+INTO|DELETE\s+FROM|DELETE|MERGE\s+INTO|MERGE|UPDATE)\s+(?:TOP\s*\([^)]*\)\s*)?([\w.\[\]""]+)", O))
        {
            var name = Schema.Clean(m.Groups[2].Value); var verb = m.Groups[1].Value.ToUpperInvariant();
            if (name.Length == 0 || name.StartsWith('@') || name.StartsWith('#') || Regex.IsMatch(name, "^(SET|FROM|WHERE|STATISTICS|THEN)$", O)) continue; // FOR UPDATE, WHEN MATCHED THEN UPDATE SET
            if (schema.Find(name) == null && Regex.Match(sql, $@"\b(?:FROM|JOIN)\s+([\w.\[\]""]+)\s+(?:AS\s+)?{Regex.Escape(name)}\b", O) is { Success: true } alias) name = Schema.Clean(alias.Groups[1].Value);
            yield return new TableUse(schema.Find(name)?.Name ?? name, verb.StartsWith("INSERT") ? "insert" : verb.StartsWith("DELETE") ? "delete" : "update");
        }
    }

    public static SqlInfo Analyze(string raw, Schema schema)
    {
        var sql = Regex.Replace(Regex.Replace(raw, @"--[^\n]*", " "), @"/\*.*?\*/", " ", RegexOptions.Singleline);
        var issues = new List<(string, string, string, string)>();
        var isWrite = Regex.IsMatch(sql, @"\b(INSERT\s+INTO|UPDATE\s+[\w.\[\]]+\s+SET|DELETE\s+(FROM)?|MERGE\s+)", O);
        var target = Regex.Match(sql, @"\b(?:FROM|INTO|UPDATE|MERGE(?:\s+INTO)?)\s+([\w.\[\]""]+)(?:\s+(?:AS\s+)?(?!WHERE|JOIN|LEFT|INNER|WITH|ON|SET|VALUES|ORDER|GROUP)(\w+))?", O);
        var name = target.Success ? Schema.Clean(target.Groups[1].Value) : null;
        var alias = target.Groups[2].Success ? target.Groups[2].Value : null;
        var table = name == null ? null : schema.Find(name);
        var joins = Regex.Matches(sql, @"\bJOIN\b", O).Count;
        var where = Regex.Match(sql, @"\bWHERE\b(.*?)(?=\bGROUP\s+BY\b|\bORDER\s+BY\b|\bOFFSET\b|\bLIMIT\b|\z)", O);
        var top = Regex.Match(sql, @"\bTOP\s*\(?\s*(\d+)|\bFETCH\s+NEXT\s+(\d+)|\bLIMIT\s+(\d+)", O);
        int? limit = top.Success ? int.Parse(top.Groups.Values.Skip(1).First(g => g.Success).Value) : null;
        var paged = limit != null || Regex.IsMatch(sql, @"\b(TOP|FETCH\s+NEXT|LIMIT)\b", O);

        if (Regex.IsMatch(sql, @"SELECT\s+(DISTINCT\s+)?(TOP\s*\(?\w+\)?\s+)?(\w+\.)?\*", O)) issues.Add(("sql-select-star", "media", "SELECT * traz todas as colunas e impede índices de cobertura.", "Liste só as colunas usadas."));
        if (joins >= 5) issues.Add(("sql-joins", "media", $"A query tem {joins} joins: o otimizador erra mais a estimativa.", "Quebre em etapas ou desnormalize a leitura."));
        if (Regex.IsMatch(sql, @"\bCURSOR\b|\bWHILE\b", O)) issues.Add(("sql-cursor", "alta", "Processamento linha a linha (cursor ou WHILE) dentro do banco.", "Reescreva como operação de conjunto."));
        if (Regex.IsMatch(sql, @"\bNOLOCK\b|READ\s+UNCOMMITTED", O)) issues.Add(("sql-nolock", "baixa", "NOLOCK pode ler dados não confirmados, repetidos ou faltantes.", "Prefira READ_COMMITTED_SNAPSHOT no banco."));
        if (Regex.IsMatch(sql, @"\bNOT\s+IN\s*\(\s*SELECT", O)) issues.Add(("sql-not-in", "media", "NOT IN com subconsulta tem plano ruim e comportamento inesperado com NULL.", "Use NOT EXISTS."));
        if (Regex.IsMatch(sql, @"SELECT[^;]*?\(\s*SELECT\b[^)]*\)[^;]*?\bFROM\b", O)) issues.Add(("sql-subquery", "media", "Subconsulta na lista do SELECT pode executar uma vez por linha.", "Troque por JOIN ou CROSS APPLY."));
        if (Regex.IsMatch(sql, @"\bOFFSET\b", O)) issues.Add(("sql-offset", "baixa", "Paginação por OFFSET lê e descarta todas as páginas anteriores.", "Para páginas profundas, pagine pela última chave (keyset)."));
        if (isWrite && !where.Success && Regex.IsMatch(sql, @"\b(UPDATE|DELETE)\b", O)) issues.Add(("sql-write-all", "alta", "UPDATE/DELETE sem WHERE atinge a tabela inteira.", "Filtre ou processe em lotes."));

        var access = "seek"; var single = false;
        if (Regex.IsMatch(sql, @"INSERT\s+INTO", O) && !Regex.IsMatch(sql, @"\bSELECT\b", O)) single = true;
        else if (!where.Success) { if (!paged && name != null) { access = "scan"; if (!isWrite) issues.Add(("sql-unbounded", "alta", $"Lê a tabela {name ?? "inteira"} sem WHERE nem limite.", "Filtre e pagine.")); } }
        else
        {
            var cond = where.Groups[1].Value;
            var bad = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (Match m in Regex.Matches(cond, @"\b(CONVERT|CAST|YEAR|MONTH|DAY|UPPER|LOWER|LTRIM|RTRIM|TRIM|ISNULL|COALESCE|SUBSTRING|LEFT|DATEPART|DATEDIFF|FORMAT|TRUNC|TO_CHAR)\s*\(([^()]*)\)\s*(=|<|>|IN|LIKE|BETWEEN)", O))
            {
                var col = Regex.Match(m.Groups[2].Value, @"(?<![@:\w])(?:\w+\.)?([A-Za-z_]\w*)\s*$|(?<![@:\w])\w+\.(\w+)");
                bad.Add(col.Groups[1].Success ? col.Groups[1].Value : col.Groups[2].Value);
                issues.Add(("sql-non-sargable", "alta", $"{m.Groups[1].Value.ToUpperInvariant()} sobre a coluna no WHERE impede o uso do índice.", "Aplique a função no parâmetro, ou compare por intervalo (>= início e < fim)."));
            }
            foreach (Match m in Regex.Matches(cond, @"(\w+)\s+LIKE\s+N?'%", O))
            { bad.Add(m.Groups[1].Value); issues.Add(("sql-like", "alta", $"LIKE com % no início em {m.Groups[1].Value} força varredura.", "Use busca por prefixo ou índice full-text.")); }
            var cols = Regex.Matches(cond, @"(?:(\w+)\.)?\[?([A-Za-z_]\w*)\]?\s*(=|<=?|>=?|BETWEEN\b|IN\b|LIKE\b)", O)
                .Where(m => !m.Groups[1].Success || alias == null || m.Groups[1].Value.Equals(alias, StringComparison.OrdinalIgnoreCase) || m.Groups[1].Value.Equals(name, StringComparison.OrdinalIgnoreCase))
                .Select(m => (col: m.Groups[2].Value, eq: m.Groups[3].Value == "=")).Where(c => !bad.Contains(c.col)).ToList();
            if (table?.Known == true)
            {
                single = cols.Any(c => c.eq && table.Unique.Contains(c.col));
                access = cols.Any(c => table.Indexed.Contains(c.col)) ? "seek" : "scan";
                if (access == "scan" && cols.Count > 0) issues.Add(("sql-no-index", "alta", $"Nenhuma coluna do filtro ({string.Join(", ", cols.Select(c => c.col).Distinct())}) lidera um índice conhecido de {table.Name}.", "Crie um índice que comece por uma delas."));
            }
            else access = cols.Count > 0 ? "seek" : "scan";
        }
        var hint = Regex.IsMatch(sql, @"\bTABLOCKX?\b", O) ? "table" : Regex.IsMatch(sql, @"\b(UPDLOCK|HOLDLOCK|XLOCK|SERIALIZABLE)\b|FOR\s+UPDATE", O) ? "update" : Regex.IsMatch(sql, @"\bNOLOCK\b", O) ? "nolock" : "none";
        if (hint is "table" or "update") issues.Add(("sql-lock", "media", hint == "table" ? "TABLOCK bloqueia a tabela inteira." : "Lock de atualização mantido até o fim da transação.", "Mantenha a transação curta e bloqueie só as linhas necessárias."));
        return new SqlInfo(isWrite, table?.Name ?? name, joins, access, single, hint, limit, issues);
    }
}
