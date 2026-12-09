---
name: licoes
description: Transforma uma correção do Zé, um erro repetido ou um retrabalho em prevenção durável na PLN Central (teste, lint, hook, regra em .claude/rules, ajuste de skill ou do CLAUDE.md) e registra em docs/LICOES-APRENDIDAS.md. Use quando o Zé corrigir o mesmo tipo de coisa, quando um bug escapar da revisão ou quando ele pedir que o Claude aprenda com um erro.
argument-hint: "[o que deu errado]"
---

# Lição: $ARGUMENTS

1. **Fato**: o que aconteceu, onde e com que impacto.
2. **Causa raiz**: por que as instruções ou o processo atual não evitaram (faltava regra? regra vaga? regra fora do contexto? faltou verificação?).
3. **Prevenção mais determinística possível**, nesta ordem de preferência:
   1. Teste automatizado que falharia.
   2. Regra de lint ou de typecheck.
   3. Hook ou deny em `.claude/settings.json` (regra sem exceção).
   4. Ajuste de skill ou subagente (processo).
   5. Linha em `.claude/rules/<área>.md` (com `paths`) ou, se for global e curta, no `CLAUDE.md`.
4. Antes de escrever texto novo, procure regra existente que cubra o caso; prefira editar a acrescentar. O `CLAUDE.md` fica abaixo de 200 linhas.
5. Mostre o diff proposto. Mudanças em código e testes: aplique. Mudanças em `CLAUDE.md`, `.claude/` ou permissões: aplique só com OK do Zé.
6. Registre em `docs/LICOES-APRENDIDAS.md`: data, lição, prevenção aplicada e arquivo.
