---
name: sysdesign-sqlserver
description: Mede volumes e índices reais no SQL Server de homologação pelo MCP sqlserver e aplica no SysDesign Simulator com set_table_stats. Use quando a análise supõe 100 mil linhas ou quando a performance de uma query depende do banco real.
---
# Volumes reais do SQL Server

## Segurança

- Só `SELECT` em views de catálogo (`sys.*`). Elas respondem sem varrer as tabelas.
- Não use `COUNT(*)` em tabela grande, `SELECT *`, `EXEC`, DDL nem hints de lock.
- Não leia nem copie linhas de negócio. Só contagens e nomes de tabelas e colunas.
- Confira o banco com `SELECT @@SERVERNAME, DB_NAME()`. Se parecer produção, pare e pergunte.

## Passos

1. `list_tables` mostra as tabelas que o código usa. Os nomes vêm do mapeamento do EF e dos scripts `.sql`. Tabelas usadas só em SQL escrito à mão (Dapper) não aparecem: procure-as no código.
2. Rode a consulta de linhas, filtrando por essas tabelas:

```sql
SELECT s.name AS [schema], t.name AS [table], SUM(p.rows) AS [rows]
FROM sys.tables t
JOIN sys.schemas s ON s.schema_id = t.schema_id
JOIN sys.partitions p ON p.object_id = t.object_id AND p.index_id IN (0, 1)
WHERE t.name IN ('TB_ORDER', 'Customers')
GROUP BY s.name, t.name;
```

3. Rode a consulta da primeira coluna de cada índice, que é a que permite seek:

```sql
SELECT DISTINCT t.name AS [table], c.name AS [column]
FROM sys.indexes i
JOIN sys.tables t ON t.object_id = i.object_id
JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.key_ordinal = 1
JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
WHERE i.type IN (1, 2) AND i.is_disabled = 0 AND i.has_filter = 0
  AND t.name IN ('TB_ORDER', 'Customers');
```

4. Pergunte a proporção entre homologação e produção, se o usuário não disse. Homologação costuma ser menor, e um scan rápido lá pode ser lento em produção.
5. `set_table_stats` com `tables: [{ table, rows, indexes }]` e, se souber a proporção, `scale` (10 = produção tem dez vezes mais). A análise é refeita, e o canvas do repositório, redesenhado.
   - `indexes` substitui os índices lidos do código. Mande a lista completa da tabela, ou omita o campo.
   - A mesma tabela em dois schemas: use a que o código acessa. A ferramenta ignora o schema.
6. Confira `notMapped` na resposta: são tabelas fora do mapeamento do EF e dos scripts. É normal para as do Dapper; nas outras, confira o nome.

## Depois

Rode `simulate` de novo e diga o que mudou. Se uma query continuar suspeita, peça um `.sqlplan` ou use o Query Store (skill `sysdesign-measure`); não execute a query do sistema para medir.

Diga sempre de onde vieram os números: "medido em homologação", com a escala usada, ou "suposto".
