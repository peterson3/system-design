---
name: sysdesign-repo
description: Gera e interpreta o diagrama de um repositório .NET no SysDesign Simulator, usando o código e os repositórios .Config e .LoadTests. Use para analisar endpoints, use cases, queries, integrações, N+1, locks e gargalos de um sistema existente.
---
# Repositório → diagrama

Cada sistema pode ter três repositórios lado a lado: `Nome` (código), `Nome.Config` e `Nome.LoadTests`.

## Passos

1. **Ache o trio.** `list_repos` com a pasta que contém os repositórios (ex.: `C:/repos`). Se você está dentro do repositório de código, use a pasta pai. Diga ao usuário quais dos três existem.
2. **Analise.** `analyze_repo` com o `path` do código.
   - Se `.Config` ou `.LoadTests` existir com outro nome, passe `config` ou `loadTests`.
   - Leva de segundos a minutos. Um `dotnet build` prévio no repositório melhora a resolução de tipos; sugira, não rode sem pedir.
3. **Complete os volumes.** Se `tables.assumed` não estiver vazio e houver o MCP `sqlserver`, carregue `sysdesign-sqlserver` e meça antes de desenhar. O volume das tabelas é o que mais muda o resultado.
4. **Escolha as entradas.** Use `list_entries` e `draw_repo`. Sem `entries`, entram as que os testes de carga exercitam. Acima de 40 componentes o diagrama abre agrupado; para explicar um caminho, prefira desenhar só as entradas dele.
5. **Mostre.** `open_canvas` uma vez por sessão. O canvas se atualiza sozinho depois.
6. **Simule e explique.** `simulate`, depois `get_findings` com `severity: "alta"`. Cruze os dois: um achado grave em um caminho com carga vem primeiro; em um caminho sem tráfego, por último.
7. **Confirme no código** os achados que for citar, com a skill `sysdesign-review`. A análise é estática e pode errar.

## Vários repositórios

Para ver efeito cascata entre sistemas, rode `analyze_repo` em cada um e depois `draw_system`. As ligações saem da rota HTTP (verbo e caminho iguais) e do nome da mensagem na fila. Confira em `notes` as que foram feitas; as que faltarem, crie com `update_design`. A chamada chega direto ao endpoint, sem passar pelos pods do destino.

## Como ler

- **ratio** é chamadas a cada 100 requisições. 100 = uma por requisição; 2000 = vinte, típico de N+1.
- **Kubernetes** no início são os pods do serviço, com réplicas do `.Config`.
- **Lock em memória** (`SemaphoreSlim`, `lock`) vale por pod. Com várias réplicas, não garante exclusividade.
- **notes** diz o que a análise não conseguiu ver. Repasse o que afetar a conclusão.

## Limites

Reflexão, SQL montado em tempo de execução, procedures fora do repositório e regras dentro de bibliotecas não aparecem. Se um caminho importante faltar, acrescente com `update_design` e registre em `notes`.
