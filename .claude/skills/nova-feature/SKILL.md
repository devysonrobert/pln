---
name: nova-feature
description: Fluxo completo para entregar uma funcionalidade nova na PLN Central (spec, plano, testes, implementação em fatias, revisão independente e verificação). Use quando o Zé pedir uma funcionalidade, tela, relatório ou automação nova de tamanho médio ou grande.
argument-hint: "[descrição da funcionalidade]"
---

# Nova funcionalidade: $ARGUMENTS

Crie uma lista de tarefas com as etapas abaixo e marque cada uma ao concluir.

1. **Spec**: aplique `refinar-pedido`; resultado em `docs/specs/`.
2. **Contexto**: leia `docs/ARQUITETURA.md`, os ADRs e o código do módulo. Mapeie o que reutilizar e quem é dono de cada dado.
3. **Plano**: se for grande (tabela do `CLAUDE.md`), use o subagente `arquiteto`; se médio, plano de 3 a 5 linhas. Mostre o plano e siga, salvo gatilho de parada.
4. **Contratos primeiro**: schemas Zod em `packages/shared`, tipos, índices e Rules.
5. **Testes primeiro** nas regras de negócio (vermelho), implementação mínima (verde), depois refatoração.
6. **Fatias verticais**: schema → regra pura → repositório ou Function → UI com todos os estados. Cada fatia compila e passa nos testes.
7. **Revisão**: `/revisar` (revisor-codigo + auditores pertinentes); corrija bloqueantes e importantes.
8. **Verificação**: typecheck, lint, testes e emulador; UI em 375 px e 1440 px.
9. **Documentação**: `docs/ARQUITETURA.md` (módulos e coleções), ADR se estrutural, seção Comandos do `CLAUDE.md` se mudou.
10. **Relatório final**: formato do `CLAUDE.md`, incluindo **Onde melhorar** e os itens registrados em `docs/MELHORIAS.md`.
