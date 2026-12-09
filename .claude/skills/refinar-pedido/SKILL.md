---
name: refinar-pedido
description: Transforma um pedido vago, amplo ou ambíguo do Zé em especificação executável (problema, regras, critérios de aceite, fora de escopo, premissas) e num prompt melhorado. Use antes de construir quando o pedido não define um resultado verificável, ou quando o Zé pedir para refinar ou melhorar um prompt ou uma tarefa.
argument-hint: "[pedido ou caminho de arquivo]"
---

# Refinar pedido

Entrada: $ARGUMENTS (ou o último pedido do Zé).

1. Leia o necessário do código e de `docs/` para não perguntar o que já está respondido.
2. Escreva a especificação no formato de `docs/specs/0000-modelo-spec.md`:
   - **Problema de negócio** (1 ou 2 frases) e **quem usa** (papéis).
   - **Resultado esperado** e **critérios de aceite** verificáveis, em Dado/Quando/Então.
   - **Regras de negócio** numeradas (valores, arredondamento, estados, permissões).
   - **Fora de escopo**.
   - **Dados e contratos**: coleções e campos tocados, sistema dono de cada dado (Central ou ERP da fábrica), integrações, índices.
   - **Não funcionais**: custo (leituras e escritas), desempenho, segurança, LGPD.
   - **Premissas assumidas**: o que você decidiu sem confirmação, com o motivo.
   - **Perguntas bloqueantes**: só as que caem nos gatilhos de parada do `CLAUDE.md` (no máximo 3), cada uma com a sua recomendação.
3. Escreva o **prompt refinado**: um parágrafo autocontido que outra sessão executaria sem contexto extra.
4. Se o Zé só pediu o refinamento, entregue a spec e o prompt e pare. Se o refinamento é etapa de uma construção, salve em `docs/specs/AAAA-MM-DD-<slug>.md` e siga; com perguntas bloqueantes, aguarde só por elas.
