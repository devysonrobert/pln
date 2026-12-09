---
name: adr
description: Registra uma decisão de arquitetura (ADR) da PLN Central em docs/adr, com contexto, opções, decisão e consequências. Use quando uma decisão for difícil de reverter, surpreendente sem contexto ou envolver trade-off real (estrutura de coleções, dono de dado, contrato com o ERP da fábrica, provedor fiscal, filas, autenticação, custo).
argument-hint: "[título da decisão]"
---

# ADR: $ARGUMENTS

1. Descubra o próximo número em `docs/adr/` (4 dígitos).
2. Crie `docs/adr/NNNN-<slug>.md` a partir de `docs/adr/0000-modelo.md`.
3. Preencha com fatos do código e da conversa; marque hipóteses.
4. Status inicial `Proposta`; passa a `Aceita` quando implementada ou aprovada pelo Zé. Decisão substituída recebe `Substituída por NNNN` e não é apagada.
5. Atualize a tabela de decisões e o índice de ADRs em `docs/ARQUITETURA.md`.
