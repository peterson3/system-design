---
name: sysdesign-review
description: Confere no código cada achado do SysDesign Simulator, registra se é real ou falso positivo, e compara versões de um repositório para revisar um PR. Use para revisar achados, investigar deadlocks, limpar falsos positivos ou ver o que uma branch mudou na arquitetura e na performance.
---
# Revisar achados e branches

## Achados

A análise é estática e erra. Seu papel é ler o código e decidir.

1. `analyze_repo`, se ainda não foi feito. Depois `review_queue` com `severity: "alta"`; em seguida, as médias. Use `all: true` para o repositório inteiro.
2. Para cada achado, leia o trecho em `code`. Se ele não bastar, abra o arquivo, quem chama o método e a configuração.
3. Decida:
   - **confirmado**: o problema acontece em um caminho que roda.
   - **falso**: o código prova que não acontece. Ex.: o laço percorre uma lista fixa de três itens; o `.Result` vem de uma `Task` já concluída.
   - **aceito**: o problema é real e o usuário decidiu conviver com ele. Só use quando ele disser.
4. `review_finding` com um motivo que cite o que você viu no código, não uma repetição da regra.

- Na dúvida, não decida. Deixe na fila e diga o que falta saber.
- Tabela pequena não torna um scan falso: meça com `sysdesign-sqlserver` antes.
- Decisões do usuário não são trocadas. Se discordar, explique.
- A decisão expira quando aquele trecho do código muda, e o achado volta para a fila.

Termine com: quantos confirmou, quantos descartou e por quê, e os confirmados em ordem de efeito na simulação.

## Deadlocks

1. `lock_map`; use `table` para focar em uma tabela.
2. Um risco `alta` é um par que grava as mesmas tabelas em ordem contrária. Abra os arquivos em `at` e confirme que os dois rodam em transação e podem atingir o mesmo registro.
3. A correção usual é uma ordem única para todos. Triggers, procedures sem texto e transações de pipeline não são vistas: "nenhum risco" não prova que não há deadlock.

## Branches e PRs

1. `compare_repo` com o `path`. A base padrão é `main`; use `base` para outra. Sem `head`, compara os arquivos atuais, com o que ainda não foi commitado.
2. Confira no código os problemas novos antes de citar. Os antigos não são culpa da branch.
3. Com `show: true`, o canvas mostra a versão nova com os selos **novo** e **mudou**. Isso substitui o canvas: avise antes.

As latências comparadas são simuladas. Diga "passa de uma para vinte idas ao banco", e não "vai ficar 180 ms mais lento".
