# SysDesign Simulator

Monte arquiteturas arrastando componentes, conecte-os e simule carga, latência, falhas, filas e custo.

```bash
npm install
npm run dev      # desenvolvimento
npm test         # testes unitários e de interface, em segundos
npm run build    # gera dist/index.html, um arquivo único que abre com duplo clique
```

## Estrutura

| Pasta | Conteúdo |
|---|---|
| `src/components/` | Catálogo declarativo, um arquivo por categoria |
| `src/engine/` | Simulação pura, sem DOM |
| `src/examples/` | Biblioteca, um arquivo por system design |
| `src/analysis/` | Análise .NET → diagrama, com um ou mais repositórios |
| `src/lab/` | Capacidade, correções, k6, janela de jobs, locks, calibração, planos, falhas, comparação e agrupamento, sem DOM |
| `src/mcp/` | Servidor MCP |
| `src/ui/` | Canvas, paleta, painéis, métricas, biblioteca |
| `src/export/` | PNG, GIF e Manim |
| `src/design.js`, `src/state.js` | Operações sobre o design e estado compartilhado |

## Testes

| Comando | Cobre | Precisa de |
|---|---|---|
| `npm test` | motor, catálogo, exemplos, análise, laboratório, interface (jsdom) e servidor MCP com analisador simulado | Node 20+ |
| `npm run test:dotnet` | analisador C# (xUnit) | SDK do .NET |
| `npm run test:e2e` | a página no Chrome e o MCP com o analisador real | `npm run build`, Chrome e, para o MCP, .NET |

`npm run test:e2e -- lab view` roda só alguns. `SYSDESIGN_CHROME` e `SYSDESIGN_DOTNET` apontam para executáveis fora do padrão.

## Laboratório

Menu **🧪 Laboratório** na barra do canvas; o agente faz o mesmo pelas ferramentas entre parênteses. Todos os números são simulados: servem para comparar opções.

- **📈 Capacidade máxima** (`max_capacity`) sobe a carga até a meta de P99 ou de erro estourar, diz quem cede primeiro e até onde vai com cada correção.
- **🛠 Sugestões de correção** (`suggest_fixes`) testa índice, N+1, cache, réplica, pods, fila e outras, uma a uma, e ordena por ganho, custo e esforço. Aplicar muda só o diagrama.
- **🗓 Janela do Control‑M** (`batch_window`) mostra 24 horas de jobs e API disputando o banco, os conflitos e um horário melhor. Horário, duração e registros são supostos até você informar; a agenda fica salva no design. Há um exemplo na Biblioteca: *Batch do Control-M × API*.
- **🔒 Locks e deadlocks** (`lock_map`) lê do código quem grava cada tabela, em que ordem dentro da transação, e aponta os pares em risco.
- **⚙ Gerar teste k6** (`generate_k6`) cria um script com as rotas e os pesos do diagrama. Só as rotas GET rodam, a menos que você passe `-e ALLOW_WRITES=1`. O `resumo.json` que ele grava calibra o diagrama em 📏 Medições.
- **▣ Agrupar** (na barra) recolhe o que vem depois de cada use case ou endpoint. O `＋N` expande um grupo. A simulação continua com todos os componentes, e o cartão recolhido mostra a latência com o que está dentro. Diagramas com mais de 40 componentes já abrem agrupados.
- **💥 Falhas** (`failure_report`) derruba ou atrasa um componente por vez e diz se o sistema cai, degrada ou resiste. Se a carga atual já satura o sistema, o teste usa uma carga menor e avisa.
- **📏 Medições** (`calibrate`, `import_plans`) troca estimativas por números reais: k6, JMeter, CSV de APM, `.sqlplan` e CSV do Query Store. Na calibração, cada componente ganha um fator **Ajuste medido**. Ela acerta o que foi medido; o resto continua estimado, e fora da carga medida é extrapolação.
- **🔀 Comparar** (`compare_repo`) mostra problemas novos e resolvidos, queries alteradas e o efeito estimado entre duas análises.
- **↶ ↷ Desfazer e refazer** (Ctrl+Z, Ctrl+Shift+Z ou Ctrl+Y) guardam até 100 passos, até a página ser recarregada.
- **➕ Juntar repositório** (`draw_system`), na escolha de endpoints, põe vários sistemas no mesmo canvas e liga chamadas HTTP e filas em comum.
- **Revisão de achados** (`review_queue`, `review_finding`): marque cada um como confirmado, falso positivo ou risco aceito no painel do componente. Com o MCP, a decisão fica em `~/.sysdesign/reviews` e vale até aquele trecho do código mudar. Sem ele, fica salva junto com o design.

### No PR

```bash
npm run check-pr -- C:/repos/Pedidos --base origin/main --out relatorio.md
```

Compara a branch com o ponto em que ela saiu da base, em cópias temporárias. Sai com 1 se houver problema novo grave (`--fail-on media`, `baixa` ou `nunca` mudam o critério) e com 2 se não conseguir analisar. No CI, baixe o histórico (`fetch-depth: 0`) e publique o `relatorio.md` como comentário.

## Decidir e documentar

- **🎯 Confiança dos números:** diz quanto da latência é medido, lido do código, informado ou suposto, e qual suposição medir primeiro. Dá para digitar o valor real ali mesmo. Cada suposição é variada sozinha, em uma faixa típica.
- **💡 Dicas de system design:** no painel do componente e no laboratório, com regras que leem o desenho. Os textos ficam em `src/components/tips.js` e as regras em `src/lab/hints.js`.
- **⚖ Comparar cenários:** até 8 por design, na mesma carga e com a mesma meta. Vão junto com o design quando ele é salvo na Biblioteca ou em JSON.
- **📝 Proposta de mudança:** em Sugestões de correção, mostra onde mexer, um esboço de código, o que conferir e como voltar atrás. Nada é alterado no código nem no banco.
- **📄 Documento:** em Exportar, gera um Markdown com Mermaid (fluxo ou C4), premissas, riscos e decisões.
- **📖 Livros (PDF):** em ⚙ → Livros de referência, suba os PDFs. O texto é dividido em trechos com página e guardado no navegador, ou em `~/.sysdesign/books` quando a página está ligada ao agente.
- **🎓 Avaliar com os livros:** no Laboratório ou no painel de um componente, avalia o design inteiro ou um use case. As regras apontam os problemas e os livros entram como citação, com a página. É busca por palavras com um glossário português-inglês (`src/books/terms.js`), sem IA. Pelo opencode, o agente lê os trechos e escreve o parecer. PDF só com imagens precisa de OCR antes.
- **🧩 PlantUML e draw.io:** em Exportar, gera `.puml` ou `.drawio` com nomes, tipos e conexões. O draw.io mantém as posições do canvas e separa os serviços em camadas. É só de ida: o que mudar lá não volta para o simulador.
- **Foco e busca:** selecionar um item esmaece o que não está no caminho dele (botão 🔦). `Ctrl+F` ou `/` busca por nome, tabela, arquivo ou problema.

## Usar pelo opencode (MCP)

`dist/mcp.mjs` é um servidor MCP: um agente analisa repositórios, monta o diagrama, simula e mostra tudo no canvas, que fica sincronizado com o navegador nos dois sentidos. Vêm junto o agente `system-designer` e sete skills, em `.opencode/`.

```bash
npm install && npm run build
npm run opencode -- --global           # todos os projetos deste computador
npm run opencode -- C:/repos/MeuRepo   # ou só um projeto
```

Reinicie o opencode, escolha o agente **system-designer** e peça, por exemplo: *"analise o Orders, meça as tabelas em hml e me mostre o gargalo"*. O instalador grava o caminho desta pasta; se ela mudar de lugar, rode de novo. Funciona no opencode 1 e 2.

- **Precisa de** Node 20+ e, para analisar repositórios, do SDK do .NET 8 ou mais novo.
- **Volumes reais:** se o opencode tiver um MCP chamado `sqlserver`, o agente lê contagens e índices em `sys.*` e aplica com `set_table_stats`. As consultas pedem sua aprovação. Se o seu MCP tiver outro nome, troque `sqlserver_*` no agente.
- **Privacidade:** a página só responde em `127.0.0.1` e exige um token. Análises, volumes, revisões e token ficam em `~/.sysdesign`. As análises têm trechos de código e SQL, e o que as ferramentas devolvem vai para o modelo configurado no opencode.

## Aparência

O botão ☀️/🌙 no topo troca o tema na hora, e as setas nas bordas do canvas recolhem os painéis laterais.

O botão **⚙** escolhe o tema (escuro, claro ou o do sistema) e a visão do canvas: **2D**, **3D de cima** ou **3D isométrica**. O botão 🧊 no canvas alterna as visões. A escolha fica salva no navegador e vale também para PNG e GIF; o Manim usa sempre o layout 2D.

No 3D, bancos, caches e arquivos são cilindros, e cada camada empilhada é uma réplica (até 3). O bloco fica amarelo perto do limite e vermelho quando satura. Os nós guardam só a posição 2D; `src/ui/projection.js` faz a conversão, e uma visão nova é mais uma entrada em `VIEWS`.

## Adicionar um componente

Inclua um `define(...)` no arquivo da categoria em `src/components/`. A paleta, o painel e o motor são derivados dele:

```js
define('sql', 'db2', '🗃️', 'IBM Db2', 'Mainframe e LUW', { capacity: 4000, latency: 12, cost: 1500 }, [
  replicas(), pool(),
  bool('blu', 'BLU Acceleration', false, { capR: 1.5 }),
]),
```

Os efeitos disponíveis estão no topo de `src/components/params.js`. Os testes falham se um parâmetro não alterar a simulação.

## Adicionar um exemplo

Crie um arquivo em `src/examples/` e registre-o em `index.js`. Com `services` e `collapsed`, os componentes são separados por serviço e abrem recolhidos, como em `services-http.js` e `services-rabbitmq.js`. `day` define a agenda dos jobs, como em `batch-window.js`. Os testes exigem que ele funcione na carga padrão sem saturar, dentro da meta de P99 e sem conexões por trás de cartões.

## Analisar um repositório .NET

`tools/dotnet-analyzer` lê o código C# (.NET 8, 10 ou outros) e gera um arquivo que o simulador transforma em diagrama: endpoint → use case → queries, caches, filas e integrações → banco. Roda local, sem IA; depois do primeiro `dotnet restore`, não usa a rede. Requer o SDK do .NET 8 ou mais novo.

```powershell
dotnet run --project tools/dotnet-analyzer -c Release -- C:/repos --list          # sistemas encontrados
dotnet run --project tools/dotnet-analyzer -c Release -- C:/repos/Pedidos         # gera Pedidos.analysis.json
dotnet run --project tools/dotnet-analyzer -c Release -- C:/repos/Pedidos --env prod --config C:/repos/pedidos-cfg --load C:/repos/pedidos-k6 --stats stats.csv
```

No simulador: **Importar** → escolha o `.analysis.json` → marque os endpoints. 

Para ver o resultado sem analisar nada, abra a **Biblioteca** e escolha **🟣 Repositórios .NET**: há o projeto de `tools/dotnet-analyzer/sample` e projetos de código aberto já analisados. Para acrescentar outro, use `tools/example-repo.mjs`. As fontes e licenças estão em `src/analysis/repos/LICENSES.md`.

- **Repositórios irmãos** — configuração e testes de carga são achados pelo nome (`Pedidos.Config`, `pedidos-loadtests`…). Deles saem réplicas, HPA, CPU, timeouts, pool de conexões, RPS e peso dos endpoints. Valores de configuração, senhas e connection strings não são gravados no relatório; textos de SQL e trechos de código são.
- **Build** — rode `dotnet build` no repositório antes: a análise funciona sem isso, mas resolve menos tipos (sobretudo Dapper com `SqlConnection`).
- **Volumes** — sem `--stats`, toda tabela é suposta com 100 mil registros. No SQL Server, exporte o resultado disto como CSV:

```sql
SELECT t.name AS [table],
  (SELECT SUM(p.rows) FROM sys.partitions p WHERE p.object_id = t.object_id AND p.index_id IN (0, 1)) AS [rows],
  (SELECT STRING_AGG(k.cols, ';') FROM (
     SELECT c.name AS cols FROM sys.indexes i
     JOIN sys.index_columns ic ON ic.object_id = i.object_id AND ic.index_id = i.index_id AND ic.key_ordinal = 1
     JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
     WHERE i.object_id = t.object_id) k) AS [indexes]
FROM sys.tables t;
```

### Regras

Regras próprias (caminhos, N+1 entre classes, índices, locks, cache, transações, integrações e, no RabbitMQ, DLQ, retry, ack, prefetch, idempotência e outbox) somadas a analisadores consolidados, aplicados ao código em memória, sem alterar o repositório:

| Pacote | Cobre | Licença |
| --- | --- | --- |
| [LinqContraband](https://github.com/georgepwall1991/LinqContraband) | performance de EF Core | MIT |
| [Dapper.Advisor](https://aot.dapperlib.dev/) | Dapper e T-SQL | Apache-2.0 |
| EF Core Analyzers, VS Threading Analyzers | SQL cru, async | MIT |

Em repositórios com milhares de arquivos elas podem não terminar em 60 s; o relatório diz quais faltaram, e `--rules-time 600` aumenta o limite. Nem sempre basta: no nopCommerce (3.436 arquivos, sem build), nem 300 s foram suficientes, e o relatório ficou só com as regras próprias.

Quando os dois lados apontam o mesmo problema, o achado aparece uma vez, com 🔎 e o nome da regra externa.

### Limites

No mapa de locks não entram triggers, procedures sem o texto no repositório, transações abertas por um pipeline (como o do MediatR) nem a ordem que o EF escolhe dentro de um mesmo `SaveChanges`. DLQ e retry configurados no servidor do RabbitMQ (policies) também não aparecem no código.

É leitura de código: probabilidade de cada `if` (50%), acerto de cache (80%), voltas de laço (10) e latência das integrações são suposições a ajustar no painel. Os tempos de query são estimativas por volume e tipo de acesso, até você importar o plano ou o Query Store. Não são seguidos: reflexão, código de pacotes internos e outros ORMs (NHibernate, linq2db).

## Modelo

- Cada requisição é leitura ou escrita; conexões podem filtrar por tipo e definir a proporção (50% divide, 300% é fan-out).
- Chamadas síncronas somam latência e propagam falhas. As assíncronas, e tudo o que sai de uma fila, não.
- Filas entregam no ritmo do consumidor e acumulam o excedente.
- O grafo não pode ter ciclos.
- Capacidades, latências e custos padrão são ordens de grandeza didáticas, não benchmarks nem cotações.
