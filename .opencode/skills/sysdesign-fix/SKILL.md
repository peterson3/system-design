---
name: sysdesign-fix
description: Transforma uma correção sugerida pelo SysDesign Simulator em mudança de código para revisão, como migration de índice, ajuste de query EF ou Dapper, cache, resiliência HTTP ou configuração de pods. Use quando o usuário pedir para corrigir, implementar ou propor a mudança de um gargalo.
---
# Da sugestão ao código

O simulador diz o que vale a pena. Você adapta ao código real. O usuário aprova.

1. **Escolha.** `suggest_fixes` lista as correções com ganho, custo e esforço. Se o usuário não escolheu, mostre até três e pergunte qual.
2. **Proposta.** `propose_fix` com o id devolve onde mexer, o trecho atual, um esboço, o que conferir e como voltar atrás. O esboço tem `TODO`: ele não conhece o seu código.
3. **Leia antes de escrever.** Abra o arquivo citado, quem chama, a entidade e um exemplo parecido no projeto. Siga o padrão que já existe (nomes, camadas, versão do EF e do .NET). Não acrescente pacote sem avisar.
4. **Confirme que o problema existe.** Se o código não confirma o achado, registre `falso` com `review_finding` e pare.
5. **Mostre o diff** e explique em poucas linhas: o que muda, o risco, como testar e como desfazer.
6. **Só edite depois do OK.** Um pedido de proposta não é autorização para editar.
7. **Depois de editar**, rode o build e os testes que o projeto já tem. Com a mudança feita, `compare_repo` mostra se o achado sumiu.

## Índices

- Veja `knownIndexes` e `otherQueries` na resposta: um índice existente pode ser ampliado, em vez de criar outro parecido.
- Se houver MCP `sqlserver`, confira índices e volume em `sys.indexes`, `sys.index_columns` e `sys.dm_db_partition_stats`. Só leitura.
- Se o filtro usa função na coluna ou `LIKE '%x'`, reescreva a query antes: o índice não ajudaria.
- Em projeto com migrations, declare `HasIndex` no modelo e gere a migration com `dotnet ef migrations add`, após o OK.

## Limites

- **Nunca** rode `dotnet ef database update`, `CREATE INDEX` ou outro script no banco. Entregue para o usuário ou o DBA.
- Não faça commit nem push sem pedido.
- O ganho é simulado. Diga como medir antes e depois: plano de execução, Query Store ou k6.
- Uma correção por vez, para saber o efeito de cada uma.
