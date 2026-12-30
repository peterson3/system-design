---
name: sysdesign-modeling
description: Desenha arquiteturas do zero no SysDesign Simulator e compara alternativas por simulação. Use para propor um system design, dimensionar carga, testar cache, fila, réplica ou autoscaling, e responder perguntas do tipo "e se".
---
# Modelar e comparar

## Do zero

1. **Levante o mínimo**: requisições por segundo no pico, proporção de leitura, P99 e erro aceitáveis, volume de dados. Se faltar algo, assuma um valor, diga qual e siga.
2. **Escolha os componentes** com `list_components` e veja os parâmetros com `describe_component`. Não adivinhe chaves: parâmetro desconhecido é recusado.
3. **`create_design`**: dê uma `key` a cada nó e use-a nas conexões. A entrada é `"internet"`. A posição é automática.

```json
{
  "title": "Pedidos",
  "nodes": [
    { "key": "lb", "type": "lb" },
    { "key": "api", "type": "apiserver", "name": "API de pedidos" },
    { "key": "db", "type": "sqlserver" }
  ],
  "edges": [
    { "from": "internet", "to": "lb" },
    { "from": "lb", "to": "api" },
    { "from": "api", "to": "db", "ratio": 200, "why": "uma leitura e uma escrita" }
  ],
  "load": { "rps": 500, "readPct": 80, "p99": 300, "maxErr": 0.5 },
  "notes": ["Premissa: 500 req/s no pico"]
}
```

4. `open_canvas` e `simulate`.
5. `design_hints` lista o que observar no desenho. Trate como perguntas para o usuário, não como erros, e cite no máximo três.

## Conexões

- `ratio`: chamadas a cada 100 requisições. Caminhos alternativos somam 100; N+1 passa de 100.
- `traffic`: `read` ou `write` para separar leitura de escrita.
- `async: true`: quem chama não espera. Filas já são assíncronas.
- Ciclos são recusados. Modele a resposta como parte da mesma chamada.

## Comparar alternativas

1. `get_design` para partir do estado atual.
2. `simulate` com `changes` para cada alternativa, na mesma carga. O canvas não muda.
3. Mude uma coisa por vez, para saber o que causou o efeito.
4. Teste também o pico: repita com `rps` multiplicado.
5. Mostre uma tabela com P99, erro, custo e gargalo de cada opção, e recomende uma.
6. Se o usuário aceitar, aplique com `update_design`.

## Guardar e comparar cenários

1. `save_scenario` com o nome "Hoje", sem `changes`: o primeiro é a referência.
2. `save_scenario` para cada opção, com `changes` ou com os ids de `suggest_fixes` em `fixes`. O canvas não muda.
3. `compare_scenarios` devolve a tabela na mesma carga e com a mesma meta. Recomende uma opção e diga o que ela custa.

O usuário vê os mesmos cenários em 🧪 Laboratório → Comparar cenários.

## Documento de arquitetura

`export_document` gera o Markdown com diagrama, premissas, riscos e decisões. Pergunte o caminho do arquivo. Em `addDecisions`, registre só o que o usuário decidiu, com o motivo dele. O C4 do Mermaid é experimental: use `flowchart`, a não ser que ele peça.

`export_diagram` gera só o desenho, em PlantUML ou draw.io. Pergunte o caminho do arquivo. Não envie o PlantUML para o servidor público: ele leva nomes de sistemas e tabelas.

## O que corrigir primeiro

`suggest_fixes` testa as correções conhecidas e ordena por ganho, custo e esforço, sem mexer no canvas. Recomende no máximo três, confirme no código se cabem (cache não serve para resposta por usuário, por exemplo) e só use `apply` com o que o usuário aceitar.

## Filas RabbitMQ

Defina `onFail`, `maxRetries`, `retryDelay`, `dlq`, `idempotent` e `outbox`: sem eles, mensagens com falha somem ou são processadas em dobro na simulação. Se vierem de um repositório, confirme com o usuário se há policy de DLQ no servidor.

## Cuidados

- Tirar um gargalo costuma revelar o próximo. Simule de novo depois de cada correção.
- Latência e custo são estimativas do modelo. Use para comparar, não para prometer.
- Se `slo.ok` for falso, diga qual limite estourou e por quanto.
