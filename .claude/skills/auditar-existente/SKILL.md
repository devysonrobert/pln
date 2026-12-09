---
name: auditar-existente
description: Audita o que já existe na PLN Central (um módulo, uma tela, inclusive por captura de tela, um fluxo ou o projeto inteiro) e gera um backlog priorizado de melhorias em docs/MELHORIAS.md, com local exato, evidência, impacto e esforço. Use quando o Zé pedir para revisar, melhorar ou ver onde algo pronto pode melhorar, ou ao começar a trabalhar num módulo antigo.
argument-hint: "[alvo: módulo, tela, caminho, imagem ou 'mapa'] [foco opcional]"
---

# Auditoria do existente: $ARGUMENTS

Objetivo: descobrir, com evidência, onde o que já foi construído pode melhorar e transformar isso em backlog acionável. Não altere código nesta skill.

## Modo `mapa` (primeira vez ou documentação desatualizada)
Levante a estrutura real e preencha `docs/ARQUITETURA.md`: módulos e telas, coleções (e quem escreve em cada uma), Functions, integrações (CSV, ERP da fábrica, marketplaces), índices, Rules, scripts e ambientes. Marque o que não conseguiu confirmar.

## Modo padrão
1. **Delimite o alvo**: arquivos, coleções, Functions e telas envolvidos. Se o alvo for uma captura de tela, leia a imagem e relacione cada elemento ao código que o renderiza.
2. **Varra as dimensões**, com subagentes em paralelo quando o alvo for grande:

   | Dimensão | Quem | O que procurar |
   |---|---|---|
   | Dados e números | `auditor-dados` | float em dinheiro, totais que não reconciliam, valores imputados sem aviso, transação ou idempotência faltando, posição sobrescrita |
   | Segurança | `revisor-codigo` | Rules permissivas, papel checado só no cliente, segredo ou dado pessoal exposto |
   | Custo e desempenho | `auditor-dados` | leituras por abertura de tela, listeners, agregação no cliente, bundle pesado |
   | Código | `revisor-codigo` | `any`, duplicação, regra de negócio na UI, erro engolido, falta de testes |
   | UX e visual | `designer-ui` | pergunta da tela, conteúdo acima da dobra, estados, idade do dado, termos ambíguos, contraste, mobile |
   | Fiscal | `auditor-fiscal` | regra tributária sem fonte, emissão sem consulta de status |
   | Aderência | você | divergências com o `CLAUDE.md` e com `.claude/rules/` |

3. **Confirme cada achado** no código ou nos dados e descarte o que não se sustenta. O que não der para confirmar fica marcado "A verificar".
4. **Priorize**: impacto (Alto, Médio ou Baixo, em dinheiro, risco ou tempo do usuário) × esforço (P, M ou G). Ganhos rápidos (impacto alto, esforço P) primeiro; riscos de dados e de segurança sobem independentemente do esforço.
5. **Registre** em `docs/MELHORIAS.md`, com ID sequencial `M-NNN`, sem duplicar itens existentes; atualize o status dos que já foram resolvidos.
6. **Relate**: os 5 itens mais importantes, os ganhos rápidos e a ordem recomendada de execução. A execução fica para quando o Zé escolher os itens (ou disser "executa os ganhos rápidos").
