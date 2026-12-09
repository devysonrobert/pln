---
name: depurar
description: Protocolo de depuração por causa raiz na PLN Central — reproduzir, coletar evidência (logs, emulador, Firestore, rede, arquivo importado), testar hipóteses uma a uma e corrigir com teste de regressão. Use em qualquer bug, erro, comportamento inesperado, teste falhando ou divergência de valores.
argument-hint: "[sintoma]"
---

# Depuração: $ARGUMENTS

Sem correção por tentativa. Cada passo produz evidência.

1. **Sintoma exato**: mensagem de erro completa, stack, entrada, ambiente (local, emulador ou produção), desde quando, frequência. Se faltar evidência essencial (log de produção, print, payload, arquivo importado), peça ao Zé exatamente o que coletar e como (comando PowerShell ou caminho no console).
2. **Reproduzir**: menor caso possível, de preferência como teste automatizado que falha.
3. **Hipóteses**: de 2 a 4, em ordem de probabilidade, cada uma com a evidência que a confirmaria ou descartaria.
4. **Isolar**: uma hipótese por vez (log pontual, teste, consulta no emulador, `git bisect` em regressão). Registre o resultado.
5. **Causa raiz**: explique o mecanismo (por que acontece, não só onde) e pergunte "por quê" até chegar a algo corrigível na origem.
6. **Correção**: na causa, não no sintoma; o teste que falhava passa.
7. **Varredura**: procure o mesmo padrão em outros lugares e corrija ou registre em `docs/MELHORIAS.md`.
8. **Dados afetados**: se o bug gravou dado errado, quantifique e proponha correção via `/migracao-dados`, sem executar em produção sem OK.
9. **Relatório**: sintoma → causa → correção → teste → impacto nos dados → prevenção (`/licoes` se for recorrente).

## Pistas frequentes
- Valor errado: float, `parseFloat` em texto BR, arredondamento, rateio, fuso em data civil, eixo de tempo trocado (entrega × emissão).
- Total que não bate com a origem: linhas rejeitadas sem aviso, valor imputado, filtro de coleção (ex.: SALDOS), posição diferente da esperada.
- Duplicidade: falta de idempotência em trigger, webhook ou importação; retry.
- Saldo divergente: escrita fora de transação; movimento sem atualização de saldo (ou o contrário).
- `permission-denied`: claim ausente, `empresaId` divergente, Rule sem o campo novo.
- `failed-precondition` em consulta: índice composto ausente (a mensagem traz o link de criação).
- Leituras altas: listener em loop por dependência de efeito, consulta sem `limit`.
- Funciona no emulador e não em produção: região, índice, segredo, Rule não publicada, dado legado sem o campo novo.
