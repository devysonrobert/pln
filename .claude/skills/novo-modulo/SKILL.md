---
name: novo-modulo
description: Cria um módulo de negócio novo na PLN Central (como compras, facção, comissões ou expedição) com a estrutura padrão — schema, regras puras, repositório, Functions, Security Rules, índices, telas com todos os estados, testes e documentação. Use ao iniciar um módulo ou domínio novo do ERP.
argument-hint: "[nome-do-modulo] [objetivo]"
---

# Novo módulo: $0

1. Aplique `refinar-pedido` ao objetivo do módulo: entidades, estados, papéis, integrações, relatórios e sistema dono de cada dado.
2. Modele as entidades (campos, tipos, chaves, estados, coleções e subcoleções) a partir das telas e consultas. Valide com o subagente `arquiteto`.
3. Gere a estrutura conforme [estrutura.md](estrutura.md), adaptada ao repositório real.
4. Ordem de implementação: schemas e tipos → regras puras + testes → repositório e Functions (transações, idempotência) → Security Rules + testes no emulador → índices → telas (lista, detalhe, formulário) com todos os estados → E2E do fluxo principal.
5. Rode `/revisar` com `auditor-dados` e, se houver parte fiscal, `auditor-fiscal`.
6. Registre o módulo em `docs/ARQUITETURA.md` (coleções, quem escreve, índices, papéis) e crie ADR para as decisões estruturais.
