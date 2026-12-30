---
name: sysdesign-measure
description: Ajusta o SysDesign Simulator a medições reais (k6, JMeter, APM, plano de execução e Query Store do SQL Server), testa cenários de falha, capacidade máxima e a janela dos jobs do Control-M. Use para calibrar a simulação, gerar um teste k6, importar um .sqlplan, saber quanto o sistema aguenta ou responder o que acontece se o banco, o cache ou um serviço cair.
---
# Medições e falhas

## Calibrar

1. Desenhe o repositório e aplique os volumes antes. Calibrar um diagrama errado só esconde o erro.
2. `calibrate` com o `path` do arquivo: resumo do k6 (`--summary-export`), `k6 --out json`, CSV do JMeter ou CSV de APM com `name, avg` em ms e, se houver, `p99, rps, error %`.
3. Resolva `unmatched` com `links`. Não ligue por palpite: pergunte.
4. Leia `changed`. `calib` de até umas 3 vezes é normal. Muito acima disso, falta algo no diagrama (uma chamada, um lock, outra tabela): investigue antes de confiar.
5. Para validar, use `apply: false` com uma medição diferente da que calibrou.

O resumo do k6 só separa rotas se o script tiver `thresholds` por `name`; sem isso, só o total é calibrado. `draw_repo` e `set_table_stats` refazem o canvas e apagam a calibração.

## Gerar o teste de carga

`generate_k6` com `path` cria o script com as rotas e os pesos do diagrama. Não rode o k6 por conta própria: entregue o comando e peça um ambiente de teste. Avise que `PARAMS` precisa de ids reais, que há corpos marcados com TODO e que `ALLOW_WRITES=1` grava dados. Depois, `calibrate` com o `resumo.json`.

## Capacidade máxima

`max_capacity` responde "quanto aguenta?". Cite o limite, quem cede primeiro e o próximo passo. Se `slo.relaxed` vier `true`, a meta não é cumprida nem com pouca carga: diga isso antes do número.

## Janela do Control-M

1. `batch_window` sem argumentos. Todo job com `assumed` tem horário, duração e volume inventados: peça os reais ao usuário e mande em `jobs`.
2. Se ele tiver o tráfego por hora, mande em `hours` (24 valores, em % da carga do design). Sem isso, escolha uma `curve`.
3. Explique `verdict` e `conflicts`. Se mudar o horário não resolver, a saída é dividir em lotes ou otimizar a gravação.

## Planos e Query Store

`import_plans` aceita um `.sqlplan` salvo pelo usuário ou um CSV do Query Store. Só o plano **real** (não o estimado) tem tempo medido.

Se o MCP `sqlserver` puder ler o Query Store, esta consulta é somente leitura:

```sql
SELECT TOP (200) qt.query_sql_text,
  SUM(rs.avg_duration * rs.count_executions) / SUM(rs.count_executions) / 1000.0 AS avg_ms,
  SUM(rs.avg_rowcount * rs.count_executions) / SUM(rs.count_executions) AS avg_rows,
  SUM(rs.count_executions) AS executions
FROM sys.query_store_query_text qt
JOIN sys.query_store_query q ON q.query_text_id = qt.query_text_id
JOIN sys.query_store_plan p ON p.query_id = q.query_id
JOIN sys.query_store_runtime_stats rs ON rs.plan_id = p.plan_id
WHERE q.is_internal_query = 0
GROUP BY qt.query_text_id, qt.query_sql_text
ORDER BY SUM(rs.avg_duration * rs.count_executions) DESC;
```

O texto das queries pode ter valores de negócio escritos direto no SQL. Avise o usuário antes de rodar e não repita esses valores na resposta.

Para `pending`, escolha entre os `candidates` lendo o código e mande em `assign`. `unrelated` são queries de outros sistemas ou caminhos fora do canvas.

## Cenários de falha

1. `failure_report`. Se vier `warning`, o sistema já não aguenta a carga normal: comece por aí.
2. Explique primeiro o que **cai**, depois o que **degrada**, com os endpoints atingidos.
3. Confira no código se há timeout, circuit breaker ou resposta alternativa: a simulação só conhece o que está nos parâmetros.
4. Teste a correção com `simulate` e `changes`, e rode o relatório de novo depois de aplicar.
